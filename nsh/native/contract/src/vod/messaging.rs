mod direct;
use direct::Outgoing;

pub(super) use direct::Writes;
use serde_json::json;

use super::{library::number_string, *};

const MESSAGE: &str = "https://message.bilibili.com";

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Request {
    Unread,
    PrivateUnread,
    Sessions {
        cursor: Option<String>,
    },
    ContactSetting {
        peer: String,
        setting: direct::Setting,
    },
    SetContactSetting {
        peer: String,
        setting: direct::Setting,
        enabled: bool,
    },
    RemoveSession {
        peer: String,
    },
    Conversation {
        peer: String,
        cursor: Option<String>,
    },
    ReadConversation {
        peer: String,
        sequence: String,
    },
    SendText {
        peer: String,
        text: String,
    },
    SendImage {
        peer: String,
        data: String,
    },
    Recall {
        peer: String,
        id: String,
    },
    SendVideo {
        peer: String,
        card: direct::VideoShare,
    },
    Notifications {
        category: Category,
        cursor: Option<Cursor>,
    },
    #[serde(rename_all = "camelCase")]
    LikeDetail {
        card_id: String,
        page: u32,
        last_mid: String,
    },
    ReadSystem {
        cursor: String,
    },
}

#[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Category {
    Reply,
    At,
    Like,
    System,
}

#[derive(Deserialize)]
pub struct Cursor {
    id: String,
    time: Option<String>,
}

struct Session<'a> {
    catalog: &'a Catalog,
    revision: u32,
    account: Arc<Credentials>,
}

impl Catalog {
    pub(super) fn messages(&self, request: Request, revision: u32) -> Result<Value> {
        let (current, account) = self.main_account()?;
        if revision != current {
            return Err("主账号已变更，请重新打开消息".into());
        }
        let session = Session {
            catalog: self,
            revision,
            account,
        };
        let result = match request {
            Request::Unread => session.unread(),
            Request::PrivateUnread => session.private_unread(),
            Request::Sessions { cursor } => session.sessions(cursor.as_deref()),
            Request::ContactSetting { peer, setting } => session.contact_setting(&peer, setting),
            Request::SetContactSetting {
                peer,
                setting,
                enabled,
            } => session.set_contact_setting(&peer, setting, enabled),
            Request::RemoveSession { peer } => session.remove_session(&peer),
            Request::Conversation { peer, cursor } => {
                session.conversation(&peer, cursor.as_deref())
            }
            Request::ReadConversation { peer, sequence } => session.read(&peer, &sequence),
            Request::SendText { peer, text } => {
                session.send(&peer, || Outgoing::Text(text).encode())
            }
            Request::SendVideo { peer, card } => {
                session.send(&peer, || Outgoing::Video(card).encode())
            }
            Request::SendImage { peer, data } => session.send(&peer, || {
                let content = self.upload_message_picture(&data, revision, &session.account)?;
                Ok(("2", content))
            }),
            Request::Recall { peer, id } => session.send(&peer, || {
                if !crate::profile::valid_uid(&id) {
                    return Err("私信标识无效".into());
                }
                Ok(("5", id))
            }),
            Request::Notifications { category, cursor } => {
                session.notifications(category, cursor.as_ref())
            }
            Request::LikeDetail {
                card_id,
                page,
                last_mid,
            } => session.like_detail(&card_id, page, &last_mid),
            Request::ReadSystem { cursor } => session.read_system(&cursor),
        };
        session.check()?;
        result
    }
}

impl Session<'_> {
    fn check(&self) -> Result<()> {
        self.catalog.check_role(Role::Main, Some(self.revision))
    }

    fn get(&self, url: &str, params: &[(&str, &str)]) -> Result<Value> {
        let query = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs([("build", "0"), ("mobi_app", "web")])
            .extend_pairs(params.iter().copied())
            .finish();
        self.fetch(&format!("{url}?{query}"))
    }

    fn fetch(&self, url: &str) -> Result<Value> {
        self.check()?;
        let response = self.catalog.get_url(
            url,
            "https://message.bilibili.com/",
            Some(&self.account),
            REQUEST_TIMEOUT,
        );
        self.check()?;
        let mut body: Value = serde_json::from_slice(&response?).map_err(|_| "消息服务响应无效")?;
        match body["code"].as_i64() {
            Some(0) => Ok(body["data"].take()),
            Some(-101) => Err("请重新登录主账号".into()),
            Some(code) => Err(format!("消息服务请求失败（{code}）")),
            None => Err("消息服务响应缺少状态".into()),
        }
    }

    fn im_url(&self, path: &str) -> String {
        format!("{}{path}", self.catalog.im_origin)
    }

    fn unread(&self) -> Result<Value> {
        let data = self.get(&self.im_url("/x/im/web/msgfeed/unread"), &[])?;
        if !data.is_object() {
            return Err("未读消息响应无效".into());
        }
        Ok(json!({
            "reply": data["reply"].as_u64(), "at": data["at"].as_u64(),
            "like": data["like"].as_u64(), "system": data["sys_msg"].as_u64(),
        }))
    }

    fn notifications(&self, category: Category, cursor: Option<&Cursor>) -> Result<Value> {
        let mut params = vec![("web_location", "333.40164")];
        let url = if category == Category::System {
            params.push(("page_size", "20"));
            if let Some(cursor) = cursor {
                if !positive_id(&cursor.id) {
                    return Err("通知位置无效".into());
                }
                params.push(("cursor", &cursor.id));
            }
            format!("{MESSAGE}/x/sys-msg/query_notify_list")
        } else {
            let (path, field) = match category {
                Category::At => ("at", "at_time"),
                Category::Like => ("like", "like_time"),
                Category::Reply => ("reply", "reply_time"),
                Category::System => unreachable!(),
            };
            params.push(("platform", "web"));
            if let Some(cursor) = cursor {
                let time = cursor.time.as_deref().unwrap_or_default();
                if !positive_id(&cursor.id) || !positive_id(time) {
                    return Err("消息位置无效".into());
                }
                params.extend([("id", cursor.id.as_str()), (field, time)]);
            }
            format!("{}/x/msgfeed/{path}", self.catalog.origin)
        };
        let data = self.get(&url, &params)?;
        notification_page(category, &data, cursor.is_none())
    }

    fn like_detail(&self, card_id: &str, page: u32, last_mid: &str) -> Result<Value> {
        let page = valid_page(page)?;
        if !positive_id(card_id)
            || (page == 1 && last_mid != "0")
            || (page > 1 && !crate::profile::valid_uid(last_mid))
        {
            return Err("点赞详情位置无效".into());
        }
        let data = self.get(
            &format!("{}/x/msgfeed/like_detail", self.catalog.origin),
            &[
                ("card_id", card_id),
                ("pn", &page.to_string()),
                ("last_mid", last_mid),
                ("platform", "web"),
                ("web_location", "333.40164"),
            ],
        )?;
        like_detail_page(&data, last_mid)
    }

    fn read_system(&self, cursor: &str) -> Result<Value> {
        if !positive_id(cursor) {
            return Err("通知位置无效".into());
        }
        let csrf = self.account.csrf().ok_or("主账号缺少操作凭据")?;
        self.get(
            &format!("{MESSAGE}/x/sys-msg/update_cursor"),
            &[("cursor", cursor), ("has_up", "0"), ("csrf", csrf)],
        )?;
        Ok(json!(true))
    }
}

fn id(value: &Value) -> Option<String> {
    number_string(value).or_else(|| {
        value
            .as_str()
            .filter(|text| positive_id(text))
            .map(String::from)
    })
}

fn rows(value: &Value) -> Result<&[Value]> {
    match value {
        Value::Null => Ok(&[]),
        Value::Array(items) => Ok(items),
        _ => Err("消息列表格式无效".into()),
    }
}

fn like_detail_page(data: &Value, last_mid: &str) -> Result<Value> {
    let source = rows(data.get("items").ok_or("点赞详情缺少列表")?)?;
    let mut items = Vec::new();
    let mut next = None;
    for row in source {
        let user = &row["user"];
        let mid = blacklist::uid(&user["mid"])
            .ok_or("点赞详情缺少用户标识")?
            .to_string();
        items.push(json!({
            "mid": mid, "name": user["nickname"].as_str().unwrap_or("用户"),
            "avatar": user["avatar"].as_str().and_then(|url| thumbnail(url, "96w_96h_1c")),
            "timestamp": row["like_time"].as_u64(),
        }));
        next = Some(mid);
    }
    if data["page"]["is_end"] == true || next.as_deref() == Some(last_mid) {
        next = None;
    }
    let card = &data["card"];
    Ok(json!({
        "items": items, "lastMid": next,
        "business": card["business"].as_str(), "title": card["title"].as_str(),
    }))
}

fn notification_page(category: Category, data: &Value, first: bool) -> Result<Value> {
    let mut items = Vec::new();
    let mut ack = None;
    let mut next = None;
    if category == Category::System {
        let source = rows(data)?;
        for row in source {
            let cursor = id(&row["cursor"]).ok_or("系统通知缺少阅读位置")?;
            let raw = row["content"].as_str().unwrap_or_default();
            let decoded = serde_json::from_str::<Value>(raw).unwrap_or_default();
            items.push(json!({
                "id": id(&row["id"]).unwrap_or_else(|| cursor.clone()),
                "title": row["title"].as_str().unwrap_or("系统通知"),
                "body": decoded["web"].as_str().unwrap_or(raw), "date": row["time_at"].as_str(),
            }));
            if first && ack.is_none() {
                ack = Some(cursor.clone());
            }
            next = Some(json!({"id": cursor}));
        }
    } else {
        let group = if category == Category::Like {
            if first {
                for row in rows(&data["latest"]["items"])? {
                    items.push(notification(category, row, true)?);
                }
            }
            &data["total"]
        } else {
            data
        };
        if group.get("items").is_none() && group.get("cursor").is_none() {
            return Err("消息响应缺少列表".into());
        }
        let source = rows(&group["items"])?;
        for row in source {
            items.push(notification(category, row, false)?);
        }
        let cursor = &group["cursor"];
        if !source.is_empty()
            && cursor["is_end"] != true
            && let (Some(key), Some(time)) = (id(&cursor["id"]), id(&cursor["time"]))
        {
            next = Some(json!({"id": key, "time": time}));
        }
    }
    Ok(json!({"items": items, "cursor": next, "ack": ack}))
}

fn notification(category: Category, row: &Value, latest: bool) -> Result<Value> {
    let key = id(&row["id"]).ok_or("消息缺少标识")?;
    let content = &row["item"];
    let (user, action, timestamp, body) = match category {
        Category::Reply => (&row["user"], "回复了你", "reply_time", "source_content"),
        Category::At => (&row["user"], "提到了你", "at_time", "source_content"),
        Category::Like => (&row["users"][0], "赞了你", "like_time", "title"),
        Category::System => unreachable!(),
    };
    let name = user["nickname"].as_str().unwrap_or("用户");
    let likes = row["counts"]
        .as_u64()
        .filter(|count| category == Category::Like && *count > 1);
    let title = match likes {
        Some(count) => {
            format!("{name} 等 {count} 人{action}")
        }
        _ => format!("{name} {action}"),
    };
    let video = content["uri"]
        .as_str()
        .and_then(|url| match content_link(url) {
            Ok(ContentLink::Video(key, _)) => Some(key),
            _ => None,
        })
        .or_else(|| {
            let aid = content["native_uri"]
                .as_str()?
                .strip_prefix("bilibili://video/")?
                .split(['?', '/'])
                .next()?;
            positive_id(aid).then(|| format!("av{aid}"))
        });
    Ok(json!({
        "likeCard": likes.map(|count| json!({"id": key, "count": count})),
        "id": if latest { format!("latest:{key}") } else { key },
        "latest": latest, "title": title, "timestamp": row[timestamp].as_u64(),
        "avatar": user["avatar"].as_str().and_then(|path| thumbnail(path, "80w_80h")),
        "body": content[body].as_str().or(content["business"].as_str()).unwrap_or_default(),
        "quote": content["target_reply_content"].as_str().filter(|text| !text.is_empty())
            .or(content["root_reply_content"].as_str()),
        "video": video,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    #[test]
    fn sends_private_uploads_and_recalls_once_under_the_original_main_account() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: origin.clone(),
            im_origin: origin,
            signing_key: Mutex::new(Some((Instant::now(), "sample".into()))),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        let send = |request: Value| {
            let query = json!({"action":"messages","roleRevision":revision,"request":request});
            catalog.query(serde_json::from_value(query).unwrap())
        };
        for bad in [
            json!({"kind":"sendImage","peer":"10001","data":"R0lGODlh"}),
            json!({"kind":"sendImage","peer":"42","data":"YWJj"}),
            json!({"kind":"recall","peer":"42","id":"01"}),
        ] {
            assert_eq!(send(bad).unwrap()["state"], "rejected");
        }
        let server = thread::spawn(move || {
            let serve = |body| {
                test_http::serve_from(
                    &listener,
                    "sample-a",
                    Some("https://message.bilibili.com/"),
                    body,
                    || {},
                )
            };
            let upload = r#"{"code":0,"data":{"image_url":"http://i0.hdslb.com/bfs/im/hello.gif","image_width":31,"image_height":14,"img_size":16.5}}"#;
            serve(
                r#"{"code":0,"data":{"image_url":"https://example.org/bfs/im/other.gif","image_width":1,"image_height":1}}"#,
            );
            let (path, form) = serve(upload);
            assert!(path.starts_with("POST /x/dynamic/feed/draw/upload_bfs "));
            assert!(form.contains("name=\"biz\"\r\n\r\nim\r\n"));
            assert!(!form.contains("category"));
            assert!(form.contains("image/gif\r\n\r\nGIF89a"));
            for kind in ["2", "5"] {
                let (path, body) = serve(r#"{"code":0,"data":{"msg_key":"9007199254740999"}}"#);
                assert!(path.starts_with("POST /web_im/v1/web_im/send_msg?"));
                let fields: std::collections::HashMap<_, _> =
                    url::form_urlencoded::parse(body.as_bytes()).collect();
                assert_eq!(fields["msg[sender_uid]"], "10001");
                assert_eq!(fields["msg[receiver_id]"], "42");
                assert_eq!(fields["msg[msg_type]"], kind);
                if kind == "2" {
                    assert_eq!(
                        serde_json::from_str::<Value>(&fields["msg[content]"]).unwrap(),
                        json!({
                            "url":"https://i0.hdslb.com/bfs/im/hello.gif", "width":31, "height":14,
                            "imageType":"gif", "original":1, "size":16
                        })
                    );
                } else {
                    assert_eq!(fields["msg[content]"], "9007199254740993");
                }
            }
            test_http::serve(&listener, upload, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
        });
        let picture = json!({"kind":"sendImage","peer":"42","data":"R0lGODlh"});
        assert_eq!(send(picture.clone()).unwrap()["state"], "rejected");
        assert_eq!(send(picture.clone()).unwrap()["state"], "sent");
        let recall = json!({"kind":"recall","peer":"42","id":"9007199254740993"});
        assert_eq!(send(recall).unwrap()["state"], "sent");
        assert!(send(picture).unwrap_err().contains("已变更"));
        server.join().unwrap();
    }

    #[test]
    fn drops_an_in_flight_notification_response_after_role_change() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let revision = profile.role_account(Role::Main).unwrap().revision;
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&stream);
            let mut path = String::new();
            reader.read_line(&mut path).unwrap();
            assert!(path.starts_with("GET /x/msgfeed/reply?"));
            assert!(path.contains("reply_time=456"));
            for header in reader.lines() {
                if header.unwrap().is_empty() {
                    break;
                }
            }
            profile
                .command(Command::Assign {
                    revision: 1,
                    role: Role::Main,
                    uid: Some("9007199254740999".into()),
                })
                .unwrap();
            let body = r#"{"code":0,"data":{"items":[]}}"#;
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        });
        let query = serde_json::from_value(json!({
            "action":"messages","roleRevision":revision,
            "request":{"kind":"notifications","category":"reply","cursor":{"id":"123","time":"456"}}
        }))
        .unwrap();
        assert!(catalog.query(query).unwrap_err().contains("账号用途已变更"));
        server.join().unwrap();
        assert!(
            catalog
                .messages(Request::Unread, revision)
                .unwrap_err()
                .contains("主账号已变更")
        );
    }

    #[test]
    fn keeps_system_ack_separate_from_pagination_and_preserves_large_ids() {
        let source = json!([
            {"id":1, "cursor":1705288500000000001_u64, "content":"{\"web\":\"更新\"}"},
            {"id":2, "cursor":"1705288500000000000", "content":"普通文本"}
        ]);
        let page = notification_page(Category::System, &source, true).unwrap();
        assert_eq!(page["ack"], "1705288500000000001");
        assert_eq!(page["cursor"]["id"], "1705288500000000000");
        assert_eq!(page["items"][0]["body"], "更新");
        assert_eq!(page["items"][1]["body"], "普通文本");
        assert!(notification_page(Category::System, &source, false).unwrap()["ack"].is_null());
        assert!(notification_page(Category::System, &json!([{}]), true).is_err());
    }

    #[test]
    fn separates_latest_likes_and_paginates_only_the_total_group() {
        let row =
            json!({"id": 8, "users":[{"nickname":"小明"}], "counts":3, "item":{"title":"测试"}});
        let data = json!({
            "latest":{"items":[row]},
            "total":{"items":[row], "cursor":{"id":12,"time":50,"is_end":false}}
        });
        let page = notification_page(Category::Like, &data, true).unwrap();
        assert_eq!(page["items"][0]["id"], "latest:8");
        assert_eq!(page["items"][1]["id"], "8");
        for index in 0..2 {
            assert_eq!(
                page["items"][index]["likeCard"],
                json!({"id":"8","count":3})
            );
        }
        let single = notification(Category::Like, &json!({"id":9,"counts":1}), true).unwrap();
        assert!(single["likeCard"].is_null());
        assert!(notification(Category::At, &row, false).unwrap()["likeCard"].is_null());
        assert_eq!(page["cursor"], json!({"id":"12","time":"50"}));
        let more = notification_page(Category::Like, &data, false).unwrap();
        assert_eq!(more["items"].as_array().unwrap().len(), 1);
        assert!(notification_page(Category::Reply, &json!({}), true).is_err());
    }

    #[test]
    fn like_detail_paginates_by_last_uid_and_rejects_invalid_or_stale_requests() {
        use crate::vod::test_http::serve;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        let query = |card: &str, page: u32, last: &str| {
            serde_json::from_value(json!({
                "action":"messages","roleRevision":revision,
                "request":{"kind":"likeDetail","cardId":card,"page":page,"lastMid":last}
            }))
            .unwrap()
        };
        for (card, page, last) in [
            ("latest:9", 1, "0"),
            ("9", 0, "0"),
            ("9", 1, "42"),
            ("9", 2, "0"),
            ("9", 2, "04"),
        ] {
            assert!(catalog.query(query(card, page, last)).is_err());
        }
        let server = thread::spawn(move || {
            let body = json!({"code":0,"data":{
                "card":{"business":"视频","title":"海岸"},
                "page":{"is_end":false},
                "items":[{"like_time":123,"user":{"mid":9007199254740993_u64,"nickname":"远山","avatar":"https://example.org/avatar"}}]
            }}).to_string();
            let first = serve(&listener, &body, || {}).0;
            let second = serve(&listener, &body, || {}).0;
            serve(&listener, &body, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            (first, second)
        });
        let card = "1705288500000000001";
        let last = "9007199254740993";
        let first = catalog.query(query(card, 1, "0")).unwrap();
        assert_eq!(first["title"], "海岸");
        assert_eq!(first["lastMid"], last);
        assert_eq!(
            first["items"][0],
            json!({"mid":last,"name":"远山","avatar":null,"timestamp":123})
        );
        assert!(catalog.query(query(card, 2, last)).unwrap()["lastMid"].is_null());
        assert!(
            catalog
                .query(query(card, 1, "0"))
                .unwrap_err()
                .contains("账号用途")
        );
        let (first, second) = server.join().unwrap();
        assert!(first.starts_with("GET /x/msgfeed/like_detail?"));
        assert!(first.contains("card_id=1705288500000000001&pn=1&last_mid=0"));
        assert!(second.contains("pn=2&last_mid=9007199254740993"));
        assert!(like_detail_page(&json!({}), "0").is_err());
        assert!(like_detail_page(&json!({"items":[{"user":{"mid":0}}]}), "0").is_err());
        for data in [
            json!({"items":null}),
            json!({"items":[{"user":{"mid":1}}],"page":{"is_end":true}}),
        ] {
            assert!(like_detail_page(&data, "0").unwrap()["lastMid"].is_null());
        }
    }
}
