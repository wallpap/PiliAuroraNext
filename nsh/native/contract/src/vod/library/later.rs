use super::*;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum LaterChange {
    Add { aid: String },
    Remove { aids: Vec<String> },
    Clear { scope: ClearScope },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ClearScope {
    Invalid,
    Completed,
    All,
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum LaterReceipt {
    Saved,
    Unknown,
}

fn watch_later_page(data: &Value, page: u32) -> Result<Value> {
    let list = match data.get("list") {
        Some(Value::Null) => &[][..],
        Some(Value::Array(list)) => list,
        _ => return Err("稍后再看响应缺少条目".into()),
    };
    let items: Vec<_> = list
        .iter()
        .filter_map(|entry| {
            let aid = number_string(&entry["aid"])?;
            let video = card(entry)?;
            let seconds = entry["progress"].as_i64().unwrap_or_default();
            Some(json!({
                "aid": aid, "video": video, "completed": seconds == -1,
                "positionMs": u64::from(u32::try_from(seconds).unwrap_or_default()) * 1000,
            }))
        })
        .collect();
    // The count covers raw entries, including those without a playable card.
    let count = data["count"].as_u64();
    let has_more = !list.is_empty()
        && count.map_or(list.len() >= PAGE_SIZE, |total| {
            total > u64::from(page) * PAGE_SIZE as u64
        });
    Ok(json!({ "items": items, "hasMore": has_more, "count": count }))
}

impl Catalog {
    pub(in crate::vod) fn watch_later(
        &self,
        page: u32,
        keyword: &str,
        viewed: u8,
        ascending: bool,
        revision: Option<u32>,
    ) -> Result<Value> {
        let page = valid_page(page)?;
        let keyword = keyword.trim();
        if viewed > 2 || keyword.chars().count() > 80 {
            return Err("稍后再看筛选条件无效".into());
        }
        let session = self.role_account(Role::Main);
        if credentials(&session).is_none() {
            return Err("请先设置主账号".into());
        }
        if revision.is_some() && role_revision(&session) != revision {
            return Err("主账号已变更，请刷新".into());
        }
        let data = self.signed_role(
            "/x/v2/history/toview/web",
            &[
                ("pn", &page.to_string()),
                ("ps", &PAGE_SIZE.to_string()),
                ("viewed", &viewed.to_string()),
                ("key", keyword),
                ("asc", if ascending { "true" } else { "false" }),
                ("need_split", "true"),
                ("web_location", "333.881"),
            ],
            Role::Main,
            &session,
        )?;
        watch_later_page(&data, page)
    }

    pub(in crate::vod) fn manage_watch_later(
        &self,
        change: LaterChange,
        revision: u32,
    ) -> Result<LaterReceipt> {
        let _write = self
            .watch_later_write
            .try_lock()
            .map_err(|_| "正在保存稍后再看")?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新".into());
        }
        let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
        let mut fields = vec![("csrf", csrf)];
        let resources;
        let path = match &change {
            LaterChange::Add { aid } => {
                if !positive_id(aid) {
                    return Err("视频标识无效".into());
                }
                fields.push(("aid", aid));
                "/x/v2/history/toview/add"
            }
            LaterChange::Remove { aids } => {
                let mut seen = HashSet::new();
                if aids.is_empty() || aids.iter().any(|id| !positive_id(id) || !seen.insert(id)) {
                    return Err("请选择有效且不重复的视频".into());
                }
                resources = aids.join(",");
                fields.push(("resources", &resources));
                "/x/v2/history/toview/v2/dels"
            }
            LaterChange::Clear { scope } => {
                match scope {
                    ClearScope::Invalid => fields.push(("clean_type", "1")),
                    ClearScope::Completed => fields.push(("clean_type", "2")),
                    ClearScope::All => {}
                }
                "/x/v2/history/toview/clear"
            }
        };
        let result = self.post_for(path, &fields, &account);
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Ok(()) => Ok(LaterReceipt::Saved),
            Err(MutationError::Rejected(message)) => Err(message),
            Err(MutationError::Unknown) => Ok(LaterReceipt::Unknown),
        }
    }

    // Preserve the original single-item host contract for older bundles.
    pub(in crate::vod) fn save_watch_later(
        &self,
        aid: String,
        selected: bool,
        revision: u32,
    ) -> Result<Value> {
        let change = if selected {
            LaterChange::Add { aid }
        } else {
            LaterChange::Remove { aids: vec![aid] }
        };
        match self.manage_watch_later(change, revision)? {
            LaterReceipt::Saved => Ok(Value::Null),
            LaterReceipt::Unknown => Err("操作结果待确认，请到稍后再看刷新核对".into()),
        }
    }
}
