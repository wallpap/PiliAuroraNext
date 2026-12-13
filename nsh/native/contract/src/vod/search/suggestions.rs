use super::*;
use crate::search_input::recordable;

const LIMIT: usize = 8;

// Be stricter than the expression parser: a partial quote, an all-negative
// input or an unfinished URL must not become a literal remote suggestion.
pub(super) fn ordinary_input(term: &str) -> bool {
    recordable(term)
        && term.chars().any(char::is_alphabetic)
        && term
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '+' | '-'))
        && !term.split_whitespace().any(|token| token.starts_with('-'))
        && !["http", "www", "bv"].iter().any(|prefix| {
            term.get(..prefix.len())
                .is_some_and(|start| start.eq_ignore_ascii_case(prefix))
        })
}

impl Catalog {
    pub(in crate::vod) fn search_suggestions(
        &self,
        keyword: &str,
        revision: u32,
    ) -> Result<Vec<String>> {
        let term = keyword.trim();
        if !ordinary_input(term) {
            return Ok(Vec::new());
        }
        let profile = self.profile.as_ref().ok_or("无法读取搜索设置")?;
        profile.suggestion_account(revision)?;
        let path = self.signed_path(
            "/x/web-interface/suggest",
            [
                ("term", term),
                ("highlight", "0"),
                ("spmid", "333.1365"),
                ("web_location", "333.1365"),
            ],
        )?;
        // Signing can require a separate navigation request. Recheck before
        // releasing the term, and again before returning any personalized data.
        let account = profile.suggestion_account(revision)?;
        let bytes = self.get_url(
            &format!("{}{path}", self.origin),
            REFERER,
            account.as_deref(),
            Duration::from_secs(3),
        )?;
        profile.suggestion_account(revision)?;
        let data = Self::decode_data(bytes)?;
        Ok(suggestions(&data["result"]["tag"], term))
    }
}

fn suggestions(tags: &Value, term: &str) -> Vec<String> {
    let mut seen = std::collections::HashSet::from([term.to_lowercase()]);
    tags.as_array()
        .into_iter()
        .flatten()
        .filter_map(|tag| tag["term"].as_str().map(str::trim))
        .filter(|word| {
            recordable(word) && !word.contains(['<', '>']) && seen.insert(word.to_lowercase())
        })
        .take(LIMIT)
        .map(str::to_owned)
        .collect()
}
