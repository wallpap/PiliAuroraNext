use super::*;
use crate::profile::DiscoveryAccount;

#[derive(Clone, Copy, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum TopicReaction {
    Like,
    Favorite,
}

fn topic_id(value: &str) -> Result<u64> {
    value
        .parse::<u64>()
        .ok()
        .filter(|id| *id != 0 && id.to_string() == value)
        .ok_or_else(|| "话题标识无效".into())
}

#[derive(Deserialize)]
pub struct PublishTopic {
    id: String,
    name: String,
}

fn topic_name(name: &str) -> Option<&str> {
    let name = name.trim();
    (!name.is_empty() && !name.chars().any(char::is_control)).then_some(name)
}

impl PublishTopic {
    pub(super) fn payload(&self) -> Result<Value> {
        // Keep IDs as strings across the JS bridge. The create API takes a JSON integer.
        let id = topic_id(&self.id)?;
        let name = topic_name(&self.name).ok_or("动态话题名称无效")?;
        Ok(json!({"id":id, "name":name, "from_source":"dyn.web.list", "from_topic_id":0}))
    }
}

#[derive(Serialize)]
pub(in crate::vod) struct TopicPage {
    #[serde(flatten)]
    page: DynamicPage,
    sorts: Vec<Value>,
    selected: Option<u32>,
    fold: Option<Fold>,
}

#[derive(Serialize)]
struct Fold {
    index: usize,
    description: String,
    count: u64,
}

fn topic_cards(cards: &[Value], filter: &AuthorFilter<'_>) -> (Vec<DynamicPost>, Option<Fold>) {
    let mut items = Vec::new();
    let mut fold = None;
    for card in cards {
        let marker = &card["fold_card_item"];
        if fold.is_none() && marker.is_object() {
            // The UI inserts the marker among visible posts, after author filtering.
            fold = Some(Fold {
                index: items.len(),
                description: nonempty_text(&marker["fold_desc"])
                    .unwrap_or_default()
                    .to_owned(),
                count: marker["fold_count"].as_u64().unwrap_or_default(),
            });
        }
        if let Some(post) = feed_post(&card["dynamic_card_item"], Some(filter)) {
            items.push(post);
        }
    }
    (items, fold)
}

fn topic_items(data: &Value) -> Result<Vec<Value>> {
    let rows = match &data["topic_items"] {
        Value::Null => return Ok(Vec::new()),
        Value::Array(rows) => rows,
        _ => return Err("话题列表格式无效".into()),
    };
    Ok(rows
        .iter()
        .filter_map(|topic| {
            let id = blacklist::uid(&topic["id"])?;
            let name = topic_name(topic["name"].as_str()?)?;
            Some(json!({
                "id": id.to_string(), "name": name,
                "views": topic["view"].as_u64().unwrap_or_default(),
                "discuss": topic["discuss"].as_u64().unwrap_or_default(),
            }))
        })
        .collect())
}

impl Catalog {
    fn topic_recommend_reader(&self, expected: Option<u32>) -> Result<Option<RoleAccount>> {
        let reader = self
            .profile
            .as_ref()
            .map(|profile| profile.role_account(Role::Recommend))
            .transpose()?;
        let current = match expected {
            Some(_) => role_revision(&reader) == expected,
            None => credentials(&reader).is_none(),
        };
        if !current {
            return Err("推荐账号已变更，请刷新页面".into());
        }
        Ok(reader)
    }

    pub(in crate::vod) fn recommended_topics(&self, revision: Option<u32>) -> Result<Value> {
        let reader = self.topic_recommend_reader(revision)?;
        let result = self.get_data_for(
            "/x/topic/web/dynamic/rcmd",
            &[
                ("source", "Web"),
                ("page_size", "25"),
                ("web_location", "333.1365"),
            ],
            credentials(&reader),
        );
        self.check_role(Role::Recommend, role_revision(&reader))?;
        Ok(json!({"items": topic_items(&result?)?, "hasMore": false}))
    }

    pub(in crate::vod) fn search_publish_topics(
        &self,
        keyword: &str,
        page: u32,
        revision: u32,
    ) -> Result<Value> {
        let page = valid_page(page)?;
        let keyword = keyword.trim();
        if keyword.chars().count() > 120 || keyword.chars().any(char::is_control) {
            return Err("话题搜索词无效".into());
        }
        let account = self.dynamics_account(revision)?;
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        query
            .append_pair("keywords", keyword)
            .append_pair("content", "");
        if page == 1 {
            query
                .append_pair("page_size", "20")
                .append_pair("page_num", "1");
        } else {
            query.append_pair("offset", &((page - 1) * 20).to_string());
        }
        query.append_pair("web_location", "333.1365");
        let url = format!("{}/x/topic/pub/search?{}", self.app_origin, query.finish());
        let result = self.get_url(&url, DYNAMICS_REFERER, Some(&account), REQUEST_TIMEOUT);
        self.check_role(Role::Main, Some(revision))?;
        let data = Self::decode_data(result?)?;
        let more = data["page_info"]["has_more"].as_bool().unwrap_or_default();
        Ok(json!({"items": topic_items(&data)?, "hasMore": more}))
    }

    // Topic cards use the recommendation account. The main account owns only
    // the author filter, including any blacklist lookup during projection.
    fn topic_readers(
        &self,
        revision: Option<u32>,
        recommend_revision: Option<u32>,
    ) -> Result<(Option<DiscoveryAccount>, Option<RoleAccount>)> {
        let Some(profile) = &self.profile else {
            if revision.is_some() || recommend_revision.is_some() {
                return Err("账号用途已变更，请重新加载".into());
            }
            return Ok((None, None));
        };
        let scope = profile.discovery_account()?;
        if scope.main.credentials.as_ref().map(|_| scope.main.revision) != revision {
            return Err("主账号已变更，请刷新页面".into());
        }
        Ok((
            Some(scope),
            self.topic_recommend_reader(recommend_revision)?,
        ))
    }

    pub(in crate::vod) fn dynamic_topic(&self, id: &str, revision: Option<u32>) -> Result<Value> {
        let requested = topic_id(id)?;
        let session = self.main_reader(revision)?;
        let url = format!(
            "{}/x/topic/web/details/top?topic_id={id}&source=Web",
            self.app_origin
        );
        let response = self.get_url(
            &url,
            DYNAMICS_REFERER,
            credentials(&session),
            REQUEST_TIMEOUT,
        );
        self.check_role(Role::Main, role_revision(&session))?;
        let data = Self::decode_data(response?)?;
        let topic = &data["top_details"]["topic_item"];
        if blacklist::uid(&topic["id"]) != Some(requested) {
            return Err("话题详情与请求目标不符".into());
        }
        Ok(json!({
            "name": topic["name"].as_str().and_then(topic_name).ok_or("话题名称缺失")?,
            "description": nonempty_text(&topic["description"]),
            "views": topic["view"].as_u64().unwrap_or_default(),
            "discuss": topic["discuss"].as_u64().unwrap_or_default(),
            "like": {"active": topic["is_like"].as_bool().unwrap_or_default(),
                     "count": topic["like"].as_u64().unwrap_or_default()},
            "favorite": {"active": topic["is_fav"].as_bool().unwrap_or_default(),
                         "count": topic["fav"].as_u64().unwrap_or_default()},
        }))
    }

    pub(in crate::vod) fn set_topic_reaction(
        &self,
        id: &str,
        kind: TopicReaction,
        active: bool,
        revision: u32,
    ) -> Result<Value> {
        let key = (revision, topic_id(id)?, kind);
        with_access(&self.topic_writes, key, true, || {
            let account = self.dynamics_account(revision)?;
            let csrf = account.csrf().ok_or("主账号缺少操作凭据")?;
            let mut fields = vec![("topic_id", id), ("csrf", csrf)];
            let path = match kind {
                TopicReaction::Like => {
                    fields.extend([
                        ("action", if active { "like" } else { "cancel_like" }),
                        ("up_mid", account.uid()),
                        ("business", "topic"),
                    ]);
                    "/x/topic/like"
                }
                TopicReaction::Favorite if active => "/x/topic/fav/sub/add",
                TopicReaction::Favorite => "/x/topic/fav/sub/cancel",
            };
            let result = self.post_for(path, &fields, &account);
            self.check_role(Role::Main, Some(revision))?;
            Ok(match result {
                Ok(()) => json!({"state":"applied"}),
                Err(MutationError::Rejected(message)) => {
                    json!({"state":"rejected","message":message})
                }
                Err(MutationError::Unknown) => json!({"state":"unknown"}),
            })
        })
    }

    pub(in crate::vod) fn dynamic_topic_feed(
        &self,
        id: &str,
        sort: u32,
        offset: Option<&str>,
        revision: Option<u32>,
        recommend_revision: Option<u32>,
    ) -> Result<TopicPage> {
        if !positive_id(id) || offset.is_some_and(|cursor| !valid_offset(cursor)) {
            return Err("话题标识或分页位置无效".into());
        }
        let (scope, session) = self.topic_readers(revision, recommend_revision)?;
        let sort = sort.to_string();
        let mut query = vec![
            ("topic_id", id),
            ("sort_by", sort.as_str()),
            ("page_size", "20"),
            ("source", "Web"),
            ("features", FEATURES),
        ];
        if let Some(cursor) = offset {
            query.push(("offset", cursor));
        }
        let result = self.get_data_for(
            "/x/polymer/web-dynamic/v1/feed/topic",
            &query,
            credentials(&session),
        );
        self.check_role(Role::Recommend, role_revision(&session))?;
        self.check_discovery_account(&scope)?;
        let data = result?;
        let list = data.get("topic_card_list").ok_or("话题响应缺少列表")?;
        let (cards, offset) = dynamic_page_entries(list, offset)?;
        let filter = self.author_filter(&scope)?;
        let (items, fold) = topic_cards(cards, &filter);
        self.check_discovery_account(&scope)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        let config = &list["topic_sort_by_conf"];
        let sorts = config["all_sort_by"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                let sort = u32::try_from(entry["sort_by"].as_u64()?).ok()?;
                let label = nonempty_text(&entry["sort_name"])?;
                Some(json!({"sort":sort,"label":label}))
            })
            .collect();
        Ok(TopicPage {
            page: DynamicPage {
                items,
                offset,
                total: list["total"].as_u64(),
            },
            fold,
            sorts,
            selected: config["show_sort_by"]
                .as_u64()
                .and_then(|sort| u32::try_from(sort).ok()),
        })
    }

    pub(in crate::vod) fn dynamic_topic_fold(
        &self,
        id: &str,
        sort: u32,
        revision: Option<u32>,
        recommend_revision: Option<u32>,
    ) -> Result<Value> {
        if !positive_id(id) {
            return Err("话题标识无效".into());
        }
        let (scope, session) = self.topic_readers(revision, recommend_revision)?;
        let result = self.get_data_for(
            "/x/topic/web/details/fold",
            &[("topic_id", id), ("sort_by", &sort.to_string())],
            credentials(&session),
        );
        self.check_role(Role::Recommend, role_revision(&session))?;
        self.check_discovery_account(&scope)?;
        let data = result?;
        let cards = data["topic_card_list"]["items"]
            .as_array()
            .ok_or("展开内容不完整，请重试")?;
        let filter = self.author_filter(&scope)?;
        let (items, _) = topic_cards(cards, &filter);
        self.check_discovery_account(&scope)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        Ok(json!({"items":items}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, IncognitoMode, tests::sample_profile};
    use crate::vod::test_http::{serve, serve_for};
    use std::{net::TcpListener, thread};

    #[test]
    fn topic_writes_check_the_reader_lock_form_and_receipt() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let revision = profile.role_account(Role::Main).unwrap().revision;
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            profile: Some(profile.clone()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            for (action, response) in [
                ("like", r#"{"code":0}"#),
                ("cancel_like", r#"{"code":-400}"#),
            ] {
                let (path, body) = serve(&listener, response, || {});
                assert!(path.starts_with("POST /x/topic/like "));
                assert_eq!(
                    body,
                    format!(
                        "topic_id=42&csrf=sample-a&action={action}&up_mid=10001&business=topic"
                    )
                );
            }
            let (path, body) = serve(&listener, "invalid", || {});
            assert!(path.starts_with("POST /x/topic/fav/sub/add "));
            assert_eq!(body, "topic_id=42&csrf=sample-a");
            let (path, body) = serve(&listener, r#"{"code":0}"#, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            assert!(path.starts_with("POST /x/topic/fav/sub/cancel "));
            assert_eq!(body, "topic_id=42&csrf=sample-a");
        });
        let write = |id, kind, active, role| {
            catalog.query(serde_json::from_value(json!({
            "action":"setTopicReaction","id":id,"kind":kind,"active":active,"roleRevision":role
        })).unwrap())
        };
        let key = (revision, 42, TopicReaction::Like);
        catalog.topic_writes.lock().unwrap().insert(key);
        assert!(write("42", "like", true, revision).is_err());
        assert!(write("042", "like", true, revision).is_err());
        assert!(write("42", "favorite", true, revision + 1).is_err());
        catalog.topic_writes.lock().unwrap().remove(&key);
        assert_eq!(
            write("42", "like", true, revision).unwrap()["state"],
            "applied"
        );
        assert_eq!(
            write("42", "like", false, revision).unwrap()["state"],
            "rejected"
        );
        assert_eq!(
            write("42", "favorite", true, revision).unwrap()["state"],
            "unknown"
        );
        assert!(write("42", "favorite", false, revision).is_err());
        assert!(catalog.topic_writes.lock().unwrap().is_empty());
        server.join().unwrap();
    }

    #[test]
    fn publish_topic_search_uses_main_encodes_the_keyword_and_pages_by_offset() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        profile
            .command(Command::Assign {
                role: Role::Recommend,
                uid: Some("9007199254740999".into()),
                revision: 1,
            })
            .unwrap();
        let revision = profile.role_account(Role::Main).unwrap().revision;
        let catalog = Catalog {
            app_origin: format!("http://{}", listener.local_addr().unwrap()),
            profile: Some(profile.clone()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":{"topic_items":[
                {"id":42,"name":" 书 "},{"id":3,"name":"a\nb"}
            ],"page_info":{"has_more":true}}})
            .to_string();
            let (path, _) = serve(&listener, &response, || {});
            assert!(path.starts_with("GET /x/topic/pub/search?keywords=A%2BB%26C&content=&page_size=20&page_num=1&web_location=333.1365 "));
            let (path, _) = serve(&listener, &response, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 2,
                    })
                    .unwrap();
            });
            assert!(path.starts_with("GET /x/topic/pub/search?keywords=A%2BB%26C&content=&offset=40&web_location=333.1365 "));
        });
        let read =
            |keyword, page, role| {
                catalog.query(serde_json::from_value(json!({
            "action":"searchPublishTopics","keyword":keyword,"page":page,"roleRevision":role
        })).unwrap())
            };
        assert!(read("", 1, revision + 1).is_err());
        assert!(read("x\ny", 1, revision).is_err());
        assert!(read("", 0, revision).is_err());
        assert!(read("", 101, revision).is_err());
        assert_eq!(
            read(" A+B&C ", 1, revision).unwrap(),
            json!({
                "items":[{"id":"42","name":"书","views":0,"discuss":0}],"hasMore":true
            })
        );
        assert!(read("A+B&C", 3, revision).is_err());
        server.join().unwrap();
    }

    #[test]
    fn publishing_a_topic_keeps_the_exact_id_separate_from_repost_and_text() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let revision = profile.role_account(Role::Main).unwrap().revision;
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            profile: Some(profile),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let (path, body) = serve(&listener, r#"{"code":0,"data":{"dyn_id":"123"}}"#, || {});
            assert!(path.starts_with("POST /x/dynamic/feed/create/dyn?"));
            let payload: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(
                payload["dyn_req"]["topic"],
                json!({
                    "id":9007199254740999u64, "name":"白夜", "from_source":"dyn.web.list", "from_topic_id":0
                })
            );
            assert_eq!(
                payload["dyn_req"]["content"]["contents"][0]["raw_text"],
                "正文"
            );
            assert_eq!(payload["web_repost_src"]["dyn_id_str"], "42");
        });
        let post =
            |id, name, role| {
                catalog.query(serde_json::from_value(json!({
            "action":"publishDynamic","message":"正文","repostId":"42","roleRevision":role,
            "topic":{"id":id,"name":name}
        })).unwrap())
            };
        for id in ["0", "01", "+1", "18446744073709551616"] {
            assert!(post(id, "白夜", revision).is_err());
        }
        assert!(post("1", " ", revision).is_err());
        assert!(post("1", "a\nb", revision).is_err());
        assert!(post("1", "白夜", revision + 1).is_err());
        assert_eq!(
            post("9007199254740999", "白夜", revision).unwrap(),
            json!({"state":"published","id":"123"})
        );
        server.join().unwrap();
    }

    #[test]
    fn recommendations_use_only_the_recommend_reader_and_reject_late_results() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        profile
            .command(Command::Assign {
                role: Role::Recommend,
                uid: Some("9007199254740999".into()),
                revision: 1,
            })
            .unwrap();
        let revision = profile.role_account(Role::Recommend).unwrap().revision;
        let catalog = Catalog {
            origin: format!("http://{}", listener.local_addr().unwrap()),
            profile: Some(profile.clone()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let response = json!({"code":0,"data":{"topic_items":[
                {"id":0,"name":"无效"},{"id":3,"name":" "},
                {"id":9007199254740999u64,"name":"白夜","view":12000,"discuss":20},
                {"id":"2","name":"月亮"}
            ]}})
            .to_string();
            let (path, _) = serve_for(&listener, "sample-b", &response, || {});
            assert!(path.starts_with(
                "GET /x/topic/web/dynamic/rcmd?source=Web&page_size=25&web_location=333.1365 "
            ));
            serve_for(&listener, "sample-b", &response, || {
                profile
                    .command(Command::Assign {
                        role: Role::Recommend,
                        uid: None,
                        revision: 2,
                    })
                    .unwrap();
            });
            serve_for(
                &listener,
                "",
                r#"{"code":0,"data":{"topic_items":null}}"#,
                || {},
            );
        });
        let read = |recommend: Option<u32>| {
            catalog.query(
                serde_json::from_value(json!({
                    "action":"recommendedTopics","recommendRevision":recommend
                }))
                .unwrap(),
            )
        };
        assert!(read(None).is_err());
        assert_eq!(
            read(Some(revision)).unwrap(),
            json!({"items":[
            {"id":"9007199254740999","name":"白夜","views":12000,"discuss":20},
            {"id":"2","name":"月亮","views":0,"discuss":0}
        ],"hasMore":false})
        );
        assert!(read(Some(revision)).is_err());
        assert!(read(Some(revision)).is_err());
        assert_eq!(read(None).unwrap(), json!({"items":[],"hasMore":false}));
        server.join().unwrap();
    }

    #[test]
    fn guest_topic_reads_keep_exact_ids_sort_and_opaque_cursor() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let catalog = Catalog {
            app_origin: origin.clone(),
            origin,
            ..Catalog::default()
        };
        let id = "9007199254740999";
        let server = thread::spawn(move || {
            let header = json!({"code":0,"data":{"top_details":{"topic_item":{
                "id":9007199254740999u64,"name":"白夜","view":10,"discuss":4,
                "is_like":true, "like":2, "fav":4, "is_fav":false
            }}}});
            let (path, _) = serve_for(&listener, "", &header.to_string(), || {});
            assert!(path.starts_with(&format!(
                "GET /x/topic/web/details/top?topic_id={id}&source=Web"
            )));
            let feed = json!({"code":0,"data":{"topic_card_list":{
                "items":[{"fold_card_item":{}},{"dynamic_card_item":{"id_str":"123"}}],
                "has_more":true,"offset":"page+/",
                "topic_sort_by_conf":{"show_sort_by":2,"all_sort_by":[{"sort_by":2,"sort_name":"最新"}]}
            }}});
            let (path, _) = serve_for(&listener, "", &feed.to_string(), || {});
            assert!(path.starts_with(&format!(
                "GET /x/polymer/web-dynamic/v1/feed/topic?topic_id={id}&sort_by=2&"
            )));
            assert!(path.contains("offset=page%2B%2F"));
            let (path, _) = serve_for(
                &listener,
                "",
                r#"{"code":0,"data":{"topic_card_list":{"items":[]}}}"#,
                || {},
            );
            assert!(path.starts_with(&format!(
                "GET /x/topic/web/details/fold?topic_id={id}&sort_by=2 "
            )));
        });
        let read = |query| catalog.query(serde_json::from_value(query).unwrap());
        let header = read(json!({"action":"dynamicTopic", "id":id})).unwrap();
        assert_eq!(header["name"], "白夜");
        assert_eq!(header["like"], json!({"active":true,"count":2}));
        assert_eq!(header["favorite"], json!({"active":false,"count":4}));
        let page =
            read(json!({"action":"dynamicTopicFeed", "id":id,"sort":2,"offset":"page+/"})).unwrap();
        assert_eq!(page["sorts"], json!([{"sort":2,"label":"最新"}]));
        assert_eq!(page["items"][0]["id"], "123");
        assert!(page["offset"].is_null());
        assert_eq!(page["fold"]["index"], 0);
        let fold = read(json!({"action":"dynamicTopicFold", "id":id,"sort":2,"roleRevision":null}))
            .unwrap();
        assert_eq!(fold, json!({"items":[]}));
        server.join().unwrap();
    }

    #[test]
    fn topic_fold_uses_filtered_positions_and_rejects_stale_accounts() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        profile
            .command(Command::Assign {
                role: Role::Recommend,
                uid: Some("9007199254740999".into()),
                revision: 1,
            })
            .unwrap();
        let revision = profile.role_account(Role::Main).unwrap().revision;
        let recommend = Some(profile.role_account(Role::Recommend).unwrap().revision);
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let feed = json!({"code":0,"data":{"topic_card_list":{"has_more":false,"items":[
                {"dynamic_card_item":{"id_str":"1","orig":{"modules":{"module_author":{"mid":41}}}}},
                {"dynamic_card_item":{"id_str":"2"}}, {"dynamic_card_item":{"id_str":"0"}},
                {"fold_card_item":{"fold_count":2,"fold_desc":"展开更多"}},
                {"dynamic_card_item":{"id_str":"3"}}
            ]}}}).to_string();
            serve_for(&listener, "sample-b", &feed, || {});
            serve(
                &listener,
                r#"{"code":0,"data":{"list":[{"mid":41}]}}"#,
                || {},
            );
            let fold = json!({"code":0,"data":{"topic_card_list":{"items":[
                {"dynamic_card_item":{"id_str":"4","modules":{"module_author":{"mid":41}}}},
                {"dynamic_card_item":{"id_str":"9007199254740993"}}
            ]}}})
            .to_string();
            serve_for(&listener, "sample-b", &fold, || {});
            serve_for(&listener, "sample-b", &fold, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 2,
                    })
                    .unwrap();
            });
        });
        let read = |id, role| catalog.dynamic_topic_fold(id, 0, role, recommend);
        for id in ["0", "18446744073709551616", "1&sort_by=2"] {
            assert!(read(id, Some(revision)).is_err());
        }
        assert!(read("42", None).is_err());
        let page = catalog
            .dynamic_topic_feed("42", 0, None, Some(revision), recommend)
            .unwrap();
        let page = serde_json::to_value(page).unwrap();
        assert_eq!(
            page["fold"],
            json!({"index":1,"description":"展开更多","count":2})
        );
        assert_eq!(page["items"][1]["id"], "3");
        let fold = read("42", Some(revision)).unwrap();
        assert_eq!(fold["items"].as_array().unwrap().len(), 1);
        assert_eq!(fold["items"][0]["id"], "9007199254740993");
        assert!(read("42", Some(revision)).unwrap_err().contains("主账号"));
        assert!(read("42", Some(revision)).is_err());
        server.join().unwrap();
    }

    #[test]
    fn topic_reads_reject_queued_and_late_recommendation_or_privacy_changes() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let revision = profile.role_account(Role::Main).unwrap().revision;
        let catalog = Catalog {
            profile: Some(profile.clone()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let response = r#"{"code":0,"data":{"topic_card_list":{"has_more":false,"items":[]}}}"#;
            serve(&listener, response, || {
                profile
                    .command(Command::SetIncognito {
                        revision: 1,
                        mode: IncognitoMode::Temporary,
                    })
                    .unwrap();
            });
            serve(&listener, response, || {
                profile
                    .command(Command::Assign {
                        role: Role::Recommend,
                        uid: None,
                        revision: 2,
                    })
                    .unwrap();
            });
            serve_for(&listener, "", response, || {});
            serve(&listener, r#"{"code":0,"data":{"list":[]}}"#, || {});
        });
        let current = || role_revision(&catalog.role_account(Role::Recommend));
        let read = |action, recommend| {
            catalog.query(serde_json::from_value(json!({
            "action":action,"id":"42","sort":0,"roleRevision":revision,"recommendRevision":recommend
        })).unwrap())
        };
        let initial = current();
        assert!(read("dynamicTopicFeed", None).is_err());
        assert!(
            read("dynamicTopicFeed", initial)
                .unwrap_err()
                .contains("账号用途")
        );
        let private = current();
        assert!(read("dynamicTopicFold", initial).is_err());
        assert!(
            read("dynamicTopicFold", private)
                .unwrap_err()
                .contains("账号用途")
        );
        assert!(read("dynamicTopicFeed", private).is_err());
        assert_eq!(
            read("dynamicTopicFold", current()).unwrap(),
            json!({"items":[]})
        );
        server.join().unwrap();
    }

    #[test]
    fn post_topic_and_inline_topics_are_independent() {
        let item = json!({"id_str":"7", "modules":{"module_dynamic":{
            "topic":{"name":"白夜", "id":42},
            "desc":{"rich_text_nodes":[
                {"type":"RICH_TEXT_NODE_TYPE_TOPIC","rid":"9007199254740999","text":"#花#"},
                {"type":"RICH_TEXT_NODE_TYPE_TOPIC","rid":"0","text":"#月#"}
            ]}
        }}});
        let mut post = dynamic_post(&item, true).unwrap();
        post.attach_links(&item);
        let post = serde_json::to_value(post).unwrap();
        assert_eq!(post["topicId"], "42");
        assert_eq!(
            post["spans"],
            json!([{"text":"#花#","topicId":"9007199254740999"},{"text":"#月#"}])
        );
    }
}
