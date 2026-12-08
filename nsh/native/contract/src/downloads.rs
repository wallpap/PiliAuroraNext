use std::{collections::HashSet, sync::Mutex};

use crate::profile::Result;
use serde::Serialize;
use serde_json::Value;

pub mod managed;

pub const RECORD_LIMIT: usize = 256 * 1024;
pub const DIRECTORY_LIMIT: usize = 4000;

#[derive(Clone)]
pub struct Tracks {
    pub video: String,
    pub audio: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub title: String,
    pub part: Option<String>,
    completed: bool,
    duration_ms: u64,
    updated_at: u64,
    #[serde(skip)]
    pub tracks: Option<Tracks>,
}

#[derive(Serialize)]
pub struct Index {
    pub entries: Vec<Entry>,
    pub skipped: usize,
    pub truncated: bool,
}

#[derive(Default)]
pub struct Library {
    current: Mutex<(u32, Option<Index>)>,
}

impl Library {
    pub fn replace(&self, mut index: Index) -> Result<Value> {
        index
            .entries
            .sort_by_key(|entry| (std::cmp::Reverse(entry.updated_at), !entry.completed));
        let mut seen = HashSet::new();
        index.entries.retain(|entry| seen.insert(entry.id.clone()));
        let snapshot = serde_json::to_value(&index).map_err(|_| "无法读取下载索引")?;
        let mut current = self.current.lock().map_err(|_| "无法保存下载索引")?;
        *current = (current.0.wrapping_add(1), Some(index));
        Ok(snapshot)
    }

    pub fn snapshot(&self) -> Result<Value> {
        let current = self.current.lock().map_err(|_| "无法读取下载索引")?;
        serde_json::to_value(&current.1).map_err(|_| "无法读取下载索引".into())
    }

    pub fn entry(&self, id: &str) -> Result<(u32, Entry)> {
        let current = self.current.lock().map_err(|_| "无法读取下载索引")?;
        let entry = current
            .1
            .as_ref()
            .and_then(|index| index.entries.iter().find(|entry| entry.id == id))
            .ok_or("请重新选择旧版下载目录并打开该条目")?;
        Ok((current.0, entry.clone()))
    }

    pub fn revision(&self) -> Option<u32> {
        self.current.lock().ok().map(|current| current.0)
    }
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

pub fn entry(
    record: &Value,
    locate: impl FnOnce(&str, &[&str]) -> Option<Tracks>,
) -> Option<Entry> {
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
    let tracks = if completed {
        track_folder(record).and_then(|folder| locate(folder, required))
    } else {
        None
    };
    Some(Entry {
        id,
        title: title.to_owned(),
        part: part
            .filter(|part| !part.is_empty() && part.len() <= 1024)
            .map(str::to_owned),
        completed: tracks.is_some(),
        duration_ms: record["total_time_milli"].as_u64().unwrap_or_default(),
        updated_at: record["time_update_stamp"].as_u64().unwrap_or_default(),
        tracks,
    })
}
