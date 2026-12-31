use serde_json::json;

use super::{library::MutationError, *};

mod archive;
mod collections;
mod groups;
mod listings;
mod overview;
mod rankings;
mod search;
pub use archive::ArchiveCursor;
pub use collections::CollectionKind;
pub use groups::FollowEdit;
pub use listings::Listing;

// The original card and archive queries omitted roleRevision. New clients send
// an explicit null for a guest, even if a main account is assigned before I/O.
#[derive(Default, Deserialize)]
#[serde(untagged)]
pub enum SpaceReader {
    SignedIn(u32),
    Guest,
    #[default]
    #[serde(skip)]
    Legacy,
}

pub(super) enum Relations<'a> {
    Following(&'a str, bool),
    Fans { newest: bool },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SharedFollowing {
    Same,
    Followed,
}

impl Catalog {
    fn space_reader(&self, reader: SpaceReader) -> Result<Option<RoleAccount>> {
        match reader {
            SpaceReader::SignedIn(revision) => self.main_reader(Some(revision)),
            SpaceReader::Guest => self.main_reader(None),
            SpaceReader::Legacy => Ok(self.role_account(Role::Main)),
        }
    }

    pub(super) fn relations(
        &self,
        kind: Relations<'_>,
        page: u32,
        mid: Option<&str>,
        revision: Option<u32>,
    ) -> Result<Value> {
        let page = valid_page(page)?;
        let keyword = match kind {
            Relations::Following(text, _) => text.trim(),
            Relations::Fans { .. } => "",
        };
        if keyword.chars().count() > 120 {
            return Err("关注搜索词不能超过 120 个字符".into());
        }
        // Older clients sent just a page and a keyword for their own following list.
        let session =
            if mid.is_none() && revision.is_none() && matches!(kind, Relations::Following(..)) {
                self.role_account(Role::Main)
            } else {
                self.main_reader(revision)?
            };
        let account = credentials(&session);
        let owner = account.map(Credentials::uid);
        let target = mid.or(owner).ok_or("请先设置主账号")?;
        check_mid(target)?;
        let pn = page.to_string();
        let ps = PAGE_SIZE.to_string();
        let mut params = vec![
            ("vmid", target),
            ("pn", pn.as_str()),
            ("ps", ps.as_str()),
            ("order", "desc"),
        ];
        let data = if keyword.is_empty() {
            let path = match kind {
                Relations::Following(_, attention) => {
                    params.push(("order_type", if attention { "attention" } else { "" }));
                    "/x/relation/followings"
                }
                Relations::Fans { newest } => {
                    if !newest {
                        params.push(("order_type", "attention"));
                    }
                    "/x/relation/fans"
                }
            };
            let result = self.get_data_for(path, &params, account);
            self.check_role(Role::Main, role_revision(&session))?;
            result?
        } else {
            if Some(target) != owner {
                return Err("只能搜索自己的关注列表".into());
            }
            params.extend([
                ("order_type", "attention"),
                ("gaia_source", "main_web"),
                ("name", keyword),
                ("web_location", "333.999"),
            ]);
            self.signed_role(
                "/x/relation/followings/search",
                &params,
                Role::Main,
                &session,
            )?
        };
        let list = Self::relation_list(&data)?;
        Ok(Self::relation_rows(page, list, data["total"].as_u64()))
    }

    pub(super) fn shared_following(
        &self,
        kind: SharedFollowing,
        page: u32,
        mid: &str,
        revision: u32,
    ) -> Result<Value> {
        let page = valid_page(page)?;
        check_mid(mid)?;
        let session = self.main_reader(Some(revision))?;
        let account = credentials(&session).ok_or("请先设置主账号")?;
        if account.uid() == mid {
            return Err("请在其他用户的空间查看关注关系".into());
        }
        let path = match kind {
            SharedFollowing::Same => "/x/relation/same/followings",
            SharedFollowing::Followed => "/x/relation/followings/followed_upper",
        };
        let result = self.get_data_from(
            path,
            &[
                ("vmid", mid),
                ("pn", &page.to_string()),
                ("csrf", account.csrf().ok_or("请重新登录主账号")?),
                ("web_location", "333.789"),
                (
                    "x-bili-device-req-json",
                    r#"{"platform":"web","device":"pc","spmid":"333.789"}"#,
                ),
            ],
            Some(account),
            SPACE_REFERER,
        );
        self.check_role(Role::Main, Some(revision))?;
        let data = result?;
        let list = Self::relation_list(&data)?;
        let mut rows = Self::relation_rows(page, list, None);
        // These endpoints choose their own page size. The UI counts unique
        // users across pages and stops when it reaches the reported total.
        if let Some(total) = data["total"].as_u64() {
            rows["itemCount"] = json!(total);
            rows["hasMore"] = json!(!list.is_empty() && (list.len() as u64) < total);
        }
        Ok(rows)
    }

    fn relation_list(data: &Value) -> Result<&[Value]> {
        match data.get("list") {
            Some(Value::Array(list)) => Ok(list),
            Some(Value::Null) => Ok(&[]),
            _ => Err("用户关系响应缺少列表".into()),
        }
    }

    fn relation_rows(page: u32, list: &[Value], total: Option<u64>) -> Value {
        let items: Vec<_> = list
            .iter()
            .filter_map(|entry| {
                let mid = blacklist::uid(&entry["mid"])?.to_string();
                let name = entry["uname"].as_str()?;
                Some(json!({
                    "mid": mid,
                    "name": strip_highlights(name),
                    "avatar": entry["face"].as_str().and_then(|path| thumbnail(path, "96w_96h_1c")),
                    "signature": entry["sign"].as_str().unwrap_or_default(),
                    "attribute": entry["attribute"].as_i64(),
                    "time": entry["mtime"].as_u64(),
                }))
            })
            .collect();
        let has_more = has_next_page(page, list.len(), total);
        json!({ "items": items, "hasMore": has_more })
    }

    pub(super) fn creator(&self, mid: &str, reader: SpaceReader) -> Result<Value> {
        check_mid(mid)?;
        let session = self.space_reader(reader)?;
        let result = self.get_data_for(
            "/x/web-interface/card",
            &[("mid", mid), ("photo", "true")],
            credentials(&session),
        );
        self.check_role(Role::Main, role_revision(&session))?;
        let data = result?;
        let card = &data["card"];
        check_target(card, mid)?;
        let name = card["name"].as_str().ok_or("作者名片缺少昵称")?;
        let banner = ["l_img", "s_img"]
            .into_iter()
            .find_map(|key| thumbnail(data["space"][key].as_str()?, "1280w"));
        let account = credentials(&session);
        let vip = account
            .filter(|account| account.uid() == mid && card.get("mid").is_some())
            .map(|_| &card["vip"]);
        let peer = account.filter(|account| account.uid() != mid);
        let relation = peer.and_then(|account| self.relation(mid, account).ok());
        let following = peer.and_then(|_| {
            relation
                .map(|attr| matches!(attr, 2 | 6))
                .or_else(|| data["following"].as_bool())
        });
        self.check_role(Role::Main, role_revision(&session))?;
        Ok(json!({
            "name": name,
            "avatar": card["face"].as_str().and_then(|path| thumbnail(path, "144w_144h_1c")),
            "banner": banner,
            "verified": card["Official"]["title"].as_str().filter(|value| !value.trim().is_empty()),
            "likes": data["like_num"].as_u64(),
            "archives": data["archive_count"].as_u64(),
            "followingCount": card["attention"].as_u64(),
            "vipStatus": vip.and_then(|v| v["status"].as_u64().or_else(|| v["vipStatus"].as_u64())),
            "vipType": vip.and_then(|v| v["type"].as_u64().or_else(|| v["vipType"].as_u64())),
            "signature": card["sign"].as_str().unwrap_or_default(),
            "fans": data["follower"].as_u64().or_else(|| card["fans"].as_u64()),
            "following": following,
            "blocked": relation.map(|attr| attr == 128),
        }))
    }

    pub(super) fn creator_videos(
        &self,
        mid: &str,
        page: u32,
        cursor: Option<&ArchiveCursor>,
        keyword: &str,
        order: &str,
        reader: SpaceReader,
    ) -> Result<Value> {
        check_mid(mid)?;
        if !matches!(order, "pubdate" | "click" | "stow" | "relevance") {
            return Err("投稿排序无效".into());
        }
        let keyword = keyword.trim();
        if keyword.chars().count() > 120 {
            return Err("投稿搜索词不能超过 120 个字符".into());
        }
        let page = valid_page(page)?;
        let session = self.space_reader(reader)?;
        // Space.SearchArchive supplies the space search's own ranking. The
        // sortable archive still uses web search for its explicit sort modes.
        if order == "relevance" {
            if keyword.is_empty() || cursor.is_some() {
                return Err("空间视频搜索需要关键词和页码".into());
            }
            return self.search_uploads(mid, keyword, page, &session);
        }
        if let Some(cursor) = cursor {
            if !keyword.is_empty() || order == "stow" {
                return Err("该投稿查询不支持游标分页".into());
            }
            return self.creator_archive(mid, page, order, cursor, &session);
        }
        let data = self.signed_role_from(
            "/x/space/wbi/arc/search",
            &[
                ("mid", mid),
                ("pn", &page.to_string()),
                ("ps", &PAGE_SIZE.to_string()),
                ("tid", "0"),
                ("keyword", keyword),
                ("order", order),
                ("platform", "web"),
                ("web_location", "333.1387"),
                ("order_avoided", "true"),
            ],
            Role::Main,
            &session,
            &format!("{SPACE_REFERER}{mid}"),
        )?;
        let list = match data["list"].get("vlist") {
            Some(Value::Array(list)) => list.as_slice(),
            Some(Value::Null) => &[][..],
            _ => return Err("作者投稿响应缺少列表".into()),
        };
        let count = data["page"]["count"].as_u64();
        let has_more = has_next_page(page, list.len(), count);
        Ok(json!({"items": Self::video_cards(list, None), "hasMore": has_more, "count": count}))
    }

    pub(super) fn set_following(&self, mid: &str, selected: bool, revision: u32) -> Result<Value> {
        check_mid(mid)?;
        let _write = self
            .relation_write
            .try_lock()
            .map_err(|_| "正在保存关注状态")?;
        let (current, account) = self.main_account()?;
        if current != revision || account.uid() == mid {
            return Err("当前主账号无法修改此关注状态".into());
        }
        let result = self.modify_relation(mid, if selected { "1" } else { "2" }, &account);
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Ok(()) => Ok(json!(selected)),
            Err(MutationError::Rejected(message)) => Err(message),
            Err(MutationError::Unknown) => {
                let state = self
                    .relation(mid, &account)
                    .map(|attr| matches!(attr, 2 | 6));
                self.check_role(Role::Main, Some(revision))?;
                if state.ok() == Some(selected) {
                    Ok(json!(selected))
                } else {
                    Err("关注结果待确认，请刷新作者名片".into())
                }
            }
        }
    }

    pub(super) fn modify_relation(
        &self,
        mid: &str,
        act: &str,
        account: &Credentials,
    ) -> std::result::Result<(), MutationError> {
        self.modify_relation_from(mid, act, "11", account)
    }

    fn modify_relation_from(
        &self,
        mid: &str,
        act: &str,
        source: &str,
        account: &Credentials,
    ) -> std::result::Result<(), MutationError> {
        let csrf = account
            .csrf()
            .ok_or_else(|| MutationError::Rejected("主账号缺少操作凭据".into()))?;
        let extend = json!({ "entity": "user", "entity_id": mid.parse::<u64>().map_err(|_| MutationError::Rejected("用户标识无效".into()))?, "fp": USER_AGENT });
        self.post_for(
            "/x/relation/modify?statistics=%7B%22appId%22%3A100%2C%22platform%22%3A5%7D",
            &[
                ("fid", mid),
                ("act", act),
                ("re_src", source),
                ("gaia_source", "web_main"),
                ("spmid", "333.1387"),
                ("extend_content", &extend.to_string()),
                ("csrf", csrf),
            ],
            account,
        )
    }

    pub(super) fn relation(&self, mid: &str, account: &Credentials) -> Result<u64> {
        let data = self.get_data_for("/x/relation", &[("fid", mid)], Some(account))?;
        check_target(&data, mid)?;
        data["attribute"]
            .as_u64()
            .filter(|attribute| matches!(attribute, 0 | 1 | 2 | 6 | 128))
            .ok_or_else(|| "响应缺少有效关系状态".into())
    }
}

fn check_target(data: &Value, mid: &str) -> Result<()> {
    if let Some(target) = data.get("mid")
        && blacklist::uid(target) != mid.parse().ok()
    {
        return Err("响应中的用户与请求不符".into());
    }
    Ok(())
}

fn check_mid(mid: &str) -> Result<()> {
    crate::profile::valid_uid(mid)
        .then_some(())
        .ok_or_else(|| "用户标识无效".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::serve;
    use std::{net::TcpListener, thread};

    #[test]
    fn shared_following_uses_the_main_reader_and_rejects_late_pages() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        let query = |kind: &str, page: u32| {
            serde_json::from_value(json!({
                "action":"sharedFollowing", "kind":kind, "mid":"42", "page":page, "roleRevision":revision
            })).unwrap()
        };
        assert!(Catalog::default().query(query("same", 1)).is_err());
        assert!(catalog.query(query("followed", 0)).is_err());
        for (mid, role) in [("42", revision + 1), ("042", revision), ("10001", revision)] {
            assert!(
                catalog
                    .shared_following(SharedFollowing::Same, 1, mid, role)
                    .is_err()
            );
        }
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":{"list":[
                {"mid":9007199254740993_u64,"uname":"海风","face":"https://example.org/ignored.jpg"}
            ],"total":3}})
            .to_string();
            let (same, _) = serve(&listener, &response, || {});
            let (followed, _) = serve(
                &listener,
                r#"{"code":0,"data":{"list":null,"total":0}}"#,
                || {},
            );
            serve(&listener, &response, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            (same, followed)
        });
        let first = catalog.query(query("same", 1)).unwrap();
        assert_eq!(first["items"][0]["mid"], "9007199254740993");
        assert!(first["items"][0]["avatar"].is_null());
        assert_eq!(first["itemCount"], 3);
        assert_eq!(first["hasMore"], true);
        let empty = catalog.query(query("followed", 2)).unwrap();
        assert_eq!(empty, json!({"items":[], "hasMore":false, "itemCount":0}));
        assert!(
            catalog
                .query(query("same", 2))
                .unwrap_err()
                .contains("账号用途")
        );
        let (same, followed) = server.join().unwrap();
        assert!(same.starts_with("GET /x/relation/same/followings?"));
        assert!(followed.starts_with("GET /x/relation/followings/followed_upper?"));
        assert!(same.contains("pn=1") && followed.contains("pn=2"));
        for path in [same, followed] {
            for key in [
                "vmid=42",
                "csrf=sample-a",
                "web_location=333.789",
                "x-bili-device-req-json=",
            ] {
                assert!(path.contains(key));
            }
        }
    }

    #[test]
    fn fans_use_main_and_discard_a_page_after_account_change() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = role_revision(&catalog.role_account(Role::Main)).unwrap();
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":{
                "list":[{"mid":9007199254740993_u64,"uname":"Alice"}],"total":1
            }})
            .to_string();
            let (path, _) = serve(&listener, &response, || {});
            serve(&listener, &response, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            path
        });
        let read = |page| {
            catalog.relations(
                Relations::Fans { newest: false },
                page,
                None,
                Some(revision),
            )
        };
        let page = read(1).unwrap();
        assert_eq!(page["items"][0]["mid"], "9007199254740993");
        assert_eq!(page["hasMore"], false);
        assert!(read(2).unwrap_err().contains("账号用途"));
        let path = server.join().unwrap();
        assert!(path.starts_with("GET /x/relation/fans?"));
        assert!(path.contains("vmid=") && path.contains("pn=1"));
    }

    #[test]
    fn following_search_signs_the_name_and_projects_safe_avatars() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            profile: Some(sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":{"list":[
                {"mid":42,"uname":"<em class='keyword'>Alice</em>","face":"//i0.hdslb.com/a.jpg"},
                {"mid":43,"uname":"Alice2","face":"https://example.org/b.jpg"}
            ],"total":2}})
            .to_string();
            let (path, _) = serve(&listener, &response, || {});
            assert!(path.contains("/x/relation/followings/search?"));
            for param in ["name=Alice", "order_type=attention", "pn=1", "w_rid="] {
                assert!(path.contains(param));
            }
        });
        let result = catalog
            .relations(Relations::Following(" Alice ", false), 1, None, None)
            .unwrap();
        server.join().unwrap();
        assert_eq!(result["items"][0]["name"], "Alice");
        assert_eq!(
            result["items"][0]["avatar"],
            "https://i0.hdslb.com/a.jpg@96w_96h_1c.webp"
        );
        assert!(result["items"][1]["avatar"].is_null());
        assert_eq!(result["hasMore"], false);
    }

    #[test]
    fn creator_card_separates_follow_count_from_relationship_and_limits_avatar_hosts() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            profile: Some(sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        for action in ["creator", "creatorVideos"] {
            for expected in [Value::Null, json!(revision + 1)] {
                let query = serde_json::from_value(json!({
                    "action": action, "mid": "10001", "page":1, "roleRevision":expected
                }))
                .unwrap();
                assert!(catalog.query(query).unwrap_err().contains("主账号"));
            }
        }
        let server = thread::spawn(move || {
            for face in ["//i0.hdslb.com/me.jpg", "https://example.org/me.jpg"] {
                let response = json!({"code":0,"data":{"follower":0,"card":{
                    "mid":"10001","name":"用户","attention":42,"face":face
                }}})
                .to_string();
                serve(&listener, &response, || {});
            }
        });
        let card = catalog
            .creator("10001", SpaceReader::SignedIn(revision))
            .unwrap();
        assert_eq!(
            card["avatar"],
            "https://i0.hdslb.com/me.jpg@144w_144h_1c.webp"
        );
        assert_eq!(card["followingCount"], 42);
        assert_eq!(card["fans"], 0);
        assert!(card["following"].is_null());
        assert!(catalog.creator("10001", SpaceReader::Legacy).unwrap()["avatar"].is_null());
        server.join().unwrap();
    }

    #[test]
    fn creator_membership_requires_the_confirmed_main_card() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut catalog = Catalog {
            profile: Some(sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        let server = thread::spawn(move || {
            let member = json!({"mid":10001,"name":"用户","vip":{"status":1,"type":2}});
            for mut card in [
                member.clone(),
                json!({"mid":"10001","vip":{"vipStatus":0,"vipType":0}}),
                json!({"mid":10001}),
                json!({"vip":{"status":1,"type":2}}),
                json!({"mid":10002,"vip":{"status":1,"type":2}}),
            ] {
                card["name"] = json!("用户");
                let response = json!({"code":0,"data":{"card":card}});
                serve(&listener, &response.to_string(), || {});
            }
            let response = json!({"code":0,"data":{"card":member}});
            test_http::serve_for(&listener, "", &response.to_string(), || {});
        });
        let read = || catalog.creator("10001", SpaceReader::SignedIn(revision));
        for (status, kind) in [(1, 2), (0, 0)] {
            let card = read().unwrap();
            assert_eq!(card["vipStatus"], status);
            assert_eq!(card["vipType"], kind);
        }
        for _ in 0..2 {
            let card = read().unwrap();
            assert!(card["vipStatus"].is_null() && card["vipType"].is_null());
        }
        assert!(read().unwrap_err().contains("用户与请求不符"));
        catalog.profile = None;
        let guest = catalog.creator("10001", SpaceReader::Guest).unwrap();
        assert!(guest["vipStatus"].is_null() && guest["vipType"].is_null());
        server.join().unwrap();
    }

    #[test]
    fn creator_search_uses_the_main_role_and_keeps_raw_pagination() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        profile
            .command(Command::Assign {
                role: Role::Recommend,
                uid: None,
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
            let response = json!({"code":0,"data":{"list":{"vlist":[
                {"bvid":"BV1Kb411W75N","title":"<em class='keyword'>C++</em> 语言"}
            ]},"page":{"count":41}}})
            .to_string();
            let (path, _) = serve(&listener, &response, || {});
            serve(&listener, &response, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 2,
                    })
                    .unwrap();
            });
            path
        });
        let read = |page| {
            catalog.query(serde_json::from_value(json!({
            "action":"creatorVideos", "mid":"9007199254740993", "page":page, "keyword":" C++ "
        })).unwrap())
        };
        let result = read(2).unwrap();
        assert_eq!(result["items"][0]["title"], "C++ 语言");
        assert_eq!(result["count"], 41);
        assert_eq!(result["hasMore"], true);
        assert!(read(3).unwrap_err().contains("账号用途"));
        let path = server.join().unwrap();
        assert!(path.starts_with("GET /x/space/wbi/arc/search?"));
        assert!(path.contains("keyword=C%2B%2B&"));
        assert!(path.contains("mid=9007199254740993&"));
        assert!(path.contains("pn=2&"));
    }
}
