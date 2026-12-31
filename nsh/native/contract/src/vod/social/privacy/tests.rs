use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::serve;
use std::{net::TcpListener, thread};

const MID: &str = "10001";

fn setup() -> (Catalog, u32, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let catalog = Catalog {
        profile: Some(sample_profile()),
        origin: format!("http://{}", listener.local_addr().unwrap()),
        ..Catalog::default()
    };
    let revision = catalog.main_account().unwrap().0;
    (catalog, revision, listener)
}

#[test]
fn reads_known_binary_settings_and_writes_the_matching_form_once() {
    let (catalog, revision, listener) = setup();
    let server = thread::spawn(move || {
        let data = json!({"code":0, "data":{"mid":10001, "privacy":{
            "fav_video":1, "bangumi":0, "comic":1, "coins_video":1, "likes_video":0,
            "played_game":0, "dress_up":1, "disable_following":0, "disable_show_fans":1,
            "close_space_medal":1, "only_show_wearing":0, "disable_show_school":1,
            "live_playback":0, "charge_video":1, "lesson_video":0, "unknown":1
        }}});
        let (read, _) = serve(&listener, &data.to_string(), || {});
        let (post, form) = serve(&listener, r#"{"code":0}"#, || {});
        serve(&listener, r#"{"code":-403}"#, || {});
        serve(&listener, "{}", || {});
        (read, post, form)
    });
    let query = |request| catalog.query(serde_json::from_value(request).unwrap());
    let result =
        query(json!({"action":"spacePrivacy", "mid":MID, "roleRevision":revision})).unwrap();
    assert_eq!(
        result,
        json!({
            "fav_video":true, "bangumi":false, "comic":true, "coins_video":true, "likes_video":false,
            "played_game":false, "dress_up":true, "disable_following":true, "disable_show_fans":false,
            "close_space_medal":false, "only_show_wearing":true, "disable_show_school":false,
            "live_playback":false, "charge_video":true, "lesson_video":false
        })
    );
    let save = || {
        let values =
            json!({"fav_video":false,"disable_following":false,"disable_show_school":true});
        query(json!({
            "action":"saveSpacePrivacy", "mid":MID, "roleRevision":revision, "values":values
        }))
        .unwrap()
    };
    assert_eq!(save()["state"], "saved");
    assert_eq!(save()["state"], "rejected");
    assert_eq!(save()["state"], "unknown");
    let (read, post, form) = server.join().unwrap();
    assert!(read.starts_with("GET /x/space/setting/app?mid=10001 "));
    assert!(post.starts_with("POST /x/space/privacy/batch/modify?csrf=sample-a "));
    assert_eq!(
        form,
        "disable_following=1&disable_show_school=0&fav_video=0"
    );
}

#[test]
fn unsupported_or_missing_values_are_never_sent_as_defaults() {
    for data in [
        json!({}),
        json!({"privacy":null}),
        json!({"privacy":{"other":0,"comic":-1}}),
        json!({"mid":"42","privacy":{"bangumi":1}}),
    ] {
        assert!(settings(&data, MID).is_err());
    }
    assert_eq!(
        settings(
            &json!({"privacy":{"disable_following":null,"comic":2,"bangumi":1}}),
            MID
        )
        .unwrap(),
        json!({"bangumi":true})
    );
    let (catalog, revision, _listener) = setup();
    let save = |mid: &str, revision, values| catalog.save_space_privacy(mid, revision, &values);
    let valid = || BTreeMap::from([("comic".into(), true)]);
    assert!(Catalog::default().space_privacy(MID, revision).is_err());
    assert!(catalog.space_privacy("42", revision).is_err());
    assert!(catalog.space_privacy(MID, revision + 1).is_err());
    assert!(save("42", revision, valid()).is_err());
    assert!(save(MID, revision + 1, valid()).is_err());
    assert!(save(MID, revision, BTreeMap::new()).is_err());
    assert!(save(MID, revision, BTreeMap::from([("csrf".into(), true)])).is_err());
    let _guard = catalog.space_privacy_write.lock().unwrap();
    assert!(
        save(MID, revision, valid())
            .unwrap_err()
            .contains("正在保存")
    );
}

#[test]
fn discards_late_settings_and_save_receipts_after_a_main_account_change() {
    for write in [false, true] {
        let (catalog, revision, listener) = setup();
        let profile = catalog.profile.clone().unwrap();
        let server = thread::spawn(move || {
            serve(
                &listener,
                r#"{"code":0,"data":{"privacy":{"fav_video":1}}}"#,
                || {
                    profile
                        .command(Command::Assign {
                            role: Role::Main,
                            uid: None,
                            revision: 1,
                        })
                        .unwrap();
                },
            );
        });
        let result = if write {
            catalog.save_space_privacy(MID, revision, &BTreeMap::from([("comic".into(), false)]))
        } else {
            catalog.space_privacy(MID, revision)
        };
        assert!(result.unwrap_err().contains("账号用途"));
        server.join().unwrap();
    }
}
