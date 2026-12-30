use super::*;

const PRECIOUS_SIZE: usize = 100;
const LOCATION: (&str, &str) = ("web_location", "333.934");
const WEEKLY: &str = "https://www.bilibili.com/v/popular/weekly";

#[derive(Serialize)]
pub(super) struct WeeklyIssues {
    revision: Option<u32>,
    issues: Vec<Issue>,
}

#[derive(Serialize)]
pub(super) struct WeeklyPage {
    #[serde(flatten)]
    videos: VideoPage,
    name: Option<String>,
    label: Option<String>,
    reminder: Option<String>,
}

#[derive(Serialize)]
struct Issue {
    number: u32,
    name: String,
}

impl Catalog {
    // Fetch the directory once per reader, not once per issue. Its revision
    // also binds a delayed selection to the original recommendation role.
    pub(super) fn weekly_issues(&self) -> Result<WeeklyIssues> {
        let session = self.role_account(Role::Recommend);
        let data = self.signed_role_from(
            "/x/web-interface/popular/series/list",
            &[LOCATION],
            Role::Recommend,
            &session,
            WEEKLY,
        )?;
        let list = data["list"].as_array().ok_or("每周必看缺少期数列表")?;
        let mut issues = Vec::with_capacity(list.len());
        let mut seen = HashSet::new();
        for entry in list {
            let number = entry["number"]
                .as_u64()
                .and_then(|n| u32::try_from(n).ok())
                .filter(|&n| n > 0)
                .ok_or("每周必看期数无效")?;
            if seen.insert(number) {
                issues.push(Issue {
                    number,
                    name: entry["name"].as_str().unwrap_or_default().trim().to_owned(),
                });
            }
        }
        Ok(WeeklyIssues {
            revision: role_revision(&session),
            issues,
        })
    }

    pub(super) fn weekly(&self, number: u32, revision: Option<u32>) -> Result<WeeklyPage> {
        if number == 0 {
            return Err("每周必看期数无效".into());
        }
        let session = self.role_account(Role::Recommend);
        if role_revision(&session) != revision {
            return Err("推荐账号已变更，请刷新期数列表".into());
        }
        let scope = self.discovery_account();
        let data = self.signed_role_from(
            "/x/web-interface/popular/series/one",
            &[("number", &number.to_string()), LOCATION],
            Role::Recommend,
            &session,
            &format!("{WEEKLY}?num={number}"),
        )?;
        if let Some(actual) = data["config"]["number"].as_u64()
            && actual != u64::from(number)
        {
            return Err("返回的每周必看期数不匹配".into());
        }
        let list = data["list"].as_array().ok_or("每周必看缺少视频列表")?;
        let items = self.filtered_cards(list, &scope)?;
        self.check_role(Role::Recommend, revision)?;
        let caption = |value: &Value| {
            value
                .as_str()
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(str::to_owned)
        };
        Ok(WeeklyPage {
            videos: VideoPage {
                items,
                has_more: false,
            },
            name: caption(&data["config"]["name"]),
            label: caption(&data["config"]["label"]),
            reminder: caption(&data["reminder"]),
        })
    }

    pub(super) fn precious(&self, page: u32) -> Result<VideoPage> {
        let page = valid_page(page)?;
        let session = self.role_account(Role::Recommend);
        let scope = self.discovery_account();
        let data = self.signed_role_from(
            "/x/web-interface/popular/precious",
            &[
                ("page", &page.to_string()),
                ("page_size", &PRECIOUS_SIZE.to_string()),
                LOCATION,
            ],
            Role::Recommend,
            &session,
            "https://www.bilibili.com/v/popular/history",
        )?;
        let list = data["list"].as_array().ok_or("入站必刷缺少视频列表")?;
        let has_more = !list.is_empty()
            && !data["no_more"]
                .as_bool()
                .unwrap_or(list.len() < PRECIOUS_SIZE);
        let items = self.filtered_cards(list, &scope)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        Ok(VideoPage { items, has_more })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::{serve, serve_for, serve_from};
    use serde_json::json;
    use std::{net::TcpListener, thread};

    fn setup() -> (Catalog, TcpListener) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        profile
            .command(Command::Assign {
                role: Role::Recommend,
                uid: Some("9007199254740999".into()),
                revision: 1,
            })
            .unwrap();
        let catalog = Catalog {
            profile: Some(profile),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Default::default()
        };
        *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
        (catalog, listener)
    }

    #[test]
    fn weekly_binds_issues_to_the_recommendation_role_and_filters_as_main() {
        let (catalog, listener) = setup();
        let server = thread::spawn(move || {
            let directory = json!({"code":0,"data":{"list":[
                {"number":42,"name":"第 42 期"},{"number":42},{"number":41}
            ]}});
            let list = serve_from(
                &listener,
                "sample-b",
                Some(WEEKLY),
                &directory.to_string(),
                || {},
            )
            .0;
            let data = json!({"code":0,"data":{"config":{"number":41,"label":"  第41期  ","name":" 本周精选 "},
            "reminder":"周五更新","list":[
                {"bvid":"BV1Kb411W75A","title":"blocked","owner":{"mid":10}},
                {"bvid":"BV1Kb411W75B","title":"video","pubdate":1700012345,"duration":3723,"stat":{"view":0,"danmaku":0},"is_cooperation":1}
            ]}});
            let path = serve_from(
                &listener,
                "sample-b",
                Some("https://www.bilibili.com/v/popular/weekly?num=41"),
                &data.to_string(),
                || {},
            )
            .0;
            serve(
                &listener,
                r#"{"code":0,"data":{"list":[{"mid":10}],"total":1}}"#,
                || {},
            );
            (list, path)
        });
        let directory = catalog.query(Query::WeeklyIssues).unwrap();
        assert_eq!(
            directory["issues"],
            json!([{"number":42,"name":"第 42 期"},{"number":41,"name":""}])
        );
        let videos = catalog
            .query(
                serde_json::from_value(json!({
                    "action":"weekly", "number":41, "revision":directory["revision"]
                }))
                .unwrap(),
            )
            .unwrap();
        let (list, path) = server.join().unwrap();
        assert!(list.starts_with("GET /x/web-interface/popular/series/list?"));
        assert!(path.contains("number=41") && path.contains("w_rid="));
        assert_eq!(videos["name"], "本周精选");
        assert_eq!(videos["label"], "第41期");
        assert_eq!(videos["reminder"], "周五更新");
        assert_eq!(videos["hasMore"], false);
        assert_eq!(videos["items"].as_array().unwrap().len(), 1);
        let video = &videos["items"][0];
        assert_eq!(video["published"], 1700012345);
        assert_eq!(video["duration"], 3723);
        assert_eq!(video["views"], 0);
        assert_eq!(video["danmaku"], 0);
        assert_eq!(video["position"], 2);
        assert!(video["checkAuthors"].is_number());
    }

    #[test]
    fn season_rankings_use_the_recommendation_role_and_keep_original_positions() {
        let (catalog, listener) = setup();
        let server = thread::spawn(move || {
            let rows = json!({"list":[
                {"title":"无效地址", "url":"https://example.invalid/bangumi/play/ss1"},
                {"title":"番剧", "url":"https://www.bilibili.com/bangumi/play/ep7?from=rank",
                 "cover":"//i0.hdslb.com/bfs/archive/a.jpg", "new_ep":{"index_show":"更新至第 6 话"},
                 "stat":{"view":12000,"follow":0}},
                {"title":"重复", "url":"https://www.bilibili.com/bangumi/play/ep7"},
                {"title":"影片", "season_id":"9007199254740993", "cover":"https://example.invalid/b.jpg"}
            ]});
            for kind in [1, 4, 3, 2, 5, 7] {
                let mut response = json!({"code":0});
                response[if kind == 1 { "result" } else { "data" }] = rows.clone();
                let (path, _) = serve_for(&listener, "sample-b", &response.to_string(), || {});
                let endpoint = if kind == 1 {
                    "/pgc/web/rank/list"
                } else {
                    "/pgc/season/rank/web/list"
                };
                assert!(path.starts_with(&format!("GET {endpoint}?")));
                assert!(path.contains(&format!("season_type={kind}")) && path.contains("day=3"));
            }
        });
        for kind in [1, 4, 3, 2, 5, 7] {
            let query =
                serde_json::from_value(json!({"action":"seasonRanking", "kind":kind})).unwrap();
            let page = catalog.query(query).unwrap();
            assert_eq!(page["hasMore"], false);
            let items = page["items"].as_array().unwrap();
            assert_eq!(items.len(), 2);
            assert_eq!(items[0]["id"], "ep7");
            assert_eq!(items[0]["position"], 2);
            assert_eq!(items[0]["status"], "更新至第 6 话");
            assert_eq!(items[0]["views"], 12000);
            assert_eq!(items[0]["follow"], 0);
            assert_eq!(items[1]["id"], "ss9007199254740993");
            assert_eq!(items[1]["position"], 4);
            assert!(items[1]["cover"].is_null());
        }
        server.join().unwrap();
        assert!(catalog.season_ranking(6).is_err());
    }

    #[test]
    fn rejects_stale_or_invalid_issues_without_fetching_videos() {
        let (catalog, listener) = setup();
        let revision = role_revision(&catalog.role_account(Role::Recommend));
        catalog
            .profile
            .as_ref()
            .unwrap()
            .command(Command::Assign {
                role: Role::Recommend,
                revision: 2,
                uid: None,
            })
            .unwrap();
        assert!(catalog.weekly(42, revision).is_err());
        assert!(catalog.weekly(0, None).is_err());
        assert!(catalog.precious(0).is_err());
        listener.set_nonblocking(true).unwrap();
        assert_eq!(
            listener.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }

    #[test]
    fn precious_uses_raw_page_size_not_the_number_of_distinct_visible_cards() {
        let (catalog, listener) = setup();
        let server = thread::spawn(move || {
            let rows = vec![
                json!({"bvid":"BV1Kb411W75C","title":"video","duration":"1:02:03","play":"12001","video_review":"236","rcmd_reason":{"content":" 近期热门 "}});
                100
            ];
            let data = json!({"code":0,"data":{"list":rows}});
            let path = serve_from(
                &listener,
                "sample-b",
                Some("https://www.bilibili.com/v/popular/history"),
                &data.to_string(),
                || {},
            )
            .0;
            serve(
                &listener,
                r#"{"code":0,"data":{"list":[],"total":0}}"#,
                || {},
            );
            let last = json!({"code":0,"data":{"list":[{"bvid":"BV1Kb411W75D","title":"video","duration":"2:70","play":"--","video_review":-2}]}});
            serve_for(&listener, "sample-b", &last.to_string(), || {});
            path
        });
        let first = catalog.query(Query::Precious { page: 1 }).unwrap();
        let last = catalog.query(Query::Precious { page: 2 }).unwrap();
        let path = server.join().unwrap();
        assert!(path.contains("page=1") && path.contains("page_size=100"));
        assert_eq!(first["hasMore"], true);
        assert_eq!(first["items"].as_array().unwrap().len(), 1);
        assert_eq!(first["items"][0]["duration"], 3723);
        assert_eq!(first["items"][0]["views"], 12001);
        assert_eq!(first["items"][0]["danmaku"], 236);
        assert_eq!(first["items"][0]["badge"], "近期热门");
        assert!(last["items"][0].get("badge").is_none());
        assert_eq!(last["hasMore"], false);
        assert!(last["items"][0].get("duration").is_none());
        assert!(last["items"][0].get("views").is_none());
        assert!(last["items"][0].get("danmaku").is_none());
    }
}
