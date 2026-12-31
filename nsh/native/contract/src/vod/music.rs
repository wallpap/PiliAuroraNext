use super::{library::MutationError, *};
use serde_json::json;

#[cfg(test)]
mod tests;

fn valid_id(id: &str) -> bool {
    (3..=64).contains(&id.len())
        && id.starts_with("MA")
        && id.bytes().all(|c| c.is_ascii_alphanumeric())
}

pub(super) fn link(url: &Url) -> Option<ContentLink> {
    let path = url.path().strip_suffix('/').unwrap_or(url.path());
    if !matches!(
        path,
        "/pc/music-detail" | "/h5/music-detail" | "/h5-music-detail"
    ) {
        return None;
    }
    let mut ids = url.query_pairs().filter(|(name, _)| name == "music_id");
    let (_, id) = ids.next()?;
    (valid_id(&id) && ids.next().is_none()).then(|| ContentLink::Music(id.into_owned()))
}

fn text(value: &Value) -> Option<&str> {
    value.as_str().map(str::trim).filter(|s| !s.is_empty())
}

fn identifier(value: &Value) -> Option<String> {
    blacklist::uid(value).map(|n| n.to_string())
}

fn detail(data: &Value, id: &str) -> Result<Value> {
    if !data["music_id"].is_null() && data["music_id"] != id {
        return Err("音乐标识不匹配，请重新打开".into());
    }
    let title = text(&data["music_title"]).ok_or("音乐详情缺少有效名称")?;
    let artists: Vec<_> = data["artists_list"].as_array().into_iter().flatten()
        .filter(|row| row.is_object()).map(|row| json!({
            "name": text(&row["name"]), "identity": text(&row["identity"]),
            "mid": identifier(&row["mid"]), "face": text(&row["face"]).and_then(|src| thumbnail(src, "64w_64h_1c")),
        })).collect();
    let badges: Vec<_> = data["achievement"]
        .as_array()
        .into_iter()
        .flatten()
        .chain([&data["music_rank"], &data["recreation_rank"]])
        .filter_map(text)
        .collect();
    let hot = &data["hot_song_heat"];
    let mut heat = BTreeMap::new();
    for point in hot["song_heat"].as_array().into_iter().flatten() {
        if let (Some(date @ 1..=253_402_300_799), Some(value)) =
            (point["date"].as_u64(), point["heat"].as_u64())
        {
            heat.insert(date, value);
        }
    }
    let trend: Vec<_> = heat
        .into_iter()
        .map(|(date, heat)| json!({"date":date,"heat":heat}))
        .collect();
    let mv = identifier(&data["mv_cid"]).and_then(|cid| {
        let address = text(&data["mv_bvid"])
            .filter(|s| valid_bvid(s))
            .map(str::to_owned)
            .or_else(|| identifier(&data["mv_aid"]).map(|aid| format!("av{aid}")))?;
        Some(json!({"address":address, "cid":cid}))
    });
    // A music ID, an MV's aid and a discussion oid are separate identifiers.
    let comment = &data["music_comment"];
    let oid = if comment["page_type"].is_null() || blacklist::uid(&comment["page_type"]) == Some(47)
    {
        identifier(&comment["oid"])
    } else {
        None
    };
    Ok(json!({
        "id":id, "title":title, "artists":artists, "badges":badges, "mv":mv,
        "cover":text(&data["mv_cover"]).and_then(image_source),
        "original":text(&data["origin_artist"]).or_else(|| text(&data["origin_artist_list"])),
        "published":text(&data["music_publish"]), "album":text(&data["album"]), "source":text(&data["music_source"]),
        "heat":hot["last_heat"].as_u64(), "trend":trend, "plays":data["listen_pv"].as_u64(),
        "uses":data["music_relation"].as_u64(), "oid":oid, "likes":data["wish_count"].as_u64(),
        "liked":data["wish_listen"] == true || data["wish_listen"] == 1,
    }))
}

impl Catalog {
    pub(super) fn music_tags(&self, bvid: &str, cid: &str, revision: Option<u32>) -> Result<Value> {
        if !valid_bvid(bvid) || !crate::profile::valid_uid(cid) {
            return Err("视频标识无效".into());
        }
        let reader = self.main_reader(revision)?;
        let result = self.get_data_for(
            "/x/web-interface/view/detail/tag",
            &[("bvid", bvid), ("cid", cid)],
            credentials(&reader),
        );
        self.check_role(Role::Main, role_revision(&reader))?;
        let data = result?;
        let mut seen = HashSet::new();
        let mut tags = Vec::new();
        for tag in data.as_array().ok_or("未能读取视频标签")? {
            if tag["tag_type"] == "bgm"
                && let Some(id) = text(&tag["music_id"])
                && valid_id(id)
                && seen.insert(id)
            {
                tags.push(json!({"id":id, "name":text(&tag["tag_name"]).unwrap_or(id)}));
            }
        }
        Ok(tags.into())
    }

    pub(super) fn music_detail(&self, id: &str, revision: Option<u32>) -> Result<Value> {
        if !valid_id(id) {
            return Err("音乐标识无效".into());
        }
        let reader = self.main_reader(revision)?;
        with_access(
            &self.music_writes,
            (revision.unwrap_or_default(), id.to_owned()),
            false,
            || {
                let data = self.signed_role(
                    "/x/copyright-music-publicity/bgm/detail",
                    &[("music_id", id), ("relation_from", "bgm_page")],
                    Role::Main,
                    &reader,
                )?;
                detail(&data, id)
            },
        )
    }

    pub(super) fn music_wish(&self, id: &str, active: bool, revision: u32) -> Result<Value> {
        if !valid_id(id) {
            return Err("音乐标识无效".into());
        }
        with_access(&self.music_writes, (revision, id.to_owned()), true, || {
            let reader = self.main_reader(Some(revision))?;
            let account = credentials(&reader).ok_or("请先登录")?;
            let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
            let fields = [
                ("music_id", id),
                ("state", if active { "1" } else { "2" }),
                ("csrf", csrf),
            ];
            let result = self.post_for(
                "/x/copyright-music-publicity/bgm/wish/update",
                &fields,
                account,
            );
            self.check_role(Role::Main, Some(revision))?;
            Ok(match result {
                Ok(()) => json!({"state":"applied"}),
                Err(MutationError::Rejected(message)) => {
                    json!({"state":"rejected","message":message})
                }
                Err(MutationError::Unknown) => json!({"state":"unknown"}),
            })
        })
    }

    pub(super) fn music_videos(&self, id: &str, revision: Option<u32>) -> Result<Value> {
        if !valid_id(id) {
            return Err("音乐标识无效".into());
        }
        let reader = self.recommend_reader(revision)?;
        let scope = self.discovery_account();
        let result = self.get_data_for(
            "/x/copyright-music-publicity/bgm/recommend_list",
            &[("music_id", id)],
            credentials(&reader),
        );
        self.check_role(Role::Recommend, role_revision(&reader))?;
        let data = result?;
        let rows = match &data["list"] {
            Value::Null => return Ok(json!([])),
            Value::Array(rows) => rows,
            _ => return Err("关联稿件列表无效".into()),
        };
        let filter = self.author_filter(&scope)?;
        let mut seen = HashSet::new();
        let mut videos = Vec::new();
        for row in rows {
            let Some(bvid) = text(&row["bvid"]).filter(|s| valid_bvid(s)) else {
                continue;
            };
            let Some(title) = text(&row["title"]) else {
                continue;
            };
            let cid = identifier(&row["cid"]);
            if filter.contains(&row["up_mid"])
                || filter.contains(&row["mid"])
                || !seen.insert((bvid, cid.clone()))
            {
                continue;
            }
            let mut video = json!({
                "bvid":bvid, "cid":cid, "title":title, "author":text(&row["up_nick_name"]).unwrap_or_default(),
                "cover":text(&row["cover"]).and_then(|s| thumbnail(s, "320w_180h_1c")),
                "views":row["play"].as_u64(), "danmaku":row["danmu"].as_u64(),
                "duration":row["duration"].as_u64(), "badge":text(&row["label_list"][0]["name"]),
            });
            // VideoRow treats absent counts differently from a reported zero.
            video
                .as_object_mut()
                .unwrap()
                .retain(|_, value| !value.is_null());
            videos.push(video);
        }
        self.check_role(Role::Recommend, role_revision(&reader))?;
        self.check_discovery_account(&scope)?;
        Ok(videos.into())
    }
}
