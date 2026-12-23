use super::danmaku::Danmaku;
use super::*;

#[derive(Default)]
pub(super) struct Rules {
    keywords: Vec<String>,
    senders: HashSet<String>,
    patterns: Vec<regex::Regex>,
}

impl Rules {
    fn parse(data: Value) -> Result<Self> {
        let mut rules = Self::default();
        let rows = match data.get("rule") {
            Some(Value::Array(rows)) => rows,
            Some(Value::Null) => return Ok(rules),
            None if data.is_object() => return Ok(rules),
            _ => return Err("弹幕屏蔽规则格式无效".into()),
        };
        if rows.len() > 2000 {
            return Err("弹幕屏蔽规则过多".into());
        }
        for row in rows {
            let filter = row["filter"].as_str().ok_or("弹幕规则缺少内容")?;
            if filter.is_empty() || filter.len() > 1024 {
                continue;
            }
            match row["type"].as_i64().ok_or("弹幕规则缺少类型")? {
                0 => rules.keywords.push(filter.into()),
                1 if rules.patterns.len() < 100 => {
                    let pattern = filter
                        .strip_prefix('/')
                        .and_then(|s| s.strip_suffix('/'))
                        .unwrap_or(filter);
                    // Skip unsupported Dart expressions without losing valid rules.
                    if let Ok(re) = regex::RegexBuilder::new(pattern)
                        .case_insensitive(true)
                        .size_limit(128 * 1024)
                        .dfa_size_limit(64 * 1024)
                        .build()
                    {
                        rules.patterns.push(re);
                    }
                }
                2 => {
                    rules.senders.insert(filter.into());
                }
                _ => {}
            }
        }
        Ok(rules)
    }

    pub(super) fn blocks(&self, entry: &Danmaku) -> bool {
        self.senders.contains(&entry.mid_hash)
            || self
                .keywords
                .iter()
                .any(|word| entry.content.contains(word))
            || self.patterns.iter().any(|re| re.is_match(&entry.content))
    }
}

pub(super) struct Snapshot {
    revision: u32,
    rules: Arc<Rules>,
    refresh: Instant,
}

impl Catalog {
    pub(super) fn playback_rules(&self, session: &Option<RoleAccount>) -> Result<Arc<Rules>> {
        let Some(RoleAccount {
            revision,
            credentials: Some(account),
        }) = session
        else {
            return Ok(Arc::default());
        };
        let revision = *revision;
        // Serialize refreshes across player windows, never holding the profile lock during I/O.
        let mut cache = self.danmaku_rules.lock().map_err(|_| "无法访问弹幕规则")?;
        self.check_role(Role::Main, Some(revision))?;
        let last = cache.as_ref().filter(|s| s.revision == revision);
        if let Some(hit) = last.filter(|s| Instant::now() < s.refresh) {
            return Ok(hit.rules.clone());
        }
        let response = self
            .get_url(
                &format!("{}/x/dm/filter/user", self.origin),
                REFERER,
                Some(account),
                Duration::from_secs(2),
            )
            .and_then(Self::decode_data)
            .and_then(Rules::parse);
        self.check_role(Role::Main, Some(revision))?;
        let (rules, ttl) = match response {
            Ok(rules) => (Arc::new(rules), 300),
            Err(_) => (last.map(|s| s.rules.clone()).unwrap_or_default(), 30),
        };
        *cache = Some(Snapshot {
            revision,
            rules: rules.clone(),
            refresh: Instant::now() + Duration::from_secs(ttl),
        });
        Ok(rules)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::serve;
    use std::{net::TcpListener, thread};

    const RESPONSE: &str =
        r#"{"code":0,"data":{"rule":[{"type":0,"filter":"广告"},{"type":2,"filter":"abc"}]}}"#;

    fn setup() -> (Catalog, TcpListener) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            profile: Some(sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        (catalog, listener)
    }

    #[test]
    fn regexes_ignore_case_and_skip_invalid_patterns_without_folding_keywords() {
        let rules = Rules::parse(serde_json::json!({"rule":[
            {"type":1,"filter":"/^ad[0-9]+$/"},
            {"type":1,"filter":"["},
            {"type":1,"filter":"sale$"},
            {"type":0,"filter":"ABC"}
        ]}))
        .unwrap();
        let blocked = |s: &str| {
            rules.blocks(&Danmaku {
                content: s.into(),
                ..Default::default()
            })
        };
        assert!(blocked("AD12") && blocked("bSale") && blocked("aABC"));
        assert!(!blocked("bad12") && !blocked("abc"));
    }

    #[test]
    fn failed_refresh_keeps_the_same_accounts_rules() {
        let (catalog, listener) = setup();
        let server = thread::spawn(move || {
            let (path, _) = serve(&listener, RESPONSE, || {});
            assert!(path.starts_with("GET /x/dm/filter/user "));
            serve(&listener, r#"{"code":0,"data":{"rule":false}}"#, || {});
        });
        let session = catalog.role_account(Role::Main);
        let rules = catalog.playback_rules(&session).unwrap();
        assert!(rules.blocks(&Danmaku {
            content: "这是广告".into(),
            ..Default::default()
        }));
        assert!(rules.blocks(&Danmaku {
            mid_hash: "abc".into(),
            ..Default::default()
        }));
        assert!(!rules.blocks(&Danmaku {
            mid_hash: "abcd".into(),
            ..Default::default()
        }));
        assert!(Arc::ptr_eq(
            &rules,
            &catalog.playback_rules(&session).unwrap()
        ));
        catalog
            .danmaku_rules
            .lock()
            .unwrap()
            .as_mut()
            .unwrap()
            .refresh = Instant::now();
        assert!(Arc::ptr_eq(
            &rules,
            &catalog.playback_rules(&session).unwrap()
        ));
        server.join().unwrap();
    }

    #[test]
    fn discards_rules_when_main_account_changes_in_flight() {
        let (catalog, listener) = setup();
        let profile = catalog.profile.clone().unwrap();
        let session = catalog.role_account(Role::Main);
        let server = thread::spawn(move || {
            serve(&listener, RESPONSE, || {
                profile
                    .command(Command::Assign {
                        revision: 1,
                        role: Role::Main,
                        uid: Some("9007199254740999".into()),
                    })
                    .unwrap();
            });
        });
        assert!(catalog.playback_rules(&session).is_err());
        server.join().unwrap();
        assert!(catalog.danmaku_rules.lock().unwrap().is_none());
    }
}
