use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::{serve, serve_from};
use serde_json::json;
use std::{net::TcpListener, thread};

const ID: &str = "1234567890123456789";
const ADDRESS: &str = "https://www.bilibili.com/opus/1234567890123456789";

fn fixture() -> Value {
    json!({
        "id_str": ID, "basic": {"comment_type": 11, "comment_id_str": "9007199254740993"},
        "modules":[
            {"module_author":{"mid":42,"name":"旅人","pub_ts":1700000000}},
            {"module_title":{"text":"山中"}},
            {"module_top":{"display":{"album":{"pics":[{"url":"//i0.hdslb.com/a.jpg","width":200,"height":100}]}}}},
            {"module_content":{"paragraphs":[
                {"text":{"nodes":[{"word":{"words":"长文".repeat(300)}},{"rich":{"text":"结尾","jump_url":"private"}}]}},
                {"pic":{"pics":[{"url":"//example.org/private.jpg"},{"url":"//i0.hdslb.com/b.jpg"}]}}
            ]}}
        ]
    })
}

#[test]
fn opus_links_project_the_full_post_with_its_actual_discussion() {
    for url in [
        ADDRESS,
        "https://m.bilibili.com/opus/1234567890123456789/?from=share",
    ] {
        assert!(matches!(content_link(url), Ok(ContentLink::Opus(id)) if id == ID));
    }
    for url in [
        "https://www.bilibili.com/opus/0",
        "https://example.org/opus/1",
        "https://www.bilibili.com/opus/1/edit",
        "https://bilibili.com/opus/cv42",
    ] {
        assert!(content_link(url).is_err());
    }
    let page = serde_json::to_value(project_opus(ID, &fixture()).unwrap()).unwrap();
    let article = &page["article"];
    assert_eq!(article["id"], ID);
    assert_eq!(article["opusSubject"], json!({"draw":"9007199254740993"}));
    assert_eq!(article["title"], "山中");
    assert_eq!(article["mid"], "42");
    assert_eq!(article["publishTime"], 1700000000);
    let blocks = &article["blocks"];
    assert_eq!(blocks.as_array().unwrap().len(), 3);
    assert_eq!(blocks[0]["ratio"], 2.0);
    assert_eq!(blocks[1]["text"], "长文".repeat(300) + "结尾");
    assert_eq!(blocks[2]["kind"], "image");
    assert!(!page.to_string().contains("private"));
}

#[test]
fn rejects_unrelated_blocked_or_unaddressable_opus_content() {
    let mut data = fixture();
    assert!(project_opus("1", &data).is_err());
    data["modules"][0]["module_blocked"] = json!({"title":"内容不可用"});
    assert!(project_opus(ID, &data).is_err());
    let mut data = fixture();
    data["basic"]["comment_type"] = json!(0);
    assert!(project_opus(ID, &data).is_err());
    data["basic"]["comment_type"] = json!(17);
    data["modules"] = json!([]);
    assert!(project_opus(ID, &data).is_err());
}

#[test]
fn preserves_the_main_reader_for_article_fallback_and_stops_after_an_account_change() {
    for change in [false, true] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
        let server = thread::spawn(move || {
            let (path, _) = serve_from(
                &listener,
                "sample-a",
                Some(ADDRESS),
                r#"{"code":0,"data":{"fallback":{"id":"42"}}}"#,
                || {
                    if change {
                        profile
                            .command(Command::Assign {
                                role: Role::Main,
                                uid: None,
                                revision: 1,
                            })
                            .unwrap();
                    }
                },
            );
            assert!(path.starts_with("GET /x/polymer/web-dynamic/v1/opus/detail?"));
            assert!(path.contains("features=htmlNewStyle") && path.contains(&format!("id={ID}")));
            if !change {
                let (path, _) = serve(
                    &listener,
                    r#"{"code":0,"data":{"id":42,"content":"正文"}}"#,
                    || {},
                );
                assert!(path.starts_with("GET /x/article/view?") && path.contains("id=42"));
            }
        });
        let result = catalog.detail(ADDRESS);
        server.join().unwrap();
        if change {
            assert!(result.unwrap_err().contains("账号用途已变更"));
        } else {
            let page = result.unwrap();
            assert_eq!(page["article"]["id"], "42");
            assert!(page["article"].get("opusSubject").is_none());
        }
    }
}
