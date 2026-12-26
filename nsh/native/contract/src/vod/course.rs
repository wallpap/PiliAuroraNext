use super::*;

#[derive(Serialize)]
pub(super) struct Course {
    id: String,
    status: String,
    lessons: Vec<Lesson>,
}

#[derive(Serialize)]
struct Lesson {
    id: String,
    title: String,
    subtitle: String,
    label: String,
    playable: bool,
}

pub(super) fn address(uri: &str) -> Option<String> {
    match content_link(uri) {
        Ok(ContentLink::Course(id)) => Some(format!("pugv{id}")),
        _ => None,
    }
}

impl Catalog {
    pub(super) fn course_detail(&self, key: &str) -> Result<Detail> {
        let (field, id) = if let Some(id) = key.strip_prefix("ep") {
            ("ep_id", id)
        } else {
            ("season_id", key.strip_prefix("ss").ok_or("课堂标识无效")?)
        };
        if !crate::profile::valid_uid(id) {
            return Err("课堂标识无效".into());
        }
        let session = self.role_account(Role::Main);
        let response = self.get_data_for(
            "/pugv/view/web/season",
            &[(field, id)],
            credentials(&session),
        );
        self.check_role(Role::Main, role_revision(&session))?;
        course(&response?, key)
    }

    pub(super) fn course_media(
        &self,
        season: &str,
        id: &str,
        cid: String,
        quality: Option<u64>,
        line: usize,
    ) -> Result<MediaTicket> {
        if ![season, id, &cid]
            .into_iter()
            .all(crate::profile::valid_uid)
        {
            return Err("课堂或课时标识无效".into());
        }
        let session = self.role_account(Role::Video);
        let data = self.signed_role(
            "/pugv/player/web/playurl",
            &[
                ("season_id", season),
                ("ep_id", id),
                ("cid", &cid),
                ("qn", "120"),
                ("fnval", "16"),
                ("fnver", "0"),
                ("fourk", "0"),
            ],
            Role::Video,
            &session,
        )?;
        if data["dash"].is_null() {
            return Err("当前播放账号没有可用的课堂播放源".into());
        }
        self.dash_ticket(
            format!("pugvep{id}"),
            cid,
            &data,
            role_revision(&session),
            quality,
            line,
        )
    }
}

fn course(data: &Value, requested: &str) -> Result<Detail> {
    let id = blacklist::uid(&data["season_id"])
        .ok_or("课堂详情缺少课程编号")?
        .to_string();
    let requested_lesson = requested.strip_prefix("ep");
    if requested
        .strip_prefix("ss")
        .is_some_and(|expected| expected != id)
    {
        return Err("课堂详情与请求目标不符".into());
    }
    let title = data["title"]
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or("课堂详情缺少标题")?;
    let episodes = data["episodes"].as_array().ok_or("课堂详情缺少课时目录")?;
    let mut seen = HashSet::new();
    let mut lessons = Vec::new();
    let mut parts = Vec::new();
    for episode in episodes {
        let Some(number) = blacklist::uid(&episode["id"]) else {
            continue;
        };
        if !seen.insert(number) {
            continue;
        }
        let lesson_id = number.to_string();
        let title = episode["title"]
            .as_str()
            .map(str::trim)
            .filter(|title| !title.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| format!("第 {} 课", lessons.len() + 1));
        // Only enabled video lessons belong to the playback order. All lessons
        // stay in the syllabus, including locked ones and non-video material.
        let cid = blacklist::uid(&episode["cid"]).filter(|_| {
            episode["playable"] == true
                && episode["episode_can_view"] != false
                && (episode["from"].is_null() || episode["from"] == "pugv")
        });
        if let Some(cid) = cid {
            parts.push(Part {
                cid: cid.to_string(),
                number: lessons.len() as u32 + 1,
                title: title.clone(),
                episode_id: Some(lesson_id.clone()),
                episode_bvid: None,
                episode_aid: None,
            });
        }
        lessons.push(Lesson {
            id: lesson_id,
            title,
            subtitle: episode["subtitle"].as_str().unwrap_or_default().to_owned(),
            label: episode["label"].as_str().unwrap_or_default().to_owned(),
            playable: cid.is_some(),
        });
    }
    if requested_lesson.is_some_and(|expected| !lessons.iter().any(|lesson| lesson.id == expected))
    {
        return Err("课堂详情未包含指定课时".into());
    }
    // An explicit unavailable lesson opens its syllabus without starting an
    // unrelated preview. Selecting a season starts its first available lesson.
    let selected = parts
        .iter()
        .find(|part| requested_lesson.is_none() || requested_lesson == part.episode_id.as_deref())
        .and_then(|part| part.episode_id.clone())
        .unwrap_or_default();
    let up = &data["up_info"];
    Ok(Detail {
        aid: None,
        coin_limit: None,
        author_id: blacklist::uid(&up["mid"]).map(|id| id.to_string()),
        is_season: true,
        season: None,
        course: Some(Course {
            id,
            lessons,
            status: data["release_info"].as_str().unwrap_or_default().to_owned(),
        }),
        live: None,
        offline: None,
        intro: Some(VideoIntro {
            avatar: up["avatar"]
                .as_str()
                .and_then(|url| thumbnail(url, "144w_144h_1c")),
            views: data["stat"]["play"].as_u64(),
            danmaku: None,
            replies: None,
            likes: None,
            coins: None,
            favorites: None,
            shares: None,
            published: None,
        }),
        collection: None,
        video: VideoCard {
            bvid: String::new(),
            title: title.to_owned(),
            author: up["uname"].as_str().unwrap_or_default().to_owned(),
            cover: data["cover"]
                .as_str()
                .and_then(|url| thumbnail(url, "640w_360h_1c")),
        },
        description: data["subtitle"].as_str().unwrap_or_default().to_owned(),
        parts,
        selected,
        explicit_part: requested_lesson.is_some(),
    })
}

#[cfg(test)]
mod tests;
