use super::*;

#[cfg(test)]
mod tests;

// Direct jumps may go past the ordinary feed's 100-page window.
// Keep their offsets within the same u32 range as the page parameter.
pub(super) const WEB_PAGE_SIZE: usize = 30;

pub(super) fn page_number(page: u32) -> Result<u32> {
    (1..=u32::MAX.div_ceil(WEB_PAGE_SIZE as u32))
        .contains(&page)
        .then_some(page)
        .ok_or_else(|| "页码超出范围".into())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatorVideos {
    mid: String,
    page: u32,
    cursor: Option<ArchiveCursor>,
    #[serde(default)]
    keyword: String,
    order: Option<String>,
    #[serde(default)]
    role_revision: SpaceReader,
    web: Option<Category>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Category {
    tid: u32,
    special_type: Option<String>,
}

fn valid_special(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

impl Catalog {
    pub(in crate::vod) fn creator_videos(&self, query: CreatorVideos) -> Result<Value> {
        let mid = query.mid.as_str();
        check_mid(mid)?;
        let order = query.order.as_deref().unwrap_or("pubdate");
        if !matches!(order, "pubdate" | "click" | "stow" | "relevance") {
            return Err("投稿排序无效".into());
        }
        let keyword = query.keyword.trim();
        if keyword.chars().count() > 120 {
            return Err("投稿搜索词不能超过 120 个字符".into());
        }
        let page = if let Some(filter) = &query.web {
            if query.cursor.is_some()
                || !keyword.is_empty()
                || order == "relevance"
                || matches!(query.role_revision, SpaceReader::Legacy)
                || filter
                    .special_type
                    .as_deref()
                    .is_some_and(|s| !valid_special(s))
            {
                return Err("网页投稿筛选条件无效".into());
            }
            page_number(query.page)?
        } else {
            valid_page(query.page)?
        };
        let session = self.space_reader(query.role_revision)?;
        if order == "relevance" {
            if keyword.is_empty() || query.cursor.is_some() {
                return Err("空间视频搜索需要关键词和页码".into());
            }
            return self.search_uploads(mid, keyword, page, &session);
        }
        if let Some(cursor) = &query.cursor {
            if !keyword.is_empty() || order == "stow" {
                return Err("该投稿查询不支持游标分页".into());
            }
            return self.creator_archive(mid, page, order, cursor, &session);
        }
        let size = if query.web.is_some() {
            WEB_PAGE_SIZE
        } else {
            PAGE_SIZE
        };
        let pn = page.to_string();
        let ps = size.to_string();
        let tid = query.web.as_ref().map_or(0, |tag| tag.tid).to_string();
        let mut params = vec![
            ("mid", mid),
            ("pn", &pn),
            ("ps", &ps),
            ("tid", &tid),
            ("order", order),
            ("platform", "web"),
            ("web_location", "333.1387"),
            ("order_avoided", "true"),
        ];
        if let Some(filter) = &query.web {
            if let Some(special) = &filter.special_type {
                params.push(("special_type", special));
            }
        } else {
            params.push(("keyword", keyword));
        }
        let data = self.signed_role_from(
            "/x/space/wbi/arc/search",
            &params,
            Role::Main,
            &session,
            &format!("{SPACE_REFERER}{mid}"),
        )?;
        let list = &data["list"];
        let rows = match list.get("vlist") {
            Some(Value::Array(rows)) => rows.as_slice(),
            Some(Value::Null) => &[][..],
            _ => return Err("作者投稿响应缺少列表".into()),
        };
        let count = data["page"]["count"].as_u64();
        let more = has_next_page_of_size(page, size, rows.len(), count);
        if query.web.is_none() {
            return Ok(json!({
                "items": Self::video_cards(rows, None), "hasMore": more, "count": count
            }));
        }
        let items: Vec<_> = rows.iter().filter_map(web_card).collect();
        Ok(json!({"items": items, "hasMore": more, "count": count, "tags": tags(list)}))
    }
}

fn tags(list: &Value) -> Vec<Value> {
    // Flutter appends just the classroom entry from tlist to the special filters.
    let special = list["slist"].as_array().into_iter().flatten();
    let mut seen = HashSet::new();
    special
        .chain(list["tlist"].get("196"))
        .filter_map(|row| {
            let tid = u32::try_from(row["tid"].as_u64().unwrap_or_default()).ok()?;
            let kind = row["special_type"].as_str().filter(|s| !s.is_empty());
            if (tid == 0 && kind.is_none())
                || kind.is_some_and(|s| !valid_special(s))
                || !seen.insert((tid, kind))
            {
                return None;
            }
            let name = row["name"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("分类");
            Some(json!({"tid":tid, "specialType":kind, "name":name, "count":row["count"].as_u64()}))
        })
        .collect()
}

fn web_card(row: &Value) -> Option<Value> {
    let lesson = row["is_lesson_video"] == 1;
    let redirect = row["jump_url"].as_str().unwrap_or_default();
    let address = if lesson {
        blacklist::uid(&row["season_id"])
            .map(|id| format!("pugvss{id}"))
            .or_else(|| course::address(redirect))?
    } else if let Ok(ContentLink::Season(id)) = content_link(redirect) {
        id
    } else if let Some(bvid) = row["bvid"].as_str().filter(|id| valid_bvid(id)) {
        bvid.to_string()
    } else {
        format!("av{}", blacklist::uid(&row["aid"])?)
    };
    let mut card = json!(media_card(row, &address)?);
    let duration =
        filtering::duration(&row["length"]).or_else(|| filtering::duration(&row["duration"]));
    if let Some(seconds) = duration {
        card["duration"] = json!(seconds);
    }
    for (field, source) in [
        ("published", "created"),
        ("views", "play"),
        ("danmaku", "video_review"),
    ] {
        let value = &row[source];
        if let Some(number) = value.as_u64().or_else(|| value.as_str()?.parse().ok()) {
            card[field] = json!(number);
        }
    }
    if lesson {
        card["badge"] = json!("课堂");
    } else if row["is_charging_arc"] == true {
        card["badge"] = json!("充电专属");
    } else if row["is_union_video"] == 1 {
        card["badge"] = json!("合作");
    }
    if let (Some(seconds), Some(percent)) = (duration, row["playback_position"].as_f64())
        && percent > 0.0
        && percent <= 100.0
    {
        let progress = (f64::from(seconds) * percent / 100.0).round() as u32;
        card["history"] = json!({"progress":progress, "duration":seconds});
    }
    Some(card)
}
