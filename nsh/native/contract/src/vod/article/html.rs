use super::{Body, Style};
use html5ever::tokenizer::{
    BufferQueue, CharacterTokens, EndTag, StartTag, TagToken, Token, TokenSink, TokenSinkResult,
    Tokenizer, states::Rawtext,
};

// Consume markup once. Only visible text and recognized images become blocks.
// No DOM, script engine, stylesheets or link navigation are needed by the reader.
#[derive(Default)]
struct Reader {
    body: Body,
    pending: String,
    style: Style,
    hidden: bool,
}

impl Reader {
    fn flush(&mut self) {
        self.body.text(&self.pending, self.style);
        self.pending.clear();
    }
}

impl TokenSink for Reader {
    type Handle = ();

    fn process_token(&mut self, token: Token, _: u64) -> TokenSinkResult<()> {
        if self.body.truncated {
            return TokenSinkResult::Continue;
        }
        match token {
            CharacterTokens(text) if !self.hidden => self.pending.push_str(&text),
            TagToken(tag) => {
                let name = &*tag.name;
                let start = tag.kind == StartTag;
                if self.hidden {
                    if tag.kind == EndTag {
                        self.hidden = false;
                    }
                } else if start
                    && matches!(
                        name,
                        "script" | "style" | "iframe" | "noscript" | "template" | "title"
                    )
                {
                    self.hidden = true;
                    return TokenSinkResult::RawData(Rawtext);
                } else if name == "img" && start {
                    let attr = |key: &str| {
                        tag.attrs
                            .iter()
                            .find(|a| &*a.name.local == key)
                            .map(|a| a.value.trim())
                            .filter(|s| !s.is_empty())
                    };
                    self.flush();
                    if let Some(url) = attr("data-src").or_else(|| attr("src")) {
                        let width = attr("data-width")
                            .or_else(|| attr("width"))
                            .and_then(|s| s.parse().ok());
                        let height = attr("data-height")
                            .or_else(|| attr("height"))
                            .and_then(|s| s.parse().ok());
                        self.body.image(url, width, height);
                    }
                } else if name == "br" {
                    self.pending.push('\n');
                } else if name == "hr" && start {
                    self.flush();
                    self.body.push(super::Block::Divider, 0);
                } else if matches!(name, "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "pre") {
                    self.flush();
                    self.style = if !start {
                        Style::Text
                    } else if name == "pre" {
                        Style::Code
                    } else {
                        Style::Heading
                    };
                } else if matches!(
                    name,
                    "p" | "section" | "div" | "blockquote" | "figure" | "figcaption" | "li" | "tr"
                ) {
                    self.flush();
                    if start && name == "li" {
                        self.pending.push_str("• ");
                    }
                }
            }
            _ => {}
        }
        TokenSinkResult::Continue
    }
}

pub(super) fn parse(content: &str) -> Body {
    let mut queue = BufferQueue::default();
    queue.push_back(content.into());
    let mut tokenizer = Tokenizer::new(Reader::default(), Default::default());
    let _ = tokenizer.feed(&mut queue);
    tokenizer.end();
    tokenizer.sink.flush();
    tokenizer.sink.body
}
