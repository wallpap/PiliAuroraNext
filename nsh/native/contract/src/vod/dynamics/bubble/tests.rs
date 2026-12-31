use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::serve_from;
use std::{net::TcpListener, thread};

const ID: &str = "9007199254740993";
const HOME: &str = "https://www.bilibili.com/bubble/home/9007199254740993";

#[test]
fn resolves_only_bubble_home_links_and_keeps_exact_identifiers() {
    let catalog = Catalog::default();
    for address in [
        HOME.to_owned(),
        format!("http://m.bilibili.com/bubble/home/{ID}/?from=share"),
        format!("https://bilibili.com/bubble/home/{ID}#posts"),
    ] {
        assert_eq!(catalog.detail(&address).unwrap(), json!({"bubble":ID}));
    }
    for link in [
        "https://example.com/bubble/home/1",
        "https://www.bilibili.com/bubble/home/1/edit",
        "https://www.bilibili.com/bubble/1",
        "https://www.bilibili.com/bubble/home/0",
        "https://www.bilibili.com/bubble/home/-1",
        "https://www.bilibili.com/bubble/home/18446744073709551616",
    ] {
        assert!(content_link(link).is_err(), "{link}");
    }
}

#[test]
fn guest_reads_catalog_and_posts_together_then_requests_a_sorted_category() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = Catalog {
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    let server = thread::spawn(move || {
        let response = json!({"code":0,"data":{
            "base_info":{"tribee_info":{"id":ID,"title":"旅途"}},
            "category":{"category_list":[{"id":"0","name":"全部"},{"id":"42","name":"游记"},
                {"id":"42","name":"重复"},{"id":"bad","name":"无效"}]},
            "sort_info":{"show_sort":true,"cur_sort_type":1,"sort_items":[
                {"sort_type":1,"text":"新回复"},{"sort_type":2,"text":"新发布"}]},
            "content":{"count":"23","dyn_list":[
                {"dyn_id":"1234567890123456789","title":"山中","meta":{"time_text":"昨天"}},
                {"dyn_id":0},{"dyn_id":1234567890123456788u64,"title":"海上"}]}
        }})
        .to_string();
        let read = || {
            let (line, _) = serve_from(&listener, "", Some(HOME), &response, || {});
            let path = line.split_whitespace().nth(1).unwrap();
            let url = Url::parse(REFERER).unwrap().join(path).unwrap();
            assert_eq!(url.path(), "/x/tribee/v1/dyn/all");
            url.query_pairs().into_owned().collect::<BTreeMap<_, _>>()
        };
        [read(), read()]
    });
    let query = |value| {
        catalog
            .query(serde_json::from_value(value).unwrap())
            .unwrap()
    };
    let first = query(json!({"action":"bubble","id":ID,"page":1,"roleRevision":null}));
    assert_eq!(
        first["catalog"],
        json!({
            "title":"旅途","categories":[{"id":"0","name":"全部"},{"id":"42","name":"游记"}],
            "sort":1,"sorts":[{"value":1,"name":"新回复"},{"value":2,"name":"新发布"}]
        })
    );
    assert_eq!(
        first["items"],
        json!([
            {"id":"1234567890123456789","title":"山中","time":"昨天"},
            {"id":"1234567890123456788","title":"海上","time":null}
        ])
    );
    assert_eq!(first["received"], 3);
    assert_eq!(first["total"], 23);
    let second = query(json!({"action":"bubble","id":ID,"page":2,"category":"42","sort":2}));
    assert!(second["catalog"].is_null());
    let [first, next] = server.join().unwrap();
    assert_eq!(first["tribee_id"], ID);
    assert_eq!(first["page_num"], "1");
    assert_eq!(first["page_size"], "20");
    assert_eq!(first["web_location"], "333.40165");
    assert!(!first.contains_key("category_id") && !first.contains_key("sort_type"));
    assert_eq!(next["category_id"], "42");
    assert_eq!(next["sort_type"], "2");
    assert_eq!(next["page_num"], "2");
}

#[test]
fn handles_empty_lists_and_rejects_missing_rows_or_a_different_station() {
    let page = |data| bubble_page(&data, ID, true);
    let empty = page(json!({"content":{"count":"0"},"sort_info":{
        "show_sort":false,"sort_items":[{"sort_type":1,"text":"新回复"}]
    }}))
    .unwrap();
    assert_eq!(empty["items"], json!([]));
    assert_eq!(empty["catalog"]["sorts"], json!([]));
    assert!(page(json!({"content":{"count":3}})).is_err());
    assert!(
        page(json!({"base_info":{"tribee_info":{"id":"42"}},"content":{"dyn_list":[]}})).is_err()
    );
}

#[test]
fn validates_query_before_read_and_rejects_a_late_main_account_page() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let catalog = Catalog {
        origin: format!("http://{}", listener.local_addr().unwrap()),
        profile: Some(profile.clone()),
        ..Catalog::default()
    };
    let revision = catalog.main_account().unwrap().0;
    assert!(catalog.bubble(ID, None, None, 1, None).is_err());
    assert!(
        catalog
            .bubble(ID, None, None, 1, Some(revision + 1))
            .is_err()
    );
    assert!(
        catalog
            .bubble(ID, Some("0"), None, 1, Some(revision))
            .is_err()
    );
    assert!(catalog.bubble(ID, None, None, 101, Some(revision)).is_err());
    let server = thread::spawn(move || {
        serve_from(
            &listener,
            "sample-a",
            Some(HOME),
            r#"{"code":0,"data":{"content":{"dyn_list":[]}}}"#,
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
    });
    assert!(
        catalog
            .bubble(ID, None, None, 1, Some(revision))
            .unwrap_err()
            .contains("账号用途")
    );
    server.join().unwrap();
}
