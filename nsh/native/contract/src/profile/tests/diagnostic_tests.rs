use super::*;
use crate::profile::diagnostics::{Category, Counters, PlayerEvent};
use crate::vod::{Catalog, Query};

fn edit(profile: &Profile, edit: Value) -> Result<Value> {
    let command = serde_json::from_value(json!({ "action": "diagnostics", "edit": edit }))
        .map_err(|_| "invalid edit")?;
    profile.command(command)
}

fn read(profile: &Profile) -> Value {
    edit(profile, Value::Null).unwrap()
}

#[test]
fn real_queries_and_player_transitions_export_only_bounded_metadata() {
    let disk = Memory::default();
    let profile = Arc::new(Profile::new(disk.clone()));
    let catalog = Catalog::with_profile(Some(profile.clone()), Arc::default(), None);
    let initial = read(&profile);
    assert_eq!(initial["runtime"], "warning");
    assert_eq!(initial["player"], "info");
    profile.command(Command::Status).unwrap();
    profile.diagnostics.player(PlayerEvent::Buffering);
    assert!(
        catalog
            .query(Query::OfflineMedia {
                id: "private/file.mp4".into()
            })
            .is_err()
    );
    profile.diagnostics.completed(
        Category::Search,
        Instant::now(),
        &Err("private query".into()),
    );
    profile.diagnostics.completed(
        Category::Discovery,
        Instant::now(),
        &Err("请求失败（HTTP 412）".into()),
    );
    profile
        .command(
            serde_json::from_value(json!({
                "action": "playerEvent", "event": "playing", "source": "private-media-url"
            }))
            .unwrap(),
        )
        .unwrap();
    let bytes = profile.export(Kind::Diagnostics).unwrap();
    assert!(!std::str::from_utf8(&bytes).unwrap().contains("private"));
    let exported: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(exported, read(&profile));
    let records = exported["records"].as_array().unwrap();
    assert_eq!(records.len(), 4);
    assert_eq!(records[0]["outcome"]["playback"], "playing");
    assert_eq!(records[1]["outcome"]["http"], 412);
    assert_eq!(records[2]["outcome"], "failure");
    assert_eq!(records[3]["category"], "offline");
    assert_eq!(records[3]["channel"], "player");
    assert_eq!(records[3]["level"], "error");
    assert!(profile.inspect(Kind::Diagnostics, &bytes).is_err());
    assert_eq!(read(&Profile::new(disk)), exported);
}

#[test]
fn failed_changes_keep_confirmed_levels_and_clear_discards_late_results() {
    let disk = Memory::default();
    let profile = Profile::new(disk.clone());
    let set = |channel: &str, level: &str| {
        edit(
            &profile,
            json!({
                "kind":"level", "channel":channel, "level":level
            }),
        )
    };
    set("runtime", "trace").unwrap();
    set("player", "off").unwrap();
    profile.diagnostics.player(PlayerEvent::Failed);
    profile.command(Command::Status).unwrap();
    let before = read(&profile);
    assert_eq!(before["records"].as_array().unwrap().len(), 1);
    assert_eq!(before["records"][0]["category"], "profile");
    disk.0.lock().unwrap().fail = true;
    assert!(set("runtime", "off").is_err());
    assert!(edit(&profile, json!({"kind":"clear"})).is_err());
    assert_eq!(read(&profile), before);
    profile.command(Command::Status).unwrap();
    assert_eq!(read(&profile)["storageError"], true);
    disk.0.lock().unwrap().fail = false;
    let start = Instant::now() - Duration::from_secs(1);
    let cleared = edit(&profile, json!({"kind":"clear"})).unwrap();
    profile
        .diagnostics
        .completed(Category::Search, start, &Err("late".into()));
    assert_eq!(cleared["records"], json!([]));
    assert_eq!(read(&profile), cleared);
    assert_eq!(read(&Profile::new(disk)), cleared);
    assert_eq!(cleared["player"], "off");
    assert_eq!(cleared["runtime"], "trace");
    assert_eq!(cleared["storageError"], false);
}

#[test]
fn a_damaged_journal_is_reset_independently_of_the_account() {
    let disk = Memory::default();
    disk.replace(Document::Diagnostics, b"damaged").unwrap();
    let profile = Profile::new(disk.clone());
    let pending = inspect(&profile, Kind::Accounts, LEGACY);
    assert!(edit(&profile, Value::Null).is_err());
    assert!(profile.export(Kind::Diagnostics).is_err());
    assert!(profile.inspect(Kind::Diagnostics, b"{}").is_err());
    edit(&profile, json!({"kind":"clear"})).unwrap();
    let status = profile.command(Command::Commit { id: pending }).unwrap();
    assert_eq!(status["roles"][0], "10001");
    for _ in 0..205 {
        profile.diagnostics.player(PlayerEvent::Playing);
    }
    profile.diagnostics.player(PlayerEvent::Ended);
    let latest = read(&profile);
    assert_eq!(latest["records"].as_array().unwrap().len(), 200);
    assert_eq!(latest["records"][0]["outcome"]["playback"], "ended");
    assert_eq!(read(&Profile::new(disk)), latest);
}

#[test]
fn performance_sampling_is_opt_in_session_only_and_clear_stops_it() {
    let disk = Memory::default();
    let profile = Profile::with_sampler(disk.clone(), |_| {
        Some(Counters {
            cpu_ms: 100,
            resident_bytes: 4096,
        })
    });
    let start = |interval| {
        edit(
            &profile,
            json!({"kind":"performance","enabled":true,"interval":interval}),
        )
    };
    assert!(start(0).is_err());
    assert_eq!(start(250).unwrap()["tracing"], true);
    let deadline = Instant::now() + Duration::from_secs(5);
    let sample = loop {
        std::thread::sleep(Duration::from_millis(50));
        let current = read(&profile);
        if !current["samples"][0].is_null() {
            break current["samples"][0].clone();
        }
        assert!(Instant::now() < deadline);
    };
    assert_eq!(sample["residentBytes"], 4096);
    assert_eq!(sample["cpuPercent"], 0.0);
    let reopened = read(&Profile::new(disk));
    assert_eq!(reopened["tracing"], false);
    assert_eq!(reopened["samples"][0], sample);
    assert_eq!(reopened["interval"], 250);
    let cleared = edit(&profile, json!({"kind":"clear"})).unwrap();
    assert_eq!(cleared["tracing"], false);
    assert_eq!(cleared["samples"], json!([]));
}
