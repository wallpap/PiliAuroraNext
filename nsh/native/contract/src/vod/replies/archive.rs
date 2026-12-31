//! Flutter stores ReplyInfo.toProto3Json(), with decimal strings for int64 fields.
use super::*;

const INVALID: &str = "评论记录格式无效";

fn number(value: &Value) -> Result<u64> {
    let n = value
        .as_u64()
        .or_else(|| value.as_str()?.parse().ok())
        .ok_or(INVALID)?;
    if n > i64::MAX as u64 || value.as_str().is_some_and(|s| s != n.to_string()) {
        return Err(INVALID.into());
    }
    Ok(n)
}

fn optional(value: &Value) -> Result<u64> {
    if value.is_null() {
        Ok(0)
    } else {
        number(value)
    }
}

fn identifier(value: &Value) -> Result<String> {
    let n = number(value)?;
    if n == 0 {
        return Err(INVALID.into());
    }
    Ok(n.to_string())
}

pub(crate) fn decode(entry: &Value, owner: &str) -> Result<Option<(String, Value)>> {
    let member = &entry["member"];
    let mut author = None;
    for field in [
        &entry["mid"],
        &member["mid"],
        &entry["memberV2"]["basic"]["mid"],
    ] {
        let mid = optional(field)?;
        if mid == 0 {
            continue;
        }
        if author.replace(mid).is_some_and(|previous| previous != mid) {
            return Err("评论作者信息不一致".into());
        }
    }
    if author.ok_or("评论记录缺少作者")?.to_string() != owner {
        return Ok(None);
    }
    let oid = identifier(&entry["oid"])?;
    let subject = match number(&entry["type"])? {
        1 => Subject::Video(oid),
        11 => Subject::Draw(oid),
        12 => Subject::Article(oid),
        14 => Subject::Audio(oid),
        17 => Subject::Dynamic(oid),
        27 => Subject::Match(oid),
        33 => Subject::Course(oid),
        47 => Subject::Music(oid),
        _ => return Ok(None),
    };
    let id = number(&entry["id"])?;
    if id == 0 {
        return Err(INVALID.into());
    }
    let content = &entry["content"];
    let message = content["message"].as_str().unwrap_or_default();
    let pictures: Vec<_> = content["pictures"]
        .as_array()
        .into_iter()
        .flatten()
        .take(9)
        .map(|pic| json!({"img_src":pic["imgSrc"]}))
        .collect();
    let mut emotes = serde_json::Map::new();
    if let Some(entries) = content["emotes"].as_object() {
        for (text, item) in entries {
            emotes.insert(
                text.clone(),
                json!({"webp_url":item["webpUrl"],"gif_url":item["gifUrl"],
                "url":item["url"],"meta":{"size":optional(&item["size"])?}}),
            );
        }
    }
    let name = member["name"]
        .as_str()
        .filter(|name| !name.is_empty())
        .or_else(|| entry["memberV2"]["basic"]["name"].as_str());
    let reply = json!({
        "mid":owner,"member":{"uname":name,"avatar":member["face"]},
        "ctime":optional(&entry["ctime"])?,"like":optional(&entry["like"])?,"rcount":optional(&entry["count"])?,
        "action":optional(&entry["replyControl"]["action"])?,
        "content":{"message":message,"pictures":pictures,"emote":emotes}
    });
    let pinned = entry["replyControl"]["isUpTop"] == true;
    let mut row = comment(&reply, id, pinned, Some(owner));
    if message.is_empty() && !row["pictures"].is_array() {
        return Err("评论记录缺少正文".into());
    }
    row["subject"] = json!(subject);
    for field in ["root", "parent", "dialog"] {
        let id = optional(&entry[field])?;
        if id > 0 {
            row[field] = json!(id.to_string());
        }
    }
    Ok(Some((id.to_string(), row)))
}

fn original_image(url: &Value) -> Option<String> {
    image_source(url.as_str()?.split('@').next()?)
}

pub(crate) fn encode(row: &Value) -> Result<Value> {
    let subject: Subject = serde_json::from_value(row["subject"].clone()).map_err(|_| INVALID)?;
    let (oid, kind) = subject.fields()?;
    let mid = identifier(&row["ownUid"])?;
    let mut member = json!({"mid":mid,"name":row["author"].as_str().unwrap_or_default()});
    if let Some(face) = original_image(&row["avatar"]) {
        member["face"] = json!(face);
    }
    let mut content = json!({"message":row["message"].as_str().ok_or(INVALID)?});
    if let Some(pictures) = row["pictures"].as_array() {
        content["pictures"] = pictures
            .iter()
            .filter_map(original_image)
            .map(|src| json!({"imgSrc":src}))
            .collect();
    }
    if let Some(emotes) = row["emotes"].as_array() {
        let mut items = serde_json::Map::new();
        for emote in emotes {
            if let (Some(text), Some(url)) = (emote["text"].as_str(), original_image(&emote["url"]))
            {
                let size = if emote["size"] == 40 { "2" } else { "1" };
                items.insert(text.into(), json!({"size":size,"url":url}));
            }
        }
        content["emotes"] = Value::Object(items);
    }
    let action = match row["vote"].as_str() {
        Some("like") => "1",
        Some("dislike") => "2",
        _ => "0",
    };
    let mut entry = json!({
        "id":identifier(&row["id"])?,"oid":oid,"type":kind,"mid":mid,
        "member":member,"content":content,
        "replyControl":{"action":action,"isUpTop":row["pinned"] == true},
    });
    for (key, field) in [
        ("ctime", "created"),
        ("like", "likes"),
        ("count", "replies"),
        ("root", "root"),
        ("parent", "parent"),
        ("dialog", "dialog"),
    ] {
        if !row[field].is_null() {
            entry[key] = json!(number(&row[field])?.to_string());
        }
    }
    Ok(entry)
}
