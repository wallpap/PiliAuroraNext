use super::*;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Target {
    Video {},
    All {},
    User {
        #[serde(default)]
        order: UserOrder,
        #[serde(default)]
        group: UserGroup,
    },
    Bangumi {},
    Cinema {},
    Live {},
    LiveUser {},
    Article {
        #[serde(default)]
        order: ArticleOrder,
        #[serde(default, rename = "categoryId")]
        category_id: ArticleCategory,
    },
}

impl Default for Target {
    fn default() -> Self {
        Self::Video {}
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ArticleOrder {
    #[default]
    Totalrank,
    Pubdate,
    Click,
    Attention,
    Scores,
}

#[derive(Deserialize)]
#[serde(try_from = "u8")]
pub struct ArticleCategory(String);

impl Default for ArticleCategory {
    fn default() -> Self {
        Self("0".into())
    }
}

impl TryFrom<u8> for ArticleCategory {
    type Error = &'static str;

    fn try_from(id: u8) -> std::result::Result<Self, Self::Error> {
        match id {
            0 | 2 | 1 | 28 | 3 | 29 | 16 | 17 | 41 => Ok(Self(id.to_string())),
            _ => Err("专栏分区无效"),
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UserOrder {
    #[default]
    Default,
    FansDesc,
    FansAsc,
    LevelDesc,
    LevelAsc,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UserGroup {
    #[default]
    All,
    Up,
    Common,
    Verified,
}

// Only pass identifiers to the space, season, room and article routes. Search
// responses can also contain unrelated URLs, account state and nested videos.
#[derive(Serialize)]
pub(in crate::vod) struct Entry {
    id: String,
    title: String,
    cover: Option<String>,
    #[serde(flatten)]
    info: Info,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Info {
    User {
        fans: Option<u64>,
        videos: Option<u64>,
        signature: String,
    },
    Season {
        label: String,
        areas: String,
        progress: String,
    },
    Live {
        author: String,
        area: String,
        #[serde(skip_serializing_if = "String::is_empty")]
        watched: String,
    },
    LiveUser {
        mid: String,
        area: String,
        fans: Option<u64>,
        streaming: bool,
    },
    Article {
        category: String,
        description: String,
        views: Option<u64>,
    },
}

impl Target {
    pub(super) fn parameters(&self) -> Vec<(&'static str, &str)> {
        let mut params = Vec::new();
        let kind = match self {
            Self::Video {} => "video",
            Self::All {} => "all",
            Self::Bangumi {} => "media_bangumi",
            Self::Cinema {} => "media_ft",
            Self::Live {} => "live_room",
            Self::LiveUser {} => "live_user",
            Self::Article { order, category_id } => {
                let order = match order {
                    ArticleOrder::Totalrank => "totalrank",
                    ArticleOrder::Pubdate => "pubdate",
                    ArticleOrder::Click => "click",
                    ArticleOrder::Attention => "attention",
                    ArticleOrder::Scores => "scores",
                };
                params.extend([("order", order), ("category_id", category_id.0.as_str())]);
                "article"
            }
            Self::User { order, group } => {
                let (field, sort) = match order {
                    UserOrder::Default => ("", "0"),
                    UserOrder::FansDesc => ("fans", "0"),
                    UserOrder::FansAsc => ("fans", "1"),
                    UserOrder::LevelDesc => ("level", "0"),
                    UserOrder::LevelAsc => ("level", "1"),
                };
                let group = match group {
                    UserGroup::All => "0",
                    UserGroup::Up => "1",
                    UserGroup::Common => "2",
                    UserGroup::Verified => "3",
                };
                if !field.is_empty() {
                    params.push(("order", field));
                }
                params.extend([("order_sort", sort), ("user_type", group)]);
                "bili_user"
            }
        };
        params.push(("search_type", kind));
        params
    }

    fn entry(&self, row: &Value) -> Option<Entry> {
        let text = |key: &str| strip_highlights(row[key].as_str().unwrap_or_default().trim());
        let image = |key: &str, size| thumbnail(row[key].as_str()?, size);
        let (key, title, cover, info) = match self {
            Self::Video {} | Self::All {} => return None,
            Self::User { .. } => (
                "mid",
                text("uname"),
                image("upic", "160w_160h_1c"),
                Info::User {
                    fans: row["fans"].as_u64(),
                    videos: row["videos"].as_u64(),
                    signature: text("usign"),
                },
            ),
            Self::Live {} => (
                "roomid",
                text("title"),
                image("cover", "480w_270h_1c").or_else(|| image("user_cover", "480w_270h_1c")),
                Info::Live {
                    author: text("uname"),
                    area: text("cate_name"),
                    watched: row["watched_show"]["text_large"]
                        .as_str()
                        .unwrap_or_default()
                        .trim()
                        .to_owned(),
                },
            ),
            Self::LiveUser {} => (
                "roomid",
                text("uname"),
                image("uface", "160w_160h_1c"),
                Info::LiveUser {
                    mid: blacklist::uid(&row["uid"])?.to_string(),
                    area: text("cate_name"),
                    fans: row["attentions"].as_u64(),
                    streaming: row["is_live"] == 1 || row["live_status"] == 1,
                },
            ),
            Self::Article { .. } => (
                "id",
                text("title"),
                row["image_urls"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find_map(|url| thumbnail(url.as_str()?, "320w_200h_1c")),
                Info::Article {
                    category: text("category_name"),
                    description: text("desc").chars().take(180).collect(),
                    views: row["view"].as_u64(),
                },
            ),
            Self::Bangumi {} | Self::Cinema {} => (
                "season_id",
                text("title"),
                image("cover", "180w_240h_1c"),
                Info::Season {
                    label: text("season_type_name"),
                    areas: text("areas"),
                    progress: text("index_show"),
                },
            ),
        };
        if title.trim().is_empty() {
            return None;
        }
        Some(Entry {
            id: blacklist::uid(&row[key])?.to_string(),
            title,
            cover,
            info,
        })
    }
    pub(super) fn entries(
        &self,
        rows: &[Value],
        filter: Option<&filtering::AuthorFilter<'_>>,
    ) -> Vec<Entry> {
        let key = if matches!(self, Self::Live {} | Self::LiveUser {}) {
            "uid"
        } else {
            "mid"
        };
        let mut seen = HashSet::new();
        rows.iter()
            .filter(|row| !relevance::is_ad(row))
            .filter(|row| !filter.is_some_and(|filter| filter.contains(&row[key])))
            .filter_map(|row| self.entry(row))
            .filter(|item| seen.insert(item.id.clone()))
            .collect()
    }
}
