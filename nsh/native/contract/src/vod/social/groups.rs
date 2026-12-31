use super::*;
use std::collections::HashSet;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FollowEdit {
    Create { name: String },
    Rename { id: i64, name: String },
    Delete { id: i64 },
    Sort { ids: Vec<i64> },
    Assign { mid: String, ids: Vec<i64> },
    Special { mid: String, enabled: bool },
    Follow { mid: String, enabled: bool },
    FollowBack { mid: String, enabled: bool },
    RemoveFan { mid: String },
}

fn custom(id: i64) -> bool {
    id > 0 && valid_tag(id)
}

fn group_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 16 {
        return Err("分组名称须为 1–16 个字符".into());
    }
    Ok(name)
}

fn tag_ids(ids: &[i64], sorting: bool) -> Result<String> {
    if ids.is_empty() && !sorting {
        return Ok("0".into());
    }
    let mut seen = HashSet::new();
    if ids.is_empty()
        || ids
            .iter()
            .any(|&id| !seen.insert(id) || !valid_tag(id) || id == 0 || (sorting && !custom(id)))
    {
        return Err("关注分组列表无效".into());
    }
    Ok(ids.iter().map(i64::to_string).collect::<Vec<_>>().join(","))
}

fn check_peer(mid: &str, account: &Credentials) -> Result<()> {
    check_mid(mid)?;
    if mid == account.uid() {
        return Err("无法修改自己的关注关系".into());
    }
    Ok(())
}

// The three system groups and custom IDs that round-trip through the UI.
fn valid_tag(id: i64) -> bool {
    matches!(id, -10 | -2 | 0..=9_007_199_254_740_991)
}

fn groups(data: Value) -> Result<Value> {
    let tags = data.as_array().ok_or("关注分组响应缺少列表")?;
    let mut seen = HashSet::new();
    let mut groups = Vec::new();
    for tag in tags {
        let Some(id) = tag["tagid"].as_i64().filter(|id| valid_tag(*id)) else {
            continue;
        };
        if seen.insert(id) {
            let name = tag["name"].as_str().unwrap_or_default().trim();
            let mut group = json!({"id": id, "name": name, "count": tag["count"].as_u64()});
            if let Some(tip) = tag["tip"].as_str().filter(|tip| !tip.is_empty()) {
                group["tip"] = json!(tip);
            }
            groups.push(group);
        }
    }
    if !tags.is_empty() && groups.is_empty() {
        return Err("关注分组响应缺少有效分组".into());
    }
    Ok(Value::Array(groups))
}

impl Catalog {
    pub(in crate::vod) fn follow_details(&self, mid: &str, revision: u32) -> Result<Value> {
        let session = self.main_reader(Some(revision))?;
        let account = credentials(&session).ok_or("请先设置主账号")?;
        check_peer(mid, account)?;
        let response = self.get_data_for("/x/relation", &[("fid", mid)], Some(account));
        self.check_role(Role::Main, Some(revision))?;
        let data = response?;
        check_target(&data, mid)?;
        if !matches!(data["attribute"].as_u64(), Some(2 | 6)) {
            return Err("关注关系已变化，请刷新列表".into());
        }
        let mut ids = Vec::new();
        match data.get("tag") {
            Some(Value::Null) => (),
            Some(Value::Array(tags)) => {
                for tag in tags {
                    let id = tag
                        .as_i64()
                        .filter(|id| valid_tag(*id))
                        .ok_or("关注分组标识无效")?;
                    if id != 0 && !ids.contains(&id) {
                        ids.push(id);
                    }
                }
            }
            _ => return Err("关注关系响应缺少分组".into()),
        }
        let special = match data["special"].as_u64() {
            Some(1) => true,
            Some(0) => false,
            _ => return Err("关注关系响应缺少特别关注状态".into()),
        };
        Ok(json!({"ids": ids, "special": special}))
    }

    pub(in crate::vod) fn edit_follow(&self, edit: FollowEdit, revision: u32) -> Result<Value> {
        let _guard = self
            .relation_write
            .try_lock()
            .map_err(|_| "正在保存用户关系")?;
        let session = self.main_reader(Some(revision))?;
        let account = credentials(&session).ok_or("请先设置主账号")?;
        let csrf = account.csrf().ok_or("请重新登录主账号")?;
        let group = |path: &str, fields: &[(&str, &str)]| {
            let device = url::form_urlencoded::Serializer::new(String::new())
                .append_pair(
                    "x-bili-device-req-json",
                    r#"{"platform":"web","device":"pc","spmid":"333.1387"}"#,
                )
                .finish();
            self.post_data_for(&format!("/x/relation/{path}?{device}"), fields, account)
        };
        let result = match edit {
            FollowEdit::Create { name } => {
                group("tag/create", &[("tag", group_name(&name)?), ("csrf", csrf)])
                    .and_then(|data| {
                        data["tagid"]
                            .as_i64()
                            .filter(|id| custom(*id))
                            .ok_or(MutationError::Unknown)
                    })
                    .map(|id| json!({"id": id}))
            }
            FollowEdit::Rename { id, name } if custom(id) => group(
                "tag/update",
                &[
                    ("tagid", &id.to_string()),
                    ("name", group_name(&name)?),
                    ("csrf", csrf),
                ],
            ),
            FollowEdit::Delete { id } if custom(id) => {
                group("tag/del", &[("tagid", &id.to_string()), ("csrf", csrf)])
            }
            FollowEdit::Sort { ids } => group(
                "tags/update_sort",
                &[("tagids", &tag_ids(&ids, true)?), ("csrf", csrf)],
            ),
            FollowEdit::Assign { mid, ids } => {
                check_peer(&mid, account)?;
                group(
                    "tags/addUsers",
                    &[
                        ("fids", &mid),
                        ("tagids", &tag_ids(&ids, false)?),
                        ("csrf", csrf),
                    ],
                )
            }
            FollowEdit::Special { mid, enabled } => {
                check_peer(&mid, account)?;
                let path = if enabled {
                    "/x/relation/tag/special/add"
                } else {
                    "/x/relation/tag/special/del"
                };
                self.post_data_for(path, &[("fid", &mid), ("csrf", csrf)], account)
            }
            FollowEdit::Follow { ref mid, enabled }
            | FollowEdit::FollowBack { ref mid, enabled } => {
                check_peer(mid, account)?;
                let source = if matches!(edit, FollowEdit::FollowBack { .. }) {
                    "107"
                } else {
                    "11"
                };
                self.modify_relation_from(mid, if enabled { "1" } else { "2" }, source, account)
                    .map(|_| Value::Null)
            }
            FollowEdit::RemoveFan { mid } => {
                check_peer(&mid, account)?;
                self.modify_relation(&mid, "7", account)
                    .map(|_| Value::Null)
            }
            _ => return Err("系统分组不可编辑".into()),
        };
        self.check_role(Role::Main, Some(revision))?;
        Ok(match result {
            Ok(data) => json!({"state":"saved", "id":data["id"].as_i64()}),
            Err(MutationError::Rejected(message)) => json!({"state":"rejected", "message":message}),
            Err(MutationError::Unknown) => json!({"state":"unknown"}),
        })
    }

    pub(in crate::vod) fn follow_groups(&self, revision: u32) -> Result<Value> {
        let session = self.main_reader(Some(revision))?;
        let result = self.get_data_for("/x/relation/tags", &[], credentials(&session));
        self.check_role(Role::Main, Some(revision))?;
        groups(result?)
    }

    pub(in crate::vod) fn follow_group(
        &self,
        tag_id: i64,
        page: u32,
        attention: bool,
        revision: u32,
    ) -> Result<Value> {
        let page = valid_page(page)?;
        if !valid_tag(tag_id) {
            return Err("关注分组标识无效".into());
        }
        let session = self.main_reader(Some(revision))?;
        let account = credentials(&session).ok_or("请先设置主账号")?;
        let path = format!(
            "/x/relation/tag?mid={}&tagid={tag_id}&pn={page}&ps={PAGE_SIZE}&order_type={}",
            account.uid(),
            if attention { "attention" } else { "" }
        );
        let result = self.get_bytes_for(&path, Some(account));
        self.check_role(Role::Main, Some(revision))?;
        let response: Value =
            serde_json::from_slice(&result?).map_err(|_| "关注分组成员响应无效")?;
        // This endpoint returns an explicit null for an empty group.
        if response["code"] == 0 && response.get("data") == Some(&Value::Null) {
            return Ok(Self::relation_rows(page, &[], None));
        }
        let data = checked_data(response)?;
        let list = data.as_array().ok_or("关注分组成员响应缺少列表")?;
        Ok(Self::relation_rows(page, list, None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, Kind, tests::sample_profile};
    use crate::vod::test_http::serve;
    use std::{net::TcpListener, thread};

    fn setup() -> (Catalog, u32, TcpListener) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            profile: Some(sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        (catalog, revision, listener)
    }

    #[test]
    fn writes_follow_groups_and_relations_once_with_captured_credentials() {
        let (catalog, revision, listener) = setup();
        let server = thread::spawn(move || {
            let mut requests = Vec::new();
            for body in [
                r#"{"code":0,"data":{"tagid":42}}"#,
                r#"{"code":0}"#,
                r#"{"code":0}"#,
                r#"{"code":0}"#,
                r#"{"code":0}"#,
                r#"{"code":0}"#,
                r#"{"code":0}"#,
                r#"{"code":0}"#,
                r#"{"code":0}"#,
                r#"{"code":0,"data":{"tagid":0}}"#,
                r#"{"code":-403}"#,
                "{}",
            ] {
                requests.push(serve(&listener, body, || {}));
            }
            requests
        });
        let send = |edit: Value| {
            let request = json!({"action":"editFollow","edit":edit,"roleRevision":revision});
            catalog
                .query(serde_json::from_value(request).unwrap())
                .unwrap()
        };
        let edits = [
            (
                json!({"kind":"create","name":" A&B "}),
                "tag/create",
                "tag=A%26B",
            ),
            (
                json!({"kind":"rename","id":42,"name":"B"}),
                "tag/update",
                "tagid=42&name=B",
            ),
            (
                json!({"kind":"sort","ids":[42,1]}),
                "tags/update_sort",
                "tagids=42%2C1",
            ),
            (
                json!({"kind":"assign","mid":"23","ids":[-10,42]}),
                "tags/addUsers",
                "fids=23&tagids=-10%2C42",
            ),
            (
                json!({"kind":"assign","mid":"23","ids":[]}),
                "tags/addUsers",
                "fids=23&tagids=0",
            ),
            (json!({"kind":"delete","id":42}), "tag/del", "tagid=42"),
            (
                json!({"kind":"special","mid":"23","enabled":true}),
                "tag/special/add",
                "fid=23",
            ),
            (
                json!({"kind":"special","mid":"23","enabled":false}),
                "tag/special/del",
                "fid=23",
            ),
            (
                json!({"kind":"removeFan","mid":"23"}),
                "modify",
                "fid=23&act=7&re_src=11",
            ),
        ];
        for (edit, _, _) in &edits {
            let receipt = send(edit.clone());
            assert_eq!(receipt["state"], "saved");
            if edit["kind"] == "create" {
                assert_eq!(receipt["id"], 42);
            }
        }
        for expected in ["unknown", "rejected", "unknown"] {
            assert_eq!(send(edits[0].0.clone())["state"], expected);
        }
        for ((_, endpoint, fields), (path, form)) in edits.into_iter().zip(server.join().unwrap()) {
            assert!(path.starts_with(&format!("POST /x/relation/{endpoint}")));
            if !endpoint.contains("special") && endpoint != "modify" {
                assert!(path.contains("x-bili-device-req-json=") && path.contains("333.1387"));
            }
            assert!(form.contains(fields) && form.contains("csrf=sample-a"));
        }
    }

    #[test]
    fn following_and_fans_use_the_selected_order_and_follow_back_source() {
        let (catalog, revision, listener) = setup();
        let server = thread::spawn(move || {
            let page = r#"{"code":0,"data":{"list":[{"mid":42,"uname":"user","attribute":6,"mtime":123}]}}"#;
            let (recent, _) = serve(&listener, page, || {});
            let (fans, _) = serve(&listener, page, || {});
            let (following, _) = serve(&listener, page, || {});
            let (tag, _) = serve(&listener, r#"{"code":0,"data":[]}"#, || {});
            let (_, back) = serve(&listener, r#"{"code":0}"#, || {});
            let (_, unfollow) = serve(&listener, r#"{"code":0}"#, || {});
            assert!(!recent.contains("order_type="));
            for path in [fans, following, tag] {
                assert!(path.contains("order_type=attention"));
            }
            assert!(back.contains("fid=42&act=1&re_src=107"));
            assert!(unfollow.contains("fid=42&act=2&re_src=11"));
        });
        let query = |mut request: Value| {
            request["roleRevision"] = json!(revision);
            catalog
                .query(serde_json::from_value(request).unwrap())
                .unwrap()
        };
        let recent = query(json!({"action":"fans","page":1,"newest":true}));
        assert_eq!(recent["items"][0]["attribute"], 6);
        assert_eq!(recent["items"][0]["time"], 123);
        query(json!({"action":"fans","page":1}));
        query(json!({"action":"following","page":1,"attention":true}));
        query(json!({"action":"followGroup","page":2,"tagId":1,"attention":true}));
        for (kind, enabled) in [("followBack", true), ("follow", false)] {
            let receipt = query(
                json!({"action":"editFollow","edit":{"kind":kind,"mid":"42","enabled":enabled}}),
            );
            assert_eq!(receipt["state"], "saved");
        }
        server.join().unwrap();
    }

    #[test]
    fn validates_edits_and_discards_a_reply_after_same_uid_relogin() {
        let (catalog, revision, listener) = setup();
        let edit =
            |data: Value| catalog.edit_follow(serde_json::from_value(data).unwrap(), revision);
        for invalid in [
            json!({"kind":"create","name":" "}),
            json!({"kind":"rename","name":"new","id":-2}),
            json!({"kind":"delete","id":0}),
            json!({"kind":"sort","ids":[1,1]}),
            json!({"kind":"sort","ids":[-10]}),
            json!({"kind":"sort","ids":[]}),
            json!({"kind":"assign","mid":"23","ids":[0,2]}),
            json!({"kind":"assign","mid":"23","ids":[-4]}),
            json!({"kind":"removeFan","mid":"10001"}),
            json!({"kind":"special","mid":"0","enabled":true}),
        ] {
            assert!(edit(invalid).is_err());
        }
        assert!(group_name(&"字".repeat(17)).is_err());
        let create = json!({"kind":"create","name":"旅行"});
        let guard = catalog.relation_write.lock().unwrap();
        assert!(edit(create.clone()).is_err());
        drop(guard);
        let profile = catalog.profile.clone().unwrap();
        let server = thread::spawn(move || {
            serve(
                &listener,
                r#"{"code":0,"data":{"mid":23,"attribute":2,"tag":[0,4,4,-10],"special":1}}"#,
                || {},
            );
            serve(
                &listener,
                r#"{"code":0,"data":{"mid":24,"attribute":2,"tag":[],"special":0}}"#,
                || {},
            );
            serve(&listener, r#"{"code":0,"data":{"tagid":24}}"#, || {
                let backup = br#"{"10001":{"cookies":{"DedeUserID":"10001","bili_jct":"replacement"},"type":[0,2]}}"#;
                let preview = profile.inspect(Kind::Accounts, backup).unwrap();
                let id = preview["id"].as_u64().unwrap().try_into().unwrap();
                profile.command(Command::Commit { id }).unwrap();
            });
        });
        assert_eq!(
            catalog.follow_details("23", revision).unwrap(),
            json!({"ids":[4,-10],"special":true})
        );
        assert!(catalog.follow_details("23", revision).is_err());
        assert!(edit(create.clone()).unwrap_err().contains("账号"));
        server.join().unwrap();
        assert!(edit(create).is_err());
    }

    #[test]
    fn group_ids_are_unique_in_server_order_and_safe_for_the_ui() {
        let result = groups(json!([
            {"tagid":0,"name":"默认","count":0}, {"tagid":-2}, {"tagid":-10},
            {"tagid":0}, {}, {"tagid":-9}, {"tagid":9007199254740993_i64}, {"tagid":31}
        ]))
        .unwrap();
        let ids: Vec<_> = result
            .as_array()
            .unwrap()
            .iter()
            .map(|tag| tag["id"].as_i64().unwrap())
            .collect();
        assert_eq!(ids, [0, -2, -10, 31]);
        assert_eq!(result[0], json!({"id":0,"name":"默认","count":0}));
        for invalid in [json!(null), json!({}), json!([{"tagid":"2"}])] {
            assert!(groups(invalid).is_err());
        }
    }

    #[test]
    fn groups_and_pages_are_scoped_to_the_current_main_account() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        assert!(catalog.follow_groups(revision + 1).is_err());
        assert!(catalog.follow_group(1, 1, false, revision + 1).is_err());
        assert!(catalog.follow_group(-8, 1, false, revision).is_err());
        assert!(catalog.follow_group(1, 0, false, revision).is_err());
        let server = thread::spawn(move || {
            let (tags, _) = serve(&listener, r#"{"code":0,"data":[{"tagid":-10}]}"#, || {});
            let mut rows = vec![Value::Null; PAGE_SIZE];
            rows[0] = json!({"mid":9007199254740993_u64,"uname":"Alice"});
            let body = json!({"code":0,"data":rows}).to_string();
            let (page, _) = serve(&listener, &body, || {});
            serve(&listener, r#"{"code":0,"data":{}}"#, || {});
            serve(&listener, r#"{"code":0,"data":null}"#, || {});
            serve(&listener, &body, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            (tags, page)
        });
        let query = |request| catalog.query(serde_json::from_value(request).unwrap());
        let tags = query(json!({"action":"followGroups","roleRevision":revision})).unwrap();
        assert_eq!(tags[0]["id"], -10);
        let read = |page| {
            query(json!({"action":"followGroup","roleRevision":revision,"page":page,"tagId":-10}))
        };
        let data = read(2).unwrap();
        assert_eq!(data["items"][0]["mid"], "9007199254740993");
        assert_eq!(data["hasMore"], true);
        assert!(read(3).is_err());
        assert_eq!(read(3).unwrap(), json!({"items":[], "hasMore":false}));
        assert!(read(1).unwrap_err().contains("账号用途"));
        let (tags, page) = server.join().unwrap();
        assert!(tags.starts_with("GET /x/relation/tags"));
        assert!(page.starts_with("GET /x/relation/tag?mid=10001&tagid=-10&pn=2&ps=20&order_type="));
    }
}
