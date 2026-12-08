use super::*;

impl Catalog {
    pub(super) fn offline_detail(&self, id: &str) -> Result<Detail> {
        let (_, entry) = self.downloads.entry(id)?;
        if entry.tracks.is_none() {
            return Err("此下载条目的媒体文件不齐全或格式暂不可播放".into());
        }
        let part = entry.part.unwrap_or_else(|| entry.title.clone());
        Ok(Detail {
            aid: None,
            author_id: None,
            is_season: false,
            live: None,
            offline: Some(entry.id.clone()),
            collection: None,
            video: VideoCard {
                bvid: format!("offline:{}", entry.id),
                title: entry.title,
                author: String::new(),
                cover: None,
            },
            description: part.clone(),
            parts: vec![Part {
                cid: entry.id.clone(),
                number: 1,
                title: part,
                episode_id: None,
                episode_bvid: None,
            }],
            selected: entry.id,
            explicit_part: true,
        })
    }

    pub(super) fn offline_media(&self, id: &str) -> Result<MediaTicket> {
        let (revision, entry) = self.downloads.entry(id)?;
        let tracks = entry.tracks.ok_or("下载条目的媒体文件不齐全")?;
        self.store_ticket(MediaPlan {
            ticket: 0,
            bvid: format!("offline:{id}"),
            cid: id.to_owned(),
            video: tracks.video,
            audio: tracks.audio,
            kind: MediaKind::Offline,
            role_revision: Some(revision),
        })
    }
}
