use serde_json::json;

use super::{
    library::{MutationError, number_string},
    *,
};

impl Catalog {
    pub(super) fn following(&self, page: u32) -> Result<Value> {
        let page = valid_page(page)?;
        let (revision, account) = self.main_account()?;
        let result = self.get_data_for(
            "/x/relation/followings",
            &[
                ("vmid", account.uid()),
                ("pn", &page.to_string()),
                ("ps", &PAGE_SIZE.to_string()),
                ("order", "desc"),
                ("order_type", ""),
            ],
            Some(&account),
        );
        self.check_role(Role::Main, Some(revision))?;
        let data = result?;
        let list = match data.get("list") {
            Some(Value::Array(list)) => list.as_slice(),
            Some(Value::Null) => &[][..],
            _ => return Err("关注响应缺少列表".into()),
        };
        let items: Vec<_> = list
            .iter()
            .filter_map(|entry| {
                let mid = number_string(&entry["mid"])?;
                let name = entry["uname"].as_str()?;
                Some(json!({
                    "mid": mid,
                    "name": name,
                    "signature": entry["sign"].as_str().unwrap_or_default(),
                }))
            })
            .collect();
        let has_more = !list.is_empty()
            && data["total"]
                .as_u64()
                .map_or(list.len() >= PAGE_SIZE, |total| {
                    u64::from(page) * (PAGE_SIZE as u64) < total
                });
        Ok(json!({ "items": items, "hasMore": has_more }))
    }

    pub(super) fn creator(&self, mid: &str) -> Result<Value> {
        check_mid(mid)?;
        let session = self.role_account(Role::Main);
        let result = self.get_data_for(
            "/x/web-interface/card",
            &[("mid", mid), ("photo", "false")],
            credentials(&session),
        );
        self.check_role(Role::Main, role_revision(&session))?;
        let data = result?;
        let card = &data["card"];
        let name = card["name"].as_str().ok_or("作者名片缺少昵称")?;
        let following = credentials(&session)
            .filter(|account| account.uid() != mid)
            .and_then(|account| {
                data["following"]
                    .as_bool()
                    .or_else(|| self.read_following(mid, account).ok())
            });
        self.check_role(Role::Main, role_revision(&session))?;
        Ok(json!({
            "name": name,
            "signature": card["sign"].as_str().unwrap_or_default(),
            "fans": data["follower"].as_u64().or_else(|| card["fans"].as_u64()),
            "following": following,
        }))
    }

    pub(super) fn creator_videos(&self, mid: &str, page: u32) -> Result<VideoPage> {
        check_mid(mid)?;
        let page = valid_page(page)?;
        let session = self.role_account(Role::Main);
        let data = self.signed_role(
            "/x/space/wbi/arc/search",
            [
                ("mid", mid),
                ("pn", &page.to_string()),
                ("ps", &PAGE_SIZE.to_string()),
                ("tid", "0"),
                ("order", "pubdate"),
                ("platform", "web"),
                ("web_location", "333.1387"),
                ("order_avoided", "true"),
            ],
            Role::Main,
            &session,
        )?;
        let list = match data["list"].get("vlist") {
            Some(Value::Array(list)) => list.as_slice(),
            Some(Value::Null) => &[][..],
            _ => return Err("作者投稿响应缺少列表".into()),
        };
        let has_more = !list.is_empty()
            && data["page"]["count"]
                .as_u64()
                .map_or(list.len() >= PAGE_SIZE, |count| {
                    u64::from(page) * (PAGE_SIZE as u64) < count
                });
        Ok(VideoPage {
            items: cards(list),
            has_more,
        })
    }

    pub(super) fn set_following(&self, mid: &str, selected: bool, revision: u32) -> Result<Value> {
        check_mid(mid)?;
        let _write = self
            .following_write
            .try_lock()
            .map_err(|_| "正在保存关注状态")?;
        let (current, account) = self.main_account()?;
        if current != revision || account.uid() == mid {
            return Err("当前主账号无法修改此关注状态".into());
        }
        let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
        let extend = json!({ "entity": "user", "entity_id": mid.parse::<u64>().map_err(|_| "用户标识无效")?, "fp": USER_AGENT });
        let result = self.post_for(
            "/x/relation/modify?statistics=%7B%22appId%22%3A100%2C%22platform%22%3A5%7D",
            &[
                ("fid", mid),
                ("act", if selected { "1" } else { "2" }),
                ("re_src", "11"),
                ("gaia_source", "web_main"),
                ("spmid", "333.1387"),
                ("extend_content", &extend.to_string()),
                ("csrf", csrf),
            ],
            &account,
        );
        self.check_role(Role::Main, Some(revision))?;
        match result {
            Ok(()) => Ok(json!(selected)),
            Err(MutationError::Rejected(message)) => Err(message),
            Err(MutationError::Unknown) => {
                let state = self.read_following(mid, &account);
                self.check_role(Role::Main, Some(revision))?;
                if state.ok() == Some(selected) {
                    Ok(json!(selected))
                } else {
                    Err("关注结果待确认，请刷新作者名片".into())
                }
            }
        }
    }

    fn read_following(&self, mid: &str, account: &Credentials) -> Result<bool> {
        let data = self.get_data_for("/x/relation", &[("fid", mid)], Some(account))?;
        data["attribute"]
            .as_u64()
            .map(|attribute| matches!(attribute, 2 | 6))
            .ok_or_else(|| "响应缺少关注状态".into())
    }
}

fn check_mid(mid: &str) -> Result<()> {
    positive_id(mid)
        .then_some(())
        .ok_or_else(|| "用户标识无效".into())
}
