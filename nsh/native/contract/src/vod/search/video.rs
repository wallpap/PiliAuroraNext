use super::*;
use regex::{Captures, Regex};
use std::sync::LazyLock;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SearchCard {
    #[serde(flatten)]
    card: filtering::DiscoveryCard,
    #[serde(skip_serializing_if = "Option::is_none")]
    published: Option<u64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    title_list: Vec<TitlePart>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TitlePart {
    text: String,
    is_em: bool,
}

impl SearchCard {
    pub(super) fn from_rows(mut card: filtering::DiscoveryCard, rows: &[&Value]) -> Option<Self> {
        // Discovery positions are one-based and precede author filtering and deduplication.
        let row = rows[card.position - 1];
        let published = row["pubdate"]
            .as_u64()
            .filter(|ts| (1..10_000_000_000).contains(ts));
        let title_list = highlights(row["title"].as_str()?);
        card.video.title = if title_list.is_empty() {
            decode(&card.video.title.replace("<em>", ""))
        } else {
            title_list.iter().map(|part| part.text.as_str()).collect()
        };
        if card.video.title.trim().is_empty() {
            return None;
        }
        Some(Self {
            card,
            published,
            title_list,
        })
    }
}

// Decode once after recognizing markup so escaped angle brackets remain literal.
fn decode(text: &str) -> String {
    static ENTITY: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"&(lt|gt|quot|apos|nbsp|amp|#x[0-9a-fA-F]{1,6}|#[0-9]{1,7});").unwrap()
    });
    ENTITY
        .replace_all(text, |m: &Captures<'_>| {
            let entity = &m[1];
            let character = match entity {
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                "amp" => Some('&'),
                _ => {
                    let code = match entity.strip_prefix("#x") {
                        Some(hex) => u32::from_str_radix(hex, 16),
                        None => entity[1..].parse(),
                    };
                    code.ok()
                        .and_then(char::from_u32)
                        .filter(|c| !c.is_control())
                }
            };
            character.map_or_else(|| m[0].to_owned(), |c| c.to_string())
        })
        .into_owned()
}

fn highlights(raw: &str) -> Vec<TitlePart> {
    static TAG: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"<em(?: class=(?:"keyword"|'keyword'))?>|</em>"#).unwrap());
    let mut parts = Vec::new();
    let mut start = 0;
    let mut is_em = false;
    for tag in TAG.find_iter(raw) {
        if is_em != (tag.as_str() == "</em>") {
            return Vec::new();
        }
        if start < tag.start() {
            parts.push(TitlePart {
                text: decode(&raw[start..tag.start()]),
                is_em,
            });
        }
        is_em = !is_em;
        start = tag.end();
    }
    if is_em || !parts.iter().any(|part| part.is_em) {
        return Vec::new();
    }
    if start < raw.len() {
        parts.push(TitlePart {
            text: decode(&raw[start..]),
            is_em: false,
        });
    }
    parts
}
