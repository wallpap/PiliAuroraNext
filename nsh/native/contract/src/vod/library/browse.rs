use super::*;

pub(super) fn keyword(input: &str) -> Result<&str> {
    let text = input.trim();
    if text.chars().count() > 120 {
        return Err("搜索词最多 120 个字符".into());
    }
    Ok(text)
}

impl Catalog {
    pub(in crate::vod) fn folder(
        &self,
        id: &str,
        page: u32,
        input: &str,
        order: &str,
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
        let (revision, account) = self.main_account()?;
        let result = self.account_data(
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
            &account,
        );
        self.check_role(Role::Main, Some(revision))?;
        let data = result?;
        if number_string(&data["info"]["id"]).as_deref() != Some(id) {
            return Err("收藏夹信息不匹配，请刷新".into());
        }
        let rows = match data.get("medias") {
            Some(Value::Array(rows)) => rows.as_slice(),
            Some(Value::Null) => &[],
            _ => return Err("收藏响应缺少条目".into()),
        };
        let items: Vec<_> = rows
            .iter()
            .filter(|entry| entry["type"].as_u64() == Some(2))
            .filter_map(card)
            .collect();
        let more = data["has_more"]
            .as_bool()
            .unwrap_or(rows.len() >= PAGE_SIZE);
        Ok(json!({"items":items, "hasMore":more}))
    }
}
