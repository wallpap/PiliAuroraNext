use serde_json::json;

use super::{
    library::{MutationError, number_string},
    *,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Season {
    id: String,
    kind: u64,
    last_episode: Option<String>,
    status: Option<String>,
    area: Option<String>,
    published: Option<String>,
    original: Option<String>,
    alias: Option<String>,
    styles: Vec<String>,
    score: Option<f64>,
    ratings: Option<u64>,
    editions: Vec<Edition>,
    role_revision: Option<u32>,
}

#[derive(Serialize)]
struct Edition {
    id: String,
    title: String,
}

fn season_id_text(value: &Value) -> Option<String> {
    number_string(value).or_else(|| {
        value
            .as_str()
            .filter(|id| positive_id(id))
            .map(str::to_owned)
    })
}

fn editions(data: &Value) -> Vec<Edition> {
    let mut seen = HashSet::new();
    data["seasons"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let id = season_id_text(&row["season_id"])?;
            let title = row["season_title"]
                .as_str()
                .or_else(|| row["title"].as_str())?
                .trim();
            if title.is_empty() || !seen.insert(id.clone()) {
                return None;
            }
            Some(Edition {
                id,
                title: title.to_owned(),
            })
        })
        .collect()
}

#[derive(Deserialize)]
pub struct EpisodeHistory {
    pub(super) id: String,
    pub(super) episode: String,
    pub(super) kind: u64,
}

impl Catalog {
    pub(super) fn season_ranking(&self, kind: u8) -> Result<Value> {
        let endpoint = match kind {
            1 => "/pgc/web/rank/list",
            2 | 3 | 4 | 5 | 7 => "/pgc/season/rank/web/list",
            _ => return Err("剧集排行榜分类无效".into()),
        };
        let session = self.role_account(Role::Recommend);
        let revision = role_revision(&session);
        let path =
            self.signed_path(endpoint, [("day", "3"), ("season_type", &kind.to_string())])?;
        self.check_role(Role::Recommend, revision)?;
        let response = self.get_bytes_for(&path, credentials(&session));
        self.check_role(Role::Recommend, revision)?;
        // The anime endpoint wraps its list in result, the other five use data.
        let data = if kind == 1 {
            decode_pgc(response?)?
        } else {
            Self::decode_data(response?)?
        };
        let list = data["list"].as_array().ok_or("剧集排行榜缺少列表")?;
        let mut seen = HashSet::new();
        let items: Vec<_> = list
            .iter()
            .enumerate()
            .filter_map(|(index, item)| {
                let title = item["title"].as_str()?.trim();
                let address = match item["url"].as_str().and_then(|url| content_link(url).ok()) {
                    Some(ContentLink::Season(id)) => id,
                    _ => format!("ss{}", season_id_text(&item["season_id"])?),
                };
                if title.is_empty() || !seen.insert(address.clone()) {
                    return None;
                }
                let cover = item["cover"]
                    .as_str()
                    .and_then(|path| thumbnail(path, "360w_480h_1c"));
                Some(json!({
                    "id": address, "title": title, "cover": cover, "position": index + 1,
                    "status": item["new_ep"]["index_show"].as_str().unwrap_or_default(),
                    "views": item["stat"]["view"].as_u64(), "follow": item["stat"]["follow"].as_u64(),
                }))
            })
            .collect();
        Ok(json!({ "items": items, "hasMore": false }))
    }

    pub(super) fn seasons(&self, cinema: bool, page: u32) -> Result<Value> {
        let page = valid_page(page)?.to_string();
        let session = self.role_account(Role::Recommend);
        let size = PAGE_SIZE.to_string();
        let mut parameters = vec![
            ("st", "1"),
            ("order", "3"),
            ("season_version", "-1"),
            ("spoken_language_type", "-1"),
            ("area", "-1"),
            ("is_finish", "-1"),
            ("copyright", "-1"),
            ("season_status", "-1"),
            ("season_month", "-1"),
            ("year", "-1"),
            ("style_id", "-1"),
            ("sort", "0"),
            ("season_type", "1"),
            ("pagesize", &size),
            ("type", "1"),
            ("page", page.as_str()),
        ];
        if cinema {
            parameters.push(("index_type", "102"));
        }
        let result = self.get_data_for(
            "/pgc/season/index/result",
            &parameters,
            credentials(&session),
        );
        self.check_role(Role::Recommend, role_revision(&session))?;
        let data = result?;
        Self::season_page(data)
    }

    fn index_kind(kind: u32) -> Result<(&'static str, &'static str)> {
        match kind {
            1 => Ok(("season_type", "1")),
            102 => Ok(("index_type", "102")),
            2 => Ok(("index_type", "2")),
            5 => Ok(("index_type", "5")),
            3 => Ok(("index_type", "3")),
            7 => Ok(("index_type", "7")),
            _ => Err("索引分区无效".into()),
        }
    }

    pub(super) fn season_conditions(&self, kind: u32) -> Result<Value> {
        let session = self.role_account(Role::Recommend);
        let result = self.get_data_for(
            "/pgc/season/index/condition",
            &[Self::index_kind(kind)?, ("type", "0")],
            credentials(&session),
        );
        self.check_role(Role::Recommend, role_revision(&session))?;
        let data = result?;
        let mut groups = Vec::new();
        let mut add = |field: &str, values: &Value, key: &str| {
            if !valid_filter(field) {
                return;
            }
            let options: Vec<_> = values
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|option| {
                    let value = option[key].as_str()?;
                    Some(json!({"value":value, "name":option["name"].as_str().unwrap_or(value)}))
                })
                .collect();
            if !options.is_empty() {
                groups.push(json!({"field": field, "options": options}));
            }
        };
        add("order", &data["order"], "field");
        for filter in data["filter"].as_array().into_iter().flatten() {
            if let Some(field) = filter["field"].as_str() {
                add(field, &filter["values"], "keyword");
            }
        }
        Ok(json!(groups))
    }

    pub(super) fn season_index(
        &self,
        kind: u32,
        page: u32,
        filters: std::collections::BTreeMap<String, String>,
    ) -> Result<Value> {
        let page = valid_page(page)?.to_string();
        let size = PAGE_SIZE.to_string();
        let mut params = vec![
            Self::index_kind(kind)?,
            ("type", "0"),
            ("page", &page),
            ("pagesize", &size),
        ];
        for (field, value) in &filters {
            if !valid_filter(field) || value.len() > 256 {
                return Err("索引条件无效".into());
            }
            params.push((field, value));
        }
        let session = self.role_account(Role::Recommend);
        let result = self.get_data_for("/pgc/season/index/result", &params, credentials(&session));
        self.check_role(Role::Recommend, role_revision(&session))?;
        Self::season_page(result?)
    }

    fn season_page(data: Value) -> Result<Value> {
        let list = match data.get("list") {
            Some(Value::Array(list)) => list.as_slice(),
            Some(Value::Null) => &[][..],
            _ => return Err("番剧目录响应缺少条目".into()),
        };
        let items: Vec<_> = list.iter().filter_map(season_card).collect();
        let has_more = data["has_next"]
            .as_u64()
            .map_or(list.len() >= PAGE_SIZE, |value| value != 0);
        Ok(json!({ "items": items, "hasMore": !list.is_empty() && has_more }))
    }

    pub(super) fn season_timeline(&self) -> Result<Value> {
        let session = self.role_account(Role::Main);
        let mut days = std::collections::BTreeMap::new();
        let mut failure = None;
        for kind in [1, 4] {
            let result = self
                .get_bytes_for(
                    &format!("/pgc/web/timeline?types={kind}&before=6&after=6"),
                    credentials(&session),
                )
                .and_then(decode_pgc);
            self.check_role(Role::Main, role_revision(&session))?;
            let rows = match result {
                Ok(Value::Array(rows)) => rows,
                Ok(_) => {
                    failure = Some("时间表格式无效".to_owned());
                    continue;
                }
                Err(error) => {
                    failure = Some(error);
                    continue;
                }
            };
            for day in rows {
                let Some(date) = day["date"].as_str() else {
                    continue;
                };
                let key = (day["date_ts"].as_u64().unwrap_or_default(), date.to_owned());
                let entry = days.entry(key).or_insert_with(|| {
                    json!({
                        "date": date, "today": day["is_today"] == 1,
                        "weekday": day["day_of_week"], "episodes": []
                    })
                });
                let episodes = entry["episodes"].as_array_mut().unwrap();
                for episode in day["episodes"].as_array().into_iter().flatten() {
                    let Some(mut card) = season_card(episode) else {
                        continue;
                    };
                    card["episode"] = json!(number_string(&episode["episode_id"]));
                    card["time"] = json!(episode["pub_time"].as_str().unwrap_or_default());
                    card["status"] = json!(episode["pub_index"].as_str().unwrap_or_default());
                    card["badge"] = json!(if episode["follow"] == 1 {
                        "已追番"
                    } else {
                        ""
                    });
                    episodes.push(card);
                }
            }
        }
        if days.is_empty()
            && let Some(error) = failure
        {
            return Err(error);
        }
        Ok(json!({"items": days.into_values().collect::<Vec<_>>(), "partial": failure.is_some()}))
    }

    pub(super) fn followed_seasons(&self, cinema: bool, page: u32) -> Result<Value> {
        let page = valid_page(page)?;
        let (revision, account) = self.main_account()?;
        let result = self.get_data_for(
            "/x/space/bangumi/follow/list",
            &[
                ("vmid", account.uid()),
                ("type", if cinema { "2" } else { "1" }),
                ("pn", &page.to_string()),
                ("ps", &PAGE_SIZE.to_string()),
            ],
            Some(&account),
        );
        self.check_role(Role::Main, Some(revision))?;
        let data = result?;
        let list = match data.get("list") {
            Some(Value::Array(list)) => list.as_slice(),
            Some(Value::Null) => &[],
            _ => return Err("追番列表响应缺少条目".into()),
        };
        let items: Vec<_> = list.iter().filter_map(followed_card).collect();
        let has_more = has_next_page(page, list.len(), data["total"].as_u64());
        Ok(json!({ "items": items, "hasMore": has_more, "itemCount": data["total"].as_u64() }))
    }

    pub(super) fn season_follow(&self, id: &str) -> Result<Value> {
        let (revision, account) = self.main_account()?;
        let result = self.read_season_follow(id, &account);
        self.check_role(Role::Main, Some(revision))?;
        Ok(json!(result?))
    }

    fn read_season_follow(&self, id: &str, account: &Credentials) -> Result<bool> {
        if !positive_id(id) {
            return Err("剧集标识无效".into());
        }
        let response = self.get_bytes_for(
            &format!("/pgc/view/web/season/user/status?season_id={id}"),
            Some(account),
        )?;
        match decode_pgc(response)?["follow"].as_u64() {
            Some(0) => Ok(false),
            Some(1) => Ok(true),
            _ => Err("追番响应缺少关注状态".into()),
        }
    }

    pub(super) fn set_season_follow(
        &self,
        id: &str,
        selected: bool,
        revision: u32,
    ) -> Result<Value> {
        if !positive_id(id) {
            return Err("剧集标识无效".into());
        }
        let _write = self
            .season_follow_write
            .try_lock()
            .map_err(|_| "正在更新追番状态")?;
        let (owner, account) = self.main_account()?;
        if owner != revision {
            return Err("主账号已变更，请刷新追番状态".into());
        }
        let csrf = account.csrf().ok_or("主账号缺少凭据")?;
        let path = if selected {
            "/pgc/web/follow/add"
        } else {
            "/pgc/web/follow/del"
        };
        let result = self.post_for(path, &[("season_id", id), ("csrf", csrf)], &account);
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Ok(()) => Ok(json!(selected)),
            Err(MutationError::Rejected(error)) => Err(error),
            Err(MutationError::Unknown) => {
                let state = self.read_season_follow(id, &account);
                self.check_role(Role::Main, Some(revision))?;
                if state.ok() == Some(selected) {
                    Ok(json!(selected))
                } else {
                    Err("追番结果待确认，请刷新追番状态".into())
                }
            }
        }
    }

    pub(super) fn season_detail(&self, id: &str) -> Result<Detail> {
        let requested = id.strip_prefix("ep");
        let (parameter, value) = match requested {
            Some(id) => ("ep_id", id),
            None => ("season_id", &id[2..]),
        };
        let session = self.role_account(Role::Main);
        let query = url::form_urlencoded::Serializer::new(String::new())
            .append_pair(parameter, value)
            .finish();
        let bytes = self.get_bytes_for(
            &format!("/pgc/view/web/season?{query}"),
            credentials(&session),
        );
        self.check_role(Role::Main, role_revision(&session))?;
        let data = decode_pgc(bytes?)?;
        let mut seen = HashSet::new();
        let entries = data["episodes"].as_array().into_iter().flatten().chain(
            data["section"]
                .as_array()
                .into_iter()
                .flatten()
                .flat_map(|section| section["episodes"].as_array().into_iter().flatten()),
        );
        let parts: Vec<_> = entries
            .filter_map(|episode| {
                let id =
                    number_string(&episode["id"]).or_else(|| number_string(&episode["ep_id"]))?;
                let cid = number_string(&episode["cid"])?;
                if !seen.insert(id.clone()) {
                    return None;
                }
                let title = episode["show_title"]
                    .as_str()
                    .filter(|title| !title.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| {
                        let index = episode["title"].as_str().unwrap_or_default();
                        let name = episode["long_title"].as_str().unwrap_or_default();
                        let badge = episode["badge"].as_str().unwrap_or_default();
                        format!("{index} {name} {badge}").trim().to_owned()
                    });
                let bvid = episode["bvid"]
                    .as_str()
                    .filter(|id| valid_bvid(id))
                    .map(str::to_owned);
                Some((id, cid, title, bvid, number_string(&episode["aid"])))
            })
            .enumerate()
            .map(|(index, (id, cid, title, bvid, aid))| Part {
                cid,
                number: index as u32 + 1,
                title,
                episode_id: Some(id),
                episode_bvid: bvid,
                episode_aid: aid,
            })
            .collect();
        let selected = parts
            .iter()
            .find(|part| part.episode_id.as_deref() == requested)
            .or_else(|| requested.is_none().then(|| parts.first()).flatten())
            .and_then(|part| part.episode_id.clone())
            .ok_or("此番剧没有可播放的指定剧集")?;
        let title = data["title"].as_str().ok_or("番剧详情缺少标题")?;
        let stat = &data["stat"];
        let publish = &data["publish"];
        Ok(Detail {
            aid: None,
            coin_limit: reactions::coin_limit(&data["copyright"]),
            author_id: None,
            is_season: true,
            course: None,
            season: season_id_text(&data["season_id"])
                .or_else(|| requested.is_none().then(|| value.to_owned()))
                .map(|id| Season {
                    id,
                    kind: data["type"].as_u64().unwrap_or(1),
                    status: data["new_ep"]["desc"].as_str().map(str::to_owned),
                    area: data["areas"][0]["name"].as_str().map(str::to_owned),
                    published: publish["release_date_show"]
                        .as_str()
                        .or_else(|| publish["pub_time_show"].as_str())
                        .or_else(|| publish["pub_date_show"].as_str())
                        .map(str::to_owned),
                    original: data["origin_name"].as_str().map(str::to_owned),
                    alias: data["alias"].as_str().map(str::to_owned),
                    styles: data["styles"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect(),
                    score: data["rating"]["score"]
                        .as_f64()
                        .filter(|score| (0.0..=10.0).contains(score)),
                    ratings: data["rating"]["count"].as_u64(),
                    editions: editions(&data),
                    last_episode: number_string(&data["user_status"]["progress"]["last_ep_id"]),
                    role_revision: role_revision(&session),
                }),
            live: None,
            offline: None,
            intro: Some(VideoIntro {
                avatar: None,
                views: stat["views"].as_u64(),
                danmaku: stat["danmakus"].as_u64(),
                replies: None,
                likes: stat["likes"].as_u64(),
                coins: stat["coins"].as_u64(),
                favorites: stat["favorite"].as_u64(),
                shares: stat["share"].as_u64(),
                published: None,
            }),
            collection: None,
            video: VideoCard {
                bvid: String::new(),
                title: title.to_owned(),
                author: String::new(),
                cover: data["cover"]
                    .as_str()
                    .and_then(|path| thumbnail(path, "224w_300h_1c")),
            },
            description: data["evaluate"].as_str().unwrap_or_default().to_owned(),
            parts,
            selected,
            explicit_part: requested.is_some(),
        })
    }

    pub(super) fn episode_media(
        &self,
        id: &str,
        cid: String,
        quality: Option<u64>,
        line: usize,
    ) -> Result<MediaTicket> {
        let session = self.role_account(Role::Video);
        let data = self.episode_play_url(id, &cid, Role::Video, &session)?;
        let video_info = &data["video_info"];
        if video_info.is_null() {
            return Err("此剧集没有当前账号与地区可用的播放源".into());
        }
        self.dash_ticket(
            format!("ep{id}"),
            cid,
            video_info,
            role_revision(&session),
            quality,
            line,
        )
    }

    pub(super) fn episode_resume(&self, id: &str, cid: &str) -> Result<Value> {
        let session = self.role_account(Role::Main);
        if credentials(&session).is_none() {
            return Ok(Value::Null);
        }
        let data = self.episode_play_url(id, cid, Role::Main, &session)?;
        let time = data["play_view_business_info"]["user_status"]["watch_progress"]["current_watch_progress"]
            .as_u64().filter(|time| *time <= 604_800_000).unwrap_or_default();
        Ok(json!(time))
    }

    fn episode_play_url(
        &self,
        id: &str,
        cid: &str,
        role: Role,
        session: &Option<RoleAccount>,
    ) -> Result<Value> {
        if !positive_id(id) || !positive_id(cid) {
            return Err("剧集标识无效".into());
        }
        let revision = role_revision(session);
        let path = self.signed_path(
            "/pgc/player/web/v2/playurl",
            [
                ("ep_id", id),
                ("cid", cid),
                ("qn", "120"),
                ("fnval", "16"),
                ("fnver", "0"),
                ("fourk", "0"),
            ],
        )?;
        self.check_role(role, revision)?;
        let bytes = self.get_bytes_for(&path, credentials(session));
        self.check_role(role, revision)?;
        decode_pgc(bytes?)
    }
}

fn valid_filter(field: &str) -> bool {
    !field.is_empty()
        && field.len() <= 64
        && field
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
        && !matches!(
            field,
            "type" | "index_type" | "season_type" | "page" | "pagesize"
        )
}

fn season_card(item: &Value) -> Option<Value> {
    let id = season_id_text(&item["season_id"])?;
    let title = item["title"].as_str()?;
    let cover = item["cover"]
        .as_str()
        .and_then(|path| thumbnail(path, "360w_480h_1c"));
    let status = item["index_show"]
        .as_str()
        .or_else(|| item["new_ep"]["desc"].as_str());
    Some(json!({
        "id": id, "title": title, "cover": cover,
        "time": item["order"].as_str().unwrap_or_default(),
        "status": status.unwrap_or_default(), "badge": item["badge"].as_str().unwrap_or_default(),
    }))
}

fn followed_card(item: &Value) -> Option<Value> {
    let mut card = season_card(item)?;
    if let Some(status) = item["progress"]
        .as_str()
        .filter(|text| !text.is_empty())
        .or_else(|| item["new_ep"]["index_show"].as_str())
    {
        card["status"] = json!(status);
    }
    card["time"] = if item["is_finish"] == 0 {
        json!(item["renewal_time"].as_str().unwrap_or_default())
    } else {
        json!("")
    };
    Some(card)
}

fn decode_pgc(bytes: Vec<u8>) -> Result<Value> {
    let mut response: Value = serde_json::from_slice(&bytes).map_err(|_| "番剧响应格式无效")?;
    match response["code"].as_i64() {
        Some(0) if !response["result"].is_null() => Ok(response["result"].take()),
        Some(-101) => Err("此剧集需要登录".into()),
        Some(code) => Err(format!("番剧服务暂未返回内容（{code}）")),
        None => Err("番剧响应缺少状态".into()),
    }
}

#[test]
fn season_cards_show_catalog_order_and_follow_progress() {
    let mut item = json!({
        "season_id": 42, "title": "剧集", "cover": "//i0.hdslb.com/bfs/archive/a.jpg",
        "order": "9.1分", "index_show": "连载中", "progress": "看到第3集",
        "is_finish": 0, "renewal_time": "周四更新", "new_ep": {"index_show": "更新至第6集"}
    });
    let catalog = season_card(&item).unwrap();
    assert_eq!(
        catalog["cover"],
        "https://i0.hdslb.com/bfs/archive/a.jpg@360w_480h_1c.webp"
    );
    assert_eq!(catalog["time"], "9.1分");
    assert_eq!(catalog["status"], "连载中");
    let follow = followed_card(&item).unwrap();
    assert_eq!(follow["time"], "周四更新");
    assert_eq!(follow["status"], "看到第3集");
    item["progress"] = json!("");
    item["is_finish"] = json!(1);
    item["cover"] = json!("https://invalid.example/a.jpg");
    let finished = followed_card(&item).unwrap();
    assert_eq!(finished["status"], "更新至第6集");
    assert_eq!(finished["time"], "");
    assert!(finished["cover"].is_null());
}
