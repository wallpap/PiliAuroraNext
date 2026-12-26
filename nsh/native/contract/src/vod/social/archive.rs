use super::*;
use crate::profile::valid_uid;

#[cfg(test)]
mod tests;

// Keep the string form for forward pagination. A seek includes the requested
// upload, while an upward read excludes it and never consumes the forward token.
#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum ArchiveCursor {
    Forward(String),
    Around { anchor: String },
    Previous { before: String },
}

impl Catalog {
    pub(super) fn creator_archive(
        &self,
        mid: &str,
        page: u32,
        order: &str,
        cursor: &ArchiveCursor,
        session: &Option<RoleAccount>,
    ) -> Result<Value> {
        let size = PAGE_SIZE.to_string();
        let mut params = vec![("ps", size.as_str()), ("qn", "80"), ("order", order)];
        match cursor {
            ArchiveCursor::Forward(token) if page == 1 && token.is_empty() => {
                params.push(("include_cursor", "false"));
            }
            ArchiveCursor::Forward(token) if page > 1 => {
                let mut fields = token.splitn(2, ':');
                let aid = fields
                    .next()
                    .filter(|id| valid_uid(id))
                    .ok_or("投稿分页位置无效")?;
                params.extend([("aid", aid), ("include_cursor", "false")]);
                if let Some(next) = fields.next() {
                    if next != "0" && !valid_uid(next) {
                        return Err("投稿分页位置无效".into());
                    }
                    params.push(("next", next));
                }
            }
            ArchiveCursor::Around { anchor } if page == 1 && valid_uid(anchor) => {
                params.extend([("aid", anchor.as_str()), ("include_cursor", "true")]);
            }
            ArchiveCursor::Previous { before } if page > 1 && valid_uid(before) => {
                params.extend([
                    ("aid", before.as_str()),
                    ("sort", "asc"),
                    ("include_cursor", "false"),
                ]);
            }
            _ => return Err("投稿分页位置无效".into()),
        }
        let data = self.app_space(mid, "/archive/cursor", &params, session)?;
        archive_page(&data, page, cursor)
    }
}

fn archive_page(data: &Value, page: u32, request: &ArchiveCursor) -> Result<Value> {
    let count = data["count"].as_u64();
    let backwards = matches!(request, ArchiveCursor::Previous { .. });
    let end = data[if backwards { "has_prev" } else { "has_next" }] == false;
    let rows = match &data["item"] {
        Value::Array(rows) => rows.as_slice(),
        Value::Null if count == Some(0) || end => &[],
        _ => return Err("作者投稿响应缺少列表".into()),
    };
    // The anchor belongs to the last server row, including a row we cannot
    // display. Keep both integers as a string across the JavaScript bridge.
    let cursor = rows
        .last()
        .and_then(|row| blacklist::uid(&row["param"]))
        .filter(|_| page < 100 && !backwards && !end)
        .map(|aid| match data["next"].as_u64() {
            Some(next) => format!("{aid}:{next}"),
            None => aid.to_string(),
        })
        .filter(|next| !matches!(request, ArchiveCursor::Forward(token) if next == token));
    let previous = rows
        .first()
        .and_then(|row| blacklist::uid(&row["param"]))
        .filter(|_| page < 100 && data["has_prev"] == true)
        .map(|aid| aid.to_string())
        .filter(|aid| !matches!(request, ArchiveCursor::Previous { before } if before == aid));
    let items: Vec<_> = rows.iter().filter_map(archive_card).collect();
    let button = &data["episodic_button"];
    let play_all =
        button["uri"].as_str().is_some_and(|uri| !uri.is_empty()) && button["text"] != "继续播放";
    Ok(json!({
        "items": items, "count": count, "playAll": play_all,
        "resume": resume_target(button), "previous": previous,
        "cursor": cursor, "hasMore": cursor.is_some(),
    }))
}

fn archive_card(row: &Value) -> Option<Value> {
    let mut card = overview::video_card(row)?;
    let address = card["address"].as_str()?;
    if let Some(id) = address.strip_prefix("av") {
        card["aid"] = json!(id);
    } else if valid_bvid(address)
        && (row["goto"].is_null() || row["goto"] == "av")
        && let Some(aid) = blacklist::uid(&row["param"])
    {
        card["aid"] = json!(aid.to_string());
    }
    let history = &row["history"];
    if let (Some(progress), Some(duration)) =
        (history["progress"].as_i64(), history["duration"].as_i64())
        && duration > 0
        && (progress == -1 || (1..=duration).contains(&progress))
    {
        card["history"] = json!({
            "progress": if progress == -1 { duration } else { progress }, "duration": duration
        });
    }
    Some(card)
}

// Only pass the validated video identifier and ordering to the UI. The app
// link is metadata, not an address to hand off to the system or the player.
fn resume_target(button: &Value) -> Option<Value> {
    if button["text"] != "继续播放" {
        return None;
    }
    let link = Url::parse(button["uri"].as_str()?).ok()?;
    if link.scheme() != "bilibili" {
        return None;
    }
    let mut aid = None;
    let mut order = None;
    for (key, value) in link.query_pairs() {
        match key.as_ref() {
            "oid" => {
                if aid.is_some() || !valid_uid(&value) || value.parse::<u64>().ok()? >= 1 << 51 {
                    return None;
                }
                aid = Some(value);
            }
            "sort_field" => {
                order = match value.as_ref() {
                    "1" => Some("pubdate"),
                    "2" => Some("click"),
                    _ => None,
                }
            }
            _ => {}
        }
    }
    Some(json!({"aid": aid?, "order": order}))
}
