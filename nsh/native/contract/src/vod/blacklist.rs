use super::{library::MutationError, *};
use serde_json::json;

const PAGE_SIZE: usize = 50;

#[cfg(test)]
mod tests;

pub(super) fn uid(value: &Value) -> Option<u64> {
    value.as_u64().filter(|mid| *mid > 0).or_else(|| {
        let text = value.as_str()?;
        crate::profile::valid_uid(text).then(|| text.parse().ok())?
    })
}

struct Page {
    rows: Vec<(u64, Value)>,
    total: Option<u64>,
}

impl Catalog {
    fn read_blacklist(&self, account: &Credentials, page: u32, timeout: Duration) -> Result<Page> {
        let csrf = account.csrf().ok_or("主账号缺少过滤请求凭据")?;
        let query = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs([
                ("pn", page.to_string().as_str()),
                ("ps", &PAGE_SIZE.to_string()),
                ("re_version", "0"),
                ("jsonp", "jsonp"),
                ("csrf", csrf),
            ])
            .finish();
        let url = format!("{}/x/relation/blacks?{query}", self.origin);
        let mut data = Self::decode_data(self.get_url(&url, REFERER, Some(account), timeout)?)?;
        let rows = match data.get_mut("list").map(Value::take) {
            Some(Value::Array(rows)) => rows,
            Some(Value::Null) => Vec::new(),
            _ => return Err("作者黑名单响应缺少条目".into()),
        };
        let total = match &data["total"] {
            Value::Null => None,
            count => Some(count.as_u64().ok_or("黑名单总数无效")?),
        };
        if rows.len() > PAGE_SIZE || (page == 1 && rows.is_empty() && total.is_some_and(|n| n > 0))
        {
            return Err("黑名单条目数量异常".into());
        }
        let rows = rows
            .into_iter()
            .map(|row| {
                let mid = uid(&row["mid"]).ok_or("黑名单条目缺少有效的用户标识")?;
                Ok((mid, row))
            })
            .collect::<Result<_>>()?;
        Ok(Page { rows, total })
    }

    // A management page never replaces the full filtering snapshot.
    pub(super) fn blacklist_page(&self, page: u32, revision: u32) -> Result<Value> {
        let page = valid_page(page)?;
        let (current, account) = self.main_account()?;
        if revision != current {
            return Err("主账号已变更，请刷新黑名单".into());
        }
        let response = self.read_blacklist(&account, page, REQUEST_TIMEOUT);
        self.check_role(Role::Main, Some(revision))?;
        let Page { rows, total } = response?;
        let more = page < 100
            && !rows.is_empty()
            && total.map_or(rows.len() >= PAGE_SIZE, |count| {
                u64::from(page) * (PAGE_SIZE as u64) < count
            });
        let items: Vec<_> = rows
            .iter()
            .map(|(mid, row)| {
                json!({
                    "mid": mid.to_string(),
                    "name": row["uname"].as_str().unwrap_or_default(),
                    "addedAt": row["mtime"].as_u64().filter(|time| *time > 0),
                    "face": row["face"].as_str().and_then(|path| thumbnail(path, "96w_96h_1c")),
                })
            })
            .collect();
        Ok(json!({ "items": items, "total": total, "hasMore": more }))
    }

    pub(super) fn load_blocked_authors(
        &self,
        revision: u32,
        account: &Credentials,
    ) -> Result<HashSet<u64>> {
        let mut authors = HashSet::new();
        let deadline = Instant::now() + Duration::from_secs(5);
        for page in 1..=100 {
            self.check_role(Role::Main, Some(revision))?;
            let timeout = deadline.saturating_duration_since(Instant::now());
            if timeout.is_zero() {
                break;
            }
            let Page { rows, total } = self.read_blacklist(account, page, timeout)?;
            let original = authors.len();
            authors.extend(rows.iter().map(|(mid, _)| *mid));
            if total.map_or(rows.len() < PAGE_SIZE, |count| {
                authors.len() as u64 >= count
            }) {
                return Ok(authors);
            }
            if authors.len() == original {
                break;
            }
        }
        Err("未能读取完整作者黑名单".into())
    }

    pub(super) fn set_author_blocked(
        &self,
        mid: &str,
        blocked: bool,
        revision: u32,
    ) -> Result<Value> {
        let _write = self
            .relation_write
            .try_lock()
            .map_err(|_| "正在保存用户关系")?;
        let (current, account) = self.main_account()?;
        if revision != current || !crate::profile::valid_uid(mid) || mid == account.uid() {
            return Err("当前主账号无法修改此黑名单条目".into());
        }
        let result = self.modify_relation(mid, if blocked { "5" } else { "6" }, &account);
        self.check_role(Role::Main, Some(revision))?;
        let saved = match result {
            Ok(()) => true,
            Err(MutationError::Rejected(message)) => {
                return Ok(json!({"state":"rejected", "message":message}));
            }
            Err(MutationError::Unknown) => {
                let relation = self.relation(mid, &account);
                self.check_role(Role::Main, Some(revision))?;
                relation.is_ok_and(|attr| (attr == 128) == blocked)
            }
        };
        let id = mid.parse().map_err(|_| "用户标识无效")?;
        self.update_blocked_author(revision, id, saved.then_some(blocked))?;
        Ok(json!({"state": if saved { "saved" } else { "unknown" }}))
    }
}
