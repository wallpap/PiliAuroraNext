use super::*;

mod relevance;
#[cfg(test)]
mod tests;

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Filters {
    order: String,
    duration: u8,
    tids: u16,
    pub_begin: Option<u64>,
    pub_end: Option<u64>,
    title_only: bool,
    creator_uid: Option<String>,
}

// Search zone IDs are distinct from ranking categories.
const SEARCH_ZONES: &[u16] = &[
    0, 1, 13, 167, 3, 129, 4, 36, 188, 234, 223, 160, 221, 217, 119, 115, 202, 5, 181, 177, 23, 11,
];

impl Filters {
    fn validate(&self) -> Result<()> {
        if !matches!(
            self.order.as_str(),
            "" | "totalrank" | "click" | "pubdate" | "dm" | "stow" | "scores"
        ) || self.duration > 4
            || self
                .creator_uid
                .as_deref()
                .is_some_and(|id| !crate::profile::valid_uid(id))
            || !SEARCH_ZONES.contains(&self.tids)
        {
            return Err("视频搜索筛选条件无效".into());
        }
        match (self.pub_begin, self.pub_end) {
            (None, None) => Ok(()),
            (Some(start), Some(end)) if start > 0 && start <= end && end < 10_000_000_000 => Ok(()),
            _ => Err("视频搜索发布时间范围无效".into()),
        }
    }
}

impl Catalog {
    pub(super) fn search(&self, keyword: &str, page: u32, filters: Filters) -> Result<VideoPage> {
        let keyword = keyword.trim();
        if keyword.is_empty() || keyword.chars().count() > 120 {
            return Err("请输入 1 至 120 个字符的搜索词".into());
        }
        filters.validate()?;
        let page = valid_page(page)?;
        let scope = self.discovery_account();
        let session = self.role_account(Role::Recommend);
        let expression = relevance::Expression::parse(keyword);
        let page_number = page.to_string();
        let duration = filters.duration.to_string();
        let zone = filters.tids.to_string();
        let mut params = vec![
            ("search_type", "video"),
            ("keyword", expression.keyword.as_str()),
            ("page", &page_number),
            ("duration", &duration),
        ];
        if !filters.order.is_empty() {
            params.push(("order", &filters.order));
        }
        if filters.tids != 0 {
            params.push(("tids", &zone));
        }
        let (begin, end);
        if let (Some(first), Some(last)) = (filters.pub_begin, filters.pub_end) {
            begin = first.to_string();
            end = last.to_string();
            params.extend([
                ("pubtime_begin_s", begin.as_str()),
                ("pubtime_end_s", end.as_str()),
            ]);
        }
        let data = self.signed_role(
            "/x/web-interface/wbi/search/type",
            &params,
            Role::Recommend,
            &session,
        )?;
        let entries = match data.get("result") {
            Some(Value::Array(entries)) => entries.as_slice(),
            Some(Value::Null) | None if data["numResults"].as_u64() == Some(0) => &[],
            _ => return Err("搜索响应缺少结果列表".into()),
        };
        let direct = keyword.parse::<i64>().is_ok() || video_id(keyword);
        let rank = !direct && matches!(filters.order.as_str(), "" | "totalrank");
        let rows = expression.order(entries, !direct && filters.title_only, rank);
        // A public keyword match is not proof of authorship. Never match by
        // nickname, reuse the search text as an id, or accept a missing mid.
        let creator = filters
            .creator_uid
            .as_deref()
            .and_then(|id| id.parse::<u64>().ok());
        let rows = rows
            .into_iter()
            .filter(|row| creator.is_none_or(|id| blacklist::uid(&row["mid"]) == Some(id)));
        let items = self.filtered_cards(rows, &scope)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        // Never derive continuation from the client-filtered length.
        let has_more = match data["numPages"].as_u64() {
            Some(pages) => u64::from(page) < pages,
            None => {
                let size = data["pagesize"]
                    .as_u64()
                    .filter(|&n| n > 0)
                    .unwrap_or(PAGE_SIZE as u64);
                data["numResults"]
                    .as_u64()
                    .is_some_and(|total| total > size.saturating_mul(u64::from(page)))
            }
        };
        Ok(VideoPage { items, has_more })
    }
}
