use super::*;
use std::collections::HashSet;

// The readlist endpoint returns the whole collection without pagination.
const MAX_ARTICLES: usize = 500;

#[derive(Serialize)]
pub(super) struct Link {
    id: String,
    title: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::vod) struct Page {
    article_collection: Collection,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Collection {
    #[serde(flatten)]
    link: Link,
    cover: Option<String>,
    author: String,
    mid: Option<String>,
    avatar: Option<String>,
    update_time: Option<u64>,
    words: Option<u64>,
    read: Option<u64>,
    articles_count: Option<u64>,
    articles: Vec<Entry>,
    truncated: bool,
}

#[derive(Serialize)]
struct Entry {
    id: String,
    title: String,
    cover: Option<String>,
    summary: String,
    view: Option<u64>,
    like: Option<u64>,
    reply: Option<u64>,
}

fn text(value: &Value, limit: usize) -> String {
    value
        .as_str()
        .unwrap_or_default()
        .trim()
        .chars()
        .take(limit)
        .collect()
}

fn title(value: &Value, prefix: &str, id: u64) -> String {
    let title = text(value, 512);
    if title.is_empty() {
        format!("{prefix}{id}")
    } else {
        title
    }
}

pub(super) fn link(list: &Value) -> Option<Link> {
    let id = blacklist::uid(&list["id"])?;
    Some(Link {
        id: id.to_string(),
        title: title(&list["name"], "rl", id),
    })
}

fn entry(id: u64, row: &Value) -> Entry {
    let stats = &row["stats"];
    Entry {
        id: id.to_string(),
        title: title(&row["title"], "cv", id),
        cover: row["image_urls"].as_array().and_then(|urls| {
            urls.iter()
                .find_map(|url| thumbnail(url.as_str()?, "320w_200h_1c"))
        }),
        summary: text(&row["summary"], 512),
        view: stats["view"].as_u64(),
        like: stats["like"].as_u64(),
        reply: stats["reply"].as_u64(),
    }
}

pub(super) fn project(id: &str, data: &Value) -> Result<Page> {
    let list = &data["list"];
    let link = link(list).ok_or("专栏文集缺少编号")?;
    if link.id != id {
        return Err("专栏文集与请求目标不符，请重试".into());
    }
    let mut seen = HashSet::new();
    let mut articles = Vec::new();
    let mut truncated = false;
    let rows = data["articles"].as_array().ok_or("专栏文集缺少文章列表")?;
    for row in rows {
        let Some(id) = blacklist::uid(&row["id"]).filter(|id| seen.insert(*id)) else {
            continue;
        };
        if articles.len() == MAX_ARTICLES {
            truncated = true;
            break;
        }
        articles.push(entry(id, row));
    }
    let author = &data["author"];
    Ok(Page {
        article_collection: Collection {
            link,
            cover: list["image_url"]
                .as_str()
                .and_then(|url| thumbnail(url, "320w_200h_1c")),
            author: text(&author["name"], 100),
            mid: blacklist::uid(&author["mid"]).map(|id| id.to_string()),
            avatar: author["face"]
                .as_str()
                .and_then(|url| thumbnail(url, "96w_96h_1c")),
            update_time: list["update_time"].as_u64().filter(|&time| time > 0),
            words: list["words"].as_u64(),
            read: list["read"].as_u64(),
            articles_count: list["articles_count"].as_u64(),
            articles,
            truncated,
        },
    })
}

impl Catalog {
    pub(in crate::vod) fn article_collection(&self, id: &str) -> Result<Page> {
        let session = self.role_account(Role::Main);
        let data = self.get_data_for(
            "/x/article/list/web/articles",
            &[("id", id), ("web_location", "333.1400")],
            credentials(&session),
        )?;
        let result = project(id, &data)?;
        self.check_role(Role::Main, role_revision(&session))?;
        Ok(result)
    }
}
