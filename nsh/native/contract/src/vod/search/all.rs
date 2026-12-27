use super::*;

#[derive(Serialize)]
pub(super) struct Extras {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    users: Vec<categories::Entry>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    media: Vec<categories::Entry>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    activities: Vec<Activity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    contest: Option<Contest>,
}

#[derive(Serialize)]
struct Activity {
    id: String,
    title: String,
    cover: Option<String>,
    description: String,
    live: bool,
}

#[derive(Serialize)]
struct Contest {
    id: String,
    title: String,
    stage: String,
    home: Team,
    away: Team,
    room: Option<String>,
    playback: Option<String>,
    status: Option<u64>,
    start: Option<u64>,
}

#[derive(Serialize)]
struct Team {
    name: String,
    logo: Option<String>,
    score: Option<u64>,
}

fn text(value: &Value) -> String {
    strip_highlights(value.as_str().unwrap_or_default())
        .trim()
        .to_owned()
}

fn activity(row: &Value) -> Option<Activity> {
    let url = row["url"].as_str()?;
    if !url.starts_with("https://live.bilibili.com/")
        && !url.starts_with("http://live.bilibili.com/")
    {
        return None;
    }
    let ContentLink::Live(id) = content_link(url).ok()? else {
        return None;
    };
    let title = text(&row["title"]);
    if title.is_empty() || !crate::profile::valid_uid(&id) {
        return None;
    }
    Some(Activity {
        id,
        title,
        cover: row["cover"]
            .as_str()
            .and_then(|url| thumbnail(url, "480w_270h_1c")),
        description: text(&row["desc"]).chars().take(180).collect(),
        live: row["status"] == 1,
    })
}

fn playback(input: &str) -> Option<String> {
    match content_link(input).ok()? {
        ContentLink::Video(id, Some(page)) => {
            Some(format!("https://www.bilibili.com/video/{id}?p={page}"))
        }
        ContentLink::Video(id, None) => Some(id),
        _ => None,
    }
}

fn team(row: &Value, score: &Value) -> Option<Team> {
    let name = text(&row["title"]);
    if name.is_empty() {
        return None;
    }
    Some(Team {
        name,
        logo: row["logoFull"]
            .as_str()
            .and_then(|url| thumbnail(url, "160w_160h_1c")),
        score: score.as_u64(),
    })
}

fn contest(row: &Value) -> Option<Contest> {
    Some(Contest {
        id: blacklist::uid(&row["ID"])?.to_string(),
        title: text(&row["season"]["title"]),
        stage: text(&row["gameStage"]),
        home: team(&row["homeTeam"], &row["homeScore"])?,
        away: team(&row["awayTeam"], &row["awayScore"])?,
        room: blacklist::uid(&row["liveRoom"]).map(|id| id.to_string()),
        playback: row["playback"].as_str().and_then(playback),
        status: row["contestStatus"].as_u64(),
        start: row["stime"].as_u64(),
    })
}

pub(super) fn search_groups(
    groups: Vec<Value>,
    filter: Option<&filtering::AuthorFilter<'_>>,
) -> (Vec<Value>, Extras) {
    let mut videos = Vec::new();
    let mut users = Vec::new();
    let mut media = Vec::new();
    let mut activities = Vec::new();
    let mut rooms = HashSet::new();
    let mut first_contest = None;
    for mut group in groups {
        if relevance::is_ad(&group) {
            continue;
        }
        let Some(Value::Array(rows)) = group.get_mut("data").map(Value::take) else {
            continue;
        };
        match group["result_type"].as_str() {
            Some("video") => videos.extend(rows),
            Some("bili_user") => users.extend(rows),
            Some("media_bangumi" | "media_ft") => media.extend(rows),
            Some("activity") => activities.extend(
                rows.iter()
                    .filter(|row| !relevance::is_ad(row))
                    .filter_map(activity)
                    .filter(|item| rooms.insert(item.id.clone())),
            ),
            Some("esports") if first_contest.is_none() => {
                first_contest = rows
                    .first()
                    .filter(|row| !relevance::is_ad(row))
                    .and_then(|row| contest(&row["contest"][0]));
            }
            _ => {}
        }
    }
    let user = Target::User {
        order: Default::default(),
        group: Default::default(),
    };
    let extras = Extras {
        users: user.entries(&users, filter),
        media: Target::Bangumi {}.entries(&media, None),
        activities,
        contest: first_contest,
    };
    (videos, extras)
}
