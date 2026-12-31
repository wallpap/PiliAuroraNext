mod management;

pub use management::Setting;
use ring::rand::{SecureRandom, SystemRandom};

use super::*;
use crate::vod::library::{MutationError, decode_mutation};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoShare {
    aid: String,
    title: String,
    author_id: String,
    author: String,
    cover: Option<String>,
}

pub(super) enum Outgoing {
    Text(String),
    Video(VideoShare),
}

impl Outgoing {
    pub(super) fn encode(self) -> Result<(&'static str, String)> {
        match self {
            Self::Text(text) => {
                if text.trim().is_empty() || text.chars().count() > 500 {
                    return Err("私信正文长度无效".into());
                }
                Ok(("1", json!({"content":text}).to_string()))
            }
            Self::Video(card) => {
                if !positive_id(&card.aid)
                    || !positive_id(&card.author_id)
                    || card.title.trim().is_empty()
                    || card.title.len() > 1024
                    || card.author.len() > 256
                {
                    return Err("视频分享信息无效，请刷新详情".into());
                }
                // Detail covers are already resized. Share the original CDN path like Flutter.
                let thumb = card
                    .cover
                    .as_deref()
                    .and_then(|path| image_source(path.split('@').next()?))
                    .filter(|path| path.len() <= 2048)
                    .unwrap_or_default();
                let content = json!({
                    "id":card.aid, "source":5, "title":card.title, "headline":card.title,
                    "thumb":thumb, "author":card.author, "author_id":card.author_id,
                });
                Ok(("7", content.to_string()))
            }
        }
    }
}

#[derive(Default)]
pub(in crate::vod) struct Writes {
    pending: Mutex<HashSet<(u32, String)>>,
    device: Mutex<Option<(u32, String)>>,
}

impl Writes {
    fn device(&self, revision: u32) -> Result<String> {
        let mut cached = self.device.lock().map_err(|_| "无法读取设备标识")?;
        if let Some((owner, device)) = &*cached
            && *owner == revision
        {
            return Ok(device.clone());
        }
        let mut bytes = [0u8; 16];
        SystemRandom::new()
            .fill(&mut bytes)
            .map_err(|_| "无法生成设备标识")?;
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        let mut device = String::with_capacity(36);
        for (index, byte) in bytes.iter().enumerate() {
            if matches!(index, 4 | 6 | 8 | 10) {
                device.push('-');
            }
            write!(&mut device, "{byte:02X}").unwrap();
        }
        *cached = Some((revision, device.clone()));
        Ok(device)
    }
}

impl Session<'_> {
    pub(super) fn private_unread(&self) -> Result<Value> {
        let data = self.get(
            &self.im_url("/session_svr/v1/session_svr/single_unread"),
            &[("unread_type", "0")],
        )?;
        let counts = [
            "follow_unread",
            "unfollow_unread",
            "biz_msg_follow_unread",
            "biz_msg_unfollow_unread",
            "unfollow_push_msg",
            "custom_unread",
        ];
        let total = counts.iter().try_fold(0_u64, |total, &field| {
            total.checked_add(data[field].as_u64()?)
        });
        Ok(json!(total))
    }

    pub(super) fn sessions(&self, cursor: Option<&str>) -> Result<Value> {
        let path = "/session_svr/v1/session_svr/get_sessions";
        let mut params = vec![
            ("session_type", "1"),
            ("group_fold", "1"),
            ("unfollow_fold", "0"),
            ("sort_rule", "2"),
            ("build", "0"),
            ("mobi_app", "web"),
        ];
        if let Some(cursor) = cursor {
            if !positive_id(cursor) {
                return Err("会话位置无效".into());
            }
            params.push(("end_ts", cursor));
        }
        let path = self.catalog.signed_path(path, params)?;
        let data = self.fetch(&self.im_url(&path))?;
        let mut page = session_page(&data)?;
        let entries = page["items"].as_array_mut().unwrap();
        let peers = entries
            .iter()
            .filter_map(|item| item["peer"].as_str())
            .collect::<Vec<_>>()
            .join(",");
        if !peers.is_empty() {
            self.check()?;
            if let Ok(users) = self.get(
                &format!(
                    "{}/x/polymer/pc-electron/v1/user/cards",
                    self.catalog.origin
                ),
                &[("uids", &peers)],
            ) {
                for entry in entries {
                    let peer = entry["peer"].as_str().unwrap();
                    let user = if let Some(cards) = users.as_array() {
                        cards
                            .iter()
                            .find(|user| id(&user["mid"]).as_deref() == Some(peer))
                    } else {
                        users.get(peer)
                    };
                    if let Some(user) = user {
                        entry["name"] = json!(user["name"].as_str().or(user["uname"].as_str()));
                        entry["avatar"] = json!(
                            user["face"]
                                .as_str()
                                .and_then(|face| thumbnail(face, "96w_96h"))
                        );
                    }
                }
            }
        }
        Ok(page)
    }

    fn validate_peer(&self, peer: &str) -> Result<()> {
        if !crate::profile::valid_uid(peer) || peer == self.account.uid() {
            return Err("私信对象无效".into());
        }
        Ok(())
    }

    pub(super) fn conversation(&self, peer: &str, cursor: Option<&str>) -> Result<Value> {
        self.validate_peer(peer)?;
        let path = "/svr_sync/v1/svr_sync/fetch_session_msgs";
        let mut params = vec![
            ("session_type", "1"),
            ("talker_id", peer),
            ("size", "20"),
            ("sender_device_id", "1"),
            ("build", "0"),
            ("mobi_app", "web"),
        ];
        if let Some(cursor) = cursor {
            if !positive_id(cursor) {
                return Err("聊天记录位置无效".into());
            }
            params.push(("end_seqno", cursor));
        }
        let path = self.catalog.signed_path(path, params)?;
        let data = self.fetch(&self.im_url(&path))?;
        conversation_page(&data, self.account.uid(), peer)
    }

    fn post(
        &self,
        path: &str,
        fields: &[(&str, &str)],
    ) -> std::result::Result<Value, MutationError> {
        let csrf = self
            .account
            .csrf()
            .ok_or_else(|| MutationError::Rejected("主账号缺少操作凭据".into()))?;
        let form = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(fields.iter().copied())
            .extend_pairs([
                ("csrf", csrf),
                ("csrf_token", csrf),
                ("build", "0"),
                ("mobi_app", "web"),
            ])
            .finish();
        self.post_encoded(path, &form)
    }

    fn post_encoded(&self, path: &str, form: &str) -> std::result::Result<Value, MutationError> {
        self.check().map_err(MutationError::Rejected)?;
        decode_mutation(
            self.catalog
                .agent
                .post(self.im_url(path))
                .header("content-type", "application/x-www-form-urlencoded")
                .header("user-agent", USER_AGENT)
                .header("referer", "https://message.bilibili.com/")
                .header("origin", MESSAGE)
                .header("cookie", self.account.cookie_header().as_str())
                .send(form),
        )
    }

    pub(super) fn read(&self, peer: &str, sequence: &str) -> Result<Value> {
        self.validate_peer(peer)?;
        if !positive_id(sequence) {
            return Err("已读位置无效".into());
        }
        self.post(
            "/session_svr/v1/session_svr/update_ack",
            &[
                ("talker_id", peer),
                ("session_type", "1"),
                ("ack_seqno", sequence),
            ],
        )?;
        Ok(json!(true))
    }

    pub(super) fn send(
        &self,
        peer: &str,
        prepare: impl FnOnce() -> Result<(&'static str, String)>,
    ) -> Result<Value> {
        // Once posted, send_once always returns a receipt (including unknown). Only
        // preflight failures can be safely retried without checking the timeline.
        Ok(self
            .with_write(peer, || {
                let (kind, content) = prepare()?;
                self.send_once(peer, kind, &content)
            })
            .unwrap_or_else(|reason| send_result(Err(MutationError::Rejected(reason)))))
    }

    fn with_write(&self, peer: &str, write: impl FnOnce() -> Result<Value>) -> Result<Value> {
        self.validate_peer(peer)?;
        let key = (self.revision, peer.to_owned());
        let lock = || {
            self.catalog
                .messaging
                .pending
                .lock()
                .map_err(|_| "无法获取会话状态")
        };
        if !lock()?.insert(key.clone()) {
            return Err("该会话有操作正在进行".into());
        }
        let result = write();
        // Cleanup failure must never turn an accepted write into a retryable rejection.
        if let Ok(mut pending) = lock() {
            pending.remove(&key);
        }
        result
    }

    fn send_once(&self, peer: &str, kind: &str, content: &str) -> Result<Value> {
        let device = self.catalog.messaging.device(self.revision)?;
        let uid = self.account.uid();
        let path = self.catalog.signed_path(
            "/web_im/v1/web_im/send_msg",
            [
                ("w_sender_uid", uid),
                ("w_receiver_id", peer),
                ("w_dev_id", &device),
            ],
        )?;
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "系统时间无效")?
            .as_secs()
            .to_string();
        let result = self.post(
            &path,
            &[
                ("msg[sender_uid]", uid),
                ("msg[receiver_id]", peer),
                ("msg[receiver_type]", "1"),
                ("msg[msg_type]", kind),
                ("msg[msg_status]", "0"),
                ("msg[content]", content),
                ("msg[new_face_version]", "0"),
                ("msg[dev_id]", &device),
                ("msg[timestamp]", &timestamp),
                ("from_firework", "0"),
            ],
        );
        Ok(send_result(result))
    }
}

fn send_result(result: std::result::Result<Value, MutationError>) -> Value {
    match result {
        Ok(data) if id(&data["msg_key"]).is_some() => json!({"state":"sent"}),
        Err(MutationError::Rejected(message)) => json!({"state":"rejected","message":message}),
        _ => json!({"state":"unknown"}),
    }
}

fn more(data: &Value) -> bool {
    data["has_more"] == 1 || data["has_more"] == true
}

fn session_page(data: &Value) -> Result<Value> {
    let source = rows(data.get("session_list").ok_or("会话响应缺少列表")?)?;
    let mut items = Vec::new();
    for row in source {
        if row["session_type"] != 1 || row["system_msg_type"].as_i64().unwrap_or(0) != 0 {
            continue;
        }
        let peer = id(&row["talker_id"]).ok_or("私信缺少联系人")?;
        let last = &row["last_msg"];
        items.push(json!({
            "peer":peer, "unread":row["unread_count"].as_u64().unwrap_or_default(),
            "sequence":id(&row["max_seqno"]), "timestamp":last["timestamp"].as_u64(),
            "lastId":id(&last["msg_key"]),
            "preview":if last.is_null() { String::new() } else { message_body(last, last["msg_status"] == 1).text },
        }));
    }
    let cursor = source
        .last()
        .filter(|_| more(data))
        .and_then(|row| id(&row["session_ts"]));
    Ok(json!({"items":items,"cursor":cursor}))
}

#[derive(Default)]
struct MessageBody {
    text: String,
    image: Option<String>,
    media: Option<String>,
}

fn shared_media(kind: u64, body: &Value) -> Option<String> {
    // Only hand identifiers to the player, never a sender-supplied jump URL.
    match (kind, body["source"].as_u64()) {
        (7, Some(5)) | (11, _) => body["bvid"]
            .as_str()
            .filter(|bvid| valid_bvid(bvid))
            .map(String::from)
            .or_else(|| id(&body["id"]).map(|aid| format!("av{aid}"))),
        (7, Some(16)) => id(&body["id"]).map(|ep| format!("ep{ep}")),
        (14, _) if body["source"] == "直播" => {
            id(&body["sourceID"]).map(|room| format!("live{room}"))
        }
        _ => None,
    }
}

fn recall_target(row: &Value) -> Option<String> {
    if row["msg_type"] != 5 {
        return None;
    }
    let value = &row["content"];
    if let Some(key) = id(value) {
        return Some(key);
    }
    let decoded = value
        .as_str()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok());
    let body = decoded.as_ref().unwrap_or(value);
    id(body)
        .or_else(|| id(&body["msg_key"]))
        .or_else(|| id(&body["msgKey"]))
}

fn message_body(row: &Value, recalled: bool) -> MessageBody {
    let kind = row["msg_type"].as_u64().unwrap_or_default();
    if recalled || kind == 5 {
        return MessageBody {
            text: "消息已撤回".into(),
            ..Default::default()
        };
    }
    let raw = row["content"].as_str().unwrap_or_default();
    let body = serde_json::from_str::<Value>(raw).unwrap_or_default();
    let media = shared_media(kind, &body);
    let picture = match kind {
        2 => body["url"].as_str(),
        7 if media.is_some() => body["thumb"].as_str(),
        11 | 14 if media.is_some() => body["cover"].as_str(),
        _ => None,
    };
    let text = match kind {
        1 => body["content"].as_str(),
        2 => Some("[图片]"),
        7 | 11..=16 => body["title"].as_str(),
        _ => None,
    };
    MessageBody {
        text: text
            .unwrap_or(if media.is_some() {
                "[分享]"
            } else {
                "[暂不支持的消息]"
            })
            .to_owned(),
        image: picture.and_then(|url| thumbnail(url, "640w")),
        media,
    }
}

fn conversation_page(data: &Value, owner: &str, peer: &str) -> Result<Value> {
    let rows = rows(data.get("messages").ok_or("聊天响应缺少消息")?)?;
    let mut items = Vec::new();
    let recalls: HashSet<_> = rows.iter().filter_map(recall_target).collect();
    for row in rows {
        let sender = id(&row["sender_uid"]).ok_or("私信缺少发送人")?;
        let outgoing = sender == owner;
        let expected = if outgoing { peer } else { owner };
        if (!outgoing && sender != peer)
            || id(&row["receiver_id"]).as_deref() != Some(expected)
            || row["receiver_type"] != 1
        {
            return Err("私信与当前会话不符".into());
        }
        let sequence = id(&row["msg_seqno"]).ok_or("私信缺少序号")?;
        let key = id(&row["msg_key"]).ok_or("私信缺少标识")?;
        // A recall event changes its target and must not become a second chat bubble.
        if row["msg_type"] == 5 {
            continue;
        }
        let recalled = row["msg_status"] == 1 || recalls.contains(&key);
        let body = message_body(row, recalled);
        items.push(json!({
            "id":key, "sequence":sequence, "outgoing":outgoing, "text":body.text,
            "image":body.image, "media":body.media,
            "timestamp":row["timestamp"].as_u64(), "recalled":recalled,
        }));
    }
    let cursor = if more(data) {
        id(&data["min_seqno"])
    } else {
        None
    };
    Ok(json!({"items":items,"cursor":cursor,"recalls":recalls}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_non_user_sessions_but_uses_the_raw_page_boundary() {
        let data = json!({"has_more":1,"session_list":[
            {"session_type":1,"talker_id":33,"max_seqno":15934567890123456_u64,"unread_count":2},
            {"session_type":1,"system_msg_type":1,"talker_id":44},
            {"session_type":2,"talker_id":33,"session_ts":1705288500000000001_u64}
        ]});
        let page = session_page(&data).unwrap();
        assert_eq!(page["items"].as_array().unwrap().len(), 1);
        assert_eq!(page["items"][0]["sequence"], "15934567890123456");
        assert_eq!(page["cursor"], "1705288500000000001");
    }

    #[test]
    fn verifies_both_participants_and_never_includes_recalled_content() {
        let mut data = json!({"has_more":true,"min_seqno":"90","messages":[
            {"sender_uid":2,"receiver_id":1,"receiver_type":1,"msg_key":9007199254740993_u64,
             "msg_seqno":90,"msg_type":1,"content":"{\"content\":\"正文\"}"},
            {"sender_uid":1,"receiver_id":2,"receiver_type":1,"msg_key":99,"msg_seqno":91,
             "msg_type":1,"msg_status":1,"content":"{\"content\":\"撤回前\"}"}
        ]});
        let page = conversation_page(&data, "1", "2").unwrap();
        assert_eq!(page["items"][0]["id"], "9007199254740993");
        assert_eq!(page["items"][0]["text"], "正文");
        assert_eq!(page["cursor"], "90");
        assert!(!page.to_string().contains("撤回前"));
        data["messages"][0]["receiver_id"] = json!(3);
        assert!(conversation_page(&data, "1", "2").is_err());
    }

    #[test]
    fn resolves_only_supported_media_identifiers_and_cdn_covers() {
        let body = message_body(
            &json!({"msg_type":7, "content":json!({
            "source":5, "id":9007199254740993_u64, "title":"分享视频",
            "thumb":"//i0.hdslb.com/bfs/archive/a.jpg", "url":"https://example.org/"
        }).to_string()}),
            false,
        );
        assert_eq!(body.media.as_deref(), Some("av9007199254740993"));
        assert_eq!(
            body.image.as_deref(),
            Some("https://i0.hdslb.com/bfs/archive/a.jpg@640w.webp")
        );
        for (kind, content, expected) in [
            (11, json!({"bvid":"BV1Kb411W75N"}), Some("BV1Kb411W75N")),
            (7, json!({"source":16,"id":"42"}), Some("ep42")),
            (14, json!({"source":"直播","sourceID":77}), Some("live77")),
            (7, json!({"source":11,"id":"42"}), None),
            (7, json!({"source":5,"bvid":"offline:x","id":"0"}), None),
            (14, json!({"source":"直播","sourceID":"1?jump"}), None),
        ] {
            assert_eq!(shared_media(kind, &content).as_deref(), expected);
        }
    }

    #[test]
    fn suppresses_same_page_recalled_cards_in_any_order() {
        for content in ["99", r#""99""#, r#"{"msg_key":"99"}"#, r#"{"msgKey":99}"#] {
            let mut messages = vec![
                json!({"sender_uid":2,"receiver_id":1,"receiver_type":1,"msg_key":99,
                    "msg_seqno":1,"msg_type":7,"content":r#"{"source":5,"id":"33","title":"不应展示"}"#}),
                json!({"sender_uid":2,"receiver_id":1,"receiver_type":1,"msg_key":100,
                    "msg_seqno":2,"msg_type":5,"content":content}),
            ];
            for _ in 0..2 {
                let page = conversation_page(&json!({"messages":messages}), "1", "2").unwrap();
                assert_eq!(page["recalls"], json!(["99"]));
                assert_eq!(page["items"].as_array().unwrap().len(), 1);
                assert!(!page.to_string().contains("不应展示"));
                assert!(
                    page["items"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .all(|item| item["media"].is_null())
                );
                messages.reverse();
            }
        }
    }

    #[test]
    fn sends_a_flutter_compatible_video_card_without_a_jump_url() {
        let request: Request = serde_json::from_value(json!({
            "kind":"sendVideo", "peer":"55", "card":{
                "aid":"9007199254740993", "authorId":"88", "author":"作者", "title":"视频",
                "cover":"https://i0.hdslb.com/bfs/archive/a.jpg@480w_270h_1c.webp",
                "url":"https://example.org/"
            }
        }))
        .unwrap();
        let Request::SendVideo { card, .. } = request else {
            panic!()
        };
        let (kind, encoded) = Outgoing::Video(card).encode().unwrap();
        assert_eq!(kind, "7");
        assert_eq!(
            serde_json::from_str::<Value>(&encoded).unwrap(),
            json!({
                "id":"9007199254740993", "source":5, "title":"视频", "headline":"视频",
                "author_id":"88", "author":"作者", "thumb":"https://i0.hdslb.com/bfs/archive/a.jpg"
            })
        );
        let received = message_body(&json!({"msg_type":7,"content":encoded}), false);
        assert_eq!(received.media.as_deref(), Some("av9007199254740993"));
        assert!(received.image.is_some());
        assert_eq!(
            Outgoing::Text("附言".into()).encode().unwrap(),
            ("1", r#"{"content":"附言"}"#.to_owned())
        );
    }

    #[test]
    fn rejects_bad_card_ids_and_never_forwards_foreign_images() {
        let mut card = json!({"aid":"0","title":"标题","authorId":"77","author":"作者","cover":"https://example.org/a.jpg"});
        let encode = |value| Outgoing::Video(serde_json::from_value(value).unwrap()).encode();
        assert!(encode(card.clone()).is_err());
        card["aid"] = json!("123");
        let (_, content) = encode(card).unwrap();
        assert!(!content.contains("example.org"));
        assert!(Outgoing::Text(" ".into()).encode().is_err());
        assert!(Outgoing::Text("字".repeat(501)).encode().is_err());
    }

    #[test]
    fn requires_a_server_key_to_confirm_sending() {
        assert_eq!(send_result(Ok(json!({"msg_key":"99"})))["state"], "sent");
        assert_eq!(send_result(Ok(json!({})))["state"], "unknown");
        assert_eq!(send_result(Err(MutationError::Unknown))["state"], "unknown");
        assert_eq!(
            send_result(Err(MutationError::Rejected("拒绝".into())))["state"],
            "rejected"
        );
    }
}
