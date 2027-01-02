mod activity;
mod bubble;
mod mentions;
mod pictures;
mod rich_text;
mod topic;
mod vote;

pub use activity::Activity;
use mentions::Mention;
use pictures::Picture;
pub use pictures::PicturePurpose;
pub(super) use pictures::picture_upload;
use ring::rand::{SecureRandom, SystemRandom};
use serde_json::json;
use topic::PublishTopic;
pub use topic::TopicReaction;
pub use vote::VoteDraft;

use super::{
    filtering::{AuthorFilter, Decision},
    library::{MutationError, decode_mutation, number_string},
    *,
};

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Feed {
    All,
    Video,
    Pgc,
    Article,
    Up(String),
    Space(String),
    Search {
        mid: String,
        keyword: String,
        page: u32,
    },
    Own,
}

const FEATURES: &str = "itemOpusStyle,listOnlyfans,onlyfansQaCard";
const DYNAMICS_REFERER: &str = "https://t.bilibili.com/";
const MAX_DYNAMIC_CHARACTERS: usize = 1000;

#[derive(Serialize)]
pub(super) struct DynamicPage {
    items: Vec<DynamicPost>,
    offset: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DynamicPost {
    id: String,
    author: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    mid: Option<String>,
    avatar: Option<String>,
    published: String,
    topic: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    topic_id: Option<String>,
    title: Option<String>,
    text: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    spans: Vec<rich_text::Span>,
    #[serde(skip_serializing_if = "Option::is_none")]
    collection_id: Option<String>,
    pictures: Vec<String>,
    video: Option<VideoCard>,
    #[serde(skip_serializing_if = "Option::is_none")]
    article_id: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    opus: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    comment_subject: Option<replies::Subject>,
    like: Option<DynamicLike>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reposts: Option<u64>,
    original: Option<Box<DynamicPost>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    check_authors: Vec<String>,
}

#[derive(Clone, Copy, Serialize)]
struct DynamicLike {
    liked: bool,
    count: Option<u64>,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub(super) enum DynamicLikeResult {
    Applied { liked: bool, count: Option<u64> },
    Unknown,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Publication {
    message: String,
    repost_id: Option<String>,
    #[serde(default)]
    pictures: Vec<Picture>,
    #[serde(default)]
    mentions: Vec<Mention>,
    topic: Option<PublishTopic>,
    vote: Option<vote::VoteLink>,
    role_revision: u32,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub(super) enum PublishDynamicResult {
    Published { id: Option<String> },
    Rejected { message: String },
    Unknown,
}

impl Catalog {
    pub(super) fn dynamic_authors(&self, offset: Option<&str>, revision: u32) -> Result<Value> {
        let account = self.dynamics_account(revision)?;
        let mut query = vec![("web_location", "333.1365")];
        let path = if let Some(cursor) = offset {
            if !valid_offset(cursor) {
                return Err("动态作者分页位置无效".into());
            }
            query.extend([("offset", cursor), ("platform", "web")]);
            "/x/polymer/web-dynamic/v1/uplist"
        } else {
            query.push(("up_list_more", "1"));
            "/x/polymer/web-dynamic/v1/portal"
        };
        let result = self.get_data_for(path, &query, Some(&account));
        self.check_role(Role::Main, Some(revision))?;
        let data = result?;
        let list = if offset.is_none() {
            &data["up_list"]
        } else {
            &data
        };
        let author = |item: &Value| {
            let mid = blacklist::uid(&item["mid"])?.to_string();
            let avatar = item["face"]
                .as_str()
                .and_then(|url| thumbnail(url, "96w_96h_1c"));
            Some(json!({
                "mid": mid, "name": nonempty_text(&item["uname"]).unwrap_or(&mid),
                "avatar": avatar, "updated": item["has_update"] == true,
            }))
        };
        let items: Vec<_> = list["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(author)
            .collect();
        let next = if list["has_more"] == true {
            let cursor = list["offset"]
                .as_str()
                .filter(|value| valid_offset(value))
                .ok_or("动态作者响应缺少分页位置")?;
            (offset != Some(cursor)).then_some(cursor)
        } else {
            None
        };
        let mut page = json!({"items":items,"offset":next});
        if offset.is_none() {
            let live = &data["live_users"];
            let rooms: Vec<_> = live["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|item| {
                    let mut user = author(item)?;
                    user["room"] = Value::String(blacklist::uid(&item["room_id"])?.to_string());
                    Some(user)
                })
                .collect();
            page["live"] =
                json!({"count":stat_count(live).unwrap_or(rooms.len() as u64),"items":rooms});
        }
        Ok(page)
    }

    pub(super) fn dynamics(
        &self,
        feed: Feed,
        offset: Option<&str>,
        revision: Option<u32>,
    ) -> Result<DynamicPage> {
        if offset.is_some_and(|offset| !valid_offset(offset)) {
            return Err("动态分页位置无效".into());
        }
        let session = self.main_reader(revision)?;
        let account = credentials(&session);
        let scope = self.discovery_account();
        let timeline = |category: (&str, &str)| {
            let account = account.ok_or("请先设置主账号")?;
            let mut query = vec![category, ("features", FEATURES)];
            if let Some(offset) = offset {
                query.push(("offset", offset));
            }
            let result =
                self.get_data_for("/x/polymer/web-dynamic/v1/feed/all", &query, Some(account));
            self.check_role(Role::Main, role_revision(&session))?;
            result
        };
        let data = match &feed {
            Feed::All => timeline(("type", "all"))?,
            Feed::Video => timeline(("type", "video"))?,
            Feed::Pgc => timeline(("type", "pgc"))?,
            Feed::Article => timeline(("type", "article"))?,
            Feed::Up(mid) if crate::profile::valid_uid(mid) => timeline(("host_mid", mid))?,
            Feed::Up(_) => return Err("动态作者 UID 无效".into()),
            Feed::Space(mid) => self.space_feed(mid, offset, None, &session)?,
            Feed::Search { mid, keyword, page } => {
                self.space_feed(mid, offset, Some((keyword, *page)), &session)?
            }
            Feed::Own => {
                // Publishing receipts are reconciled against the complete own feed.
                let mid = account.ok_or("请先设置主账号")?.uid();
                let data = self.space_feed(mid, offset, None, &session)?;
                return dynamic_page(&data, offset, None);
            }
        };
        let filter = self.author_filter(&scope)?;
        let mut page = dynamic_page(&data, offset, Some(&filter))?;
        if let Feed::Search {
            mid, page: number, ..
        } = &feed
        {
            page.items
                .retain(|post| post.mid.as_ref().is_none_or(|author| author == mid));
            for post in &mut page.items {
                post.remove_highlights();
            }
            if *number == 100 {
                page.offset = None;
            }
        }
        self.check_discovery_account(&scope)?;
        self.check_role(Role::Main, role_revision(&session))?;
        Ok(page)
    }

    fn space_feed(
        &self,
        mid: &str,
        offset: Option<&str>,
        search: Option<(&str, u32)>,
        session: &Option<RoleAccount>,
    ) -> Result<Value> {
        if !crate::profile::valid_uid(mid) {
            return Err("动态作者 UID 无效".into());
        }
        let mut fields = vec![
            ("host_mid", mid),
            ("offset", offset.unwrap_or_default()),
            ("features", FEATURES),
            ("web_location", "333.1387"),
        ];
        let pn;
        let path = if let Some((keyword, page)) = search {
            let keyword = keyword.trim();
            if keyword.is_empty() || keyword.chars().count() > 120 {
                return Err("动态搜索词需要 1 至 120 个字符".into());
            }
            if (page == 1) != offset.is_none() {
                return Err("动态搜索分页位置无效".into());
            }
            pn = valid_page(page)?.to_string();
            fields.extend([("keyword", keyword), ("page", pn.as_str())]);
            "/x/polymer/web-dynamic/v1/feed/space/search"
        } else {
            fields.extend([
                ("timezone_offset", "-480"),
                ("platform", "web"),
                (
                    "x-bili-device-req-json",
                    r#"{"platform":"web","device":"pc","spmid":"333.1387"}"#,
                ),
            ]);
            "/x/polymer/web-dynamic/v1/feed/space"
        };
        self.signed_role_from(
            path,
            &fields,
            Role::Main,
            session,
            &format!("https://space.bilibili.com/{mid}/dynamic"),
        )
    }

    pub(super) fn dynamic_detail(&self, id: &str, revision: Option<u32>) -> Result<DynamicPost> {
        if !positive_id(id) {
            return Err("动态标识无效".into());
        }
        let result = self.dynamic_data(&[("id", id)], revision)?;
        let item = &result["item"];
        let mut post = dynamic_post(item, true)
            .filter(|item| item.id == id)
            .ok_or("动态详情与请求目标不符")?;
        post.attach_links(item);
        Ok(post)
    }

    pub(super) fn comment_dynamic_id(
        &self,
        subject: &replies::Subject,
        revision: u32,
    ) -> Result<String> {
        if !matches!(
            subject,
            replies::Subject::Draw(_) | replies::Subject::Dynamic(_)
        ) {
            return Err("评论来源不是动态".into());
        }
        let (rid, _) = subject.fields()?;
        let result = self.dynamic_data(&[("rid", rid), ("type", "2")], Some(revision))?;
        let item = &result["item"];
        if comment_subject(&item["basic"]).as_ref() != Some(subject) {
            return Err("动态详情与评论目标不符".into());
        }
        blacklist::uid(&item["id_str"])
            .or_else(|| blacklist::uid(&item["id"]))
            .map(|id| id.to_string())
            .ok_or_else(|| "动态标识无效".into())
    }

    fn dynamic_data(&self, target: &[(&str, &str)], revision: Option<u32>) -> Result<Value> {
        let session = self.main_reader(revision)?;
        let account = credentials(&session);
        let mut query = target.to_vec();
        query.extend([
            ("timezone_offset", "-480"),
            ("features", FEATURES),
            ("gaia_source", "Athena"),
            ("web_location", "333.1330"),
            (
                "x-bili-device-req-json",
                r#"{"platform":"web","device":"pc","spmid":"333.1330"}"#,
            ),
        ]);
        if let Some(csrf) = account.and_then(Credentials::csrf) {
            query.push(("csrf", csrf));
        }
        let result = self.get_data_for("/x/polymer/web-dynamic/v1/detail", &query, account);
        self.check_role(Role::Main, role_revision(&session))?;
        result
    }

    pub(super) fn set_dynamic_like(
        &self,
        id: &str,
        liked: bool,
        revision: u32,
    ) -> Result<DynamicLikeResult> {
        if !positive_id(id) {
            return Err("动态标识无效".into());
        }
        let _write = self
            .dynamic_like_write
            .try_lock()
            .map_err(|_| "正在保存动态点赞，请稍候")?;
        let account = self.dynamics_account(revision)?;
        let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
        let query = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("csrf", csrf)
            .finish();
        let result = decode_mutation(
            self.agent
                .post(format!("{}/x/dynamic/feed/dyn/thumb?{query}", self.origin))
                .header("user-agent", USER_AGENT)
                .header("referer", DYNAMICS_REFERER)
                .header("cookie", account.cookie_header().as_str())
                .send_form([
                    ("dyn_id_str", id),
                    ("up", if liked { "1" } else { "2" }),
                    ("spmid", "333.1365.0.0"),
                ]),
        );
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Ok(_) => Ok(DynamicLikeResult::Applied { liked, count: None }),
            Err(MutationError::Rejected(message)) => Err(message),
            Err(MutationError::Unknown) => {
                let observed = self
                    .dynamic_detail(id, Some(revision))
                    .ok()
                    .and_then(|post| post.like);
                self.check_role(Role::Main, Some(revision))?;
                Ok(match observed.filter(|state| state.liked == liked) {
                    Some(state) => DynamicLikeResult::Applied {
                        liked,
                        count: state.count,
                    },
                    None => DynamicLikeResult::Unknown,
                })
            }
        }
    }

    fn dynamics_account(&self, revision: u32) -> Result<Arc<Credentials>> {
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新动态".into());
        }
        Ok(account)
    }

    pub(super) fn publish_dynamic(&self, request: Publication) -> Result<PublishDynamicResult> {
        let revision = request.role_revision;
        let pictures = &request.pictures;
        let repost_id = request.repost_id.as_deref();
        let message = if request.mentions.is_empty() && request.vote.is_none() {
            request.message.trim()
        } else {
            request.message.as_str()
        };
        if pictures.len() > 9
            || (!pictures.is_empty() && repost_id.is_some())
            || pictures.iter().any(|picture| !picture.valid())
        {
            return Err("动态配图无效".into());
        }
        if (message.is_empty() && repost_id.is_none() && pictures.is_empty())
            || message.chars().count() > MAX_DYNAMIC_CHARACTERS
        {
            return Err("动态正文长度无效".into());
        }
        if repost_id.is_some_and(|id| !positive_id(id)) {
            return Err("转发动态的标识无效".into());
        }
        if repost_id.is_some() && request.vote.is_some() {
            return Err("转发动态不能发起投票".into());
        }
        let contents = mentions::contents(message, &request.mentions, request.vote.as_ref())?;
        let _write = self
            .dynamic_publish_write
            .try_lock()
            .map_err(|_| "正在发布动态，请稍候")?;
        let account = self.dynamics_account(revision)?;
        let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
        let mut random = [0; 4];
        SystemRandom::new()
            .fill(&mut random)
            .map_err(|_| "无法生成发布标识")?;
        let sequence = 1000 + u32::from_ne_bytes(random) % 9000;
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "系统时间无效")?
            .as_secs();
        let upload_id = format!("{}_{timestamp}_{sequence}", account.uid());
        let mut payload = publish_payload(contents, repost_id, &upload_id, pictures);
        if let Some(topic) = request.topic {
            payload["dyn_req"]["topic"] = topic.payload()?;
        }
        let query = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs([
                ("platform", "web"),
                ("csrf", csrf),
                (
                    "x-bili-device-req-json",
                    r#"{"platform":"web","device":"pc"}"#,
                ),
                ("x-bili-web-req-json", r#"{"spm_id":"333.999"}"#),
            ])
            .finish();
        self.check_role(Role::Main, Some(revision))?;
        let result =
            self.post_dynamic_json("/x/dynamic/feed/create/dyn", &query, &payload, &account);
        self.check_role(Role::Main, Some(revision))?;
        Ok(publish_result(result))
    }

    fn post_dynamic_json(
        &self,
        path: &str,
        query: &str,
        payload: &Value,
        account: &Credentials,
    ) -> std::result::Result<Value, MutationError> {
        decode_mutation(
            self.agent
                .post(format!("{}{path}?{query}", self.origin))
                .header("user-agent", USER_AGENT)
                .header("referer", DYNAMICS_REFERER)
                .header("origin", "https://t.bilibili.com")
                .header("cookie", account.cookie_header().as_str())
                .header("content-type", "application/json")
                .send(payload.to_string().as_str()),
        )
    }
}

fn publish_payload(
    contents: Vec<Value>,
    repost_id: Option<&str>,
    upload_id: &str,
    pictures: &[Picture],
) -> Value {
    let mut payload = json!({
        "dyn_req": {
            "content": { "contents": contents },
            "scene": if repost_id.is_some() { 4 } else { 1 },
            "attach_card": null,
            "upload_id": upload_id,
            "meta": { "app_meta": { "from": "create.dynamic.web", "mobi_app": "web" } },
        }
    });
    if let Some(id) = repost_id {
        payload["web_repost_src"] = json!({ "dyn_id_str": id });
    } else if !pictures.is_empty() {
        payload["dyn_req"]["scene"] = json!(2);
        payload["dyn_req"]["pics"] = json!(pictures);
    }
    payload
}

fn publish_result(result: std::result::Result<Value, MutationError>) -> PublishDynamicResult {
    match result {
        Ok(data) => match &data["dyn_id"] {
            Value::Null => PublishDynamicResult::Published { id: None },
            Value::String(id) if positive_id(id) => PublishDynamicResult::Published {
                id: Some(id.to_owned()),
            },
            id => match number_string(id) {
                Some(id) => PublishDynamicResult::Published { id: Some(id) },
                None => PublishDynamicResult::Unknown,
            },
        },
        Err(MutationError::Rejected(message)) => PublishDynamicResult::Rejected { message },
        Err(MutationError::Unknown) => PublishDynamicResult::Unknown,
    }
}

pub(super) fn valid_offset(offset: &str) -> bool {
    !offset.is_empty() && offset.len() <= 512 && !offset.chars().any(char::is_control)
}

fn dynamic_page(
    data: &Value,
    previous: Option<&str>,
    filter: Option<&AuthorFilter<'_>>,
) -> Result<DynamicPage> {
    let (list, offset) = dynamic_page_entries(data, previous)?;
    Ok(DynamicPage {
        items: list
            .iter()
            .filter_map(|item| feed_post(item, filter))
            .collect(),
        offset,
        total: data["total"].as_u64(),
    })
}

fn dynamic_page_entries<'a>(
    data: &'a Value,
    previous: Option<&str>,
) -> Result<(&'a [Value], Option<String>)> {
    let has_more = data["has_more"].as_bool().ok_or("动态响应缺少分页状态")?;
    let list = match data.get("items") {
        Some(Value::Array(items)) => items.as_slice(),
        Some(Value::Null) if !has_more => &[],
        _ => return Err("动态响应缺少列表".into()),
    };
    let offset = if has_more {
        data["offset"]
            .as_str()
            .filter(|offset| valid_offset(offset))
            .ok_or("动态响应缺少有效的分页位置")
            .map(|offset| (Some(offset) != previous).then(|| offset.to_owned()))?
    } else {
        None
    };
    Ok((list, offset))
}

impl DynamicPost {
    fn attach_links(&mut self, item: &Value) {
        let modules = &item["modules"];
        self.spans = rich_text::spans(&modules["module_dynamic"], &self.text);
        let collection = &modules["module_collection"]["id"];
        self.collection_id = number_string(collection).or_else(|| {
            collection
                .as_str()
                .filter(|id| positive_id(id))
                .map(str::to_owned)
        });
        if let Some(original) = &mut self.original {
            original.attach_links(&item["orig"]);
        }
    }

    fn remove_highlights(&mut self) {
        let plain = strip_highlights(&self.text);
        if plain != self.text {
            self.spans.clear();
            self.text = plain;
        }
        self.title = self.title.as_deref().map(strip_highlights);
        if let Some(original) = &mut self.original {
            original.remove_highlights();
        }
    }
}

fn feed_post(item: &Value, filter: Option<&AuthorFilter<'_>>) -> Option<DynamicPost> {
    let Some(filter) = filter else {
        return dynamic_post(item, true);
    };
    // Check the raw chain: an unavailable original may lack a usable post ID,
    // and an archive can carry staff without a displayable title or BVID.
    let mut pending = Vec::new();
    let mut source = Some(item);
    while let Some(entry) = source {
        let modules = &entry["modules"];
        if filter.contains(&modules["module_author"]["mid"]) {
            return None;
        }
        let major = &modules["module_dynamic"]["major"];
        for video in [&major["archive"], &major["ugc_season"]] {
            match filter.coauthors(video) {
                Decision::Hide => return None,
                Decision::Check { bvid, .. } => {
                    if !pending.iter().any(|id| id == bvid) {
                        pending.push(bvid.to_owned());
                    }
                }
                Decision::Allow => {}
            }
        }
        source = entry.get("orig");
    }
    let mut post = dynamic_post(item, true)?;
    post.check_authors = pending;
    Some(post)
}

// Opus IDs identify posts, not articles. Only the article comment namespace
// maps its subject to a cv ID. Older article cards expose the ID directly.
fn article_id(basic: &Value, article: &Value) -> Option<String> {
    let id = match blacklist::uid(&basic["comment_type"]) {
        Some(12) => {
            blacklist::uid(&basic["comment_id_str"]).or_else(|| blacklist::uid(&article["id"]))
        }
        None if basic["comment_type"].is_null() => blacklist::uid(&article["id"]),
        _ => None,
    }?;
    Some(id.to_string())
}

pub(super) fn comment_subject(basic: &Value) -> Option<replies::Subject> {
    // The post ID and its discussion can live in different namespaces.
    let id = blacklist::uid(&basic["comment_id_str"])?.to_string();
    Some(match blacklist::uid(&basic["comment_type"])? {
        1 => replies::Subject::Video(id),
        11 => replies::Subject::Draw(id),
        12 => replies::Subject::Article(id),
        17 => replies::Subject::Dynamic(id),
        _ => return None,
    })
}

fn dynamic_post(item: &Value, include_original: bool) -> Option<DynamicPost> {
    let id = item["id_str"]
        .as_str()
        .filter(|id| positive_id(id))
        .map(str::to_owned)
        .or_else(|| number_string(&item["id"]))?;
    let author = &item["modules"]["module_author"];
    let body = &item["modules"]["module_dynamic"];
    let major = &body["major"];
    let opus = &major["opus"];
    let article = &major["article"];
    let pictures = opus["pics"]
        .as_array()
        .or_else(|| major["draw"]["items"].as_array())
        .into_iter()
        .flatten()
        .filter_map(|image| {
            image["url"]
                .as_str()
                .or_else(|| image["src"].as_str())
                .and_then(|path| thumbnail(path, "720w"))
        })
        .take(9)
        .collect();
    let text = rich_text::body_text(body)
        .or_else(|| nonempty_text(&article["desc"]).map(str::to_owned))
        .or_else(|| nonempty_text(&major["none"]["tips"]).map(str::to_owned))
        .unwrap_or_default();
    Some(DynamicPost {
        id,
        mid: blacklist::uid(&author["mid"]).map(|mid| mid.to_string()),
        author: nonempty_text(&author["name"])
            .unwrap_or("未知作者")
            .to_owned(),
        avatar: author["face"]
            .as_str()
            .and_then(|path| thumbnail(path, "96w_96h_1c")),
        published: author["pub_time"].as_str().unwrap_or_default().to_owned(),
        topic: nonempty_text(&body["topic"]["name"]).map(str::to_owned),
        topic_id: blacklist::uid(&body["topic"]["id"]).map(|id| id.to_string()),
        title: nonempty_text(&opus["title"])
            .or_else(|| nonempty_text(&article["title"]))
            .map(str::to_owned),
        article_id: article_id(&item["basic"], article),
        opus: opus.is_object(),
        comment_subject: comment_subject(&item["basic"]),
        spans: rich_text::preview(body, &text),
        text,
        collection_id: None,
        pictures,
        video: card(&major["archive"]).or_else(|| card(&major["ugc_season"])),
        like: dynamic_like(&item["modules"]["module_stat"]["like"]),
        reposts: stat_count(&item["modules"]["module_stat"]["forward"]),
        check_authors: Vec::new(),
        original: include_original
            .then(|| dynamic_post(&item["orig"], false))
            .flatten()
            .map(Box::new),
    })
}

fn dynamic_like(value: &Value) -> Option<DynamicLike> {
    let liked = match &value["status"] {
        Value::Bool(status) => *status,
        Value::Number(status) => status.as_i64()? == 1,
        Value::String(status) => status == "STATE_LIKE",
        _ => return None,
    };
    Some(DynamicLike {
        liked,
        count: stat_count(value),
    })
}

fn stat_count(value: &Value) -> Option<u64> {
    value["count"]
        .as_u64()
        .or_else(|| value["count"].as_str()?.parse().ok())
}

fn nonempty_text(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::{serve, serve_for, serve_from};
    use std::{net::TcpListener, thread};

    #[test]
    fn guest_space_and_detail_use_public_requests_with_exact_ids_and_cursors() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
        let mid = "9007199254740993";
        let id = "9007199254740995";
        let server = thread::spawn(move || {
            let post = json!({"id_str":id,"modules":{"module_author":{"name":"甲","mid":mid}}});
            let feed = json!({"code":0,"data":{"items":[post],"has_more":true,"offset":"next"}});
            let (path, _) = serve_for(&listener, "", &feed.to_string(), || {});
            assert!(path.starts_with("GET /x/polymer/web-dynamic/v1/feed/space?"));
            assert!(path.contains(&format!("host_mid={mid}&")));
            assert!(path.contains("offset=page%2B%2F&") && path.contains("w_rid="));
            let detail = json!({"code":0,"data":{"item":post}});
            let (path, _) = serve_for(&listener, "", &detail.to_string(), || {});
            assert!(path.starts_with("GET /x/polymer/web-dynamic/v1/detail?"));
            assert!(path.contains(&format!("id={id}&")) && !path.contains("csrf="));
        });
        let read = |query| catalog.query(serde_json::from_value(query).unwrap());
        for feed in [
            json!("own"),
            json!("all"),
            json!({"space":"0"}),
            json!({"up":mid}),
        ] {
            assert!(read(json!({"action":"dynamics","feed":feed})).is_err());
        }
        let page = read(
            json!({"action":"dynamics","feed":{"space":mid},"offset":"page+/","roleRevision":null}),
        )
        .unwrap();
        assert_eq!(page["items"][0]["id"], id);
        assert_eq!(page["offset"], "next");
        let detail = read(json!({"action":"dynamicDetail","id":id,"roleRevision":null})).unwrap();
        assert_eq!(detail["mid"], mid);
        server.join().unwrap();
    }

    #[test]
    fn space_search_scopes_results_and_preserves_paging_and_repost_targets() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
        let mid = "9007199254740993";
        let read = |keyword: &str, page: u32, offset: Option<&str>| {
            let request = json!({
                "action":"dynamics", "roleRevision":null, "offset":offset,
                "feed":{"search":{"mid":mid,"keyword":keyword,"page":page}}
            });
            catalog.query(serde_json::from_value(request).unwrap())
        };
        for (keyword, page, offset) in [
            (" ", 1, None),
            ("C++", 1, Some("x")),
            ("C++", 2, None),
            ("C++", 101, Some("p")),
        ] {
            assert!(read(keyword, page, offset).is_err());
        }
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":{
                "total":42, "has_more":true, "offset":"next", "items":[
                    {"id_str":"2","modules":{"module_author":{"mid":11}}},
                    {"id_str":"3","modules":{"module_author":{"mid":mid},
                        "module_dynamic":{"desc":{"text":"<em class='keyword'>C++</em> 入门"}}},
                     "orig":{"id_str":"4","modules":{"module_author":{"mid":11},
                        "module_dynamic":{"major":{"opus":{"title":"<em class='keyword'>C++</em> 教程"}}}}}}
                ]
            }});
            let referer = format!("https://space.bilibili.com/{mid}/dynamic");
            serve_from(&listener, "", Some(&referer), &response.to_string(), || {}).0
        });
        let result = read(" C++ ", 2, Some("page+/")).unwrap();
        let path = server.join().unwrap();
        assert!(path.starts_with("GET /x/polymer/web-dynamic/v1/feed/space/search?"));
        for field in [
            "host_mid=9007199254740993&",
            "page=2&",
            "keyword=C%2B%2B&",
            "offset=page%2B%2F&",
            "web_location=333.1387",
            "w_rid=",
        ] {
            assert!(path.contains(field), "{field}");
        }
        assert_eq!(result["items"].as_array().unwrap().len(), 1);
        assert_eq!(result["items"][0]["text"], "C++ 入门");
        assert_eq!(result["items"][0]["original"]["title"], "C++ 教程");
        assert_eq!(result["total"], 42);
        assert_eq!(result["offset"], "next");
    }

    #[test]
    fn space_filters_reposted_authors_and_rejects_queued_or_late_account_reads() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let revision = profile.role_account(Role::Main).unwrap().revision;
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":{"has_more":false,"items":[
                {"id_str":"1","orig":{"modules":{"module_author":{"mid":41}}}},
                {"id_str":"2","modules":{"module_author":{"mid":42}}}
            ]}})
            .to_string();
            let (path, _) = serve(&listener, &response, || {});
            assert!(path.contains("host_mid=42&"));
            serve(
                &listener,
                r#"{"code":0,"data":{"list":[{"mid":41}]}}"#,
                || {},
            );
            let (search_path, _) = serve(&listener, &response, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            assert!(search_path.starts_with("GET /x/polymer/web-dynamic/v1/feed/space/search?"));
        });
        let read = |role| catalog.dynamics(Feed::Space("42".into()), None, role);
        assert!(read(None).is_err());
        assert!(catalog.dynamic_detail("2", None).is_err());
        let page = read(Some(revision)).unwrap();
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].id, "2");
        let search = Feed::Search {
            mid: "42".into(),
            keyword: "旅行".into(),
            page: 1,
        };
        assert!(catalog.dynamics(search, None, Some(revision)).is_err());
        assert!(read(Some(revision)).is_err());
        server.join().unwrap();
    }

    #[test]
    fn encodes_text_and_repost_as_distinct_publish_scenes() {
        let id = "903455619683459751";
        let contents = mentions::contents("动态正文", &[], None).unwrap();
        let post = publish_payload(contents, None, "1_1700000000_1000", &[]);
        assert_eq!(
            post["dyn_req"]["content"]["contents"],
            json!([{ "raw_text": "动态正文", "type": 1, "biz_id": "" }])
        );
        assert_eq!(post["dyn_req"]["scene"], 1);
        assert_eq!(post["dyn_req"]["upload_id"], "1_1700000000_1000");
        assert!(post.get("web_repost_src").is_none());
        let contents = mentions::contents("", &[], None).unwrap();
        let repost = publish_payload(contents, Some(id), "1_1700000000_1001", &[]);
        assert_eq!(repost["dyn_req"]["scene"], 4);
        assert_eq!(repost["dyn_req"]["content"]["contents"][0]["raw_text"], "");
        assert_eq!(repost["web_repost_src"]["dyn_id_str"], id);
    }

    #[test]
    fn keeps_publish_acknowledgement_and_uncertainty_distinct() {
        assert!(matches!(
            publish_result(Ok(json!({ "dyn_id": 903455619683459751_u64 }))),
            PublishDynamicResult::Published { id: Some(id) } if id == "903455619683459751"
        ));
        assert!(matches!(
            publish_result(Ok(json!({}))),
            PublishDynamicResult::Published { id: None }
        ));
        assert!(matches!(
            publish_result(Ok(json!({ "dyn_id": "invalid" }))),
            PublishDynamicResult::Unknown
        ));
        assert!(matches!(
            publish_result(Err(MutationError::Rejected("发布失败".into()))),
            PublishDynamicResult::Rejected { message } if message == "发布失败"
        ));
    }

    #[test]
    fn projects_large_ids_and_reposted_video_without_exposing_other_image_hosts() {
        let post = dynamic_post(
            &json!({
                "id_str": "903455619683459751",
                "modules": { "module_author":{"mid":9007199254740999u64}, "module_dynamic": { "major": { "opus": {
                    "summary": { "text": " 转发正文 " },
                    "pics": [
                        { "url": "//i0.hdslb.com/bfs/new_dyn/a.jpg" },
                        { "url": "https://example.test/a.jpg" }
                    ]
                } } } },
                "orig": {
                    "id_str": "903455619683459750",
                    "modules": { "module_dynamic": { "major": {
                        "archive": { "bvid": "BV1Kb411W75N", "title": "投稿" }
                    } } }
                }
            }),
            true,
        )
        .unwrap();
        assert_eq!(post.id, "903455619683459751");
        assert_eq!(post.mid.as_deref(), Some("9007199254740999"));
        assert_eq!(post.text, "转发正文");
        assert!(post.opus);
        assert_eq!(
            post.pictures,
            ["https://i0.hdslb.com/bfs/new_dyn/a.jpg@720w.webp"]
        );
        assert_eq!(post.original.unwrap().video.unwrap().bvid, "BV1Kb411W75N");
    }

    #[test]
    fn distinguishes_article_subjects_from_opus_and_repost_ids() {
        let mut item = json!({
            "id_str": "101",
            "basic": { "comment_type": 11, "comment_id_str": "42" },
            "orig": {
                "id_str": "102",
                "basic": { "comment_type": "12", "comment_id_str": "9007199254740993" },
                "modules": { "module_dynamic": { "major": { "opus": { "title": "专栏" } } } }
            }
        });
        let post = serde_json::to_value(dynamic_post(&item, true).unwrap()).unwrap();
        assert!(post.get("articleId").is_none());
        assert_eq!(post["commentSubject"], json!({"draw":"42"}));
        assert_eq!(
            post["original"]["commentSubject"],
            json!({"article":"9007199254740993"})
        );
        assert_eq!(post["original"]["articleId"], "9007199254740993");
        item["orig"]["basic"]["comment_id_str"] = json!("0");
        assert!(
            dynamic_post(&item["orig"], false)
                .unwrap()
                .article_id
                .is_none()
        );
    }

    #[test]
    fn comments_require_a_known_subject_and_never_fall_back_to_the_post_id() {
        for (kind, name) in [(1, "video"), (17, "dynamic")] {
            let basic = json!({"comment_type":kind,"comment_id_str":"9007199254740993"});
            let subject = serde_json::to_value(comment_subject(&basic)).unwrap();
            assert_eq!(subject[name], "9007199254740993");
        }
        assert!(comment_subject(&json!({"comment_type":999,"comment_id_str":"77"})).is_none());
        assert!(comment_subject(&json!({"comment_type":17,"id_str":"77"})).is_none());
    }

    #[test]
    fn projects_legacy_article_cards_without_following_jump_urls() {
        let item = json!({
            "id_str": "301",
            "modules": { "module_dynamic": { "major": { "article": {
                "id": 42, "title": " 旧专栏 ", "desc": "摘要", "jump_url": "//example.test"
            } } } }
        });
        let post = dynamic_post(&item, true).unwrap();
        assert_eq!(post.article_id.as_deref(), Some("42"));
        assert_eq!(post.title.as_deref(), Some("旧专栏"));
        assert_eq!(post.text, "摘要");
    }

    #[test]
    fn retains_opaque_offsets_and_stops_repeated_pages() {
        let data = json!({ "items": [], "has_more": true, "offset": "10_+/" });
        assert_eq!(
            dynamic_page(&data, None, None).unwrap().offset.as_deref(),
            Some("10_+/")
        );
        assert_eq!(
            dynamic_page(&data, Some("10_+/"), None).unwrap().offset,
            None
        );
        assert!(dynamic_page(&json!({ "items": [], "has_more": true }), None, None).is_err());
        assert!(
            dynamic_page(&json!({ "items": null, "has_more": false }), None, None)
                .unwrap()
                .items
                .is_empty()
        );
    }
}
