mod block;
mod chat;

pub use block::BlockRule;
pub use chat::ChatContent;
use serde_json::json;
use zeroize::Zeroizing;

use super::{library::number_string, *};

const FOLLOW_PAGE_SIZE: u64 = 9;
pub(super) const REFERER: &str = "https://live.bilibili.com/";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct LiveTicket {
    #[serde(flatten)]
    media: MediaTicket,
    line_qualities: Vec<Option<u64>>,
}

struct FlvLine {
    url: String,
    quality: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Area {
    id: u32,
    parent_id: u32,
    sort_type: Option<String>,
}

#[derive(Serialize)]
pub(super) struct Room {
    id: String,
    status: Option<u64>,
}

impl Catalog {
    pub(super) fn live_rooms(&self, page: u32, channel: bool, area: Option<Area>) -> Result<Value> {
        let page = valid_page(page)?;
        let session = self.role_account(Role::Recommend);
        let scope = self.discovery_account();
        let result = if channel || area.is_some() {
            self.channel_data(page, area.as_ref(), credentials(&session))
        } else {
            let path = format!(
                "/xlive/web-interface/v1/second/getUserRecommend?page={page}&page_size={PAGE_SIZE}&platform=web"
            );
            self.live_data(&path, credentials(&session))
        };
        self.check_role(Role::Recommend, role_revision(&session))?;
        let data = result?;
        let filter = self.author_filter(&scope)?;
        let page = if area.is_some() {
            area_page(&data, page, |uid| filter.contains(uid))?
        } else if channel {
            channel_page(&data, |uid| filter.contains(uid))?
        } else {
            room_page(&data, |uid| filter.contains(uid))?
        };
        self.check_discovery_account(&scope)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        Ok(page)
    }

    fn channel_data(
        &self,
        page: u32,
        area: Option<&Area>,
        account: Option<&Credentials>,
    ) -> Result<Value> {
        let page = page.to_string();
        let mut fields = vec![
            ("device_name", "android"),
            ("device_type", "0"),
            ("fnval", "912"),
            ("https_url_req", "1"),
            ("network", "wifi"),
            ("page", page.as_str()),
            ("scale", "2"),
        ];
        let (id, parent);
        let path = if let Some(area) = area {
            id = area.id.to_string();
            parent = area.parent_id.to_string();
            fields.extend([
                ("area_id", id.as_str()),
                ("parent_area_id", parent.as_str()),
                ("module_select", "0"),
                ("page_size", "20"),
                ("qn", "0"),
                ("tag_version", "1"),
            ]);
            if let Some(sort) = &area.sort_type {
                fields.push(("sort_type", sort));
            }
            "second/getList"
        } else {
            "index/feed"
        };
        self.live_app_data(path, fields, account)
    }

    fn live_app_data(
        &self,
        path: &str,
        mut fields: Vec<(&str, &str)>,
        account: Option<&Credentials>,
    ) -> Result<Value> {
        fields.extend([
            ("actionKey", "appkey"),
            ("channel", "master"),
            ("build", "8430300"),
            ("version", "8.43.0"),
            ("c_locale", "zh_CN"),
            ("device", "android"),
            ("disable_rcmd", "0"),
            ("mobi_app", "android"),
            ("platform", "android"),
            ("s_locale", "zh_CN"),
            (
                "statistics",
                r#"{"appId":1,"platform":3,"version":"8.43.0","abtest":""}"#,
            ),
        ]);
        let query = Credentials::app_query(account, fields)?;
        let url = Zeroizing::new(format!(
            "{}/xlive/app-interface/v2/{path}?{}",
            self.live_origin,
            query.as_str()
        ));
        Self::decode_data(self.get_url(&url, REFERER, None, REQUEST_TIMEOUT)?)
    }

    pub(super) fn live_areas(&self) -> Result<Value> {
        let session = self.role_account(Role::Recommend);
        let result = self.live_app_data("index/getAreaList", vec![], credentials(&session));
        self.check_role(Role::Recommend, role_revision(&session))?;
        let data = result?;
        let list = data["list"].as_array().ok_or("直播分区响应缺少分区目录")?;
        let mut groups = Vec::new();
        for group in list {
            let Some(name) = group["name"].as_str() else {
                continue;
            };
            let Some(entries) = group["area_list"].as_array() else {
                continue;
            };
            let areas: Vec<_> = entries.iter().filter_map(directory_area).collect();
            if !areas.is_empty() {
                groups.push(json!({"name":name, "areas":areas}));
            }
        }
        Ok(json!({"items":groups,"hasMore":false}))
    }

    pub(super) fn followed_live_rooms(&self, page: u32, revision: u32) -> Result<Value> {
        let page = valid_page(page)?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请刷新关注直播".into());
        }
        let path = format!(
            "/xlive/web-ucenter/user/following?page={page}&page_size={FOLLOW_PAGE_SIZE}&ignoreRecord=1&hit_ab=true"
        );
        let result = self.live_data(&path, Some(&account));
        self.check_role(Role::Main, Some(revision))?;
        followed_room_page(&result?, u64::from(page))
    }

    pub(super) fn live_detail(&self, id: &str) -> Result<Detail> {
        check_room(id)?;
        let session = self.role_account(Role::Heartbeat);
        let result = self.live_data(
            &format!("/xlive/web-room/v1/index/getH5InfoByRoom?room_id={id}"),
            credentials(&session),
        );
        self.check_role(Role::Heartbeat, role_revision(&session))?;
        let data = result?;
        let room = &data["room_info"];
        let id = number_string(&room["room_id"]).unwrap_or_else(|| id.to_owned());
        let title = room["title"].as_str().ok_or("直播间缺少标题")?;
        let author = data["anchor_info"]["base_info"]["uname"]
            .as_str()
            .unwrap_or_default();
        Ok(Detail {
            aid: None,
            coin_limit: None,
            author_id: number_string(&room["uid"]),
            is_season: false,
            season: None,
            course: None,
            live: Some(Room {
                id: id.clone(),
                status: room["live_status"].as_u64(),
            }),
            offline: None,
            intro: None,
            collection: None,
            video: VideoCard {
                bvid: format!("live{id}"),
                title: title.to_owned(),
                author: author.to_owned(),
                cover: None,
            },
            description: String::new(),
            parts: vec![Part {
                cid: id.clone(),
                number: 1,
                title: title.to_owned(),
                episode_id: None,
                episode_bvid: None,
                episode_aid: None,
            }],
            selected: id,
            explicit_part: true,
        })
    }

    pub(super) fn live_media(&self, id: &str, line: usize) -> Result<LiveTicket> {
        check_room(id)?;
        let session = self.role_account(Role::Heartbeat);
        let revision = role_revision(&session);
        let path = self.signed_path(
            "/xlive/web-room/v2/index/getRoomPlayInfo",
            [
                ("room_id", id),
                ("protocol", "0"),
                ("format", "0"),
                ("codec", "0"),
                ("qn", "150"),
                ("platform", "web"),
                ("ptype", "8"),
                ("web_location", "444.8"),
            ],
        )?;
        self.check_role(Role::Heartbeat, revision)?;
        let result = self.live_data(&path, credentials(&session));
        self.check_role(Role::Heartbeat, revision)?;
        let data = result?;
        if data["live_status"]
            .as_u64()
            .is_some_and(|status| status != 1)
        {
            return Err("直播间当前未开播".into());
        }
        let mut lines = flv_lines(&data["playurl_info"]["playurl"]["stream"]);
        if lines.is_empty() {
            return Err("此直播间暂无可用的 H.264 FLV 线路".into());
        }
        let index = line % lines.len();
        let line_qualities = lines.iter().map(|line| line.quality).collect();
        let video = lines.swap_remove(index).url;
        let mut ticket = self.store_ticket(MediaPlan {
            ticket: 0,
            bvid: format!("live{id}"),
            cid: id.to_owned(),
            video,
            audio: None,
            kind: MediaKind::Live,
            role_revision: revision,
        })?;
        ticket.line = Some(index);
        Ok(LiveTicket {
            media: ticket,
            line_qualities,
        })
    }

    pub(super) fn live_chat(&self, id: &str) -> Result<Value> {
        check_room(id)?;
        let data = self.live_data(
            &format!("/xlive/web-room/v1/dM/gethistory?roomid={id}"),
            None,
        )?;
        let list = match data.get("room") {
            Some(Value::Array(list)) => list.as_slice(),
            Some(Value::Null) => &[][..],
            _ => return Err("直播弹幕响应缺少列表".into()),
        };
        let items: Vec<_> = list
            .iter()
            .rev()
            .take(30)
            .rev()
            .filter_map(|item| {
                let message = item["text"].as_str()?;
                let user = item["user"]["base"]["name"]
                    .as_str()
                    .or_else(|| item["nickname"].as_str())
                    .unwrap_or("观众");
                let uid = block::uid(&item["user"]["uid"]).or_else(|| block::uid(&item["uid"]));
                let mut row = json!({ "user": user, "message": message, "uid": uid });
                if let Some(url) = chat::emote_image(&item["emoticon"]) {
                    row["emote"] = Value::String(url);
                }
                Some(row)
            })
            .collect();
        Ok(json!(items))
    }

    fn live_chat_account(&self, room: &str, revision: u32) -> Result<Arc<Credentials>> {
        check_room(room)?;
        let (current, account) = self.main_account()?;
        if current != revision {
            return Err("主账号已变更，请重新打开直播弹幕".into());
        }
        Ok(account)
    }

    pub(super) fn live_data(&self, path: &str, account: Option<&Credentials>) -> Result<Value> {
        Self::decode_data(self.get_url(
            &format!("{}{path}", self.live_origin),
            REFERER,
            account,
            REQUEST_TIMEOUT,
        )?)
    }
}

fn room_card(room: &Value) -> Option<Value> {
    let id = number_string(&room["roomid"])
        .or_else(|| number_string(&room["room_id"]))
        .or_else(|| number_string(&room["id"]))?;
    let title = room["title"].as_str()?;
    let cover = room["cover"]
        .as_str()
        .or_else(|| room["room_cover"].as_str())
        .or_else(|| room["user_cover"].as_str())
        .and_then(|path| thumbnail(path, "480w_270h_1c"));
    Some(json!({
        "id": id, "title": title, "cover": cover,
        "mid": number_string(&room["uid"]),
        "avatar": room["face"].as_str().and_then(|path| thumbnail(path, "96w_96h_1c")),
        "systemCover": room["system_cover"].as_str().and_then(|path| thumbnail(path, "480w_300h_1c")),
        "author": room["uname"].as_str().unwrap_or_default(),
        "area": room["area_name"].as_str().or_else(|| room["area_v2_name"].as_str()),
        "watched": room["watched_show"]["text_large"].as_str(),
    }))
}

fn directory_area(area: &Value) -> Option<Value> {
    let id = |value: &Value| {
        value
            .as_u64()
            .or_else(|| value.as_str()?.parse().ok())
            .and_then(|n| u32::try_from(n).ok())
    };
    Some(json!({
        "id": id(&area["id"])?, "parentId": id(&area["parent_id"])?,
        "name": area["name"].as_str()?,
        "pic": area["pic"].as_str().and_then(image_source),
    }))
}

fn channel_page(data: &Value, blocked: impl Fn(&Value) -> bool) -> Result<Value> {
    let cards = data["card_list"]
        .as_array()
        .ok_or("直播推荐响应缺少卡片列表")?;
    let mut items = Vec::new();
    let mut areas = Vec::new();
    for card in cards {
        let content = &card["card_data"];
        match card["card_type"].as_str() {
            Some("small_card_v1") => {
                let room = &content["small_card_v1"];
                if !blocked(&room["uid"]) {
                    items.extend(room_card(room));
                }
            }
            Some("area_entrance_v3") => {
                if let Some(list) = content["area_entrance_v3"]["list"].as_array() {
                    areas.extend(list.iter().filter_map(|area| {
                        Some(json!({
                            "id": area["area_v2_id"].as_u64()?,
                            "parentId": area["area_v2_parent_id"].as_u64()?,
                            "name": area["title"].as_str()?,
                        }))
                    }));
                }
            }
            _ => {}
        }
    }
    let has_more = !cards.is_empty() && data["has_more"] != 0 && data["has_more"] != false;
    Ok(json!({"items":items, "areas":areas, "hasMore":has_more}))
}

fn area_page(data: &Value, page: u32, blocked: impl Fn(&Value) -> bool) -> Result<Value> {
    let list = data["list"].as_array().ok_or("直播分区响应缺少房间列表")?;
    let mut result = room_page(data, blocked)?;
    result["hasMore"] = has_next_page(page, list.len(), data["count"].as_u64()).into();
    let tags: Vec<_> = data["new_tags"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|tag| {
            Some(json!({"name": tag["name"].as_str()?, "sortType": tag["sort_type"].as_str()}))
        })
        .collect();
    result["tags"] = tags.into();
    Ok(result)
}

fn followed_room_page(data: &Value, page: u64) -> Result<Value> {
    let list = match data.get("list") {
        Some(Value::Array(rows)) => rows.as_slice(),
        Some(Value::Null) => &[],
        _ => return Err("关注直播响应缺少房间列表".into()),
    };
    let items: Vec<_> = list
        .iter()
        .filter(|room| room["live_status"].as_u64() == Some(1))
        .filter_map(room_card)
        .collect();
    // The page boundary includes offline rooms. Only the UI knows how many
    // distinct live rooms it has already accepted across pages.
    let size = data["pageSize"]
        .as_u64()
        .filter(|&size| size > 0)
        .unwrap_or(FOLLOW_PAGE_SIZE);
    let more = if let Some(pages) = data["totalPage"].as_u64() {
        page < pages
    } else if let Some(count) = data["count"].as_u64() {
        page.saturating_mul(size) < count
    } else {
        list.len() as u64 >= size
    };
    Ok(json!({
        "items": items, "hasMore": !list.is_empty() && more,
        "itemCount": data["live_count"].as_u64(),
    }))
}

fn room_page(data: &Value, blocked: impl Fn(&Value) -> bool) -> Result<Value> {
    let list = data
        .as_array()
        .or_else(|| data["list"].as_array())
        .ok_or("直播推荐响应缺少房间列表")?;
    let items: Vec<_> = list
        .iter()
        .filter(|room| !blocked(&room["uid"]))
        .filter_map(room_card)
        .collect();
    let has_more = !list.is_empty()
        && data["has_more"]
            .as_bool()
            .unwrap_or(list.len() >= PAGE_SIZE);
    Ok(json!({ "items": items, "hasMore": has_more }))
}

fn check_room(id: &str) -> Result<()> {
    positive_id(id)
        .then_some(())
        .ok_or_else(|| "直播间编号无效".into())
}

fn flv_lines(stream: &Value) -> Vec<FlvLine> {
    let mut lines = Vec::<FlvLine>::new();
    let Some(streams) = stream.as_array() else {
        return lines;
    };
    for protocol in streams
        .iter()
        .filter(|stream| stream["protocol_name"] == "http_stream")
    {
        for format in protocol["format"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|format| format["format_name"] == "flv")
        {
            for codec in format["codec"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|codec| codec["codec_name"] == "avc")
            {
                let Some(base) = codec["base_url"]
                    .as_str()
                    .filter(|path| path.starts_with('/'))
                else {
                    continue;
                };
                for info in codec["url_info"].as_array().into_iter().flatten() {
                    let (Some(host), Some(extra)) = (info["host"].as_str(), info["extra"].as_str())
                    else {
                        continue;
                    };
                    let Ok(url) = Url::parse(&format!("{host}{base}{extra}")) else {
                        continue;
                    };
                    if url.scheme() == "https"
                        && url.port().is_none()
                        && url.username().is_empty()
                        && url.password().is_none()
                        && url.host_str().is_some_and(|host| {
                            host.ends_with(".bilivideo.com") || host.ends_with(".bilivideo.cn")
                        })
                    {
                        let url: String = url.into();
                        if !lines.iter().any(|line| line.url == url) {
                            lines.push(FlvLine {
                                url,
                                quality: codec["current_qn"].as_u64(),
                            });
                        }
                        if lines.len() == 8 {
                            return lines;
                        }
                    }
                }
            }
        }
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use std::{net::TcpListener, thread};

    #[test]
    fn directory_keeps_group_order_and_decodes_numeric_and_text_ids() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            live_origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let data = json!({"code":0,"data":{"list":[
                {"name":"音乐","area_list":[{"id":"0","parent_id":4,"name":"全部"}, {"id":"x","name":"无效"}]},
                {"name":"游戏","area_list":[{"id":5,"parent_id":"3","name":"电竞","pic":"//i0.hdslb.com/icon.png"}]}
            ]}});
            let (path, _) = test_http::serve_for(&listener, "", &data.to_string(), || {});
            assert!(path.starts_with("GET /xlive/app-interface/v2/index/getAreaList?"));
        });
        let directory = catalog.query(Query::LiveAreas).unwrap();
        assert_eq!(
            directory["items"],
            json!([
                {"name":"音乐","areas":[{"id":0,"parentId":4,"name":"全部","pic":null}]},
                {"name":"游戏","areas":[{"id":5,"parentId":3,"name":"电竞","pic":"https://i0.hdslb.com/icon.png"}]}
            ])
        );
        server.join().unwrap();
    }

    #[test]
    fn channel_areas_and_sorting_preserve_filtered_page_boundaries() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            live_origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let room = json!({"roomid":42,"uid":12,"title":"琴房","system_cover":"//i0.hdslb.com/frame.jpg"});
            let home = json!({"code":0,"data":{"has_more":0,"card_list":[
                {"card_type":"area_entrance_v3","card_data":{"area_entrance_v3":{"list":[
                    {"title":"音乐","area_v2_id":5,"area_v2_parent_id":2}]}}},
                {"card_type":"small_card_v1","card_data":{"small_card_v1":room}}
            ]}});
            let (path, _) = test_http::serve_for(&listener, "", &home.to_string(), || {});
            assert!(path.starts_with("GET /xlive/app-interface/v2/index/feed?"));
            let area = json!({"code":0,"data":{"count":41,"list":[room],"new_tags":[{"name":"最新","sort_type":"new"}]}});
            let (path, _) = test_http::serve_for(&listener, "", &area.to_string(), || {});
            assert!(path.starts_with("GET /xlive/app-interface/v2/second/getList?"));
            for field in ["area_id=5", "parent_area_id=2", "page=2", "sort_type=new"] {
                assert!(path.contains(field));
            }
            let filtered = area_page(&area["data"], 2, |_| true).unwrap();
            assert_eq!(filtered["items"], json!([]));
            assert_eq!(filtered["hasMore"], true);
        });
        let query = |value| {
            catalog
                .query(serde_json::from_value(value).unwrap())
                .unwrap()
        };
        let home = query(json!({"action":"liveRooms","channel":true,"page":1}));
        assert_eq!(home["areas"], json!([{"id":5,"parentId":2,"name":"音乐"}]));
        assert_eq!(
            home["items"][0]["systemCover"],
            "https://i0.hdslb.com/frame.jpg@480w_300h_1c.webp"
        );
        assert_eq!(home["hasMore"], false);
        let page = query(
            json!({"action":"liveRooms","channel":true,"area":{"id":5,"parentId":2,"sortType":"new"},"page":2}),
        );
        assert_eq!(page["tags"], json!([{"name":"最新","sortType":"new"}]));
        assert_eq!(page["items"], home["items"]);
        server.join().unwrap();
    }

    #[test]
    fn followed_rooms_use_the_supplied_main_revision_and_reject_late_pages() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            live_origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let revision = catalog.main_account().unwrap().0;
        let query = |page: u32, owner: u32| {
            let request = json!({"action":"followedLiveRooms","page":page,"roleRevision":owner});
            catalog.query(serde_json::from_value(request).unwrap())
        };
        assert!(query(0, revision).unwrap_err().contains("页码"));
        assert!(query(1, revision + 1).unwrap_err().contains("已变更"));
        let server = thread::spawn(move || {
            let body = json!({"code":0,"data":{"live_count":2,"totalPage":3,"list":[
                {"roomid":41,"live_status":0,"title":"离线"},
                {"roomid":9007199254740993_u64,"live_status":1,"title":"已开播","uname":"甲",
                    "uid":42,"face":"//i0.hdslb.com/face.jpg","area_name":"音乐","room_cover":"//i0.hdslb.com/cover.jpg"}
            ]}});
            let (path, _) = test_http::serve(&listener, &body.to_string(), || {});
            assert!(path.starts_with(
                "GET /xlive/web-ucenter/user/following?page=1&page_size=9&ignoreRecord=1&hit_ab=true "
            ));
            test_http::serve(&listener, &body.to_string(), || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
        });
        let first = query(1, revision).unwrap();
        assert_eq!(
            first["items"],
            json!([{"id":"9007199254740993","title":"已开播","author":"甲","area":"音乐","watched":null,
            "mid":"42","avatar":"https://i0.hdslb.com/face.jpg@96w_96h_1c.webp","systemCover":null,
            "cover":"https://i0.hdslb.com/cover.jpg@480w_270h_1c.webp"}])
        );
        assert_eq!(first["hasMore"], true);
        assert_eq!(first["itemCount"], 2);
        assert!(query(2, revision).unwrap_err().contains("已变更"));
        server.join().unwrap();
    }

    #[test]
    fn followed_rooms_use_raw_page_bounds_even_if_every_room_is_offline() {
        let rows = json!([{"roomid":1,"live_status":0,"title":"离线"}]);
        for (source, expected) in [
            (json!({"list":rows,"totalPage":3,"count":1}), true),
            (json!({"list":rows,"totalPage":2,"count":99}), false),
            (json!({"list":rows,"count":3,"pageSize":1}), true),
            (json!({"list":rows,"count":18,"pageSize":0}), false),
            (json!({"list":rows,"pageSize":1}), true),
            (json!({"list":null,"totalPage":4}), false),
        ] {
            let page = followed_room_page(&source, 2).unwrap();
            assert_eq!(page["items"], json!([]));
            assert_eq!(page["hasMore"], expected);
        }
        assert!(followed_room_page(&json!({}), 1).is_err());
    }

    #[test]
    fn filters_by_streamer_not_room_id_and_preserves_raw_page_boundary() {
        let data = json!({"list":[
            {"uid":"42","roomid":77,"title":"屏蔽"},
            {"uid":77,"roomid":42,"title":"保留","area_v2_name":"游戏","watched_show":{"text_large":"3万人看过"}}
        ], "has_more":true});
        let page = room_page(&data, |uid| blacklist::uid(uid) == Some(42)).unwrap();
        assert_eq!(page["items"].as_array().unwrap().len(), 1);
        assert_eq!(page["items"][0]["title"], "保留");
        assert_eq!(page["items"][0]["area"], "游戏");
        assert_eq!(page["items"][0]["watched"], "3万人看过");
        let empty = room_page(&data, |_| true).unwrap();
        assert_eq!(empty["items"], json!([]));
        assert_eq!(empty["hasMore"], true);
    }

    #[test]
    fn live_ticket_reports_available_qualities_but_only_native_plans_contain_urls() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            signing_key: Mutex::new(Some((Instant::now(), "sample".into()))),
            live_origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let streams = json!([{"protocol_name":"http_stream","format":[{"format_name":"flv","codec":[
                {"codec_name":"avc","base_url":"/a.flv","current_qn":150,"url_info":[
                    {"host":"https://a.bilivideo.com","extra":"?token=sample"}]},
                {"codec_name":"avc","base_url":"/b.flv","current_qn":80,"url_info":[
                    {"host":"https://b.bilivideo.com","extra":"?token=sample"}]}
            ]}]}]);
            let body = json!({"code":0,"data":{"live_status":1,"playurl_info":{"playurl":{"stream":streams}}}});
            for _ in 0..2 {
                test_http::serve_for(&listener, "", &body.to_string(), || {});
            }
        });
        for (line, expected, host) in [(1, 1, "b"), (2, 0, "a")] {
            let query = json!({"action":"liveMedia","room":"11","line":line});
            let response = catalog
                .query(serde_json::from_value(query).unwrap())
                .unwrap();
            let ticket = response["ticket"].as_u64().unwrap() as u32;
            assert_eq!(
                response,
                json!({"ticket":ticket,"line":expected,"lineQualities":[150,80]})
            );
            let plan = catalog.take_plan(ticket).unwrap();
            assert_eq!(
                plan.video,
                format!("https://{host}.bilivideo.com/{host}.flv?token=sample")
            );
        }
        server.join().unwrap();
    }

    #[test]
    fn keeps_distinct_https_flv_fallbacks_in_service_order() {
        let stream = json!([{
            "protocol_name": "http_stream",
            "format": [{"format_name": "flv", "codec": [{
                "codec_name": "avc", "base_url": "/room.flv",
                "url_info": [
                    {"host": "https://a.bilivideo.com", "extra": "?line=1"},
                    {"host": "http://b.bilivideo.cn", "extra": ""},
                    {"host": "https://a.bilivideo.com", "extra": "?line=1"},
                    {"host": "https://c.bilivideo.cn", "extra": "?line=2"}
                ]
            }]}]
        }]);
        assert_eq!(
            flv_lines(&stream)
                .into_iter()
                .map(|line| line.url)
                .collect::<Vec<_>>(),
            [
                "https://a.bilivideo.com/room.flv?line=1",
                "https://c.bilivideo.cn/room.flv?line=2",
            ]
        );
    }
}
