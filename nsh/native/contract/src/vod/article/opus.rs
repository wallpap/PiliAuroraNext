use super::*;

#[cfg(test)]
mod tests;

impl Catalog {
    pub(in crate::vod) fn opus(&self, id: &str) -> Result<Page> {
        let session = self.role_account(Role::Main);
        let data = self.signed_role_from(
            "/x/polymer/web-dynamic/v1/opus/detail",
            &[
                ("timezone_offset", "-480"),
                ("features", "htmlNewStyle"),
                ("id", id),
            ],
            Role::Main,
            &session,
            &format!("{REFERER}opus/{id}"),
        )?;
        let fallback = &data["fallback"]["id"];
        if !fallback.is_null() {
            let cv = blacklist::uid(fallback).ok_or("文章缺少有效编号，请重试")?;
            return self.article_for(&cv.to_string(), &session);
        }
        let page = project_opus(id, &data["item"])?;
        self.check_role(Role::Main, role_revision(&session))?;
        Ok(page)
    }
}

fn project_opus(id: &str, item: &Value) -> Result<Page> {
    if !item["id_str"].is_null() && blacklist::uid(&item["id_str"]) != id.parse().ok() {
        return Err("图文与请求目标不符，请重试".into());
    }
    let modules = item["modules"].as_array().ok_or("图文详情缺少正文")?;
    let module = |key: &str| {
        modules
            .iter()
            .find_map(|entry| entry.get(key).filter(|value| !value.is_null()))
            .unwrap_or(&Value::Null)
    };
    if !module("module_blocked").is_null() {
        return Err("当前无法查看这篇图文".into());
    }
    let subject = dynamics::comment_subject(&item["basic"]).ok_or("图文详情缺少评论来源")?;
    let mut body = Body::default();
    if let Some(album) = nonempty(&module("module_top")["display"]["album"]["pics"]) {
        for picture in album {
            body.picture(picture);
        }
    }
    body.paragraphs(&module("module_content")["paragraphs"]);
    if body.blocks.is_empty() {
        return Err("暂时无法读取这篇图文的正文".into());
    }
    let author = module("module_author");
    let title = module("module_title")["text"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("图文");
    Ok(Page {
        article: Article {
            id: id.to_owned(),
            opus_subject: Some(subject),
            title: title.chars().take(512).collect(),
            author: author["name"]
                .as_str()
                .unwrap_or_default()
                .chars()
                .take(100)
                .collect(),
            mid: blacklist::uid(&author["mid"]).map(|id| id.to_string()),
            avatar: author["face"]
                .as_str()
                .and_then(|path| thumbnail(path, "96w_96h_1c")),
            publish_time: author["pub_ts"].as_u64().filter(|&time| time > 0),
            collection: None,
            blocks: body.blocks,
            truncated: body.truncated,
        },
    })
}
