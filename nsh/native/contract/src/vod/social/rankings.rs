use super::*;

impl Catalog {
    pub(in crate::vod) fn upower_rank(
        &self,
        mid: &str,
        privilege: Option<u32>,
        revision: Option<u32>,
    ) -> Result<Value> {
        check_mid(mid)?;
        let session = self.main_reader(revision)?;
        let account = credentials(&session);
        let mut params = vec![
            ("up_mid", mid),
            ("pn", "1"),
            ("ps", "100"),
            ("mobi_app", "web"),
            ("web_location", "333.1196"),
        ];
        let tier = privilege.map(|id| id.to_string());
        if let Some(id) = tier.as_deref() {
            params.push(("privilege_type", id));
        }
        if let Some(csrf) = account.and_then(Credentials::csrf) {
            params.push(("csrf", csrf));
        }
        let result = self.get_data_from(
            "/x/upower/up/member/rank/v2",
            &params,
            account,
            SPACE_REFERER,
        );
        self.check_role(Role::Main, role_revision(&session))?;
        upower_page(&result?)
    }

    pub(in crate::vod) fn member_guard(
        &self,
        mid: &str,
        page: u32,
        revision: Option<u32>,
    ) -> Result<Value> {
        check_mid(mid)?;
        let page = valid_page(page)?;
        let session = self.main_reader(revision)?;
        let result = self.live_data(
            &format!(
                "/xlive/app-ucenter/v1/guard/MainGuardCardAll?ruid={mid}&page={page}&page_size=20"
            ),
            credentials(&session),
        );
        self.check_role(Role::Main, role_revision(&session))?;
        guard_page(&result?)
    }
}

fn upower_page(data: &Value) -> Result<Value> {
    if !data.is_object() {
        return Err("充电排行榜响应无效".into());
    }
    let mut levels = Vec::new();
    let mut seen = HashSet::new();
    for level in data["level_info"].as_array().into_iter().flatten() {
        let privilege = level["privilege_type"]
            .as_u64()
            .and_then(|id| u32::try_from(id).ok());
        if !level.is_object()
            || (privilege.is_none() && !levels.is_empty())
            || !seen.insert(privilege)
        {
            continue;
        }
        levels.push(json!({
            "privilege": privilege, "name": level["name"].as_str(),
            "count": level["member_total"].as_u64(),
        }));
    }
    let rows = match &data["rank_info"] {
        Value::Null => &[][..],
        Value::Array(items) => items,
        _ => return Err("充电排行榜列表无效".into()),
    };
    // Anonymous supporters still occupy a rank, but have no space to open.
    let items: Vec<_> = rows.iter().filter(|row| row.is_object()).take(100).enumerate().map(|(index, row)| {
        let mid = blacklist::uid(&row["mid"]).map(|uid| uid.to_string());
        json!({
            "id": index.to_string(), "mid": mid, "day": row["day"].as_u64(),
            "name": row["nickname"].as_str().filter(|name| !name.trim().is_empty()).unwrap_or("匿名用户"),
            "avatar": row["avatar"].as_str().and_then(|url| thumbnail(url, "96w_96h_1c")),
        })
    }).collect();
    Ok(json!({"levels": levels, "items": items, "hasMore": false}))
}

fn guard_page(data: &Value) -> Result<Value> {
    let rows = data["guard_top_list"]
        .as_array()
        .ok_or("舰队响应缺少列表")?;
    let items: Vec<_> = rows
        .iter()
        .filter_map(|row| {
            let mid = blacklist::uid(&row["uid"])?.to_string();
            Some(json!({
                "id": mid, "mid": mid, "name": row["username"].as_str()?,
                "avatar": row["face"].as_str().and_then(|url| thumbnail(url, "128w_128h_1c")),
                "guardLevel": row["guard_level"].as_u64(),
            }))
        })
        .collect();
    Ok(json!({"items": items, "hasMore": !rows.is_empty() && data["has_more"] == 1}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::{serve, serve_for};
    use std::{net::TcpListener, thread};

    #[test]
    fn guest_ranking_keeps_anonymous_supporters_and_distinct_tiers() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let body = json!({"code":0, "data":{
                "rank_info":[{"mid":9007199254740993_u64, "nickname":"松", "day":12, "avatar":"https://example.org/x"}, {"mid":0}, {}],
                "level_info":[{"name":"全部","member_total":8},{"privilege_type":1,"name":"一档"},{"privilege_type":1},{"name":"重复"}]
            }});
            serve_for(&listener, "", &body.to_string(), || {}).0
        });
        let page = catalog
            .query(
                serde_json::from_value(json!({
                    "action":"upowerRank","mid":"42","roleRevision":null
                }))
                .unwrap(),
            )
            .unwrap();
        assert_eq!(page["levels"].as_array().unwrap().len(), 2);
        assert_eq!(page["levels"][1]["privilege"], 1);
        assert_eq!(page["items"][0]["mid"], "9007199254740993");
        assert_eq!(page["items"][0]["day"], 12);
        assert!(page["items"][0]["avatar"].is_null());
        assert!(page["items"][1]["mid"].is_null());
        assert_ne!(page["items"][1]["id"], page["items"][2]["id"]);
        let path = server.join().unwrap();
        assert!(path.starts_with("GET /x/upower/up/member/rank/v2?up_mid=42&pn=1&ps=100"));
        assert!(!path.contains("privilege_type") && !path.contains("csrf"));
        assert!(upower_page(&json!({"rank_info":false})).is_err());
    }

    #[test]
    fn rankings_use_the_main_account_and_reject_late_guard_pages() {
        let profile = sample_profile();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: origin.clone(),
            live_origin: origin,
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        assert!(catalog.upower_rank("42", None, None).is_err());
        assert!(catalog.member_guard("42", 0, Some(revision)).is_err());
        assert!(catalog.member_guard("042", 1, Some(revision)).is_err());
        let server = thread::spawn(move || {
            let rank = serve(&listener, r#"{"code":0,"data":{"rank_info":[]}}"#, || {}).0;
            let body = r#"{"code":0,"data":{"guard_top_list":[{"uid":"9007199254740993","username":"云","guard_level":2},{"uid":0}],"has_more":1}}"#;
            let guard = serve(&listener, body, || {}).0;
            serve(&listener, body, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            (rank, guard)
        });
        catalog.upower_rank("42", Some(2), Some(revision)).unwrap();
        let page = catalog
            .query(
                serde_json::from_value(json!({
                    "action":"memberGuard","mid":"42","page":2,"roleRevision":revision
                }))
                .unwrap(),
            )
            .unwrap();
        assert_eq!(page["items"].as_array().unwrap().len(), 1);
        assert_eq!(page["items"][0]["mid"], "9007199254740993");
        assert_eq!(page["items"][0]["guardLevel"], 2);
        assert_eq!(page["hasMore"], true);
        assert!(
            catalog
                .member_guard("42", 3, Some(revision))
                .unwrap_err()
                .contains("账号用途")
        );
        let (rank, guard) = server.join().unwrap();
        assert!(rank.contains("privilege_type=2") && rank.contains("csrf=sample-a"));
        assert!(guard.starts_with(
            "GET /xlive/app-ucenter/v1/guard/MainGuardCardAll?ruid=42&page=2&page_size=20 "
        ));
        assert!(guard_page(&json!({})).is_err());
        assert_eq!(
            guard_page(&json!({"guard_top_list":[],"has_more":1})).unwrap()["hasMore"],
            false
        );
    }
}
