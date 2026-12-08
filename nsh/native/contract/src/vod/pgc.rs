use serde_json::json;

use super::{library::number_string, *};

impl Catalog {
    pub(super) fn seasons(&self, cinema: bool, page: u32) -> Result<Value> {
        let page = valid_page(page)?.to_string();
        let session = self.role_account(Role::Recommend);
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
            ("pagesize", "20"),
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
        let list = match data.get("list") {
            Some(Value::Array(list)) => list.as_slice(),
            Some(Value::Null) => &[][..],
            _ => return Err("番剧目录响应缺少条目".into()),
        };
        let items: Vec<_> = list
            .iter()
            .filter_map(|item| {
                let id = number_string(&item["season_id"])?;
                let title = item["title"].as_str()?;
                let cover = item["cover"]
                    .as_str()
                    .and_then(|path| thumbnail(path, "224w_300h_1c"));
                Some(json!({
                    "id": id, "title": title, "cover": cover,
                    "status": item["index_show"].as_str().unwrap_or_default(),
                    "badge": item["badge"].as_str().unwrap_or_default(),
                }))
            })
            .collect();
        let has_more = data["has_next"]
            .as_u64()
            .map_or(list.len() >= PAGE_SIZE, |value| value != 0);
        Ok(json!({ "items": items, "hasMore": !list.is_empty() && has_more }))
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
                Some((id, cid, title, bvid))
            })
            .enumerate()
            .map(|(index, (id, cid, title, bvid))| Part {
                cid,
                number: index as u32 + 1,
                title,
                episode_id: Some(id),
                episode_bvid: bvid,
            })
            .collect();
        let selected = parts
            .iter()
            .find(|part| part.episode_id.as_deref() == requested)
            .or_else(|| requested.is_none().then(|| parts.first()).flatten())
            .and_then(|part| part.episode_id.clone())
            .ok_or("此番剧没有可播放的指定剧集")?;
        let title = data["title"].as_str().ok_or("番剧详情缺少标题")?;
        Ok(Detail {
            aid: None,
            author_id: None,
            is_season: true,
            live: None,
            offline: None,
            collection: None,
            video: VideoCard {
                bvid: String::new(),
                title: title.to_owned(),
                author: String::new(),
                cover: None,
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
    ) -> Result<MediaTicket> {
        if !positive_id(id) || !positive_id(&cid) {
            return Err("剧集标识无效".into());
        }
        let session = self.role_account(Role::Video);
        let revision = role_revision(&session);
        let path = self.signed_path(
            "/pgc/player/web/v2/playurl",
            [
                ("ep_id", id),
                ("cid", &cid),
                ("qn", "120"),
                ("fnval", "16"),
                ("fnver", "0"),
                ("fourk", "0"),
            ],
        )?;
        self.check_role(Role::Video, revision)?;
        let bytes = self.get_bytes_for(&path, credentials(&session));
        self.check_role(Role::Video, revision)?;
        let data = decode_pgc(bytes?)?;
        let video_info = &data["video_info"];
        if video_info.is_null() {
            return Err("此剧集没有当前账号与地区可用的播放源".into());
        }
        self.dash_ticket(format!("ep{id}"), cid, video_info, revision, quality)
    }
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
