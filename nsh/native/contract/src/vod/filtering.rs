use super::*;
use crate::profile::DiscoveryAccount;

mod coauthors;
pub(super) use coauthors::Coauthors;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DiscoveryCard {
    #[serde(flatten)]
    pub(super) video: VideoCard,
    pub(super) position: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) check_authors: Option<u32>,
}

fn staff(entry: &Value) -> impl Iterator<Item = u64> + '_ {
    entry["staff"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|member| blacklist::uid(&member["mid"]))
}

fn cooperative(entry: &Value) -> bool {
    [
        &entry["rights"]["is_cooperation"],
        &entry["is_union_video"],
        &entry["is_cooperation"],
    ]
    .iter()
    .any(|flag| flag.as_u64() == Some(1) || flag.as_bool() == Some(true))
}

pub(super) struct Blacklist {
    revision: u32,
    refresh_after: Instant,
    authors: Arc<HashSet<u64>>,
}

impl Catalog {
    pub(super) fn discovery_account(&self) -> Option<DiscoveryAccount> {
        self.profile.as_ref()?.discovery_account().ok()
    }

    pub(super) fn filtered_cards(
        &self,
        entries: &[Value],
        scope: &Option<DiscoveryAccount>,
    ) -> Result<Vec<DiscoveryCard>> {
        self.check_discovery_account(scope)?;
        let filter = scope
            .as_ref()
            .filter(|state| state.filter)
            .and_then(|state| {
                let account = state.main.credentials.as_deref()?;
                let blocked = self.blocked_authors(state.main.revision, account);
                (!blocked.is_empty()).then_some((state, blocked))
            });
        let mut seen = HashSet::new();
        let mut items = Vec::new();
        for (index, entry) in entries.iter().enumerate() {
            let Some(video) = card(entry) else { continue };
            let mut check_authors = None;
            if let Some((state, blocked)) = &filter {
                if [
                    &entry["owner"]["mid"],
                    &entry["upper"]["mid"],
                    &entry["mid"],
                ]
                .into_iter()
                .filter_map(blacklist::uid)
                .any(|mid| blocked.contains(&mid))
                {
                    continue;
                }
                if state.cooperative {
                    let mut known = staff(entry).peekable();
                    if known.peek().is_some() {
                        if known.any(|mid| blocked.contains(&mid)) {
                            continue;
                        }
                    } else if cooperative(entry) {
                        match self.coauthors.cached(&video.bvid) {
                            Some(mids) if mids.iter().any(|mid| blocked.contains(mid)) => continue,
                            Some(_) => {}
                            None => check_authors = Some(state.main.revision),
                        }
                    }
                }
            }
            if seen.insert(video.bvid.clone()) {
                items.push(DiscoveryCard {
                    video,
                    position: index + 1,
                    check_authors,
                });
            }
        }
        self.check_discovery_account(scope)?;
        Ok(items)
    }

    fn check_discovery_account(&self, scope: &Option<DiscoveryAccount>) -> Result<()> {
        let key = |scope: &Option<DiscoveryAccount>| {
            scope
                .as_ref()
                .map(|s| (s.main.revision, s.filter, s.cooperative))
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
        // The account can change while another request is synchronizing the list.
        if self.check_role(Role::Main, Some(revision)).is_err() {
            return Arc::default();
        }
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
        if self.check_role(Role::Main, Some(revision)).is_err() {
            return Arc::default();
        }
        *cache = Some(Blacklist {
            revision,
            refresh_after: Instant::now() + Duration::from_secs(ttl),
            authors: authors.clone(),
        });
        authors
    }

    pub(super) fn update_blocked_author(
        &self,
        revision: u32,
        mid: u64,
        blocked: Option<bool>,
    ) -> Result<()> {
        let mut cache = self
            .blocked_authors
            .lock()
            .map_err(|_| "无法访问黑名单缓存")?;
        self.check_role(Role::Main, Some(revision))?;
        if !cache
            .as_ref()
            .is_some_and(|state| state.revision == revision)
        {
            // Seed the fallback only. The next read must still fetch the full list.
            *cache = Some(Blacklist {
                revision,
                authors: Arc::default(),
                refresh_after: Instant::now(),
            });
        }
        let state = cache.as_mut().unwrap();
        match blocked {
            Some(true) => {
                Arc::make_mut(&mut state.authors).insert(mid);
            }
            Some(false) => {
                Arc::make_mut(&mut state.authors).remove(&mid);
            }
            None => state.refresh_after = Instant::now(),
        }
        Ok(())
    }
}
