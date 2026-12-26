use super::*;

const DIRECTORY_SIZE: usize = 10;
const ARCHIVE_SIZE: usize = 30;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CollectionKind {
    Season,
    Series,
}

impl CollectionKind {
    fn id_field(self) -> &'static str {
        match self {
            Self::Season => "season_id",
            Self::Series => "series_id",
        }
    }
}

impl Catalog {
    fn collection_data(
        &self,
        mid: &str,
        path: &str,
        params: &[(&str, &str)],
        revision: Option<u32>,
    ) -> Result<Value> {
        let session = self.main_reader(revision)?;
        let result = self.get_data_from(
            path,
            params,
            credentials(&session),
            &format!("{SPACE_REFERER}{mid}"),
        );
        self.check_role(Role::Main, role_revision(&session))?;
        result
    }

    pub(in crate::vod) fn creator_collections(
        &self,
        mid: &str,
        page: u32,
        revision: Option<u32>,
    ) -> Result<Value> {
        check_mid(mid)?;
        let page = valid_page(page)?;
        let data = self.collection_data(
            mid,
            "/x/polymer/web-space/seasons_series_list",
            &[
                ("mid", mid),
                ("page_num", &page.to_string()),
                ("page_size", &DIRECTORY_SIZE.to_string()),
            ],
            revision,
        )?;
        let lists = data.get("items_lists").ok_or("空间响应缺少合集和列表")?;
        if !lists.is_object() && !lists.is_null() {
            return Err("空间合集和列表格式无效".into());
        }
        let mut items = Vec::new();
        let mut raw_len = 0;
        // The two kinds share one offset, but their numeric IDs can overlap.
        for (field, kind) in [
            ("seasons_list", CollectionKind::Season),
            ("series_list", CollectionKind::Series),
        ] {
            let rows = match &lists[field] {
                Value::Null => continue,
                Value::Array(rows) => rows,
                _ => return Err("空间合集和列表格式无效".into()),
            };
            raw_len += rows.len();
            items.extend(rows.iter().filter_map(|row| {
                let meta = &row["meta"];
                let id = blacklist::uid(&meta[kind.id_field()])?;
                let title = meta["name"].as_str()?.trim();
                if title.is_empty() || check_target(meta, mid).is_err() {
                    return None;
                }
                Some(json!({
                    "kind": kind,
                    "id": id.to_string(),
                    "title": title,
                    "cover": meta["cover"].as_str().and_then(|path| thumbnail(path, "480w_270h_1c")),
                    "count": meta["total"].as_u64(),
                    "published": meta["ptime"].as_u64().filter(|&time| time > 0),
                }))
            }));
        }
        let more = has_next_page_of_size(
            page,
            DIRECTORY_SIZE,
            raw_len,
            lists["page"]["total"].as_u64(),
        );
        Ok(json!({ "items": items, "hasMore": more }))
    }

    pub(in crate::vod) fn creator_collection_videos(
        &self,
        mid: &str,
        kind: CollectionKind,
        id: &str,
        page: u32,
        reverse: bool,
        revision: Option<u32>,
    ) -> Result<VideoPage> {
        check_mid(mid)?;
        if !positive_id(id) {
            return Err("合集或列表标识无效".into());
        }
        let pn = valid_page(page)?.to_string();
        let ps = ARCHIVE_SIZE.to_string();
        let mut params = vec![
            ("mid", mid),
            (kind.id_field(), id),
            ("web_location", "333.1387"),
        ];
        let path = match kind {
            CollectionKind::Season => {
                params.extend([
                    ("page_num", pn.as_str()),
                    ("page_size", ps.as_str()),
                    ("sort_reverse", if reverse { "true" } else { "false" }),
                ]);
                "/x/polymer/web-space/seasons_archives_list"
            }
            CollectionKind::Series => {
                params.extend([
                    ("pn", pn.as_str()),
                    ("ps", ps.as_str()),
                    ("sort", if reverse { "asc" } else { "desc" }),
                ]);
                "/x/series/archives"
            }
        };
        let data = self.collection_data(mid, path, &params, revision)?;
        let meta = &data["meta"];
        check_target(meta, mid)?;
        if let Some(target) = meta.get(kind.id_field())
            && blacklist::uid(target) != id.parse().ok()
        {
            return Err("返回的合集或列表与请求不符".into());
        }
        let rows = match data.get("archives") {
            Some(Value::Array(rows)) => rows.as_slice(),
            Some(Value::Null) => &[],
            _ => return Err("合集或列表响应缺少视频".into()),
        };
        Ok(VideoPage {
            items: Self::video_cards(rows, None),
            has_more: has_next_page_of_size(
                page,
                ARCHIVE_SIZE,
                rows.len(),
                data["page"]["total"].as_u64(),
            ),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use crate::vod::test_http::{serve, serve_from};
    use std::{net::TcpListener, thread};

    #[test]
    fn guests_page_mixed_directories_and_use_the_matching_archive_protocol() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let read = |data| {
                serve_from(
                    &listener,
                    "",
                    Some("https://space.bilibili.com/42"),
                    &json!({"code":0,"data":data}).to_string(),
                    || {},
                )
                .0
            };
            let directory = read(json!({"items_lists":{
                "seasons_list":[
                    {"meta":{"season_id":9007199254740993_u64,"name":" 合集 ","total":0,"mid":42,"ptime":123,
                        "cover":"//i0.hdslb.com/cover.jpg"}},
                    {"meta":{"season_id":1,"name":"其他作者","mid":32}}
                ],
                "series_list":[{"meta":{"series_id":"9007199254740993","name":"列表","cover":"https://other.example/img"}}],
                "page":{"total":11}
            }}));
            let season = read(json!({"page":{"total":31},"archives":[
                {"bvid":"BV1Kb411W75N","title":"视频","duration":75,"stat":{"view":88,"danmaku":0}},
                {"bvid":"BV1Kb411W75N","title":"重复"}, {"bvid":"invalid","title":"无效"}
            ]}));
            let series = read(
                json!({"page":{"total":31},"archives":[{"bvid":"BV1Kb411W75K","title":"尾页"}]}),
            );
            (directory, season, series)
        });
        let read = |value| {
            catalog
                .query(serde_json::from_value(value).unwrap())
                .unwrap()
        };
        let dir =
            read(json!({"action":"creatorCollections","mid":"42","page":1,"roleRevision":null}));
        let items = dir["items"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["id"], "9007199254740993");
        assert_eq!(items[0]["id"], items[1]["id"]);
        assert_eq!(items[0]["kind"], "season");
        assert_eq!(items[1]["kind"], "series");
        assert_eq!(items[0]["title"], "合集");
        assert_eq!(items[0]["published"], 123);
        assert_eq!(items[0]["count"], 0);
        assert_eq!(
            items[0]["cover"],
            "https://i0.hdslb.com/cover.jpg@480w_270h_1c.webp"
        );
        assert!(items[1]["cover"].is_null());
        assert_eq!(dir["hasMore"], true);
        let videos = |row: &Value, page, reverse| {
            read(json!({
                "action":"creatorCollectionVideos","mid":"42","kind":row["kind"],"id":row["id"],
                "page":page,"reverse":reverse,"roleRevision":null
            }))
        };
        let first = videos(&items[0], 1, true);
        assert_eq!(first["hasMore"], true);
        assert_eq!(first["items"].as_array().unwrap().len(), 1);
        assert_eq!(first["items"][0]["duration"], 75);
        assert_eq!(first["items"][0]["views"], 88);
        assert_eq!(first["items"][0]["danmaku"], 0);
        assert_eq!(videos(&items[1], 2, false)["hasMore"], false);
        let (directory, season, series) = server.join().unwrap();
        assert!(directory.starts_with(
            "GET /x/polymer/web-space/seasons_series_list?mid=42&page_num=1&page_size=10 "
        ));
        assert!(season.starts_with(
            "GET /x/polymer/web-space/seasons_archives_list?mid=42&season_id=9007199254740993&"
        ));
        assert!(season.contains("page_num=1&page_size=30&sort_reverse=true"));
        assert!(series.starts_with("GET /x/series/archives?mid=42&series_id=9007199254740993&"));
        assert!(series.contains("pn=2&ps=30&sort=desc"));
    }

    #[test]
    fn collections_reject_queued_guest_reads_wrong_targets_and_late_main_pages() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            profile: Some(profile.clone()),
            ..Catalog::default()
        };
        let revision = role_revision(&catalog.role_account(Role::Main));
        assert!(
            catalog
                .creator_collections("42", 1, None)
                .unwrap_err()
                .contains("主账号")
        );
        assert!(catalog.creator_collections("42", 0, revision).is_err());
        let videos = |id| {
            catalog.creator_collection_videos("42", CollectionKind::Series, id, 1, true, revision)
        };
        assert!(videos("0").is_err());
        let server = thread::spawn(move || {
            let (path, _) = serve(
                &listener,
                r#"{"code":0,"data":{"meta":{"series_id":7},"archives":[]}}"#,
                || {},
            );
            assert!(path.contains("sort=asc"));
            serve(&listener, r#"{"code":0,"data":{"items_lists":{}}}"#, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
        });
        assert!(videos("8").err().unwrap().contains("不符"));
        assert!(
            catalog
                .creator_collections("42", 1, revision)
                .unwrap_err()
                .contains("账号用途")
        );
        server.join().unwrap();
    }
}
