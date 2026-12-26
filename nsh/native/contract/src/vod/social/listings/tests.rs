use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::{serve_for, serve_from};
use std::{net::TcpListener, thread};

fn query(catalog: &Catalog, request: Value) -> Result<Value> {
    catalog.query(serde_json::from_value(request).unwrap())
}

#[test]
fn space_bangumi_uses_the_captured_main_account_without_web_cookies() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let catalog = Catalog {
        profile: Some(profile.clone()),
        app_origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    let revision = catalog.main_account().unwrap().0;
    let read = |mid, page, role: Option<u32>| {
        query(
            &catalog,
            json!({
                "action":"creatorListing", "kind":"bangumi", "mid":mid, "page":page, "roleRevision":role
            }),
        )
    };
    let mid = "9007199254740993";
    assert!(read(mid, 1, None).unwrap_err().contains("主账号"));
    assert!(
        read(mid, 1, Some(revision + 1))
            .unwrap_err()
            .contains("主账号")
    );
    assert!(read("0", 1, Some(revision)).is_err());
    assert!(read(mid, 101, Some(revision)).is_err());
    let server = thread::spawn(move || {
        let response = json!({"code":0,"data":{"count":3,"item":[
            {"title":"星河","param":9007199254740995_u64,"cover":"//i0.hdslb.com/poster.png"},
            {"title":"长夜","param":"12","cover":"https://example.org/cover.jpg"},
            {"title":"未知","param":"ep22"}
        ]}})
        .to_string();
        let (path, _) = serve_for(&listener, "", &response, || {});
        serve_for(&listener, "", &response, || {
            profile
                .command(Command::Assign {
                    role: Role::Main,
                    uid: None,
                    revision: 1,
                })
                .unwrap();
        });
        path
    });
    let data = read(mid, 1, Some(revision)).unwrap();
    assert_eq!(data["hasMore"], true);
    assert_eq!(data["itemCount"], 3);
    assert_eq!(
        data["items"],
        json!([
            {"title":"星河", "id":"9007199254740995", "cover":"https://i0.hdslb.com/poster.png@360w_480h_1c.webp"},
            {"title":"长夜", "id":"12", "cover":null}
        ])
    );
    assert!(
        read(mid, 2, Some(revision))
            .unwrap_err()
            .contains("账号用途")
    );
    let path = server.join().unwrap();
    assert!(path.starts_with("GET /x/v2/space/bangumi?"));
    for pair in [
        "access_key=sample-app&",
        "vmid=9007199254740993&",
        "pn=1&",
        "ps=20&",
        "qn=32&",
        "&sign=",
    ] {
        assert!(path.contains(pair));
    }
}

#[test]
fn opus_binds_signed_pages_to_the_main_account_or_guest() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let catalog = Catalog {
        profile: Some(profile.clone()),
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    let revision = catalog.main_account().unwrap().0;
    let read = |page, offset: Option<&str>, filter: &str, role: Option<u32>| {
        query(
            &catalog,
            json!({
                "action":"creatorOpus", "mid":"42", "page":page, "offset":offset,
                "filter":filter, "roleRevision":role
            }),
        )
    };
    let main = Some(revision);
    for (page, offset) in [(1, Some("x")), (2, None), (2, Some("")), (2, Some("x\n"))] {
        assert!(
            read(page, offset, "all", main)
                .unwrap_err()
                .contains("分页")
        );
    }
    assert!(read(1, None, "a&b", main).unwrap_err().contains("筛选"));
    for role in [None, Some(revision + 1)] {
        assert!(read(1, None, "all", role).unwrap_err().contains("主账号"));
    }
    let server = thread::spawn(move || {
        let page = Some("https://space.bilibili.com/42/opus");
        let response = json!({"code":0,"data":{
            "items":[{"opus_id":9007199254740993_u64,"content":" 旅行 ","stat":{"like":12}}],
            "has_more":true,"offset":"a+b/="
        }})
        .to_string();
        let first = serve_from(&listener, "sample-a", page, &response, || {}).0;
        let second = serve_from(&listener, "sample-a", page, &response, || {}).0;
        serve_from(&listener, "sample-a", page, &response, || {
            profile
                .command(Command::Assign {
                    role: Role::Main,
                    uid: None,
                    revision: 1,
                })
                .unwrap();
        });
        let invalid = json!({"code":0,"data":{"items":[],"offset":"x\n","has_more":true}});
        serve_from(&listener, "", page, &invalid.to_string(), || {});
        (first, second)
    });
    let first = read(1, None, "pic_3-B", main).unwrap();
    assert_eq!(first["items"][0]["id"], "9007199254740993");
    assert_eq!(first["items"][0]["content"], "旅行");
    assert_eq!(first["items"][0]["likes"], "12");
    assert_eq!(first["offset"], "a+b/=");
    let second = read(2, first["offset"].as_str(), "pic_3-B", main).unwrap();
    assert_eq!(second["offset"], Value::Null);
    assert!(read(1, None, "all", main).unwrap_err().contains("账号用途"));
    assert_eq!(read(1, None, "all", None).unwrap()["offset"], Value::Null);
    let (first, second) = server.join().unwrap();
    for path in [&first, &second] {
        assert!(path.starts_with("GET /x/polymer/web-dynamic/v1/opus/feed/space?"));
        for pair in [
            "host_mid=42&",
            "type=pic_3-B&",
            "web_location=333.1387&",
            "&w_rid=",
        ] {
            assert!(path.contains(pair));
        }
    }
    assert!(first.contains("offset=&page=1&"));
    assert!(second.contains("offset=a%2Bb%2F%3D&page=2&"));
}

#[test]
fn overview_and_video_listings_use_matching_app_sections_and_page_counts() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = Catalog {
        profile: Some(sample_profile()),
        app_origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    let revision = catalog.main_account().unwrap().0;
    let server = thread::spawn(move || {
        let reply = |data| {
            let response = json!({"code":0,"data":data}).to_string();
            let path = serve_for(&listener, "", &response, || {}).0;
            for pair in ["vmid=42&", "access_key=sample-app&", "&sign="] {
                assert!(path.contains(pair));
            }
            assert!(!path.contains("qn="));
            path
        };
        let coins = json!({"count":21,"item":[{"param":7,"title":"投币"}]});
        let likes = json!({"count":40,"item":[{"param":8,"title":"点赞"}]});
        let overview = reply(json!({"card":{"mid":42},"coin_archive":coins,"like_archive":likes}));
        assert!(overview.starts_with("GET /x/v2/space?"));
        assert!(!overview.contains("pn=") && !overview.contains("ps="));
        for (endpoint, data) in [("coinarc", coins), ("likearc", likes)] {
            for page in 1..=2 {
                let path = reply(data.clone());
                assert!(path.starts_with(&format!("GET /x/v2/space/{endpoint}?")));
                assert!(path.contains(&format!("pn={page}&")) && path.contains("ps=20&"));
            }
        }
    });
    let overview = query(
        &catalog,
        json!({"action":"creatorOverview","mid":"42","roleRevision":revision}),
    )
    .unwrap();
    for (kind, address) in [("coins", "av7"), ("likes", "av8")] {
        assert_eq!(overview[kind]["items"][0]["address"], address);
        for page in 1..=2 {
            let listing = query(&catalog, json!({
                "action":"creatorListing","kind":kind,"mid":"42","page":page,"roleRevision":revision
            })).unwrap();
            assert_eq!(listing["items"], overview[kind]["items"]);
            assert_eq!(listing["hasMore"], page == 1);
        }
    }
    server.join().unwrap();
}

#[test]
fn space_articles_use_guest_app_queries_and_distinguish_posts_from_reading_links() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = Catalog {
        app_origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    let server = thread::spawn(move || {
        let response = json!({"code":0,"data":{"count":21,"item":[
            {"title":"旅行","uri":"bilibili://article/42?jump_opus=1","stats":{"view":12000,"reply":0},
                "publish_time_text":"昨天","origin_image_urls":["//i2.hdslb.com/test.jpg"]},
            {"title":"日记","uri":"https://www.bilibili.com/opus/42?from=abc"},
            {"title":"无效","uri":"https://example.com/read/cv111"}
        ]}}).to_string();
        serve_for(&listener, "", &response, || {}).0
    });
    let data = catalog
        .creator_listing("99", Listing::Article, 2, None)
        .unwrap();
    let path = server.join().unwrap();
    assert!(path.starts_with("GET /x/v2/space/article?"));
    assert!(!path.contains("access_key") && !path.contains("qn="));
    for pair in ["vmid=99&", "pn=2&", "ps=10&", "&sign="] {
        assert!(path.contains(pair));
    }
    assert_eq!(data["hasMore"], true);
    assert_eq!(data["items"].as_array().unwrap().len(), 2);
    assert_eq!(
        data["items"][0],
        json!({
            "id":"42", "opus":false, "title":"旅行", "published":"昨天", "views":12000, "replies":0,
            "cover":"https://i2.hdslb.com/test.jpg@480w_270h_1c.webp"
        })
    );
    assert_eq!(data["items"][1]["id"], "42");
    assert_eq!(data["items"][1]["opus"], true);
    assert!(!data.to_string().contains("from=abc"));
    assert_eq!(
        article_target("https://www.bilibili.com/read/cv94"),
        Some(("94".to_owned(), false))
    );
    assert_eq!(
        article_target("bilibili://following/detail/cv94?from=link"),
        Some(("94".to_owned(), false))
    );
    assert_eq!(
        article_target("bilibili://opus/42"),
        Some(("42".to_owned(), true))
    );
    for invalid in [
        "bilibili://article/0",
        "bilibili://article/5/6",
        "bilibili://article@opus/22",
        "https://example.org/opus/1",
    ] {
        assert!(article_target(invalid).is_none());
    }
}

#[test]
fn space_listings_distinguish_private_or_incomplete_responses_from_an_empty_list() {
    let page = |data| listing_page(Listing::Bangumi, &data, 1, PAGE_SIZE);
    for invalid in [
        json!({"count":1}),
        json!({"has_next":true}),
        json!({"item":{}}),
    ] {
        assert!(page(invalid).is_err());
    }
    assert_eq!(page(json!({"count":0})).unwrap()["hasMore"], false);
    assert_eq!(
        page(json!({"item":[{"param":"3","title":"夜航"}], "has_next":false})).unwrap()["hasMore"],
        false
    );
    assert_eq!(
        page(json!({"item":[],"has_next":true})).unwrap()["hasMore"],
        false
    );
}
