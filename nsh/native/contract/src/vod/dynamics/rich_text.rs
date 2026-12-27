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
                spans.push(Span {
                    text: combined[left..right].to_owned(),
                    mid,
                    topic_id,
                    address,
                });
            }
            if spans
                .iter()
                .any(|span| span.mid.is_some() || span.topic_id.is_some() || span.address.is_some())
            {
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
