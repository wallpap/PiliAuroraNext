use super::*;
use std::collections::HashSet;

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
            groups.push(json!({"id": id, "name": name, "count": tag["count"].as_u64()}));
        }
    }
    if !tags.is_empty() && groups.is_empty() {
        return Err("关注分组响应缺少有效分组".into());
    }
    Ok(Value::Array(groups))
}

impl Catalog {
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
        revision: u32,
    ) -> Result<Value> {
        let page = valid_page(page)?;
        if !valid_tag(tag_id) {
            return Err("关注分组标识无效".into());
        }
        let session = self.main_reader(Some(revision))?;
        let account = credentials(&session).ok_or("请先设置主账号")?;
        let path = format!(
            "/x/relation/tag?mid={}&tagid={tag_id}&pn={page}&ps={PAGE_SIZE}&order_type=",
            account.uid()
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
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::serve;
    use std::{net::TcpListener, thread};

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
        assert!(catalog.follow_group(1, 1, revision + 1).is_err());
        assert!(catalog.follow_group(-8, 1, revision).is_err());
        assert!(catalog.follow_group(1, 0, revision).is_err());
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
