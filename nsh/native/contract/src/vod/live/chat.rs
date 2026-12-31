use std::fmt::Write;

use ring::rand::{SecureRandom, SystemRandom};

use super::*;
use crate::vod::library::{MutationError, decode_mutation};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChatContent {
    Text(String),
    Emote(String),
}

pub(super) fn emote_image(item: &Value) -> Option<String> {
    item["url"].as_str().and_then(image_source)
}

fn emote_package(package: &Value) -> Option<Value> {
    let inline = package["pkg_type"] == 3;
    let items: Vec<_> = package["emoticons"].as_array()?.iter().filter_map(|item| {
        let label = item["emoji"].as_str().filter(|text| !text.trim().is_empty())?;
        let unique = if inline { None } else {
            Some(item["emoticon_unique"].as_str().filter(|id| !id.trim().is_empty())?)
        };
        let available = item["perm_granted"] != 0 && item["perm_granted"] != false;
        Some(json!({"label":label,"url":emote_image(item)?,"unique":unique,"available":available}))
    }).collect();
    if items.is_empty() {
        return None;
    }
    let cover = package["current_cover"].as_str().and_then(image_source);
    let name = package["pkg_name"]
        .as_str()
        .filter(|value| !value.trim().is_empty());
    Some(json!({"name":name,"cover":cover,"items":items}))
}

fn packages(data: &Value) -> Result<Value> {
    match data.get("data") {
        Some(Value::Array(items)) => Ok(Value::Array(
            items.iter().filter_map(emote_package).collect(),
        )),
        Some(Value::Null) => Ok(json!([])),
        _ => Err("直播表情响应不完整".into()),
    }
}

fn multipart(content: &ChatContent, room: &str, csrf: &str, boundary: &str) -> Result<String> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "系统时间无效")?
        .as_secs()
        .to_string();
    let mut body = String::new();
    let mut field = |name: &str, value: &str| {
        write!(
            body,
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
        )
        .unwrap();
    };
    field("bubble", "0");
    field("color", "16777215");
    field("mode", "1");
    match content {
        ChatContent::Text(text) => {
            field("msg", text);
            field("room_type", "0");
            field("jumpfrom", "0");
            field("reply_mid", "0");
            field("reply_attr", "0");
            field("replay_dmid", "");
            field("statistics", r#"{"appId":100,"platform":5}"#);
            field("reply_type", "0");
            field("reply_uname", "");
        }
        ChatContent::Emote(id) => {
            field("msg", id);
            field("dm_type", "1");
            field("emoticonOptions", "[object Object]");
        }
    }
    field("fontsize", "25");
    field("rnd", &timestamp);
    field("roomid", room);
    field("csrf", csrf);
    field("csrf_token", csrf);
    write!(body, "--{boundary}--\r\n").unwrap();
    Ok(body)
}

impl Catalog {
    pub(in crate::vod) fn live_emotes(&self, room: &str, revision: u32) -> Result<Value> {
        let account = self.live_chat_account(room, revision)?;
        let path =
            format!("/xlive/web-ucenter/v2/emoticon/GetEmoticons?platform=pc&room_id={room}");
        let data = self.live_data(&path, Some(&account));
        self.check_role(Role::Main, Some(revision))?;
        packages(&data?)
    }

    pub(in crate::vod) fn send_live_chat(
        &self,
        room: &str,
        revision: u32,
        content: ChatContent,
    ) -> Result<Value> {
        let account = self.live_chat_account(room, revision)?;
        let csrf = account.csrf().ok_or("请重新登录主账号")?;
        let message = match &content {
            ChatContent::Text(text) | ChatContent::Emote(text) => text,
        };
        if message.trim().is_empty() {
            return Err("请输入弹幕内容".into());
        }
        let _write = self
            .danmaku_write
            .try_lock()
            .map_err(|_| "正在发送弹幕，请稍候")?;
        let path = self.signed_path("/msg/send", [("web_location", "444.8")])?;
        let mut random = [0; 16];
        SystemRandom::new()
            .fill(&mut random)
            .map_err(|_| "无法准备弹幕发送")?;
        let boundary = format!("----PiliAurora{:032x}", u128::from_ne_bytes(random));
        let body = Zeroizing::new(multipart(&content, room, csrf, &boundary)?);
        self.check_role(Role::Main, Some(revision))?;
        let result = decode_mutation(
            self.agent
                .post(format!("{}{path}", self.live_origin))
                .header("user-agent", USER_AGENT)
                .header("referer", format!("{REFERER}{room}"))
                .header("origin", "https://live.bilibili.com")
                .header("cookie", account.cookie_header().as_str())
                .header(
                    "content-type",
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .send(body.as_bytes()),
        );
        self.check_role(Role::Main, Some(revision))?;
        Ok(match result {
            Ok(_) => json!({"state":"sent"}),
            Err(MutationError::Rejected(message)) => json!({"state":"rejected","message":message}),
            Err(MutationError::Unknown) => json!({"state":"unknown"}),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use std::{net::TcpListener, thread};

    #[test]
    fn live_emotes_distinguish_inline_text_and_direct_sends_and_drop_invalid_images() {
        let data = json!({"data":[
            {"pkg_type":3,"emoticons":[
                {"emoji":"[笑]","url":"//i0.hdslb.com/smile.png","emoticon_unique":"unused"},
                {"emoji":"[错]","url":"https://example.com/invalid.png"}
            ]},
            {"pkg_type":1,"emoticons":[
                {"emoji":"挥手","url":"//i0.hdslb.com/wave.png","emoticon_unique":"official_wave","perm_granted":0},
                {"emoji":"缺少标识","url":"//i0.hdslb.com/missing.png"}
            ]}
        ]});
        let parsed = packages(&data).unwrap();
        assert_eq!(
            parsed[0]["items"],
            json!([{"label":"[笑]","url":"https://i0.hdslb.com/smile.png","unique":null,"available":true}])
        );
        assert_eq!(
            parsed[1]["items"],
            json!([{"label":"挥手","url":"https://i0.hdslb.com/wave.png","unique":"official_wave","available":false}])
        );
        assert_eq!(packages(&json!({"data":null})).unwrap(), json!([]));
        assert!(packages(&json!({"data":{}})).is_err());
    }

    #[test]
    fn live_chat_posts_once_with_main_credentials_and_discards_late_receipts() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            signing_key: Mutex::new(Some((Instant::now(), "sample".into()))),
            live_origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        let send = |content: Value| {
            let query = json!({"action":"sendLiveChat","room":"42","roleRevision":revision,"content":content});
            catalog.query(serde_json::from_value(query).unwrap())
        };
        assert!(catalog.live_emotes("42", revision + 1).is_err());
        assert!(send(json!({"text":" "})).is_err());
        assert!(send(json!({"emote":""})).is_err());
        let server = thread::spawn(move || {
            let (path, _) = test_http::serve(&listener, r#"{"code":0,"data":{"data":[]}}"#, || {});
            assert!(path.starts_with(
                "GET /xlive/web-ucenter/v2/emoticon/GetEmoticons?platform=pc&room_id=42 "
            ));
            let page = "https://live.bilibili.com/42";
            let (path, text) =
                test_http::serve_from(&listener, "sample-a", Some(page), r#"{"code":0}"#, || {});
            assert!(path.starts_with("POST /msg/send?"));
            assert!(path.contains("web_location=444.8") && path.contains("w_rid="));
            let contains = |body: &str, name: &str, value: &str| {
                body.contains(&format!("name=\"{name}\"\r\n\r\n{value}\r\n"))
            };
            assert!(contains(&text, "msg", " 测试[笑] "));
            assert!(contains(&text, "reply_mid", "0"));
            assert!(contains(&text, "roomid", "42"));
            assert!(
                contains(&text, "csrf", "sample-a") && contains(&text, "csrf_token", "sample-a")
            );
            assert!(!text.contains("dm_type"));
            let (_, emote) = test_http::serve(&listener, r#"{"code":-1}"#, || {});
            assert!(contains(&emote, "msg", "official_wave"));
            assert!(contains(&emote, "dm_type", "1"));
            assert!(contains(&emote, "emoticonOptions", "[object Object]"));
            assert!(!emote.contains("reply_mid"));
            test_http::serve(&listener, r#"{"code":"0"}"#, || {});
            test_http::serve(&listener, r#"{"code":0}"#, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
        });
        let read = json!({"action":"liveEmotes","room":"42","roleRevision":revision});
        assert_eq!(
            catalog
                .query(serde_json::from_value(read).unwrap())
                .unwrap(),
            json!([])
        );
        assert_eq!(send(json!({"text":" 测试[笑] "})).unwrap()["state"], "sent");
        assert_eq!(
            send(json!({"emote":"official_wave"})).unwrap()["state"],
            "rejected"
        );
        assert_eq!(send(json!({"text":"不明确"})).unwrap()["state"], "unknown");
        assert!(send(json!({"text":"切号"})).unwrap_err().contains("已变更"));
        server.join().unwrap();
    }
}
