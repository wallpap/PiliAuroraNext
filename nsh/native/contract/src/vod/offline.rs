use super::*;

impl Catalog {
    pub(super) fn managed(&self) -> Result<&Arc<downloads::managed::Managed>> {
        self.managed_downloads
            .as_ref()
            .ok_or("本机下载目录暂不可用".into())
    }

    pub(super) fn create_download(&self, job: downloads::managed::Job) -> Result<String> {
        if !(valid_bvid(&job.source) || job.source.strip_prefix("ep").is_some_and(positive_id))
            || !positive_id(&job.cid)
            || !(1..=127).contains(&job.quality)
            || job.title.is_empty()
            || job.title.len() > 2048
            || job.part.len() > 2048
        {
            return Err("下载来源或条目信息无效".into());
        }
        self.managed()?.create(&job)
    }

    pub(super) fn start_download(&self, id: &str) -> Result<Value> {
        let downloads = self.managed()?;
        let job = downloads.job(id)?;
        let ticket = if let Some(episode) = job.source.strip_prefix("ep") {
            self.episode_media(episode, job.cid, Some(job.quality), 0)?
        } else {
            self.media(job.source, job.cid, Some(job.quality), 0)?
        };
        let plan = self
            .take_plan(ticket.ticket)
            .ok_or("下载地址已失效，请重试")?;
        downloads.start(id, plan)?;
        Ok(Value::Null)
    }

    fn offline_entry(&self, id: &str) -> Result<(Option<u32>, downloads::Entry)> {
        if id.starts_with("nsh-") {
            self.managed()?.entry(id).map(|entry| (None, entry))
        } else {
            self.downloads
                .entry(id)
                .map(|(revision, entry)| (Some(revision), entry))
        }
    }

    pub(super) fn offline_detail(&self, id: &str) -> Result<Detail> {
        let (_, entry) = self.offline_entry(id)?;
        if entry.tracks.is_none() {
            return Err("此下载条目的媒体文件不齐全或格式暂不可播放".into());
        }
        let part = entry.part.unwrap_or_else(|| entry.title.clone());
        Ok(Detail {
            aid: None,
            coin_limit: None,
            author_id: None,
            is_season: false,
            season: None,
            course: None,
            live: None,
            offline: Some(entry.id.clone()),
            intro: None,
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
                episode_aid: None,
            }],
            selected: entry.id,
            explicit_part: true,
        })
    }

    pub(super) fn offline_media(&self, id: &str) -> Result<MediaTicket> {
        let (revision, entry) = self.offline_entry(id)?;
        let resume_ms = self
            .managed_downloads
            .as_ref()
            .and_then(|storage| storage.resume_ms(&entry));
        let tracks = entry.tracks.ok_or("下载条目的媒体文件不齐全")?;
        let mut ticket = self.store_ticket(MediaPlan {
            ticket: 0,
            bvid: format!("offline:{id}"),
            cid: id.to_owned(),
            video: tracks.video,
            audio: tracks.audio,
            kind: MediaKind::Offline,
            role_revision: revision,
        })?;
        ticket.resume_ms = resume_ms;
        Ok(ticket)
    }
}
