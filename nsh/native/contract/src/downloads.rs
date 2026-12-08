use serde::Serialize;
use serde_json::Value;

pub const RECORD_LIMIT: usize = 256 * 1024;
pub const DIRECTORY_LIMIT: usize = 4000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: String,
    title: String,
    part: Option<String>,
    completed: bool,
    duration_ms: u64,
    updated_at: u64,
}

pub fn track_folder(record: &Value) -> Option<&str> {
    record["type_tag"].as_str().filter(|value| {
        !value.is_empty()
            && value.len() <= 64
            && value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
    })
}

pub fn entry(record: &Value, tracks: impl FnOnce(&str, &[&str]) -> bool) -> Option<Entry> {
    let title = record["title"].as_str()?.trim();
    if title.is_empty() || title.len() > 1024 {
        return None;
    }
    let page = &record["page_data"];
    let ep = &record["ep"];
    let (id, part) = if let Some(cid) = page["cid"].as_u64().filter(|cid| *cid > 0) {
        let aid = record["avid"].as_u64().filter(|aid| *aid > 0)?;
        (format!("av{aid}:{cid}"), page["part"].as_str())
    } else {
        let episode = ep["episode_id"].as_u64().filter(|episode| *episode > 0)?;
        (format!("ep{episode}"), ep["show_title"].as_str())
    };
    let completed = record["is_completed"].as_bool()?;
    let required: &[_] = match (
        record["media_type"].as_u64(),
        record["has_dash_audio"].as_bool(),
    ) {
        (Some(1), _) => &["index.json", "0.mp4"],
        (Some(2), Some(true)) => &["index.json", "video.m4s", "audio.m4s"],
        (Some(2), Some(false)) => &["index.json", "video.m4s"],
        _ => return None,
    };
    let completed =
        completed && track_folder(record).is_some_and(|folder| tracks(folder, required));
    Some(Entry {
        id,
        title: title.to_owned(),
        part: part
            .filter(|part| !part.is_empty() && part.len() <= 1024)
            .map(str::to_owned),
        completed,
        duration_ms: record["total_time_milli"].as_u64().unwrap_or_default(),
        updated_at: record["time_update_stamp"].as_u64().unwrap_or_default(),
    })
}
