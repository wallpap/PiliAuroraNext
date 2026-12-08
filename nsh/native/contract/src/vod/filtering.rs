use super::*;

pub(super) struct Blacklist {
    revision: u32,
    refresh_after: Instant,
    authors: Arc<HashSet<u64>>,
}

impl Catalog {
    pub(super) fn discovery_account(&self) -> Option<(RoleAccount, bool)> {
        self.profile.as_ref()?.discovery_account().ok()
    }

    pub(super) fn filtered_cards(
        &self,
        entries: &[Value],
        scope: &Option<(RoleAccount, bool)>,
    ) -> Result<Vec<VideoCard>> {
        let Some((session, true)) = scope else {
            self.check_discovery_account(scope)?;
            return Ok(cards(entries));
        };
        let Some(account) = session.credentials.as_deref() else {
            self.check_discovery_account(scope)?;
            return Ok(cards(entries));
        };
        self.check_discovery_account(scope)?;
        let authors = self.blocked_authors(session.revision, account);
        self.check_discovery_account(scope)?;
        let mut seen = HashSet::new();
        Ok(entries
            .iter()
            .filter(|entry| {
                [
                    &entry["owner"]["mid"],
                    &entry["upper"]["mid"],
                    &entry["mid"],
                ]
                .iter()
                .all(|mid| mid.as_u64().is_none_or(|mid| !authors.contains(&mid)))
            })
            .filter_map(card)
            .filter(|item| seen.insert(item.bvid.clone()))
            .collect())
    }

    fn check_discovery_account(&self, scope: &Option<(RoleAccount, bool)>) -> Result<()> {
        let key = |scope: &Option<(RoleAccount, bool)>| {
            scope
                .as_ref()
                .map(|(session, enabled)| (session.revision, *enabled))
        };
        if key(&self.discovery_account()) != key(scope) {
            return Err("内容过滤设置或主账号已变更，请刷新".into());
        }
        Ok(())
    }

    fn blocked_authors(&self, revision: u32, account: &Credentials) -> Arc<HashSet<u64>> {
        let Ok(mut cache) = self.blocked_authors.lock() else {
            return Arc::default();
        };
        let previous = cache.as_ref().filter(|state| state.revision == revision);
        if let Some(previous) = previous
            && Instant::now() < previous.refresh_after
        {
            return previous.authors.clone();
        }
        let (authors, ttl) = match self.load_blocked_authors(revision, account) {
            Ok(authors) => (Arc::new(authors), 300),
            Err(_) => (
                previous.map_or_else(Arc::default, |state| state.authors.clone()),
                30,
            ),
        };
        *cache = Some(Blacklist {
            revision,
            refresh_after: Instant::now() + Duration::from_secs(ttl),
            authors: authors.clone(),
        });
        authors
    }

    fn load_blocked_authors(&self, revision: u32, account: &Credentials) -> Result<HashSet<u64>> {
        let mut authors = HashSet::new();
        let deadline = Instant::now() + Duration::from_secs(5);
        let csrf = account.csrf().ok_or("主账号缺少过滤请求凭据")?;
        for page in 1..=100 {
            self.check_role(Role::Main, Some(revision))?;
            let timeout = deadline.saturating_duration_since(Instant::now());
            if timeout.is_zero() {
                break;
            }
            let query = url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs([
                    ("pn", page.to_string().as_str()),
                    ("ps", "50"),
                    ("re_version", "0"),
                    ("jsonp", "jsonp"),
                    ("csrf", csrf),
                ])
                .finish();
            let url = format!("{}/x/relation/blacks?{query}", self.origin);
            let data = Self::decode_data(self.get_url(&url, REFERER, Some(account), timeout)?)?;
            let list = match data.get("list") {
                Some(Value::Array(list)) => list.as_slice(),
                Some(Value::Null) => &[][..],
                _ => return Err("作者黑名单响应缺少条目".into()),
            };
            let original = authors.len();
            authors.extend(list.iter().filter_map(|entry| entry["mid"].as_u64()));
            if data["total"]
                .as_u64()
                .map_or(list.len() < 50, |total| authors.len() as u64 >= total)
            {
                return Ok(authors);
            }
            if authors.len() == original {
                break;
            }
        }
        Err("未能读取完整作者黑名单".into())
    }
}
