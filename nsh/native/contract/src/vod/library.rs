use serde_json::json;

use super::*;

pub(super) fn number_string(value: &Value) -> Option<String> {
    value
        .as_u64()
        .filter(|value| *value > 0)
        .map(|value| value.to_string())
}

impl Catalog {
    pub(super) fn resume(&self, bvid: &str, cid: &str) -> Result<Value> {
        if !valid_bvid(bvid) || !positive_id(cid) {
            return Err("视频或分 P 标识无效".into());
        }
        let session = self.role_account(Role::Main);
        if credentials(&session).is_none() {
            return Ok(Value::Null);
        }
        let data = self.play_url(bvid, cid, Role::Main, &session)?;
        Ok(json!({
            "cid": number_string(&data["last_play_cid"]),
            "positionMs": data["last_play_time"].as_u64().unwrap_or_default(),
        }))
    }

    pub(super) fn history(&self, max: &str, viewed: &str) -> Result<Value> {
        if ![max, viewed]
            .iter()
            .all(|value| *value == "0" || positive_id(value))
        {
            return Err("观看历史游标无效".into());
        }
        let profile = self.profile.as_ref().ok_or("请先配置观看历史账号")?;
        let (owner, account) = profile.history_account()?;
        let account = account.ok_or("请先配置观看历史账号")?;
        let response = self.account_data(
            "/x/web-interface/history/cursor",
            &[
                ("type", "archive"),
                ("ps", "20"),
                ("max", max),
                ("view_at", viewed),
            ],
            &account,
        );
        if profile.history_account()?.0 != owner {
            return Err("观看历史账号已变更，请刷新".into());
        }
        let data = response?;
        let list = match data.get("list") {
            Some(Value::Null) => return Ok(json!({ "items": [], "cursor": null })),
            Some(Value::Array(list)) => list,
            _ => return Err("观看历史响应缺少条目".into()),
        };
        let items: Vec<_> = list.iter().filter_map(|entry| {
            let history = &entry["history"];
            let bvid = history["bvid"].as_str().filter(|id| valid_bvid(id))?;
            let mut value = entry.clone();
            value["bvid"] = json!(bvid);
            let video = card(&value)?;
            Some(json!({
                "video": video,
                "cid": number_string(&history["cid"]),
                "positionMs": entry["progress"].as_u64().unwrap_or_default().saturating_mul(1000),
            }))
        }).collect();
        let next_max = number_string(&data["cursor"]["max"]);
        let next_viewed = number_string(&data["cursor"]["view_at"]);
        let cursor = match (next_max, next_viewed) {
            (Some(next_max), Some(next_viewed))
                if !list.is_empty() && (next_max != max || next_viewed != viewed) =>
            {
                json!({"max": next_max, "viewed": next_viewed})
            }
            _ => Value::Null,
        };
        Ok(json!({ "items": items, "cursor": cursor }))
    }

    pub(super) fn report(
        &self,
        bvid: &str,
        cid: &str,
        seconds: i64,
        revision: u32,
        season: Option<&pgc::EpisodeHistory>,
    ) -> Result<Value> {
        if !valid_bvid(bvid) || !positive_id(cid) || !(-1..=604_800).contains(&seconds) {
            return Err("播放进度无效".into());
        }
        let _write = self
            .history_write
            .try_lock()
            .map_err(|_| "正在记录观看进度")?;
        let session = self
            .role_account(Role::Heartbeat)
            .ok_or("观看记录账号不可用")?;
        if session.revision != revision {
            return Err("观看记录账号已变更".into());
        }
        let Some(account) = session.credentials else {
            return Ok(Value::Null);
        };
        let csrf = account.csrf().ok_or("观看记录账号缺少凭据")?;
        let progress = seconds.to_string();
        let kind = if season.is_some() { "4" } else { "3" };
        let mut fields = vec![
            ("bvid", bvid),
            ("cid", cid),
            ("type", kind),
            ("played_time", &progress),
            ("csrf", csrf),
        ];
        let subtype;
        if let Some(season) = season {
            if !positive_id(&season.id)
                || !positive_id(&season.episode)
                || !(1..=10).contains(&season.kind)
            {
                return Err("剧集观看进度无效".into());
            }
            subtype = season.kind.to_string();
            fields.extend([
                ("epid", season.episode.as_str()),
                ("sid", season.id.as_str()),
                ("sub_type", &subtype),
            ]);
        }
        self.post_for("/x/click-interface/web/heartbeat", &fields, &account)?;
        Ok(Value::Null)
    }

    pub(super) fn folders(&self, aid: Option<&str>) -> Result<Value> {
        let (revision, account) = self.main_account()?;
        let result = self.read_folders(aid, &account);
        self.check_role(Role::Main, Some(revision))?;
        Ok(json!(result?))
    }

    fn read_folders(&self, aid: Option<&str>, account: &Credentials) -> Result<Vec<Value>> {
        let mut parameters = vec![("up_mid", account.uid())];
        if let Some(aid) = aid {
            if !positive_id(aid) {
                return Err("视频标识无效".into());
            }
            parameters.extend([("rid", aid), ("type", "2")]);
        }
        let data = self.account_data("/x/v3/fav/folder/created/list-all", &parameters, account)?;
        let list = match data.get("list") {
            Some(Value::Null) => return Ok(Vec::new()),
            Some(Value::Array(list)) => list,
            _ => return Err("收藏响应缺少收藏夹".into()),
        };
        Ok(list
            .iter()
            .filter_map(|folder| {
                let id = number_string(&folder["id"])?;
                let title = folder["title"].as_str()?;
                Some(json!({
                    "id": id,
                    "title": title,
                    "count": folder["media_count"].as_u64().unwrap_or_default(),
                    "selected": folder["fav_state"].as_u64() == Some(1),
                }))
            })
            .collect())
    }

    pub(super) fn folder(&self, id: &str, page: u32) -> Result<Value> {
        if !positive_id(id) {
            return Err("收藏夹标识无效".into());
        }
        let page = valid_page(page)?.to_string();
        let (revision, account) = self.main_account()?;
        let result = self.account_data(
            "/x/v3/fav/resource/list",
            &[
                ("media_id", id),
                ("pn", &page),
                ("ps", "20"),
                ("order", "mtime"),
                ("platform", "web"),
            ],
            &account,
        );
        self.check_role(Role::Main, Some(revision))?;
        let data = result?;
        let items: Vec<_> = data["medias"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|entry| entry["type"].as_u64() == Some(2))
            .filter_map(card)
            .collect();
        Ok(json!({ "items": items, "hasMore": data["has_more"].as_bool().unwrap_or_default() }))
    }

    pub(super) fn watch_later(
        &self,
        page: u32,
        keyword: &str,
        viewed: u8,
        ascending: bool,
    ) -> Result<Value> {
        let page = valid_page(page)?;
        if viewed > 2 || keyword.chars().count() > 80 {
            return Err("稍后再看筛选条件无效".into());
        }
        let session = self.role_account(Role::Main);
        if credentials(&session).is_none() {
            return Err("请先设置主账号".into());
        }
        let data = self.signed_role(
            "/x/v2/history/toview/web",
            &[
                ("pn", &page.to_string()),
                ("ps", &PAGE_SIZE.to_string()),
                ("viewed", &viewed.to_string()),
                ("key", keyword.trim()),
                ("asc", if ascending { "true" } else { "false" }),
                ("need_split", "true"),
                ("web_location", "333.881"),
            ],
            Role::Main,
            &session,
        )?;
        let list = match data.get("list") {
            Some(Value::Null) => &[][..],
            Some(Value::Array(list)) => list,
            _ => return Err("稍后再看响应缺少条目".into()),
        };
        let items: Vec<_> = list
            .iter()
            .filter_map(|entry| {
                let aid = number_string(&entry["aid"])?;
                let video = card(entry)?;
                Some(json!({ "aid": aid, "video": video }))
            })
            .collect();
        let has_more = list.len() >= PAGE_SIZE
            && data["count"]
                .as_u64()
                .is_none_or(|count| count > u64::from(page) * PAGE_SIZE as u64);
        Ok(json!({ "items": items, "hasMore": has_more }))
    }

    pub(super) fn save_watch_later(
        &self,
        aid: &str,
        selected: bool,
        revision: u32,
    ) -> Result<Value> {
        if !positive_id(aid) {
            return Err("视频标识无效".into());
        }
        let _write = self
            .watch_later_write
            .try_lock()
            .map_err(|_| "正在保存稍后再看")?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新".into());
        }
        let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
        let (path, field) = if selected {
            ("/x/v2/history/toview/add", "aid")
        } else {
            ("/x/v2/history/toview/v2/dels", "resources")
        };
        let result = self.post_for(path, &[(field, aid), ("csrf", csrf)], &account);
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Ok(()) => Ok(Value::Null),
            Err(MutationError::Rejected(message)) => Err(message),
            Err(MutationError::Unknown) => Err("操作结果待确认，请到稍后再看刷新核对".into()),
        }
    }

    pub(super) fn favorite(
        &self,
        aid: &str,
        folder: &str,
        selected: bool,
        revision: u32,
    ) -> Result<Value> {
        if !positive_id(aid) || !positive_id(folder) {
            return Err("视频或收藏夹标识无效".into());
        }
        let _write = self
            .favorite_write
            .try_lock()
            .map_err(|_| "正在保存收藏，请稍后再试")?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新收藏状态".into());
        }
        let folders = self.read_folders(Some(aid), &account)?;
        self.check_role(Role::Main, Some(revision))?;
        let membership = folders
            .iter()
            .find(|item| item["id"].as_str() == Some(folder))
            .ok_or("收藏夹不存在")?;
        if membership["selected"].as_bool() == Some(selected) {
            return Ok(json!(folders));
        }
        let csrf = account.csrf().ok_or("主账号缺少收藏凭据")?;
        let result = self.post_for(
            "/x/v3/fav/resource/batch-deal",
            &[
                ("resources", &format!("{aid}:2")),
                ("add_media_ids", if selected { folder } else { "" }),
                ("del_media_ids", if selected { "" } else { folder }),
                ("csrf", csrf),
            ],
            &account,
        );
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Ok(()) => {
                let mut folders = folders;
                if let Some(item) = folders
                    .iter_mut()
                    .find(|item| item["id"].as_str() == Some(folder))
                {
                    item["selected"] = json!(selected);
                }
                Ok(json!(folders))
            }
            Err(MutationError::Rejected(message)) => Err(message),
            Err(MutationError::Unknown) => {
                let refreshed = self.read_folders(Some(aid), &account).ok();
                self.check_role(Role::Main, Some(revision))?;
                if let Some(refreshed) = refreshed
                    && refreshed.iter().any(|item| {
                        item["id"].as_str() == Some(folder)
                            && item["selected"].as_bool() == Some(selected)
                    })
                {
                    return Ok(json!(refreshed));
                }
                Err("收藏结果待确认，请刷新后再操作".into())
            }
        }
    }

    pub(super) fn main_account(&self) -> Result<(u32, Arc<Credentials>)> {
        let session = self.role_account(Role::Main).ok_or("请先设置主账号")?;
        Ok((
            session.revision,
            session.credentials.ok_or("请先设置主账号")?,
        ))
    }

    fn account_data(
        &self,
        path: &str,
        parameters: &[(&str, &str)],
        account: &Credentials,
    ) -> Result<Value> {
        self.get_data_for(path, parameters, Some(account))
    }

    pub(super) fn post_for(
        &self,
        path: &str,
        parameters: &[(&str, &str)],
        account: &Credentials,
    ) -> std::result::Result<(), MutationError> {
        self.post_data_for(path, parameters, account).map(|_| ())
    }

    pub(super) fn post_data_for(
        &self,
        path: &str,
        parameters: &[(&str, &str)],
        account: &Credentials,
    ) -> std::result::Result<Value, MutationError> {
        // Encode the form and bind CSRF and Cookie to the same captured account.
        decode_mutation(
            self.agent
                .post(format!("{}{path}", self.origin))
                .header("user-agent", USER_AGENT)
                .header("referer", REFERER)
                .header("cookie", account.cookie_header().as_str())
                .send_form(parameters.iter().copied()),
        )
    }
}

pub(super) fn decode_mutation(
    response: std::result::Result<ureq::http::Response<ureq::Body>, ureq::Error>,
) -> std::result::Result<Value, MutationError> {
    let bytes = response
        .map_err(|_| MutationError::Unknown)?
        .body_mut()
        .with_config()
        .limit(RESPONSE_LIMIT)
        .read_to_vec()
        .map_err(|_| MutationError::Unknown)?;
    let mut response: Value = serde_json::from_slice(&bytes).map_err(|_| MutationError::Unknown)?;
    match response["code"].as_i64() {
        Some(0) => Ok(response["data"].take()),
        Some(code) => Err(MutationError::Rejected(format!(
            "账号服务拒绝了操作（{code}）"
        ))),
        None => Err(MutationError::Unknown),
    }
}

pub(super) enum MutationError {
    Rejected(String),
    Unknown,
}

impl From<MutationError> for String {
    fn from(error: MutationError) -> Self {
        match error {
            MutationError::Rejected(message) => message,
            MutationError::Unknown => "服务端结果待确认".into(),
        }
    }
}
