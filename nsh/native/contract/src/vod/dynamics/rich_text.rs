use super::*;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Span {
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    mid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    address: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    topic_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    emote: Option<Emote>,
}

#[derive(Serialize)]
struct Emote {
    url: String,
    size: u8,
}

fn emote(node: &Value) -> Option<Emote> {
    if node["type"] != "RICH_TEXT_NODE_TYPE_EMOJI" {
        return None;
    }
    let emoji = &node["emoji"];
    let url = ["webp_url", "gif_url", "icon_url"]
        .into_iter()
        .find_map(|key| {
            let path = emoji[key].as_str().filter(|path| path.len() <= 2048)?;
            image_source(path)
        })?;
    Some(Emote {
        url,
        size: if emoji["size"] == 2 { 40 } else { 20 },
    })
}

fn sources(body: &Value) -> [&Value; 2] {
    [&body["major"]["opus"]["summary"], &body["desc"]]
}

fn label(node: &Value, original: bool) -> &str {
    let fields = if original {
        ["orig_text", "text"]
    } else {
        ["text", "orig_text"]
    };
    fields
        .into_iter()
        .find_map(|field| node[field].as_str().filter(|value| !value.is_empty()))
        .unwrap_or_default()
}

pub(super) fn body_text(body: &Value) -> Option<String> {
    sources(body)
        .into_iter()
        .find_map(|source| nonempty_text(&source["text"]))
        .map(str::to_owned)
        .or_else(|| {
            sources(body).into_iter().find_map(|source| {
                let nodes = source["rich_text_nodes"].as_array()?;
                let text: String = nodes.iter().map(|node| label(node, true)).collect();
                let text = text.trim();
                (!text.is_empty()).then(|| text.to_owned())
            })
        })
}

fn address(node: &Value) -> Option<String> {
    if let Some(url) = nonempty_text(&node["jump_url"]) {
        let url = if url.starts_with("//") {
            format!("https:{url}")
        } else {
            url.to_owned()
        };
        content_link(&url).ok()?;
        return Some(url);
    }
    if node["type"] == "RICH_TEXT_NODE_TYPE_BV" {
        return node["rid"]
            .as_str()
            .filter(|id| valid_bvid(id))
            .map(str::to_owned);
    }
    None
}

// Timeline cards are buttons themselves. Only the detail exposes link targets.
pub(super) fn preview(body: &Value, text: &str) -> Vec<Span> {
    if !sources(body).iter().any(|source| {
        source["rich_text_nodes"].as_array().is_some_and(|nodes| {
            nodes
                .iter()
                .any(|node| node["type"] == "RICH_TEXT_NODE_TYPE_EMOJI")
        })
    }) {
        return Vec::new();
    }
    let mut result = spans(body, text);
    if !result.iter().any(|span| span.emote.is_some()) {
        return Vec::new();
    }
    for span in &mut result {
        span.mid = None;
        span.topic_id = None;
        span.address = None;
    }
    result
}

pub(super) fn spans(body: &Value, text: &str) -> Vec<Span> {
    for source in sources(body) {
        let Some(nodes) = source["rich_text_nodes"].as_array() else {
            continue;
        };
        // A summary can abbreviate the description. Never attach a target to a
        // substring guessed from repeated labels or to a different version.
        for original in [true, false] {
            let combined: String = nodes.iter().map(|node| label(node, original)).collect();
            if combined.trim() != text {
                continue;
            }
            let start = combined.len() - combined.trim_start().len();
            let end = start + text.len();
            let mut offset = 0;
            let mut spans = Vec::new();
            let mut images = 0;
            for node in nodes {
                let left = offset.max(start);
                offset += label(node, original).len();
                let right = offset.min(end);
                if left >= right {
                    continue;
                }
                let rid = || blacklist::uid(&node["rid"]).map(|id| id.to_string());
                let (mid, topic_id, address) = match node["type"].as_str() {
                    Some("RICH_TEXT_NODE_TYPE_AT") => (rid(), None, None),
                    Some("RICH_TEXT_NODE_TYPE_TOPIC") => (None, rid(), None),
                    _ => (None, None, address(node)),
                };
                let emote = if images < 128 { emote(node) } else { None };
                images += usize::from(emote.is_some());
                spans.push(Span {
                    emote,
                    text: combined[left..right].to_owned(),
                    mid,
                    topic_id,
                    address,
                });
            }
            if spans.iter().any(|span| {
                span.emote.is_some()
                    || span.mid.is_some()
                    || span.topic_id.is_some()
                    || span.address.is_some()
            }) {
                return spans;
            }
            break;
        }
    }
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attaches_only_matching_links_and_keeps_original_text_and_ids() {
        let item = json!({"id_str":"7", "modules":{"module_dynamic":{
            "major":{"opus":{"summary":{"text":" @甲 [笑]\n视频 原文 "}}},
            "desc":{"rich_text_nodes":[
                {"type":"RICH_TEXT_NODE_TYPE_AT","rid":"9007199254740999","text":" @甲"},
                {"type":"RICH_TEXT_NODE_TYPE_EMOJI","orig_text":" [笑]\n"},
                {"type":"RICH_TEXT_NODE_TYPE_BV","rid":"BV1xx411c7mD","text":"视频"},
                {"type":"RICH_TEXT_NODE_TYPE_WEB","jump_url":"//www.bilibili.com/read/cv42","text":" 原文 ","orig_text":" URL "}
            ]}
        }}, "orig":{"id_str":"6", "modules":{"module_collection":{"id":77},"module_dynamic":{
            "major":{"opus":{"summary":{"rich_text_nodes":[
                {"type":"RICH_TEXT_NODE_TYPE_WEB", "text":"视频", "jump_url":"https://www.bilibili.com/video/av99?p=3"},
                {"type":"RICH_TEXT_NODE_TYPE_AT", "text":"@乙", "rid":"0"},
                {"type":"RICH_TEXT_NODE_TYPE_WEB", "text":"地址", "jump_url":"https://www.bilibili.com.example/video/av99"},
                {"type":"RICH_TEXT_NODE_TYPE_TOPIC", "orig_text":"#话题#"}
            ]}}}
        }}}});
        let mut post = dynamic_post(&item, true).unwrap();
        assert!(post.spans.is_empty());
        post.attach_links(&item);
        let post = serde_json::to_value(post).unwrap();
        assert_eq!(post["text"], "@甲 [笑]\n视频 原文");
        assert_eq!(
            post["spans"],
            json!([
                {"text":"@甲","mid":"9007199254740999"}, {"text":" [笑]\n"},
                {"text":"视频","address":"BV1xx411c7mD"}, {"text":" 原文","address":"https://www.bilibili.com/read/cv42"}
            ])
        );
        assert_eq!(post["original"]["collectionId"], "77");
        assert_eq!(post["original"]["text"], "视频@乙地址#话题#");
        assert_eq!(
            post["original"]["spans"],
            json!([
                {"text":"视频","address":"https://www.bilibili.com/video/av99?p=3"},
                {"text":"@乙"},{"text":"地址"},{"text":"#话题#"}
            ])
        );
    }

    #[test]
    fn emotes_require_exact_text_and_allowed_sources_in_cards_and_details() {
        let body = json!({"desc":{"rich_text_nodes":[
            {"type":"RICH_TEXT_NODE_TYPE_AT","rid":"42","text":"@甲"},
            {"type":"RICH_TEXT_NODE_TYPE_EMOJI","orig_text":"[大]",
             "emoji":{"webp_url":"https://example.org/icon.webp","icon_url":"//i1.hdslb.com/a.png?q=1","size":2}},
            {"type":"RICH_TEXT_NODE_TYPE_EMOJI","text":"[坏]","emoji":{"icon_url":"https://example.org/icon.png"}}
        ]}});
        let text = "@甲[大][坏]";
        assert!(preview(&body, "[大]").is_empty());
        let card = serde_json::to_value(preview(&body, text)).unwrap();
        assert_eq!(card[0], json!({"text":"@甲"}));
        assert_eq!(
            card[1],
            json!({"text":"[大]","emote":{"url":"https://i1.hdslb.com/a.png","size":40}})
        );
        assert_eq!(card[2], json!({"text":"[坏]"}));
        let detail = serde_json::to_value(spans(&body, text)).unwrap();
        assert_eq!(detail[0]["mid"], "42");
        assert_eq!(detail[1], card[1]);
    }

    #[test]
    fn ignores_unmatched_and_invalid_targets() {
        let body = json!({"desc":{"rich_text_nodes":[
            {"type":"RICH_TEXT_NODE_TYPE_AT", "text":"@甲", "rid":"11"}
        ]}});
        assert!(spans(&body, "@甲…").is_empty());
        for url in [
            "https://foo@www.bilibili.com/video/av42",
            "javascript:alert(1)",
            "https://www.bilibili.com/video/av42?p=0",
        ] {
            let body = json!({"desc":{"rich_text_nodes":[{"text":"视频", "jump_url":url}]}});
            assert!(spans(&body, "视频").is_empty());
        }
    }
}
