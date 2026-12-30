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
    aid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    author_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    published: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    views: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    danmaku: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    badge: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) check_authors: Option<u32>,
}

// Keep one short label beside the author. Follow status is the feed's, not
// necessarily that of the account used for interactions.
fn card_badge(entry: &Value) -> Option<String> {
    if entry["is_followed"] == 1 {
        return Some("已关注".into());
    }
    let reason = &entry["rcmd_reason"];
    let text = reason["content"]
        .as_str()
        .or_else(|| reason.as_str())?
        .trim();
    match text {
        "" | "竖屏" => None,
        "新关注" => Some("已关注".into()),
        _ => Some(text.to_owned()),
    }
}

#[test]
fn discovery_actions_preserve_numeric_and_string_identifiers() {
    let entry = serde_json::json!({"aid":9007199254740993_u64,"mid":"123","bvid":"BV1Kb411W75N","title":"示例"});
    let cards = Catalog::default().filtered_cards([&entry], &None).unwrap();
    assert_eq!(cards[0].aid.as_deref(), Some("9007199254740993"));
    assert_eq!(cards[0].author_id.as_deref(), Some("123"));
    let feed = serde_json::json!({"goto":"av","id":42,"bvid":"BV1Kb411W75N","title":"推荐"});
    let cards = Catalog::default().filtered_cards([&feed], &None).unwrap();
    assert_eq!(cards[0].aid.as_deref(), Some("42"));
}

#[test]
fn feed_badges_prefer_follow_status_and_skip_non_reasons() {
    use serde_json::json;

    for entry in [
        json!({"is_followed":1,"rcmd_reason":{"content":"近期热门"}}),
        json!({"rcmd_reason":"新关注"}),
    ] {
        assert_eq!(card_badge(&entry).as_deref(), Some("已关注"));
    }
    for reason in [
        json!("竖屏"),
        json!({"content":" "}),
        json!(23),
        Value::Null,
    ] {
        assert_eq!(card_badge(&json!({"rcmd_reason":reason})), None);
    }
}

// The feeds give seconds and stat.view, while search uses M:SS or H:MM:SS
// and play. Don't turn missing counts or malformed timecodes into zeros.
pub(super) fn duration(value: &Value) -> Option<u32> {
    if let Some(seconds) = value.as_u64() {
        return u32::try_from(seconds).ok().filter(|&n| n > 0);
    }
    let mut parts = value.as_str()?.split(':');
    let mut seconds = parts.next()?.parse::<u32>().ok()?;
    for (index, part) in parts.enumerate() {
        let n = part.parse::<u32>().ok()?;
        if index >= 2 || n >= 60 {
            return None;
        }
        seconds = seconds.checked_mul(60)?.checked_add(n)?;
    }
    (seconds > 0).then_some(seconds)
}

fn count(primary: &Value, fallback: &Value) -> Option<u64> {
    [primary, fallback]
        .into_iter()
        .find_map(|v| v.as_u64().or_else(|| v.as_str()?.parse().ok()))
        .filter(|&n| n <= 9_007_199_254_740_991)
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

pub(super) enum Decision<'a> {
    Allow,
    Hide,
    Check { revision: u32, bvid: &'a str },
}

pub(super) struct AuthorFilter<'a> {
    blocked: Arc<HashSet<u64>>,
    cooperative: Option<(&'a Coauthors, u32)>,
}

impl AuthorFilter<'_> {
    pub(super) fn contains(&self, value: &Value) -> bool {
        blacklist::uid(value).is_some_and(|mid| self.blocked.contains(&mid))
    }

    fn video<'a>(&self, entry: &'a Value) -> Decision<'a> {
        if self.contains(&entry["owner"]["mid"])
            || self.contains(&entry["upper"]["mid"])
            || self.contains(&entry["mid"])
        {
            return Decision::Hide;
        }
        self.coauthors(entry)
    }

    pub(super) fn coauthors<'a>(&self, entry: &'a Value) -> Decision<'a> {
        let Some((cache, revision)) = self.cooperative else {
            return Decision::Allow;
        };
        let mut known = staff(entry).peekable();
        if known.peek().is_some() {
            if known.any(|mid| self.blocked.contains(&mid)) {
                return Decision::Hide;
            }
        } else if cooperative(entry)
            && let Some(bvid) = entry["bvid"].as_str().filter(|id| valid_bvid(id))
        {
            match cache.cached(bvid) {
                Some(mids) if mids.iter().any(|mid| self.blocked.contains(mid)) => {
                    return Decision::Hide;
                }
                Some(_) => {}
                None => return Decision::Check { revision, bvid },
            }
        }
        Decision::Allow
    }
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

    pub(super) fn filtered_cards<'a>(
        &self,
        entries: impl IntoIterator<Item = &'a Value>,
        scope: &Option<DiscoveryAccount>,
    ) -> Result<Vec<DiscoveryCard>> {
        let filter = self.author_filter(scope)?;
        let items = Self::video_cards(entries, Some(&filter));
        self.check_discovery_account(scope)?;
        Ok(items)
    }

    // Explicit creator archives share the card projection with discovery, but
    // the user has already chosen the author to browse.
    pub(super) fn video_cards<'a>(
        entries: impl IntoIterator<Item = &'a Value>,
        filter: Option<&AuthorFilter<'_>>,
    ) -> Vec<DiscoveryCard> {
        let mut seen = HashSet::new();
        let mut items = Vec::new();
        for (index, entry) in entries.into_iter().enumerate() {
            let Some(video) = card(entry) else { continue };
            let check_authors = match filter.map_or(Decision::Allow, |filter| filter.video(entry)) {
                Decision::Allow => None,
                Decision::Hide => continue,
                Decision::Check { revision, .. } => Some(revision),
            };
            if seen.insert(video.bvid.clone()) {
                items.push(DiscoveryCard {
                    video,
                    position: index + 1,
                    aid: blacklist::uid(&entry["aid"])
                        .or_else(|| {
                            if entry["goto"] == "av" {
                                blacklist::uid(&entry["id"])
                            } else {
                                None
                            }
                        })
                        .map(|id| id.to_string()),
                    author_id: [
                        &entry["owner"]["mid"],
                        &entry["upper"]["mid"],
                        &entry["mid"],
                    ]
                    .into_iter()
                    .find_map(blacklist::uid)
                    .map(|id| id.to_string()),
                    badge: card_badge(entry),
                    duration: duration(&entry["duration"]),
                    published: entry["pubdate"]
                        .as_u64()
                        .filter(|ts| (1..10_000_000_000).contains(ts)),
                    views: count(&entry["stat"]["view"], &entry["play"]),
                    danmaku: count(&entry["stat"]["danmaku"], &entry["video_review"]),
                    check_authors,
                });
            }
        }
        items
    }

    pub(super) fn author_filter(
        &self,
        scope: &Option<DiscoveryAccount>,
    ) -> Result<AuthorFilter<'_>> {
        self.check_discovery_account(scope)?;
        let enabled = scope.as_ref().filter(|state| state.filter);
        let blocked = enabled
            .and_then(|state| {
                let account = state.main.credentials.as_deref()?;
                Some(self.blocked_authors(state.main.revision, account))
            })
            .unwrap_or_default();
        self.check_discovery_account(scope)?;
        let cooperative = enabled
            .filter(|state| state.cooperative && !blocked.is_empty())
            .map(|state| (&self.coauthors, state.main.revision));
        Ok(AuthorFilter {
            blocked,
            cooperative,
        })
    }

    pub(super) fn check_discovery_account(&self, scope: &Option<DiscoveryAccount>) -> Result<()> {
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
