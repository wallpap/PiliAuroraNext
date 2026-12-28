use super::*;

mod all;
mod boards;
mod categories;
mod relevance;
mod suggestions;
#[cfg(test)]
mod tests;
mod video;

pub use boards::Board;
pub use categories::Target;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Results {
    #[serde(flatten)]
    page: Page,
    #[serde(skip_serializing_if = "Option::is_none")]
    num_results: Option<u64>,
    #[serde(flatten)]
    extras: Option<all::Extras>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum Page {
    Videos(VideoPage<video::SearchCard>),
    Category(VideoPage<categories::Entry>),
}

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
    pub(super) fn search(
        &self,
        keyword: &str,
        page: u32,
        target: Target,
        filters: Option<Filters>,
        private_revision: Option<u32>,
    ) -> Result<Results> {
        let keyword = keyword.trim();
        if !crate::search_input::valid_length(keyword) {
            return Err("请输入 1 至 120 个字符的搜索词".into());
        }
        let video = match (&target, filters) {
            (Target::Video {}, filters) => Some(filters.unwrap_or_default()),
            (Target::All {}, None) if page == 1 => Some(Filters::default()),
            (Target::All {}, None) => return Err("综合搜索仅适用于首页".into()),
            (_, Some(_)) => return Err("视频筛选仅适用于视频搜索".into()),
            (_, None) => None,
        };
        let page = valid_page(page)?;
        let scope = self.discovery_account();
        let session = self
            .profile
            .as_ref()
            .map(|profile| profile.search_account(private_revision))
            .transpose()?;
        let expression = relevance::Expression::parse(keyword);
        let page_number = page.to_string();
        let size = PAGE_SIZE.to_string();
        let mut params = target.parameters();
        params.extend([
            ("keyword", expression.keyword.as_str()),
            ("page", &page_number),
            ("page_size", &size),
            ("platform", "pc"),
            ("web_location", "1430654"),
        ]);
        let (duration, zone, begin, end);
        if let Some(filters) = &video {
            filters.validate()?;
            duration = filters.duration.to_string();
            params.push(("duration", &duration));
            if !filters.order.is_empty() {
                params.push(("order", &filters.order));
            }
            if filters.tids != 0 {
                zone = filters.tids.to_string();
                params.push(("tids", &zone));
            }
            if let (Some(first), Some(last)) = (filters.pub_begin, filters.pub_end) {
                begin = first.to_string();
                end = last.to_string();
                params.extend([
                    ("pubtime_begin_s", begin.as_str()),
                    ("pubtime_end_s", end.as_str()),
                ]);
            }
        }
        let all = matches!(target, Target::All {});
        let endpoint = if all {
            "/x/web-interface/wbi/search/all/v2"
        } else {
            "/x/web-interface/wbi/search/type"
        };
        let mut data = self.signed_role(endpoint, &params, Role::Recommend, &session)?;
        if !data["v_voucher"].is_null() {
            return Err("搜索需要额外验证，当前预览暂不支持，请稍后重试".into());
        }
        let num_results = data["numResults"].as_u64();
        let mut entries = match data.get_mut("result").map(Value::take) {
            Some(Value::Array(entries)) => entries,
            Some(Value::Null) | None if num_results == Some(0) => vec![],
            _ => return Err("搜索响应缺少结果列表".into()),
        };
        let filter = match target {
            Target::Bangumi {} | Target::Cinema {} => None,
            _ => Some(self.author_filter(&scope)?),
        };
        let extras = if all {
            let (videos, extras) = all::search_groups(entries, filter.as_ref());
            entries = videos;
            Some(extras)
        } else {
            None
        };
        let has_more = if all && data["numPages"].is_null() {
            has_next_page(page, entries.len(), num_results)
        } else {
            has_more(&data, page)
        };
        let page = if let Some(filters) = video {
            let direct = keyword.parse::<i64>().is_ok() || video_id(keyword);
            let rank = !direct && matches!(filters.order.as_str(), "" | "totalrank");
            let mut rows = expression.order(&entries, !direct && filters.title_only, rank);
            // A public keyword match is not proof of authorship. Never match by
            // nickname, reuse the search text as an id, or accept a missing mid.
            let creator = filters
                .creator_uid
                .as_deref()
                .and_then(|id| id.parse::<u64>().ok());
            if let Some(id) = creator {
                rows.retain(|row| blacklist::uid(&row["mid"]) == Some(id));
            }
            let items = Self::video_cards(rows.iter().copied(), filter.as_ref())
                .into_iter()
                .filter_map(|card| video::SearchCard::from_rows(card, &rows))
                .collect();
            Page::Videos(VideoPage { items, has_more })
        } else {
            let items = target.entries(&entries, filter.as_ref());
            Page::Category(VideoPage { items, has_more })
        };
        self.check_discovery_account(&scope)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        Ok(Results {
            page,
            num_results,
            extras,
        })
    }
}

// Never derive continuation from the client-filtered length.
fn has_more(data: &Value, page: u32) -> bool {
    match data["numPages"].as_u64() {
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
    }
}
