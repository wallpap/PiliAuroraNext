use super::*;
use crate::profile::{Command, Preferences, tests::sample_profile};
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

fn set_consent(profile: &Profile, revision: u32, enabled: bool) {
    profile
        .command(Command::SetPreferences {
            revision,
            preferences: Box::new(Preferences {
                search_suggestion: Some(enabled),
                ..Default::default()
            }),
        })
        .unwrap();
}

fn board_request(board: &str, revision: u32) -> Query {
    serde_json::from_value(json!({"action":"searchBoard", "board":board, "revision":revision}))
        .unwrap()
}

#[test]
fn search_boards_project_only_safe_words_and_keep_pinned_rows_out_of_the_preview() {
    for board in ["trending", "ranking", "discover"] {
        let (mut catalog, listener) = setup();
        catalog.app_origin.clone_from(&catalog.origin);
        let server = thread::spawn(move || {
            let mut list = vec![
                json!({"keyword":"tOp", "show_name":"首条"}),
                json!({"keyword":"词条", "show_name":"<em>词</em>", "icon":"https://other.test/icon", "show_live_icon":true, "recommend_reason":"近期·新作", "uri":"private"}),
                json!({"keyword":" 词条 "}),
                json!({"keyword":"https://b23.tv/x"}),
                json!({"keyword":"cv12"}),
                json!({"keyword":123}),
                json!({"keyword":"<em>"}),
            ];
            list.extend((0..35).map(|i| json!({"keyword":format!("词{i}")})));
            let data = json!({"code":0,"data":{"top_list":[{"keyword":" TOP ","show_name":"置顶", "icon":"//i0.hdslb.com/up.png?private"}],"list":list}});
            serve_for(
                &listener,
                if board == "discover" { "" } else { "sample-b" },
                &data.to_string(),
                || {},
            )
            .0
        });
        let result = catalog.query(board_request(board, 2)).unwrap();
        let path = server.join().unwrap();
        let ranking = board == "ranking";
        if board == "discover" {
            assert!(path.starts_with("GET /x/v2/search/recommend?build="));
            assert!(!path.contains("access_key"));
        } else {
            let limit = if ranking { 30 } else { 10 };
            assert!(path.starts_with(&format!("GET /x/v2/search/trending/ranking?limit={limit} ")));
        }
        assert_eq!(
            result.as_array().unwrap().len(),
            if ranking { 31 } else { 10 }
        );
        assert_eq!(result[0]["pinned"], ranking);
        assert_eq!(result[0]["title"], if ranking { "置顶" } else { "首条" });
        if ranking {
            assert_eq!(result[0]["icon"], "https://i0.hdslb.com/up.png");
        }
        assert_eq!(
            result[1],
            json!({"keyword":"词条","title":"词条","pinned":false,"icon":null,"live":true,"reason":"近期 新作"})
        );
        assert_eq!(result[2]["keyword"], "词0");
    }
}

#[test]
fn search_boards_reject_stale_replies_and_disabled_reads() {
    let (catalog, listener) = setup();
    let profile = catalog.profile.clone().unwrap();
    let server = thread::spawn(move || {
        serve_for(
            &listener,
            "sample-b",
            r#"{"code":0,"data":{"list":[{"keyword":"旧词"}]}}"#,
            || {
                profile
                    .command(Command::SetPreferences {
                        revision: 2,
                        preferences: Box::new(Preferences {
                            enable_hot_key: Some(false),
                            enable_search_rcmd: Some(false),
                            ..Default::default()
                        }),
                    })
                    .unwrap();
            },
        );
        listener
    });
    assert!(catalog.query(board_request("trending", 2)).is_err());
    let listener = server.join().unwrap();
    listener.set_nonblocking(true).unwrap();
    for board in ["trending", "ranking", "discover"] {
        assert!(catalog.query(board_request(board, 3)).is_err());
    }
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[test]
fn only_ordinary_text_with_current_consent_can_start_a_suggestion_request() {
    let (catalog, listener) = setup();
    let profile = catalog.profile.as_ref().unwrap();
    assert!(catalog.search_suggestions("测试", 2).is_err());
    set_consent(profile, 2, true);
    assert!(catalog.search_suggestions("旧设置", 2).is_err());
    for term in [
        "",
        "https://b23.tv/abc",
        "复制 b23.tv/x",
        "www.bilibili.com",
        "123456",
        "BV1Kb411W75A",
        "bv1K",
        "av123",
        "ep42",
        "ss42",
        "live12",
        "cv42",
        "CV42",
        "词 -排除",
        "词 －",
        "-排除",
        "“草稿",
        "\"片语\"",
        "标题\n下一行",
        &"词".repeat(121),
    ] {
        assert!(
            catalog.search_suggestions(term, 3).unwrap().is_empty(),
            "{term}"
        );
    }
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    assert!(suggestions::ordinary_input("C++ 入门"));
    assert!(suggestions::ordinary_input("Rust-lang"));
}

#[test]
fn private_search_omits_cookies_and_rejects_late_results_and_queued_pages_on_exit() {
    use crate::profile::IncognitoMode;
    let (catalog, listener) = setup();
    let profile = catalog.profile.clone().unwrap();
    set_consent(&profile, 2, true);
    let status = profile
        .command(Command::SetIncognito {
            revision: 3,
            mode: IncognitoMode::Temporary,
        })
        .unwrap();
    let revision = status["roleRevisions"][2].as_u64().unwrap() as u32;
    let server = thread::spawn(move || {
        serve_for(&listener, "", r#"{"code":0,"data":{"list":[]}}"#, || {});
        serve_for(
            &listener,
            "",
            r#"{"code":0,"data":{"result":{"tag":[]}}}"#,
            || {},
        );
        serve_for(&listener, "", r#"{"code":0,"data":{"result":[]}}"#, || {
            profile
                .command(Command::SetIncognito {
                    revision: 4,
                    mode: IncognitoMode::Off,
                })
                .unwrap();
        });
    });
    catalog.search_board(Board::Trending, 4).unwrap();
    catalog.search_suggestions("测试", 4).unwrap();
    let search = |page| {
        catalog.query(
            serde_json::from_value(json!({
                "action":"search", "keyword":"测试", "page":page, "privateRevision":revision
            }))
            .unwrap(),
        )
    };
    assert!(search(1).unwrap_err().contains("账号用途"));
    server.join().unwrap();
    assert!(search(2).unwrap_err().contains("无痕"));
}

#[test]
fn signed_suggestions_use_recommend_and_return_bounded_plain_unique_terms() {
    let (catalog, listener) = setup();
    set_consent(catalog.profile.as_ref().unwrap(), 2, true);
    let server = thread::spawn(move || {
        let mut tags = vec![
            json!({"term":"rust"}),
            json!({"term":" Rust 入门 "}),
            json!({"term":"RUST 入门"}),
            json!({"name":"<em>富文本</em>"}),
            json!({"term":1}),
            json!({"term":"https://b23.tv/x"}),
            json!({"term":"<b>不要标记</b>"}),
        ];
        tags.extend((0..12).map(|i| json!({"term":format!("词{i}")})));
        let data = json!({"code":0, "data":{"result":{"tag":tags}}});
        serve_for(&listener, "sample-b", &data.to_string(), || {}).0
    });
    let terms = catalog
        .query(
            serde_json::from_value(json!({
                "action":"searchSuggestions", "keyword":"  Rust ", "revision":3
            }))
            .unwrap(),
        )
        .unwrap();
    let path = server.join().unwrap();
    assert!(path.starts_with("GET /x/web-interface/suggest?"));
    for param in [
        "term=Rust",
        "highlight=0",
        "web_location=333.1365",
        "w_rid=",
    ] {
        assert!(path.contains(param));
    }
    assert_eq!(
        terms,
        json!(["Rust 入门", "词0", "词1", "词2", "词3", "词4", "词5", "词6"])
    );
}

#[test]
fn late_suggestions_are_invalidated_by_consent_or_account_changes() {
    for disable in [true, false] {
        let (catalog, listener) = setup();
        let profile = catalog.profile.clone().unwrap();
        set_consent(&profile, 2, true);
        let server = thread::spawn(move || {
            serve_for(
                &listener,
                "sample-b",
                r#"{"code":0,"data":{"result":{"tag":[{"term":"old"}]}}}"#,
                || {
                    if disable {
                        set_consent(&profile, 3, false);
                    } else {
                        profile
                            .command(Command::Assign {
                                revision: 3,
                                role: Role::Recommend,
                                uid: None,
                            })
                            .unwrap();
                    }
                },
            );
        });
        assert!(catalog.search_suggestions("测试", 3).is_err());
        server.join().unwrap();
    }
}

#[test]
fn malformed_video_highlights_fall_back_to_plain_text() {
    for (raw, plain, date) in [
        ("中<em class='keyword'>文&amp;", "中文&", 0_i64),
        ("🚀</em>&lt;em&gt;", "🚀<em>", -1),
        ("<em>甲<em>乙</em></em>", "甲乙", 1700000000000),
        ("<em></em>&amp;lt;&#xD800;", "&lt;&#xD800;", 0),
    ] {
        let row = json!({"bvid":"BV1Kb411W75A", "title":raw, "pubdate":date});
        let card = Catalog::video_cards([&row], None).pop().unwrap();
        let result = json!(video::SearchCard::from_rows(card, &[&row]).unwrap());
        assert_eq!(result["title"], plain);
        assert!(result.get("titleList").is_none());
        assert!(result.get("published").is_none());
    }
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
            {"title":"学习 <em class='keyword'>Rust</em> 语言","bvid":"BV1Kb411W75E","is_union_video":1,"pubdate":1700012345},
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
    assert_eq!(first["items"][0]["published"], 1700012345);
    assert_eq!(first["items"][0]["title"], "学习 Rust 语言");
    assert_eq!(
        first["items"][0]["titleList"],
        json!([
            {"text":"学习 ","isEm":false}, {"text":"Rust","isEm":true}, {"text":" 语言","isEm":false}
        ])
    );
    assert_eq!(first["items"][0]["checkAuthors"], 1);
    assert_eq!(first["items"][1]["bvid"], "BV1Kb411W75F");
    assert!(first["items"][1].get("published").is_none());
    assert!(first["items"][1].get("titleList").is_none());
    assert_eq!(read(2), json!({"items":[],"hasMore":true,"numResults":50}));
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

fn category(catalog: &Catalog, target: Value) -> Result<Value> {
    catalog.query(
        serde_json::from_value(json!({
            "action":"search", "keyword":"“Test Room” -skip", "page":2, "target":target
        }))
        .unwrap(),
    )
}

#[test]
fn user_and_live_search_apply_the_main_blacklist_to_the_right_identity() {
    let (catalog, listener) = setup();
    let server = thread::spawn(move || {
        let users = json!({"code":0,"data":{"numPages":3,"result":[
            {"mid":"42","uname":"blocked"},
            {"mid":9007199254740993_u64,"uname":"<em class='keyword'>skip</em>","upic":"//i0.hdslb.com/a.jpg",
             "fans":123,"videos":6,"usign":"介绍","res":[{"title":"private"}]},
            {"mid":"9007199254740993","uname":"duplicate"},
            {"mid":0,"uname":"invalid"},
            {"mid":"01","uname":"invalid"},
            {"type":"picture_ad_0","mid":67,"uname":"ad"}
        ]}});
        let (user, _) = serve_for(&listener, "sample-b", &users.to_string(), || {});
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"mid":42}],"total":1}}"#,
            || {},
        );
        let rooms = json!({"code":0,"data":{"numResults":40,"pagesize":20,"result":[
            {"roomid":99,"uid":42,"title":"blocked"},
            {"roomid":"42","uid":99,"title":"<em class=\"keyword\">直播</em>",
             "uname":"主播","cate_name":"游戏","cover":"https://invalid.example/a.jpg",
             "user_cover":"//i1.hdslb.com/b.jpg"},
            {"roomid":42,"uid":99,"title":"duplicate"},
            {"uid":3,"title":"missing room"}
        ]}});
        let (live, _) = serve_for(&listener, "sample-b", &rooms.to_string(), || {});
        (user, live)
    });
    let users = category(
        &catalog,
        json!({"kind":"user","order":"fansAsc","group":"verified"}),
    )
    .unwrap();
    assert_eq!(
        users,
        json!({"hasMore":true,"items":[{
            "kind":"user","id":"9007199254740993","title":"skip","signature":"介绍","fans":123,"videos":6,
            "cover":"https://i0.hdslb.com/a.jpg@160w_160h_1c.webp"
        }]})
    );
    let rooms = category(&catalog, json!({"kind":"live"})).unwrap();
    assert_eq!(
        rooms,
        json!({"hasMore":false,"numResults":40,"items":[{
            "kind":"live","id":"42","title":"直播","author":"主播","area":"游戏",
            "cover":"https://i1.hdslb.com/b.jpg@480w_270h_1c.webp"
        }]})
    );
    let (user, live) = server.join().unwrap();
    for path in [&user, &live] {
        assert!(path.contains("keyword=Test%20Room&"));
        assert!(path.contains("page=2&"));
        assert!(!path.contains("skip") && !path.contains("duration="));
    }
    for field in [
        "search_type=bili_user&",
        "order=fans&",
        "order_sort=1&",
        "user_type=3&",
    ] {
        assert!(user.contains(field));
    }
    assert!(live.contains("search_type=live_room&") && !live.contains("order="));
}

#[test]
fn live_user_search_keeps_space_and_room_ids_distinct_and_filters_by_uid() {
    let (catalog, listener) = setup();
    let server = thread::spawn(move || {
        let users = json!({"code":0,"data":{"numPages":3,"result":[
            {"uid":42,"roomid":99,"uname":"blocked"},
            {"uid":"9007199254740993","roomid":42,"uname":"<em class='keyword'>主播</em>",
             "uface":"//i0.hdslb.com/a.jpg","cate_name":"音乐","attentions":12000,"is_live":1},
            {"uid":3,"roomid":42,"uname":"duplicate"},
            {"roomid":34,"uname":"missing uid"},
            {"uid":34,"roomid":0,"uname":"invalid room"}
        ]}});
        let (path, _) = serve_for(&listener, "sample-b", &users.to_string(), || {});
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"mid":42}],"total":1}}"#,
            || {},
        );
        path
    });
    let rows = category(&catalog, json!({"kind":"liveUser"})).unwrap();
    assert_eq!(
        rows,
        json!({"hasMore":true,"items":[{
            "kind":"liveUser","id":"42","mid":"9007199254740993","title":"主播",
            "area":"音乐","fans":12000,"streaming":true,
            "cover":"https://i0.hdslb.com/a.jpg@160w_160h_1c.webp"
        }]})
    );
    let path = server.join().unwrap();
    assert!(path.contains("search_type=live_user&") && path.contains("page=2&"));
}

#[test]
fn season_search_opens_only_season_ids_and_never_uses_title_filters_or_the_blacklist() {
    let (catalog, listener) = setup();
    let server = thread::spawn(move || {
        for kind in ["media_bangumi", "media_ft"] {
            let reply = json!({"code":0,"data":{"numResults":41,"result":[
                {"media_id":90,"title":"no season","url":"https://example.org/"},
                {"season_id":42,"title":"<em class='keyword'>skip</em>","season_type_name":"节目",
                 "areas":"中国","index_show":"全 3 集","cover":"//bad.example/other.jpg"},
                {"season_id":"42","title":"duplicate"},
                {"season_id":46,"title":"另一季","media_id":90}
            ]}});
            let (path, _) = serve_for(&listener, "sample-b", &reply.to_string(), || {});
            assert!(path.contains(&format!("search_type={kind}&")));
        }
    });
    for kind in ["bangumi", "cinema"] {
        let data = category(&catalog, json!({"kind":kind})).unwrap();
        assert_eq!(data["items"].as_array().unwrap().len(), 2);
        assert_eq!(
            data["items"][0],
            json!({"kind":"season","id":"42","title":"skip",
            "cover":null,"label":"节目","areas":"中国","progress":"全 3 集"})
        );
        assert_eq!(data["items"][1]["id"], "46");
        assert_eq!(data["hasMore"], true);
    }
    server.join().unwrap();
}

#[test]
fn article_results_use_recommend_for_search_and_main_for_filtering_the_author() {
    let (catalog, listener) = setup();
    let server = thread::spawn(move || {
        let results = json!({"code":0,"data":{"numPages":3,"result":[
            {"id":30,"mid":"42","title":"屏蔽"},
            {"id":9007199254740993_u64,"mid":7,"title":"<em class='keyword'>专栏</em>","view":123,
             "category_name":"科技","desc":"内容","image_urls":["https://invalid.example/x","//i0.hdslb.com/a.jpg"],"url":"private"},
            {"id":"9007199254740993","title":"重复"},
            {"id":"0","title":"无效"}, {"type":"picture_ad_0","id":32,"title":"广告"}
        ]}});
        let (path, _) = serve_for(&listener, "sample-b", &results.to_string(), || {});
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"mid":42}],"total":1}}"#,
            || {},
        );
        path
    });
    let page = category(&catalog, json!({"kind":"article"})).unwrap();
    let path = server.join().unwrap();
    assert!(path.contains("search_type=article"));
    assert!(path.contains("order=totalrank&") && path.contains("category_id=0&"));
    assert!(path.contains("page=2") && !path.contains("skip"));
    assert_eq!(
        page,
        json!({"hasMore":true,"items":[{
            "kind":"article","id":"9007199254740993","title":"专栏","category":"科技","views":123,
            "description":"内容","cover":"https://i0.hdslb.com/a.jpg@320w_200h_1c.webp"
        }]})
    );
}

#[test]
fn article_options_use_the_flutter_order_and_category_values() {
    for order in ["totalrank", "pubdate", "click", "attention", "scores"] {
        for id in [0, 2, 1, 28, 3, 29, 16, 17, 41] {
            let target: Target = serde_json::from_value(json!({
                "kind":"article", "order":order, "categoryId":id
            }))
            .unwrap();
            let params = target.parameters();
            assert!(params.contains(&("order", order)));
            assert!(params.contains(&("category_id", id.to_string().as_str())));
        }
    }
}

#[test]
fn combined_search_projects_groups_and_filters_users_and_videos_together() {
    let (catalog, listener) = setup();
    assert!(category(&catalog, json!({"kind":"all"})).is_err());
    let server = thread::spawn(move || {
        let response = json!({"code":0,"data":{"numResults":42,"result":[
            null, {"result_type":"video","data":{}},
            {"result_type":"video","data":[
                {"bvid":"BV1Kb411W75A","title":"Test","mid":42},
                {"bvid":"BV1Kb411W75B","title":"Test skip","mid":7},
                {"bvid":"BV1Kb411W75C","title":"<em class=\"keyword\">Test</em>&nbsp;<em>&#x1F680;&amp;</em>","mid":7,"is_union_video":1,"pubdate":1700000000}
            ]},
            {"result_type":"bili_user","data":[{"mid":42,"uname":"blocked"},{"mid":9007199254740993_u64,"uname":"作者"}]},
            {"result_type":"media_bangumi","data":[{"season_id":3,"title":"番剧"}]},
            {"result_type":"media_ft","data":[{"season_id":3,"title":"重复"},{"season_id":4,"title":"电影"}]},
            {"result_type":"activity","data":[
                {"url":"https://live.bilibili.com.example/9","title":"冒充"},
                {"url":"live42","title":"编号"},
                {"url":"https://live.bilibili.com/01","title":"无效"},
                {"url":"https://live.bilibili.com/9007199254740993?private","title":"活动","desc":"描述","status":1,"id":1}
            ]},
            {"result_type":"esports","data":[{"contest":[{
                "ID":9007199254740993_u64,"liveRoom":7,"season":{"title":"比赛"},"gameStage":"决赛",
                "homeTeam":{"title":"甲"},"awayTeam":{"title":"乙"},"awayScore":0,
                "playback":"https://m.bilibili.com/video/av123?p=3&private=1","stime":123,"contestStatus":3
            },{"ID":9}]}]}
        ]}});
        let (path, _) = serve_for(&listener, "sample-b", &response.to_string(), || {});
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"mid":42}],"total":1}}"#,
            || {},
        );
        path
    });
    let result = catalog
        .query(
            serde_json::from_value(json!({
                "action":"search","keyword":"Test -skip","page":1,"target":{"kind":"all"}
            }))
            .unwrap(),
        )
        .unwrap();
    let path = server.join().unwrap();
    assert!(path.contains("/wbi/search/all/v2?") && path.contains("search_type=all&"));
    assert_eq!(result["numResults"], 42);
    assert_eq!(result["hasMore"], true);
    assert_eq!(result["items"].as_array().unwrap().len(), 1);
    assert_eq!(result["items"][0]["checkAuthors"], 1);
    assert_eq!(result["users"].as_array().unwrap().len(), 1);
    assert_eq!(result["items"][0]["published"], 1700000000);
    assert_eq!(result["items"][0]["title"], "Test 🚀&");
    assert_eq!(
        result["items"][0]["titleList"],
        json!([
            {"text":"Test","isEm":true}, {"text":" ","isEm":false}, {"text":"🚀&","isEm":true}
        ])
    );
    assert_eq!(result["users"][0]["id"], "9007199254740993");
    assert_eq!(result["media"].as_array().unwrap().len(), 2);
    assert_eq!(result["media"][1]["id"], "4");
    assert_eq!(
        result["activities"],
        json!([{"id":"9007199254740993","title":"活动","description":"描述","cover":null,"live":true}])
    );
    assert_eq!(
        result["contest"],
        json!({
            "id":"9007199254740993","room":"7","title":"比赛","stage":"决赛","status":3,"start":123,
            "home":{"name":"甲","score":null,"logo":null},"away":{"name":"乙","score":0,"logo":null},
            "playback":"https://www.bilibili.com/video/av123?p=3"
        })
    );
}

#[test]
fn malformed_contest_and_untrusted_playback_are_omitted() {
    for url in [
        "https://other.test/video/av1",
        "https://b23.tv/abc",
        "live1",
        "javascript:alert(1)",
    ] {
        let (_, extras) = all::search_groups(
            vec![json!({"result_type":"esports","data":[{"contest":[{
                "ID":2,"homeTeam":{"title":"甲"},"awayTeam":{"title":"乙"},"playback":url
            }]}]})],
            None,
        );
        let value = serde_json::to_value(extras).unwrap();
        assert_eq!(value["contest"]["id"], "2");
        assert!(value["contest"]["playback"].is_null());
    }
    let (_, extras) = all::search_groups(
        vec![json!({"result_type":"esports","data":[{"contest":[{"ID":2}]}]})],
        None,
    );
    assert_eq!(serde_json::to_value(extras).unwrap(), json!({}));
}

#[test]
fn rejects_unknown_categories_and_mixed_filters_and_surfaces_verification() {
    for target in [
        json!({"kind":"other"}),
        json!({"kind":"user","order":"bad"}),
        json!({"kind":"user","group":1}),
        json!({"kind":"all","order":"click"}),
        json!({"kind":"article","order":"stow"}),
        json!({"kind":"article","categoryId":5}),
        json!({"kind":"article","categoryId":"17"}),
        json!({"kind":"article","tids":1}),
    ] {
        assert!(
            serde_json::from_value::<Query>(json!({
                "action":"search", "keyword":"test", "page":1, "target":target
            }))
            .is_err()
        );
    }
    let (catalog, listener) = setup();
    let mixed = serde_json::from_value(json!({"action":"search", "keyword":"test", "page":1,
        "target":{"kind":"live"}, "filters":{"creatorUid":"42"}}))
    .unwrap();
    assert!(catalog.query(mixed).unwrap_err().contains("仅适用于视频"));
    let server = thread::spawn(move || {
        serve_for(
            &listener,
            "sample-b",
            r#"{"code":0,"data":{"v_voucher":"private","numResults":0}}"#,
            || {},
        );
    });
    let message = category(&catalog, json!({"kind":"live"})).unwrap_err();
    assert!(message.contains("验证") && !message.contains("private"));
    server.join().unwrap();
}

#[test]
fn discards_category_if_main_changes_during_the_recommend_request() {
    let (catalog, listener) = setup();
    let profile = catalog.profile.clone().unwrap();
    let server = thread::spawn(move || {
        serve_for(
            &listener,
            "sample-b",
            r#"{"code":0,"data":{"result":[{"uname":"old","mid":42}]}}"#,
            || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 2,
                    })
                    .unwrap();
            },
        );
    });
    assert!(category(&catalog, json!({"kind":"user"})).is_err());
    server.join().unwrap();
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
            .search("词", 1, Target::Video {}, None, None)
            .err()
            .unwrap()
            .contains("账号用途")
    );
    server.join().unwrap();
}
