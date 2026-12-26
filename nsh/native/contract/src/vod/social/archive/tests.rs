use super::*;
use crate::profile::tests::sample_profile;
use crate::vod::test_http::serve_for;
use std::{net::TcpListener, thread};

fn archive(listener: &TcpListener) -> Catalog {
    let origin = format!("http://{}", listener.local_addr().unwrap());
    Catalog {
        profile: Some(sample_profile()),
        origin: origin.clone(),
        app_origin: origin,
        ..Catalog::default()
    }
}

fn read(catalog: &Catalog, page: u32, cursor: &str, order: &str, keyword: &str) -> Result<Value> {
    let request = json!({
        "action":"creatorVideos", "mid":"42", "page":page, "cursor":cursor,
        "order":order, "keyword":keyword, "roleRevision":catalog.main_account().unwrap().0
    });
    catalog.query(serde_json::from_value(request).unwrap())
}

fn reply(listener: &TcpListener, data: Value) -> String {
    let response = json!({"code":0,"data":data}).to_string();
    serve_for(listener, "", &response, || {}).0
}

#[test]
fn archive_continues_from_the_last_raw_row_without_rounding_either_id() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = archive(&listener);
    let server = thread::spawn(move || {
        let data = json!({
            "count":32, "has_next":true, "next":9007199254740995_u64,
            "episodic_button":{"text":"播放全部","uri":"bilibili://playlist/42"},
            "item":[{"param":7,"title":"夜航","cover":"//i0.hdslb.com/a.jpg"},
                    {"param":9007199254740993_u64}]
        });
        [reply(&listener, data.clone()), reply(&listener, data)]
    });
    let first = read(&catalog, 1, "", "click", "").unwrap();
    assert_eq!(first["count"], 32);
    assert_eq!(first["playAll"], true);
    assert_eq!(first["items"].as_array().unwrap().len(), 1);
    let card = &first["items"][0];
    assert_eq!(card["address"], "av7");
    assert_eq!(card["title"], "夜航");
    assert_eq!(
        card["cover"],
        "https://i0.hdslb.com/a.jpg@480w_270h_1c.webp"
    );
    assert_eq!(first["hasMore"], true);
    let cursor = first["cursor"].as_str().unwrap();
    assert_eq!(cursor, "9007199254740993:9007199254740995");
    let repeated = read(&catalog, 2, cursor, "click", "").unwrap();
    assert_eq!(repeated["hasMore"], false);
    assert_eq!(repeated.get("cursor"), Some(&Value::Null));

    let [first, second] = server.join().unwrap();
    for path in [&first, &second] {
        assert!(path.starts_with("GET /x/v2/space/archive/cursor?"));
        for field in [
            "vmid=42&",
            "ps=20&",
            "qn=80&",
            "order=click&",
            "include_cursor=false&",
            "access_key=sample-app&",
        ] {
            assert!(path.contains(field), "{field}");
        }
        assert!(!path.contains("pn="));
    }
    assert!(!first.contains("aid=") && !first.contains("next="));
    assert!(second.contains("aid=9007199254740993&"));
    assert!(second.contains("next=9007199254740995&"));
}

#[test]
fn archive_accepts_aid_alone_and_stops_at_an_explicit_end() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = archive(&listener);
    let server = thread::spawn(move || {
        reply(
            &listener,
            json!({"has_next":true,"item":[{"param":"9","title":"春"}]}),
        );
        reply(
            &listener,
            json!({"has_next":false,"next":22,"item":[{"param":"8","title":"冬"}]}),
        )
    });
    let first = read(&catalog, 1, "", "pubdate", "").unwrap();
    assert_eq!(first["cursor"], "9");
    let last = read(&catalog, 2, "9", "pubdate", "").unwrap();
    assert_eq!(last["hasMore"], false);
    assert_eq!(last.get("cursor"), Some(&Value::Null));
    let path = server.join().unwrap();
    assert!(path.contains("order=pubdate&") && path.contains("aid=9&"));
    assert!(!path.contains("next="));
}

#[test]
fn archive_rejects_malformed_or_misplaced_cursors_and_web_only_filters() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = archive(&listener);
    drop(listener);
    for (page, cursor) in [
        (1, "3:4"),
        (2, ""),
        (2, "0"),
        (2, "4:"),
        (2, "4:-1"),
        (2, "4:5:6"),
        (2, "18446744073709551616"),
    ] {
        assert!(
            read(&catalog, page, cursor, "pubdate", "")
                .unwrap_err()
                .contains("分页"),
            "{cursor:?}"
        );
    }
    for (order, keyword) in [("stow", ""), ("pubdate", "旅行")] {
        assert!(
            read(&catalog, 1, "", order, keyword)
                .unwrap_err()
                .contains("游标")
        );
    }
}

#[test]
fn seeking_includes_the_target_and_pages_back_from_the_first_unfiltered_row() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = archive(&listener);
    let server = thread::spawn(move || {
        let anchored = reply(
            &listener,
            json!({
                "has_next":true, "has_prev":true, "next":101,
                "item":[{"param":"9007199254740993"},
                        {"param":"20", "bvid":"BV1Kb411W75N", "title":"夜航", "history":{"progress":15,"duration":60}}],
                "episodic_button":{"text":"继续播放","uri":"bilibili://video?oid=20&sort_field=2"}
            }),
        );
        let previous = reply(
            &listener,
            json!({
                "has_prev":true, "has_next":true, "next":999,
                "item":[{"param":30,"title":"清晨"}, {"param":"20","title":"夜航"}]
            }),
        );
        let end = reply(
            &listener,
            json!({"has_prev":false,"has_next":true,"item":null}),
        );
        [anchored, previous, end]
    });
    let request = |page: u32, cursor: Value| {
        catalog
            .query(
                serde_json::from_value(json!({
                    "action":"creatorVideos", "mid":"42", "page":page, "cursor":cursor,
                    "order":"click", "roleRevision":catalog.main_account().unwrap().0
                }))
                .unwrap(),
            )
            .unwrap()
    };
    let start = request(1, json!({"anchor":"20"}));
    assert_eq!(start["previous"], "9007199254740993");
    assert_eq!(start["cursor"], "20:101");
    assert_eq!(start["items"][0]["aid"], "20");
    assert_eq!(
        start["items"][0]["history"],
        json!({"progress":15,"duration":60})
    );
    assert_eq!(start["playAll"], false);
    assert_eq!(start["resume"], json!({"aid":"20", "order":"click"}));
    let earlier = request(2, json!({"before":start["previous"]}));
    assert_eq!(earlier["previous"], "30");
    assert_eq!(earlier["cursor"], Value::Null);
    assert_eq!(earlier["hasMore"], false);
    let end = request(3, json!({"before":"30"}));
    assert_eq!(end["previous"], Value::Null);
    assert_eq!(end["items"], json!([]));
    let [anchor, before, end] = server.join().unwrap();
    assert!(anchor.contains("aid=20&") && anchor.contains("include_cursor=true&"));
    assert!(!anchor.contains("sort="));
    assert!(before.contains("aid=9007199254740993&"));
    assert!(end.contains("aid=30&"));
    for path in [before, end] {
        assert!(path.contains("include_cursor=false&") && path.contains("sort=asc&"));
        assert!(path.contains("order=click&") && !path.contains("next="));
    }
}

#[test]
fn seek_positions_are_exclusive_and_must_belong_to_the_right_page() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = archive(&listener);
    drop(listener);
    for (page, cursor) in [
        (1, json!({"anchor":"0"})),
        (2, json!({"anchor":"12"})),
        (1, json!({"before":"12"})),
        (2, json!({"before":"12:999"})),
    ] {
        let query = serde_json::from_value(json!({
            "action":"creatorVideos","mid":"42","page":page,"cursor":cursor
        }))
        .unwrap();
        assert!(catalog.query(query).unwrap_err().contains("分页"));
    }
    assert!(serde_json::from_value::<ArchiveCursor>(json!({"anchor":"1","before":"2"})).is_err());
    let data = json!({"has_prev":true,"item":[{"param":42,"title":"夜航"}]});
    let page = archive_page(
        &data,
        2,
        &ArchiveCursor::Previous {
            before: "42".into(),
        },
    )
    .unwrap();
    assert_eq!(page["previous"], Value::Null);
}

#[test]
fn resume_links_and_history_never_substitute_an_invalid_upload() {
    let target = |uri: &str| resume_target(&json!({"text":"继续播放","uri":uri}));
    for uri in [
        "https://example.com/?oid=42",
        "bilibili://video?oid=0",
        "bilibili://video?oid=12&oid=34",
        "bilibili://video?oid=2251799813685248",
        "bilibili://video?oid=-1",
        "bilibili://video?oid=1.5",
        "bilibili://video",
    ] {
        assert!(target(uri).is_none(), "{uri}");
    }
    assert_eq!(
        target("bilibili://video?oid=1"),
        Some(json!({"aid":"1","order":null}))
    );
    let mut row = json!({"param":"42","title":"夜航","history":{"progress":-1,"duration":60}});
    let card = archive_card(&row).unwrap();
    assert_eq!(card["aid"], "42");
    assert_eq!(card["history"]["progress"], 60);
    row["history"]["progress"] = json!(61);
    assert!(archive_card(&row).unwrap().get("history").is_none());
    row["goto"] = json!("bangumi");
    assert!(archive_card(&row).unwrap().get("aid").is_none());
}
