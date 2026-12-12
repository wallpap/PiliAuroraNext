use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::{serve, serve_for};
use relevance::Expression;
use serde_json::json;
use std::{net::TcpListener, thread};

fn order(keyword: &str, rows: &[Value], title_only: bool, rank: bool) -> Vec<usize> {
    Expression::parse(keyword)
        .order(rows, title_only, rank)
        .into_iter()
        .map(|row| rows.iter().position(|v| std::ptr::eq(v, row)).unwrap() + 1)
        .collect()
}

fn titles(values: &[&str]) -> Vec<Value> {
    values.iter().map(|title| json!({"title":title})).collect()
}

#[test]
fn matches_flutter_default_order_within_one_page_only() {
    let rows = [
        json!({"title":"AV10 编码教程"}),
        json!({"title":"周末生活记录"}),
        json!({"title":"<em class=\"keyword\">AV1</em> 性能测试"}),
        json!({"title":"标签", "tag":"软件,AV1,编码教程"}),
        json!({"title":"编码教程：AV1"}),
        json!({"title":"新版 AV1 编码教程"}),
        json!({"title":"AV1 编码：教程"}),
        json!({"title":"介绍", "description":"AV1 编码教程实战"}),
        json!({"title":"编码基础与新手教程"}),
        json!({"title":"AV1 编码教程实战"}),
        json!({"title":"作者", "author":"AV1 编码教程"}),
    ];
    assert_eq!(
        order("ＡＶ１ 编码教程", &rows, false, true),
        [7, 6, 10, 5, 4, 8, 1, 3, 9, 2, 11]
    );
    assert_eq!(order("ＡＶ１ 编码教程", &rows, true, false), [5, 6, 7, 10]);
    assert_eq!(
        order(
            "REAPER JSFX MIDI 14bit",
            &titles(&[
                "MIDI 键盘选购",
                "REAPER 系列：MIDI 基础",
                "录音软件教程",
                "REAPER MIDI 预览效果器 JSFX",
                "REAPER 的 MIDI 设置",
                "Midi 控制器开箱"
            ]),
            false,
            true
        ),
        [4, 2, 5, 1, 6, 3]
    );
    assert_eq!(
        order(
            "王者荣耀 上分 教程",
            &titles(&[
                "王者荣耀萌新零基础入门",
                "王者荣耀代练 上分",
                "王者荣耀 上分 教程"
            ]),
            false,
            true
        ),
        [3, 1, 2]
    );
}

#[test]
fn phrases_exclusions_versions_and_literal_fallback_match_flutter_rules() {
    let query = "AV1 “编码 教程” -\"性能 测试\" －测评";
    assert_eq!(Expression::parse(query).keyword, "AV1 编码 教程");
    assert_eq!(
        order(
            query,
            &titles(&[
                "AV1 编码器入门教程",
                "AV1 编码教程 性能测试",
                "AV1 编码教程 实战",
                "AV1 编码教程 测评",
                "AV1 编码教程 性能优化步骤测试",
                "AV1 编码教程"
            ]),
            false,
            false
        ),
        [3, 5, 6]
    );
    assert_eq!(
        order(
            "C++教程",
            &titles(&[
                "教程：Ｃ＋＋ 进阶",
                "C++教程",
                "使用 C++ 编写程序",
                "C#教程"
            ]),
            true,
            false
        ),
        [1, 2]
    );
    assert_eq!(
        order(
            "v1.2 -2025",
            &titles(&["v1.20", "V1.2", "V1.2 2025", "v1.2 20250"]),
            true,
            true
        ),
        [2, 4]
    );
    for input in [
        "-测评",
        "-\"长 词\"",
        "C++  A-B",
        "\"未结束",
        "“短语”后缀",
        "--v1",
        "-1.0",
    ] {
        assert_eq!(Expression::parse(input).keyword, input);
    }
}

#[test]
fn rejects_invalid_search_options_before_network_io() {
    let catalog = Catalog::default();
    for filters in [
        json!({"duration":5}),
        json!({"creatorUid":"0"}),
        json!({"creatorUid":"18446744073709551616"}),
        json!({"tids":999}),
        json!({"order":"bad"}),
        json!({"pubBegin":20}),
        json!({"pubBegin":10,"pubEnd":9}),
    ] {
        let query = serde_json::from_value(
            json!({"action":"search","keyword":"词","page":1,"filters":filters}),
        )
        .unwrap();
        assert!(catalog.query(query).unwrap_err().starts_with("视频搜索"));
    }
}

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
        ..Catalog::default()
    };
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    (catalog, listener)
}

#[test]
fn sends_only_positive_words_as_recommend_and_filters_as_main_before_pagination() {
    let (catalog, listener) = setup();
    let server = thread::spawn(move || {
        let data = json!({"code":0,"data":{"numPages":3,"result":[
            {"type":"picture_ad_0","title":"Rust 语言","bvid":"BV1Kb411W75A"},
            {"type":"video_ad_82","title":"Rust 语言","bvid":"BV1Kb411W75B"},
            {"mid":42,"title":"Rust 语言","bvid":"BV1Kb411W75C"},
            {"title":"Rust 语言 Test","bvid":"BV1Kb411W75D"},
            {"title":"学习 Rust 语言","bvid":"BV1Kb411W75E","is_union_video":1},
            {"title":"Rust 语言","bvid":"BV1Kb411W75F"}
        ]}});
        let (path, _) = serve_for(&listener, "sample-b", &data.to_string(), || {});
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"mid":42}],"total":1}}"#,
            || {},
        );
        let empty = json!({"code":0,"data":{"numResults":50,"pagesize":20,"result":[
            {"title":"Rust 语言 Test","bvid":"BV1Kb411W75A"}
        ]}});
        serve_for(&listener, "sample-b", &empty.to_string(), || {});
        path
    });
    let read = |page: u32| {
        catalog.query(serde_json::from_value(json!({
        "action":"search", "keyword":"\"Rust 语言\" -Test", "page":page,
        "filters":{"pubBegin":1700000000,"pubEnd":1710000000,"tids":188,"order":"pubdate","duration":2,"titleOnly":true}
    })).unwrap()).unwrap()
    };
    let first = read(1);
    assert_eq!(first["items"].as_array().unwrap().len(), 2);
    assert_eq!(first["items"][0]["bvid"], "BV1Kb411W75E");
    assert_eq!(first["items"][0]["checkAuthors"], 1);
    assert_eq!(first["items"][1]["bvid"], "BV1Kb411W75F");
    assert_eq!(read(2), json!({"items":[],"hasMore":true}));
    let path = server.join().unwrap();
    for part in [
        "keyword=Rust%20%E8%AF%AD%E8%A8%80&",
        "duration=2&",
        "page=1&",
        "tids=188&",
        "pubtime_begin_s=1700000000&",
        "pubtime_end_s=1710000000&",
        "order=pubdate&",
    ] {
        assert!(path.contains(part), "{part} missing");
    }
    assert!(!path.contains("Test"));
}

#[test]
fn restricts_public_search_to_the_exact_uid_without_bypassing_author_checks() {
    let (catalog, listener) = setup();
    let server = thread::spawn(move || {
        let data = json!({"code":0,"data":{"numPages":2,"result":[
            {"bvid":"BV1Kb411W75A","title":"Rust","author":"甲","mid":9007199254740992_u64},
            {"bvid":"BV1Kb411W75B","title":"Rust","author":"甲"},
            {"bvid":"BV1Kb411W75C","title":"Rust","author":"甲","mid":"9007199254740993","staff":[{"mid":42}]},
            {"bvid":"BV1Kb411W75D","title":"Rust","author":"甲","mid":9007199254740993_u64,"is_union_video":1},
            {"bvid":"BV1Kb411W75E","title":"Rust","author":"乙","mid":"9007199254740993"}
        ]}});
        let (path, _) = serve_for(&listener, "sample-b", &data.to_string(), || {});
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"mid":42}],"total":1}}"#,
            || {},
        );
        path
    });
    let result = catalog.query(serde_json::from_value(json!({
        "action":"search","keyword":"Rust","page":1,"filters":{"creatorUid":"9007199254740993"}
    })).unwrap()).unwrap();
    assert_eq!(result["hasMore"], true);
    assert_eq!(result["items"].as_array().unwrap().len(), 2);
    assert_eq!(result["items"][0]["bvid"], "BV1Kb411W75D");
    assert_eq!(result["items"][0]["checkAuthors"], 1);
    assert_eq!(result["items"][1]["bvid"], "BV1Kb411W75E");
    assert!(!server.join().unwrap().contains("9007199254740993"));
}

#[test]
fn discards_search_if_recommend_changes_during_main_blacklist_read() {
    let (catalog, listener) = setup();
    let profile = catalog.profile.clone().unwrap();
    let server = thread::spawn(move || {
        serve_for(
            &listener,
            "sample-b",
            r#"{"code":0,"data":{"result":[]}}"#,
            || {},
        );
        serve(&listener, r#"{"code":0,"data":{"list":[]}}"#, || {
            profile
                .command(Command::Assign {
                    role: Role::Recommend,
                    uid: None,
                    revision: 2,
                })
                .unwrap();
        });
    });
    assert!(
        catalog
            .search("词", 1, Filters::default())
            .err()
            .unwrap()
            .contains("账号用途")
    );
    server.join().unwrap();
}
