use super::*;

impl Catalog {
    pub(in crate::vod) fn dynamic_mentions(&self, keyword: &str, revision: u32) -> Result<Value> {
        let account = self.dynamics_account(revision)?;
        let keyword = keyword.trim();
        if keyword.chars().count() > 120 || keyword.chars().any(char::is_control) {
            return Err("动态提及搜索词无效".into());
        }
        let mut query = vec![("web_location", "333.1365")];
        if !keyword.is_empty() {
            query.push(("keyword", keyword));
        }
        let result = self.get_data_for(
            "/x/polymer/web-dynamic/v1/mention/search",
            &query,
            Some(&account),
        );
        self.check_role(Role::Main, Some(revision))?;
        let data = result?;
        let groups: Vec<_> = data["groups"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(mention_group)
            .collect();
        Ok(json!({"groups": groups}))
    }
}

fn mention_group(group: &Value) -> Option<Value> {
    let mut seen = std::collections::HashSet::new();
    let items: Vec<_> = group["items"]
        .as_array()?
        .iter()
        .filter_map(|item| {
            let mid = blacklist::uid(&item["uid"])?;
            let name = nonempty_text(&item["name"])?;
            if name.chars().any(char::is_control) || !seen.insert(mid) {
                return None;
            }
            let avatar = item["face"]
                .as_str()
                .and_then(|url| thumbnail(url, "96w_96h_1c"));
            Some(json!({
                "mid": mid.to_string(), "name": name,
                "avatar": avatar, "fans": item["fans"].as_u64(),
            }))
        })
        .collect();
    let name = nonempty_text(&group["group_name"]).unwrap_or_default();
    (!items.is_empty()).then(|| json!({"name": name, "items": items}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Mention {
    // NSH Input selections and JS string indices count UTF-16 code units.
    start: usize,
    name: String,
    mid: String,
}

fn plain(text: &str) -> Value {
    json!({ "raw_text": text, "type": 1, "biz_id": "" })
}

pub(super) fn contents(
    message: &str,
    mentions: &[Mention],
    vote: Option<&vote::VoteLink>,
) -> Result<Vec<Value>> {
    const INVALID: &str = "动态正文已变更，请重新选择提及或投票";
    let mut tokens = Vec::with_capacity(mentions.len() + usize::from(vote.is_some()));
    for mention in mentions {
        if !crate::profile::valid_uid(&mention.mid)
            || mention.name.trim().is_empty()
            || mention.name.chars().any(char::is_control)
        {
            return Err(INVALID.into());
        }
        tokens.push((mention.start, format!("@{}", mention.name), 2, &mention.mid));
    }
    if let Some(vote) = vote {
        vote.validate()?;
        let index = tokens.partition_point(|(start, ..)| *start < vote.start);
        tokens.insert(index, (vote.start, vote.title.clone(), 4, &vote.id));
    }
    let mut result = Vec::new();
    let mut remaining = message;
    let mut offset = 0;
    for (start, token, kind, id) in tokens {
        let mut chars = remaining.chars();
        while offset < start {
            offset += chars.next().ok_or(INVALID)?.len_utf16();
        }
        if offset != start {
            return Err(INVALID.into());
        }
        let before = &remaining[..remaining.len() - chars.as_str().len()];
        if !before.is_empty() {
            result.push(plain(before));
        }
        remaining = chars.as_str().strip_prefix(&token).ok_or(INVALID)?;
        offset += token.encode_utf16().count();
        result.push(json!({ "raw_text": token, "type": kind, "biz_id": id }));
    }
    if !remaining.is_empty() || result.is_empty() {
        result.push(plain(remaining));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::serve;
    use std::{net::TcpListener, thread};

    #[test]
    fn mention_lookup_preserves_groups_and_ids_and_rejects_stale_accounts() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let revision = profile.role_account(Role::Main).unwrap().revision;
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":{"groups":[
                {"group_name":"常用", "items":[
                    {"uid":"9007199254740993","name":"月","fans":42,"face":"//i0.hdslb.com/a.jpg"},
                    {"uid":9007199254740993u64,"name":"重复"},
                    {"uid":"0","name":"零"}, {"uid":"01","name":"前缀"},
                    {"uid":"18446744073709551616","name":"越界"},
                    {"uid":3,"name":" "}, {"uid":4,"name":"a\nb"}
                ]},
                {"items":[]},
                {"group_name":"其他", "items":[{"uid":u64::MAX,"name":"星","face":"https://example.com/x"}]}
            ]}}).to_string();
            let (path, _) = serve(&listener, &response, || {});
            assert!(path.starts_with(
                "GET /x/polymer/web-dynamic/v1/mention/search?web_location=333.1365 "
            ));
            let (path, _) = serve(&listener, &response, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            assert!(path.contains("&keyword=A%2BB%26C "));
        });
        let read = |keyword, role| {
            catalog.query(
                serde_json::from_value(json!({
                    "action":"dynamicMentions", "keyword":keyword, "roleRevision":role
                }))
                .unwrap(),
            )
        };
        assert!(read("", revision + 1).is_err());
        let data = read("", revision).unwrap();
        assert_eq!(
            data["groups"],
            json!([
                {"name":"常用", "items":[{"mid":"9007199254740993","name":"月","fans":42,
                    "avatar":"https://i0.hdslb.com/a.jpg@96w_96h_1c.webp"}]},
                {"name":"其他", "items":[{"mid":u64::MAX.to_string(),"name":"星","fans":null,"avatar":null}]}
            ])
        );
        assert!(read(" A+B&C ", revision).unwrap_err().contains("账号用途"));
        assert!(read("", revision).is_err());
        server.join().unwrap();
    }

    fn user(start: usize, mid: &str) -> Mention {
        Mention {
            start,
            name: "月".into(),
            mid: mid.into(),
        }
    }

    #[test]
    fn mentions_only_selected_occurrences_and_preserves_spacing_and_string_ids() {
        let users = [user(6, "9007199254740993"), user(9, "7")];
        let parts = contents(" 🌙@月 @月 @月 ", &users, None).unwrap();
        let payload = publish_payload(parts, Some("42"), "1_1700000000_1001", &[]);
        assert_eq!(
            payload["dyn_req"]["content"]["contents"],
            json!([
                {"raw_text":" 🌙@月 ","type":1,"biz_id":""},
                {"raw_text":"@月","type":2,"biz_id":"9007199254740993"},
                {"raw_text":" ","type":1,"biz_id":""},
                {"raw_text":"@月","type":2,"biz_id":"7"},
                {"raw_text":" ","type":1,"biz_id":""}
            ])
        );
    }

    #[test]
    fn rejects_split_surrogates_overlaps_invalid_ids_and_stale_text() {
        for start in [1, 3, usize::MAX] {
            assert!(contents("🌙@月", &[user(start, "1")], None).is_err());
        }
        assert!(contents("@月", &[user(0, "1"), user(0, "2")], None).is_err());
        assert!(contents("@月", &[user(0, "0")], None).is_err());
        assert!(contents("@星", &[user(0, "1")], None).is_err());
    }
}
