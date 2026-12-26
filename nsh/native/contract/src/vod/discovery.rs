use super::*;

#[derive(Serialize)]
pub(super) struct Collection {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    title: String,
    sections: Vec<CollectionSection>,
}

#[derive(Serialize)]
struct CollectionSection {
    title: String,
    entries: Vec<CollectionEntry>,
}

#[derive(Serialize)]
struct CollectionEntry {
    address: String,
    cid: Option<String>,
    bvid: Option<String>,
    title: String,
}

pub(super) fn collection(value: &Value) -> Option<Collection> {
    let title = value["title"].as_str()?.trim();
    let sections: Vec<_> = value["sections"]
        .as_array()?
        .iter()
        .filter_map(|section| {
            let mut seen = HashSet::new();
            let entries: Vec<_> = section["episodes"]
                .as_array()?
                .iter()
                .filter_map(|entry| {
                    let bvid = entry["bvid"].as_str().filter(|id| valid_bvid(id));
                    let id = bvid.map(str::to_owned).or_else(|| {
                        library::number_string(&entry["aid"]).map(|id| format!("av{id}"))
                    })?;
                    let part = entry["page"]["page"].as_u64().filter(|part| *part > 0);
                    let address = part.map_or_else(
                        || id.clone(),
                        |part| format!("{REFERER}video/{id}?p={part}"),
                    );
                    if !seen.insert(address.clone()) {
                        return None;
                    }
                    let title = entry["title"]
                        .as_str()
                        .filter(|title| !title.is_empty())
                        .or_else(|| entry["arc"]["title"].as_str())?;
                    Some(CollectionEntry {
                        address,
                        bvid: bvid.map(str::to_owned),
                        cid: library::number_string(&entry["cid"]),
                        title: title.to_owned(),
                    })
                })
                .collect();
            (!entries.is_empty()).then(|| CollectionSection {
                title: section["title"].as_str().unwrap_or_default().to_owned(),
                entries,
            })
        })
        .collect();
    (!sections.is_empty()).then(|| Collection {
        id: blacklist::uid(&value["id"]).map(|id| id.to_string()),
        title: title.to_owned(),
        sections,
    })
}

impl Catalog {
    pub(super) fn popular(&self, page: u32) -> Result<VideoPage> {
        let page = valid_page(page)?;
        let filter = self.discovery_account();
        let session = self.role_account(Role::Recommend);
        let result = self.get_data_for(
            "/x/web-interface/popular",
            &[("pn", &page.to_string()), ("ps", &PAGE_SIZE.to_string())],
            credentials(&session),
        );
        self.check_role(Role::Recommend, role_revision(&session))?;
        let data = result?;
        let list = data["list"].as_array().ok_or("热门响应缺少视频列表")?;
        let has_more =
            !list.is_empty() && !data["no_more"].as_bool().unwrap_or(list.len() < PAGE_SIZE);
        let items = self.filtered_cards(list, &filter)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        Ok(VideoPage { items, has_more })
    }

    pub(super) fn ranking(&self, category: u16) -> Result<VideoPage> {
        if category != 0 && !(1001..=1024).contains(&category) {
            return Err("排行榜分区无效".into());
        }
        let session = self.role_account(Role::Recommend);
        let filter = self.discovery_account();
        let data = self.signed_role(
            "/x/web-interface/ranking/v2",
            &[("rid", &category.to_string()), ("type", "all")],
            Role::Recommend,
            &session,
        )?;
        let list = data["list"].as_array().ok_or("排行榜响应缺少视频列表")?;
        let items = self.filtered_cards(list, &filter)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        Ok(VideoPage {
            items,
            has_more: false,
        })
    }

    pub(super) fn related(&self, bvid: &str) -> Result<Vec<filtering::DiscoveryCard>> {
        if !valid_bvid(bvid) {
            return Err("视频标识无效".into());
        }
        let session = self.role_account(Role::Recommend);
        let filter = self.discovery_account();
        let result = self.get_data_for(
            "/x/web-interface/archive/related",
            &[("bvid", bvid)],
            credentials(&session),
        );
        self.check_role(Role::Recommend, role_revision(&session))?;
        let data = result?;
        let list = data.as_array().ok_or("相关推荐响应缺少视频列表")?;
        let items = self.filtered_cards(list, &filter)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        Ok(items)
    }
}
