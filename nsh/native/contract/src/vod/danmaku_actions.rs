use super::library::MutationError;
use super::*;
use serde_json::json;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DanmakuAction {
    Send {
        bvid: String,
        ms: u32,
        text: String,
        mode: u8,
        color: u32,
        size: u8,
    },
    Stats {
        id: String,
    },
    Like {
        id: String,
        liked: bool,
    },
    Recall {
        id: String,
    },
    Report {
        id: String,
        reason: u8,
        content: String,
    },
}

impl Catalog {
    pub(super) fn danmaku_action(
        &self,
        cid: &str,
        revision: u32,
        action: DanmakuAction,
    ) -> Result<Value> {
        use DanmakuAction::*;
        if !positive_id(cid) {
            return Err("弹幕视频无效".into());
        }
        let _guard = if matches!(action, Stats { .. }) {
            None
        } else {
            Some(
                self.danmaku_write
                    .try_lock()
                    .map_err(|_| "弹幕操作进行中")?,
            )
        };
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更".into());
        }
        if let Stats { id } | Like { id, .. } | Recall { id } | Report { id, .. } = &action
            && !positive_id(id)
        {
            return Err("弹幕编号无效".into());
        }
        if let Stats { id } = &action {
            let data = self.get_data_for(
                "/x/v2/dm/thumbup/stats",
                &[("oid", cid), ("ids", id)],
                Some(&account),
            )?;
            self.check_role(Role::Main, Some(revision))?;
            let stat = &data[id.as_str()];
            let likes = stat["likes"].as_u64().ok_or("点赞数量无效")?;
            let liked = stat["user_like"].as_i64().ok_or("点赞状态无效")? != 0;
            return Ok(json!({"likes":likes,"liked":liked}));
        }
        let csrf = account.csrf().ok_or("请重新登录主账号")?;
        let reply = match &action {
            Send {
                bvid,
                ms,
                text,
                mode,
                color,
                size,
            } => {
                if !valid_bvid(bvid)
                    || *ms >= 360_000_000
                    || text.trim().is_empty()
                    || text.chars().count() > 100
                    || text.chars().any(char::is_control)
                    || !matches!(mode, 1 | 4 | 5)
                    || *color > 0xffffff
                    || !matches!(size, 18 | 25)
                {
                    return Ok(json!({"state":"rejected","message":"发送内容或弹幕参数无效"}));
                }
                let rnd = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_micros()
                    .to_string();
                self.post_data_for(
                    "/x/v2/dm/post",
                    &[
                        ("type", "1"),
                        ("oid", cid),
                        ("bvid", bvid),
                        ("msg", text),
                        ("progress", &ms.to_string()),
                        ("mode", &mode.to_string()),
                        ("fontsize", &size.to_string()),
                        ("color", &color.to_string()),
                        ("rnd", &rnd),
                        ("csrf", csrf),
                    ],
                    &account,
                )
            }
            Like { id, liked } => self.post_data_for(
                "/x/v2/dm/thumbup/add",
                &[
                    ("op", if *liked { "1" } else { "2" }),
                    ("oid", cid),
                    ("dmid", id),
                    ("platform", "web_player"),
                    ("csrf", csrf),
                ],
                &account,
            ),
            Recall { id } => self.post_data_for(
                "/x/dm/recall",
                &[("dmid", id), ("cid", cid), ("type", "1"), ("csrf", csrf)],
                &account,
            ),
            Report {
                id,
                reason,
                content,
            } => {
                if !(1..=13).contains(reason)
                    || (*reason == 11 && content.trim().is_empty())
                    || content.chars().count() > 200
                {
                    return Ok(json!({"state":"rejected","message":"请检查举报理由"}));
                }
                self.post_data_for(
                    "/x/dm/report/add",
                    &[
                        ("dmid", id),
                        ("cid", cid),
                        ("originCid", cid),
                        ("reason", &reason.to_string()),
                        ("block", "false"),
                        ("content", content),
                        ("csrf", csrf),
                    ],
                    &account,
                )
            }
            Stats { .. } => unreachable!(),
        };
        if matches!(action, Send { .. } | Recall { .. })
            && !matches!(reply, Err(MutationError::Rejected(_)))
        {
            self.danmaku_cache.invalidate(cid);
        }
        self.check_role(Role::Main, Some(revision))?;
        Ok(match reply {
            Err(MutationError::Rejected(message)) => json!({"state":"rejected","message":message}),
            Err(MutationError::Unknown) => json!({"state":"unknown"}),
            Ok(data) if matches!(action, Send { .. }) => {
                match data["dmid"].as_u64().filter(|id| *id > 0) {
                    Some(id) => json!({"state":"saved","id":id.to_string()}),
                    None => json!({"state":"unknown"}),
                }
            }
            Ok(_) => json!({"state":"saved"}),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::tests::sample_profile;
    use crate::vod::test_http::serve;
    use std::{net::TcpListener, thread};

    #[test]
    fn binds_actions_to_main_account_and_distinguishes_uncertain_receipts() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            profile: Some(sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let rev = catalog.main_account().unwrap().0;
        let call = |operation: Value| {
            catalog.query(serde_json::from_value(json!({"action":"danmakuAction","cid":"11","roleRevision":rev,"operation":operation})).unwrap()).unwrap()
        };
        assert!(
            catalog
                .danmaku_action("11", rev + 1, DanmakuAction::Recall { id: "42".into() })
                .is_err()
        );
        let server = thread::spawn(move || {
            for (route, field, body) in [
                (
                    "/x/v2/dm/post",
                    "progress=1234",
                    r#"{"code":0,"data":{"dmid":9007199254740993}}"#,
                ),
                (
                    "/x/v2/dm/thumbup/stats",
                    "",
                    r#"{"code":0,"data":{"42":{"likes":3,"user_like":1}}}"#,
                ),
                ("/x/v2/dm/thumbup/add", "op=2", r#"{"code":0}"#),
                ("/x/dm/report/add", "reason=6", r#"{"code":-1}"#),
                ("/x/dm/recall", "dmid=42", "{}"),
            ] {
                let (path, form) = serve(&listener, body, || {});
                assert!(path.contains(route));
                if field.is_empty() {
                    assert!(path.contains("oid=11&ids=42"));
                } else {
                    assert!(form.contains(field) && form.contains("csrf=sample-a"));
                }
            }
        });
        assert_eq!(
            call(
                json!({"kind":"send","bvid":"BV1Kb411W75N","ms":1234,"text":"好","mode":1,"size":25,"color":1})
            )["id"],
            "9007199254740993"
        );
        assert_eq!(call(json!({"kind":"stats","id":"42"}))["liked"], true);
        assert_eq!(
            call(json!({"kind":"like","id":"42","liked":false}))["state"],
            "saved"
        );
        assert_eq!(
            call(json!({"kind":"report","id":"42","reason":6,"content":""}))["state"],
            "rejected"
        );
        assert_eq!(call(json!({"kind":"recall","id":"42"}))["state"], "unknown");
        server.join().unwrap();
    }
}
