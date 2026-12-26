use super::*;

// Read-only projection of bilibili.app.interface.v1.Space/SearchArchive.
// Field numbers match app/interfaces and app/archive in the Flutter client.
#[derive(Message)]
struct SearchArchive {
    #[prost(string, tag = "1")]
    keyword: String,
    #[prost(int64, tag = "2")]
    mid: i64,
    #[prost(int64, tag = "3")]
    page: i64,
    #[prost(int64, tag = "4")]
    size: i64,
}

#[derive(Message)]
struct SearchReply {
    #[prost(message, repeated, tag = "1")]
    archives: Vec<Entry>,
    #[prost(int64, tag = "2")]
    total: i64,
}

#[derive(Message)]
struct Entry {
    #[prost(message, optional, tag = "1")]
    archive: Option<Archive>,
    #[prost(string, tag = "2")]
    uri: String,
    #[prost(bool, tag = "7")]
    is_pugv: bool,
    #[prost(string, repeated, tag = "9")]
    badges: Vec<String>,
}

#[derive(Message)]
struct Archive {
    #[prost(int64, tag = "1")]
    aid: i64,
    #[prost(string, tag = "6")]
    pic: String,
    #[prost(string, tag = "7")]
    title: String,
    #[prost(int64, tag = "8")]
    published: i64,
    #[prost(int64, tag = "16")]
    duration: i64,
    #[prost(string, tag = "19")]
    redirect: String,
    #[prost(message, optional, tag = "23")]
    stat: Option<Stats>,
}

#[derive(Message)]
struct Stats {
    #[prost(int32, tag = "2")]
    views: i32,
    #[prost(int32, tag = "3")]
    danmaku: i32,
}

impl Catalog {
    pub(super) fn search_uploads(
        &self,
        mid: &str,
        keyword: &str,
        page: u32,
        session: &Option<RoleAccount>,
    ) -> Result<Value> {
        let query = SearchArchive {
            mid: mid.parse().map_err(|_| "空间 UID 无效")?,
            keyword: keyword.into(),
            page: page.into(),
            size: PAGE_SIZE as i64,
        };
        let reply: SearchReply = self.app_read(
            "/bilibili.app.interface.v1.Space/SearchArchive",
            &query,
            session,
        )?;
        let count = u64::try_from(reply.total).map_err(|_| "投稿总数无效")?;
        let has_more = has_next_page(page, reply.archives.len(), Some(count));
        let items: Vec<_> = reply.archives.into_iter().filter_map(search_card).collect();
        Ok(json!({"items":items, "count":count, "hasMore":has_more}))
    }
}

fn search_card(entry: Entry) -> Option<Value> {
    let video = entry.archive?;
    let title = strip_highlights(&video.title);
    if video.aid <= 0 || title.trim().is_empty() {
        return None;
    }
    let address = if entry.is_pugv {
        course::address(&entry.uri).or_else(|| course::address(&video.redirect))?
    } else {
        match content_link(&video.redirect) {
            Ok(ContentLink::Season(id)) => id,
            _ => format!("av{}", video.aid),
        }
    };
    let stats = video.stat;
    let badge = if entry.is_pugv {
        "课堂".to_owned()
    } else {
        entry
            .badges
            .iter()
            .map(|label| label.trim())
            .filter(|label| !label.is_empty() && !label.contains("//"))
            .collect::<Vec<_>>()
            .join("|")
    };
    Some(json!({
        "address": address, "title": title.trim(),
        "cover": thumbnail(&video.pic, "480w_270h_1c"),
        "badge": (!badge.is_empty()).then_some(badge),
        "views": stats.as_ref().and_then(|stat| u32::try_from(stat.views).ok()),
        "danmaku": stats.and_then(|stat| u32::try_from(stat.danmaku).ok()),
        "duration": (video.duration > 0).then_some(video.duration),
        "published": (video.published > 0).then_some(video.published),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{Command, tests::sample_profile};
    use std::{net::TcpListener, thread};

    #[test]
    fn space_video_search_keeps_the_main_reader_and_exact_archive_metadata() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let profile = sample_profile();
        let catalog = Catalog {
            profile: Some(profile.clone()),
            app_origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let main = catalog.main_account().unwrap().0;
        let search = |role: Option<u32>| {
            let query = json!({
                "action":"creatorVideos", "mid":"9007199254740993", "page":2, "roleRevision":role,
                "order":"relevance", "keyword":" C++ "
            });
            catalog.query(serde_json::from_value(query).unwrap())
        };
        let server = thread::spawn(move || {
            let path = "/bilibili.app.interface.v1.Space/SearchArchive";
            let reply = SearchReply {
                total: 41,
                archives: vec![
                    Entry::default(),
                    Entry {
                        archive: Some(Archive {
                            aid: 123,
                            pic: "//i0.hdslb.com/cover.jpg".into(),
                            title: "<em class='keyword'>C++</em> 讲义".into(),
                            duration: 90,
                            stat: Some(Stats {
                                views: 11,
                                danmaku: 0,
                            }),
                            ..Archive::default()
                        }),
                        badges: vec!["合作".into(), "https://i0.hdslb.com/icon.png".into()],
                        ..Entry::default()
                    },
                ],
            };
            let first = app_rpc::serve_read(&listener, path, true, &reply, || {});
            app_rpc::serve_read(&listener, path, true, &reply, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
            app_rpc::serve_read(&listener, path, false, &SearchReply::default(), || {});
            SearchArchive::decode(first.as_slice()).unwrap()
        });
        assert!(search(None).is_err());
        let page = search(Some(main)).unwrap();
        assert_eq!(page["count"], 41);
        assert_eq!(page["hasMore"], true);
        assert_eq!(
            page["items"],
            json!([{
                "address":"av123","title":"C++ 讲义","cover":"https://i0.hdslb.com/cover.jpg@480w_270h_1c.webp",
                "badge":"合作","views":11,"danmaku":0,"duration":90,"published":null
            }])
        );
        assert!(search(Some(main)).is_err());
        assert!(search(Some(main)).is_err());
        assert_eq!(
            search(None).unwrap(),
            json!({"items":[],"count":0,"hasMore":false})
        );
        let request = server.join().unwrap();
        assert_eq!(request.mid, 9007199254740993);
        assert_eq!(request.keyword, "C++");
        assert_eq!((request.page, request.size), (2, 20));
    }

    #[test]
    fn course_results_use_the_course_uri_and_a_text_label_instead_of_the_badge_image_url() {
        let entry = Entry {
            archive: Some(Archive {
                aid: 107,
                title: "光影".into(),
                ..Archive::default()
            }),
            is_pugv: true,
            uri: "https://m.bilibili.com/cheese/play/ss42?tracking=test".into(),
            badges: vec!["https://i0.hdslb.com/course.png".into()],
        };
        let card = search_card(entry).unwrap();
        assert_eq!(card["address"], "pugvss42");
        assert_eq!(card["badge"], "课堂");
        assert!(!card.to_string().contains("tracking"));
    }
}
