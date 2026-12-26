use super::*;

#[cfg(test)]
mod tests;

impl Catalog {
    pub(super) fn creator_archive(
        &self,
        mid: &str,
        page: u32,
        order: &str,
        cursor: &str,
        session: &Option<RoleAccount>,
    ) -> Result<Value> {
        let size = PAGE_SIZE.to_string();
        let mut params = vec![
            ("ps", size.as_str()),
            ("qn", "80"),
            ("order", order),
            ("include_cursor", "false"),
        ];
        if (page == 1) != cursor.is_empty() {
            return Err("投稿分页位置无效".into());
        }
        if !cursor.is_empty() {
            let mut fields = cursor.splitn(2, ':');
            let aid = fields
                .next()
                .filter(|id| crate::profile::valid_uid(id))
                .ok_or("投稿分页位置无效")?;
            params.push(("aid", aid));
            if let Some(next) = fields.next() {
                if next != "0" && !crate::profile::valid_uid(next) {
                    return Err("投稿分页位置无效".into());
                }
                params.push(("next", next));
            }
        }
        let data = self.app_space(mid, "/archive/cursor", &params, session)?;
        archive_page(&data, page, cursor)
    }
}

fn archive_page(data: &Value, page: u32, previous: &str) -> Result<Value> {
    let count = data["count"].as_u64();
    let rows = match &data["item"] {
        Value::Array(rows) => rows.as_slice(),
        Value::Null if count == Some(0) || data["has_next"] == false => &[],
        _ => return Err("作者投稿响应缺少列表".into()),
    };
    // The anchor belongs to the last server row, including a row we cannot
    // display. Keep both integers as a string across the JavaScript bridge.
    let cursor = rows
        .last()
        .and_then(|row| blacklist::uid(&row["param"]))
        .filter(|_| page < 100 && data["has_next"] != false)
        .map(|aid| match data["next"].as_u64() {
            Some(next) => format!("{aid}:{next}"),
            None => aid.to_string(),
        })
        .filter(|next| next != previous);
    let items: Vec<_> = rows.iter().filter_map(overview::video_card).collect();
    let button = &data["episodic_button"];
    let play_all =
        button["uri"].as_str().is_some_and(|uri| !uri.is_empty()) && button["text"] != "继续播放";
    Ok(json!({
        "items": items, "count": count, "playAll": play_all,
        "cursor": cursor, "hasMore": cursor.is_some(),
    }))
}
