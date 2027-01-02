use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::serve;
use std::{net::TcpListener, thread};

const AID: &str = "9007199254740993";
const ROOT: &str = "9007199254740995";
const CHILD: &str = "9007199254740997";

fn setup() -> (Catalog, TcpListener, u32) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let revision = profile.role_account(Role::Main).unwrap().revision;
    let catalog = Catalog {
        profile: Some(profile),
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    (catalog, listener, revision)
}

fn read(revision: u32, root: Option<&str>) -> Query {
    serde_json::from_value(json!({
        "action":"comments", "subject":{"video":AID}, "roleRevision":revision,
        "root":root, "page":1, "offset":"", "hot":false,
    }))
    .unwrap()
}

fn write(revision: u32, request: Value) -> Query {
    serde_json::from_value(json!({
        "action":"commentWrite", "subject":{"video":AID}, "roleRevision":revision, "request":request,
    }))
    .unwrap()
}

#[test]
fn discussion_targets_bind_distinct_namespaces_for_reads_and_writes() {
    let (catalog, listener, revision) = setup();
    let server = thread::spawn(move || {
        for kind in [11, 14, 17, 27, 47] {
            let (path, _) = serve(
                &listener,
                r#"{"code":0,"data":{"replies":[],"cursor":{"is_end":true}}}"#,
                || {},
            );
            assert!(path.contains(&format!("oid={AID}&type={kind}&")));
            if kind == 11 {
                serve(
                    &listener,
                    r#"{"code":0,"data":{"list":[],"total":0}}"#,
                    || {},
                );
            }
            let (_, form) = serve(&listener, r#"{"code":0}"#, || {});
            assert!(form.starts_with(&format!("oid={AID}&type={kind}&")));
        }
    });
    for subject in [
        json!({"draw":AID}),
        json!({"audio":AID}),
        json!({"dynamic":AID}),
        json!({"match":AID}),
        json!({"music":AID}),
    ] {
        let read = json!({"action":"comments","subject":subject,"roleRevision":revision,
            "root":null,"page":1,"offset":"","hot":true});
        catalog
            .query(serde_json::from_value(read).unwrap())
            .unwrap();
        let write = json!({"action":"commentWrite","subject":subject,"roleRevision":revision,
            "request":{"kind":"publish","message":"正文"}});
        assert_eq!(
            catalog
                .query(serde_json::from_value(write).unwrap())
                .unwrap()["state"],
            "confirmed"
        );
    }
    server.join().unwrap();
}

#[test]
fn comment_sources_resolve_the_post_by_reply_id_and_validate_its_namespace() {
    let (catalog, listener, revision) = setup();
    let server = thread::spawn(move || {
        for kind in [11, 17] {
            let body = json!({"code":0,"data":{"item":{"id_str":ROOT,
                "basic":{"comment_id_str":AID,"comment_type":kind}}}});
            let (path, _) = serve(&listener, &body.to_string(), || {});
            assert!(path.contains(&format!("/v1/detail?rid={AID}&type=2&")));
        }
    });
    let resolve = || {
        let query =
            json!({"action":"commentDynamicId","subject":{"draw":AID},"roleRevision":revision});
        catalog.query(serde_json::from_value(query).unwrap())
    };
    assert_eq!(resolve().unwrap(), ROOT);
    assert!(resolve().is_err());
    server.join().unwrap();
}

#[test]
fn article_reads_and_writes_are_isolated_from_video_ids_and_echoes() {
    let (catalog, listener, revision) = setup();
    catalog
        .comment_writes
        .lock()
        .unwrap()
        .insert((revision, Subject::Video(AID.into())));
    let server = thread::spawn(move || {
        let (path, _) = serve(
            &listener,
            r#"{"code":0,"data":{"replies":[],"cursor":{"is_end":true}}}"#,
            || {},
        );
        assert!(path.starts_with("GET /x/v2/reply?"));
        assert!(path.contains(&format!("oid={AID}&type=12&")));
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[],"total":0}}"#,
            || {},
        );
        for kind in [1, 12] {
            let response = json!({"code":0, "data":{"reply":{
                "rpid":78, "oid":AID, "type":kind, "mid":10001, "content":{"message":"正文"}
            }}});
            let (_, form) = serve(&listener, &response.to_string(), || {});
            assert!(form.starts_with(&format!("oid={AID}&type=12&")));
        }
    });
    catalog
        .query(
            serde_json::from_value(json!({
                "action":"comments", "subject":{"article":AID}, "roleRevision":revision,
                "root":null, "page":1, "offset":"", "hot":true
            }))
            .unwrap(),
        )
        .unwrap();
    for valid in [false, true] {
        let query = serde_json::from_value(json!({
            "action":"commentWrite", "subject":{"article":AID}, "roleRevision":revision,
            "request":{"kind":"publish","message":"正文"}
        }))
        .unwrap();
        let receipt = catalog.query(query).unwrap();
        assert_eq!(receipt["state"], "confirmed");
        assert_eq!(receipt["item"].is_object(), valid);
    }
    server.join().unwrap();
}

#[test]
fn signed_pages_share_author_filters_and_use_raw_bounds_for_hidden_rows() {
    let (catalog, listener, revision) = setup();
    let server = thread::spawn(move || {
        let own = json!({"rpid":9007199254740995_u64, "member":{"mid":"10001", "uname":"自己",
            "avatar":"//i0.hdslb.com/a.jpg?token=test"}, "ctime":1700000000,
            "content":{"message":"置顶"}, "action":1, "like":4, "rcount":3});
        let hidden = json!({"rpid":65,"mid":87});
        let response = json!({"code":0, "data":{
            "top_replies":[hidden, own], "top":{"upper":own}, "replies":[own,hidden],
            "page":{"size":2, "count":4}, "cursor":{"pagination_reply":{"next_offset":"unused"}},
        }});
        let (path, _) = serve(&listener, &response.to_string(), || {});
        assert!(path.starts_with("GET /x/v2/reply?"));
        for field in ["oid=9007199254740993", "type=1", "sort=0", "pn=1", "ps=20"] {
            assert!(path.contains(field));
        }
        let (path, _) = serve(
            &listener,
            r#"{"code":0,"data":{"list":[{"mid":"87"}],"total":1}}"#,
            || {},
        );
        assert!(path.starts_with("GET /x/relation/blacks?"));
        let response = json!({"code":0, "data":{
            "top_replies":[own], "replies":[{"rpid":68,"member":{"mid":"87"}}],
            "page":{"size":1, "count":2},
        }});
        let (path, _) = serve(&listener, &response.to_string(), || {});
        assert!(path.starts_with("GET /x/v2/reply/reply?"));
        assert!(path.contains("root=9007199254740995"));
    });
    let page = catalog.query(read(revision, None)).unwrap();
    assert_eq!(
        page["items"],
        json!([{
            "id":ROOT, "author":"自己", "ownUid":"10001", "message":"置顶", "likes":4,
            "replies":3, "vote":"like", "pinned":true,
            "avatar":"https://i0.hdslb.com/a.jpg@96w_96h_1c.webp", "created":1700000000,
        }])
    );
    assert_eq!(page["count"], 4);
    assert_eq!(page["hasMore"], true);
    assert_eq!(page["offset"], Value::Null);
    let replies = catalog.query(read(revision, Some(ROOT))).unwrap();
    assert_eq!(replies["items"], json!([]));
    assert_eq!(replies["hasMore"], true);
    server.join().unwrap();
}

#[test]
fn reply_emotes_preserve_text_and_only_include_used_cdn_sources() {
    let message = "嘿[笑][笑] [大] [坏] [长]";
    let content = json!({"message":message, "emote":{
        "[笑]":{"url":"//i0.hdslb.com/a.png?tracking", "webp_url":"https://example.org/b", "meta":{"size":99}},
        "[大]":{"webp_url":"//i1.hdslb.com/b.webp", "gif_url":"//i1.hdslb.com/b.webp", "url":"//i0.hdslb.com/b.png", "meta":{"size":2}},
        "[坏]":{"url":"https://example.org/b"},
        "[长]":{"url":format!("//i0.hdslb.com/{}", "x".repeat(2048))},
        "[无]":{"url":"//i0.hdslb.com/unused"},
        "":{"url":"//i0.hdslb.com/empty"}
    }});
    let item = comment(&json!({"content":content}), 1, false, None);
    assert_eq!(item["message"], message);
    let emotes = item["emotes"].as_array().unwrap();
    assert_eq!(emotes.len(), 2);
    assert!(emotes.contains(&json!({"text":"[笑]","url":"https://i0.hdslb.com/a.png","size":20})));
    assert!(emotes.contains(&json!({"text":"[大]","url":"https://i1.hdslb.com/b.webp","size":40,"fallback":["https://i0.hdslb.com/b.png"]})));
    let malformed = json!({"content":{"message":message,"emote":[]}});
    assert!(comment(&malformed, 1, false, None).get("emotes").is_none());
}

#[test]
fn reply_pictures_retain_order_and_only_use_bounded_cdn_thumbnails() {
    let mut pictures = vec![
        json!({"img_src":"//i0.hdslb.com/a.jpg?token=private"}),
        json!({"img_src":"https://i0.hdslb.com.example.org/b.jpg"}),
        json!({"img_src":null}),
    ];
    pictures.extend((0..10).map(|id| json!({"img_src":format!("//i2.hdslb.com/{id}.png")})));
    let item = comment(&json!({"content":{"pictures":pictures}}), 1, false, None);
    assert_eq!(item["pictures"].as_array().unwrap().len(), 9);
    assert_eq!(item["pictures"][0], "https://i0.hdslb.com/a.jpg@320w.webp");
    assert_eq!(item["pictures"][1], "https://i2.hdslb.com/0.png@320w.webp");
}

#[test]
fn untrusted_comment_metadata_is_omitted() {
    let item = comment(
        &json!({"member":{"avatar":"https://i0.hdslb.com.example.org/a.jpg"}, "ctime":-1}),
        1,
        false,
        None,
    );
    assert!(item["avatar"].is_null());
    assert!(item["created"].is_null());
}

#[test]
fn anonymous_cursor_is_opaque_and_end_or_self_loop_stops_reads() {
    let catalog = Catalog::default();
    let filter = catalog.author_filter(&None).unwrap();
    let read = Read {
        subject: Subject::Video(AID.into()),
        role_revision: None,
        page: 2,
        offset: "a\"b".into(),
        hot: true,
        root: None,
    };
    for (end, next, more) in [
        (false, "a\"b", false),
        (true, "c", false),
        (false, "c", true),
    ] {
        let data = json!({"replies":[{"rpid":CHILD, "mid":10001, "action":2}],
            "cursor":{"all_count":20, "is_end":end, "pagination_reply":{"next_offset":next}}});
        let page = comment_page(&data, &read, &filter, None).unwrap();
        assert_eq!(page["hasMore"], more);
        assert_eq!(page["items"][0]["vote"], "dislike");
        assert_eq!(page["items"][0]["ownUid"], Value::Null);
        assert_eq!(page["count"], 20);
    }
    assert!(comment_page(&json!({}), &read, &filter, None).is_err());
}

#[test]
fn sends_exact_parent_and_accepts_only_an_echo_for_the_current_thread_and_author() {
    let (catalog, listener, revision) = setup();
    let publish = json!({"kind":"publish", "root":ROOT, "parent":CHILD, "message":"  a + b  "});
    let server = thread::spawn(move || {
        for (parent, mid) in [(CHILD, 10001), (ROOT, 10001), (CHILD, 10002)] {
            let response = json!({"code":0, "data":{"reply":{
                "rpid":78, "oid":AID, "type":1, "root":ROOT, "parent":parent,
                "mid":mid, "member":{"uname":"作者"}, "content":{"message":"a + b"},
            }}});
            let (path, form) = serve(&listener, &response.to_string(), || {});
            assert!(path.starts_with("POST /x/v2/reply/add "));
            assert_eq!(
                form,
                format!(
                    "oid={AID}&type=1&csrf=sample-a&message=a+%2B+b&root={ROOT}&parent={CHILD}"
                )
            );
        }
    });
    for valid in [true, false, false] {
        let receipt = catalog.query(write(revision, publish.clone())).unwrap();
        assert_eq!(receipt["state"], "confirmed");
        assert_eq!(receipt["item"].is_object(), valid);
        if valid {
            assert_eq!(receipt["item"]["id"], "78");
        }
    }
    server.join().unwrap();
}

#[test]
fn archive_only_reflects_confirmed_replies_and_deletions() {
    let (catalog, listener, revision) = setup();
    let server = thread::spawn(move || {
        let response = json!({"code":0,"data":{"reply":{
            "rpid":CHILD,"oid":AID,"type":1,"mid":10001,"content":{"message":"收到"}
        }}});
        for body in [
            "broken",
            r#"{"code":-1}"#,
            r#"{"code":0}"#,
            &response.to_string(),
            "broken",
            r#"{"code":0}"#,
        ] {
            serve(&listener, body, || {});
        }
    });
    let saved = || {
        catalog
            .profile
            .as_ref()
            .unwrap()
            .command(
                serde_json::from_value(json!({"action":"savedReplies","roleRevision":revision}))
                    .unwrap(),
            )
            .unwrap()
    };
    let publish = json!({"kind":"publish","message":"收到"});
    let delete = json!({"kind":"delete","id":CHILD,"author":"10001"});
    for _ in 0..3 {
        catalog.query(write(revision, publish.clone())).unwrap();
        assert_eq!(saved(), json!([]));
    }
    catalog.query(write(revision, publish)).unwrap();
    let rows = saved();
    assert_eq!(rows[0]["id"], CHILD);
    assert_eq!(rows[0]["subject"], json!({"video":AID}));
    catalog.query(write(revision, delete.clone())).unwrap();
    assert_eq!(saved(), rows);
    catalog.query(write(revision, delete)).unwrap();
    assert_eq!(saved(), json!([]));
    server.join().unwrap();
}

#[test]
fn binds_votes_and_deletion_to_the_same_account_and_never_retries_an_uncertain_write() {
    let (catalog, listener, revision) = setup();
    let server = thread::spawn(move || {
        for (operation, suffix, response) in [
            ("action", "&action=1", r#"{"code":0}"#),
            ("hate", "&action=0", r#"{"code":-403}"#),
            ("del", "", "broken"),
        ] {
            let (path, form) = serve(&listener, response, || {});
            assert!(path.starts_with(&format!("POST /x/v2/reply/{operation} ")));
            assert_eq!(
                form,
                format!("oid={AID}&type=1&csrf=sample-a&rpid={CHILD}{suffix}")
            );
        }
    });
    for (request, state) in [
        (
            json!({"kind":"like","id":CHILD,"enabled":true}),
            "confirmed",
        ),
        (
            json!({"kind":"dislike","id":CHILD,"enabled":false}),
            "rejected",
        ),
        (
            json!({"kind":"delete","id":CHILD,"author":"10001"}),
            "unknown",
        ),
    ] {
        assert_eq!(
            catalog.query(write(revision, request)).unwrap()["state"],
            state
        );
    }
    server.join().unwrap();
    assert!(catalog.comment_writes.lock().unwrap().is_empty());
}

#[test]
fn rejects_invalid_targets_stale_accounts_and_overlapping_writes_before_http() {
    let (catalog, _listener, revision) = setup();
    for request in [
        json!({"kind":"publish", "root":ROOT, "message":"text"}),
        json!({"kind":"publish", "parent":CHILD, "message":"text"}),
        json!({"kind":"publish", "message":"   "}),
        json!({"kind":"like", "id":"0", "enabled":true}),
        json!({"kind":"delete", "id":CHILD, "author":"10002"}),
    ] {
        assert_eq!(
            catalog.query(write(revision, request)).unwrap()["state"],
            "rejected"
        );
    }
    let publish = json!({"kind":"publish", "message":"text"});
    assert!(catalog.query(write(revision + 1, publish.clone())).is_err());
    assert!(catalog.query(read(revision + 1, None)).is_err());
    let key = (revision, Subject::Video(AID.into()));
    catalog.comment_writes.lock().unwrap().insert(key.clone());
    assert!(
        catalog
            .query(read(revision, None))
            .unwrap_err()
            .contains("处理中")
    );
    assert_eq!(
        catalog.query(write(revision, publish)).unwrap()["state"],
        "rejected"
    );
    assert!(catalog.comment_writes.lock().unwrap().contains(&key));
}

#[test]
fn replacing_the_main_account_drops_in_flight_comment_pages_and_receipts() {
    for writing in [false, true] {
        let (catalog, listener, revision) = setup();
        let profile = catalog.profile.clone().unwrap();
        let server = thread::spawn(move || {
            serve(&listener, r#"{"code":0,"data":{"replies":[]}}"#, || {
                profile
                    .command(Command::Assign {
                        revision: 1,
                        role: Role::Main,
                        uid: Some("9007199254740999".into()),
                    })
                    .unwrap();
            })
        });
        let request = if writing {
            write(revision, json!({"kind":"publish", "message":"text"}))
        } else {
            read(revision, None)
        };
        assert!(catalog.query(request).unwrap_err().contains("变更"));
        server.join().unwrap();
        assert!(catalog.comment_writes.lock().unwrap().is_empty());
    }
}
