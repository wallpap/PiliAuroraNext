use super::*;
use crate::profile::{Command, tests::sample_profile};
use crate::vod::test_http::serve;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::{net::TcpListener, thread};

const MID: &str = "10001";
const INFO: &str = r#"{"code":0,"data":{"mid":10001,"name":"原名","coins":6.5,"sex":1,
    "birthday":"2000-02-29","sign":"","face":"//i0.hdslb.com/bfs/face/avatar.jpg","extra":"ignored"}}"#;

fn setup() -> (Catalog, u32, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let catalog = Catalog {
        profile: Some(sample_profile()),
        app_origin: origin.clone(),
        origin,
        ..Catalog::default()
    };
    let revision = catalog.main_account().unwrap().0;
    (catalog, revision, listener)
}

#[test]
fn reads_the_main_profile_and_posts_only_the_confirmed_field() {
    let (catalog, revision, listener) = setup();
    let server = thread::spawn(move || {
        let (path, _) = serve(&listener, INFO, || {});
        let (recheck, _) = serve(&listener, INFO, || {});
        for request in [path, recheck] {
            assert!(request.starts_with("GET /x/v2/account/myinfo?"));
            assert!(request.contains("access_key=sample-app") && request.contains("&sign="));
        }
        let mut posts = vec![];
        for receipt in [r#"{"code":0}"#, r#"{"code":-403}"#, "{}", r#"{"code":0}"#] {
            posts.push(serve(&listener, receipt, || {}));
        }
        posts
    });
    let query = |request| {
        catalog
            .query(serde_json::from_value(request).unwrap())
            .unwrap()
    };
    let data = query(json!({"action":"profileDetails", "mid":MID, "roleRevision":revision}));
    assert_eq!(
        data,
        json!({
            "mid":MID,"name":"原名","coins":6.5,"sex":1,"birthday":"2000-02-29","sign":"",
            "face":"https://i0.hdslb.com/bfs/face/avatar.jpg","canEdit":true,"canUpload":true
        })
    );
    let update =
        |edit| query(json!({"action":"editProfile","mid":MID,"roleRevision":revision,"edit":edit}));
    assert_eq!(
        update(json!({"kind":"rename","from":"原名","value":" 旅人 "} ))["state"],
        "saved"
    );
    assert_eq!(
        update(json!({"kind":"sign","value":"A & B"}))["state"],
        "rejected"
    );
    assert_eq!(update(json!({"kind":"sex","value":0}))["state"], "unknown");
    assert_eq!(
        update(json!({"kind":"birthday","value":"2024-02-29"}))["state"],
        "saved"
    );
    for ((path, body), (endpoint, field, value)) in server.join().unwrap().into_iter().zip([
        ("uname", "uname", "旅人"),
        ("sign", "user_sign", "A & B"),
        ("sex", "sex", "0"),
        ("birthday", "birthday", "2024-02-29"),
    ]) {
        assert!(path.starts_with(&format!("POST /x/member/app/{endpoint}/update ")));
        let fields: BTreeMap<_, _> = url::form_urlencoded::parse(body.as_bytes()).collect();
        assert_eq!(fields[field], value);
        assert_eq!(fields["mobi_app"], "android_hd");
        assert_eq!(fields["access_key"], "sample-app");
        assert!(fields.contains_key("sign"));
    }
}

#[test]
fn refuses_stale_or_unaffordable_rename_before_post_and_rejects_unowned_profiles() {
    let (catalog, revision, listener) = setup();
    let account = catalog.main_account().unwrap().1;
    for data in [
        json!({}),
        json!({"mid":42}),
        json!({"mid":10001,"coins":-1}),
    ] {
        assert!(details(&data, &account).is_err());
    }
    assert!(catalog.profile_details("42", revision).is_err());
    assert!(catalog.profile_details(MID, revision + 1).is_err());
    let rename = |from: &str| ProfileEdit::Rename {
        from: from.into(),
        value: "new".into(),
    };
    assert!(catalog.edit_profile("42", revision, rename("old")).is_err());
    assert!(
        catalog
            .edit_profile(MID, revision + 1, rename("old"))
            .is_err()
    );
    for invalid in [
        rename("new"),
        ProfileEdit::Sign {
            value: "字".repeat(71),
        },
        ProfileEdit::Sex { value: 3 },
        ProfileEdit::Birthday {
            value: "1900-02-29".into(),
        },
        ProfileEdit::Avatar {
            data: STANDARD.encode("GIF89a"),
        },
    ] {
        assert!(catalog.edit_profile(MID, revision, invalid).is_err());
    }
    let server = thread::spawn(move || {
        let first = serve(&listener, INFO, || {});
        let second = serve(&listener, &INFO.replace("6.5", "5.5"), || {});
        for (path, _) in [first, second] {
            assert!(path.starts_with("GET /x/v2/account/myinfo?"));
        }
    });
    assert!(
        catalog
            .edit_profile(MID, revision, rename("old"))
            .unwrap_err()
            .contains("已变化")
    );
    assert!(
        catalog
            .edit_profile(MID, revision, rename("原名"))
            .unwrap_err()
            .contains("不足")
    );
    server.join().unwrap();
    let _guard = catalog.profile_write.lock().unwrap();
    assert!(
        catalog
            .edit_profile(MID, revision, rename("原名"))
            .unwrap_err()
            .contains("正在提交")
    );
}

#[test]
fn avatar_form_uses_web_credentials_and_ignores_a_late_receipt() {
    let (catalog, revision, listener) = setup();
    let profile = catalog.profile.clone().unwrap();
    let server = thread::spawn(move || {
        serve(&listener, r#"{"code":0}"#, || {
            profile
                .command(Command::Assign {
                    role: Role::Main,
                    uid: None,
                    revision: 1,
                })
                .unwrap();
        })
    });
    let edit = ProfileEdit::Avatar {
        data: STANDARD.encode("RIFF1234WEBPimage"),
    };
    assert!(
        catalog
            .edit_profile(MID, revision, edit)
            .unwrap_err()
            .contains("账号用途")
    );
    let (path, body) = server.join().unwrap();
    assert!(path.starts_with("POST /x/member/web/face/update?csrf=sample-a "));
    for part in [
        "name=\"face\"; filename=\"picture.webp\"",
        "name=\"dopost\"\r\n\r\nsave",
        "name=\"DisplayRank\"\r\n\r\n10000",
    ] {
        assert!(body.contains(part));
    }
    assert!(!body.contains("sample-app"));
}
