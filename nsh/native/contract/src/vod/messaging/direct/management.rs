use super::*;

#[cfg(test)]
mod tests;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Setting {
    Mute,
    ContentPush,
}

impl Setting {
    // The two link_setting endpoints use opposite switch polarities.
    fn enabled_value(self) -> u64 {
        match self {
            Self::Mute => 1,
            Self::ContentPush => 0,
        }
    }

    fn decode(self, peer: &str, data: &Value) -> Result<Value> {
        let value = match self {
            Self::Mute => {
                let rows = rows(data.get("uid_settings").ok_or("免打扰响应缺少设置")?)?;
                let row = match rows {
                    [] => return Ok(Value::Null),
                    [row] => row,
                    _ => return Err("免打扰响应包含多个联系人".into()),
                };
                if let Some(uid) = row.get("uid")
                    && id(uid).as_deref() != Some(peer)
                {
                    return Err("免打扰设置与联系人不符".into());
                }
                &row["setting"]
            }
            Self::ContentPush => match data["show_push_setting"].as_u64() {
                Some(0) => return Ok(Value::Null),
                Some(1) => &data["push_setting"],
                _ => return Err("无法确定是否支持内容推送".into()),
            },
        };
        match value.as_u64() {
            Some(bit @ 0..=1) => Ok(json!(bit == self.enabled_value())),
            _ => Err("联系人设置响应无效".into()),
        }
    }
}

impl Session<'_> {
    pub(in crate::vod::messaging) fn contact_setting(
        &self,
        peer: &str,
        setting: Setting,
    ) -> Result<Value> {
        self.validate_peer(peer)?;
        let csrf = self.account.csrf().ok_or("主账号缺少操作凭据")?;
        let mut params = vec![("csrf", csrf), ("csrf_token", csrf)];
        let path = match setting {
            Setting::Mute => {
                params.extend([("own_uid", self.account.uid()), ("uids_str", peer)]);
                "/link_setting/v1/link_setting/get_msg_dnd"
            }
            Setting::ContentPush => {
                params.push(("talker_uid", peer));
                "/link_setting/v1/link_setting/get_session_ss"
            }
        };
        setting.decode(peer, &self.get(&self.im_url(path), &params)?)
    }

    pub(in crate::vod::messaging) fn set_contact_setting(
        &self,
        peer: &str,
        setting: Setting,
        enabled: bool,
    ) -> Result<Value> {
        self.manage(peer, || {
            let bit = if u64::from(enabled) == setting.enabled_value() {
                "1"
            } else {
                "0"
            };
            let result = match setting {
                Setting::Mute => self.post(
                    "/link_setting/v1/link_setting/set_msg_dnd",
                    &[
                        ("uid", self.account.uid()),
                        ("dnd_uid", peer),
                        ("setting", bit),
                    ],
                ),
                Setting::ContentPush => self.post(
                    "/link_setting/v1/link_setting/set_push_ss",
                    &[("talker_uid", peer), ("setting", bit)],
                ),
            };
            Ok(receipt(result))
        })
    }

    pub(in crate::vod::messaging) fn remove_session(&self, peer: &str) -> Result<Value> {
        self.manage(peer, || {
            let csrf = self.account.csrf().ok_or("主账号缺少操作凭据")?;
            // As in Flutter, the signature covers the complete form, not the URL.
            let form = self.catalog.signed_params([
                ("talker_id", peer),
                ("session_type", "1"),
                ("build", "0"),
                ("mobi_app", "web"),
                ("csrf", csrf),
                ("csrf_token", csrf),
            ])?;
            Ok(receipt(self.post_encoded(
                "/session_svr/v1/session_svr/remove_session",
                &form,
            )))
        })
    }

    fn manage(&self, peer: &str, write: impl FnOnce() -> Result<Value>) -> Result<Value> {
        Ok(self
            .with_write(peer, write)
            .unwrap_or_else(|reason| receipt(Err(MutationError::Rejected(reason)))))
    }
}

fn receipt(result: std::result::Result<Value, MutationError>) -> Value {
    match result {
        Ok(_) => json!({"state":"saved"}),
        Err(MutationError::Rejected(message)) => json!({"state":"rejected", "message":message}),
        Err(MutationError::Unknown) => json!({"state":"unknown"}),
    }
}
