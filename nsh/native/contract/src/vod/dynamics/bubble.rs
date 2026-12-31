use super::*;

#[cfg(test)]
mod tests;

impl Catalog {
    pub(in crate::vod) fn bubble(
        &self,
        id: &str,
        category: Option<&str>,
        sort: Option<u32>,
        page: u32,
        revision: Option<u32>,
    ) -> Result<Value> {
        if !crate::profile::valid_uid(id) || category.is_some_and(|id| !positive_id(id)) {
            return Err("小站或分类标识无效".into());
        }
        let page_number = valid_page(page)?.to_string();
        let sort = sort.map(|value| value.to_string());
        let session = self.main_reader(revision)?;
        let mut fields = vec![
            ("tribee_id", id),
            ("page_num", &page_number),
            ("page_size", "20"),
            ("web_location", "333.40165"),
            (
                "x-bili-device-req-json",
                r#"{"platform":"web","device":"pc","spmid":"333.40165"}"#,
            ),
        ];
        if let Some(value) = category {
            fields.push(("category_id", value));
        }
        if let Some(value) = sort.as_deref() {
            fields.push(("sort_type", value));
        }
        let result = self.get_data_from(
            "/x/tribee/v1/dyn/all",
            &fields,
            credentials(&session),
            &format!("{REFERER}bubble/home/{id}"),
        );
        self.check_role(Role::Main, role_revision(&session))?;
        bubble_page(&result?, id, page == 1 && category.is_none())
    }
}

fn number(value: &Value) -> Option<u32> {
    value
        .as_u64()
        .and_then(|n| n.try_into().ok())
        .or_else(|| value.as_str()?.parse().ok())
}

fn catalog(data: &Value) -> Value {
    let mut seen = HashSet::new();
    let categories: Vec<_> = data["category"]["category_list"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let id = row["id"].as_str()?;
            let name = nonempty_text(&row["name"])?;
            ((id == "0" || positive_id(id)) && seen.insert(id))
                .then(|| json!({"id":id, "name":name}))
        })
        .collect();
    let sort = &data["sort_info"];
    let mut seen = HashSet::new();
    let sorts: Vec<_> = sort["sort_items"]
        .as_array()
        .filter(|_| sort["show_sort"] == true)
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let value = number(&row["sort_type"])?;
            let name = nonempty_text(&row["text"])?;
            seen.insert(value)
                .then(|| json!({"value":value, "name":name}))
        })
        .collect();
    json!({
        "title":nonempty_text(&data["base_info"]["tribee_info"]["title"]),
        "categories":categories, "sorts":sorts, "sort":number(&sort["cur_sort_type"])
    })
}

fn bubble_page(data: &Value, id: &str, root: bool) -> Result<Value> {
    let target = &data["base_info"]["tribee_info"]["id"];
    if !target.is_null() && blacklist::uid(target) != id.parse().ok() {
        return Err("小站与请求目标不符".into());
    }
    let content = &data["content"];
    let total = number(&content["count"]);
    let rows = match &content["dyn_list"] {
        Value::Array(rows) => rows.as_slice(),
        Value::Null if total == Some(0) => &[],
        _ => return Err("小站响应缺少帖子列表，请重试".into()),
    };
    let items: Vec<_> = rows
        .iter()
        .filter_map(|row| {
            let id = blacklist::uid(&row["dyn_id"])?.to_string();
            Some(json!({
                "id":id, "title":nonempty_text(&row["title"]).unwrap_or("查看图文"),
                "time":nonempty_text(&row["meta"]["time_text"])
            }))
        })
        .collect();
    // Pinned posts can change the raw page length. Count before removing duplicates.
    Ok(json!({
        "catalog":root.then(|| catalog(data)),
        "items":items, "received":rows.len(), "total":total
    }))
}
