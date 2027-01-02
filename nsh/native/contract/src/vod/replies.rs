use serde_json::json;

use super::{filtering::AuthorFilter, library::MutationError, *};

pub(crate) mod archive;
#[cfg(test)]
mod tests;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Read {
    subject: Subject,
    role_revision: Option<u32>,
    page: u32,
    offset: String,
    hot: bool,
    root: Option<String>,
}

#[derive(Clone, Deserialize, Serialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Subject {
    Video(String),
    Article(String),
    Draw(String),
    Audio(String),
    Dynamic(String),
    Match(String),
    Course(String),
    Music(String),
}

impl Subject {
    pub(super) fn fields(&self) -> Result<(&str, &'static str)> {
        let (oid, kind) = match self {
            Self::Video(id) => (id, "1"),
            Self::Article(id) => (id, "12"),
            Self::Draw(id) => (id, "11"),
            Self::Audio(id) => (id, "14"),
            Self::Dynamic(id) => (id, "17"),
            Self::Match(id) => (id, "27"),
            Self::Course(id) => (id, "33"),
            Self::Music(id) => (id, "47"),
        };
        // Require a canonical ID so aliases cannot bypass the pending write.
        if !crate::profile::valid_uid(oid) {
            return Err("评论目标无效".into());
        }
        Ok((oid, kind))
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Change {
    Publish {
        root: Option<String>,
        parent: Option<String>,
        message: String,
    },
    Like {
        id: String,
        enabled: bool,
    },
    Dislike {
        id: String,
        enabled: bool,
    },
    Delete {
        id: String,
        author: String,
    },
}

impl Catalog {
    pub(super) fn comments(&self, read: Read) -> Result<Value> {
        let (oid, kind) = read.subject.fields()?;
        if let Some(root) = &read.root {
            check_reply(root)?;
        }
        valid_page(read.page)?;
        let numbered = read.role_revision.is_some() || read.root.is_some();
        if read.offset.len() > 4096
            || (!read.offset.is_empty() && (numbered || read.page == 1))
            || (!numbered && read.page > 1 && read.offset.is_empty())
        {
            return Err("评论游标无效".into());
        }
        let scope = self
            .profile
            .as_ref()
            .map(|p| p.discovery_account())
            .transpose()?;
        let main = scope.as_ref().map(|s| &s.main);
        let account = main.and_then(|s| s.credentials.as_deref());
        if main.filter(|_| account.is_some()).map(|s| s.revision) != read.role_revision {
            return Err("主账号已变更，请刷新评论".into());
        }
        let fetch = || self.fetch_comments(&read, account, oid, kind);
        let data = match read.role_revision {
            Some(revision) => with_access(
                &self.comment_writes,
                (revision, read.subject.clone()),
                false,
                fetch,
            ),
            None => fetch(),
        }?;
        let filter = self.author_filter(&scope)?;
        let page = comment_page(&data, &read, &filter, account.map(Credentials::uid))?;
        self.check_discovery_account(&scope)?;
        Ok(page)
    }

    fn fetch_comments(
        &self,
        read: &Read,
        account: Option<&Credentials>,
        oid: &str,
        kind: &str,
    ) -> Result<Value> {
        let page = read.page.to_string();
        let mut parameters = vec![("oid", oid), ("type", kind)];
        let pagination;
        let path = if let Some(root) = &read.root {
            parameters.extend([("root", root.as_str()), ("pn", &page), ("sort", "1")]);
            if let Some(csrf) = account.and_then(Credentials::csrf) {
                parameters.push(("csrf", csrf));
            }
            "/x/v2/reply/reply"
        } else if account.is_some() {
            parameters.extend([
                ("pn", page.as_str()),
                ("ps", "20"),
                ("sort", if read.hot { "1" } else { "0" }),
            ]);
            "/x/v2/reply"
        } else {
            pagination = json!({ "offset": read.offset }).to_string();
            parameters.extend([
                ("mode", if read.hot { "3" } else { "2" }),
                ("pagination_str", &pagination),
            ]);
            "/x/v2/reply/main"
        };
        self.get_data_for(path, &parameters, account)
    }

    pub(super) fn comment_write(
        &self,
        subject: &Subject,
        revision: u32,
        change: Change,
    ) -> Result<Value> {
        let (oid, kind) = subject.fields()?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新评论".into());
        }
        let result = with_access(
            &self.comment_writes,
            (revision, subject.clone()),
            true,
            || {
                let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
                let mut fields = vec![("oid", oid), ("type", kind), ("csrf", csrf)];
                let path = match &change {
                    Change::Publish {
                        root,
                        parent,
                        message,
                    } => {
                        let message = message.trim();
                        if message.is_empty() || message.chars().count() > 1000 {
                            return Err("请输入 1 至 1000 个字符的评论".into());
                        }
                        fields.push(("message", message));
                        match (root, parent) {
                            (None, None) => {}
                            (Some(root), Some(parent))
                                if positive_id(root) && positive_id(parent) =>
                            {
                                fields
                                    .extend([("root", root.as_str()), ("parent", parent.as_str())]);
                            }
                            _ => return Err("回复目标无效".into()),
                        }
                        "/x/v2/reply/add"
                    }
                    Change::Like { id, enabled } | Change::Dislike { id, enabled } => {
                        check_reply(id)?;
                        fields.extend([
                            ("rpid", id.as_str()),
                            ("action", if *enabled { "1" } else { "0" }),
                        ]);
                        if matches!(change, Change::Like { .. }) {
                            "/x/v2/reply/action"
                        } else {
                            "/x/v2/reply/hate"
                        }
                    }
                    Change::Delete { id, author } => {
                        check_reply(id)?;
                        if author != account.uid() {
                            return Err("只能删除自己的评论".into());
                        }
                        fields.push(("rpid", id));
                        "/x/v2/reply/del"
                    }
                };
                self.check_role(Role::Main, Some(revision))?;
                match self.post_data_for(path, &fields, &account) {
                    Ok(data) => {
                        let item =
                            published_item(&change, oid, kind, &data["reply"], account.uid());
                        // Local storage failures must never turn a confirmed POST into a retry.
                        let mut receipt = json!({"state":"confirmed", "item":item});
                        if let Some(profile) = &self.profile {
                            let saved = match (&change, item) {
                                (Change::Publish { root, parent, .. }, Some(mut row)) => {
                                    row["subject"] = json!(subject);
                                    if let Some(root) = root {
                                        row["root"] = json!(root);
                                        row["parent"] = json!(parent);
                                    }
                                    profile.record_reply(revision, row)
                                }
                                (Change::Delete { id, .. }, _) => profile
                                    .command(crate::profile::Command::SavedReplies {
                                        role_revision: revision,
                                        remove: Some(id.clone()),
                                        clear: false,
                                    })
                                    .map(|_| ()),
                                _ => Ok(()),
                            };
                            if saved.is_err() {
                                receipt["archiveError"] = json!("本机评论记录更新失败");
                            }
                        }
                        Ok(receipt)
                    }
                    Err(MutationError::Rejected(message)) => Err(message),
                    Err(MutationError::Unknown) => Ok(json!({"state":"unknown"})),
                }
            },
        );
        self.check_role(Role::Main, Some(revision))?;
        Ok(result.unwrap_or_else(|message| json!({"state":"rejected", "message":message})))
    }
}

fn comment_page(
    data: &Value,
    read: &Read,
    filter: &AuthorFilter<'_>,
    owner: Option<&str>,
) -> Result<Value> {
    let list = match data.get("replies") {
        Some(Value::Array(list)) => list.as_slice(),
        Some(Value::Null) => &[][..],
        _ => return Err("评论响应缺少列表".into()),
    };
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    let mut push = |reply: &Value, pinned| {
        if filter.contains(&reply["mid"]) || filter.contains(&reply["member"]["mid"]) {
            return;
        }
        if let Some(id) = id(&reply["rpid"])
            && seen.insert(id)
        {
            items.push(comment(reply, id, pinned, owner));
        }
    };
    if read.page == 1 && read.root.is_none() {
        let pinned = data["top_replies"].as_array().into_iter().flatten().chain([
            &data["top"]["upper"],
            &data["top"]["admin"],
            &data["top"]["vote"],
        ]);
        for value in pinned {
            push(value, true);
        }
    }
    for value in list {
        push(value, false);
    }
    // The raw page boundary belongs to the server, even if no row survives filtering.
    let count = data["page"]["count"]
        .as_u64()
        .or_else(|| data["cursor"]["all_count"].as_u64());
    let numbered = read.root.is_some() || owner.is_some();
    let next = data["cursor"]["pagination_reply"]["next_offset"]
        .as_str()
        .filter(|next| {
            !numbered
                && !next.is_empty()
                && *next != read.offset
                && next.len() <= 4096
                && data["cursor"]["is_end"].as_bool() != Some(true)
        });
    let more = if numbered {
        let size = data["page"]["size"].as_u64().unwrap_or(20);
        !list.is_empty()
            && size > 0
            && count.map_or(list.len() as u64 >= size, |count| {
                u64::from(read.page).saturating_mul(size) < count
            })
    } else {
        next.is_some()
    };
    Ok(json!({"items":items, "count":count, "offset":next, "hasMore":more && read.page < 100}))
}

fn check_reply(reply: &str) -> Result<()> {
    if !positive_id(reply) {
        return Err("评论目标无效".into());
    }
    Ok(())
}

fn id(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_str()?.parse().ok())
        .filter(|&id| id > 0)
}

fn comment_emotes(content: &Value, message: &str) -> Vec<Value> {
    let Some(entries) = content["emote"].as_object() else {
        return vec![];
    };
    entries
        .iter()
        .filter_map(|(text, entry)| {
            if text.trim().is_empty() || text.len() > 128 || !message.contains(text) {
                return None;
            }
            let mut sources = Vec::new();
            for key in ["webp_url", "gif_url", "url"] {
                if let Some(url) = entry[key]
                    .as_str()
                    .filter(|path| path.len() <= 2048)
                    .and_then(image_source)
                    && !sources.contains(&url)
                {
                    sources.push(url);
                }
            }
            let (url, fallback) = sources.split_first()?;
            let size = if entry["meta"]["size"] == 2 { 40 } else { 20 };
            let mut emote = json!({ "text": text, "url": url, "size": size });
            if !fallback.is_empty() {
                emote["fallback"] = json!(fallback);
            }
            Some(emote)
        })
        .take(64)
        .collect()
}

fn comment(reply: &Value, id: u64, pinned: bool, owner: Option<&str>) -> Value {
    let author_id =
        blacklist::uid(&reply["mid"]).or_else(|| blacklist::uid(&reply["member"]["mid"]));
    let mine = owner.filter(|uid| uid.parse::<u64>().ok() == author_id);
    let pictures: Vec<_> = reply["content"]["pictures"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|picture| {
            picture["img_src"]
                .as_str()
                .filter(|url| url.len() <= 2048)
                .and_then(|url| thumbnail(url, "320w"))
        })
        .take(9)
        .collect();
    let message = reply["content"]["message"].as_str().unwrap_or_default();
    let emotes = comment_emotes(&reply["content"], message);
    let mut result = json!({
        "id": id.to_string(),
        "author": reply["member"]["uname"].as_str().unwrap_or("用户"),
        "avatar": reply["member"]["avatar"].as_str().and_then(|path| thumbnail(path, "96w_96h_1c")),
        "created": reply["ctime"].as_u64().filter(|&t| t > 0 && t < 253_402_300_800),
        "message": message,
        "likes": reply["like"].as_u64().unwrap_or_default(),
        "replies": reply["rcount"].as_u64().unwrap_or_default(),
        "pinned": pinned,
        "ownUid": mine,
        "vote": match reply["action"].as_u64() { Some(1) => "like", Some(2) => "dislike", _ => "none" },
    });
    if !emotes.is_empty() {
        result["emotes"] = Value::Array(emotes);
    }
    if !pictures.is_empty() {
        result["pictures"] = json!(pictures);
    }
    result
}

// A successful POST stays successful when the optional echo cannot be trusted.
fn published_item(
    change: &Change,
    oid: &str,
    kind: &str,
    reply: &Value,
    owner: &str,
) -> Option<Value> {
    let Change::Publish { root, parent, .. } = change else {
        return None;
    };
    let matches = |value: &Value, wanted: Option<&str>| match wanted {
        Some(expected) => id(value).is_some_and(|actual| expected.parse() == Ok(actual)),
        None => value.is_null() || value.as_u64() == Some(0) || value.as_str() == Some("0"),
    };
    if !matches(&reply["oid"], Some(oid))
        || !matches(&reply["type"], Some(kind))
        || !matches(&reply["root"], root.as_deref())
        || !matches(&reply["parent"], parent.as_deref())
        || reply["content"]["message"].as_str().is_none()
    {
        return None;
    }
    let item = comment(reply, id(&reply["rpid"])?, false, Some(owner));
    (item["ownUid"] == owner).then_some(item)
}
