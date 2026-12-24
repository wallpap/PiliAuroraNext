use super::*;

const SUBTITLE_TTL: Duration = Duration::from_secs(15 * 60);

pub(super) struct SubtitleSource {
    token: u32,
    role_revision: Option<u32>,
    issued: Instant,
    url: String,
}

#[derive(Serialize)]
pub(super) struct PlaybackMetadata {
    pub(super) tracks: Vec<SubtitleTrack>,
    chapters: Vec<Chapter>,
}

#[derive(Serialize)]
pub(super) struct SubtitleTrack {
    token: u32,
    label: String,
    language: String,
    ai: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Chapter {
    start_ms: u64,
    end_ms: u64,
    title: String,
    cover: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Cue {
    start_ms: u64,
    end_ms: u64,
    text: String,
}

impl Catalog {
    pub(super) fn online_total(
        &self,
        bvid: &str,
        cid: &str,
        expected_revision: Option<u32>,
    ) -> Result<Value> {
        if !valid_bvid(bvid) || !positive_id(cid) {
            return Err("视频或分 P 标识无效".into());
        }
        let session = self.role_account(Role::Heartbeat);
        let revision = role_revision(&session);
        if expected_revision.is_some() && expected_revision != revision {
            return Err("心跳账号已变更，请重新加载".into());
        }
        let result = self.get_data_for(
            "/x/player/online/total",
            &[("bvid", bvid), ("cid", cid)],
            credentials(&session),
        );
        self.check_role(Role::Heartbeat, revision)?;
        let data = result?;
        match &data["total"] {
            Value::String(total) if !total.trim().is_empty() && total.len() <= 32 => {
                Ok(Value::String(total.trim().to_owned()))
            }
            Value::Number(total) if total.is_u64() => Ok(Value::String(total.to_string())),
            _ => Err("观看人数暂不可用".into()),
        }
    }

    pub(super) fn playback_metadata(
        &self,
        bvid: &str,
        cid: &str,
        episode: Option<&str>,
        expected_revision: Option<u32>,
    ) -> Result<PlaybackMetadata> {
        if !valid_bvid(bvid) || !positive_id(cid) || episode.is_some_and(|id| !positive_id(id)) {
            return Err("视频或分 P 标识无效".into());
        }
        let session = self.role_account(Role::Video);
        let revision = role_revision(&session);
        if expected_revision.is_some() && expected_revision != revision {
            return Err("播放账号已变更，请重新加载".into());
        }
        const PATH: &str = "/x/player/wbi/v2";
        let data = match episode {
            Some(id) => self.signed_role(
                PATH,
                &[("bvid", bvid), ("cid", cid), ("ep_id", id)],
                Role::Video,
                &session,
            ),
            None => self.signed_role(PATH, &[("bvid", bvid), ("cid", cid)], Role::Video, &session),
        }?;
        Ok(PlaybackMetadata {
            chapters: chapters(&data["view_points"]),
            tracks: self.register_tracks(&data["subtitle"]["subtitles"], revision)?,
        })
    }

    fn register_tracks(&self, items: &Value, revision: Option<u32>) -> Result<Vec<SubtitleTrack>> {
        let mut sources = self
            .subtitle_tracks
            .lock()
            .map_err(|_| "字幕列表暂不可用")?;
        sources.retain(|source| source.issued.elapsed() < SUBTITLE_TTL);
        let mut seen = HashSet::new();
        let mut tracks: Vec<_> = items
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|track| {
                let language = track["lan"].as_str().unwrap_or_default().trim();
                let label = track["lan_doc"]
                    .as_str()
                    .map(str::trim)
                    .filter(|label| !label.is_empty())
                    .unwrap_or(language);
                if label.is_empty() {
                    return None;
                }
                let url = subtitle_url(track["subtitle_url"].as_str()?)?;
                if !seen.insert(url.clone()) {
                    return None;
                }
                let language = language
                    .chars()
                    .take(32)
                    .collect::<String>()
                    .to_ascii_lowercase();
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
                    ai: track["type"].as_u64() == Some(1) || language.starts_with("ai"),
                    language,
                })
            })
            .take(32)
            .collect();
        // Match Flutter's Subtitle.compareTo, retaining server order within a group.
        tracks.sort_by_key(|track| (!track.language.contains("zh"), track.ai));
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

fn chapters(items: &Value) -> Vec<Chapter> {
    let mut chapters: Vec<_> = items
        .as_array()
        .into_iter()
        .flatten()
        .filter(|point| point["type"].as_u64() == Some(2))
        .filter_map(|point| {
            let start = point["from"].as_u64()?;
            let end = point["to"].as_u64()?;
            let title = point["content"].as_str()?.trim();
            if start >= end || end > 604_800 || title.is_empty() {
                return None;
            }
            Some(Chapter {
                start_ms: start * 1000,
                end_ms: end * 1000,
                title: title.chars().take(160).collect(),
                cover: point["imgUrl"].as_str().and_then(image_source),
            })
        })
        .take(512)
        .collect();
    chapters.sort_by_key(|chapter| chapter.start_ms);
    chapters.dedup_by_key(|chapter| chapter.start_ms);
    // Each instant belongs to at most one chapter. Preserve genuine gaps.
    for index in 1..chapters.len() {
        let next = chapters[index].start_ms;
        let previous = &mut chapters[index - 1];
        previous.end_ms = previous.end_ms.min(next);
    }
    chapters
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::serve_for;
    use serde_json::json;
    use std::{net::TcpListener, thread};

    #[test]
    fn online_total_uses_the_heartbeat_role_and_preserves_display_units() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let revision = profile.role_account(Role::Heartbeat).unwrap().revision;
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            profile: Some(profile),
            ..Catalog::default()
        };
        let request = |role| {
            serde_json::from_value(json!({
                "action":"onlineTotal","roleRevision":role,"bvid":"BV1xx411c7mD","cid":"123"
            }))
            .unwrap()
        };
        assert!(catalog.query(request(revision + 1)).is_err());
        let server = thread::spawn(move || {
            serve_for(
                &listener,
                "sample-b",
                r#"{"code":0,"data":{"total":"1.2万"}}"#,
                || {},
            )
            .0
        });
        assert_eq!(catalog.query(request(revision)).unwrap(), "1.2万");
        let path = server.join().unwrap();
        assert!(path.starts_with("GET /x/player/online/total?bvid=BV1xx411c7mD&cid=123 "));
    }

    #[test]
    fn a_single_video_role_request_returns_chapters_and_opaque_subtitle_choices() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let revision = profile.role_account(Role::Video).unwrap().revision;
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            signing_key: Mutex::new(Some((Instant::now(), "test-key".into()))),
            profile: Some(profile.clone()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":{
                "view_points":[
                    {"type":2,"from":12,"to":18,"content":" B ","imgUrl":"https://example.org/b.jpg"},
                    {"type":2,"from":0,"to":14,"content":"A","imgUrl":"//i0.hdslb.com/a.jpg?private"},
                    {"type":2,"from":12,"to":20,"content":"duplicate"},
                    {"type":1,"from":18,"to":20,"content":"unrelated"},
                    {"type":2,"from":20,"to":19,"content":"reversed"},
                    {"type":2,"from":22,"to":604801,"content":"invalid"},
                    {"type":2,"from":24,"to":25,"content":" "}
                ],
                "subtitle":{"subtitles":[
                    {"lan":"en","subtitle_url":"//i0.hdslb.com/en.json"},
                    {"lan":"ai-zh","lan_doc":"中文","subtitle_url":"//i0.hdslb.com/ai.json"},
                    {"lan":"zh-CN","lan_doc":" 简体 ","subtitle_url":"//i0.hdslb.com/cn.json?private"},
                    {"lan":"fr","type":1,"subtitle_url":"//i0.hdslb.com/fr.json"},
                    {"lan":"en","subtitle_url":"//i0.hdslb.com/en.json"},
                    {"lan":"zh","subtitle_url":"//example.org/external.json"}
                ]}
            }});
            serve_for(&listener, "sample-b", &response.to_string(), || {}).0
        });
        let request = |role| {
            serde_json::from_value(json!({
                "action":"playbackMetadata","roleRevision":role,
                "bvid":"BV1xx411c7mD","cid":"123","episode":"456"
            }))
            .unwrap()
        };
        let result = catalog.query(request(revision)).unwrap();
        let path = server.join().unwrap();
        assert!(path.starts_with("GET /x/player/wbi/v2?"));
        assert!(path.contains("ep_id=456") && path.contains("cid=123"));
        assert_eq!(
            result["chapters"],
            json!([
                {"startMs":0,"endMs":12000,"title":"A","cover":"https://i0.hdslb.com/a.jpg"},
                {"startMs":12000,"endMs":18000,"title":"B","cover":null}
            ])
        );
        let tracks = result["tracks"].as_array().unwrap();
        assert_eq!(tracks.len(), 4);
        assert_eq!(tracks[0]["label"], "简体");
        assert_eq!(tracks[0]["language"], "zh-cn");
        assert_eq!(tracks[0]["ai"], false);
        assert_eq!(tracks[1]["ai"], true);
        assert_eq!(tracks[2]["label"], "en");
        assert_eq!(tracks[3]["ai"], true);
        assert!(!result["tracks"].to_string().contains("hdslb"));
        let token = tracks[0]["token"].as_u64().unwrap() as u32;
        profile
            .command(Command::Assign {
                revision: 1,
                role: Role::Video,
                uid: None,
            })
            .unwrap();
        assert!(
            catalog
                .query(request(revision))
                .unwrap_err()
                .contains("账号")
        );
        assert!(
            catalog
                .query(Query::SubtitleCues { token })
                .unwrap_err()
                .contains("账号")
        );
    }

    #[test]
    fn invalid_or_missing_view_points_leave_subtitles_usable() {
        assert!(chapters(&Value::Null).is_empty());
        let points = chapters(&json!([
            {"type":2,"from":1,"to":2,"content":"one"},
            {"type":2,"from":4,"to":6,"content":"two"}
        ]));
        assert_eq!((points[0].end_ms, points[1].start_ms), (2000, 4000));
        let catalog = Catalog::default();
        assert!(
            catalog
                .playback_metadata("BV1xx411c7mD", "0", None, None)
                .is_err()
        );
        assert!(
            catalog
                .playback_metadata("BV1xx411c7mD", "1", Some("x"), None)
                .is_err()
        );
    }

    #[test]
    fn projects_sorted_cues_on_the_media_timeline() {
        let source = br#"{"body":[
            {"from":4.251,"to":5.75,"content":" tail "},
            {"from":0.125,"to":1.5,"content":"start"},
            {"from":3,"to":2,"content":"reversed"},
            {"from":1,"to":2,"content":"  "}
        ]}"#;
        let entries = parse_cues(source).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(
            (entries[0].start_ms, entries[0].end_ms, &*entries[0].text),
            (125, 1500, "start")
        );
        assert_eq!(
            (entries[1].start_ms, entries[1].end_ms, &*entries[1].text),
            (4251, 5750, "tail")
        );
        assert!(parse_cues(br#"{"unexpected":[]}"#).is_err());
    }

    #[test]
    fn accepts_only_https_subtitle_cdn_addresses() {
        assert_eq!(
            subtitle_url("//aisubtitle.hdslb.com/cue.json").as_deref(),
            Some("https://aisubtitle.hdslb.com/cue.json")
        );
        assert!(subtitle_url("http://i0.hdslb.com/a.json").is_none());
        assert!(subtitle_url("https://i0.hdslb.com.other.example/cue.json").is_none());
        assert!(subtitle_url("https://token@i0.hdslb.com/cue.json").is_none());
    }
}
