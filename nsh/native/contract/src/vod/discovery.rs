use super::*;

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
        let data = self.signed_role(
            "/x/web-interface/ranking/v2",
            [("rid", &category.to_string()), ("type", "all")],
            Role::Recommend,
            &session,
        )?;
        let list = data["list"].as_array().ok_or("排行榜响应缺少视频列表")?;
        Ok(VideoPage {
            items: cards(list),
            has_more: false,
        })
    }

    pub(super) fn related(&self, bvid: &str) -> Result<Vec<VideoCard>> {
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
