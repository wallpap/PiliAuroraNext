use super::*;
use crate::search_input::{collection_command, recordable};

const LIMIT: usize = 50;

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "camelCase")]
pub enum HistoryEdit {
    List,
    Record { keyword: String, revision: u32 },
    Remove { keyword: String },
    Clear,
}

impl Profile {
    // Edits are local to this installation, not to a role. Never rewrite or
    // invalidate the account snapshot (including pending imports) on submit.
    pub(super) fn search_history(&self, edit: HistoryEdit) -> Result<Value> {
        let mut cache = self.searches.lock().map_err(|_| "无法访问搜索历史")?;
        if let HistoryEdit::Record { keyword, revision } = &edit {
            let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
            let snapshot = self.load(&mut state)?;
            if snapshot.revision != *revision
                || snapshot.incognito()
                || snapshot.preferences.record_search_history == Some(false)
                || !recordable(keyword.trim())
            {
                return Ok(Value::Null);
            }
        }
        // Explicit clear also works if the old file is no longer readable.
        if cache.is_none() && !matches!(edit, HistoryEdit::Clear) {
            let mut words: Vec<String> = match self.storage.read(Document::SearchHistory)? {
                Some(bytes) => serde_json::from_slice(&bytes).map_err(|_| "搜索历史格式无效")?,
                None => Vec::new(),
            };
            if words.len() > LIMIT {
                return Err("搜索历史格式无效".into());
            }
            words.retain(|word| !collection_command(word));
            if !words.iter().all(|word| recordable(word)) {
                return Err("搜索历史格式无效".into());
            }
            *cache = Some(words);
        }

        let current = cache.as_deref().unwrap_or_default();
        let next = match edit {
            HistoryEdit::List => return Ok(json!(current)),
            HistoryEdit::Record { keyword, .. } => {
                let keyword = keyword.trim();
                if current.first().is_some_and(|word| word == keyword) {
                    return Ok(json!(current));
                }
                std::iter::once(keyword.to_owned())
                    .chain(
                        current
                            .iter()
                            .filter(|word| !word.eq_ignore_ascii_case(keyword))
                            .cloned(),
                    )
                    .take(LIMIT)
                    .collect()
            }
            HistoryEdit::Remove { keyword } => current
                .iter()
                .filter(|word| **word != keyword)
                .cloned()
                .collect(),
            HistoryEdit::Clear => Vec::new(),
        };
        let bytes = Zeroizing::new(serde_json::to_vec(&next).map_err(|_| "无法保存搜索历史")?);
        self.storage.replace(Document::SearchHistory, &bytes)?;
        *cache = Some(next);
        Ok(json!(*cache))
    }
}
