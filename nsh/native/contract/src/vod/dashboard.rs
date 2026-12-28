use super::*;
use serde_json::json;

impl Catalog {
    pub(super) fn account_dashboard(&self, revision: u32) -> Result<Value> {
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新".into());
        }
        let nav = self.get_data_for("/x/web-interface/nav", &[], Some(&account));
        self.check_role(Role::Main, Some(revision))?;
        let nav = nav?;
        if nav["isLogin"] != true || blacklist::uid(&nav["mid"]) != account.uid().parse().ok() {
            return Err("主账号登录信息失效，请重新登录".into());
        }
        // Statistics can be unavailable while the identity and level remain valid.
        let stats = self
            .get_data_for("/x/web-interface/nav/stat", &[], Some(&account))
            .unwrap_or_default();
        self.check_role(Role::Main, Some(revision))?;
        let level = &nav["level_info"];
        let current = level["current_exp"].as_u64();
        let next = if level["current_level"] == 6 {
            current
        } else {
            level["next_exp"].as_u64()
        };
        Ok(json!({
            "uname": nav["uname"].as_str(),
            "face": nav["face"].as_str().and_then(|url| thumbnail(url, "160w_160h_1c")),
            "money": nav["money"].as_f64(),
            "currentLevel": level["current_level"].as_u64(),
            "currentExp": current,
            "nextExp": next,
            "isSeniorMember": nav["is_senior_member"] == 1,
            "dynamicCount": stats["dynamic_count"].as_u64(),
            "followingCount": stats["following"].as_u64(),
            "fans": stats["follower"].as_u64(),
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use std::{net::TcpListener, thread};

    fn request(nav: Value, stats: Option<Value>, switch: bool) -> Result<Value> {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":nav});
            let (path, _) = test_http::serve(&listener, &response.to_string(), || {});
            assert!(path.starts_with("GET /x/web-interface/nav?"));
            if let Some(stats) = stats {
                let (path, _) = test_http::serve(&listener, &stats.to_string(), || {
                    if switch {
                        profile
                            .command(Command::Assign {
                                revision: 1,
                                role: Role::Main,
                                uid: None,
                            })
                            .unwrap();
                    }
                });
                assert!(path.starts_with("GET /x/web-interface/nav/stat?"));
            }
        });
        let query =
            serde_json::from_value(json!({"action":"accountDashboard","roleRevision":1})).unwrap();
        let value = catalog.query(query);
        server.join().unwrap();
        value
    }

    #[test]
    fn uses_main_account_and_preserves_level_when_stats_fail() {
        let nav = json!({"isLogin":true,"mid":"10001","money":12.5,"is_senior_member":1,
            "level_info":{"current_level":6,"current_exp":40000,"next_exp":"--"}});
        let stats = json!({"code":0,"data":{"dynamic_count":4,"following":5,"follower":6}});
        let data = request(nav.clone(), Some(stats), false).unwrap();
        assert_eq!(data["money"], 12.5);
        assert_eq!(data["isSeniorMember"], true);
        assert_eq!(data["dynamicCount"], 4);
        assert_eq!(data["followingCount"], 5);
        assert_eq!(data["fans"], 6);
        let data = request(nav, Some(json!({"code":-1})), false).unwrap();
        assert_eq!(data["nextExp"], 40000);
        assert!(data["fans"].is_null());
    }

    #[test]
    fn rejects_foreign_signed_out_and_late_responses() {
        assert!(request(json!({"isLogin":false,"mid":10001}), None, false).is_err());
        assert!(request(json!({"isLogin":true,"mid":2}), None, false).is_err());
        assert!(
            request(
                json!({"isLogin":true,"mid":10001}),
                Some(json!({"code":0,"data":{}})),
                true
            )
            .unwrap_err()
            .contains("变更")
        );
    }
}
