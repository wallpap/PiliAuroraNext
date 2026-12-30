use super::*;
use crate::vod::library::{MutationError, decode_mutation};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BlockRule {
    Keyword(String),
    User(String),
}

#[derive(Deserialize)]
struct ShieldInfo {
    keyword_list: Option<Vec<String>>,
    shield_user_list: Option<Vec<Value>>,
}

pub(super) fn uid(value: &Value) -> Option<String> {
    number_string(value).or_else(|| {
        let id = value.as_str()?;
        positive_id(id).then(|| id.trim_start_matches('0').to_owned())
    })
}

fn user(data: &Value) -> Result<Value> {
    let id = uid(&data["uid"]).ok_or("屏蔽用户编号无效")?;
    let name = data["uname"].as_str().ok_or("屏蔽用户名缺失")?;
    Ok(json!({"uid":id, "name":name}))
}

fn rules(data: &Value) -> Result<Value> {
    let info = ShieldInfo::deserialize(&data["shield_info"]).map_err(|_| "屏蔽规则响应不完整")?;
    let users = info
        .shield_user_list
        .unwrap_or_default()
        .iter()
        .map(user)
        .collect::<Result<Vec<_>>>()?;
    let mut keywords = info.keyword_list.unwrap_or_default();
    keywords.retain(|keyword| !keyword.is_empty());
    Ok(json!({"keywords":keywords, "users":users}))
}

impl Catalog {
    fn live_block_account(&self, room: &str, revision: u32) -> Result<Arc<Credentials>> {
        check_room(room)?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新弹幕屏蔽规则".into());
        }
        Ok(account)
    }

    pub(in crate::vod) fn live_block_rules(&self, room: &str, revision: u32) -> Result<Value> {
        let account = self.live_block_account(room, revision)?;
        let path = self.signed_path(
            "/xlive/web-room/v1/index/getInfoByUser",
            [
                ("room_id", room),
                ("from", "0"),
                ("not_mock_enter_effect", "1"),
                ("web_location", "444.8"),
            ],
        )?;
        self.check_role(Role::Main, Some(revision))?;
        let data = self.live_data(&path, Some(&account));
        self.check_role(Role::Main, Some(revision))?;
        rules(&data?)
    }

    pub(in crate::vod) fn change_live_block(
        &self,
        room: &str,
        revision: u32,
        rule: BlockRule,
        remove: bool,
    ) -> Result<Value> {
        let account = self.live_block_account(room, revision)?;
        let csrf = account.csrf().ok_or("请重新登录主账号")?;
        let mut form = vec![("csrf", csrf), ("csrf_token", csrf)];
        let path = match &rule {
            BlockRule::Keyword(keyword) => {
                if keyword.trim().is_empty() {
                    return Err("请输入屏蔽关键词".into());
                }
                form.push(("keyword", keyword.as_str()));
                if remove {
                    "/xlive/web-ucenter/v1/banned/DelShieldKeyword"
                } else {
                    "/xlive/web-ucenter/v1/banned/AddShieldKeyword"
                }
            }
            BlockRule::User(id) => {
                if !positive_id(id) || id.starts_with('0') {
                    return Err("请输入有效的 UID".into());
                }
                form.extend([
                    ("uid", id.as_str()),
                    ("roomid", room),
                    ("type", if remove { "0" } else { "1" }),
                ]);
                "/liveact/shield_user"
            }
        };
        self.check_role(Role::Main, Some(revision))?;
        let result = decode_mutation(
            self.agent
                .post(format!("{}{path}", self.live_origin))
                .header("user-agent", USER_AGENT)
                .header("referer", REFERER)
                .header("cookie", account.cookie_header().as_str())
                .send_form(form),
        );
        self.check_role(Role::Main, Some(revision))?;
        let unknown = json!({"state":"unknown"});
        let data = match result {
            Err(MutationError::Rejected(message)) => {
                return Ok(json!({"state":"rejected", "message":message}));
            }
            Err(MutationError::Unknown) => return Ok(unknown),
            Ok(data) => data,
        };
        if let BlockRule::User(id) = rule
            && !remove
        {
            return match user(&data) {
                Ok(item) if item["uid"] == id => Ok(json!({"state":"saved", "user":item})),
                _ => Ok(unknown),
            };
        }
        Ok(json!({"state":"saved"}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use std::{net::TcpListener, thread};

    #[test]
    fn live_rules_reject_incomplete_lists_and_normalize_chat_ids() {
        assert!(rules(&json!({})).is_err());
        assert!(
            rules(&json!({"shield_info":{"shield_user_list":[{"uid":0,"uname":"丙"}]}})).is_err()
        );
        assert_eq!(
            rules(&json!({"shield_info":{"keyword_list":null}})).unwrap(),
            json!({"keywords":[],"users":[]})
        );
        assert_eq!(
            uid(&json!("009007199254740993")).unwrap(),
            "9007199254740993"
        );
    }

    #[test]
    fn live_rules_bind_signed_read_and_writes_to_main_and_discard_late_changes() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            signing_key: Mutex::new(Some((Instant::now(), "sample".into()))),
            live_origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        let change = |rule: Value, remove: bool| {
            let request = json!({"action":"changeLiveBlock","room":"42","roleRevision":revision,"rule":rule,"remove":remove});
            catalog.query(serde_json::from_value(request).unwrap())
        };
        assert!(catalog.live_block_rules("42", revision + 1).is_err());
        assert!(change(json!({"user":"0"}), false).is_err());
        assert!(change(json!({"keyword":" "}), false).is_err());
        let server = thread::spawn(move || {
            let chat = json!({"code":0,"data":{"room":[{"user":{"uid":9007199254740993_u64},"text":"甲"},{"uid":"7","text":"乙"}]}});
            test_http::serve_for(&listener, "", &chat.to_string(), || {});
            let body = json!({"code":0,"data":{"shield_info":{"keyword_list":["广告"],"shield_user_list":[{"uid":9007199254740993_u64,"uname":"甲"}]}}});
            let (path, _) = test_http::serve(&listener, &body.to_string(), || {});
            assert!(path.starts_with("GET /xlive/web-room/v1/index/getInfoByUser?"));
            assert!(
                path.contains("room_id=42")
                    && path.contains("w_rid=")
                    && path.contains("web_location=444.8")
            );
            for action in ["Add", "Del"] {
                let (path, form) = test_http::serve(&listener, r#"{"code":0}"#, || {});
                assert!(path.starts_with(&format!(
                    "POST /xlive/web-ucenter/v1/banned/{action}ShieldKeyword "
                )));
                assert!(
                    form.contains("keyword=a%26b")
                        && form.contains("csrf=sample-a")
                        && form.contains("csrf_token=sample-a")
                );
            }
            for uid in [8, 7] {
                let result = json!({"code":0,"data":{"uid":uid,"uname":"乙"}});
                let (path, form) = test_http::serve(&listener, &result.to_string(), || {});
                assert!(path.starts_with("POST /liveact/shield_user "));
                assert!(
                    form.contains("roomid=42") && form.contains("uid=7") && form.contains("type=1")
                );
            }
            let (_, form) = test_http::serve(&listener, r#"{"code":0}"#, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            assert!(form.contains("type=0"));
        });
        let chat = catalog.live_chat("42").unwrap();
        let read = catalog
            .query(
                serde_json::from_value(
                    json!({"action":"liveBlockRules","room":"42","roleRevision":revision}),
                )
                .unwrap(),
            )
            .unwrap();
        assert_eq!(chat[0]["uid"], "9007199254740993");
        assert_eq!(chat[1]["uid"], "7");
        assert_eq!(read["users"][0]["uid"], chat[0]["uid"]);
        assert_eq!(read["keywords"], json!(["广告"]));
        for remove in [false, true] {
            assert_eq!(
                change(json!({"keyword":"a&b"}), remove).unwrap()["state"],
                "saved"
            );
        }
        assert_eq!(
            change(json!({"user":"7"}), false).unwrap()["state"],
            "unknown"
        );
        assert_eq!(
            change(json!({"user":"7"}), false).unwrap()["user"]["name"],
            "乙"
        );
        assert!(
            change(json!({"user":"7"}), true)
                .unwrap_err()
                .contains("已变更")
        );
        server.join().unwrap();
    }
}
