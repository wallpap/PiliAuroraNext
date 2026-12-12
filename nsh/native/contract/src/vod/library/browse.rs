use super::*;

fn keyword(input: &str) -> Result<&str> {
    let text = input.trim();
    if text.chars().count() > 120 {
        return Err("搜索词最多 120 个字符".into());
    }
    Ok(text)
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
    let key = number_string(&entry["kid"]).unwrap_or_else(|| address.clone());
    let seconds = entry["progress"].as_i64().unwrap_or_default();
    Some(json!({
        "key": format!("{business}:{key}"), "address": address, "video": video,
        "cid": number_string(&history["cid"]),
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
    fn history_data(&self, path: &str, params: &[(&str, &str)]) -> Result<Value> {
        let profile = self.profile.as_ref().ok_or("请先配置观看历史账号")?;
        let (owner, account) = profile.history_account()?;
        let account = account.ok_or("请先配置观看历史账号")?;
        let response = self.account_data(path, params, &account);
        if profile.history_account()?.0 != owner {
            return Err("观看历史账号已变更，请刷新".into());
        }
        response
    }

    pub(in crate::vod) fn history(&self, max: &str, viewed: &str) -> Result<Value> {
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

    pub(in crate::vod) fn search_history(&self, input: &str, page: u32) -> Result<Value> {
        let keyword = keyword(input)?;
        if keyword.is_empty() {
            return Err("请输入历史搜索词".into());
        }
        let page = valid_page(page)?.to_string();
        let data = self.history_data(
            "/x/web-interface/history/search",
            &[("pn", &page), ("keyword", keyword), ("business", "all")],
        )?;
        let list = history_list(&data)?;
        let items: Vec<_> = list.iter().filter_map(history_entry).collect();
        Ok(json!({"items":items, "hasMore":list.len() >= PAGE_SIZE}))
    }

    pub(in crate::vod) fn folder(
        &self,
        id: &str,
        page: u32,
        input: &str,
        order: &str,
    ) -> Result<Value> {
        if !positive_id(id) {
            return Err("收藏夹标识无效".into());
        }
        let keyword = keyword(input)?;
        let order = match order {
            "" => "mtime",
            "mtime" | "view" | "pubtime" => order,
            _ => return Err("收藏排序无效".into()),
        };
        let page = valid_page(page)?.to_string();
        let (revision, account) = self.main_account()?;
        let result = self.account_data(
            "/x/v3/fav/resource/list",
            &[
                ("media_id", id),
                ("pn", &page),
                ("ps", "20"),
                ("keyword", keyword),
                ("order", order),
                ("type", "0"),
                ("tid", "0"),
                ("platform", "web"),
            ],
            &account,
        );
        self.check_role(Role::Main, Some(revision))?;
        let data = result?;
        if number_string(&data["info"]["id"]).as_deref() != Some(id) {
            return Err("收藏夹信息不匹配，请刷新".into());
        }
        let rows = match data.get("medias") {
            Some(Value::Array(rows)) => rows.as_slice(),
            Some(Value::Null) => &[],
            _ => return Err("收藏响应缺少条目".into()),
        };
        let items: Vec<_> = rows
            .iter()
            .filter(|entry| entry["type"].as_u64() == Some(2))
            .filter_map(card)
            .collect();
        let more = data["has_more"]
            .as_bool()
            .unwrap_or(rows.len() >= PAGE_SIZE);
        Ok(json!({"items":items, "hasMore":more}))
    }
}
