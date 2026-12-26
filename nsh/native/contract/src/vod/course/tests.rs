use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::{serve, serve_for, serve_from};
use serde_json::json;
use std::{net::TcpListener, thread};

fn syllabus() -> Value {
    json!({
        "season_id": 42, "title":"光影", "subtitle":"从构图开始", "release_info":"共 3 课时",
        "up_info":{"mid":"9007199254740999","uname":"教师"},
        "cover":"https://archive.biliimg.com/bfs/archive/course.jpg?ignored=1",
        "episodes":[
            {"id":21, "cid":31, "playable":false, "episode_can_view":true,"title":"未开放"},
            {"id":22, "cid":9007199254740993_u64, "playable":true, "episode_can_view":true,
                "title":"预告","label":"全集试看","from":"pugv","subtitle":"视频课"},
            {"id":22, "cid":32, "playable":true, "title":"重复"},
            {"id":23, "cid":33, "playable":true, "episode_can_view":false,"title":"限定"}
        ],
    })
}

#[test]
fn course_addresses_preserve_the_lesson_namespace_and_do_not_substitute_locked_targets() {
    assert_eq!(
        address("https://m.bilibili.com/cheese/play/ss42?ignore=yes").as_deref(),
        Some("pugvss42")
    );
    assert_eq!(
        address("https://www.bilibili.com/cheese/play/ep21").as_deref(),
        Some("pugvep21")
    );
    for invalid in [
        "https://example.com/cheese/play/ss42",
        "ss42",
        "pugvep0",
        "https://www.bilibili.com/cheese/play/ep42/other",
    ] {
        assert!(address(invalid).is_none());
    }
    let data = syllabus();
    let page = serde_json::to_value(course(&data, "ss42").unwrap()).unwrap();
    assert_eq!(page["selected"], "22");
    assert_eq!(
        page["parts"],
        json!([{
            "cid":"9007199254740993","number":2,"title":"预告","episodeId":"22"
        }])
    );
    assert_eq!(page["course"]["lessons"].as_array().unwrap().len(), 3);
    assert_eq!(page["course"]["lessons"][0]["playable"], false);
    assert_eq!(page["course"]["lessons"][1]["label"], "全集试看");
    assert_eq!(page["course"]["lessons"][2]["playable"], false);
    assert_eq!(page["authorId"], "9007199254740999");
    assert_eq!(
        page["video"]["cover"],
        "https://archive.biliimg.com/bfs/archive/course.jpg@640w_360h_1c.webp"
    );
    assert_eq!(course(&data, "ep21").unwrap().selected, "");
    assert_eq!(course(&data, "ep22").unwrap().selected, "22");
    assert!(course(&data, "ep26").is_err());
    assert!(course(&data, "ss56").is_err());
    assert!(image_source("https://foo.biliimg.com/bfs/archive/img.jpg").is_none());
    assert!(image_source("https://archive.biliimg.com/unrelated").is_none());
}

#[test]
fn course_detail_and_playback_use_the_main_and_video_accounts_respectively() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = Catalog {
        profile: Some(sample_profile()),
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    *catalog.signing_key.lock().unwrap() = Some((Instant::now(), "test-key".into()));
    let server = thread::spawn(move || {
        let result = json!({"code":0,"data":syllabus()});
        let (detail, _) = serve(&listener, &result.to_string(), || {});
        let reply = json!({"code":0,"data":{"dash":{
            "video":[{"id":64,"codecs":"avc1","baseUrl":"https://media.example/clip"}],
            "audio":[{"id":30280,"codecs":"mp4a.40.2","baseUrl":"https://media.example/audio"}]
        }}});
        let (media, _) = serve_for(&listener, "sample-b", &reply.to_string(), || {});
        (detail, media)
    });
    let detail = catalog
        .query(Query::Detail {
            input: "pugvep22".into(),
        })
        .unwrap();
    assert_eq!(detail["course"]["id"], "42");
    let request = json!({
        "action":"courseMedia", "seasonId":"42", "id":detail["selected"], "cid":detail["parts"][0]["cid"]
    });
    let output = catalog
        .query(serde_json::from_value(request).unwrap())
        .unwrap();
    let ticket = output["ticket"].as_u64().unwrap() as u32;
    let plan = catalog.take_plan(ticket).unwrap();
    assert_eq!(plan.bvid, "pugvep22");
    assert_eq!(plan.cid, "9007199254740993");
    assert_eq!(output["quality"], 64);
    assert!(!output.to_string().contains("media.example"));
    let (detail, media) = server.join().unwrap();
    assert!(detail.starts_with("GET /pugv/view/web/season?ep_id=22 "));
    assert!(media.starts_with("GET /pugv/player/web/playurl?"));
    for pair in ["ep_id=22", "season_id=42", "cid=9007199254740993", "w_rid="] {
        assert!(media.contains(pair));
    }
}

#[test]
fn space_course_pages_check_the_main_role_and_use_the_server_paging_flag() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let catalog = Catalog {
        profile: Some(profile.clone()),
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    let read = |role: Option<u32>| {
        let q = json!({"action":"creatorListing","kind":"course","page":2,"mid":"123","roleRevision":role});
        catalog.query(serde_json::from_value(q).unwrap())
    };
    let revision = catalog.main_account().unwrap().0;
    let server = thread::spawn(move || {
        let response = json!({"code":0,"data":{"items":[
            {"season_id":42,"title":"光影","status":"2课时","marks":["试看"]},
            {"season_id":"0","title":"无效"}
        ],"page":{"total":200,"next":false}}})
        .to_string();
        let (path, _) = serve_from(
            &listener,
            "sample-a",
            Some("https://space.bilibili.com/123/cheese"),
            &response,
            || {},
        );
        serve(&listener, &response, || {
            profile
                .command(Command::Assign {
                    role: Role::Main,
                    uid: None,
                    revision: 1,
                })
                .unwrap();
        });
        path
    });
    assert!(read(None).is_err());
    let result = read(Some(revision)).unwrap();
    assert_eq!(
        result,
        json!({"items":[{
        "id":"42","title":"光影","status":"2课时","cover":null,"badge":"试看"
    }],"hasMore":false})
    );
    assert!(read(Some(revision)).unwrap_err().contains("账号用途"));
    let path = server.join().unwrap();
    assert!(path.starts_with("GET /pugv/app/web/season/page?"));
    for field in ["pn=2", "ps=30", "mid=123", "web_location=333.1387"] {
        assert!(path.contains(field));
    }
}
