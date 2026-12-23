use super::*;
use crate::search_input::recordable;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Board {
    Trending,
    Ranking,
    Discover,
}

#[derive(Serialize)]
pub(in crate::vod) struct Word {
    keyword: String,
    title: String,
    icon: Option<String>,
    live: bool,
    reason: Option<String>,
    pinned: bool,
}

impl Catalog {
    pub(in crate::vod) fn search_board(&self, board: Board, revision: u32) -> Result<Vec<Word>> {
        let profile = self.profile.as_ref().ok_or("无法读取搜索设置")?;
        let check = || profile.search_board_account(revision, !matches!(board, Board::Discover));
        let account = check()?;
        let limit = if matches!(board, Board::Ranking) {
            30
        } else {
            10
        };
        let bytes = match board {
            // The app endpoint has a public feed. Never forward web cookies or a draft to it.
            Board::Discover => self.get_url(
                &format!("{}/x/v2/search/recommend?build=8430300&channel=master&version=8.43.0&c_locale=zh_CN&mobi_app=android&platform=android&s_locale=zh_CN&from=2", self.app_origin),
                REFERER,
                None,
                REQUEST_TIMEOUT,
            ),
            Board::Trending | Board::Ranking => self.get_bytes_for(
                    &format!("/x/v2/search/trending/ranking?limit={limit}"),
                    account.as_deref(),
                ),
        };
        check()?;
        let data = Self::decode_data(bytes?)?;
        let mut seen = HashSet::new();
        let mut words = Vec::new();
        if matches!(board, Board::Ranking) {
            append(&mut words, &mut seen, &data["top_list"], true, 5);
        }
        append(&mut words, &mut seen, &data["list"], false, limit);
        Ok(words)
    }
}

fn plain(value: &Value) -> Option<&str> {
    value.as_str().map(str::trim).filter(|text| {
        !text.is_empty()
            && text.chars().count() <= 120
            && !text.contains(['<', '>'])
            && !text.chars().any(char::is_control)
    })
}

fn append(
    words: &mut Vec<Word>,
    seen: &mut HashSet<String>,
    rows: &Value,
    pinned: bool,
    limit: usize,
) {
    words.extend(
        rows.as_array()
            .into_iter()
            .flatten()
            .filter_map(|row| {
                let keyword = plain(&row["keyword"])?;
                if !recordable(keyword) || !seen.insert(keyword.to_lowercase()) {
                    return None;
                }
                Some(Word {
                    keyword: keyword.into(),
                    title: plain(&row["show_name"]).unwrap_or(keyword).into(),
                    icon: row["icon"].as_str().and_then(image_source),
                    live: row["show_live_icon"].as_bool().unwrap_or(false),
                    reason: plain(&row["recommend_reason"]).map(|s| s.replacen('·', " ", 1)),
                    pinned,
                })
            })
            .take(limit),
    );
}
