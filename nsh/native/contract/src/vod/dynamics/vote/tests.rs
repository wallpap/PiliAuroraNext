use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::{serve, serve_from};
use std::{net::TcpListener, thread};

const LARGE: u64 = 9007199254740999;
const PHOTO: &str = "https://i0.hdslb.com/bfs/vote/one.jpg";

fn draft(deadline: u64) -> Value {
    json!({
        "title":"出发时间", "description":"可以多选", "picture":true, "choices":2,
        "deadline":deadline, "options":[{"text":"白天","image":PHOTO},{"text":"晚上","image":PHOTO}]
    })
}

#[test]
fn vote_create_load_update_and_publish_preserve_the_owner_and_exact_id() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let revision = profile.role_account(Role::Main).unwrap().revision;
    let catalog = Catalog {
        origin: format!("http://{}", listener.local_addr().unwrap()),
        profile: Some(profile),
        ..Catalog::default()
    };
    let deadline = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 3600;
    let server = thread::spawn(move || {
        let reply = json!({"code":0,"data":{"vote_id":LARGE}}).to_string();
        let (path, body) = serve_from(&listener, "sample-a", Some(DYNAMICS_REFERER), &reply, || {});
        assert!(path.starts_with("POST /x/vote/create?csrf=sample-a "));
        let request: Value = serde_json::from_str(&body).unwrap();
        let info = &request["vote_info"];
        assert!(info.get("vote_id").is_none());
        assert_eq!(info["vote_publisher"], 10001);
        assert_eq!(info["type"], 1);
        assert_eq!(info["choice_cnt"], 2);
        assert!((300..=3600).contains(&info["duration"].as_u64().unwrap()));
        assert_eq!(
            info["options"][1],
            json!({"opt_desc":"晚上","img_url":PHOTO})
        );
        let detail = json!({"code":0,"data":{"vote_info":{
            "vote_id":LARGE, "title":"出发时间", "desc":"可以多选", "end_time":deadline,
            "vote_publisher":10001, "choice_cnt":2, "options":[
                {"opt_idx":1,"opt_desc":"白天","img_url":"//i0.hdslb.com/bfs/vote/one.jpg"},
                {"opt_idx":2,"opt_desc":"晚上","img_url":PHOTO}
            ]
        }}})
        .to_string();
        let (path, _) = serve(&listener, &detail, || {});
        assert!(path.starts_with(&format!("GET /x/vote/vote_info?vote_id={LARGE} ")));
        let (path, body) = serve(&listener, r#"{"code":0,"data":{}}"#, || {});
        assert!(path.starts_with("POST /x/vote/update?csrf=sample-a "));
        let request: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(request["vote_info"]["vote_id"], LARGE);
        assert_eq!(request["vote_info"]["type"], 0);
        assert_eq!(request["vote_info"]["options"][0]["img_url"], "");
        let (path, body) = serve(&listener, r#"{"code":0,"data":{"dyn_id":"12"}}"#, || {});
        assert!(path.starts_with("POST /x/dynamic/feed/create/dyn?"));
        let request: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(
            request["dyn_req"]["content"]["contents"],
            json!([
                {"type":1,"raw_text":"🌙","biz_id":""},
                {"type":2,"raw_text":"@甲","biz_id":"42"},
                {"type":1,"raw_text":" ","biz_id":""},
                {"type":4,"raw_text":"出发时间","biz_id":LARGE.to_string()},
                {"type":1,"raw_text":" ","biz_id":""},
                {"type":2,"raw_text":"@乙","biz_id":"44"}
            ])
        );
        assert_eq!(request["dyn_req"]["topic"]["id"], 43);
    });
    let query = |value| catalog.query(serde_json::from_value(value).unwrap());
    let saved = json!({"state":"saved","id":LARGE.to_string()});
    let mut create =
        json!({"action":"saveDynamicVote","draft":draft(deadline),"roleRevision":revision+1});
    assert!(query(create.clone()).is_err());
    create["roleRevision"] = json!(revision);
    assert_eq!(query(create.clone()).unwrap(), saved);
    let detail =
        query(json!({"action":"dynamicVoteDraft","id":LARGE.to_string(),"roleRevision":revision}))
            .unwrap();
    assert_eq!(detail, draft(deadline));
    create["id"] = json!(LARGE.to_string());
    create["draft"]["picture"] = json!(false);
    assert_eq!(query(create).unwrap(), saved);
    let mut publish = json!({
        "action":"publishDynamic","roleRevision":revision,"message":"🌙@甲 出发时间 @乙",
        "vote":{"id":LARGE.to_string(),"title":"出发时间","start":5},"topic":{"id":"43","name":"旅行"},
        "mentions":[{"start":2,"name":"甲","mid":"42"},{"start":10,"name":"乙","mid":"44"}]
    });
    for invalid in [1, 2, 4, 6] {
        let mut bad = publish.clone();
        bad["vote"]["start"] = json!(invalid);
        assert!(query(bad).is_err());
    }
    publish["repostId"] = json!("11");
    assert!(query(publish.clone()).is_err());
    publish["repostId"] = Value::Null;
    assert_eq!(
        query(publish).unwrap(),
        json!({"state":"published","id":"12"})
    );
    server.join().unwrap();
}

#[test]
fn invalid_or_stale_vote_edits_never_become_writes() {
    let payload = |draft: Value| {
        serde_json::from_value::<VoteDraft>(draft)
            .unwrap()
            .payload(None, 1, 100)
    };
    assert!(payload(draft(399)).is_err());
    assert!(payload(draft(400)).is_ok());
    for (field, value) in [
        ("title", json!("🌙".repeat(17))),
        ("title", json!(" ")),
        ("description", json!("字".repeat(101))),
        ("choices", json!(0)),
        ("choices", json!(3)),
        ("options", json!([])),
        ("options", json!(vec![draft(400)["options"][0].clone(); 21])),
    ] {
        let mut invalid = draft(400);
        invalid[field] = value;
        assert!(payload(invalid).is_err());
    }
    for image in [
        "",
        "https://example.org/bfs/v.jpg",
        "https://i0.hdslb.com/user/",
    ] {
        let mut invalid = draft(400);
        invalid["options"][1]["image"] = json!(image);
        assert!(payload(invalid).is_err());
    }
    for id in ["", "0", "01", "+5", "18446744073709551616"] {
        assert!(vote_id(id).is_err());
    }
    let info = json!({"vote_id":1, "vote_publisher":2, "title":"题", "end_time":500,"choice_cnt":1,
        "options":[{"opt_idx":1,"opt_desc":"甲"},{"opt_idx":2,"opt_desc":"乙"}]});
    assert!(VoteDraft::from_info(&info, 1, "2").is_ok());
    assert!(VoteDraft::from_info(&info, 2, "2").is_err());
    assert!(VoteDraft::from_info(&info, 1, "1").is_err());
    for receipt in [
        json!({}),
        json!({"vote_id":0}),
        json!({"vote_id":"1"}),
        json!({"vote_id":-1}),
    ] {
        assert_eq!(vote_receipt(Ok(receipt), None)["state"], "unknown");
    }
    assert_eq!(
        vote_receipt(Ok(json!({"vote_id":2})), Some(1))["state"],
        "unknown"
    );
    assert_eq!(
        vote_receipt(Err(MutationError::Rejected("失败".into())), None)["state"],
        "rejected"
    );
    assert_eq!(
        vote_receipt(Err(MutationError::Unknown), Some(1))["state"],
        "unknown"
    );
}

#[test]
fn a_late_vote_receipt_cannot_attach_to_another_account() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let revision = profile.role_account(Role::Main).unwrap().revision;
    let catalog = Catalog {
        origin: format!("http://{}", listener.local_addr().unwrap()),
        profile: Some(profile.clone()),
        ..Catalog::default()
    };
    let server = thread::spawn(move || {
        serve(&listener, r#"{"code":0,"data":{"vote_id":1}}"#, || {
            profile
                .command(Command::Assign {
                    role: Role::Main,
                    uid: None,
                    revision: 1,
                })
                .unwrap();
        });
    });
    let deadline = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 3600;
    let result = catalog.query(
        serde_json::from_value(json!({
            "action":"saveDynamicVote","roleRevision":revision,"draft":draft(deadline)
        }))
        .unwrap(),
    );
    assert!(result.unwrap_err().contains("账号用途"));
    server.join().unwrap();
}
