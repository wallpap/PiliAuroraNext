use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::{serve, serve_for};
use std::{net::TcpListener, thread};

fn setup() -> (Catalog, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = Catalog {
        profile: Some(sample_profile()),
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    (catalog, listener)
}

fn query(catalog: &Catalog, data: Value) -> Result<Value> {
    catalog.query(serde_json::from_value(data).unwrap())
}

#[test]
fn later_uses_raw_count_and_main_role_and_preserves_progress_and_large_ids() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    let server = thread::spawn(move || {
        let data = json!({"code":0,"data":{"count":41,"list":[
            {"aid":9007199254740993_u64,"bvid":"BV1Kb411W75N","title":"音乐","progress":65,"duration":130},
            {"aid":31,"bvid":"BV1Kb411W75A","title":"舞蹈","progress":-1},
            {"aid":32,"title":"失效视频"}
        ]}});
        let path = serve(&listener, &data.to_string(), || {}).0;
        serve(&listener, r#"{"code":0,"data":{"list":null}}"#, || {});
        path
    });
    let page = query(
        &catalog,
        json!({"action":"watchLater","page":2,"keyword":" C++ ","viewed":2,
            "ascending":true,"roleRevision":revision}),
    )
    .unwrap();
    assert_eq!(page["count"], 41);
    assert_eq!(page["hasMore"], true);
    assert_eq!(page["items"].as_array().unwrap().len(), 2);
    assert_eq!(page["items"][0]["aid"], "9007199254740993");
    assert_eq!(page["items"][0]["positionMs"], 65000);
    assert_eq!(page["items"][0]["video"]["duration"], 130);
    assert_eq!(page["items"][1]["completed"], true);
    assert_eq!(page["items"][1]["positionMs"], 0);
    let empty = query(
        &catalog,
        json!({"action":"watchLater","page":1,"keyword":"","viewed":0,"ascending":false}),
    )
    .unwrap();
    assert_eq!(empty, json!({"items":[],"hasMore":false,"count":null}));
    let path = server.join().unwrap();
    for field in [
        "/toview/web?",
        "asc=true",
        "key=C%2B%2B",
        "pn=2",
        "viewed=2",
    ] {
        assert!(path.contains(field));
    }
}

#[test]
fn later_posts_one_batch_or_explicit_clear_scope_and_distinguishes_lost_receipts() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let server = thread::spawn(move || {
        for (suffix, expected, response) in [
            (
                "v2/dels",
                "&resources=9007199254740993%2C42",
                r#"{"code":0}"#,
            ),
            ("clear", "&clean_type=1", r#"{"code":0}"#),
            ("clear", "&clean_type=2", r#"{"code":-1}"#),
            ("clear", "", "{}"),
            ("add", "&aid=42", r#"{"code":0}"#),
        ] {
            let (path, form) = serve(&listener, response, || {});
            assert!(path.starts_with(&format!("POST /x/v2/history/toview/{suffix} ")));
            assert_eq!(form, format!("csrf=sample-a{expected}"));
        }
    });
    let change = |change| {
        query(
            &catalog,
            json!({"action":"manageWatchLater","roleRevision":revision,"change":change}),
        )
    };
    let removed = change(json!({"kind":"remove","aids":["9007199254740993","42"]})).unwrap();
    assert_eq!(removed["state"], "saved");
    let clear = |scope| change(json!({"kind":"clear","scope":scope}));
    assert_eq!(clear("invalid").unwrap()["state"], "saved");
    assert!(clear("completed").unwrap_err().contains("拒绝"));
    assert_eq!(clear("all").unwrap()["state"], "unknown");
    let legacy = query(
        &catalog,
        json!({"action":"saveWatchLater","roleRevision":revision,"aid":"42","selected":true}),
    );
    assert!(legacy.unwrap().is_null());
    server.join().unwrap();
}

#[test]
fn later_rejects_invalid_batches_ambiguous_clears_stale_roles_and_overlapping_writes() {
    let (catalog, _listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    for aids in [
        json!([]),
        json!(["1", "1"]),
        json!(["42", "0"]),
        json!(["1,2"]),
    ] {
        let result = query(
            &catalog,
            json!({"action":"manageWatchLater","roleRevision":revision,
                "change":{"kind":"remove","aids":aids}}),
        );
        assert!(result.unwrap_err().contains("有效"));
    }
    for change in [
        json!({"kind":"clear"}),
        json!({"kind":"clear","scope":"other"}),
    ] {
        assert!(serde_json::from_value::<LaterChange>(change).is_err());
    }
    assert!(
        catalog
            .watch_later(1, "", 0, false, Some(revision + 1))
            .is_err()
    );
    let add = |revision| catalog.save_watch_later("42".into(), true, revision);
    assert!(add(revision + 1).unwrap_err().contains("变更"));
    let _lock = catalog.watch_later_write.lock().unwrap();
    assert!(add(revision).unwrap_err().contains("正在保存"));
}

#[test]
fn history_search_uses_heartbeat_and_counts_raw_rows_before_projection() {
    let (catalog, listener) = setup();
    let server = thread::spawn(move || {
        let mut rows = vec![json!({"history":{"business":"article"}}); 16];
        rows.extend([
            json!({"kid":9007199254740993_u64,"progress":17,"view_at":1700000000,"duration":34,"title":"<em class='keyword'>投稿</em>",
                "history":{"business":"archive","cid":42,"bvid":"BV1Kb411W75N"}}),
            json!({"kid":9007199254740993_u64,"progress":-1,"title":"剧集",
                "history":{"business":"pgc","epid":99,"cid":43,"bvid":"BV1Kb411W75N"}}),
            json!({"title":"未开播","live_status":0,"history":{"business":"live","oid":88}}),
            json!({"title":"直播","live_status":1,"history":{"business":"live","oid":89}}),
        ]);
        let reply = json!({"code":0,"data":{"list":rows}});
        serve_for(&listener, "sample-b", &reply.to_string(), || {}).0
    });
    let page = query(
        &catalog,
        json!({"action":"searchHistory","keyword":"  C++ & 视频 ","page":2}),
    )
    .unwrap();
    let path = server.join().unwrap();
    assert!(
        path.contains("/history/search?pn=2&keyword=C%2B%2B+%26+%E8%A7%86%E9%A2%91&business=all")
    );
    assert_eq!(page["hasMore"], true);
    let items = page["items"].as_array().unwrap();
    assert_eq!(items.len(), 3);
    assert_eq!(items[0]["key"], "archive:9007199254740993");
    assert_eq!(items[0]["removable"], true);
    assert_eq!(items[0]["video"]["title"], "投稿");
    assert_eq!(items[0]["cid"], "42");
    assert_eq!(items[0]["positionMs"], 17000);
    assert_eq!(items[0]["viewAt"], 1700000000);
    assert_eq!(items[0]["video"]["duration"], 34);
    assert!(items[1]["viewAt"].is_null());
    assert_eq!(items[1]["key"], "pgc:9007199254740993");
    assert_eq!(items[1]["address"], "ep99");
    assert_eq!(items[1]["completed"], true);
    assert_eq!(items[1]["positionMs"], 0);
    assert_eq!(items[2]["address"], "live89");
    assert_eq!(items[2]["removable"], false);
}

#[test]
fn history_deletes_exact_business_keys_and_binds_clear_to_the_fallback_role() {
    let (catalog, listener) = setup();
    let profile = catalog.profile.clone().unwrap();
    let owner = profile.history_account().unwrap().0;
    let server = thread::spawn(move || {
        let (path, form) = serve_for(&listener, "sample-b", r#"{"code":0}"#, || {});
        assert!(path.starts_with("POST /x/v2/history/delete "));
        assert_eq!(
            form,
            "jsonp=jsonp&csrf=sample-b&kid=archive_9007199254740993%2Cpgc_9007199254740993"
        );
        let (path, form) = serve(&listener, "{}", || {});
        assert!(path.starts_with("POST /x/v2/history/clear "));
        assert_eq!(form, "jsonp=jsonp&csrf=sample-a");
    });
    let change = |owner, change| {
        query(
            &catalog,
            json!({"action":"manageHistory","owner":owner,"change":change}),
        )
    };
    let remove = |keys| change(owner, json!({"kind":"remove","keys":keys}));
    for keys in [
        json!([]),
        json!(["archive:av12"]),
        json!(["live:1,archive_2"]),
        json!(["pgc:2", "pgc:2"]),
    ] {
        assert!(remove(keys).is_err());
    }
    assert!(serde_json::from_value::<HistoryChange>(json!({"kind":"clear","keys":[]})).is_err());
    assert_eq!(
        remove(json!(["archive:9007199254740993", "pgc:9007199254740993"])).unwrap()["state"],
        "saved"
    );
    profile
        .command(Command::Assign {
            role: Role::Heartbeat,
            uid: None,
            revision: 1,
        })
        .unwrap();
    assert!(
        change(owner, json!({"kind":"clear"}))
            .unwrap_err()
            .contains("已变更")
    );
    assert!(catalog.history("0", "0", Some(owner)).is_err());
    let fallback = profile.history_account().unwrap().0;
    assert_eq!(
        change(fallback, json!({"kind":"clear"})).unwrap()["state"],
        "unknown"
    );
    server.join().unwrap();
}

#[test]
fn paused_history_blocks_progress_and_an_uncertain_resume_requires_fresh_status() {
    let (catalog, listener) = setup();
    let owner = catalog
        .profile
        .as_ref()
        .unwrap()
        .history_account()
        .unwrap()
        .0;
    let server = thread::spawn(move || {
        let serve = |body| serve_for(&listener, "sample-b", body, || {});
        let status = "GET /x/v2/history/shadow?jsonp=jsonp ";
        assert!(serve(r#"{"code":0,"data":true}"#).0.starts_with(status));
        let (path, form) = serve("{}");
        assert!(path.starts_with("POST /x/v2/history/shadow/set "));
        assert_eq!(form, "jsonp=jsonp&csrf=sample-b&switch=false");
        assert!(serve(r#"{"code":0,"data":false}"#).0.starts_with(status));
        assert!(
            serve(r#"{"code":0}"#)
                .0
                .starts_with("POST /x/click-interface/web/heartbeat ")
        );
        assert!(serve(r#"{"code":0}"#).1.ends_with("switch=true"));
    });
    let report = || {
        catalog
            .report("BV1Kb411W75N", "77", 42, owner.0, None)
            .unwrap()
    };
    let set = |paused: bool| {
        query(
            &catalog,
            json!({"action":"manageHistory","owner":owner,"change":{"kind":"pause","paused":paused}}),
        )
    };
    report();
    report();
    assert_eq!(set(false).unwrap()["state"], "unknown");
    report();
    assert_eq!(set(true).unwrap()["state"], "saved");
    report();
    server.join().unwrap();
}

#[test]
fn history_rejects_late_results_and_falls_back_to_main_only_for_a_new_request() {
    let (catalog, listener) = setup();
    let profile = catalog.profile.clone().unwrap();
    let server = thread::spawn(move || {
        serve_for(
            &listener,
            "sample-b",
            r#"{"code":0,"data":{"list":[]}}"#,
            || {
                profile
                    .command(Command::Assign {
                        role: Role::Heartbeat,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            },
        );
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"history":{"business":"article","oid":9007199254740993},"view_at":11}]}}"#,
            || {},
        );
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"history":{"oid":4},"view_at":10}],"cursor":{"max":0,"view_at":0}}}"#,
            || {},
        );
        serve(&listener, r#"{"code":0,"data":{"list":null}}"#, || {});
    });
    assert!(
        catalog
            .search_history("视频", 1, None)
            .unwrap_err()
            .contains("已变更")
    );
    let next = catalog.history("0", "0", None).unwrap();
    assert_eq!(
        next,
        json!({"items":[],"cursor":{"max":"9007199254740993","viewed":"11"}})
    );
    assert!(catalog.history("9007199254740993", "11", None).unwrap()["cursor"].is_null());
    assert_eq!(
        catalog.search_history("视频", 1, None).unwrap(),
        json!({"items":[],"hasMore":false})
    );
    server.join().unwrap();
}

#[test]
fn folder_edits_keep_the_latest_cover_and_check_the_original_before_delete() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let server = thread::spawn(move || {
        let info = |title, attr, cover| {
            let data = json!({"code":0,"data":{"mid":10001,"id":9007199254740993_u64,
                "attr":attr,"title":title,"intro":"a & b","media_count":4,"cover":cover}});
            let path = serve(&listener, &data.to_string(), || {}).0;
            assert!(path.starts_with("GET /x/v3/fav/folder/info?media_id=9007199254740993 "));
        };
        info("Music", 3, "old");
        info("Music", 3, "https://i0.hdslb.com/a.jpg");
        let (path, form) = serve(
            &listener,
            r#"{"code":0,"data":{"id":9007199254740993,"title":"Live","attr":2}}"#,
            || {},
        );
        assert!(path.starts_with("POST /x/v3/fav/folder/edit "));
        assert_eq!(
            form,
            "title=Live&intro=a+%26+b&privacy=0&csrf=sample-a&media_id=9007199254740993&cover=https%3A%2F%2Fi0.hdslb.com%2Fa.jpg"
        );
        info("Live", 2, "");
        info("Live", 2, "");
        let (path, form) = serve(&listener, "{}", || {});
        assert!(path.starts_with("POST /x/v3/fav/folder/del "));
        assert_eq!(
            form,
            "media_ids=9007199254740993&platform=web&csrf=sample-a"
        );
    });
    let original = query(
        &catalog,
        json!({"action":"folderInfo","id":"9007199254740993","roleRevision":revision}),
    )
    .unwrap();
    assert_eq!(original["public"], false);
    assert!(original.get("cover").is_none());
    let change = |change| {
        query(
            &catalog,
            json!({"action":"manageFolder","roleRevision":revision,"change":change}),
        )
    };
    let draft = json!({"title":" Live ","intro":"a & b","public":true});
    assert_eq!(
        change(json!({"kind":"edit","original":original,"draft":draft})).unwrap()["state"],
        "saved"
    );
    assert!(
        change(json!({"kind":"delete","original":original}))
            .unwrap_err()
            .contains("已变更")
    );
    let mut updated = original;
    updated["title"] = json!("Live");
    updated["public"] = json!(true);
    assert_eq!(
        change(json!({"kind":"delete","original":updated})).unwrap()["state"],
        "unknown"
    );
    server.join().unwrap();
}

#[test]
fn folder_creation_shares_membership_lock_and_requires_a_matching_receipt() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let create = |revision, title| {
        query(
            &catalog,
            json!({"action":"manageFolder","roleRevision":revision,
        "change":{"kind":"create","draft":{"title":title,"intro":"","public":false}}}),
        )
    };
    assert!(create(revision + 1, "stale").is_err());
    assert!(create(revision, " ").is_err());
    let original = json!({"id":"44","title":"Default","intro":"","count":3,"public":true,"defaultFolder":true});
    assert!(
        query(
            &catalog,
            json!({"action":"manageFolder","roleRevision":revision,
        "change":{"kind":"delete","original":original}})
        )
        .unwrap_err()
        .contains("默认")
    );
    let lock = catalog.favorite_write.lock().unwrap();
    assert!(create(revision, "music").unwrap_err().contains("正在保存"));
    drop(lock);
    let server = thread::spawn(move || {
        for attr in [2, 3] {
            let body = json!({"code":0,"data":{"id":44,"title":"music","attr":attr}});
            let (path, form) = serve(&listener, &body.to_string(), || {});
            assert!(path.starts_with("POST /x/v3/fav/folder/add "));
            assert_eq!(form, "title=music&intro=&privacy=1&csrf=sample-a&cover=");
        }
    });
    assert_eq!(create(revision, "music").unwrap()["state"], "unknown");
    assert_eq!(create(revision, "music").unwrap()["state"], "saved");
    server.join().unwrap();
}

#[test]
fn filtering_only_applies_to_the_selected_subscription_and_preserves_remote_pages() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let profile = catalog.profile.as_ref().unwrap();
    let status = profile.command(Command::Status).unwrap();
    profile
        .command(Command::SetPreferences {
            revision: status["revision"].as_u64().unwrap() as u32,
            preferences: Box::new(crate::profile::Preferences {
                hide_invalid_subscription_videos: Some(true),
                ..Default::default()
            }),
        })
        .unwrap();
    let hide = json!({"action":"hideSubscriptionMedia","kind":"folder","id":"7","aids":["5"],"roleRevision":revision});
    assert_eq!(query(&catalog, hide.clone()).unwrap(), 1);
    assert_eq!(query(&catalog, hide).unwrap(), 0);
    let server = thread::spawn(move || {
        let raw = json!({"code":0,"data":{"info":{"id":7,"media_count":21},"medias":[
            {"id":5,"type":2,"title":"video","bvid":"BV1Kb411W75N"}
        ],"has_more":true}});
        for _ in 0..3 {
            serve(&listener, &raw.to_string(), || {});
        }
    });
    let folder = |collected| {
        catalog
            .folder("7", 1, "", "mtime", Some(revision), collected)
            .unwrap()
    };
    let filtered = folder(true);
    assert_eq!(filtered["items"], json!([]));
    assert_eq!(filtered["hasMore"], true);
    assert_eq!(folder(false)["items"][0]["title"], "video");
    assert_eq!(
        catalog.subscription_season("7", 1, revision).unwrap()["items"][0]["title"],
        "video"
    );
    server.join().unwrap();
}

#[test]
fn cleanup_inspects_unfiltered_rows_and_only_treats_explicit_not_found_as_unavailable() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    let server = thread::spawn(move || {
        let raw = json!({"code":0,"data":{"info":{"id":7,"media_count":4},"medias":[
            {"id":5,"attr":1},{"id":6,"type":2,"attr":9},{"id":7},{"id":8,"type":12}
        ],"has_more":false}});
        serve(&listener, &raw.to_string(), || {});
        serve(&listener, &raw.to_string(), || {});
        for body in [
            r#"{"code":-404}"#,
            r#"{"code":-403}"#,
            r#"{"code":0,"data":{"aid":8}}"#,
            r#"{"code":0,"data":{"aid":7}}"#,
        ] {
            let path = serve(&listener, body, || {}).0;
            assert!(path.starts_with("GET /x/web-interface/wbi/view?aid=7&"));
        }
    });
    let contents = |kind| {
        query(&catalog, json!({"action":"subscriptionContents","kind":kind,"id":"7","page":1,"roleRevision":revision})).unwrap()
    };
    let page = contents("folder");
    assert_eq!(page["total"], 4);
    assert_eq!(
        page["items"],
        json!([{"id":"5","valid":false},{"id":"6","valid":false},{"id":"7","valid":null},{"id":"8","valid":true}])
    );
    assert_eq!(contents("season")["items"][0]["valid"], Value::Null);
    let check = |revision| {
        query(
            &catalog,
            json!({"action":"subscriptionAvailability","aid":"7","roleRevision":revision}),
        )
    };
    assert!(check(revision + 1).is_err());
    assert_eq!(check(revision).unwrap(), false);
    assert!(check(revision).is_err());
    assert!(check(revision).is_err());
    assert_eq!(check(revision).unwrap(), true);
    server.join().unwrap();
}

#[test]
fn space_favorites_page_public_folders_and_subscriptions_without_an_account() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = Catalog {
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    assert!(query(&catalog, json!({"action":"folderDirectory","page":1})).is_err());
    assert!(
        query(
            &catalog,
            json!({"action":"folderDirectory","mid":"0","page":1})
        )
        .is_err()
    );
    let server = thread::spawn(move || {
        let get = |data| {
            serve_for(
                &listener,
                "",
                &json!({"code":0,"data":data}).to_string(),
                || {},
            )
            .0
        };
        let folders = get(json!({"count":21,"list":[
            {"id":"77","attr":0,"title":"旅途","media_count":3}
        ]}));
        let collected = get(json!({"count":1,"list":[
            {"id":77,"type":21,"title":"山川","view_count":42,"upper":{"mid":"81","name":"旅人"}}
        ]}));
        let videos = get(json!({"info":{"id":"77"},"has_more":true,"medias":[
            {"type":2,"id":9007199254740993_u64,"bvid":"BV1Kb411W75N","title":"首集"},
            {"type":12,"id":8,"bvid":"BV1Kb411W75A","title":"非视频"}
        ]}));
        let season = get(json!({"info":{"id":"77","media_count":1},"medias":[
            {"id":11,"bvid":"BV1Kb411W75A","title":"尾集"}
        ]}));
        get(json!({"info":{"id":"78"},"medias":[]}));
        (folders, collected, videos, season)
    });
    let directory = |collected| {
        query(&catalog, json!({
        "action":"folderDirectory","mid":"42","collected":collected,"page":1,"roleRevision":null
    })).unwrap()
    };
    let folders = directory(false);
    assert_eq!(folders["items"][0]["public"], true);
    assert_eq!(folders["items"][0]["id"], "77");
    assert_eq!(folders["total"], 21);
    assert_eq!(folders["hasMore"], true);
    let collected = directory(true);
    assert_eq!(collected["items"][0]["authorId"], "81");
    assert_eq!(collected["items"][0]["views"], 42);
    assert_eq!(collected["items"][0]["kind"], "season");
    let videos = query(
        &catalog,
        json!({"action":"creatorFolderVideos","kind":"folder","id":"77",
        "page":2,"keyword":" A+B ","order":"view","roleRevision":null}),
    )
    .unwrap();
    assert_eq!(videos["items"].as_array().unwrap().len(), 1);
    assert_eq!(videos["items"][0]["aid"], "9007199254740993");
    assert_eq!(videos["hasMore"], true);
    let season = || {
        query(
            &catalog,
            json!({"action":"creatorFolderVideos","kind":"season","id":"77","page":1}),
        )
    };
    assert_eq!(season().unwrap()["items"][0]["aid"], "11");
    assert!(season().unwrap_err().contains("不匹配"));
    let (folders, collected, videos, season) = server.join().unwrap();
    assert!(folders.starts_with("GET /x/v3/fav/folder/created/list?pn=1&ps=20&up_mid=42 "));
    assert!(collected.contains("/folder/collected/list?pn=1&ps=20&up_mid=42&platform=web"));
    assert!(videos.contains("/resource/list?media_id=77&pn=2&ps=20&keyword=A%2BB&order=view"));
    assert!(season.contains("/space/fav/season/list?season_id=77&pn=1&ps=20"));
}

#[test]
fn space_favorites_reject_a_queued_guest_read_and_a_late_account_response() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let request = |revision| {
        query(
            &catalog,
            json!({
                "action":"folderDirectory","mid":"42","page":1,"roleRevision":revision
            }),
        )
    };
    assert!(request(None).unwrap_err().contains("主账号"));
    assert!(request(Some(revision + 1)).unwrap_err().contains("主账号"));
    let profile = catalog.profile.clone().unwrap();
    let server = thread::spawn(move || {
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"title":"旧账号","id":1,"attr":1}]}}"#,
            || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            },
        )
        .0
    });
    assert!(request(Some(revision)).unwrap_err().contains("账号用途"));
    assert!(server.join().unwrap().contains("up_mid=42"));
}

#[test]
fn subscription_state_checks_the_requested_folder_and_the_season_specific_flag() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let read = |target| {
        query(
            &catalog,
            json!({"action":"subscriptionState","target":target,"roleRevision":revision}),
        )
    };
    let folder = || read(json!({"kind":"folder","id":"77"}));
    let season = || read(json!({"kind":"season","aid":"9007199254740993","bvid":"BV1Kb411W75N"}));
    assert!(read(json!({"kind":"folder","id":"0"})).is_err());
    assert!(read(json!({"kind":"season","aid":"77","bvid":"bad"})).is_err());
    let lock = catalog.favorite_write.lock().unwrap();
    assert!(folder().unwrap_err().contains("正在保存"));
    drop(lock);
    let server = thread::spawn(move || {
        let get = |data| serve(&listener, &json!({"code":0,"data":data}).to_string(), || {}).0;
        let folder = get(json!({"id":"77","fav_state":0}));
        get(json!({"id":77,"fav_state":1}));
        get(json!({"id":78,"fav_state":1}));
        get(json!({"id":77}));
        let season = get(json!({"favorite":false,"season_fav":true}));
        get(json!({"favorite":true}));
        (folder, season)
    });
    assert_eq!(folder().unwrap(), false);
    assert_eq!(folder().unwrap(), true);
    assert!(folder().unwrap_err().contains("不匹配"));
    assert!(folder().unwrap_err().contains("不完整"));
    assert_eq!(season().unwrap(), true);
    assert!(season().unwrap_err().contains("不完整"));
    let (folder, season) = server.join().unwrap();
    assert!(folder.starts_with("GET /x/v3/fav/folder/info?media_id=77 "));
    assert!(season.starts_with(
        "GET /x/web-interface/archive/relation?aid=9007199254740993&bvid=BV1Kb411W75N "
    ));
}

#[test]
fn subscribe_uses_the_correct_form_and_rejects_late_receipts() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let subscribe = |kind, revision| {
        query(
            &catalog,
            json!({
                "action":"subscribe","kind":kind,"id":"9007199254740993","roleRevision":revision
            }),
        )
    };
    assert!(subscribe("season", revision + 1).is_err());
    let profile = catalog.profile.clone().unwrap();
    let server = thread::spawn(move || {
        let (path, form) = serve(&listener, r#"{"code":0}"#, || {});
        assert!(path.starts_with("POST /x/v3/fav/folder/fav "));
        assert_eq!(form, "media_id=9007199254740993&csrf=sample-a");
        let (path, form) = serve(&listener, "{}", || {});
        assert!(path.starts_with("POST /x/v3/fav/season/fav "));
        assert_eq!(
            form,
            "platform=web&season_id=9007199254740993&csrf=sample-a"
        );
        serve(&listener, r#"{"code":0}"#, || {
            profile
                .command(Command::Assign {
                    role: Role::Main,
                    uid: None,
                    revision: 1,
                })
                .unwrap();
        });
    });
    assert_eq!(subscribe("folder", revision).unwrap()["state"], "saved");
    assert_eq!(subscribe("season", revision).unwrap()["state"], "unknown");
    assert!(
        subscribe("season", revision)
            .unwrap_err()
            .contains("账号用途")
    );
    server.join().unwrap();
}

#[test]
fn unsubscribe_binds_kind_and_revision_and_reports_uncertain_receipts() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let cancel = |kind, id, revision| {
        query(
            &catalog,
            json!({"action":"unsubscribe","kind":kind,"id":id,"roleRevision":revision}),
        )
    };
    assert!(cancel("folder", "0", revision).is_err());
    assert!(cancel("season", "77", revision + 1).is_err());
    let lock = catalog.favorite_write.lock().unwrap();
    assert!(
        cancel("folder", "77", revision)
            .unwrap_err()
            .contains("正在保存")
    );
    drop(lock);
    let server = thread::spawn(move || {
        let (path, form) = serve(&listener, r#"{"code":0}"#, || {});
        assert!(path.starts_with("POST /x/v3/fav/folder/unfav "));
        assert_eq!(form, "media_id=77&csrf=sample-a");
        let (path, form) = serve(&listener, "{}", || {});
        assert!(path.starts_with("POST /x/v3/fav/season/unfav "));
        assert_eq!(form, "platform=web&season_id=77&csrf=sample-a");
        serve(&listener, r#"{"code":-400,"message":"订阅不存在"}"#, || {});
    });
    assert_eq!(cancel("folder", "77", revision).unwrap()["state"], "saved");
    assert_eq!(
        cancel("season", "77", revision).unwrap()["state"],
        "unknown"
    );
    let rejected = cancel("season", "77", revision).unwrap_err();
    assert!(rejected.contains("-400"));
    assert!(!rejected.contains("订阅不存在"));
    server.join().unwrap();
}

#[test]
fn subscriptions_keep_media_kind_and_page_season_videos_without_type() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let server = thread::spawn(move || {
        let directory = json!({"code":0,"data":{"has_more":true,"list":[
            {"id":77,"type":11,"title":"folder","state":1},
            {"id":77,"type":21,"title":"season","upper":{"name":"artist","mid":9007199254740993_u64}}
        ]}});
        let first = serve(&listener, &directory.to_string(), || {}).0;
        let season = json!({"code":0,"data":{"info":{"id":77,"media_count":41,"title":"new",
            "cover":"https://example.org/x.jpg","cnt_info":{"play":12000},
            "upper":{"mid":9007199254740993_u64,"name":"artist"}},"medias":[
            {"bvid":"BV1Kb411W75N","title":"song","duration":80,"pubtime":1700000000,
             "cnt_info":{"play":123,"danmaku":0}}
        ]}});
        serve(&listener, &season.to_string(), || {});
        let second = serve(&listener, &season.to_string(), || {}).0;
        (first, second)
    });
    let directory = query(
        &catalog,
        json!({"action":"folderDirectory","collected":true,"page":1,"roleRevision":revision}),
    )
    .unwrap();
    let initial = catalog.subscription_season("77", 1, revision).unwrap();
    let videos = query(
        &catalog,
        json!({"action":"subscriptionSeason","id":"77","page":2,"roleRevision":revision}),
    )
    .unwrap();
    let (first, second) = server.join().unwrap();
    assert!(first.contains("/folder/collected/list?pn=1&ps=20&up_mid="));
    assert!(first.contains("&platform=web"));
    assert!(second.contains("/space/fav/season/list?season_id=77&pn=2&ps=20"));
    assert_eq!(directory["items"][0]["invalid"], true);
    assert_eq!(directory["items"][0]["kind"], "folder");
    assert_eq!(directory["items"][1]["kind"], "season");
    assert_eq!(directory["items"][1]["author"], "artist");
    assert_eq!(directory["items"][1]["authorId"], "9007199254740993");
    assert_eq!(
        initial["metadata"],
        json!({"title":"new","count":41,"authorId":"9007199254740993","author":"artist","views":12000})
    );
    assert!(videos.get("metadata").is_none());
    assert_eq!(videos["items"][0]["published"], 1700000000);
    assert_eq!(videos["items"][0]["views"], 123);
    assert_eq!(videos["items"][0]["danmaku"], 0);
    assert_eq!(videos["items"][0]["duration"], 80);
    assert_eq!(videos["hasMore"], true);
}

#[test]
fn folder_directory_pages_with_main_and_only_projects_trusted_covers() {
    let (catalog, listener) = setup();
    let revision = catalog.main_account().unwrap().0;
    let server = thread::spawn(move || {
        let reply = json!({"code":0,"data":{"count":41,"list":[
            {"id":1,"title":"one","cover":"https://i0.hdslb.com/a.jpg","media_count":7},
            {"id":2,"title":"two","cover":"https://example.org/x.jpg"}
        ]}});
        serve(&listener, &reply.to_string(), || {}).0
    });
    let page = query(
        &catalog,
        json!({"action":"folderDirectory","page":2,"roleRevision":revision}),
    )
    .unwrap();
    assert!(
        server
            .join()
            .unwrap()
            .contains("/folder/created/list?pn=2&ps=20&up_mid=")
    );
    assert_eq!(page["hasMore"], true);
    assert_eq!(page["items"][0]["count"], 7);
    assert_eq!(
        page["items"][0]["cover"],
        "https://i0.hdslb.com/a.jpg@480w_270h_1c.webp"
    );
    assert!(page["items"][1]["cover"].is_null());
}

#[test]
fn folder_search_is_scoped_to_main_and_checks_metadata_before_showing_empty_results() {
    let (catalog, listener) = setup();
    let server = thread::spawn(move || {
        let (path, _) = serve(
            &listener,
            r#"{"code":0,"data":{"info":{"id":81},"medias":[{"type":12}],"has_more":true}}"#,
            || {},
        );
        serve(
            &listener,
            r#"{"code":0,"data":{"info":{"id":82},"medias":[]}}"#,
            || {},
        );
        serve(&listener, r#"{"code":0,"data":{"info":{"id":81}}}"#, || {});
        serve(
            &listener,
            r#"{"code":0,"data":{"info":{"id":81},"medias":null}}"#,
            || {},
        );
        path
    });
    let result = query(
        &catalog,
        json!({"action":"folder","id":"81","page":2,"order":"pubtime","keyword":"  C++ "}),
    )
    .unwrap();
    assert_eq!(result, json!({"items":[],"hasMore":true}));
    assert!(
        catalog
            .folder("81", 1, "", "mtime", None, false)
            .unwrap_err()
            .contains("不匹配")
    );
    assert!(
        catalog
            .folder("81", 1, "", "view", None, false)
            .unwrap_err()
            .contains("缺少条目")
    );
    let empty = query(&catalog, json!({"action":"folder","id":"81","page":1})).unwrap();
    assert_eq!(empty, json!({"items":[],"hasMore":false}));
    let path = server.join().unwrap();
    assert!(path.contains("/fav/resource/list?media_id=81&pn=2&ps=20&keyword=C%2B%2B&order=pubtime&type=0&tid=0&platform=web"));
}

#[test]
fn invalid_library_inputs_fail_before_io() {
    let catalog = Catalog::default();
    let report = json!({"action":"report","bvid":"BV1Kb411W75N","cid":"77","seconds":12,
        "roleRevision":1,"season":{"id":"1","episode":"0","kind":1}});
    assert_eq!(query(&catalog, report).unwrap_err(), "剧集观看进度无效");
    assert!(
        catalog
            .search_history(" ", 1, None)
            .unwrap_err()
            .contains("搜索词")
    );
    assert!(
        catalog
            .search_history("测试", 0, None)
            .unwrap_err()
            .contains("页码")
    );
    assert!(
        catalog
            .folder("1", 1, &"字".repeat(121), "view", None, false)
            .unwrap_err()
            .contains("120")
    );
    assert!(
        catalog
            .folder("1", 1, "", "bad", None, false)
            .unwrap_err()
            .contains("排序")
    );
}
