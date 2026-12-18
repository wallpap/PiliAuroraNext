use super::*;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum HistoryChange {
    Remove { keys: Vec<String> },
    Clear {},
    Pause { paused: bool },
}

fn deletion_ids(keys: &[String]) -> Result<String> {
    if keys.is_empty() {
        return Err("请选择要删除的记录".into());
    }
    let mut ids = Vec::with_capacity(keys.len());
    let mut seen = HashSet::new();
    for key in keys {
        let Some((business @ ("archive" | "pgc" | "live"), kid)) = key.split_once(':') else {
            return Err("历史记录类型无效".into());
        };
        if kid.starts_with('0') || !positive_id(kid) || !seen.insert(key) {
            return Err("请选择有效且不重复的历史记录".into());
        }
        ids.push(format!("{business}_{kid}"));
    }
    Ok(ids.join(","))
}

fn history_entry(entry: &Value) -> Option<Value> {
    let history = &entry["history"];
    let business = history["business"].as_str().unwrap_or("archive");
    let bvid = history["bvid"].as_str().filter(|id| valid_bvid(id));
    let address = match business {
        "archive" => bvid
            .map(str::to_owned)
            .or_else(|| number_string(&history["oid"]).map(|id| format!("av{id}")))?,
        "pgc" => format!("ep{}", number_string(&history["epid"])?),
        "live" if entry["live_status"].as_u64() == Some(1) => {
            format!("live{}", number_string(&history["oid"])?)
        }
        _ => return None,
    };
    let video = media_card(entry, bvid.unwrap_or_default())?;
    let kid = number_string(&entry["kid"]);
    let key = kid.as_deref().unwrap_or(&address);
    let removable = kid.is_some() && history["business"].is_string();
    let seconds = entry["progress"].as_i64().unwrap_or_default();
    Some(json!({
        "key": format!("{business}:{key}"), "address": address, "video": library_video(entry, video),
        "viewAt": entry["view_at"].as_u64().filter(|&time| time > 0),
        "removable": removable, "cid": number_string(&history["cid"]),
        "completed": seconds == -1,
        "positionMs": u64::from(u32::try_from(seconds).unwrap_or_default()) * 1000,
    }))
}

fn history_list(data: &Value) -> Result<&[Value]> {
    match data.get("list") {
        Some(Value::Null) => Ok(&[]),
        Some(Value::Array(list)) => Ok(list),
        _ => Err("观看历史响应缺少条目".into()),
    }
}

impl Catalog {
    pub(super) fn read_history_pause(&self, owner: HistoryOwner) -> Result<bool> {
        self.history_data("/x/v2/history/shadow", &[("jsonp", "jsonp")], Some(owner))?
            .as_bool()
            .ok_or_else(|| "观看历史暂停状态无效".into())
    }

    pub(in crate::vod) fn history_status(&self, owner: HistoryOwner) -> Result<bool> {
        // Serialize status reads with changes and heartbeats. A late read must
        // never re-enable reporting after a confirmed pause.
        let mut pause = self.history_pause.lock().map_err(|_| "无法读取历史状态")?;
        let paused = self.read_history_pause(owner)?;
        *pause = Some((owner, paused));
        Ok(paused)
    }

    pub(in crate::vod) fn manage_history(
        &self,
        owner: HistoryOwner,
        change: HistoryChange,
    ) -> Result<Receipt> {
        let mut pause = self
            .history_pause
            .try_lock()
            .map_err(|_| "正在同步观看历史，请稍后再试")?;
        let profile = self.profile.as_ref().ok_or("请先配置观看历史账号")?;
        let (current, account) = profile.history_account()?;
        if current != owner {
            return Err("观看历史账号已变更，请刷新".into());
        }
        let account = account.ok_or("请先配置观看历史账号")?;
        let csrf = account.csrf().ok_or("观看记录账号缺少凭据")?;
        let mut fields = vec![("jsonp", "jsonp"), ("csrf", csrf)];
        let ids;
        let path = match &change {
            HistoryChange::Remove { keys } => {
                ids = deletion_ids(keys)?;
                fields.push(("kid", &ids));
                "/x/v2/history/delete"
            }
            HistoryChange::Clear {} => "/x/v2/history/clear",
            HistoryChange::Pause { paused } => {
                fields.push(("switch", if *paused { "true" } else { "false" }));
                "/x/v2/history/shadow/set"
            }
        };
        let result = self.post_for(path, &fields, &account);
        if profile.history_account()?.0 != owner {
            return Err("观看历史账号已变更，请刷新".into());
        }
        let outcome = receipt(result)?;
        if let HistoryChange::Pause { paused } = change {
            *pause = match outcome {
                Receipt::Saved => Some((owner, paused)),
                Receipt::Unknown => None,
            };
        }
        Ok(outcome)
    }

    fn history_data(
        &self,
        path: &str,
        params: &[(&str, &str)],
        expected: Option<HistoryOwner>,
    ) -> Result<Value> {
        let profile = self.profile.as_ref().ok_or("请先配置观看历史账号")?;
        let (owner, account) = profile.history_account()?;
        if expected.is_some_and(|revision| revision != owner) {
            return Err("观看历史账号已变更，请刷新".into());
        }
        let account = account.ok_or("请先配置观看历史账号")?;
        let response = self.account_data(path, params, &account);
        if profile.history_account()?.0 != owner {
            return Err("观看历史账号已变更，请刷新".into());
        }
        response
    }

    pub(in crate::vod) fn history(
        &self,
        max: &str,
        viewed: &str,
        owner: Option<HistoryOwner>,
    ) -> Result<Value> {
        if ![max, viewed]
            .iter()
            .all(|value| *value == "0" || positive_id(value))
        {
            return Err("观看历史游标无效".into());
        }
        let data = self.history_data(
            "/x/web-interface/history/cursor",
            &[
                ("type", "archive"),
                ("ps", "20"),
                ("max", max),
                ("view_at", viewed),
            ],
            owner,
        )?;
        let list = history_list(&data)?;
        // Use the last raw record when the server omits its cursor, never the
        // last playable card. An explicit zero cursor still terminates the feed.
        let cursor = list.last().and_then(|last| {
            let (oid, time) = match data.get("cursor") {
                None | Some(Value::Null) => (&last["history"]["oid"], &last["view_at"]),
                Some(next) => (&next["max"], &next["view_at"]),
            };
            let oid = number_string(oid)?;
            let time = number_string(time)?;
            (oid != max || time != viewed).then(|| json!({"max":oid, "viewed":time}))
        });
        let items: Vec<_> = list.iter().filter_map(history_entry).collect();
        Ok(json!({"items":items, "cursor":cursor}))
    }

    pub(in crate::vod) fn search_history(
        &self,
        input: &str,
        page: u32,
        owner: Option<HistoryOwner>,
    ) -> Result<Value> {
        let keyword = keyword(input)?;
        if keyword.is_empty() {
            return Err("请输入历史搜索词".into());
        }
        let page = valid_page(page)?.to_string();
        let data = self.history_data(
            "/x/web-interface/history/search",
            &[("pn", &page), ("keyword", keyword), ("business", "all")],
            owner,
        )?;
        let list = history_list(&data)?;
        let items: Vec<_> = list.iter().filter_map(history_entry).collect();
        Ok(json!({"items":items, "hasMore":list.len() >= PAGE_SIZE}))
    }
}
