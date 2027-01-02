use std::sync::{Arc, Mutex};

use super::*;

mod diagnostic_tests;

#[derive(Default)]
struct Disk {
    bytes: Option<Vec<u8>>,
    searches: Option<Vec<u8>>,
    hidden: Option<Vec<u8>>,
    replies: Option<Vec<u8>>,
    diagnostics: Option<Vec<u8>>,
    fail: bool,
}

#[derive(Clone, Default)]
struct Memory(Arc<Mutex<Disk>>);

impl Storage for Memory {
    fn read(&self, document: Document) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let disk = self.0.lock().unwrap();
        let bytes = match document {
            Document::Profile => &disk.bytes,
            Document::SearchHistory => &disk.searches,
            Document::SubscriptionMedia => &disk.hidden,
            Document::SavedReplies => &disk.replies,
            Document::Diagnostics => &disk.diagnostics,
        };
        Ok(bytes.clone().map(Zeroizing::new))
    }

    fn replace(&self, document: Document, plaintext: &[u8]) -> Result<()> {
        let mut disk = self.0.lock().unwrap();
        if disk.fail {
            return Err("disk full".into());
        }
        let bytes = match document {
            Document::Profile => &mut disk.bytes,
            Document::SearchHistory => &mut disk.searches,
            Document::SubscriptionMedia => &mut disk.hidden,
            Document::SavedReplies => &mut disk.replies,
            Document::Diagnostics => &mut disk.diagnostics,
        };
        *bytes = Some(plaintext.to_vec());
        Ok(())
    }
}

const LEGACY: &[u8] = br#"{
    "10001":{"cookies":{"DedeUserID":"10001","bili_jct":"sample-a"},"accessKey":"sample-app","type":[0,2]},
    "9007199254740999":{"cookies":{"DedeUserID":"9007199254740999","bili_jct":"sample-b"},"type":[1,3]}
}"#;

fn inspect(profile: &Profile, kind: Kind, bytes: &[u8]) -> u32 {
    let inspected = profile.inspect(kind, bytes).unwrap();
    assert!(inspected["summary"]["imported"].as_u64().unwrap() > 0);
    inspected["id"].as_u64().unwrap().try_into().unwrap()
}

#[test]
fn hidden_subscription_media_is_local_durable_and_scoped_by_owner_and_kind() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    let status = profile.command(Command::Commit { id }).unwrap();
    let revision = status["roleRevisions"][0].as_u64().unwrap() as u32;
    let set = |revision, enabled| {
        profile
            .command(Command::SetPreferences {
                revision,
                preferences: Box::new(Preferences {
                    hide_invalid_subscription_videos: Some(enabled),
                    ..Default::default()
                }),
            })
            .unwrap()
    };
    assert!(
        profile
            .store_hidden(revision, "folder:7", &[10, 11])
            .is_err()
    );
    let enabled = set(status["revision"].as_u64().unwrap() as u32, true);
    assert_eq!(
        profile
            .store_hidden(revision, "folder:7", &[10, 11, 11])
            .unwrap(),
        2
    );
    assert!(
        profile
            .hidden_media(revision, "season:7")
            .unwrap()
            .is_empty()
    );
    assert!(profile.hidden_media(revision + 1, "folder:7").is_err());
    disk.0.lock().unwrap().fail = true;
    assert!(profile.store_hidden(revision, "folder:7", &[12]).is_err());
    disk.0.lock().unwrap().fail = false;
    let reopened = Profile::new(disk);
    assert_eq!(
        reopened.hidden_media(revision, "folder:7").unwrap(),
        BTreeSet::from([10, 11])
    );
    let disabled = set(enabled["revision"].as_u64().unwrap() as u32, false);
    assert!(
        profile
            .hidden_media(revision, "folder:7")
            .unwrap()
            .is_empty()
    );
    let on = set(disabled["revision"].as_u64().unwrap() as u32, true);
    let switched = profile
        .command(Command::Assign {
            revision: on["revision"].as_u64().unwrap() as u32,
            role: Role::Main,
            uid: Some("9007199254740999".into()),
        })
        .unwrap();
    let other = switched["roleRevisions"][0].as_u64().unwrap() as u32;
    assert!(profile.hidden_media(other, "folder:7").unwrap().is_empty());
    assert!(profile.store_hidden(revision, "folder:7", &[12]).is_err());
}

pub(crate) fn sample_profile() -> Arc<Profile> {
    let profile = Arc::new(Profile::new(Memory::default()));
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    profile.command(Command::Commit { id }).unwrap();
    profile
}

fn history(profile: &Profile, edit: Value) -> Result<Value> {
    let mut request = edit;
    request["action"] = json!("searchHistory");
    profile.command(serde_json::from_value(request).unwrap())
}

#[test]
fn saved_replies_are_durable_scoped_and_respect_settings_and_storage_errors() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    profile.command(Command::Commit { id }).unwrap();
    let row = |id, created| json!({"id":id,"created":created,"ownUid":"10001"});
    profile.record_reply(1, row("10", 9)).unwrap();
    profile.record_reply(1, row("10", 10)).unwrap();
    profile.record_reply(1, row("11", 8)).unwrap();
    let profile = Profile::new(disk.clone());
    let archive = |role_revision, clear| {
        profile.command(Command::SavedReplies {
            role_revision,
            remove: None,
            clear,
        })
    };
    let expected = json!([row("10", 10), row("11", 8)]);
    assert_eq!(archive(1, false).unwrap(), expected);
    disk.0.lock().unwrap().fail = true;
    assert!(archive(1, true).is_err());
    disk.0.lock().unwrap().fail = false;
    let settings = br#"{"setting":{"saveReply":false},"video":{}}"#;
    let id = inspect(&profile, Kind::Settings, settings);
    profile.command(Command::Commit { id }).unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&profile.export(Kind::Settings).unwrap()).unwrap(),
        serde_json::from_slice::<Value>(settings).unwrap()
    );
    profile.record_reply(1, row("12", 11)).unwrap();
    assert_eq!(archive(1, false).unwrap(), expected);
    let switch = |revision, uid: &str| {
        profile
            .command(Command::Assign {
                revision,
                role: Role::Main,
                uid: Some(uid.to_owned()),
            })
            .unwrap()
    };
    switch(2, "9007199254740999");
    assert!(archive(1, true).is_err());
    assert_eq!(archive(2, true).unwrap(), json!([]));
    switch(3, "10001");
    assert_eq!(archive(3, false).unwrap(), expected);
    assert_eq!(archive(3, true).unwrap(), json!([]));
    assert_eq!(archive(3, false).unwrap(), json!([]));
}

#[test]
fn reply_import_merges_only_the_previewed_owner_and_exports_flutter_json() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    profile.command(Command::Commit { id }).unwrap();
    let entry = json!({
        "id":"9007199254740997","oid":"9007199254740995","type":"27","mid":"10001",
        "root":"9007199254740993","parent":"9007199254740994","ctime":"1700000001",
        "member":{"name":"账号甲","mid":"10001","face":"//i0.hdslb.com/avatar.png"},
        "content":{"message":"已更新[笑]","pictures":[{"imgSrc":"https://i0.hdslb.com/post.png","imgWidth":240}],
            "emotes":{"[笑]":{"size":"2","url":"//i1.hdslb.com/smile.png"}}},
        "replies":[{"id":"9007199254740998","content":{"message":"楼中楼"}}],
        "translatedContent":{"message":"译文"},"replyControl":{"showTranslation":true}
    });
    let mut duplicate = entry.clone();
    duplicate["content"]["message"] = json!("旧版本");
    let other = json!({"id":"9007199254740997","oid":"1","type":"14","mid":"9007199254740999","content":{"message":"账号乙"}});
    let input = json!([duplicate, other, entry]).to_string();
    let kind = serde_json::from_value(json!({"replies":1})).unwrap();
    let preview = profile.inspect(kind, input.as_bytes()).unwrap();
    let id = preview["id"].as_u64().unwrap() as u32;
    assert_eq!(preview["summary"]["imported"], 1);
    assert_eq!(preview["summary"]["skipped"], 2);
    profile.command(Command::Discard { id }).unwrap();
    assert!(profile.command(Command::Commit { id }).is_err());
    assert_eq!(profile.export(kind).unwrap(), b"[]");
    let id = inspect(&profile, kind, input.as_bytes());
    profile
        .record_reply(
            1,
            json!({"ownUid":"10001","id":"77","message":"期间发布","author":"账号甲","likes":0,"replies":0,"subject":{"video":"7"}}),
        )
        .unwrap();
    disk.0.lock().unwrap().fail = true;
    assert!(profile.command(Command::Commit { id }).is_err());
    disk.0.lock().unwrap().fail = false;
    let exported = |kind| serde_json::from_slice::<Value>(&profile.export(kind).unwrap()).unwrap();
    assert_eq!(exported(kind).as_array().unwrap().len(), 1);
    let merged = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(merged.as_array().unwrap().len(), 2);
    assert_eq!(merged[0]["subject"], json!({"match":"9007199254740995"}));
    assert_eq!(merged[0]["message"], "已更新[笑]");
    assert_eq!(merged[0]["emotes"][0]["size"], 40);
    assert!(!merged.to_string().contains("楼中楼"));
    assert!(!merged.to_string().contains("译文"));
    let document = exported(kind);
    assert_eq!(document[0], entry);
    let reopened = Profile::new(disk.clone());
    assert_eq!(
        reopened.export(kind).unwrap(),
        profile.export(kind).unwrap()
    );
    assert_eq!(
        reopened
            .command(Command::SavedReplies {
                role_revision: 1,
                remove: None,
                clear: false
            })
            .unwrap(),
        merged
    );
    let id = inspect(&profile, kind, document.to_string().as_bytes());
    assert_eq!(
        profile
            .command(Command::Commit { id })
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let mut conflicting = entry.clone();
    conflicting["member"]["mid"] = json!("9007199254740999");
    assert!(
        profile
            .inspect(kind, json!([duplicate, conflicting]).to_string().as_bytes())
            .is_err()
    );
    assert_eq!(exported(kind), document);
    let id = inspect(&profile, kind, input.as_bytes());
    profile
        .command(Command::Assign {
            revision: 1,
            role: Role::Main,
            uid: Some("9007199254740999".into()),
        })
        .unwrap();
    assert!(profile.command(Command::Commit { id }).is_err());
    assert!(profile.export(kind).is_err());
    assert!(profile.inspect(kind, input.as_bytes()).is_err());
    let id = inspect(&profile, Kind::Replies(2), input.as_bytes());
    profile.command(Command::Commit { id }).unwrap();
    let account_b = exported(Kind::Replies(2));
    assert_eq!(account_b.as_array().unwrap().len(), 1);
    assert_eq!(account_b[0]["type"], "14");
    profile
        .command(Command::Assign {
            revision: 2,
            role: Role::Main,
            uid: Some("10001".into()),
        })
        .unwrap();
    assert_eq!(exported(Kind::Replies(3)), document);
}

#[test]
fn role_switch_is_atomic_and_keeps_the_saved_owner_while_temporarily_private() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    profile.command(Command::Commit { id }).unwrap();
    let original = profile
        .command(Command::SetIncognito {
            revision: 1,
            mode: IncognitoMode::Temporary,
        })
        .unwrap();
    let switch = |revision, roles| profile.command(Command::AssignRoles { revision, roles });
    let a = Some("10001".to_owned());
    let b = Some("9007199254740999".to_owned());
    let mixed = [b.clone(), None, a.clone(), a.clone()];
    assert!(switch(2, [b.clone(), None, None, Some("999".into())]).is_err());
    disk.0.lock().unwrap().fail = true;
    assert!(switch(2, mixed.clone()).is_err());
    assert_eq!(profile.command(Command::Status).unwrap(), original);
    disk.0.lock().unwrap().fail = false;
    let status = switch(2, mixed.clone()).unwrap();
    assert_eq!(status["roles"], json!(mixed));
    assert_eq!(status["temporaryIncognito"], true);
    assert_eq!(status["roleRevisions"][1], original["roleRevisions"][1]);
    assert_eq!(status["roleRevisions"][2], original["roleRevisions"][2]);
    assert_ne!(status["roleRevisions"][0], original["roleRevisions"][0]);
    assert_ne!(status["roleRevisions"][3], original["roleRevisions"][3]);
    assert_eq!(
        Profile::new(disk.clone()).command(Command::Status).unwrap()["roles"][1],
        json!(b)
    );
    assert!(switch(2, mixed).is_err());
    let unified = std::array::from_fn(|_| a.clone());
    let status = switch(3, unified.clone()).unwrap();
    assert_eq!(status["roles"], json!(unified));
    assert_eq!(status["incognito"], false);
    assert_eq!(Profile::new(disk).command(Command::Status).unwrap(), status);
}

#[test]
fn temporary_incognito_survives_edits_but_only_explicit_promotion_survives_restart() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    let original = profile.command(Command::Commit { id }).unwrap();
    let change = |revision, mode| profile.command(Command::SetIncognito { revision, mode });
    let temporary = change(1, IncognitoMode::Temporary).unwrap();
    assert_eq!(temporary["temporaryIncognito"], true);
    assert_eq!(temporary["roles"][1], Value::Null);
    assert_ne!(original["roleRevisions"][1], temporary["roleRevisions"][1]);
    assert!(profile.account(Role::Heartbeat).unwrap().is_none());
    assert_eq!(profile.history_account().unwrap().1.unwrap().uid(), "10001");
    assert_eq!(
        profile.account(Role::Recommend).unwrap().unwrap().uid(),
        "10001"
    );
    assert!(profile.search_account(None).unwrap().credentials.is_none());
    assert!(change(1, IncognitoMode::Permanent).is_err());
    profile
        .command(Command::SetPreferences {
            revision: 2,
            preferences: Box::default(),
        })
        .unwrap();
    let reopened = || Profile::new(disk.clone()).command(Command::Status).unwrap();
    assert_eq!(reopened()["roles"], original["roles"]);
    assert_eq!(reopened()["incognito"], false);
    for revision in [1, 3] {
        profile
            .command(Command::SearchHistory {
                edit: HistoryEdit::Record {
                    keyword: "隐私搜索".into(),
                    revision,
                },
            })
            .unwrap();
    }
    assert!(disk.0.lock().unwrap().searches.is_none());
    disk.0.lock().unwrap().fail = true;
    assert!(change(3, IncognitoMode::Permanent).is_err());
    assert_eq!(
        profile.command(Command::Status).unwrap()["temporaryIncognito"],
        true
    );
    disk.0.lock().unwrap().fail = false;
    let permanent = change(3, IncognitoMode::Permanent).unwrap();
    assert_eq!(permanent["temporaryIncognito"], false);
    assert_eq!(reopened()["incognito"], true);
    let restored = change(4, IncognitoMode::Off).unwrap();
    assert_eq!(restored["roles"][1], "10001");
    assert_eq!(reopened()["incognito"], false);
}

#[test]
fn search_history_is_local_bounded_and_independent_of_backup_and_account_revisions() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    let record = |term: &str| {
        history(
            &profile,
            json!({"operation":"record","keyword":term,"revision":0}),
        )
        .unwrap()
    };
    for term in [
        "",
        "BV1Kb411W75N",
        "av23",
        "ss1",
        "ep4",
        "live12",
        "rl42",
        "RL9007199254740993",
        "分享 https://b23.tv/s?key=1",
        "www.bilibili.com",
        &"字".repeat(121),
    ] {
        assert_eq!(record(term), Value::Null);
    }
    assert!(disk.0.lock().unwrap().searches.is_none());
    for n in 0..55 {
        record(&format!("term {n}"));
    }
    let words = record(" Term 33 ");
    assert_eq!(words.as_array().unwrap().len(), 50);
    assert_eq!(words[0], "Term 33");
    assert_eq!(words[1], "term 54");
    assert_eq!(words[49], "term 5");
    assert!(disk.0.lock().unwrap().bytes.is_none());
    assert_eq!(
        profile.command(Command::Commit { id }).unwrap()["revision"],
        1
    );
    assert_eq!(record("obsolete"), Value::Null);
    let restarted = Profile::new(disk);
    assert_eq!(
        history(&restarted, json!({"operation":"list"})).unwrap(),
        words
    );
    for kind in [Kind::Accounts, Kind::Settings] {
        assert!(
            !String::from_utf8(restarted.export(kind).unwrap())
                .unwrap()
                .contains("Term 33")
        );
    }
    assert!(
        !restarted
            .command(Command::Status)
            .unwrap()
            .to_string()
            .contains("Term 33")
    );
}

#[test]
fn older_readlist_keywords_do_not_invalidate_other_searches() {
    let disk = Memory::default();
    disk.0.lock().unwrap().searches = Some(br#"["rl42","Rust","RL7","rl notes"]"#.to_vec());
    let profile = Profile::new(disk);
    assert_eq!(
        history(&profile, json!({"operation":"list"})).unwrap(),
        json!(["Rust", "rl notes"])
    );
}

#[test]
fn disabled_recording_only_allows_management_and_failed_edits_do_not_change_the_cache() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let edit = |op| history(&profile, op);
    let keyword = "AV1 “编码 教程” -测评";
    let expected = json!([keyword]);
    assert_eq!(
        edit(json!({"operation":"record","keyword":keyword,"revision":0})).unwrap(),
        expected
    );
    let settings =
        br#"{"setting":{"recordSearchHistory":false,"searchSuggestion":true},"video":{}}"#;
    let preview = profile.inspect(Kind::Settings, settings).unwrap();
    assert_eq!(preview["summary"]["recordSearchHistory"], false);
    assert_eq!(preview["summary"]["searchSuggestion"], true);
    let id = preview["id"].as_u64().unwrap().try_into().unwrap();
    let status = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(status["preferences"]["recordSearchHistory"], false);
    assert_eq!(status["preferences"]["searchSuggestion"], true);
    assert_eq!(
        serde_json::from_slice::<Value>(&profile.export(Kind::Settings).unwrap()).unwrap(),
        serde_json::from_slice::<Value>(settings).unwrap()
    );
    assert_eq!(
        edit(json!({"operation":"record","keyword":"新词","revision":1})).unwrap(),
        Value::Null
    );
    disk.0.lock().unwrap().fail = true;
    assert!(edit(json!({"operation":"clear"})).is_err());
    assert_eq!(edit(json!({"operation":"list"})).unwrap(), expected);
    disk.0.lock().unwrap().fail = false;
    assert_eq!(
        edit(json!({"operation":"remove","keyword":keyword})).unwrap(),
        json!([])
    );
    disk.0.lock().unwrap().searches = Some(b"broken".to_vec());
    let restarted = Profile::new(disk.clone());
    assert!(history(&restarted, json!({"operation":"list"})).is_err());
    assert_eq!(
        history(&restarted, json!({"operation":"clear"})).unwrap(),
        json!([])
    );
    assert_eq!(
        history(&Profile::new(disk), json!({"operation":"list"})).unwrap(),
        json!([])
    );
}

#[test]
fn search_boards_round_trip_independently_and_reject_non_boolean_settings() {
    let profile = Profile::new(Memory::default());
    for (key, value) in [
        ("enableHotKey", false),
        ("enableSearchRcmd", true),
        ("showHotRcmd", false),
    ] {
        let settings = json!({"setting": {key: value}, "video": {}});
        let id = inspect(&profile, Kind::Settings, settings.to_string().as_bytes());
        profile.command(Command::Commit { id }).unwrap();
        let invalid = json!({"setting": {key: 1}, "video": {}});
        assert!(
            profile
                .inspect(Kind::Settings, invalid.to_string().as_bytes())
                .is_err()
        );
    }
    let exported: Value = serde_json::from_slice(&profile.export(Kind::Settings).unwrap()).unwrap();
    assert_eq!(
        exported["setting"],
        json!({"enableHotKey":false, "enableSearchRcmd":true, "showHotRcmd":false})
    );
}

#[test]
fn following_order_persists_and_uses_the_flutter_setting_key() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let id = inspect(
        &profile,
        Kind::Settings,
        br#"{"setting":{"followOrderType":1},"video":{}}"#,
    );
    let status = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(status["preferences"]["followOrderType"], 1);
    let edit = |order: u8| {
        let request = json!({"action":"setPreferences", "revision":status["revision"], "preferences":{"followOrderType":order}});
        profile.command(serde_json::from_value(request).unwrap())
    };
    assert!(edit(2).is_err());
    edit(0).unwrap();
    let reopened = Profile::new(disk);
    let exported: Value =
        serde_json::from_slice(&reopened.export(Kind::Settings).unwrap()).unwrap();
    assert_eq!(
        exported,
        json!({"setting":{"followOrderType":0},"video":{}})
    );
}

#[test]
fn navigation_settings_round_trip_flutter_order_and_reset_only_one_bar() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let backup = json!({"setting": {
        "navBarSort":[2,1,2,-1,4], "tabBarSort":[5,3,1], "defaultHomePage":1,
        "directExitOnBack":true, "useSideBar":true, "enableMYBar":false, "floatingNavBar":false, "optTabletNav":false,
    },"video":{}});
    let preview = profile
        .inspect(Kind::Settings, backup.to_string().as_bytes())
        .unwrap();
    assert_eq!(preview["summary"]["imported"], 8);
    assert_eq!(preview["summary"]["skipped"], 0);
    let id = preview["id"].as_u64().unwrap().try_into().unwrap();
    let status = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(status["preferences"]["navBarSort"], json!([2, 1]));
    let edit = |preferences: Value| {
        let request = json!({"action":"setPreferences", "revision":status["revision"], "preferences":preferences});
        profile.command(serde_json::from_value(request).unwrap())
    };
    assert!(edit(json!({"tabBarSort":[6]})).is_err());
    assert!(edit(json!({"navBarSort":[0,0]})).is_err());
    assert!(edit(json!({"defaultHomePage":3})).is_err());
    let updated = edit(json!({"tabBarSort":[]})).unwrap();
    let reset = |revision: &Value| {
        let request = json!({"action":"resetBarOrder", "key":"navBarSort", "revision":revision});
        profile.command(serde_json::from_value(request).unwrap())
    };
    assert!(reset(&status["revision"]).is_err());
    reset(&updated["revision"]).unwrap();
    let reopened = Profile::new(disk);
    let exported: Value =
        serde_json::from_slice(&reopened.export(Kind::Settings).unwrap()).unwrap();
    let mut expected = backup;
    expected["setting"]
        .as_object_mut()
        .unwrap()
        .remove("navBarSort");
    expected["setting"]["tabBarSort"] = json!([]);
    assert_eq!(exported, expected);
}

#[test]
fn card_widths_round_trip_flutter_doubles_and_reject_invalid_pairs_atomically() {
    let profile = Profile::new(Memory::default());
    let backup = br#"{"setting":{"recommendCardWidth":150.0,"smallCardWidth":300},"video":{}}"#;
    let preview = profile.inspect(Kind::Settings, backup).unwrap();
    assert_eq!(preview["summary"]["imported"], 2);
    assert_eq!(preview["summary"]["skipped"], 0);
    let id = preview["id"].as_u64().unwrap().try_into().unwrap();
    let status = profile.command(Command::Commit { id }).unwrap();
    let update = |patch: Value| {
        let request =
            json!({"action":"setPreferences", "revision":status["revision"], "preferences":patch});
        profile.command(serde_json::from_value(request).unwrap())
    };
    for invalid in [
        json!({"recommendCardWidth":149, "smallCardWidth":240}),
        json!({"recommendCardWidth":240, "smallCardWidth":501}),
    ] {
        assert!(update(invalid.clone()).is_err());
        let backup = json!({"setting":invalid, "video":{}});
        assert!(
            profile
                .inspect(Kind::Settings, backup.to_string().as_bytes())
                .is_err()
        );
    }
    assert_eq!(profile.command(Command::Status).unwrap(), status);
    update(json!({"smallCardWidth":500})).unwrap();
    let exported: Value = serde_json::from_slice(&profile.export(Kind::Settings).unwrap()).unwrap();
    assert_eq!(
        exported["setting"],
        json!({"recommendCardWidth":150.0,"smallCardWidth":500.0})
    );
}

#[test]
fn sparse_theme_updates_preserve_legacy_settings_and_account_revisions() {
    let disk = Memory::default();
    let mut legacy = json!(Snapshot::default());
    legacy["preferences"] = json!({"isPureBlackTheme":true});
    disk.replace(Document::Profile, legacy.to_string().as_bytes())
        .unwrap();
    let profile = Profile::new(disk.clone());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    let before = profile.command(Command::Commit { id }).unwrap();
    let export = |profile: &Profile| {
        serde_json::from_slice::<Value>(&profile.export(Kind::Settings).unwrap()).unwrap()
    };
    assert_eq!(export(&profile)["setting"], legacy["preferences"]);
    let preview = profile
        .inspect(
            Kind::Settings,
            br#"{"setting":{"themeMode":1,"dynamicColor":false},"video":{}}"#,
        )
        .unwrap();
    assert_eq!(preview["summary"]["imported"], 2);
    assert_eq!(preview["summary"]["skipped"], 0);
    let id = preview["id"].as_u64().unwrap().try_into().unwrap();
    let imported = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(imported["preferences"]["themeMode"], 1);
    let update = |revision: &Value| {
        let request =
            json!({"action":"setPreferences", "revision":revision, "preferences":{"themeMode":0}});
        profile.command(serde_json::from_value(request).unwrap())
    };
    assert!(update(&before["revision"]).is_err());
    let updated = update(&imported["revision"]).unwrap();
    for key in ["accounts", "roles", "roleRevisions"] {
        assert_eq!(updated[key], before[key]);
    }
    let reopened = Profile::new(disk);
    assert_eq!(reopened.command(Command::Status).unwrap(), updated);
    assert_eq!(
        export(&reopened),
        json!({"setting":{
        "themeMode":0,"dynamicColor":false,"isPureBlackTheme":true
    },"video":{}})
    );
}

#[test]
fn display_mode_round_trips_flutter_backups_and_survives_unrelated_edits() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let mode = "#4 1080x2400 @ 120Hz";
    let backup = json!({"setting":{"displayMode":mode},"video":{}});
    let preview = profile
        .inspect(Kind::Settings, backup.to_string().as_bytes())
        .unwrap();
    assert_eq!(preview["summary"]["imported"], 1);
    assert_eq!(preview["summary"]["skipped"], 0);
    let id = preview["id"].as_u64().unwrap() as u32;
    let status = profile.command(Command::Commit { id }).unwrap();
    let export = |profile: &Profile| {
        serde_json::from_slice::<Value>(&profile.export(Kind::Settings).unwrap()).unwrap()
    };
    assert_eq!(export(&profile), backup);
    let edit = |preferences: Value, revision: &Value| {
        let request =
            json!({"action":"setPreferences", "revision":revision, "preferences":preferences});
        profile.command(serde_json::from_value(request).unwrap())
    };
    let updated = edit(json!({"themeMode":1}), &status["revision"]).unwrap();
    assert_eq!(updated["preferences"]["displayMode"], mode);
    let automatic = json!({"displayMode":"#0 0x0 @ 0Hz"});
    assert!(edit(automatic.clone(), &status["revision"]).is_err());
    disk.0.lock().unwrap().fail = true;
    assert!(edit(automatic.clone(), &updated["revision"]).is_err());
    assert_eq!(profile.command(Command::Status).unwrap(), updated);
    disk.0.lock().unwrap().fail = false;
    let saved = edit(automatic, &updated["revision"]).unwrap();
    let reopened = Profile::new(disk);
    assert_eq!(reopened.command(Command::Status).unwrap(), saved);
    assert_eq!(
        export(&reopened),
        json!({"setting":{"themeMode":1,"displayMode":"#0 0x0 @ 0Hz"},"video":{}})
    );
}

#[test]
fn legacy_argb_is_remembered_when_switching_presets_and_round_trips_with_its_slot() {
    let profile = Profile::new(Memory::default());
    let legacy = json!({"setting":{"customColor":i32::MIN},"video":{}});
    let id = inspect(&profile, Kind::Settings, legacy.to_string().as_bytes());
    let mut status = profile.command(Command::Commit { id }).unwrap();
    let export =
        || serde_json::from_slice::<Value>(&profile.export(Kind::Settings).unwrap()).unwrap();
    assert_eq!(export(), legacy);
    for (selection, slot) in [
        (18, i64::from(i32::MIN)),
        (0, i64::from(i32::MIN)),
        (19, 19),
        (-1, -1),
        (i64::from(u32::MAX), i64::from(u32::MAX)),
        (1, i64::from(u32::MAX)),
    ] {
        let request = json!({"action":"setPreferences", "revision":status["revision"], "preferences":{"customColor":selection}});
        status = profile
            .command(serde_json::from_value(request).unwrap())
            .unwrap();
        assert_eq!(status["preferences"]["customColor"], selection);
        assert_eq!(status["preferences"]["customThemeSlot"], slot);
    }
    let saved = export();
    let restored = Profile::new(Memory::default());
    let preview = restored
        .inspect(Kind::Settings, saved.to_string().as_bytes())
        .unwrap();
    assert_eq!(preview["summary"]["imported"], 2);
    assert_eq!(preview["summary"]["skipped"], 0);
    let id = preview["id"].as_u64().unwrap().try_into().unwrap();
    let restored = restored.command(Command::Commit { id }).unwrap();
    assert_eq!(restored["preferences"], status["preferences"]);
}

#[test]
fn invalid_theme_edits_and_imports_leave_the_profile_intact() {
    let profile = Profile::new(Memory::default());
    let before = profile.command(Command::Status).unwrap();
    for invalid in [
        json!({"themeMode":3}),
        json!({"themeMode":-1}),
        json!({"themeMode":256}),
        json!({"themeMode":1.5}),
        json!({"displayMode":1}),
        json!({"displayMode":"#0 1080x2400 @ 120Hz"}),
        json!({"displayMode":"#4 1080x2400 @ 120Hz\n"}),
        json!({"displayMode":"#4 0x0 @ 60Hz"}),
        json!({"dynamicColor":1}),
        json!({"customColor":1.5}),
        json!({"customColor":i64::from(i32::MIN) - 1}),
        json!({"customThemeSlot":i64::from(u32::MAX) + 1}),
    ] {
        let request = json!({"action":"setPreferences", "revision":0, "preferences":invalid});
        if let Ok(command) = serde_json::from_value(request) {
            assert!(profile.command(command).is_err());
        }
        let backup = json!({"setting":invalid,"video":{}});
        assert!(
            profile
                .inspect(Kind::Settings, backup.to_string().as_bytes())
                .is_err()
        );
    }
    assert_eq!(profile.command(Command::Status).unwrap(), before);
}

#[test]
fn pure_black_theme_round_trips_the_flutter_setting_without_resetting_other_keys() {
    let profile = Profile::new(Memory::default());
    for key in ["isPureBlackTheme", "autoPlayEnable"] {
        let settings = json!({"setting": {key: true}, "video": {}});
        let preview = profile
            .inspect(Kind::Settings, settings.to_string().as_bytes())
            .unwrap();
        assert_eq!(preview["summary"]["imported"], 1);
        let id = preview["id"].as_u64().unwrap().try_into().unwrap();
        profile.command(Command::Commit { id }).unwrap();
    }
    let exported: Value = serde_json::from_slice(&profile.export(Kind::Settings).unwrap()).unwrap();
    assert_eq!(exported["setting"]["isPureBlackTheme"], true);
    assert_eq!(exported["setting"]["autoPlayEnable"], true);
}

#[test]
fn chapter_and_subtitle_edits_preserve_sparse_flutter_keys_and_validate_before_writing() {
    let profile = Profile::new(Memory::default());
    let mut data = json!({"setting":{
        "showViewPoints":false, "subtitlePreferenceV2":3, "inheritSubtitleState":true,
        "enableDragSubtitle":true, "subtitleFontScale":0.5, "subtitleFontScaleFS":2.5,
        "subtitleFontWeight":8, "subtitleStrokeWidth":5.0, "subtitlePaddingH":100,
        "subtitlePaddingB":200, "subtitleBgOpaticy":0.0
    },"video":{}});
    let summary = profile
        .inspect(Kind::Settings, data.to_string().as_bytes())
        .unwrap();
    assert_eq!(summary["summary"]["imported"], 11);
    assert_eq!(summary["summary"]["skipped"], 0);
    let id = summary["id"].as_u64().unwrap().try_into().unwrap();
    let status = profile.command(Command::Commit { id }).unwrap();
    let backup =
        || serde_json::from_slice::<Value>(&profile.export(Kind::Settings).unwrap()).unwrap();
    assert_eq!(backup(), data);
    assert_eq!(status["preferences"]["subtitleBgOpacity"], 0.0);
    assert!(status["preferences"].get("subtitleBgOpaticy").is_none());
    let edit = |preferences: Value| {
        let request = json!({"action":"setPreferences", "revision":status["revision"], "preferences":preferences});
        serde_json::from_value(request)
            .map_err(|e| e.to_string())
            .and_then(|command| profile.command(command))
    };
    for invalid in [
        json!({"subtitlePreferenceV2":4}),
        json!({"subtitleFontScale":0.49}),
        json!({"subtitleFontScaleFS":2.51}),
        json!({"subtitleBgOpacity":1.01}),
        json!({"subtitleBgOpaticy":-0.01}),
        json!({"subtitleFontWeight":9}),
        json!({"subtitleStrokeWidth":5.1}),
        json!({"subtitlePaddingH":101}),
        json!({"subtitlePaddingB":201}),
        json!({"subtitlePaddingB":-1}),
        json!({"inheritSubtitleState":1}),
        json!({"showViewPoints":"true"}),
    ] {
        assert!(edit(invalid.clone()).is_err());
        let document = json!({"setting":invalid,"video":{}});
        assert!(
            profile
                .inspect(Kind::Settings, document.to_string().as_bytes())
                .is_err()
        );
    }
    assert_eq!(backup(), data);
    edit(json!({"subtitleBgOpacity":0.67,"showViewPoints":true,"subtitlePreferenceV2":0})).unwrap();
    let id = inspect(
        &profile,
        Kind::Settings,
        br#"{"setting":{"inheritSubtitleState":false,"subtitlePaddingH":0},"video":{}}"#,
    );
    profile.command(Command::Commit { id }).unwrap();
    data["setting"]["subtitleBgOpaticy"] = json!(0.67);
    data["setting"]["showViewPoints"] = json!(true);
    data["setting"]["subtitlePreferenceV2"] = json!(0);
    data["setting"]["inheritSubtitleState"] = json!(false);
    data["setting"]["subtitlePaddingH"] = json!(0);
    assert_eq!(backup(), data);
}

#[test]
fn player_controls_round_trip_flutter_partitions_and_merge_partial_edits() {
    let profile = Profile::new(Memory::default());
    let setting = json!({
        "defaultVideoQa":80, "defaultAudioQa":30232,
        "enableTapDm":false, "enableQuickDouble":false, "enableSlideVolumeBrightness":false, "enableSlideFS":true, "enableShrinkVideoSize":false,
        "fullScreenGestureReverse":true, "horizontalScreen":true, "showRelatedVideo":false, "fullScreenMode":5, "useRelativeSlide":true, "keyboardControl":true,
        "showVideoReply":false, "showBangumiReply":true,
        "enableAutoLongPressSpeed":true, "enableLongShowControl":true, "showFsLockBtn":false,
        "showFSActionItem":false, "enableOnlineTotal":true,
        "enableVerticalExpand":true, "enableAutoEnter":true, "enableAutoExit":false,
        "fastForBackwardDuration":7, "sliderOffset":85, "btmProgressBehavior":3,
        "enableShowDanmaku":true, "autoPlayEnable":true,
    });
    let mut data =
        json!({"setting":setting,"video":{"longPressSpeedDefault":2.75, "playSpeedDefault":1.25}});
    let summary = profile
        .inspect(Kind::Settings, data.to_string().as_bytes())
        .unwrap();
    assert_eq!(summary["summary"]["imported"], 30);
    assert_eq!(summary["summary"]["skipped"], 0);
    let id = summary["id"].as_u64().unwrap().try_into().unwrap();
    let status = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(profile.playback_quality().unwrap(), (80, Some(30232)));
    assert_eq!(status["preferences"]["enableTapDm"], false);
    assert_eq!(status["preferences"]["enableSlideFS"], true);
    assert_eq!(status["preferences"]["enableShrinkVideoSize"], false);
    assert_eq!(status["preferences"]["showRelatedVideo"], false);
    assert_eq!(status["preferences"]["showVideoReply"], false);
    assert_eq!(status["preferences"]["showBangumiReply"], true);
    assert_eq!(status["preferences"]["horizontalScreen"], true);
    assert_eq!(status["preferences"]["fullScreenMode"], 5);
    let backup =
        || serde_json::from_slice::<Value>(&profile.export(Kind::Settings).unwrap()).unwrap();
    assert_eq!(backup(), data);
    let update =
        |preferences: Value| {
            profile.command(serde_json::from_value(json!({
        "action":"setPreferences", "revision":status["revision"], "preferences":preferences
    })).unwrap())
        };
    assert!(update(json!({"longPressSpeedDefault":4.1})).is_err());
    assert!(update(json!({"defaultVideoQa":99})).is_err());
    assert!(update(json!({"defaultAudioQa":0})).is_err());
    assert!(update(json!({"btmProgressBehavior":4})).is_err());
    assert!(update(json!({"fullScreenMode":6})).is_err());
    update(json!({"enableSlideFS":false,"sliderOffset":0,"fullScreenMode":0})).unwrap();
    assert!(update(json!({"sliderOffset":200})).is_err());
    let id = inspect(
        &profile,
        Kind::Settings,
        br#"{"setting":{"keyboardControl":false},"video":{}}"#,
    );
    profile.command(Command::Commit { id }).unwrap();
    data["setting"]["enableSlideFS"] = json!(false);
    data["setting"]["sliderOffset"] = json!(0);
    data["setting"]["fullScreenMode"] = json!(0);
    data["setting"]["keyboardControl"] = json!(false);
    for invalid in [
        json!({"setting":{"enableQuickDouble":1},"video":{}}),
        json!({"setting":{"sliderOffset":-1},"video":{}}),
        json!({"setting":{"fastForBackwardDuration":1.5},"video":{}}),
        json!({"setting":{"btmProgressBehavior":4},"video":{}}),
        json!({"setting":{"fullScreenMode":6},"video":{}}),
        json!({"setting":{},"video":{"longPressSpeedDefault":0}}),
    ] {
        assert!(
            profile
                .inspect(Kind::Settings, invalid.to_string().as_bytes())
                .is_err()
        );
    }
    assert_eq!(backup(), data);
}

#[test]
fn speed_presets_survive_partial_import_restart_and_failed_edits() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let data = json!({"setting":{}, "video":{"speedsList":[0.25,1.0,1.35,2.0,4.0]}});
    let preview = profile
        .inspect(Kind::Settings, data.to_string().as_bytes())
        .unwrap();
    assert_eq!(preview["summary"]["imported"], 1);
    assert_eq!(preview["summary"]["skipped"], 0);
    let id = preview["id"].as_u64().unwrap() as u32;
    let imported = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(
        imported["preferences"]["speedsList"],
        data["video"]["speedsList"]
    );
    let id = inspect(
        &profile,
        Kind::Settings,
        br#"{"setting":{},"video":{"playSpeedDefault":1.35}}"#,
    );
    let status = profile.command(Command::Commit { id }).unwrap();
    let edit =
        |revision: &Value, speeds: Value| {
            profile.command(serde_json::from_value(json!({
            "action":"setPreferences", "revision":revision, "preferences":{"speedsList":speeds}
        })).unwrap())
        };
    for invalid in [
        json!([]),
        json!([0.5, 2]),
        json!([1, 1.0]),
        json!([2, 1]),
        json!([0.2, 1]),
        json!([1, 4.01]),
        json!(
            (0..129)
                .map(|i| 1.0 + f64::from(i) / 100.0)
                .collect::<Vec<_>>()
        ),
    ] {
        let data = json!({"setting":{}, "video":{"speedsList":invalid}});
        assert!(
            profile
                .inspect(Kind::Settings, data.to_string().as_bytes())
                .is_err()
        );
        assert!(edit(&status["revision"], invalid).is_err());
    }
    let presets = json!([0.5, 1.0, 1.75, 3.0]);
    assert!(edit(&imported["revision"], presets.clone()).is_err());
    disk.0.lock().unwrap().fail = true;
    assert!(edit(&status["revision"], presets.clone()).is_err());
    assert_eq!(profile.command(Command::Status).unwrap(), status);
    disk.0.lock().unwrap().fail = false;
    let updated = edit(&status["revision"], presets.clone()).unwrap();
    let reopened = Profile::new(disk);
    assert_eq!(reopened.command(Command::Status).unwrap(), updated);
    assert_eq!(
        serde_json::from_slice::<Value>(&reopened.export(Kind::Settings).unwrap()).unwrap(),
        json!({"setting":{}, "video":{"speedsList":presets, "playSpeedDefault":1.35}})
    );
}

#[test]
fn video_fit_imports_only_the_flutter_modes_and_keeps_the_playback_order() {
    let profile = Profile::new(Memory::default());
    let initial = br#"{"setting":{},"video":{"playRepeat":2}}"#;
    let id = inspect(&profile, Kind::Settings, initial);
    profile.command(Command::Commit { id }).unwrap();
    for mode in 0..=8 {
        let data = json!({"setting":{}, "video":{"cacheVideoFit":mode}});
        let id = inspect(&profile, Kind::Settings, data.to_string().as_bytes());
        let status = profile.command(Command::Commit { id }).unwrap();
        assert_eq!(status["preferences"]["cacheVideoFit"], mode);
        let saved: Value =
            serde_json::from_slice(&profile.export(Kind::Settings).unwrap()).unwrap();
        assert_eq!(
            saved["video"],
            json!({"playRepeat":2, "cacheVideoFit":mode})
        );
    }
    assert!(
        profile
            .inspect(
                Kind::Settings,
                br#"{"setting":{},"video":{"cacheVideoFit":9}}"#
            )
            .is_err()
    );
    let status = profile.command(Command::Status).unwrap();
    assert!(profile.command(serde_json::from_value(json!({
        "action":"setPreferences", "revision":status["revision"], "preferences":{"cacheVideoFit":9}
    })).unwrap()).is_err());
}

#[test]
fn playback_order_is_a_checked_flutter_video_index() {
    let profile = Profile::new(Memory::default());
    for mode in [json!(-1), json!(5), json!("1"), json!(1.5)] {
        let data = json!({"setting":{}, "video":{"playRepeat":mode}});
        assert!(
            profile
                .inspect(Kind::Settings, data.to_string().as_bytes())
                .is_err()
        );
    }
    for mode in 0..=4 {
        let profile = Profile::new(Memory::default());
        let data = json!({"setting":{}, "video":{"playRepeat":mode}});
        let id = inspect(&profile, Kind::Settings, data.to_string().as_bytes());
        let status = profile.command(Command::Commit { id }).unwrap();
        assert_eq!(status["preferences"]["playRepeat"], mode);
        let exported: Value =
            serde_json::from_slice(&profile.export(Kind::Settings).unwrap()).unwrap();
        assert_eq!(exported, data);
        let edit = |value| {
            profile.command(
                serde_json::from_value(json!({
                    "action":"setPreferences", "revision":status["revision"], "preferences":value
                }))
                .unwrap(),
            )
        };
        assert!(edit(json!({"playRepeat":5})).is_err());
        assert_eq!(
            edit(json!({"autoplay":false})).unwrap()["preferences"]["playRepeat"],
            mode
        );
        assert!(edit(json!({"playRepeat":0})).is_err());
    }
}

#[test]
fn danmaku_defaults_round_trip_as_flutter_settings_and_partial_edits_keep_other_fields() {
    let profile = Profile::new(Memory::default());
    let setting = json!({"enableShowDanmaku":false, "danmakuOpacity":0.65, "danmakuBlockType":[4,6],
        "fontWeight":0, "strokeWidth":0.0, "danmakuMassiveMode":true,
        "danmakuShowArea":0.5, "danmakuFontScaleFS":1.7, "danmakuLineHeight":1.6,
        "danmakuStatic2Scroll":true, "danmakuFixedV":true, "danmakuDuration":9.0, "danmakuWeight":4, "mergeDanmaku":true,
        "mergeDanmakuScale":false, "mergeDanmakuThreshold":12, "mergeDanmakuLogBase":3.5, "pipNoDanmaku":true});
    let backup = json!({"setting":setting, "video":{}});
    let id = inspect(&profile, Kind::Settings, backup.to_string().as_bytes());
    let status = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(status["preferences"]["danmakuBlockType"], json!([4, 6]));
    let exported: Value = serde_json::from_slice(&profile.export(Kind::Settings).unwrap()).unwrap();
    assert_eq!(exported, backup);
    let change = |value| {
        profile.command(
            serde_json::from_value(json!({"action":"setPreferences",
        "revision":status["revision"],"preferences":value}))
            .unwrap(),
        )
    };
    assert!(change(json!({"strokeWidth":5.1})).is_err());
    assert!(change(json!({"fontWeight":9})).is_err());
    assert!(change(json!({"danmakuFontScale":4.0})).is_err());
    assert!(change(json!({"danmakuBlockType":[3]})).is_err());
    assert!(change(json!({"mergeDanmakuThreshold":51})).is_err());
    assert!(change(json!({"mergeDanmakuLogBase":1.0})).is_err());
    assert!(change(json!({"danmakuWeight":12})).is_err());
    assert!(change(json!({"danmakuFontScaleFS":0.25})).is_err());
    assert!(change(json!({"danmakuLineHeight":3.1})).is_err());
    assert!(change(json!({"danmakuDuration":0.0})).is_err());
    let updated = change(json!({"enableShowDanmaku":true})).unwrap();
    assert_eq!(updated["preferences"]["fontWeight"], 0);
    assert_eq!(updated["preferences"]["strokeWidth"], 0.0);
    assert_eq!(updated["preferences"]["danmakuMassiveMode"], true);
    assert_eq!(updated["preferences"]["danmakuOpacity"], 0.65);
    assert_eq!(updated["preferences"]["enableShowDanmaku"], true);
    let bad = br#"{"setting":{"danmakuOpacity":1.1},"video":{}}"#;
    assert!(profile.inspect(Kind::Settings, bad).is_err());
}

#[test]
fn export_and_reimport_preserve_ids_roles_and_credentials() {
    let profile = Profile::new(Memory::default());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    assert_eq!(
        profile.command(Command::Status).unwrap()["accounts"],
        json!([])
    );
    let status = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(
        status["roles"],
        json!(["10001", "9007199254740999", "10001", "9007199254740999"])
    );

    let exported = profile.export(Kind::Accounts).unwrap();
    let document: Value = serde_json::from_slice(&exported).unwrap();
    assert!(
        document["10001"]["cookies"]
            .as_str()
            .unwrap()
            .starts_with("piliaurora:credential:v1:")
    );
    assert!(!String::from_utf8_lossy(&exported).contains("sample"));
    let restored = Profile::new(Memory::default());
    let id = inspect(&restored, Kind::Accounts, &exported);
    assert_eq!(
        restored.command(Command::Commit { id }).unwrap()["roles"],
        status["roles"]
    );
    assert_eq!(
        restored.account(Role::Video).unwrap().unwrap().csrf(),
        Some("sample-b")
    );
}

#[test]
fn failed_write_and_restart_preserve_both_snapshot_and_import_receipt() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    disk.0.lock().unwrap().fail = true;
    assert!(profile.command(Command::Commit { id }).is_err());
    assert_eq!(
        Profile::new(disk.clone()).command(Command::Status).unwrap()["accounts"],
        json!([])
    );
    disk.0.lock().unwrap().fail = false;
    profile.command(Command::Commit { id }).unwrap();
    let profile = Profile::new(disk);
    profile
        .command(Command::Assign {
            revision: 1,
            role: Role::Main,
            uid: None,
        })
        .unwrap();
    assert_eq!(
        profile.inspect(Kind::Accounts, LEGACY).unwrap(),
        json!({"alreadyImported": true})
    );
    assert!(profile.account(Role::Main).unwrap().is_none());
}

#[test]
fn invalid_backup_leaves_saved_values_and_clears_the_old_confirmation() {
    let profile = Profile::new(Memory::default());
    let valid =
        br#"{"setting":{"themeMode":2,"autoPlayEnable":false,"checkCooperativeAuthors":false},"video":{"playSpeedDefault":1.25}}"#;
    let id = inspect(&profile, Kind::Settings, valid);
    assert!(
        profile
            .inspect(Kind::Settings, br#"{"setting":{}}"#)
            .is_err()
    );
    assert!(profile.command(Command::Commit { id }).is_err());
    let id = inspect(&profile, Kind::Settings, valid);
    let status = profile.command(Command::Commit { id }).unwrap();
    assert_eq!(status["preferences"]["speed"], 1.25);
    assert_eq!(status["preferences"]["autoplay"], false);
    assert_eq!(status["preferences"]["checkCooperativeAuthors"], false);
    let exported: Value = serde_json::from_slice(&profile.export(Kind::Settings).unwrap()).unwrap();
    assert_eq!(exported["setting"]["checkCooperativeAuthors"], false);
    assert!(exported["setting"].get("filterBlockedAuthors").is_none());
    let invalid = br#"{"10001":{"cookies":"piliaurora:credential:v1:invalid"} }"#;
    assert!(profile.inspect(Kind::Accounts, invalid).is_err());
    let foreign = br#"{"10001":{"cookies":"piliaurora:credential:v2:invalid"} }"#;
    assert!(profile.inspect(Kind::Accounts, foreign).is_err());
    let swapped = br#"{"10001":{"cookies":{"DedeUserID":"2"}} }"#;
    assert!(profile.inspect(Kind::Accounts, swapped).is_err());
    assert_eq!(profile.command(Command::Status).unwrap(), status);
}

#[test]
fn changed_roles_invalidate_old_imports_and_old_edits() {
    let profile = Profile::new(Memory::default());
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    profile.command(Command::Commit { id }).unwrap();
    let stale = inspect(
        &profile,
        Kind::Settings,
        br#"{"setting":{},"video":{"playSpeedDefault":2}}"#,
    );
    let captured = profile.account(Role::Main).unwrap().unwrap();
    profile
        .command(Command::Assign {
            revision: 1,
            role: Role::Main,
            uid: Some("9007199254740999".into()),
        })
        .unwrap();
    assert!(profile.command(Command::Commit { id: stale }).is_err());
    assert!(
        profile
            .command(Command::Remove {
                revision: 1,
                uid: "10001".into()
            })
            .is_err()
    );
    assert_eq!(captured.uid(), "10001");
    assert_eq!(
        profile.account(Role::Main).unwrap().unwrap().uid(),
        "9007199254740999"
    );
}
