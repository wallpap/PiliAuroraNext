use super::*;

#[cfg(test)]
mod tests;

pub(super) fn overview(data: &Value, mid: &str) -> Result<Value> {
    if !data.is_object() {
        return Err("用户空间数据无效".into());
    }
    check_target(&data["card"], mid)?;
    let setting = &data["setting"];
    Ok(json!({
        "filters": opus_filters(&data["tab2"]),
        "upower": supporters(&data["elec"]["list"], "avatar", data["elec"]["total"].as_u64()),
        "guards": supporters(&data["guard"]["item"], "face", data["guard"]["desc"].as_str()
            .and_then(|text| text.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok())),
        "videos": section(&data["archive"], 8, video_card, &Value::Null),
        "favorites": section(&data["favourite2"], 1, favorite_card, &setting["fav_video"]),
        "coins": section(&data["coin_archive"], 4, video_card, &setting["coins_video"]),
        "likes": section(&data["like_archive"], 4, video_card, &setting["likes_video"]),
        "bangumi": section(&data["season"], 6, listings::bangumi_card, &setting["bangumi"]),
        "articles": section(&data["article"], 1, listings::article_card, &Value::Null),
    }))
}

fn rows(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn supporters(list: &Value, avatar: &str, count: Option<u64>) -> Option<Value> {
    let items = list.as_array().filter(|items| !items.is_empty())?;
    let avatars: Vec<_> = items
        .iter()
        .take(3)
        .map(|item| {
            item[avatar]
                .as_str()
                .and_then(|url| thumbnail(url, "80w_80h_1c"))
        })
        .collect();
    Some(json!({"count": count, "avatars": avatars}))
}

fn section(
    source: &Value,
    limit: usize,
    card: fn(&Value) -> Option<Value>,
    visibility: &Value,
) -> Value {
    let mut seen = HashSet::new();
    let items: Vec<_> = rows(&source["item"])
        .filter_map(card)
        .filter(|item| seen.insert(item.get("address").unwrap_or(&item["id"]).clone()))
        .take(limit)
        .collect();
    let mut result = json!({"count": source["count"].as_u64(), "items": items});
    if let Some(flag) = visibility.as_u64() {
        result["visible"] = Value::Bool(flag == 1);
    }
    result
}

pub(super) fn valid_filter(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn opus_filters(tabs: &Value) -> Vec<Value> {
    let mut seen = HashSet::new();
    rows(tabs)
        .filter(|tab| tab["param"] == "contribute")
        .flat_map(|tab| rows(&tab["items"]))
        .filter(|item| item["param"] == "opus")
        .flat_map(|item| rows(&item["filter"]))
        .filter_map(|filter| {
            let value = match &filter["meta"] {
                Value::Null => "all",
                meta => meta.as_str()?,
            };
            let label = ["text", "tab_name"]
                .into_iter()
                .filter_map(|key| filter[key].as_str().map(str::trim))
                .find(|text| !text.is_empty())?;
            (valid_filter(value) && seen.insert(value))
                .then(|| json!({"value": value, "label": label}))
        })
        .collect()
}

fn favorite_card(item: &Value) -> Option<Value> {
    let id = blacklist::uid(&item["media_id"])?;
    let title = item["title"].as_str()?.trim();
    if title.is_empty() {
        return None;
    }
    let mut card = json!({
        "id": id.to_string(), "title": title, "selected": false,
        "count": item["count"].as_u64().or_else(|| item["media_count"].as_u64()).unwrap_or_default(),
        "cover": item["cover"].as_str().and_then(|path| thumbnail(path, "480w_270h_1c")),
    });
    if let Some(flag) = item["is_public"].as_u64() {
        card["public"] = Value::Bool(flag != 1);
    }
    Some(card)
}

fn playable_uri(uri: &str) -> Option<String> {
    match content_link(uri) {
        Ok(ContentLink::Video(id, _) | ContentLink::Season(id)) => return Some(id),
        Ok(_) => return None,
        Err(_) => {}
    }
    let uri = uri.split(['?', '#']).next()?.trim_end_matches('/');
    if let Some(id) = uri.strip_prefix("bilibili://video/") {
        if positive_id(id) {
            return Some(format!("av{id}"));
        }
        return video_id(id).then(|| id.to_owned());
    }
    let path = uri
        .strip_prefix("bilibili://pgc/season/")
        .or_else(|| uri.strip_prefix("bilibili://bangumi/season/"))?;
    if season_id(path) {
        return Some(path.to_owned());
    }
    if let Some(ep) = path.strip_prefix("ep/") {
        return positive_id(ep).then(|| format!("ep{ep}"));
    }
    positive_id(path).then(|| format!("ss{path}"))
}

fn video_address(item: &Value) -> Option<String> {
    if item["is_pugv"] == true {
        return course::address(item["uri"].as_str()?);
    }
    let param = &item["param"];
    let from_uri = || playable_uri(item["uri"].as_str()?);
    let goto = &item["goto"];
    if goto == "bangumi" {
        return Some(format!("ep{}", blacklist::uid(param)?));
    }
    if !goto.is_null() && goto != "av" {
        return from_uri();
    }
    if item["is_pgc"] == true {
        return from_uri().filter(|id| season_id(id));
    }
    if let Some(bvid) = item["bvid"].as_str().filter(|id| valid_bvid(id)) {
        return Some(bvid.to_owned());
    }
    if let Some(aid) = blacklist::uid(param) {
        return Some(format!("av{aid}"));
    }
    param
        .as_str()
        .filter(|id| video_id(id) || season_id(id))
        .map(str::to_owned)
        .or_else(from_uri)
}

pub(super) fn video_card(item: &Value) -> Option<Value> {
    let title = item["title"].as_str()?.trim();
    if title.is_empty() {
        return None;
    }
    let address = video_address(item)?;
    let badges = rows(&item["badges"])
        .filter_map(|badge| badge["text"].as_str().map(str::trim))
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("|");
    let badge = if item["is_pugv"] == true {
        Some("课堂")
    } else if !badges.is_empty() {
        Some(badges.as_str())
    } else if item["is_cooperation"] == true {
        Some("合作")
    } else if item["is_steins"] == true {
        Some("互动")
    } else {
        None
    };
    Some(json!({
        "address": address, "title": title, "badge": badge,
        "cover": item["cover"].as_str().and_then(|path| thumbnail(path, "480w_270h_1c")),
        "duration": item["duration"].as_u64().filter(|seconds| *seconds > 0),
        "views": item["play"].as_u64(), "danmaku": item["danmaku"].as_u64(),
        "published": item["ctime"].as_u64(),
    }))
}
