use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::serve;
use serde_json::json;
use std::{net::TcpListener, thread};

fn blocks(data: Value) -> Value {
    serde_json::to_value(project("42", &data).unwrap()).unwrap()["article"]["blocks"].take()
}

#[test]
fn reads_supported_article_links_and_rejects_lookalikes_and_ambiguous_paths() {
    for input in [
        "cv42",
        "CV42",
        "https://www.bilibili.com/read/cv42/",
        "https://m.bilibili.com/read/cv42?from=share",
    ] {
        assert!(matches!(content_link(input), Ok(ContentLink::Article(id)) if id == "42"));
    }
    for input in [
        "cv0",
        "cv001",
        "cv18446744073709551616",
        "https://example.org/read/cv42",
        "https://www.bilibili.com/read/cv42/other",
        "https://www.bilibili.com/read/42",
        "https://bilibili.com/video/cv42",
    ] {
        assert!(content_link(input).is_err(), "{input}");
    }
    assert!(!crate::search_input::recordable("CV42"));
}

#[test]
fn article_detail_uses_main_and_drops_a_late_page_after_role_replacement() {
    for change in [false, true] {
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
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
        let server = thread::spawn(move || {
            let body = json!({"code":0,"data":{"id":9007199254740993_u64,"title":"标题","author":{"name":"作者","face":"//i0.hdslb.com/a.jpg"},
                "publish_time":1700000000,
                "content":"<p>正文</p>","extra":"private"}});
            serve(&listener, &body.to_string(), || {
                if change {
                    profile
                        .command(Command::Assign {
                            role: Role::Main,
                            uid: None,
                            revision: 2,
                        })
                        .unwrap();
                }
            })
            .0
        });
        let query = serde_json::from_value(json!({"action":"detail","input":"cv9007199254740993"}))
            .unwrap();
        let result = catalog.query(query);
        let path = server.join().unwrap();
        for part in [
            "GET /x/article/view?",
            "id=9007199254740993",
            "web_location=333.976",
            "gaia_source=main_web",
            "w_rid=",
        ] {
            assert!(path.contains(part));
        }
        if change {
            assert!(result.unwrap_err().contains("账号用途已变更"));
        } else {
            assert_eq!(
                result.unwrap(),
                json!({"article":{"id":"9007199254740993","title":"标题","author":"作者",
                "avatar":"https://i0.hdslb.com/a.jpg@96w_96h_1c.webp","publishTime":1700000000,
                "blocks":[{"kind":"text","text":"正文"}],"truncated":false}})
            );
        }
    }
}

#[test]
fn projects_structured_nodes_lists_and_images_once_without_untrusted_links() {
    let result = blocks(
        json!({"id":"42","content":"fallback", "opus":{"content":{"paragraphs":[
            {"heading":{"nodes":[{"word":{"words":"章节"}}]}},
            {"text":{"nodes":[{"word":{"words":"看 "}},{"rich":{"text":"链接","jump_url":"https://example.org"}},
                {"formula":{"latex_content":"x+1"}},{"rich":{"orig_text":"[赞]"}}]}},
            {"pic":{"pics":[{"url":"//i0.hdslb.com/a.jpg?t=123","width":800,"height":400},
                {"url":"https://example.org/not-allowed"}]}},
            {"code":{"content":"  print()\n"}}, {"line":{}},
            {"list":{"items":[],"children":[{"nodes":[{"word":{"words":"甲"}}]},
                {"children":[{"text":{"nodes":[{"word":{"words":"乙"}}]}}]}]}},
        ]}}}),
    );
    assert_eq!(
        result,
        json!([
            {"kind":"heading","text":"章节"}, {"kind":"text","text":"看 链接x+1[赞]"},
            {"kind":"image","url":"https://i0.hdslb.com/a.jpg@1280w.webp","ratio":2.0},
            {"kind":"code","text":"  print()"}, {"kind":"divider"},
            {"kind":"text","text":"• 甲"}, {"kind":"text","text":"• 乙"},
        ])
    );
}

#[test]
fn tokenizes_legacy_html_and_preserves_text_boundaries_entities_and_lazy_images() {
    let content = r#"<style>p {color:red}</style><h2>标题</h2><p>A &amp; <b>B</b><br>下一行</p>
        <script>hidden('<img src="//i0.hdslb.com/no.jpg">')</script><iframe>hidden</iframe>
        <figure><img data-src="//i1.hdslb.com/a.jpg?signature=ignored" src="data:," width="100" height="80"></figure>
        <img src="//other.example/hidden"><hr><pre>  x &lt; 3</pre><div>末段"#;
    assert_eq!(
        blocks(json!({"content":content})),
        json!([
            {"kind":"heading","text":"标题"}, {"kind":"text","text":"A & B\n下一行"},
            {"kind":"image","url":"https://i1.hdslb.com/a.jpg@1280w.webp","ratio":1.25},
            {"kind":"divider"}, {"kind":"code","text":"  x < 3"}, {"kind":"text","text":"末段"},
        ])
    );
}

#[test]
fn joins_split_ops_and_rejects_an_empty_or_mismatched_article() {
    let result = blocks(
        json!({"type":3,"ops":[{"insert":"开"},{"insert":"头\n第二行\n"},
        {"insert":{"image":"//i0.hdslb.com/a.jpg"}},{"insert":"结尾"}]}),
    );
    assert_eq!(result[0]["text"], "开头");
    assert_eq!(result[1]["text"], "第二行");
    assert_eq!(result[2]["kind"], "image");
    assert_eq!(result[3]["text"], "结尾");
    for invalid in [
        json!({"id":41,"content":"错误编号"}),
        json!({"type":3,"content":"{}"}),
        json!({"content":"<script>unreadable</script>"}),
        json!({}),
    ] {
        assert!(project("42", &invalid).is_err());
    }
}

#[test]
fn bounds_the_projection_and_keeps_multibyte_layout_chunks_intact() {
    let text = "字🙂".repeat(2000);
    let parts = blocks(json!({"content":text}));
    let mut combined = String::new();
    for part in parts.as_array().unwrap() {
        let chunk = part["text"].as_str().unwrap();
        assert!(chunk.len() <= TEXT_CHUNK);
        combined.push_str(chunk);
    }
    assert_eq!(combined, text);
    for content in ["<p>x</p>".repeat(MAX_BLOCKS + 1), "z".repeat(MAX_BYTES + 1)] {
        let page = project("42", &json!({"content":content})).unwrap();
        assert!(page.article.truncated);
        assert!(page.article.blocks.len() <= MAX_BLOCKS);
    }
}
