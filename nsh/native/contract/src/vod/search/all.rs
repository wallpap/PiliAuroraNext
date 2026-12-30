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
    contest: Option<matches::Contest>,
}

#[derive(Serialize)]
struct Activity {
    id: String,
    title: String,
    cover: Option<String>,
    description: String,
    live: bool,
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
                    .and_then(|row| matches::search_contest(&row["contest"][0]));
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
