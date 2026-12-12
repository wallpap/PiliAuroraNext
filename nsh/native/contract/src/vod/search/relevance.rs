//! Page-local ranking and title rules shared by the two preview hosts. Keep the
//! wire keyword separate from the original expression shown by the search box.
use super::*;

#[derive(Default)]
pub(super) struct Expression {
    pub keyword: String,
    required: Vec<String>,
    excluded: Vec<String>,
}

// A quote is special only when it encloses a whole token. Unbalanced quotes,
// hyphens inside words and punctuation such as C++ must survive submission.
fn quoted(text: &str) -> Option<(&str, &str)> {
    let (body, end) = if let Some(body) = text.strip_prefix('"') {
        (body, '"')
    } else {
        (text.strip_prefix('“')?, '”')
    };
    let (phrase, rest) = body.split_once(end)?;
    if phrase.contains(['\r', '\n']) || (!rest.is_empty() && !rest.starts_with(char::is_whitespace))
    {
        return None;
    }
    Some((phrase.trim(), rest))
}

impl Expression {
    pub fn parse(input: &str) -> Self {
        let mut result = Self::default();
        let mut positive = Vec::new();
        let mut rest = input.trim_start();
        while !rest.is_empty() {
            let negative = rest.strip_prefix(['-', '－']);
            if let Some((phrase, next)) = quoted(negative.unwrap_or(rest))
                && phrase.contains(char::is_alphanumeric)
            {
                if negative.is_some() {
                    result.excluded.push(pattern(phrase));
                } else {
                    result.required.push(pattern(phrase));
                    positive.push(phrase);
                }
                rest = next.trim_start();
            } else {
                let (token, next) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
                if let Some(term) = token.strip_prefix(['-', '－'])
                    && term.starts_with(char::is_alphanumeric)
                {
                    result.excluded.push(pattern(term));
                } else {
                    positive.push(token);
                }
                rest = next.trim_start();
            }
        }
        if (result.required.is_empty() && result.excluded.is_empty())
            || !positive.iter().any(|s| s.contains(char::is_alphanumeric))
        {
            // An all-negative input is a literal search, not a request for everything.
            return Self {
                keyword: input.to_owned(),
                ..Self::default()
            };
        }
        result.keyword = positive.join(" ");
        result
    }

    pub fn order<'a>(&self, entries: &'a [Value], title_only: bool, rank: bool) -> Vec<&'a Value> {
        let plain = !rank && !title_only && self.required.is_empty() && self.excluded.is_empty();
        let terms = Terms::new(&self.keyword);
        let mut rows = Vec::new();
        for entry in entries {
            if is_ad(entry) {
                continue;
            }
            let priority = if plain || terms.words.is_empty() {
                0
            } else {
                let Some(title) = entry["title"].as_str() else {
                    continue;
                };
                let title = match_text(&strip_highlights(title));
                if !self.required.iter().all(|p| title.contains(p))
                    || self.excluded.iter().any(|p| title.contains(p))
                {
                    continue;
                }
                let hits = terms.hits(&title);
                if title_only && hits != terms.words.len() {
                    continue;
                }
                if rank {
                    terms.priority(&title, hits, entry)
                } else {
                    0
                }
            };
            rows.push((priority, entry));
        }
        if rank {
            rows.sort_by_key(|(priority, _)| *priority);
        }
        rows.into_iter().map(|(_, entry)| entry).collect()
    }
}

pub(super) fn is_ad(entry: &Value) -> bool {
    let Some(kind) = entry["type"].as_str() else {
        return false;
    };
    kind.strip_prefix("picture_ad_")
        .or_else(|| kind.strip_prefix("video_ad_"))
        .is_some_and(|suffix| !suffix.is_empty() && suffix.bytes().all(|b| b.is_ascii_digit()))
}

fn han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}' | '\u{f900}'..='\u{faff}'
        | '\u{20000}'..='\u{2fa1f}' | '\u{30000}'..='\u{3347f}' | '〇')
}

// Separate Han runs from alphabetic/numeric words. Decimal components and
// language suffixes belong to the word: 1.2 != 1.20, C != C++ != C#.
fn words(text: &str) -> Vec<String> {
    let folded = text
        .chars()
        .map(|c| match c {
            '！'..='～' => char::from_u32(c as u32 - 0xfee0).unwrap(),
            _ => c,
        })
        .collect::<String>()
        .to_lowercase();
    let mut chars = folded.chars().peekable();
    let mut result = Vec::new();
    while let Some(first) = chars.next() {
        if !first.is_alphanumeric() {
            continue;
        }
        let mut word = String::from(first);
        while let Some(c) = chars.next_if(|&c| c.is_alphanumeric() && han(c) == han(first)) {
            word.push(c);
        }
        if !han(first) {
            while chars.peek() == Some(&'.')
                && chars.clone().nth(1).is_some_and(|c| c.is_ascii_digit())
            {
                word.push(chars.next().unwrap());
                while let Some(c) = chars.next_if(char::is_ascii_digit) {
                    word.push(c);
                }
            }
            while let Some(c) = chars.next_if(|c| matches!(c, '+' | '#')) {
                word.push(c);
            }
        }
        result.push(word);
    }
    result
}

fn join(words: &[String]) -> String {
    let mut text = String::new();
    for word in words {
        if !text.is_empty() && !(text.ends_with(han) && word.starts_with(han)) {
            text.push(' ');
        }
        text.push_str(word);
    }
    text
}

fn match_text(text: &str) -> String {
    format!(" {} ", join(&words(text)))
}

fn bounded(text: &str) -> String {
    let left = if text.starts_with(han) { "" } else { " " };
    let right = if text.ends_with(han) { "" } else { " " };
    format!("{left}{text}{right}")
}

fn pattern(text: &str) -> String {
    bounded(&join(&words(text)))
}

struct Terms {
    words: HashSet<String>,
    phrase: String,
    pairs: HashSet<String>,
}

impl Terms {
    fn new(keyword: &str) -> Self {
        let words = words(keyword);
        let mut pairs = HashSet::new();
        for word in words.iter().filter(|s| s.starts_with(han)) {
            for (a, b) in word.chars().zip(word.chars().skip(1)) {
                pairs.insert(format!("{a}{b}"));
            }
        }
        Self {
            words: words.iter().map(|s| bounded(s)).collect(),
            phrase: bounded(&join(&words)),
            pairs,
        }
    }

    fn hits(&self, text: &str) -> usize {
        self.words
            .iter()
            .filter(|word| text.contains(word.as_str()))
            .count()
    }

    fn priority(&self, title: &str, hits: usize, entry: &Value) -> usize {
        if hits == self.words.len() {
            if title.trim() == self.phrase.trim() {
                return 0;
            }
            if title.contains(&self.phrase) {
                return 1;
            }
            return 2;
        }
        for field in ["tag", "description"] {
            if let Some(value) = entry[field].as_str()
                && self.hits(&match_text(&strip_highlights(value))) == self.words.len()
            {
                return 3;
            }
        }
        // Partial Han matches tie; favor wider coverage only with word-boundary evidence.
        let coverage = if hits == 0 {
            usize::from(
                self.pairs
                    .iter()
                    .filter(|pair| title.contains(pair.as_str()))
                    .nth(1)
                    .is_some(),
            )
        } else if self
            .words
            .iter()
            .any(|term| term.starts_with(' ') && title.contains(term))
        {
            hits
        } else {
            1
        };
        4 + self.words.len() - coverage
    }
}
