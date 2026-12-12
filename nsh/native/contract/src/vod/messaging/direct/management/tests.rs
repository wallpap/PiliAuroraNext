use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::serve;
use std::{net::TcpListener, thread};

const PEER: &str = "9007199254740993";

fn replay(request: Value, response: &'static str, switch: bool) -> (Result<Value>, String, String) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let profile = sample_profile();
    let revision = profile.role_account(Role::Main).unwrap().revision;
    let catalog = Catalog {
        profile: Some(profile.clone()),
        im_origin: format!("http://{}", listener.local_addr().unwrap()),
        signing_key: Mutex::new(Some((Instant::now(), "fixture-key".into()))),
        ..Catalog::default()
    };
    let query = serde_json::from_value(json!({
        "action":"messages", "roleRevision":revision, "request":request,
    }))
    .unwrap();
    let server = thread::spawn(move || {
        serve(&listener, response, || {
            if switch {
                profile
                    .command(Command::Assign {
                        revision: 1,
                        role: Role::Main,
                        uid: Some("9007199254740999".into()),
                    })
                    .unwrap();
            }
        })
    });
    let result = catalog.query(query);
    let (path, body) = server.join().unwrap();
    (result, path, body)
}

#[test]
fn decodes_per_peer_switches_without_guessing_missing_or_ambiguous_values() {
    let (result, path, _) = replay(
        json!({"kind":"contactSetting","peer":PEER,"setting":"mute"}),
        r#"{"code":0,"data":{"uid_settings":[{"uid":9007199254740993,"setting":1}]}}"#,
        false,
    );
    assert!(path.starts_with("GET /link_setting/v1/link_setting/get_msg_dnd?"));
    assert!(path.contains("own_uid=10001&uids_str=9007199254740993"));
    assert_eq!(result.unwrap(), true);
    let (result, path, _) = replay(
        json!({"kind":"contactSetting","peer":PEER,"setting":"contentPush"}),
        r#"{"code":0,"data":{"show_push_setting":1,"push_setting":0}}"#,
        false,
    );
    assert!(path.contains("get_session_ss?"));
    assert!(path.contains("talker_uid=9007199254740993"));
    assert_eq!(result.unwrap(), true);
    for data in [
        json!({}),
        json!({"uid_settings":[{"setting":2}]}),
        json!({"uid_settings":[{"uid":7,"setting":0}]}),
        json!({"uid_settings":[{},{}]}),
    ] {
        assert!(Setting::Mute.decode(PEER, &data).is_err());
    }
    assert!(
        Setting::Mute
            .decode(PEER, &json!({"uid_settings":[]}))
            .unwrap()
            .is_null()
    );
    assert!(
        Setting::ContentPush
            .decode(PEER, &json!({"show_push_setting":0}))
            .unwrap()
            .is_null()
    );
    assert!(
        Setting::ContentPush
            .decode(PEER, &json!({"show_push_setting":1}))
            .is_err()
    );
}

#[test]
fn writes_opposite_switch_values_and_separates_rejection_from_uncertainty() {
    for (setting, path, peer, enabled_bit) in [
        ("mute", "set_msg_dnd", "uid=10001&dnd_uid", 1),
        ("contentPush", "set_push_ss", "talker_uid", 0),
    ] {
        for enabled in [true, false] {
            let (result, url, form) = replay(
                json!({"kind":"setContactSetting","peer":PEER,"setting":setting,"enabled":enabled}),
                if enabled {
                    r#"{"code":0}"#
                } else {
                    r#"{"code":-101}"#
                },
                false,
            );
            let bit = if enabled {
                enabled_bit
            } else {
                1 - enabled_bit
            };
            assert!(url.starts_with(&format!("POST /link_setting/v1/link_setting/{path} ")));
            assert_eq!(
                form,
                format!(
                    "{peer}={PEER}&setting={bit}&csrf=sample-a&csrf_token=sample-a&build=0&mobi_app=web"
                )
            );
            assert_eq!(
                result.unwrap()["state"],
                if enabled { "saved" } else { "rejected" }
            );
        }
    }
    let (result, _, _) = replay(
        json!({"kind":"setContactSetting","peer":PEER,"setting":"mute","enabled":true}),
        "{}",
        false,
    );
    assert_eq!(result.unwrap()["state"], "unknown");
}

#[test]
fn signs_the_entire_removal_form_and_discards_late_receipts_after_account_change() {
    for switch in [false, true] {
        let (result, path, form) = replay(
            json!({"kind":"removeSession","peer":PEER}),
            r#"{"code":0}"#,
            switch,
        );
        assert!(path.starts_with("POST /session_svr/v1/session_svr/remove_session "));
        let timestamp = form
            .split("&wts=")
            .nth(1)
            .unwrap()
            .split('&')
            .next()
            .unwrap()
            .parse()
            .unwrap();
        assert_eq!(
            form,
            sign(
                [
                    ("build", "0"),
                    ("mobi_app", "web"),
                    ("session_type", "1"),
                    ("talker_id", PEER),
                    ("csrf", "sample-a"),
                    ("csrf_token", "sample-a"),
                ],
                "fixture-key",
                timestamp
            )
        );
        if switch {
            assert!(result.unwrap_err().contains("账号用途已变更"));
        } else {
            assert_eq!(result.unwrap()["state"], "saved");
        }
    }
}

#[test]
fn refuses_invalid_targets_stale_roles_and_overlapping_writes_before_network() {
    let profile = sample_profile();
    let revision = profile.role_account(Role::Main).unwrap().revision;
    let catalog = Catalog {
        profile: Some(profile),
        ..Catalog::default()
    };
    let remove = |peer: &str| Request::RemoveSession { peer: peer.into() };
    assert!(catalog.messages(remove(PEER), revision + 1).is_err());
    catalog
        .messaging
        .pending
        .lock()
        .unwrap()
        .insert((revision, PEER.into()));
    for peer in ["10001", "", "01", "1&x=1", PEER] {
        assert_eq!(
            catalog.messages(remove(peer), revision).unwrap()["state"],
            "rejected"
        );
    }
    assert_eq!(
        catalog
            .messages(
                Request::SendText {
                    peer: PEER.into(),
                    text: "test".into()
                },
                revision
            )
            .unwrap()["state"],
        "rejected"
    );
}
