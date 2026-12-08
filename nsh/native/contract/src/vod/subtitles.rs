use super::*;

const SUBTITLE_TTL: Duration = Duration::from_secs(15 * 60);

pub(super) struct SubtitleSource {
    token: u32,
    role_revision: Option<u32>,
    issued: Instant,
    url: String,
}

#[derive(Serialize)]
pub(super) struct SubtitleTrack {
    token: u32,
    label: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Cue {
    start_ms: u64,
    end_ms: u64,
    text: String,
}

impl Catalog {
    pub(super) fn subtitle_tracks(
        &self,
        bvid: &str,
        cid: &str,
        episode: Option<&str>,
    ) -> Result<Vec<SubtitleTrack>> {
        if !valid_bvid(bvid) || !positive_id(cid) || episode.is_some_and(|id| !positive_id(id)) {
            return Err("字幕所属的视频标识无效".into());
        }
        let session = self.role_account(Role::Video);
        let revision = role_revision(&session);
        const PATH: &str = "/x/player/wbi/v2";
        let data = match episode {
            Some(id) => self.signed_role(
                PATH,
                [("bvid", bvid), ("cid", cid), ("ep_id", id)],
                Role::Video,
                &session,
            ),
            None => self.signed_role(PATH, [("bvid", bvid), ("cid", cid)], Role::Video, &session),
        }?;
        let mut sources = self
            .subtitle_tracks
            .lock()
            .map_err(|_| "字幕列表暂不可用")?;
        sources.retain(|source| source.issued.elapsed() < SUBTITLE_TTL);
        let mut seen = HashSet::new();
        let tracks = data["subtitle"]["subtitles"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|track| {
                let url = subtitle_url(track["subtitle_url"].as_str()?)?;
                if !seen.insert(url.clone()) {
                    return None;
                }
                let label = track["lan_doc"]
                    .as_str()
                    .or_else(|| track["lan"].as_str())?;
                let token = self.next_ticket.fetch_add(1, Ordering::Relaxed);
                if sources.len() >= 128 {
                    sources.pop_front();
                }
                sources.push_back(SubtitleSource {
                    token,
                    role_revision: revision,
                    issued: Instant::now(),
                    url,
                });
                Some(SubtitleTrack {
                    token,
                    label: label.chars().take(64).collect(),
                })
            })
            .take(32)
            .collect();
        Ok(tracks)
    }

    pub(super) fn subtitle_cues(&self, token: u32) -> Result<Vec<Cue>> {
        let (url, revision) = self
            .subtitle_tracks
            .lock()
            .ok()
            .and_then(|sources| {
                let source = sources.iter().find(|source| {
                    source.token == token && source.issued.elapsed() < SUBTITLE_TTL
                })?;
                Some((source.url.clone(), source.role_revision))
            })
            .ok_or("字幕列表已过期，请重新打开")?;
        self.check_role(Role::Video, revision)?;
        let bytes = self.get_url(&url, REFERER, None, REQUEST_TIMEOUT);
        self.check_role(Role::Video, revision)?;
        parse_cues(&bytes?)
    }
}

fn subtitle_url(path: &str) -> Option<String> {
    let url = Url::options()
        .base_url(Url::parse(REFERER).ok().as_ref())
        .parse(path)
        .ok()?;
    (url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url
            .domain()
            .is_some_and(|host| host.ends_with(".hdslb.com")))
    .then(|| url.to_string())
}

fn parse_cues(bytes: &[u8]) -> Result<Vec<Cue>> {
    let response: Value = serde_json::from_slice(bytes).map_err(|_| "无法解析字幕")?;
    let body = response["body"].as_array().ok_or("字幕响应缺少正文")?;
    let to_ms = |time: &Value| {
        time.as_f64()
            .filter(|value| (0.0..=604_800.0).contains(value))
            .map(|value| (value * 1000.0).round() as u64)
    };
    let mut cues: Vec<_> = body
        .iter()
        .filter_map(|cue| {
            let start_ms = to_ms(&cue["from"])?;
            let end_ms = to_ms(&cue["to"])?;
            let text = cue["content"].as_str()?.trim();
            (end_ms > start_ms && !text.is_empty() && text.chars().count() <= 300).then(|| Cue {
                start_ms,
                end_ms,
                text: text.to_owned(),
            })
        })
        .take(12_000)
        .collect();
    cues.sort_by_key(|cue| cue.start_ms);
    Ok(cues)
}
