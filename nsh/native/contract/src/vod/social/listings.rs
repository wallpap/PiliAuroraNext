use super::*;
use zeroize::Zeroizing;

#[cfg(test)]
mod tests;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Listing {
    Bangumi,
    Article,
    Course,
    Coins,
    Likes,
}

impl Catalog {
    pub(super) fn app_space(
        &self,
        mid: &str,
        path: &str,
        params: &[(&str, &str)],
        session: &Option<RoleAccount>,
    ) -> Result<Value> {
        check_mid(mid)?;
        let mut fields = vec![
            ("vmid", mid),
            ("build", "8430300"),
            ("channel", "master"),
            ("version", "8.43.0"),
            ("c_locale", "zh_CN"),
            ("s_locale", "zh_CN"),
            ("mobi_app", "android"),
            ("platform", "android"),
            (
                "statistics",
                r#"{"appId":1,"platform":3,"version":"8.43.0","abtest":""}"#,
            ),
        ];
        fields.extend_from_slice(params);
        let query = Credentials::app_query(credentials(session), fields)?;
        let url = Zeroizing::new(format!(
            "{}/x/v2/space{path}?{}",
            self.app_origin,
            query.as_str()
        ));
        let result = self.get_url(&url, REFERER, None, REQUEST_TIMEOUT);
        self.check_role(Role::Main, role_revision(session))?;
        let data = Self::decode_data(result?)?;
        check_target(&data, mid)?;
        Ok(data)
    }

    pub(in crate::vod) fn creator_overview(
        &self,
        mid: &str,
        revision: Option<u32>,
    ) -> Result<Value> {
        let data = self.app_space(mid, "", &[], &self.main_reader(revision)?)?;
        overview::overview(&data, mid)
    }

    pub(in crate::vod) fn creator_listing(
        &self,
        mid: &str,
        kind: Listing,
        page: u32,
        revision: Option<u32>,
    ) -> Result<Value> {
        let pn = valid_page(page)?.to_string();
        let (path, size) = match kind {
            Listing::Bangumi => ("/bangumi", PAGE_SIZE),
            Listing::Article => ("/article", 10),
            Listing::Course => ("/pugv/app/web/season/page", 30),
            Listing::Coins => ("/coinarc", PAGE_SIZE),
            Listing::Likes => ("/likearc", PAGE_SIZE),
        };
        let ps = size.to_string();
        let mut params = vec![("pn", pn.as_str()), ("ps", ps.as_str())];
        if matches!(kind, Listing::Bangumi) {
            params.push(("qn", "32"));
        }
        let session = self.main_reader(revision)?;
        let data = if matches!(kind, Listing::Course) {
            check_mid(mid)?;
            params.extend([("mid", mid), ("web_location", "333.1387")]);
            let result = self.get_data_from(
                path,
                &params,
                credentials(&session),
                &format!("{SPACE_REFERER}{mid}/cheese"),
            );
            self.check_role(Role::Main, role_revision(&session))?;
            result?
        } else {
            self.app_space(mid, path, &params, &session)?
        };
        listing_page(kind, &data, page, size)
    }

    pub(in crate::vod) fn creator_opus(
        &self,
        mid: &str,
        page: u32,
        offset: Option<&str>,
        filter: &str,
        revision: Option<u32>,
    ) -> Result<Value> {
        check_mid(mid)?;
        let page = valid_page(page)?;
        if !overview::valid_filter(filter) {
            return Err("图文筛选条件无效".into());
        }
        if (page == 1) != offset.is_none()
            || offset.is_some_and(|value| !dynamics::valid_offset(value))
        {
            return Err("图文分页位置无效".into());
        }
        let session = self.main_reader(revision)?;
        let data = self.signed_role_from(
            "/x/polymer/web-dynamic/v1/opus/feed/space",
            &[
                ("host_mid", mid),
                ("page", &page.to_string()),
                ("offset", offset.unwrap_or_default()),
                ("type", filter),
                ("web_location", "333.1387"),
            ],
            Role::Main,
            &session,
            &format!("{SPACE_REFERER}{mid}/opus"),
        )?;
        opus_page(&data, offset, page)
    }
}

fn opus_page(data: &Value, previous: Option<&str>, page: u32) -> Result<Value> {
    let rows = match data.get("items") {
        Some(Value::Array(rows)) => rows.as_slice(),
        Some(Value::Null) if data["has_more"] == false => &[],
        _ => return Err("图文响应缺少列表，请重试".into()),
    };
    let next = data["offset"].as_str().filter(|value| {
        page < 100
            && data["has_more"] != false
            && Some(*value) != previous
            && dynamics::valid_offset(value)
    });
    let items: Vec<_> = rows.iter().filter_map(opus_card).collect();
    Ok(json!({ "items": items, "offset": next }))
}

fn opus_card(item: &Value) -> Option<Value> {
    let id = blacklist::uid(&item["opus_id"])?;
    let content = item["content"].as_str().unwrap_or_default().trim();
    let image = &item["cover"];
    let cover = image["url"]
        .as_str()
        .and_then(|path| thumbnail(path, "640w"));
    if content.is_empty() && cover.is_none() {
        return None;
    }
    let ratio = match (image["height"].as_u64(), image["width"].as_u64()) {
        (Some(height), Some(width)) if height > 0 && width > 0 => {
            (height as f64 / width as f64).clamp(0.68, 2.7)
        }
        _ => 1.0,
    };
    let likes = match &item["stat"]["like"] {
        Value::String(value) => Some(value.clone()),
        value => value.as_u64().map(|value| value.to_string()),
    };
    Some(
        json!({"id": id.to_string(), "content": content, "cover": cover, "ratio": ratio, "likes": likes}),
    )
}

fn listing_page(kind: Listing, data: &Value, page: u32, size: usize) -> Result<Value> {
    let (field, total, next) = if matches!(kind, Listing::Course) {
        (
            "items",
            data["page"]["total"].as_u64(),
            data["page"]["next"].as_bool(),
        )
    } else {
        ("item", data["count"].as_u64(), data["has_next"].as_bool())
    };
    let rows = match &data[field] {
        Value::Array(rows) => rows.as_slice(),
        Value::Null if total == Some(0) && next != Some(true) => &[],
        _ => return Err("空间列表响应不完整，请重试".into()),
    };
    let card = match kind {
        Listing::Bangumi => bangumi_card,
        Listing::Article => article_card,
        Listing::Course => course_card,
        Listing::Coins | Listing::Likes => overview::video_card,
    };
    let items: Vec<_> = rows.iter().filter_map(card).collect();
    // Bangumi may return fewer than ps entries even on a non-final page. Let
    // the list compare its accumulated, deduplicated rows with the latest count.
    Ok(match kind {
        Listing::Bangumi => json!({
            "items": items, "itemCount": total,
            "hasMore": !rows.is_empty() && next.unwrap_or(true),
        }),
        Listing::Course => json!({
            "items": items,
            "hasMore": next.unwrap_or_else(|| has_next_page_of_size(page, size, rows.len(), total)),
        }),
        Listing::Article | Listing::Coins | Listing::Likes => json!({
            "items": items,
            "hasMore": has_next_page_of_size(page, size, rows.len(), total),
        }),
    })
}

fn course_card(item: &Value) -> Option<Value> {
    let id = blacklist::uid(&item["season_id"])?;
    let title = item["title"].as_str()?.trim();
    if title.is_empty() {
        return None;
    }
    let marks = item["marks"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|mark| !mark.is_empty() && !mark.contains("//"))
        .collect::<Vec<_>>()
        .join("|");
    Some(json!({
        "id": id.to_string(), "title": title,
        "cover": item["cover"].as_str().and_then(|path| thumbnail(path, "480w_270h_1c")),
        "status": item["status"].as_str(),
        "badge": (!marks.is_empty()).then_some(marks),
    }))
}

pub(super) fn bangumi_card(item: &Value) -> Option<Value> {
    let id = blacklist::uid(&item["param"])?;
    let title = item["title"].as_str()?.trim();
    if title.is_empty() {
        return None;
    }
    Some(json!({
        "id": id.to_string(), "title": title,
        "cover": item["cover"].as_str().and_then(|path| thumbnail(path, "360w_480h_1c")),
    }))
}

pub(super) fn article_card(item: &Value) -> Option<Value> {
    let title = item["title"].as_str()?.trim();
    if title.is_empty() {
        return None;
    }
    let (id, opus) = article_target(item["uri"].as_str()?)?;
    Some(json!({
        "id": id, "opus": opus, "title": title,
        "cover": item["origin_image_urls"][0].as_str().and_then(|path| thumbnail(path, "480w_270h_1c")),
        "published": item["publish_time_text"].as_str(),
        "views": item["stats"]["view"].as_u64(), "replies": item["stats"]["reply"].as_u64(),
    }))
}

// A post ID and a cv ID are different namespaces. Pass only the validated
// identifier across the bridge, never the app deep link or its query string.
fn article_target(uri: &str) -> Option<(String, bool)> {
    if let Ok(ContentLink::Article(id)) = content_link(uri) {
        return Some((id, false));
    }
    let url = Url::parse(uri).ok()?;
    if url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let path = url.path().strip_prefix('/')?.trim_end_matches('/');
    let (id, opus) = match (url.scheme(), url.host_str()?) {
        ("bilibili", "article") => (article::cv_id(path).unwrap_or(path), false),
        ("bilibili", "opus") | ("http" | "https", "t.bilibili.com") => (path, true),
        ("bilibili", "following") => {
            let target = path.strip_prefix("detail/")?;
            match article::cv_id(target) {
                Some(id) => (id, false),
                None => (target, true),
            }
        }
        ("http" | "https", "www.bilibili.com" | "m.bilibili.com" | "bilibili.com") => {
            (path.strip_prefix("opus/")?, true)
        }
        _ => return None,
    };
    crate::profile::valid_uid(id).then(|| (id.to_owned(), opus))
}
