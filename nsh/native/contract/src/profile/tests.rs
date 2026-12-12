use std::sync::{Arc, Mutex};

use super::*;

#[derive(Default)]
struct Disk {
    bytes: Option<Vec<u8>>,
    fail: bool,
}

#[derive(Clone, Default)]
struct Memory(Arc<Mutex<Disk>>);

impl Storage for Memory {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>> {
        Ok(self.0.lock().unwrap().bytes.clone().map(Zeroizing::new))
    }

    fn replace(&self, plaintext: &[u8]) -> Result<()> {
        let mut disk = self.0.lock().unwrap();
        if disk.fail {
            return Err("disk full".into());
        }
        disk.bytes = Some(plaintext.to_vec());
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

pub(crate) fn sample_profile() -> Arc<Profile> {
    let profile = Arc::new(Profile::new(Memory::default()));
    let id = inspect(&profile, Kind::Accounts, LEGACY);
    profile.command(Command::Commit { id }).unwrap();
    profile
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
