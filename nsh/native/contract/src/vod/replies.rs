use serde_json::json;

use super::{
    library::{MutationError, number_string},
    *,
};

impl Catalog {
    pub(super) fn comments(
        &self,
        aid: &str,
        page: u32,
        offset: &str,
        hot: bool,
        root: Option<&str>,
    ) -> Result<Value> {
        check_target(aid, root)?;
        let page = valid_page(page)?;
        if offset.len() > 4096 {
            return Err("评论游标无效".into());
        }
        let session = self.role_account(Role::Main);
        let account = credentials(&session);
        let page_number = page.to_string();
        let mut parameters = vec![("oid", aid), ("type", "1")];
        let pagination = json!({ "offset": offset }).to_string();
        let path = if let Some(root) = root {
            parameters.extend([("root", root), ("pn", &page_number), ("sort", "1")]);
            if let Some(csrf) = account.and_then(Credentials::csrf) {
                parameters.push(("csrf", csrf));
            }
            "/x/v2/reply/reply"
        } else if account.is_some() {
            parameters.extend([
                ("pn", page_number.as_str()),
                ("ps", "20"),
                ("sort", if hot { "1" } else { "0" }),
            ]);
            "/x/v2/reply"
        } else {
            parameters.extend([
                ("mode", if hot { "3" } else { "2" }),
                ("pagination_str", &pagination),
            ]);
            "/x/v2/reply/main"
        };
        let result = self.get_data_for(path, &parameters, account);
        self.check_role(Role::Main, role_revision(&session))?;
        let data = result?;
        let list = match data.get("replies") {
            Some(Value::Array(list)) => list.as_slice(),
            Some(Value::Null) => &[][..],
            _ => return Err("评论响应缺少列表".into()),
        };
        let mut items = Vec::new();
        if page == 1 && root.is_none() {
            let pinned = data["top_replies"].as_array().into_iter().flatten().chain([
                &data["top"]["upper"],
                &data["top"]["admin"],
                &data["top"]["vote"],
            ]);
            items.extend(pinned.filter_map(|value| comment(value, true)));
        }
        items.extend(list.iter().filter_map(|value| comment(value, false)));
        let mut seen = HashSet::new();
        items.retain(|item| seen.insert(item["id"].as_str().unwrap_or_default().to_owned()));
        let next = data["cursor"]["pagination_reply"]["next_offset"]
            .as_str()
            .filter(|next| !next.is_empty() && *next != offset && next.len() <= 4096);
        let count = data["page"]["count"]
            .as_u64()
            .or_else(|| data["cursor"]["all_count"].as_u64());
        let size = data["page"]["size"].as_u64();
        let has_more = if root.is_some() || account.is_some() {
            !list.is_empty()
                && count.zip(size).map_or(list.len() >= 20, |(count, size)| {
                    size > 0 && u64::from(page) * size < count
                })
        } else {
            data["cursor"]["is_end"].as_bool() != Some(true) && next.is_some()
        };
        Ok(json!({ "items": items, "count": count, "offset": next, "hasMore": has_more }))
    }

    pub(super) fn send_comment(
        &self,
        aid: &str,
        root: Option<&str>,
        message: &str,
        revision: u32,
    ) -> Result<Value> {
        check_target(aid, root)?;
        let message = message.trim();
        if message.is_empty() || message.chars().count() > 1000 {
            return Err("请输入 1 至 1000 个字符的评论".into());
        }
        let _write = self.comment_write.try_lock().map_err(|_| "正在发布评论")?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新评论".into());
        }
        let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
        let mut parameters = vec![
            ("oid", aid),
            ("type", "1"),
            ("message", message),
            ("csrf", csrf),
        ];
        if let Some(root) = root {
            parameters.extend([("root", root), ("parent", root)]);
        }
        let result = self.post_data_for("/x/v2/reply/add", &parameters, &account);
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Ok(data) => {
                let reply = &data["reply"];
                let item = (number_string(&reply["oid"]).as_deref() == Some(aid)
                    && reply["type"].as_u64() == Some(1))
                .then(|| comment(reply, false))
                .flatten();
                Ok(json!({ "state": "published", "item": item }))
            }
            Err(MutationError::Rejected(message)) => Err(message),
            Err(MutationError::Unknown) => Ok(json!({ "state": "unknown" })),
        }
    }
}

fn check_target(aid: &str, root: Option<&str>) -> Result<()> {
    if !positive_id(aid) || root.is_some_and(|id| !positive_id(id)) {
        return Err("评论目标无效".into());
    }
    Ok(())
}

fn comment(reply: &Value, pinned: bool) -> Option<Value> {
    let id = number_string(&reply["rpid"])?;
    Some(json!({
        "id": id,
        "author": reply["member"]["uname"].as_str().unwrap_or("用户"),
        "message": reply["content"]["message"].as_str().unwrap_or_default(),
        "likes": reply["like"].as_u64().unwrap_or_default(),
        "replies": reply["rcount"].as_u64().unwrap_or_default(),
        "pinned": pinned,
    }))
}
