use super::*;

#[cfg(test)]
mod tests;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProfileEdit {
    Rename { from: String, value: String },
    Sign { value: String },
    Sex { value: u8 },
    Birthday { value: String },
    Avatar { data: String },
}

fn parameters() -> Vec<(&'static str, &'static str)> {
    vec![
        ("build", "2001100"),
        ("c_locale", "zh_CN"),
        ("channel", "master"),
        ("mobi_app", "android_hd"),
        ("platform", "android"),
        ("s_locale", "zh_CN"),
        (
            "statistics",
            r#"{"appId":5,"platform":3,"version":"2.0.1","abtest":""}"#,
        ),
    ]
}

fn details(data: &Value, account: &Credentials) -> Result<Value> {
    if blacklist::uid(&data["mid"]) != account.uid().parse().ok() {
        return Err("账号资料与主账号不符".into());
    }
    let coins = data["coins"]
        .as_f64()
        .filter(|n| n.is_finite() && *n >= 0.0);
    if !data["coins"].is_null() && coins.is_none() {
        return Err("账号资料中的硬币余额无效".into());
    }
    Ok(json!({
        "mid": account.uid(),
        "name": data["name"].as_str().filter(|s| !s.trim().is_empty()),
        "sign": data["sign"].as_str(),
        "face": data["face"].as_str().and_then(image_source),
        "coins": coins,
        "sex": data["sex"].as_u64().filter(|n| *n <= 2),
        "birthday": data["birthday"].as_str().filter(|day| valid_birthday(day)),
        "canEdit": account.app_access().is_some(),
        "canUpload": account.csrf().is_some(),
    }))
}

fn valid_birthday(value: &str) -> bool {
    if value.len() != 10
        || !value.bytes().enumerate().all(|(index, byte)| match index {
            4 | 7 => byte == b'-',
            _ => byte.is_ascii_digit(),
        })
    {
        return false;
    }
    let year = value[..4].parse::<u32>().unwrap_or_default();
    let month = value[5..7].parse::<u32>().unwrap_or_default();
    let day = value[8..].parse::<u32>().unwrap_or_default();
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let days = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        _ => 0,
    };
    year > 0 && (1..=days).contains(&day)
}

impl Catalog {
    fn read_profile(&self, account: &Credentials, revision: u32) -> Result<Value> {
        let query = Credentials::app_query(Some(account), parameters())?;
        let url = Zeroizing::new(format!(
            "{}/x/v2/account/myinfo?{}",
            self.app_origin,
            query.as_str()
        ));
        let response = self.get_url(&url, REFERER, Some(account), REQUEST_TIMEOUT);
        self.check_role(Role::Main, Some(revision))?;
        details(&Self::decode_data(response?)?, account)
    }

    pub(in crate::vod) fn profile_details(&self, mid: &str, revision: u32) -> Result<Value> {
        let account = self.space_owner(mid, revision)?;
        self.read_profile(&account, revision)
    }

    pub(in crate::vod) fn edit_profile(
        &self,
        mid: &str,
        revision: u32,
        edit: ProfileEdit,
    ) -> Result<Value> {
        let _guard = self
            .profile_write
            .try_lock()
            .map_err(|_| "正在提交账号资料")?;
        let account = self.space_owner(mid, revision)?;
        let request = match edit {
            ProfileEdit::Avatar { data } => {
                let path = csrf_path("/x/member/web/face/update", &account)?;
                let (boundary, body, kind) = dynamics::picture_upload(
                    &data,
                    "face",
                    &[("dopost", "save"), ("DisplayRank", "10000")],
                )?;
                if kind == "gif" {
                    return Err("头像不能使用 GIF".into());
                }
                self.check_role(Role::Main, Some(revision))?;
                self.agent
                    .post(format!("{}{}", self.origin, path.as_str()))
                    .header("user-agent", USER_AGENT)
                    .header("referer", REFERER)
                    .header("cookie", account.cookie_header().as_str())
                    .header(
                        "content-type",
                        format!("multipart/form-data; boundary={boundary}"),
                    )
                    .send(body.as_slice())
            }
            edit => {
                let (path, form) = self.profile_form(&account, revision, edit)?;
                self.check_role(Role::Main, Some(revision))?;
                self.agent
                    .post(format!("{}/x/member/app/{path}/update", self.origin))
                    .header("user-agent", USER_AGENT)
                    .header("app-key", "android_hd")
                    .header("cookie", account.cookie_header().as_str())
                    .header("content-type", "application/x-www-form-urlencoded")
                    .send(form.as_str())
            }
        };
        let result = library::decode_mutation(request);
        self.check_role(Role::Main, Some(revision))?;
        Ok(save_receipt(result))
    }

    fn profile_form(
        &self,
        account: &Credentials,
        revision: u32,
        edit: ProfileEdit,
    ) -> Result<(&'static str, Zeroizing<String>)> {
        if account.app_access().is_none() {
            return Err("修改资料需要重新登录主账号".into());
        }
        let (path, field, value) = match edit {
            ProfileEdit::Rename { from, value } => {
                let name = value.trim();
                if name.is_empty()
                    || name == from
                    || name.chars().count() > 16
                    || name.contains(['\r', '\n'])
                {
                    return Err("请输入与原昵称不同的 1–16 个字符".into());
                }
                // Renaming costs coins. Recheck the exact name the user saw before posting.
                let current = self.read_profile(account, revision)?;
                if current["name"].as_str() != Some(&from) {
                    return Err("昵称已变化，请刷新资料后再确认".into());
                }
                if current["coins"].as_f64().unwrap_or_default() < 6.0 {
                    return Err("修改昵称需要 6 枚硬币，余额不足".into());
                }
                ("uname", "uname", name.to_owned())
            }
            ProfileEdit::Sign { value } if value.chars().count() <= 70 => {
                ("sign", "user_sign", value)
            }
            ProfileEdit::Sex { value } if value <= 2 => ("sex", "sex", value.to_string()),
            ProfileEdit::Birthday { value } if valid_birthday(&value) => {
                ("birthday", "birthday", value)
            }
            _ => return Err("账号资料内容无效".into()),
        };
        let mut fields = parameters();
        fields.push((field, &value));
        Ok((path, account.app_form(fields)?))
    }
}
