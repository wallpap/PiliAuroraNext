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
fn history_search_uses_heartbeat_and_counts_raw_rows_before_projection() {
    let (catalog, listener) = setup();
    let server = thread::spawn(move || {
        let mut rows = vec![json!({"history":{"business":"article"}}); 16];
        rows.extend([
            json!({"kid":9007199254740993_u64,"progress":17,"title":"<em class='keyword'>投稿</em>",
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
    assert_eq!(items[0]["video"]["title"], "投稿");
    assert_eq!(items[0]["cid"], "42");
    assert_eq!(items[0]["positionMs"], 17000);
    assert_eq!(items[1]["key"], "pgc:9007199254740993");
    assert_eq!(items[1]["address"], "ep99");
    assert_eq!(items[1]["completed"], true);
    assert_eq!(items[1]["positionMs"], 0);
    assert_eq!(items[2]["address"], "live89");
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
            .search_history("视频", 1)
            .unwrap_err()
            .contains("已变更")
    );
    let next = catalog.history("0", "0").unwrap();
    assert_eq!(
        next,
        json!({"items":[],"cursor":{"max":"9007199254740993","viewed":"11"}})
    );
    assert!(catalog.history("9007199254740993", "11").unwrap()["cursor"].is_null());
    assert_eq!(
        catalog.search_history("视频", 1).unwrap(),
        json!({"items":[],"hasMore":false})
    );
    server.join().unwrap();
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
            .folder("81", 1, "", "mtime")
            .unwrap_err()
            .contains("不匹配")
    );
    assert!(
        catalog
            .folder("81", 1, "", "view")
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
    assert!(
        catalog
            .search_history(" ", 1)
            .unwrap_err()
            .contains("搜索词")
    );
    assert!(
        catalog
            .search_history("测试", 0)
            .unwrap_err()
            .contains("页码")
    );
    assert!(
        catalog
            .folder("1", 1, &"字".repeat(121), "view")
            .unwrap_err()
            .contains("120")
    );
    assert!(
        catalog
            .folder("1", 1, "", "bad")
            .unwrap_err()
            .contains("排序")
    );
}
