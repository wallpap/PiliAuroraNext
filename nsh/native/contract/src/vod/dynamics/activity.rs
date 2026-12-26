use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Activity {
    Likes,
    Reposts,
}

// Only the fields used by Flutter's DynamicActivityRepository, from
// bilibili.app.dynamic.v2. A like page is addressed by both page and UID.
// A repost page instead accepts the previous reply's opaque offset.
#[derive(Message)]
struct LikeList {
    #[prost(string, tag = "1")]
    dynamic_id: String,
    #[prost(int64, tag = "4")]
    uid_offset: i64,
    #[prost(int32, tag = "5")]
    page: i32,
}

#[derive(Message)]
struct Likes {
    #[prost(message, repeated, tag = "1")]
    list: Vec<ModuleAuthor>,
    #[prost(bool, tag = "2")]
    has_more: bool,
    #[prost(int64, tag = "3")]
    total: i64,
}

#[derive(Message)]
struct RepostList {
    #[prost(string, tag = "1")]
    dynamic_id: String,
    #[prost(string, tag = "4")]
    offset: String,
    #[prost(int32, tag = "6")]
    repost_type: i32,
}

#[derive(Message)]
struct Reposts {
    #[prost(message, repeated, tag = "1")]
    list: Vec<DynamicItem>,
    #[prost(string, tag = "2")]
    offset: String,
    #[prost(bool, tag = "3")]
    has_more: bool,
    #[prost(int64, tag = "4")]
    total: i64,
}

#[derive(Message)]
struct ModuleAuthor {
    #[prost(int64, tag = "1")]
    mid: i64,
    #[prost(string, tag = "2")]
    published: String,
    #[prost(message, optional, tag = "3")]
    author: Option<UserInfo>,
}

#[derive(Message)]
struct UserInfo {
    #[prost(int64, tag = "1")]
    mid: i64,
    #[prost(string, tag = "2")]
    name: String,
    #[prost(string, tag = "3")]
    face: String,
    #[prost(int32, optional, tag = "10")]
    level: Option<i32>,
    #[prost(string, tag = "11")]
    sign: String,
    #[prost(int32, tag = "15")]
    senior_member: i32,
}

#[derive(Message)]
struct DynamicItem {
    #[prost(message, repeated, tag = "3")]
    modules: Vec<Module>,
    #[prost(message, optional, tag = "4")]
    extend: Option<Extend>,
}

#[derive(Message)]
struct Module {
    #[prost(message, optional, tag = "2")]
    author: Option<ModuleAuthor>,
    #[prost(message, optional, tag = "4")]
    description: Option<ModuleDesc>,
    #[prost(message, optional, tag = "30")]
    summary: Option<OpusSummary>,
}

#[derive(Message)]
struct Extend {
    #[prost(string, tag = "1")]
    id: String,
    #[prost(message, optional, tag = "20")]
    summary: Option<OpusSummary>,
}

#[derive(Message)]
struct ModuleDesc {
    #[prost(message, repeated, tag = "1")]
    parts: Vec<Description>,
    #[prost(string, tag = "3")]
    text: String,
}

#[derive(Message)]
struct Description {
    #[prost(string, tag = "1")]
    text: String,
}

#[derive(Message)]
struct OpusSummary {
    #[prost(message, optional, tag = "2")]
    summary: Option<Paragraph>,
}

#[derive(Message)]
struct Paragraph {
    #[prost(message, optional, tag = "3")]
    text: Option<TextParagraph>,
}

#[derive(Message)]
struct TextParagraph {
    #[prost(message, repeated, tag = "1")]
    nodes: Vec<TextNode>,
}

#[derive(Message)]
struct TextNode {
    #[prost(string, tag = "2")]
    raw_text: String,
    #[prost(message, optional, tag = "3")]
    word: Option<Word>,
    #[prost(message, optional, tag = "4")]
    emote: Option<Emote>,
    #[prost(message, optional, tag = "5")]
    link: Option<Link>,
}

#[derive(Message)]
struct Word {
    #[prost(string, tag = "1")]
    words: String,
}

#[derive(Message)]
struct Emote {
    #[prost(message, optional, tag = "1")]
    raw_text: Option<Word>,
}

#[derive(Message)]
struct Link {
    #[prost(message, optional, tag = "1")]
    show_text: Option<Word>,
    #[prost(message, optional, tag = "12")]
    pictures: Option<Draw>,
}

#[derive(Message)]
struct Draw {
    #[prost(message, repeated, tag = "1")]
    items: Vec<PictureSource>,
}

#[derive(Message)]
struct PictureSource {
    #[prost(string, tag = "1")]
    src: String,
}

impl Catalog {
    pub(in crate::vod) fn dynamic_activity(
        &self,
        id: &str,
        kind: Activity,
        page: u32,
        offset: Option<&str>,
        revision: Option<u32>,
    ) -> Result<Value> {
        if !crate::profile::valid_uid(id) {
            return Err("动态标识无效".into());
        }
        valid_page(page)?;
        if (page == 1) != offset.is_none() || offset.is_some_and(|value| !valid_offset(value)) {
            return Err("动态互动分页位置无效".into());
        }
        let session = self.main_reader(revision)?;
        let (items, total, next): (Vec<Value>, _, _) = match kind {
            Activity::Likes => {
                let uid_offset = match offset {
                    None => 0,
                    Some(uid) if crate::profile::valid_uid(uid) => {
                        uid.parse().map_err(|_| "点赞分页 UID 无效")?
                    }
                    _ => return Err("点赞分页 UID 无效".into()),
                };
                let request = LikeList {
                    dynamic_id: id.into(),
                    uid_offset,
                    page: page as i32,
                };
                let reply: Likes = self.app_read(
                    "/bilibili.app.dynamic.v2.Dynamic/LikeList",
                    &request,
                    &session,
                )?;
                // Even if the final row is hidden or incomplete its outer UID
                // is the server cursor. Never substitute the last visible user.
                let next = reply
                    .list
                    .last()
                    .filter(|row| reply.has_more && row.mid > 0)
                    .map(|row| row.mid.to_string());
                let items = reply
                    .list
                    .into_iter()
                    .map(participant)
                    .filter(|user| user["mid"].is_string())
                    .collect();
                (items, reply.total, next)
            }
            Activity::Reposts => {
                let request = RepostList {
                    dynamic_id: id.into(),
                    offset: offset.unwrap_or_default().into(),
                    repost_type: 1,
                };
                let reply: Reposts = self.app_read(
                    "/bilibili.app.dynamic.v2.Dynamic/RepostList",
                    &request,
                    &session,
                )?;
                let next = reply.has_more.then_some(reply.offset);
                let items = reply.list.into_iter().map(repost).collect();
                (items, reply.total, next)
            }
        };
        let total = u64::try_from(total).map_err(|_| "动态互动总数无效")?;
        let next = next
            .filter(|value| page < 100 && valid_offset(value) && Some(value.as_str()) != offset);
        Ok(json!({"items":items, "total":total, "offset":next}))
    }
}

fn participant(row: ModuleAuthor) -> Value {
    let user = row.author.unwrap_or_default();
    let mid = if row.mid == 0 { user.mid } else { row.mid };
    let mid = (mid > 0 && (user.mid == 0 || user.mid == mid)).then(|| mid.to_string());
    let name = user.name.trim();
    json!({
        "mid":mid,
        "author":if name.is_empty() { "未知用户" } else { name },
        "avatar":thumbnail(&user.face, "96w_96h_1c"),
        "level":user.level.filter(|value| (0..=6).contains(value)),
        "senior":user.senior_member == 1,
        "sign":user.sign.trim(), "published":row.published,
    })
}

fn repost(item: DynamicItem) -> Value {
    let extend = item.extend.unwrap_or_default();
    let mut author = None;
    let mut summary = extend.summary;
    let mut description = None;
    for module in item.modules {
        author = author.or(module.author);
        summary = summary.or(module.summary);
        description = description.or(module.description);
    }
    let mut text = String::new();
    let mut pictures = Vec::new();
    if let Some(paragraph) = summary.and_then(|value| value.summary?.text) {
        for node in paragraph.nodes {
            let link = node.link.unwrap_or_default();
            let images = link
                .pictures
                .into_iter()
                .flat_map(|draw| draw.items)
                .filter_map(|image| thumbnail(&image.src, "720w"));
            pictures.extend(images.take(9 - pictures.len()));
            let word = link
                .show_text
                .or_else(|| node.emote?.raw_text)
                .or(node.word);
            text.push_str(
                word.as_ref()
                    .map(|word| word.words.as_str())
                    .filter(|word| !word.is_empty())
                    .unwrap_or(&node.raw_text),
            );
        }
    }
    if text.trim().is_empty()
        && let Some(desc) = description
    {
        text = desc.parts.into_iter().map(|part| part.text).collect();
        if text.trim().is_empty() {
            text = desc.text;
        }
    }
    let mut row = participant(author.unwrap_or_default());
    row["id"] = json!(crate::profile::valid_uid(&extend.id).then_some(extend.id));
    row["text"] = json!(text.trim());
    row["pictures"] = json!(pictures);
    row
}

#[cfg(test)]
mod tests;
