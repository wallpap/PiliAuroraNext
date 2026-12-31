use super::*;

#[cfg(test)]
mod tests;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct VoteLink {
    pub start: usize,
    pub title: String,
    pub id: String,
}

impl VoteLink {
    pub fn validate(&self) -> Result<()> {
        vote_id(&self.id)?;
        if !valid_label(&self.title, 32) {
            return Err("投票标题无效".into());
        }
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct VoteDraft {
    title: String,
    description: String,
    picture: bool,
    choices: usize,
    deadline: u64,
    options: Vec<VoteOption>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct VoteOption {
    text: String,
    image: String,
}

fn vote_id(value: &str) -> Result<u64> {
    value
        .parse::<u64>()
        .ok()
        .filter(|id| *id > 0 && id.to_string() == value)
        .ok_or_else(|| "投票标识无效".into())
}

fn valid_label(text: &str, limit: usize) -> bool {
    !text.trim().is_empty()
        && !text.chars().any(char::is_control)
        && text.encode_utf16().count() <= limit
}

impl VoteDraft {
    fn validate(&self) -> Result<()> {
        if !valid_label(&self.title, 32) || self.description.encode_utf16().count() > 100 {
            return Err("投票标题或说明无效".into());
        }
        if !(2..=20).contains(&self.options.len())
            || !(1..=self.options.len()).contains(&self.choices)
        {
            return Err("投票选项数量无效".into());
        }
        for option in &self.options {
            if !valid_label(&option.text, 20)
                || (self.picture && !pictures::valid_image_url(&option.image))
            {
                return Err("请填写完整的投票选项".into());
            }
        }
        Ok(())
    }

    fn from_info(info: &Value, id: u64, publisher: &str) -> Result<Self> {
        const INVALID: &str = "投票信息不完整";
        if blacklist::uid(&info["vote_id"]) != Some(id) {
            return Err("投票结果与目标不符".into());
        }
        if !info["vote_publisher"].is_null()
            && blacklist::uid(&info["vote_publisher"]) != publisher.parse().ok()
        {
            return Err("只能编辑自己的投票".into());
        }
        let mut indices = HashSet::new();
        let mut options = Vec::new();
        for option in info["options"].as_array().ok_or(INVALID)? {
            if !indices.insert(option["opt_idx"].as_u64().ok_or(INVALID)?) {
                return Err(INVALID.into());
            }
            options.push(VoteOption {
                text: option["opt_desc"].as_str().ok_or(INVALID)?.to_owned(),
                image: option["img_url"]
                    .as_str()
                    .and_then(image_source)
                    .unwrap_or_default(),
            });
        }
        let picture = match &info["type"] {
            Value::Null => options
                .first()
                .is_some_and(|option| !option.image.is_empty()),
            kind => match kind.as_u64() {
                Some(0) => false,
                Some(1) => true,
                _ => return Err(INVALID.into()),
            },
        };
        let draft = Self {
            title: info["title"].as_str().ok_or(INVALID)?.to_owned(),
            description: info["desc"].as_str().unwrap_or_default().to_owned(),
            picture,
            choices: info["choice_cnt"]
                .as_u64()
                .and_then(|value| usize::try_from(value).ok())
                .ok_or(INVALID)?,
            deadline: info["end_time"]
                .as_u64()
                .filter(|time| *time > 0 && *time <= 253402300799)
                .ok_or(INVALID)?,
            options,
        };
        draft.validate()?;
        Ok(draft)
    }

    fn payload(&self, id: Option<u64>, publisher: u64, now: u64) -> Result<Value> {
        self.validate()?;
        let duration = self.deadline.saturating_sub(now);
        if duration < 300 {
            return Err("截止时间至少需要五分钟".into());
        }
        let options: Vec<_> = self
            .options
            .iter()
            .map(|option| {
                let image = if self.picture {
                    option.image.as_str()
                } else {
                    ""
                };
                json!({"opt_desc": option.text, "img_url": image})
            })
            .collect();
        let mut info = json!({
            "title":self.title, "desc":self.description, "type":u8::from(self.picture),
            "choice_cnt":self.choices, "duration":duration, "options":options,
            "only_fans_level":0, "vote_publisher":publisher,
        });
        if let Some(id) = id {
            info["vote_id"] = json!(id);
        }
        Ok(json!({"vote_info":info}))
    }
}

impl Catalog {
    pub(in crate::vod) fn dynamic_vote_draft(&self, id: &str, revision: u32) -> Result<VoteDraft> {
        let target = vote_id(id)?;
        let account = self.dynamics_account(revision)?;
        let result = self.get_data_from(
            "/x/vote/vote_info",
            &[("vote_id", id)],
            Some(&account),
            DYNAMICS_REFERER,
        );
        self.check_role(Role::Main, Some(revision))?;
        VoteDraft::from_info(&result?["vote_info"], target, account.uid())
    }

    pub(in crate::vod) fn save_dynamic_vote(
        &self,
        id: Option<&str>,
        draft: VoteDraft,
        revision: u32,
    ) -> Result<Value> {
        let target = id.map(vote_id).transpose()?;
        let _write = self
            .dynamic_publish_write
            .try_lock()
            .map_err(|_| "正在提交动态，请稍候")?;
        let account = self.dynamics_account(revision)?;
        let publisher = account.uid().parse().map_err(|_| "主账号标识无效")?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "系统时间无效")?
            .as_secs();
        let payload = draft.payload(target, publisher, now)?;
        let path = if target.is_some() {
            "/x/vote/update"
        } else {
            "/x/vote/create"
        };
        let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
        let query = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("csrf", csrf)
            .finish();
        self.check_role(Role::Main, Some(revision))?;
        let result = self.post_dynamic_json(path, &query, &payload, &account);
        self.check_role(Role::Main, Some(revision))?;
        Ok(vote_receipt(result, target))
    }
}

fn vote_receipt(result: std::result::Result<Value, MutationError>, target: Option<u64>) -> Value {
    let data = match result {
        Ok(data) => data,
        Err(MutationError::Rejected(message)) => {
            return json!({"state":"rejected", "message":message});
        }
        Err(MutationError::Unknown) => return json!({"state":"unknown"}),
    };
    // Updates may acknowledge the operation without repeating the ID. A create always needs one.
    let saved = match &data["vote_id"] {
        Value::Null if data.is_object() || data.is_null() => target,
        id => id
            .as_u64()
            .filter(|id| *id != 0 && target.is_none_or(|expected| expected == *id)),
    };
    match saved {
        Some(id) => json!({"state":"saved", "id":id.to_string()}),
        None => json!({"state":"unknown"}),
    }
}
