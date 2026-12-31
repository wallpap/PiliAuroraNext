use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::{serve, serve_for};
use std::{net::TcpListener, thread};

const ID: &str = "MA1a2B3";
const OID: &str = "9007199254740993";

#[test]
fn links_accept_one_music_id_on_known_paths_only() {
    let catalog = Catalog::default();
    for path in ["pc/music-detail", "h5/music-detail/", "h5-music-detail"] {
        let url = format!("https://music.bilibili.com/{path}?from=share&music_id={ID}#info");
        assert_eq!(catalog.detail(&url).unwrap(), json!({"music":ID}));
    }
    for url in [
        "https://music.bilibili.com/h5/music-detail?music_id=MA",
        "https://music.bilibili.com/h5/music-detail?music_id=MA1&music_id=MA2",
        "https://music.bilibili.com/h5/music-detail?music_id=MA1%2F2",
        "https://music.bilibili.com/h5/music-detail?music_id=av12",
        "https://music.bilibili.com/h5/music-detail/more?music_id=MA1",
        "https://music.bilibili.com.example.org/pc/music-detail?music_id=MA1",
        "https://user@music.bilibili.com/pc/music-detail?music_id=MA1",
        "https://www.bilibili.com/pc/music-detail?music_id=MA1",
    ] {
        assert!(content_link(url).is_err(), "{url}");
    }
}

#[test]
fn music_metadata_keeps_exact_targets_and_handles_partial_cards() {
    let mut data = json!({
        "music_title":"标题", "mv_cover":"//i0.hdslb.com/cover.jpg", "mv_bvid":"invalid",
        "mv_aid":42, "mv_cid":9007199254740993u64,
        "artists_list":[{},{"name":"甲","mid":9007199254740993u64,"face":"https://invalid.test/a"}],
        "origin_artist_list":"原唱", "achievement":["热门", ""], "music_rank":"第一名",
        "music_comment":{"oid":9007199254740993u64}, "wish_listen":true,
        "hot_song_heat":{"song_heat":[{"date":30,"heat":0},{"date":1,"heat":9},{"date":0},{"date":1,"heat":9}]}
    });
    let item = detail(&data, ID).unwrap();
    assert_eq!(item["mv"], json!({"address":"av42","cid":OID}));
    assert_eq!(item["oid"], OID);
    assert_eq!(item["cover"], "https://i0.hdslb.com/cover.jpg");
    assert_eq!(item["artists"][1]["mid"], OID);
    assert!(item["artists"][1]["face"].is_null());
    assert_eq!(item["badges"], json!(["热门", "第一名"]));
    assert_eq!(
        item["trend"],
        json!([{"date":1,"heat":9},{"date":30,"heat":0}])
    );
    assert_eq!(item["liked"], true);
    assert!(item["likes"].is_null());
    data["music_comment"]["page_type"] = json!(1);
    assert!(detail(&data, ID).unwrap()["oid"].is_null());
    assert!(detail(&json!({"music_title":"独立条目"}), ID).unwrap()["mv"].is_null());
    assert!(detail(&json!({"music_title":" "}), ID).is_err());
    assert!(detail(&json!({"music_title":"甲","music_id":"MA2"}), ID).is_err());

    let entry = json!({"mid":"42","id":"12","oid":OID,"type":47,"content":{"message":"评论"}});
    let (_, row) = replies::archive::decode(&entry, "42").unwrap().unwrap();
    assert_eq!(row["subject"], json!({"music":OID}));
    assert_eq!(replies::archive::encode(&row).unwrap()["type"], "47");
}

fn setup() -> (Catalog, TcpListener, u32) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let revision = profile.role_account(Role::Main).unwrap().revision;
    let catalog = Catalog {
        origin: format!("http://{}", listener.local_addr().unwrap()),
        profile: Some(profile),
        signing_key: Mutex::new(Some((Instant::now(), "fixture-key".into()))),
        ..Catalog::default()
    };
    (catalog, listener, revision)
}

#[test]
fn tags_and_signed_detail_use_the_main_reader_and_reject_late_results() {
    let (catalog, listener, revision) = setup();
    let profile = catalog.profile.clone().unwrap();
    let query = |q| catalog.query(serde_json::from_value(q).unwrap());
    let read = || query(json!({"action":"musicDetail","id":ID,"roleRevision":revision}));
    assert!(catalog.music_detail(ID, None).is_err());
    assert!(
        catalog
            .music_tags("BV1Kb411W75N", "0", Some(revision))
            .is_err()
    );
    let server =
        thread::spawn(move || {
            let tags = json!({"code":0,"data":[
                {"tag_type":"bgm","tag_name":"发现标题","music_id":ID},
                {"tag_type":"bgm","music_id":ID},{"tag_type":"bgm","music_id":"invalid"},
                {"tag_type":"topic","music_id":"MA2"}
            ]});
            let (path, _) = serve(&listener, &tags.to_string(), || {});
            assert!(path.contains(
                "/x/web-interface/view/detail/tag?bvid=BV1Kb411W75N&cid=9007199254740993"
            ));
            let response = r#"{"code":0,"data":{"music_title":"甲"}}"#;
            let (path, _) = serve(&listener, response, || {});
            assert!(path.starts_with("GET /x/copyright-music-publicity/bgm/detail?"));
            assert!(
                path.contains("music_id=MA1a2B3")
                    && path.contains("relation_from=bgm_page")
                    && path.contains("w_rid=")
            );
            serve(&listener, response, || {
                profile
                    .command(Command::Assign {
                        role: Role::Main,
                        uid: None,
                        revision: 1,
                    })
                    .unwrap();
            });
        });
    let tags = query(
        json!({"action":"musicTags","bvid":"BV1Kb411W75N","cid":OID,"roleRevision":revision}),
    )
    .unwrap();
    assert_eq!(tags, json!([{"id":ID,"name":"发现标题"}]));
    assert_eq!(read().unwrap()["title"], "甲");
    assert!(read().is_err());
    server.join().unwrap();
}

#[test]
fn wish_serializes_per_music_and_account_and_distinguishes_unknown_receipts() {
    let (catalog, listener, revision) = setup();
    let profile = catalog.profile.clone().unwrap();
    let write = |active: bool| {
        catalog.query(
            serde_json::from_value(json!({
                "action":"musicWish", "id":ID, "roleRevision":revision, "active":active,
            }))
            .unwrap(),
        )
    };
    assert!(catalog.music_wish(ID, true, revision + 1).is_err());
    let key = (revision, ID.to_owned());
    catalog.music_writes.lock().unwrap().insert(key.clone());
    assert!(write(true).is_err());
    assert!(catalog.music_detail(ID, Some(revision)).is_err());
    catalog.music_writes.lock().unwrap().remove(&key);
    let server = thread::spawn(move || {
        for (state, body) in [(1, r#"{"code":0}"#), (2, r#"{"code":-1}"#), (2, "{}")] {
            let (path, form) = serve(&listener, body, || {});
            assert!(path.starts_with("POST /x/copyright-music-publicity/bgm/wish/update "));
            assert_eq!(form, format!("music_id={ID}&state={state}&csrf=sample-a"));
        }
        serve(&listener, r#"{"code":0}"#, || {
            profile
                .command(Command::Assign {
                    role: Role::Main,
                    uid: None,
                    revision: 1,
                })
                .unwrap();
        });
    });
    assert_eq!(write(true).unwrap()["state"], "applied");
    assert_eq!(write(false).unwrap()["state"], "rejected");
    assert_eq!(write(false).unwrap()["state"], "unknown");
    assert!(write(false).is_err());
    assert!(catalog.music_writes.lock().unwrap().is_empty());
    server.join().unwrap();
}

#[test]
fn related_videos_use_the_recommendation_account_and_preserve_parts() {
    let (catalog, listener, _) = setup();
    let profile = catalog.profile.clone().unwrap();
    profile
        .command(Command::Assign {
            role: Role::Recommend,
            uid: Some("9007199254740999".into()),
            revision: 1,
        })
        .unwrap();
    let revision = profile.role_account(Role::Recommend).unwrap().revision;
    assert!(catalog.music_videos(ID, None).is_err());
    let server = thread::spawn(move || {
        let response = json!({"code":0,"data":{"list":[
            {"bvid":"BV1Kb411W75N","cid":9007199254740993u64,"title":"第一部","play":0},
            {"bvid":"BV1Kb411W75N","cid":"2","title":"第二部"},
            {"bvid":"BV1Kb411W75N","cid":2,"title":"重复"},
            {"bvid":"https://invalid.test","title":"无效"}
        ]}})
        .to_string();
        let (path, _) = serve_for(&listener, "sample-b", &response, || {});
        assert!(path.contains("/x/copyright-music-publicity/bgm/recommend_list?music_id=MA1a2B3"));
        serve(
            &listener,
            r#"{"code":0,"data":{"list":[],"total":0}}"#,
            || {},
        );
        serve_for(&listener, "sample-b", &response, || {
            profile
                .command(Command::Assign {
                    role: Role::Recommend,
                    uid: None,
                    revision: 2,
                })
                .unwrap();
        });
    });
    let read = || {
        catalog.query(
            serde_json::from_value(json!({
                "action":"musicVideos", "id":ID, "recommendRevision":revision
            }))
            .unwrap(),
        )
    };
    let videos = read().unwrap();
    assert_eq!(videos.as_array().unwrap().len(), 2);
    assert_eq!(videos[0]["cid"], OID);
    assert_eq!(videos[0]["views"], 0);
    assert!(videos[1].get("views").is_none());
    assert_eq!(videos[1]["cid"], "2");
    assert!(read().is_err());
    server.join().unwrap();
}
