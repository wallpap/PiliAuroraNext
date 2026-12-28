use super::*;
use crate::profile::{Command, Preferences, tests::sample_profile};
use crate::vod::test_http::serve;
use std::{net::TcpListener, thread};

const MID: &str = "9007199254740993";

fn setup() -> (Catalog, u32, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let revision = profile.role_account(Role::Main).unwrap().revision;
    let catalog = Catalog {
        profile: Some(profile),
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    (catalog, revision, listener)
}

fn set(catalog: &Catalog, revision: u32, blocked: bool) -> Result<Value> {
    catalog.query(
        serde_json::from_value(json!({
            "action":"setAuthorBlocked", "mid":MID, "roleRevision":revision, "blocked":blocked,
        }))
        .unwrap(),
    )
}

#[test]
fn separates_management_pages_from_complete_filter_and_checks_staff() {
    let (catalog, revision, listener) = setup();
    let server = thread::spawn(move || {
        for (page, body) in [
            (
                1,
                r#"{"code":0,"data":{"total":51,"list":[{"mid":9007199254740993,"uname":"甲","mtime":1705288500}]}}"#,
            ),
            (
                1,
                r#"{"code":0,"data":{"total":2,"list":[{"mid":"9007199254740993"}]}}"#,
            ),
            (2, r#"{"code":0,"data":{"total":2,"list":[{"mid":42}]}}"#),
        ] {
            let (path, _) = serve(&listener, body, || {});
            assert!(path.starts_with(&format!("GET /x/relation/blacks?pn={page}&ps=50&")));
            assert!(path.contains("csrf=sample-a"));
        }
        serve(&listener, r#"{"code":0}"#, || {})
    });
    let page = catalog
        .query(
            serde_json::from_value(json!({
                "action":"blockedAuthors", "page":1, "roleRevision":revision,
            }))
            .unwrap(),
        )
        .unwrap();
    assert_eq!(page["items"][0]["mid"], MID);
    assert_eq!(page["items"][0]["addedAt"], 1705288500);
    assert_eq!(page["hasMore"], true);
    assert!(catalog.blocked_authors.lock().unwrap().is_none());
    let entries = [
        json!({"bvid":"BV1Kb411W75N", "title":"合作", "staff":[{"mid":MID}]}),
        json!({"bvid":"BV1Kb411W75M", "title":"投稿", "owner":{"mid":"42"}}),
        json!({"bvid":"BV1Kb411W75L", "title":"保留", "mid":43}),
    ];
    let scope = catalog.discovery_account();
    let cards = catalog.filtered_cards(&entries, &scope).unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0].video.title, "保留");
    assert_eq!(cards[0].position, 3);
    assert_eq!(set(&catalog, revision, false).unwrap()["state"], "saved");
    let cards = catalog.filtered_cards(&entries, &scope).unwrap();
    assert_eq!(cards.len(), 2);
    assert_eq!(cards[0].video.title, "合作");
    let (path, form) = server.join().unwrap();
    assert!(path.starts_with("POST /x/relation/modify?"));
    assert!(form.contains(&format!("fid={MID}&act=6&re_src=11")));
    assert!(form.contains("csrf=sample-a"));
}

#[test]
fn checks_uncertain_block_once_and_distinguishes_rejection() {
    let (catalog, revision, listener) = setup();
    let server = thread::spawn(move || {
        for expected in [128, 0] {
            let (_, form) = serve(&listener, "{}", || {});
            assert!(form.contains("&act=5&"));
            let body = json!({"code":0,"data":{"attribute":expected}}).to_string();
            let (path, _) = serve(&listener, &body, || {});
            assert!(path.starts_with(&format!("GET /x/relation?fid={MID}")));
        }
        serve(&listener, r#"{"code":-403}"#, || {})
    });
    for expected in ["saved", "unknown", "rejected"] {
        assert_eq!(set(&catalog, revision, true).unwrap()["state"], expected);
    }
    server.join().unwrap();
}

#[test]
fn refuses_invalid_targets_concurrent_relation_writes_and_changed_accounts() {
    let (catalog, revision, listener) = setup();
    for mid in ["10001", "010001", "-1", "0", "18446744073709551616"] {
        assert!(catalog.set_author_blocked(mid, true, revision).is_err());
    }
    assert!(catalog.blacklist_page(0, revision).is_err());
    assert!(catalog.blacklist_page(1, revision + 1).is_err());
    assert!(set(&catalog, revision + 1, true).is_err());
    let guard = catalog.relation_write.lock().unwrap();
    assert!(set(&catalog, revision, true).is_err());
    assert!(catalog.set_following(MID, true, revision).is_err());
    drop(guard);
    assert!(catalog.set_following("010001", true, revision).is_err());
    let profile = catalog.profile.clone().unwrap();
    let server = thread::spawn(move || {
        serve(&listener, r#"{"code":0}"#, || {
            profile
                .command(Command::Assign {
                    revision: 1,
                    role: Role::Main,
                    uid: Some("9007199254740999".into()),
                })
                .unwrap();
        })
    });
    assert!(set(&catalog, revision, true).is_err());
    server.join().unwrap();
    assert!(catalog.blocked_authors.lock().unwrap().is_none());
}

#[test]
fn creator_relationship_overrides_card_but_must_match_the_target() {
    let (catalog, revision, listener) = setup();
    let server = thread::spawn(move || {
        let card = json!({"code":0,"data":{"card":{"name":"甲","mid":MID},"following":true}});
        serve(&listener, &card.to_string(), || {});
        serve(&listener, r#"{"code":0,"data":{"attribute":128}}"#, || {});
        serve(&listener, "{}", || {});
        serve(
            &listener,
            r#"{"code":0,"data":{"mid":42,"attribute":128}}"#,
            || {},
        );
    });
    let card = catalog
        .creator(MID, social::SpaceReader::SignedIn(revision))
        .unwrap();
    assert_eq!(card["blocked"], true);
    assert_eq!(card["following"], false);
    assert_eq!(set(&catalog, revision, true).unwrap()["state"], "unknown");
    server.join().unwrap();
}

#[test]
fn failed_sync_preserves_confirmed_edits_and_never_installs_partial_rows() {
    let (catalog, revision, listener) = setup();
    let server = thread::spawn(move || {
        serve(&listener, r#"{"code":0}"#, || {});
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"mid":42}],"total":2}}"#,
            || {},
        );
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"mid":"bad"}],"total":2}}"#,
            || {},
        );
    });
    assert_eq!(set(&catalog, revision, true).unwrap()["state"], "saved");
    let entries = [
        json!({"bvid":"BV1Kb411W75N", "title":"屏蔽", "owner":{"mid":MID}}),
        json!({"bvid":"BV1Kb411W75M", "title":"保留", "mid":42}),
    ];
    let cards = catalog
        .filtered_cards(&entries, &catalog.discovery_account())
        .unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0].video.title, "保留");
    server.join().unwrap();
}

#[test]
fn checks_only_missing_staff_and_reuses_identities_after_unblocking() {
    let (catalog, revision, listener) = setup();
    let bvid = "BV1Kb411W75N";
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    let server = thread::spawn(move || {
        let list = json!({"code":0, "data":{"list":[{"mid":MID}]}});
        serve(&listener, &list.to_string(), || {});
        let detail = json!({"code":0, "data":{"bvid":bvid, "staff":[{"mid":MID}]}});
        let (path, _) = serve(&listener, &detail.to_string(), || {});
        assert!(path.starts_with("GET /x/web-interface/wbi/view?"));
        assert!(path.contains(bvid));
        serve(&listener, r#"{"code":0}"#, || {});
    });
    let entries = [
        json!({"bvid":bvid, "title":"待核对", "rights":{"is_cooperation":1}}),
        json!({"bvid":"BV1Kb411W75M", "title":"普通", "mid":42}),
        json!({"bvid":"BV1Kb411W75L", "title":"已知", "is_union_video":1, "staff":[{"mid":42}]}),
    ];
    let scope = catalog.discovery_account();
    let cards = catalog.filtered_cards(&entries, &scope).unwrap();
    assert_eq!(cards[0].check_authors, Some(revision));
    assert!(cards[1..].iter().all(|item| item.check_authors.is_none()));
    let query = serde_json::from_value(json!({
        "action":"checkAuthors", "bvid":bvid, "roleRevision":revision,
    }))
    .unwrap();
    assert_eq!(catalog.query(query).unwrap(), true);
    assert_eq!(catalog.filtered_cards(&entries, &scope).unwrap().len(), 2);
    assert_eq!(set(&catalog, revision, false).unwrap()["state"], "saved");
    server.join().unwrap();
    catalog
        .update_blocked_author(revision, 55, Some(true))
        .unwrap();
    let cards = catalog.filtered_cards(&entries, &scope).unwrap();
    assert_eq!(cards.len(), 3);
    assert!(cards[0].check_authors.is_none());
    assert!(!catalog.check_authors(bvid, revision).unwrap());
}

#[test]
fn disabling_coauthor_checks_keeps_uploader_filter_and_invalidates_old_work() {
    let (catalog, revision, listener) = setup();
    let server = thread::spawn(move || {
        let list = json!({"code":0, "data":{"list":[{"mid":MID}]}});
        serve(&listener, &list.to_string(), || {});
    });
    let previous = catalog.discovery_account();
    catalog
        .profile
        .as_ref()
        .unwrap()
        .command(Command::SetPreferences {
            revision: 1,
            preferences: Box::new(Preferences {
                check_cooperative_authors: Some(false),
                ..Default::default()
            }),
        })
        .unwrap();
    let entries = [
        json!({"bvid":"BV1Kb411W75N", "title":"合作", "staff":[{"mid":MID}]}),
        json!({"bvid":"BV1Kb411W75M", "title":"投稿", "owner":{"mid":MID}}),
        json!({"bvid":"BV1Kb411W75L", "title":"未知", "is_cooperation":true}),
    ];
    assert!(catalog.filtered_cards(&entries, &previous).is_err());
    assert!(catalog.check_authors("BV1Kb411W75N", revision).is_err());
    let cards = catalog
        .filtered_cards(&entries, &catalog.discovery_account())
        .unwrap();
    assert_eq!(cards.len(), 2);
    assert!(cards.iter().all(|item| item.check_authors.is_none()));
    server.join().unwrap();
}

#[test]
fn filters_dynamic_sources_before_projection_and_preserves_the_own_feed() {
    let (catalog, revision, listener) = setup();
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    let server = thread::spawn(move || {
        let hidden = json!({"id_str":"1","modules":{"module_author":{"mid":MID}}});
        let first = json!({"code":0,"data":{"has_more":true,"offset":"next_+/","items":[
            hidden,
            {"id_str":"2","orig":{"orig":{"modules":{"module_author":{"mid":9007199254740993_u64}}}}},
            {"id_str":"3","orig":{"modules":{"module_dynamic":{"major":{
                "ugc_season":{"staff":[{"mid":MID}]}
            }}}}}
        ]}});
        let (path, _) = serve(&listener, &first.to_string(), || {});
        assert!(path.starts_with("GET /x/polymer/web-dynamic/v1/feed/all?"));
        let list = json!({"code":0,"data":{"list":[{"mid":MID}]}});
        serve(&listener, &list.to_string(), || {});
        let second = json!({"code":0,"data":{"has_more":false,"items":[
            {"id_str":"4","modules":{"module_dynamic":{"major":{
                "archive":{"bvid":"BV1Kb411W75N","is_union_video":1}
            }}},"orig":{"modules":{"module_dynamic":{"major":{
                "archive":{"bvid":"BV1Kb411W75N","rights":{"is_cooperation":1}},
                "ugc_season":{"bvid":"BV1Kb411W75M","is_cooperation":true}
            }}}}},
            {"id_str":"5","modules":{"module_dynamic":{"major":{
                "archive":{"bvid":"BV1Kb411W75L","is_union_video":1,"staff":[{"mid":"42"}]}
            }}}}
        ]}});
        let (path, _) = serve(&listener, &second.to_string(), || {});
        assert!(path.contains("offset=next_%2B%2F"));
        let (path, _) = serve(&listener, &first.to_string(), || {});
        assert!(path.starts_with("GET /x/polymer/web-dynamic/v1/feed/space?"));
    });
    let read = |offset: Option<&str>, feed: &str| {
        let query = serde_json::from_value(json!({
            "action":"dynamics", "roleRevision":revision, "feed":feed, "offset":offset,
        }))
        .unwrap();
        catalog.query(query).unwrap()
    };
    let first = read(None, "all");
    assert_eq!(first, json!({"items":[],"offset":"next_+/"}));
    let second = read(first["offset"].as_str(), "all");
    assert_eq!(
        second["items"][0]["checkAuthors"],
        json!(["BV1Kb411W75N", "BV1Kb411W75M"])
    );
    assert_eq!(second["items"][1]["id"], "5");
    assert!(second["items"][1].get("checkAuthors").is_none());
    let own = read(None, "own");
    assert_eq!(own["items"].as_array().unwrap().len(), 3);
    server.join().unwrap();
}

#[test]
fn author_portal_paginates_and_filters_feed_by_exact_uid() {
    let (catalog, revision, listener) = setup();
    let server = thread::spawn(move || {
        let portal = json!({"code":0,"data":{"live_users":{"count":"4","items":[
            {"mid":MID,"uname":"甲","room_id":"9527"}, {"mid":MID,"room_id":0}
        ]},"up_list":{"items":[
            {"mid":MID,"uname":"甲","face":"https://example.test/a.jpg","has_update":true},
            {"mid":0}
        ],"offset":"a+/","has_more":true}}});
        let (path, _) = serve(&listener, &portal.to_string(), || {});
        assert!(path.contains("/portal?") && path.contains("up_list_more=1"));
        let next = r#"{"code":0,"data":{"items":[],"has_more":false}}"#;
        let (path, _) = serve(&listener, next, || {});
        assert!(path.contains("/uplist?") && path.contains("offset=a%2B%2F"));
        let (path, _) = serve(&listener, next, || {});
        assert!(path.contains(&format!("host_mid={MID}")) && !path.contains("type="));
        serve(&listener, r#"{"code":0,"data":{"list":[]}}"#, || {});
    });
    for offset in [None, Some("a+/")] {
        let query = serde_json::from_value(json!({
            "action":"dynamicAuthors","roleRevision":revision,"offset":offset
        }))
        .unwrap();
        let result = catalog.query(query).unwrap();
        if offset.is_none() {
            assert_eq!(
                result["items"],
                json!([{"mid":MID,"name":"甲","avatar":null,"updated":true}])
            );
            assert_eq!(result["offset"], "a+/");
            assert_eq!(result["live"]["count"], 4);
            assert_eq!(result["live"]["items"].as_array().unwrap().len(), 1);
            assert_eq!(result["live"]["items"][0]["room"], "9527");
        } else {
            assert!(result.get("live").is_none());
            assert!(result["offset"].is_null());
        }
    }
    let query = serde_json::from_value(json!({
        "action":"dynamics","roleRevision":revision,"feed":{"up":MID}
    }))
    .unwrap();
    catalog.query(query).unwrap();
    server.join().unwrap();
}

#[test]
fn category_feeds_send_the_selected_type_with_the_main_account() {
    let (catalog, revision, listener) = setup();
    let server = thread::spawn(move || {
        let page = r#"{"code":0,"data":{"has_more":false,"items":[]}}"#;
        for feed in ["pgc", "article", "video"] {
            let (path, _) = serve(&listener, page, || {});
            assert!(path.contains(&format!("type={feed}")));
            if feed == "pgc" {
                serve(&listener, r#"{"code":0,"data":{"list":[]}}"#, || {});
            }
        }
    });
    for feed in ["pgc", "article", "video"] {
        let query = serde_json::from_value(json!({
            "action":"dynamics", "roleRevision":revision, "feed":feed,
        }))
        .unwrap();
        catalog.query(query).unwrap();
    }
    server.join().unwrap();
}

#[test]
fn discards_dynamic_feed_when_settings_change_while_reading_the_blacklist() {
    let (catalog, revision, listener) = setup();
    let profile = catalog.profile.clone().unwrap();
    let server = thread::spawn(move || {
        let page = json!({"code":0,"data":{"has_more":false,"items":[{"id_str":"1"}]}});
        serve(&listener, &page.to_string(), || {});
        serve(&listener, r#"{"code":0,"data":{"list":[]}}"#, || {
            profile
                .command(Command::SetPreferences {
                    revision: 1,
                    preferences: Box::new(Preferences {
                        filter_blocked_authors: Some(false),
                        ..Default::default()
                    }),
                })
                .unwrap();
        });
    });
    let query = serde_json::from_value(json!({
        "action":"dynamics", "roleRevision":revision, "feed":"video",
    }))
    .unwrap();
    assert!(catalog.query(query).unwrap_err().contains("内容过滤设置"));
    server.join().unwrap();
}

#[test]
fn mismatched_detail_falls_back_to_known_authors_without_repeated_requests() {
    let (catalog, revision, listener) = setup();
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    let server = thread::spawn(move || {
        let list = json!({"code":0, "data":{"list":[{"mid":MID}]}});
        serve(&listener, &list.to_string(), || {});
        let other = json!({"code":0, "data":{"bvid":"BV1Kb411W75L", "staff":[{"mid":MID}]}});
        serve(&listener, &other.to_string(), || {});
    });
    let bvid = "BV1Kb411W75N";
    let entries = [json!({"bvid":bvid, "title":"未知", "is_union_video":1})];
    let scope = catalog.discovery_account();
    let cards = catalog.filtered_cards(&entries, &scope).unwrap();
    assert_eq!(cards[0].check_authors, Some(revision));
    assert!(!catalog.check_authors(bvid, revision).unwrap());
    server.join().unwrap();
    assert!(
        catalog.filtered_cards(&entries, &scope).unwrap()[0]
            .check_authors
            .is_none()
    );
}
