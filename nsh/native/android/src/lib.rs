mod profile_host;

use std::{ffi::c_void, path::PathBuf, sync::OnceLock};

use jni::{
    JNIEnv,
    objects::{JClass, JString},
    sys::jstring,
};
use preview_contract::vod::{Catalog, MediaKind, USER_AGENT};
use serde_json::json;

static CATALOG: OnceLock<Catalog> = OnceLock::new();
static DOWNLOAD_DIRECTORY: OnceLock<PathBuf> = OnceLock::new();

fn catalog() -> &'static Catalog {
    CATALOG.get_or_init(|| {
        Catalog::with_profile(
            profile_host::profile().ok().cloned(),
            profile_host::DOWNLOADS.clone(),
            DOWNLOAD_DIRECTORY.get().cloned(),
        )
    })
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_MainActivity_setDownloadDirectory(
    mut env: JNIEnv<'_>,
    _class: JClass<'_>,
    directory: JString<'_>,
) {
    if let Ok(text) = env.get_string(&directory) {
        let text: String = text.into();
        let _ = DOWNLOAD_DIRECTORY.set(PathBuf::from(text));
    }
}

// The JVM resolves this static method by name. This call neither reads nor owns
// the JNI environment or class reference.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_MainActivity_negotiateVersion(
    _env: *mut c_void,
    _class: *mut c_void,
    requested: i32,
) -> i32 {
    u32::try_from(requested)
        .ok()
        .and_then(preview_contract::negotiate_version)
        .and_then(|version| i32::try_from(version).ok())
        .unwrap_or_default()
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_MainActivity_queryVod(
    mut env: JNIEnv<'_>,
    _class: JClass<'_>,
    request: JString<'_>,
) -> jstring {
    let result = env
        .get_string(&request)
        .map_err(|_| "读取视频请求失败".to_owned())
        .and_then(|text| {
            let text: String = text.into();
            serde_json::from_str(&text).map_err(|_| "视频请求格式无效".to_owned())
        })
        .and_then(|query| catalog().query(query));
    let response = match result {
        Ok(data) => json!({"data": data}),
        Err(error) => json!({"error": error}),
    };
    env.new_string(response.to_string())
        .map_or(std::ptr::null_mut(), JString::into_raw)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_MainActivity_takeVodPlan(
    env: JNIEnv<'_>,
    _class: JClass<'_>,
    ticket: i64,
) -> jstring {
    let Some(plan) = u32::try_from(ticket)
        .ok()
        .and_then(|ticket| catalog().take_plan(ticket))
    else {
        return std::ptr::null_mut();
    };
    let response = json!({
        "bvid": plan.bvid,
        "cid": plan.cid,
        "video": plan.video,
        "audio": plan.audio,
        "offline": plan.kind == MediaKind::Offline,
        "live": plan.kind == MediaKind::Live,
        "referer": plan.referer(),
        "userAgent": USER_AGENT
    });
    env.new_string(response.to_string())
        .map_or(std::ptr::null_mut(), JString::into_raw)
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_wallpap_piliauroranext_nshpreview_FixturePlayer_danmaku(
    mut env: JNIEnv<'_>,
    _class: JClass<'_>,
    cid: JString<'_>,
    segment: i32,
    options: JString<'_>,
) -> jstring {
    let preferences = env
        .get_string(&options)
        .ok()
        .and_then(|text| {
            let json: String = text.into();
            serde_json::from_str::<preview_contract::profile::DanmakuPreferences>(&json).ok()
        })
        .unwrap_or_default();
    let entries = env
        .get_string(&cid)
        .ok()
        .and_then(|text| {
            let text: String = text.into();
            catalog()
                .danmaku(&text, u32::try_from(segment).ok()?, &preferences)
                .ok()
        })
        .unwrap_or_default();
    let data = serde_json::to_string(&entries).unwrap_or_else(|_| "[]".into());
    env.new_string(data)
        .map_or(std::ptr::null_mut(), JString::into_raw)
}
