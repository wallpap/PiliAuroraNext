use serde_json::json;

use super::{library::number_string, *};

const FOLLOW_PAGE_SIZE: u64 = 9;
pub(super) const REFERER: &str = "https://live.bilibili.com/";

#[derive(Serialize)]
pub(super) struct Room {
    id: String,
    status: Option<u64>,
}

impl Catalog {
    pub(super) fn live_rooms(&self, page: u32) -> Result<Value> {
        let page = valid_page(page)?;
        let session = self.role_account(Role::Recommend);
        let scope = self.discovery_account();
        let path = format!(
            "/xlive/web-interface/v1/second/getUserRecommend?page={page}&page_size={PAGE_SIZE}&platform=web"
        );
        let result = self.live_data(&path, credentials(&session));
        self.check_role(Role::Recommend, role_revision(&session))?;
        let data = result?;
        let filter = self.author_filter(&scope)?;
        let page = room_page(&data, |uid| filter.contains(uid))?;
        self.check_discovery_account(&scope)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        Ok(page)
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

    pub(super) fn live_media(&self, id: &str, line: usize) -> Result<MediaTicket> {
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
        let mut lines = flv_urls(&data["playurl_info"]["playurl"]["stream"]);
        if lines.is_empty() {
            return Err("此直播间暂无可用的 H.264 FLV 线路".into());
        }
        let index = line % lines.len();
        let video = lines.swap_remove(index);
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
        Ok(ticket)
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
                Some(json!({ "user": user, "message": message }))
            })
            .collect();
        Ok(json!(items))
    }

    fn live_data(&self, path: &str, account: Option<&Credentials>) -> Result<Value> {
        Self::decode_data(self.get_url(
            &format!("{}{path}", self.live_origin),
            REFERER,
            account,
            REQUEST_TIMEOUT,
        )?)
    }
}

fn room_card(room: &Value) -> Option<Value> {
    let id = number_string(&room["roomid"]).or_else(|| number_string(&room["room_id"]))?;
    let title = room["title"].as_str()?;
    let cover = room["cover"]
        .as_str()
        .or_else(|| room["room_cover"].as_str())
        .or_else(|| room["user_cover"].as_str())
        .and_then(|path| thumbnail(path, "480w_270h_1c"));
    Some(json!({
        "id": id, "title": title, "cover": cover,
        "author": room["uname"].as_str().unwrap_or_default(),
        "area": room["area_name"].as_str().or_else(|| room["area_v2_name"].as_str()),
        "watched": room["watched_show"]["text_large"].as_str(),
    }))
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

fn flv_urls(stream: &Value) -> Vec<String> {
    let mut lines = Vec::new();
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
                        if !lines.contains(&url) {
                            lines.push(url);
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
                    "area_name":"音乐","room_cover":"//i0.hdslb.com/cover.jpg"}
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
            flv_urls(&stream),
            [
                "https://a.bilivideo.com/room.flv?line=1",
                "https://c.bilivideo.cn/room.flv?line=2",
            ]
        );
    }
}
