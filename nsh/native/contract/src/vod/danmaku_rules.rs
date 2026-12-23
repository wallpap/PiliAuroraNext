use super::danmaku::Danmaku;
use super::*;

#[derive(Default)]
pub(super) struct Rules {
    keywords: Vec<String>,
    senders: HashSet<String>,
    patterns: Vec<regex::Regex>,
}

fn compile_pattern(filter: &str) -> std::result::Result<regex::Regex, regex::Error> {
    let pattern = filter
        .strip_prefix('/')
        .and_then(|s| s.strip_suffix('/'))
        .unwrap_or(filter);
    regex::RegexBuilder::new(pattern)
        .case_insensitive(true)
        .size_limit(128 * 1024)
        .dfa_size_limit(64 * 1024)
        .build()
}

// Flutter sends the lowercase, unpadded CRC32 of the decimal UID.
pub(super) fn sender_filter(uid: &str) -> Result<String> {
    if !positive_id(uid) {
        return Err("请输入有效的用户 UID".into());
    }
    let mut crc = u32::MAX;
    for byte in uid.bytes() {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ if crc & 1 == 1 { 0xedb88320 } else { 0 };
        }
    }
    Ok(format!("{:x}", !crc))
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
                    if let Ok(re) = compile_pattern(filter) {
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
    pub(super) fn list_danmaku_rules(&self, revision: u32) -> Result<Value> {
        let mut cache = self.danmaku_rules.lock().map_err(|_| "无法访问弹幕规则")?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新".into());
        }
        let data = Self::decode_data(self.get_bytes_for("/x/dm/filter/user", Some(&account))?)?;
        let rules = Rules::parse(data.clone())?;
        let mut items = Vec::new();
        for row in data["rule"].as_array().into_iter().flatten() {
            let Some(kind @ 0..=2) = row["type"].as_u64() else {
                continue;
            };
            let id = row["id"]
                .as_u64()
                .filter(|n| *n > 0)
                .ok_or("弹幕规则编号无效")?;
            items.push(serde_json::json!({"id":id.to_string(),"kind":kind,"filter":row["filter"]}));
        }
        self.check_role(Role::Main, Some(revision))?;
        *cache = Some(Snapshot {
            revision,
            rules: Arc::new(rules),
            refresh: Instant::now() + Duration::from_secs(300),
        });
        Ok(serde_json::json!({"items":items}))
    }

    pub(super) fn add_danmaku_rule(&self, revision: u32, kind: u8, filter: &str) -> Result<Value> {
        if filter.trim().is_empty() || filter.len() > 1024 {
            return Err("请输入有效的屏蔽内容".into());
        }
        let value = match kind {
            0 => filter.to_owned(),
            1 => {
                if compile_pattern(filter).is_err() {
                    return Ok(
                        serde_json::json!({"state":"rejected","message":"正则表达式无效或暂不支持"}),
                    );
                }
                filter.to_owned()
            }
            2 => match sender_filter(filter) {
                Ok(value) => value,
                Err(message) => {
                    return Ok(serde_json::json!({"state":"rejected","message":message}));
                }
            },
            _ => return Err("屏蔽类型无效".into()),
        };
        self.write_rule(revision, Some(kind), &value)
    }

    pub(super) fn delete_danmaku_rule(&self, revision: u32, id: &str) -> Result<Value> {
        if !positive_id(id) {
            return Err("弹幕规则编号无效".into());
        }
        self.write_rule(revision, None, id)
    }

    fn write_rule(&self, revision: u32, kind: Option<u8>, value: &str) -> Result<Value> {
        use super::library::MutationError;
        use serde_json::json;
        let mut cache = self
            .danmaku_rules
            .try_lock()
            .map_err(|_| "正在同步弹幕规则，请稍后再试")?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新".into());
        }
        let csrf = account.csrf().ok_or("请重新登录主账号")?;
        let reply = if let Some(kind) = kind {
            self.post_data_for(
                "/x/dm/filter/user/add",
                &[
                    ("type", &kind.to_string()),
                    ("filter", value),
                    ("csrf", csrf),
                ],
                &account,
            )
        } else {
            self.post_data_for(
                "/x/dm/filter/user/del",
                &[("ids", value), ("csrf", csrf)],
                &account,
            )
        };
        self.check_role(Role::Main, Some(revision))?;
        if let Err(MutationError::Rejected(message)) = reply {
            return Ok(json!({"state":"rejected","message":message}));
        }
        // A lost reply may have changed the list. Re-read, never replay the POST.
        *cache = None;
        let saved = reply.is_ok_and(|row| {
            kind.is_none_or(|k| {
                row["id"].as_u64().is_some_and(|id| id > 0)
                    && row["type"].as_u64() == Some(u64::from(k))
                    && row["filter"].as_str() == Some(value)
            })
        });
        Ok(json!({"state":if saved {"saved"} else {"unknown"}}))
    }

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
    fn manages_rules_without_rounding_ids_or_replaying_lost_receipts() {
        let (catalog, listener) = setup();
        let rev = catalog.main_account().unwrap().0;
        for (kind, filter) in [(1, "["), (2, "bad")] {
            assert_eq!(
                catalog.add_danmaku_rule(rev, kind, filter).unwrap()["state"],
                "rejected"
            );
        }
        assert!(catalog.delete_danmaku_rule(rev + 1, "1").is_err());
        let server = thread::spawn(move || {
            let (path, form) = serve(
                &listener,
                r#"{"code":0,"data":{"id":9007199254740993,"type":2,"filter":"cbf43926"}}"#,
                || {},
            );
            assert!(path.starts_with("POST /x/dm/filter/user/add "));
            assert_eq!(form, "type=2&filter=cbf43926&csrf=sample-a");
            serve(
                &listener,
                r#"{"code":0,"data":{"rule":[{"id":9007199254740993,"type":2,"filter":"cbf43926"}]}}"#,
                || {},
            );
            let (path, form) = serve(&listener, "{}", || {});
            assert!(path.starts_with("POST /x/dm/filter/user/del "));
            assert_eq!(form, "ids=9007199254740993&csrf=sample-a");
        });
        assert_eq!(
            catalog.add_danmaku_rule(rev, 2, "123456789").unwrap()["state"],
            "saved"
        );
        let list = catalog.list_danmaku_rules(rev).unwrap();
        let id = list["items"][0]["id"].as_str().unwrap();
        assert_eq!(id, "9007199254740993");
        assert_eq!(
            catalog.delete_danmaku_rule(rev, id).unwrap()["state"],
            "unknown"
        );
        assert!(catalog.danmaku_rules.lock().unwrap().is_none());
        server.join().unwrap();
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
