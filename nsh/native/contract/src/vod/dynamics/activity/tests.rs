use super::*;
use crate::profile::{Command, tests::sample_profile};
use std::{net::TcpListener, thread};

const DYNAMIC: &str = "9007199254740999";
const USER: i64 = 9007199254740993;

fn person() -> ModuleAuthor {
    ModuleAuthor {
        mid: USER,
        published: "刚刚".into(),
        author: Some(UserInfo {
            name: " 测试 ".into(),
            face: "//i0.hdslb.com/face.jpg".into(),
            level: Some(6),
            senior_member: 1,
            sign: " 签名 ".into(),
            ..UserInfo::default()
        }),
    }
}

#[test]
fn likes_commit_the_last_raw_uid_and_recheck_the_reader_when_the_reply_arrives() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let catalog = Catalog {
        profile: Some(profile.clone()),
        app_origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    let revision = catalog.main_account().unwrap().0;
    let read = |role: Option<u32>| {
        let query = json!({
            "action":"dynamicActivity", "id":DYNAMIC, "kind":"likes",
            "page":2, "offset":"9007199254740992", "roleRevision":role
        });
        catalog.query(serde_json::from_value(query).unwrap())
    };
    let server = thread::spawn(move || {
        let path = "/bilibili.app.dynamic.v2.Dynamic/LikeList";
        let mut reply = Likes {
            list: vec![
                person(),
                ModuleAuthor {
                    mid: USER + 1,
                    ..person()
                },
            ],
            has_more: true,
            total: 40,
        };
        reply.list[1].author.as_mut().unwrap().mid = USER;
        let first = app_rpc::serve_read(&listener, path, true, &reply, || {});
        app_rpc::serve_read(&listener, path, true, &reply, || {
            profile
                .command(Command::Assign {
                    role: Role::Main,
                    uid: None,
                    revision: 1,
                })
                .unwrap();
        });
        LikeList::decode(first.as_slice()).unwrap()
    });
    assert!(read(None).is_err());
    let page = read(Some(revision)).unwrap();
    assert_eq!(page["total"], 40);
    assert_eq!(page["offset"], (USER + 1).to_string());
    assert_eq!(
        page["items"],
        json!([{
            "mid":USER.to_string(),"author":"测试","level":6,"senior":true,
            "sign":"签名","published":"刚刚","avatar":"https://i0.hdslb.com/face.jpg@96w_96h_1c.webp"
        }])
    );
    assert!(read(Some(revision)).is_err());
    let request = server.join().unwrap();
    assert_eq!(request.dynamic_id, DYNAMIC);
    assert_eq!((request.page, request.uid_offset), (2, USER - 1));
}

#[test]
fn guest_reposts_keep_their_own_ids_prefer_opus_and_stop_on_repeated_opaque_offsets() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = Catalog {
        app_origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    let cursor = "next/alice==";
    let server = thread::spawn(move || {
        let nodes = vec![
            TextNode {
                raw_text: "转发 ".into(),
                ..TextNode::default()
            },
            TextNode {
                emote: Some(Emote {
                    raw_text: Some(Word {
                        words: "[猫]".into(),
                    }),
                }),
                ..TextNode::default()
            },
            TextNode {
                link: Some(Link {
                    show_text: Some(Word {
                        words: "附图".into(),
                    }),
                    pictures: Some(Draw {
                        items: vec![
                            PictureSource {
                                src: "//i0.hdslb.com/test.png".into(),
                            },
                            PictureSource {
                                src: "https://example.com/ignored".into(),
                            },
                        ],
                    }),
                }),
                ..TextNode::default()
            },
        ];
        let modules = || {
            vec![
                Module {
                    author: Some(person()),
                    ..Module::default()
                },
                Module {
                    description: Some(ModuleDesc {
                        text: String::new(),
                        parts: vec![Description {
                            text: "旧版".into(),
                        }],
                    }),
                    ..Module::default()
                },
            ]
        };
        let reply = Reposts {
            list: vec![
                DynamicItem {
                    modules: modules(),
                    extend: Some(Extend {
                        id: "9007199254741001".into(),
                        summary: Some(OpusSummary {
                            summary: Some(Paragraph {
                                text: Some(TextParagraph { nodes }),
                            }),
                        }),
                    }),
                },
                DynamicItem {
                    modules: modules(),
                    extend: None,
                },
            ],
            offset: cursor.into(),
            has_more: true,
            total: 90,
        };
        let bytes = app_rpc::serve_read(
            &listener,
            "/bilibili.app.dynamic.v2.Dynamic/RepostList",
            false,
            &reply,
            || {},
        );
        RepostList::decode(bytes.as_slice()).unwrap()
    });
    let page = catalog
        .dynamic_activity(DYNAMIC, Activity::Reposts, 3, Some(cursor), None)
        .unwrap();
    assert_eq!(page["total"], 90);
    assert!(page["offset"].is_null());
    let row = &page["items"][0];
    assert_eq!(row["id"], "9007199254741001");
    assert_eq!(row["mid"], USER.to_string());
    assert_eq!(row["published"], "刚刚");
    assert_eq!(row["text"], "转发 [猫]附图");
    assert_eq!(
        row["pictures"],
        json!(["https://i0.hdslb.com/test.png@720w.webp"])
    );
    assert_eq!(page["items"][1]["text"], "旧版");
    assert!(page["items"][1]["id"].is_null());
    let request = server.join().unwrap();
    assert_eq!(request.dynamic_id, DYNAMIC);
    assert_eq!(request.offset, cursor);
    assert_eq!(request.repost_type, 1);
}

#[test]
fn invalid_activity_cursors_do_not_reach_the_gateway() {
    let catalog = Catalog::default();
    for (kind, page, offset) in [
        (Activity::Reposts, 1, Some("cursor")),
        (Activity::Reposts, 2, Some("bad\n")),
        (Activity::Reposts, 2, None),
        (Activity::Likes, 2, Some("0")),
        (Activity::Likes, 2, Some("9223372036854775808")),
        (Activity::Likes, 2, Some("12a")),
        (Activity::Likes, 101, Some("5")),
    ] {
        let error = catalog
            .dynamic_activity(DYNAMIC, kind, page, offset, None)
            .unwrap_err();
        assert!(error.contains("分页") || error.contains("页码"));
    }
    assert_eq!(
        catalog
            .dynamic_activity("0", Activity::Likes, 1, None, None)
            .unwrap_err(),
        "动态标识无效"
    );
}
