use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::serve_from;
use std::{net::TcpListener, thread};

#[test]
fn web_pages_keep_raw_counts_categories_and_routable_cards() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = Catalog {
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    let server = thread::spawn(move || {
        let read = |data| {
            serve_from(
                &listener,
                "",
                Some("https://space.bilibili.com/42"),
                &json!({"code":0, "data":data}).to_string(),
                || {},
            )
            .0
        };
        let archive = read(json!({"page":{"count":3031},"list":{
            "slist":[{"name":" 充电 ","special_type":"charging","count":3},
                     {"name":"重复","special_type":"charging"},{"special_type":"bad&tid=1"},{}],
            "tlist":{"1":{"tid":1,"name":"其他"},"196":{"tid":196,"name":"课堂","count":1}},
            "vlist":[{"bvid":"BV1Kb411W75N","title":"第一集","length":"1:20","play":"42",
                      "video_review":10,"created":1700000000,"playback_position":25,"is_charging_arc":true},
                     {"title":"无效","bvid":"invalid"},
                     {"aid":9007199254740993_u64,"title":"第二集","is_union_video":1},
                     {"aid":31,"title":"番剧","jump_url":"https://www.bilibili.com/bangumi/play/ep81"}]
        }}));
        let special = read(json!({"page":{"count":0},"list":{"vlist":null}}));
        let course = read(json!({"list":{"vlist":[
            {"is_lesson_video":1,"season_id":91,"title":"一堂课","jump_url":"https://example.com/"},
            {"is_lesson_video":1,"title":"无效课堂","bvid":"BV1Kb411W75N"}
        ]}}));
        (archive, special, course)
    });
    let read = |page, web| {
        let request = json!({
            "action":"creatorVideos","mid":"42","roleRevision":null,"order":"click","page":page,"web":web
        });
        catalog
            .query(serde_json::from_value(request).unwrap())
            .unwrap()
    };
    let result = read(101, json!({"tid":0}));
    assert_eq!(result["count"], 3031);
    assert_eq!(result["hasMore"], true);
    assert_eq!(
        result["tags"],
        json!([
            {"tid":0,"name":"充电","specialType":"charging","count":3},
            {"tid":196,"name":"课堂","specialType":null,"count":1},
        ])
    );
    assert_eq!(result["items"].as_array().unwrap().len(), 3);
    let video = &result["items"][0];
    assert_eq!(video["duration"], 80);
    assert_eq!(video["history"], json!({"progress":20,"duration":80}));
    assert_eq!(video["views"], 42);
    assert_eq!(video["danmaku"], 10);
    assert_eq!(video["badge"], "充电专属");
    assert_eq!(result["items"][1]["bvid"], "av9007199254740993");
    assert_eq!(result["items"][1]["badge"], "合作");
    assert!(result["items"][1].get("views").is_none());
    assert_eq!(result["items"][2]["bvid"], "ep81");
    let empty = read(1, json!({"tid":0,"specialType":"charging"}));
    assert_eq!(empty["count"], 0);
    assert_eq!(empty["hasMore"], false);
    let lesson = read(1, json!({"tid":196}));
    assert_eq!(lesson["items"].as_array().unwrap().len(), 1);
    assert_eq!(lesson["items"][0]["bvid"], "pugvss91");
    assert!(lesson["count"].is_null());
    let (archive, special, course) = server.join().unwrap();
    assert!(archive.starts_with("GET /x/space/wbi/arc/search?"));
    for field in ["pn=101&", "ps=30&", "order=click&", "tid=0&", "w_rid="] {
        assert!(archive.contains(field));
    }
    assert!(!archive.contains("keyword=") && !archive.contains("special_type="));
    assert!(special.contains("special_type=charging&"));
    assert!(course.contains("tid=196&") && !course.contains("special_type="));
}

#[test]
fn direct_pages_require_an_explicit_reader_and_discard_late_account_responses() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let catalog = Catalog {
        profile: Some(profile.clone()),
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    let revision = catalog.main_account().unwrap().0;
    let read = |request| catalog.query(serde_json::from_value(request).unwrap());
    let request = json!({"action":"creatorVideos","mid":"42","page":1,
        "roleRevision":revision,"web":{"tid":0}});
    let mut legacy = request.clone();
    legacy.as_object_mut().unwrap().remove("roleRevision");
    assert!(read(legacy).unwrap_err().contains("筛选"));
    for (key, value) in [
        ("web", json!({"tid":0,"specialType":"x&mid=7"})),
        ("order", json!("relevance")),
        ("cursor", json!("")),
        ("keyword", json!("视频")),
        ("page", json!(0)),
        ("page", json!(u32::MAX)),
        ("roleRevision", json!(null)),
        ("roleRevision", json!(revision + 1)),
    ] {
        let mut bad = request.clone();
        bad[key] = value;
        assert!(read(bad).is_err());
    }
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    let server = thread::spawn(move || {
        serve_from(
            &listener,
            "sample-a",
            Some("https://space.bilibili.com/42"),
            r#"{"code":0,"data":{"list":{"vlist":null}}}"#,
            || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            },
        );
    });
    assert!(read(request).unwrap_err().contains("账号用途"));
    server.join().unwrap();
}
