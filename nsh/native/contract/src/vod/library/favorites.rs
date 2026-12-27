use super::*;

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FolderInfo {
    id: String,
    title: String,
    intro: String,
    public: bool,
    default_folder: bool,
    count: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    title: String,
    intro: String,
    public: bool,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum FolderChange {
    Create { draft: Draft },
    Edit { original: FolderInfo, draft: Draft },
    Delete { original: FolderInfo },
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SubscriptionKind {
    Folder,
    Season,
}

// Older personal-library requests can omit a revision but still require a main
// account. A public space opened as a guest must stay anonymous.
enum FolderReader {
    Library(Option<u32>),
    Space(Option<u32>),
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SubscriptionTarget {
    Folder { id: String },
    Season { aid: String, bvid: String },
}

impl SubscriptionKind {
    fn key(&self, id: &str) -> String {
        match self {
            Self::Folder => format!("folder:{id}"),
            Self::Season => format!("season:{id}"),
        }
    }
}

impl Draft {
    fn validate(&self) -> Result<()> {
        let title = self.title.trim();
        if title.is_empty() || title.chars().count() > 20 || title.chars().any(char::is_control) {
            return Err("收藏夹名称须为 1 至 20 个字符".into());
        }
        if self.intro.chars().count() > 200 {
            return Err("收藏夹简介最多 200 个字符".into());
        }
        Ok(())
    }
}

impl Catalog {
    fn favorites_account(&self, expected: Option<u32>) -> Result<(u32, Arc<Credentials>)> {
        let (revision, account) = self.main_account()?;
        if expected.is_some_and(|expected| expected != revision) {
            return Err("主账号已变更，请刷新收藏状态".into());
        }
        Ok((revision, account))
    }

    fn read_folder_info(
        &self,
        id: &str,
        revision: u32,
        account: &Credentials,
    ) -> Result<(FolderInfo, String)> {
        if !positive_id(id) {
            return Err("收藏夹标识无效".into());
        }
        let response = self.account_data("/x/v3/fav/folder/info", &[("media_id", id)], account);
        self.check_role(Role::Main, Some(revision))?;
        let data = response?;
        let owner = number_string(&data["mid"]).or_else(|| number_string(&data["upper"]["mid"]));
        if number_string(&data["id"]).as_deref() != Some(id)
            || owner.as_deref() != Some(account.uid())
        {
            return Err("收藏夹与当前主账号不匹配".into());
        }
        let attr = data["attr"].as_u64().ok_or("收藏夹缺少属性")?;
        let intro = match &data["intro"] {
            Value::Null => String::new(),
            Value::String(text) => text.clone(),
            _ => return Err("收藏夹简介无效".into()),
        };
        let info = FolderInfo {
            id: id.to_owned(),
            title: data["title"].as_str().ok_or("收藏夹缺少名称")?.to_owned(),
            intro,
            public: attr & 1 == 0,
            default_folder: attr & 2 == 0,
            count: data["media_count"].as_u64().ok_or("收藏夹缺少数量")?,
        };
        let cover = data["cover"].as_str().ok_or("收藏夹缺少封面信息")?;
        Ok((info, cover.to_owned()))
    }

    pub(in crate::vod) fn folder_info(&self, id: &str, revision: u32) -> Result<FolderInfo> {
        let (_, account) = self.favorites_account(Some(revision))?;
        self.read_folder_info(id, revision, &account)
            .map(|(info, _)| info)
    }

    pub(in crate::vod) fn manage_folder(
        &self,
        change: FolderChange,
        revision: u32,
    ) -> Result<Receipt> {
        let _write = self
            .favorite_write
            .try_lock()
            .map_err(|_| "正在保存收藏，请稍后再试")?;
        let (_, account) = self.favorites_account(Some(revision))?;
        let csrf = account.csrf().ok_or("主账号缺少收藏凭据")?;
        // Read under the membership lock. Keep the latest cover entirely on
        // the host and check the snapshot shown by the editor before posting.
        let (path, draft, original) = match &change {
            FolderChange::Create { draft } => ("/x/v3/fav/folder/add", draft, None),
            FolderChange::Edit { original, draft } => {
                if original.default_folder
                    && (draft.title != original.title || draft.intro != original.intro)
                {
                    return Err("默认收藏夹仅支持修改公开状态".into());
                }
                ("/x/v3/fav/folder/edit", draft, Some(original))
            }
            FolderChange::Delete { original } => {
                if original.default_folder {
                    return Err("无法删除默认收藏夹".into());
                }
                self.check_folder(original, revision, &account)?;
                let result = self.post_for(
                    "/x/v3/fav/folder/del",
                    &[
                        ("media_ids", &original.id),
                        ("platform", "web"),
                        ("csrf", csrf),
                    ],
                    &account,
                );
                self.check_role(Role::Main, Some(revision))?;
                return receipt(result);
            }
        };
        draft.validate()?;
        let mut fields = vec![
            ("title", draft.title.trim()),
            ("intro", draft.intro.as_str()),
            ("privacy", if draft.public { "0" } else { "1" }),
            ("csrf", csrf),
        ];
        let mut cover = String::new();
        if let Some(info) = original {
            cover = self.check_folder(info, revision, &account)?;
            fields.push(("media_id", &info.id));
        }
        fields.push(("cover", &cover));
        let result = self.post_data_for(path, &fields, &account);
        self.check_role(Role::Main, Some(revision))?;
        receipt(result.and_then(|data| {
            let id = number_string(&data["id"]).ok_or(MutationError::Unknown)?;
            if original.is_some_and(|info| info.id != id)
                || data["title"].as_str() != Some(draft.title.trim())
                || data["attr"].as_u64().map(|attr| attr & 1 == 0) != Some(draft.public)
            {
                return Err(MutationError::Unknown);
            }
            Ok(())
        }))
    }

    fn check_folder(
        &self,
        original: &FolderInfo,
        revision: u32,
        account: &Credentials,
    ) -> Result<String> {
        let (current, cover) = self.read_folder_info(&original.id, revision, account)?;
        if current != *original {
            return Err("收藏夹已变更，请重新打开后核对".into());
        }
        Ok(cover)
    }

    pub(in crate::vod) fn folders(
        &self,
        aid: Option<&str>,
        expected: Option<u32>,
    ) -> Result<Value> {
        let (revision, account) = self.favorites_account(expected)?;
        let result = self.read_folders(aid, &account);
        self.check_role(Role::Main, Some(revision))?;
        Ok(json!(result?))
    }

    fn read_folders(&self, aid: Option<&str>, account: &Credentials) -> Result<Vec<Value>> {
        let mut parameters = vec![("up_mid", account.uid())];
        if let Some(aid) = aid {
            if !positive_id(aid) {
                return Err("视频标识无效".into());
            }
            parameters.extend([("rid", aid), ("type", "2")]);
        }
        let data = self.account_data("/x/v3/fav/folder/created/list-all", &parameters, account)?;
        Self::folder_rows(&data, false)
    }

    pub(in crate::vod) fn folder_directory(
        &self,
        page: u32,
        revision: Option<u32>,
        collected: bool,
        mid: Option<&str>,
    ) -> Result<Value> {
        let pn = valid_page(page)?.to_string();
        let session = self.main_reader(revision)?;
        let account = credentials(&session);
        let target = mid
            .or_else(|| account.map(Credentials::uid))
            .ok_or("请先设置主账号")?;
        if !crate::profile::valid_uid(target) {
            return Err("用户标识无效".into());
        }
        let ps = PAGE_SIZE.to_string();
        let mut params = vec![("pn", pn.as_str()), ("ps", &ps), ("up_mid", target)];
        let path = if collected {
            params.push(("platform", "web"));
            "/x/v3/fav/folder/collected/list"
        } else {
            "/x/v3/fav/folder/created/list"
        };
        let result = self.get_data_for(path, &params, account);
        self.check_role(Role::Main, role_revision(&session))?;
        let data = result?;
        let items = Self::folder_rows(&data, collected)?;
        let len = data["list"].as_array().map_or(0, Vec::len);
        if mid.is_some() && data["has_more"] == true && len == 0 {
            return Err("收藏分页缺少列表".into());
        }
        let more = data["has_more"]
            .as_bool()
            .unwrap_or_else(|| has_next_page(page, len, data["count"].as_u64()));
        let mut result = json!({"items": items, "hasMore": more, "total": data["count"].as_u64()});
        if collected {
            result["complete"] = json!(len == items.len() && data["has_more"].is_boolean());
        }
        Ok(result)
    }

    fn folder_rows(data: &Value, collected: bool) -> Result<Vec<Value>> {
        let list = match data.get("list") {
            Some(Value::Null) => return Ok(Vec::new()),
            Some(Value::Array(list)) => list,
            _ => return Err("收藏响应缺少收藏夹".into()),
        };
        Ok(list
            .iter()
            .filter_map(|folder| {
                let id = blacklist::uid(&folder["id"])?.to_string();
                let title = folder["title"].as_str()?;
                let mut row = json!({
                    "id": id,
                    "title": title,
                    "cover": folder["cover"].as_str().and_then(|path| thumbnail(path, "480w_270h_1c")),
                    "count": folder["media_count"].as_u64().unwrap_or_default(),
                    "selected": folder["fav_state"].as_u64() == Some(1),
                });
                if let Some(attr) = folder["attr"].as_u64() {
                    row["public"] = json!(attr & 1 == 0);
                }
                row["invalid"] = json!(folder["state"].as_u64() == Some(1));
                if collected {
                    row["kind"] = match folder["type"].as_u64() {
                        Some(11) => json!(SubscriptionKind::Folder),
                        Some(21) => json!(SubscriptionKind::Season),
                        _ => return None,
                    };
                    row["author"] = json!(folder["upper"]["name"].as_str().unwrap_or_default());
                    let author = blacklist::uid(&folder["upper"]["mid"]).or_else(|| blacklist::uid(&folder["mid"]));
                    row["authorId"] = json!(author.map(|id| id.to_string()));
                    row["views"] = json!(subscription_views(folder));
                }
                Some(row)
            })
            .collect())
    }

    pub(in crate::vod) fn subscription_state(
        &self,
        target: SubscriptionTarget,
        revision: u32,
    ) -> Result<bool> {
        let (_, account) = self.favorites_account(Some(revision))?;
        // A reopened panel must wait for the previous write, but its network
        // read should not hold up unrelated favorite edits.
        drop(
            self.favorite_write
                .try_lock()
                .map_err(|_| "正在保存收藏，请稍后重试")?,
        );
        let data = match &target {
            SubscriptionTarget::Folder { id } if positive_id(id) => {
                self.account_data("/x/v3/fav/folder/info", &[("media_id", id)], &account)
            }
            SubscriptionTarget::Season { aid, bvid } if positive_id(aid) && valid_bvid(bvid) => {
                self.account_data(
                    "/x/web-interface/archive/relation",
                    &[("aid", aid), ("bvid", bvid)],
                    &account,
                )
            }
            _ => return Err("订阅标识无效".into()),
        };
        self.check_role(Role::Main, Some(revision))?;
        let data = data?;
        match target {
            SubscriptionTarget::Folder { id } => {
                if blacklist::uid(&data["id"]) != id.parse().ok() {
                    return Err("收藏夹信息不匹配，请刷新".into());
                }
                match data["fav_state"].as_u64() {
                    Some(0) => Ok(false),
                    Some(1) => Ok(true),
                    _ => Err("收藏夹订阅状态不完整".into()),
                }
            }
            SubscriptionTarget::Season { .. } => data["season_fav"]
                .as_bool()
                .ok_or_else(|| "合集订阅状态不完整".into()),
        }
    }

    pub(in crate::vod) fn set_subscription(
        &self,
        kind: SubscriptionKind,
        id: &str,
        selected: bool,
        revision: u32,
    ) -> Result<Receipt> {
        if !positive_id(id) {
            return Err("订阅标识无效".into());
        }
        let _write = self
            .favorite_write
            .try_lock()
            .map_err(|_| "正在保存收藏，请稍后再试")?;
        let (_, account) = self.favorites_account(Some(revision))?;
        let csrf = account.csrf().ok_or("主账号缺少收藏凭据")?;
        let result = match kind {
            SubscriptionKind::Folder => self.post_for(
                if selected {
                    "/x/v3/fav/folder/fav"
                } else {
                    "/x/v3/fav/folder/unfav"
                },
                &[("media_id", id), ("csrf", csrf)],
                &account,
            ),
            SubscriptionKind::Season => self.post_for(
                if selected {
                    "/x/v3/fav/season/fav"
                } else {
                    "/x/v3/fav/season/unfav"
                },
                &[("platform", "web"), ("season_id", id), ("csrf", csrf)],
                &account,
            ),
        };
        self.check_role(Role::Main, Some(revision))?;
        let receipt = receipt(result)?;
        if !selected
            && matches!(receipt, Receipt::Saved)
            && let Some(profile) = &self.profile
        {
            // A local storage failure must not turn a completed remote write into a retry.
            let _ = profile.store_hidden(revision, &kind.key(id), &[]);
        }
        Ok(receipt)
    }

    pub(in crate::vod) fn hide_subscription_media(
        &self,
        kind: SubscriptionKind,
        id: &str,
        aids: Vec<String>,
        revision: u32,
    ) -> Result<Value> {
        if !positive_id(id)
            || aids.len() > PAGE_SIZE * 100
            || !aids.iter().all(|aid| positive_id(aid))
        {
            return Err("订阅隐藏条目无效".into());
        }
        let _write = self
            .favorite_write
            .try_lock()
            .map_err(|_| "正在保存收藏，请稍后再试")?;
        let ids = aids
            .iter()
            .map(|aid| aid.parse::<u64>().expect("validated id"))
            .collect::<Vec<_>>();
        let count = self
            .profile
            .as_ref()
            .ok_or("请先设置主账号")?
            .store_hidden(revision, &kind.key(id), &ids)?;
        self.check_role(Role::Main, Some(revision))?;
        Ok(json!(count))
    }

    fn hidden_subscription_media(
        &self,
        kind: SubscriptionKind,
        id: &str,
        revision: u32,
    ) -> Result<std::collections::BTreeSet<u64>> {
        self.profile
            .as_ref()
            .ok_or("请先设置主账号")?
            .hidden_media(revision, &kind.key(id))
    }

    pub(in crate::vod) fn subscription_season(
        &self,
        id: &str,
        page: u32,
        revision: u32,
    ) -> Result<Value> {
        let data =
            self.read_subscription_season(id, page, FolderReader::Library(Some(revision)))?;
        let hidden = self.hidden_subscription_media(SubscriptionKind::Season, id, revision)?;
        let mut result = folder_page(&data, SubscriptionKind::Season, page, &hidden)?;
        if page == 1 && data["info"].is_object() {
            let info = &data["info"];
            let author =
                blacklist::uid(&info["upper"]["mid"]).or_else(|| blacklist::uid(&info["mid"]));
            let mut metadata = json!({
                "title": info["title"].as_str().filter(|title| !title.trim().is_empty()),
                "cover": info["cover"].as_str().and_then(|path| thumbnail(path, "480w_270h_1c")),
                "count": info["media_count"].as_u64(),
                "author": info["upper"]["name"].as_str(),
                "authorId": author.map(|mid| mid.to_string()),
                "views": subscription_views(info),
            });
            if let Value::Object(fields) = &mut metadata {
                fields.retain(|_, value| !value.is_null());
                result["metadata"] = metadata;
            }
        }
        Ok(result)
    }

    pub(in crate::vod) fn creator_folder_videos(
        &self,
        kind: SubscriptionKind,
        id: &str,
        page: u32,
        input: &str,
        order: &str,
        revision: Option<u32>,
    ) -> Result<Value> {
        let reader = FolderReader::Space(revision);
        let data = match kind {
            SubscriptionKind::Folder => self.read_folder(id, page, input, order, reader)?,
            SubscriptionKind::Season => self.read_subscription_season(id, page, reader)?,
        };
        let mut result = folder_page(&data, kind, page, &Default::default())?;
        result["total"] = json!(data["info"]["media_count"].as_u64());
        Ok(result)
    }

    fn folder_data(
        &self,
        path: &str,
        parameters: &[(&str, &str)],
        reader: FolderReader,
    ) -> Result<Value> {
        let (revision, account) = match reader {
            FolderReader::Library(expected) => {
                let (revision, account) = self.favorites_account(expected)?;
                (Some(revision), Some(account))
            }
            FolderReader::Space(expected) => {
                let session = self.main_reader(expected)?;
                (
                    role_revision(&session),
                    session.and_then(|role| role.credentials),
                )
            }
        };
        let result = self.get_data_for(path, parameters, account.as_deref());
        self.check_role(Role::Main, revision)?;
        result
    }

    fn read_subscription_season(&self, id: &str, page: u32, reader: FolderReader) -> Result<Value> {
        if !positive_id(id) {
            return Err("合集标识无效".into());
        }
        let pn = valid_page(page)?.to_string();
        let data = self.folder_data(
            "/x/space/fav/season/list",
            &[
                ("season_id", id),
                ("pn", &pn),
                ("ps", &PAGE_SIZE.to_string()),
            ],
            reader,
        )?;
        if let Some(actual) = data["info"].get("id")
            && blacklist::uid(actual) != id.parse().ok()
        {
            return Err("合集信息不匹配，请刷新".into());
        }
        Ok(data)
    }

    // Inspect the unfiltered service rows. A missing BV id or thumbnail is
    // not evidence that a subscription or one of its videos has expired.
    pub(in crate::vod) fn subscription_contents(
        &self,
        kind: SubscriptionKind,
        id: &str,
        page: u32,
        revision: u32,
    ) -> Result<Value> {
        let reader = FolderReader::Library(Some(revision));
        let data = match kind {
            SubscriptionKind::Folder => self.read_folder(id, page, "", "mtime", reader)?,
            SubscriptionKind::Season => self.read_subscription_season(id, page, reader)?,
        };
        let rows = subscription_rows(&data)?;
        let total = data["info"]["media_count"].as_u64();
        let more = match kind {
            SubscriptionKind::Folder => data["has_more"].as_bool().ok_or("收藏夹分页信息不完整")?,
            SubscriptionKind::Season => data["has_more"]
                .as_bool()
                .unwrap_or_else(|| has_next_page(page, rows.len(), total)),
        };
        let items = rows
            .iter()
            .map(|media| {
                let id = number_string(&media["id"]).ok_or("订阅内容缺少标识")?;
                let valid = match kind {
                    SubscriptionKind::Season => None,
                    SubscriptionKind::Folder => {
                        match (media["type"].as_u64(), media["attr"].as_u64()) {
                            (Some(2) | None, Some(1 | 9)) => Some(false),
                            (Some(2) | None, None) => None,
                            _ => Some(true),
                        }
                    }
                };
                Ok(json!({"id": id, "valid": valid}))
            })
            .collect::<Result<Vec<_>>>()?;
        let has_hidden = page == 1
            && !self
                .hidden_subscription_media(kind, id, revision)?
                .is_empty();
        Ok(json!({"items":items, "total":total, "hasMore":more, "hasHidden":has_hidden}))
    }

    pub(in crate::vod) fn subscription_availability(
        &self,
        aid: &str,
        revision: u32,
    ) -> Result<Value> {
        if !positive_id(aid) {
            return Err("视频标识无效".into());
        }
        let (_, account) = self.favorites_account(Some(revision))?;
        let path = self.signed_path("/x/web-interface/wbi/view", [("aid", aid)])?;
        self.check_role(Role::Main, Some(revision))?;
        let response = self.get_bytes_for(&path, Some(&account));
        self.check_role(Role::Main, Some(revision))?;
        let response: Value =
            serde_json::from_slice(&response?).map_err(|_| "视频状态响应不完整")?;
        if response["code"].as_i64() == Some(-404) {
            return Ok(Value::Bool(false));
        }
        let data = checked_data(response)?;
        if number_string(&data["aid"]).as_deref() != Some(aid) {
            return Err("视频状态信息不匹配".into());
        }
        Ok(Value::Bool(true))
    }

    pub(in crate::vod) fn favorite(
        &self,
        aid: &str,
        folder: &str,
        selected: bool,
        revision: u32,
    ) -> Result<Value> {
        if !positive_id(aid) || !positive_id(folder) {
            return Err("视频或收藏夹标识无效".into());
        }
        let _write = self
            .favorite_write
            .try_lock()
            .map_err(|_| "正在保存收藏，请稍后再试")?;
        let (_, account) = self.favorites_account(Some(revision))?;
        let folders = self.read_folders(Some(aid), &account)?;
        self.check_role(Role::Main, Some(revision))?;
        let membership = folders
            .iter()
            .find(|item| item["id"].as_str() == Some(folder))
            .ok_or("收藏夹不存在")?;
        if membership["selected"].as_bool() == Some(selected) {
            return Ok(json!(folders));
        }
        let csrf = account.csrf().ok_or("主账号缺少收藏凭据")?;
        let result = self.post_for(
            "/x/v3/fav/resource/batch-deal",
            &[
                ("resources", &format!("{aid}:2")),
                ("add_media_ids", if selected { folder } else { "" }),
                ("del_media_ids", if selected { "" } else { folder }),
                ("csrf", csrf),
            ],
            &account,
        );
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Ok(()) => {
                let mut folders = folders;
                if let Some(item) = folders
                    .iter_mut()
                    .find(|item| item["id"].as_str() == Some(folder))
                {
                    item["selected"] = json!(selected);
                }
                Ok(json!(folders))
            }
            Err(MutationError::Rejected(message)) => Err(message),
            Err(MutationError::Unknown) => {
                let refreshed = self.read_folders(Some(aid), &account).ok();
                self.check_role(Role::Main, Some(revision))?;
                if let Some(refreshed) = refreshed
                    && refreshed.iter().any(|item| {
                        item["id"].as_str() == Some(folder)
                            && item["selected"].as_bool() == Some(selected)
                    })
                {
                    return Ok(json!(refreshed));
                }
                Err("收藏结果待确认，请刷新后再操作".into())
            }
        }
    }

    pub(in crate::vod) fn folder(
        &self,
        id: &str,
        page: u32,
        input: &str,
        order: &str,
        expected: Option<u32>,
        collected: bool,
    ) -> Result<Value> {
        let data = self.read_folder(id, page, input, order, FolderReader::Library(expected))?;
        let hidden = if collected {
            self.hidden_subscription_media(
                SubscriptionKind::Folder,
                id,
                expected.ok_or("请刷新主账号")?,
            )?
        } else {
            Default::default()
        };
        folder_page(&data, SubscriptionKind::Folder, page, &hidden)
    }

    fn read_folder(
        &self,
        id: &str,
        page: u32,
        input: &str,
        order: &str,
        reader: FolderReader,
    ) -> Result<Value> {
        if !positive_id(id) {
            return Err("收藏夹标识无效".into());
        }
        let keyword = keyword(input)?;
        let order = match order {
            "" => "mtime",
            "mtime" | "view" | "pubtime" => order,
            _ => return Err("收藏排序无效".into()),
        };
        let page = valid_page(page)?.to_string();
        let data = self.folder_data(
            "/x/v3/fav/resource/list",
            &[
                ("media_id", id),
                ("pn", &page),
                ("ps", "20"),
                ("keyword", keyword),
                ("order", order),
                ("type", "0"),
                ("tid", "0"),
                ("platform", "web"),
            ],
            reader,
        )?;
        if blacklist::uid(&data["info"]["id"]) != id.parse().ok() {
            return Err("收藏夹信息不匹配，请刷新".into());
        }
        Ok(data)
    }
}

fn subscription_views(info: &Value) -> Option<u64> {
    info["view_count"]
        .as_u64()
        .or_else(|| info["cnt_info"]["play"].as_u64())
}

fn folder_page(
    data: &Value,
    kind: SubscriptionKind,
    page: u32,
    hidden: &std::collections::BTreeSet<u64>,
) -> Result<Value> {
    let rows = subscription_rows(data)?;
    let items: Vec<_> = rows
        .iter()
        .filter(|entry| matches!(kind, SubscriptionKind::Season) || entry["type"] == 2)
        .filter_map(|entry| {
            let aid = blacklist::uid(&entry["id"]);
            if aid.is_some_and(|id| hidden.contains(&id)) {
                return None;
            }
            let mut video = library_video(entry, card(entry)?);
            if matches!(kind, SubscriptionKind::Season) {
                for (key, value) in [
                    ("published", &entry["pubtime"]),
                    ("views", &entry["cnt_info"]["play"]),
                    ("danmaku", &entry["cnt_info"]["danmaku"]),
                ] {
                    if value.is_u64() {
                        video[key] = value.clone();
                    }
                }
            }
            if let Some(aid) = aid {
                video["aid"] = json!(aid.to_string());
            }
            Some(video)
        })
        .collect();
    let more = data["has_more"].as_bool().unwrap_or_else(|| match kind {
        SubscriptionKind::Folder => rows.len() >= PAGE_SIZE,
        SubscriptionKind::Season => {
            has_next_page(page, rows.len(), data["info"]["media_count"].as_u64())
        }
    });
    Ok(json!({"items":items, "hasMore":more}))
}

fn subscription_rows(data: &Value) -> Result<&[Value]> {
    match data.get("medias") {
        Some(Value::Array(rows)) => Ok(rows),
        Some(Value::Null) => Ok(&[]),
        _ => Err("收藏响应缺少条目".into()),
    }
}
