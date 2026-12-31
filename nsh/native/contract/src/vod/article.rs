use super::*;

mod collection;
mod html;
mod opus;
#[cfg(test)]
mod tests;

pub(super) fn cv_id(input: &str) -> Option<&str> {
    prefixed_id(input, "cv")
}

pub(super) fn rl_id(input: &str) -> Option<&str> {
    prefixed_id(input, "rl")
}

fn prefixed_id<'a>(input: &'a str, prefix: &str) -> Option<&'a str> {
    let (head, id) = input.split_at_checked(prefix.len())?;
    (head.eq_ignore_ascii_case(prefix) && crate::profile::valid_uid(id)).then_some(id)
}

// Only the article projection crosses the bridge. The reading view never
// receives the original HTML, arbitrary link destinations or interaction data.
#[derive(Serialize)]
pub(super) struct Page {
    article: Article,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Article {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    opus_subject: Option<replies::Subject>,
    title: String,
    author: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    mid: Option<String>,
    avatar: Option<String>,
    publish_time: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    collection: Option<collection::Link>,
    blocks: Vec<Block>,
    truncated: bool,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Block {
    Text { text: String },
    Heading { text: String },
    Code { text: String },
    Image { url: String, ratio: f64 },
    Divider,
}

#[derive(Clone, Copy, Default)]
enum Style {
    #[default]
    Text,
    Heading,
    Code,
}

const MAX_BLOCKS: usize = 1200;
const MAX_BYTES: usize = 256 * 1024;
const TEXT_CHUNK: usize = 4096;

#[derive(Default)]
struct Body {
    blocks: Vec<Block>,
    bytes: usize,
    truncated: bool,
}

impl Body {
    fn push(&mut self, block: Block, bytes: usize) {
        if self.truncated || self.blocks.len() >= MAX_BLOCKS || self.bytes + bytes > MAX_BYTES {
            self.truncated = true;
            return;
        }
        self.bytes += bytes;
        self.blocks.push(block);
    }

    fn text(&mut self, text: &str, style: Style) {
        let mut text = match style {
            Style::Code => text.trim_matches(['\n', '\r']),
            _ => text.trim(),
        };
        if text.trim().is_empty() {
            return;
        }
        // Bound individual text layouts as well as the size of the whole page.
        while !text.is_empty() && !self.truncated {
            let end = text.floor_char_boundary(TEXT_CHUNK);
            let chunk = text[..end].to_owned();
            let block = match style {
                Style::Text => Block::Text { text: chunk },
                Style::Heading => Block::Heading { text: chunk },
                Style::Code => Block::Code { text: chunk },
            };
            self.push(block, end);
            text = &text[end..];
        }
    }

    fn image(&mut self, source: &str, width: Option<f64>, height: Option<f64>) {
        if source.len() > 2048 || self.truncated {
            return;
        }
        let Some(url) = thumbnail(source, "1280w") else {
            return;
        };
        let ratio = match (width, height) {
            (Some(w), Some(h)) if w > 0.0 && h > 0.0 => (w / h).clamp(0.35, 4.0),
            _ => 1.5,
        };
        let bytes = url.len();
        self.push(Block::Image { url, ratio }, bytes);
    }

    fn picture(&mut self, picture: &Value) {
        if let Some(url) = picture["url"].as_str() {
            self.image(url, picture["width"].as_f64(), picture["height"].as_f64());
        }
    }

    fn paragraphs(&mut self, paragraphs: &Value) {
        for paragraph in paragraphs.as_array().into_iter().flatten() {
            self.paragraph(paragraph);
            if self.truncated {
                break;
            }
        }
    }

    fn paragraph(&mut self, paragraph: &Value) {
        if let Some(heading) = paragraph["heading"]["nodes"].as_array() {
            self.text(&words(heading), Style::Heading);
        } else if let Some(nodes) = paragraph["text"]["nodes"].as_array() {
            self.text(&words(nodes), Style::Text);
        } else if let Some(code) = paragraph["code"]["content"].as_str() {
            self.text(code, Style::Code);
        } else if let Some(pics) = paragraph["pic"]["pics"].as_array() {
            for picture in pics {
                self.picture(picture);
            }
        } else if paragraph["pic"].is_object() {
            self.picture(&paragraph["pic"]);
        } else if paragraph["line"].is_object() {
            self.push(Block::Divider, 0);
        } else if let Some(items) = nonempty(&paragraph["list"]["items"])
            .or_else(|| nonempty(&paragraph["list"]["children"]))
        {
            for item in items {
                let text = if let Some(nodes) = item["nodes"].as_array() {
                    words(nodes)
                } else {
                    item["children"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|p| p["text"]["nodes"].as_array())
                        .map(|nodes| words(nodes))
                        .collect::<Vec<_>>()
                        .join("\n")
                };
                if !text.trim().is_empty() {
                    self.text(&format!("• {text}"), Style::Text);
                }
            }
        } else if let Some(title) = paragraph["link_card"]["card"]["ugc"]["title"].as_str() {
            self.text(title, Style::Text);
        }
    }

    fn operations(&mut self, ops: &[Value]) {
        let mut text = String::new();
        for operation in ops {
            let insert = &operation["insert"];
            if let Some(words) = insert.as_str() {
                for line in words.split_inclusive('\n') {
                    text.push_str(line);
                    if line.ends_with('\n') {
                        self.text(&text, Style::Text);
                        text.clear();
                    }
                }
            } else {
                self.text(&text, Style::Text);
                text.clear();
                if let Some(source) = insert["image"].as_str() {
                    self.image(source, None, None);
                } else if let Some(title) = insert["video-card"]["title"].as_str() {
                    self.text(title, Style::Text);
                }
            }
            if self.truncated {
                break;
            }
        }
        self.text(&text, Style::Text);
    }
}

fn nonempty(value: &Value) -> Option<&Vec<Value>> {
    value.as_array().filter(|items| !items.is_empty())
}

fn words(nodes: &[Value]) -> String {
    nodes
        .iter()
        .filter_map(|node| {
            node["word"]["words"]
                .as_str()
                .or_else(|| {
                    node["rich"]["text"]
                        .as_str()
                        .filter(|text| !text.is_empty())
                })
                .or_else(|| node["rich"]["orig_text"].as_str())
                .or_else(|| node["formula"]["latex_content"].as_str())
        })
        .collect()
}

fn project(id: &str, data: &Value) -> Result<Page> {
    if !data["id"].is_null() && blacklist::uid(&data["id"]) != id.parse().ok() {
        return Err("文章与请求目标不符，请重试".into());
    }
    let mut body = Body::default();
    body.paragraphs(&data["opus"]["content"]["paragraphs"]);
    if body.blocks.is_empty() {
        if let Some(ops) = nonempty(&data["ops"]) {
            body.operations(ops);
        } else if data["type"].as_u64() != Some(3)
            && let Some(content) = data["content"].as_str()
        {
            body = html::parse(content);
        }
    }
    if body.blocks.is_empty() {
        return Err("暂时无法读取这篇专栏的正文".into());
    }
    let title = data["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(512).collect())
        .unwrap_or_else(|| format!("cv{id}"));
    let author = data["author"]["name"]
        .as_str()
        .unwrap_or_default()
        .chars()
        .take(100)
        .collect();
    Ok(Page {
        article: Article {
            id: id.to_owned(),
            opus_subject: None,
            title,
            author,
            mid: blacklist::uid(&data["author"]["mid"]).map(|id| id.to_string()),
            avatar: data["author"]["face"]
                .as_str()
                .and_then(|path| thumbnail(path, "96w_96h_1c")),
            publish_time: data["publish_time"].as_u64().filter(|&time| time > 0),
            collection: collection::link(&data["list"]),
            blocks: body.blocks,
            truncated: body.truncated,
        },
    })
}

impl Catalog {
    pub(super) fn article(&self, id: &str) -> Result<Page> {
        let session = self.role_account(Role::Main);
        self.article_for(id, &session)
    }

    fn article_for(&self, id: &str, session: &Option<RoleAccount>) -> Result<Page> {
        let data = self.signed_role(
            "/x/article/view",
            &[
                ("id", id),
                ("gaia_source", "main_web"),
                ("web_location", "333.976"),
            ],
            Role::Main,
            session,
        )?;
        let result = project(id, &data)?;
        self.check_role(Role::Main, role_revision(session))?;
        Ok(result)
    }
}
