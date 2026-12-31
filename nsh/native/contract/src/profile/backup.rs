use std::{
    collections::BTreeMap,
    sync::{Arc, LazyLock},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use zeroize::Zeroizing;

use super::{Credentials, Preferences, Result, Roles, valid_uid};

const PREFIX: &str = "piliaurora:credential:";
const V1: &str = "piliaurora:credential:v1:";
static PORTABLE_KEY: LazyLock<LessSafeKey> = LazyLock::new(|| {
    let encoded = include_bytes!(concat!(env!("OUT_DIR"), "/flutter-v1.b64"));
    let key = Zeroizing::new(STANDARD.decode(encoded).expect("Flutter v1 key encoding"));
    LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &key).expect("Flutter v1 key length"))
});

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Accounts,
    Settings,
    Replies(u32),
    Diagnostics,
}

impl Kind {
    pub fn filename(self) -> &'static str {
        match self {
            Self::Accounts => "piliaurora-accounts.json",
            Self::Settings => "piliaurora-settings.json",
            Self::Replies(_) => "reply.json",
            Self::Diagnostics => "piliaurora-diagnostics.json",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Summary {
    pub imported: usize,
    pub skipped: usize,
    pub assigned: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub search_suggestion: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub record_search_history: Option<bool>,
}

pub(super) enum Backup {
    Replies {
        revision: u32,
        rows: BTreeMap<String, Value>,
        skipped: usize,
    },
    Accounts {
        accounts: BTreeMap<String, Arc<Credentials>>,
        roles: Roles,
    },
    Settings {
        preferences: Box<Preferences>,
        skipped: usize,
    },
}

impl Backup {
    pub fn decode(kind: Kind, bytes: &[u8], snapshot: &super::Snapshot) -> Result<Self> {
        let document: Value =
            serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes))
                .map_err(|_| "备份必须是有效的 JSON 文件")?;
        let object = || document.as_object().ok_or("备份必须是 JSON 对象");
        match kind {
            Kind::Diagnostics => Err("诊断记录仅支持导出".into()),
            Kind::Accounts => Self::accounts(object()?),
            Kind::Settings => Self::settings(object()?),
            Kind::Replies(revision) => super::saved_replies::decode(
                snapshot,
                revision,
                document.as_array().ok_or("评论记录必须是 JSON 数组")?,
            ),
        }
    }

    fn accounts(document: &Map<String, Value>) -> Result<Self> {
        if document.len() > 64 {
            return Err("账号备份最多支持 64 个账号".into());
        }
        let mut accounts = BTreeMap::new();
        let mut roles = Roles::default();
        for (uid, entry) in document {
            if !valid_uid(uid) {
                return Err("账号备份包含无效的 UID".into());
            }
            let entry = entry.as_object().ok_or("账号记录格式无效")?;
            let cookies = match entry.get("cookies") {
                Some(Value::Object(cookies)) => {
                    serde_json::from_value(Value::Object(cookies.clone()))
                }
                Some(Value::String(encoded)) => {
                    let decoded = Zeroizing::new(decrypt(encoded)?);
                    serde_json::from_str(&decoded)
                }
                _ => return Err("账号备份缺少 Cookie".into()),
            }
            .map_err(|_| "账号 Cookie 格式无效")?;
            let credentials = Credentials::new(
                uid,
                cookies,
                optional_secret(entry.get("accessKey"))?,
                optional_secret(entry.get("refresh"))?,
            )?;
            match entry.get("type") {
                None | Some(Value::Null) => {}
                Some(Value::Array(types)) => {
                    for role in types {
                        let index = role
                            .as_u64()
                            .filter(|value| *value < 4)
                            .ok_or("账号用途无效")?;
                        let owner = &mut roles.0[index as usize];
                        match owner {
                            Some(existing) if existing != uid => {
                                return Err("一个用途对应了多个账号".into());
                            }
                            _ => *owner = Some(uid.clone()),
                        }
                    }
                }
                _ => return Err("账号用途格式无效".into()),
            }
            accounts.insert(uid.clone(), Arc::new(credentials));
        }
        Ok(Self::Accounts { accounts, roles })
    }

    fn settings(document: &Map<String, Value>) -> Result<Self> {
        let setting = document
            .get("setting")
            .and_then(Value::as_object)
            .ok_or("设置备份缺少 setting 分区")?;
        let video = document
            .get("video")
            .and_then(Value::as_object)
            .ok_or("设置备份缺少 video 分区")?;
        if let Some(password) = setting.get("webdavPassword") {
            let decoded = Zeroizing::new(decrypt(password.as_str().ok_or("WebDAV 密码格式无效")?)?);
            drop(decoded);
        }
        let mut preferences = Preferences {
            controls: super::ControlPreferences::deserialize(&document["setting"])
                .map_err(|_| "播放器控件设置格式无效")?,
            danmaku: super::DanmakuPreferences::deserialize(&document["setting"])
                .map_err(|_| "弹幕设置格式无效")?,
            display_mode: setting
                .get("displayMode")
                .map(|value| value.as_str().map(str::to_owned).ok_or("屏幕帧率格式无效"))
                .transpose()?,
            ..Default::default()
        };
        // Flutter ignores stale enum indices and keeps the first occurrence of each tab.
        for (key, target, limit) in [
            ("tabBarSort", &mut preferences.tab_bar_sort, 6),
            ("navBarSort", &mut preferences.nav_bar_sort, 3),
        ] {
            if let Some(value) = setting.get(key) {
                let mut order = Vec::new();
                for item in value.as_array().ok_or("导航顺序格式无效")? {
                    if let Ok(index) = u8::deserialize(item)
                        && index < limit
                        && !order.contains(&index)
                    {
                        order.push(index);
                    }
                }
                *target = Some(order);
            }
        }
        for (key, target) in [
            ("directExitOnBack", &mut preferences.direct_exit_on_back),
            ("useSideBar", &mut preferences.use_side_bar),
            ("optTabletNav", &mut preferences.opt_tablet_nav),
            ("enableMYBar", &mut preferences.enable_my_bar),
            ("floatingNavBar", &mut preferences.floating_nav_bar),
            ("dynamicColor", &mut preferences.dynamic_color),
            ("isPureBlackTheme", &mut preferences.is_pure_black_theme),
            ("showHotRcmd", &mut preferences.show_hot_rcmd),
            ("autoPlayEnable", &mut preferences.autoplay),
            ("continuePlayingPart", &mut preferences.resume_part),
            (
                "recordSearchHistory",
                &mut preferences.record_search_history,
            ),
            ("searchSuggestion", &mut preferences.search_suggestion),
            ("saveReply", &mut preferences.save_reply),
            ("enableHotKey", &mut preferences.enable_hot_key),
            ("enableSearchRcmd", &mut preferences.enable_search_rcmd),
            (
                "hideInvalidSubscriptionVideos",
                &mut preferences.hide_invalid_subscription_videos,
            ),
            (
                "filterBlockedAuthors",
                &mut preferences.filter_blocked_authors,
            ),
            (
                "checkCooperativeAuthors",
                &mut preferences.check_cooperative_authors,
            ),
        ] {
            if let Some(value) = setting.get(key) {
                *target = Some(
                    value
                        .as_bool()
                        .ok_or_else(|| format!("设置项 {key} 格式无效"))?,
                );
            }
        }
        for (key, target) in [
            ("customColor", &mut preferences.custom_color),
            ("customThemeSlot", &mut preferences.custom_theme_slot),
        ] {
            if let Some(value) = setting.get(key) {
                *target = Some(value.as_i64().ok_or("主题颜色格式无效")?);
            }
        }
        for (key, target) in [
            ("recommendCardWidth", &mut preferences.recommend_card_width),
            ("smallCardWidth", &mut preferences.small_card_width),
        ] {
            if let Some(value) = setting.get(key) {
                *target = Some(value.as_f64().ok_or("列表宽度格式无效")?);
            }
        }
        for (partition, key, target, message) in [
            (
                setting,
                "followOrderType",
                &mut preferences.follow_order_type,
                "关注排序无效",
            ),
            (
                setting,
                "defaultHomePage",
                &mut preferences.default_home_page,
                "默认启动页无效",
            ),
            (
                setting,
                "themeMode",
                &mut preferences.theme_mode,
                "主题模式无效",
            ),
            (
                video,
                "playRepeat",
                &mut preferences.play_repeat,
                "播放顺序无效",
            ),
            (
                video,
                "cacheVideoFit",
                &mut preferences.cache_video_fit,
                "画面比例无效",
            ),
        ] {
            if let Some(value) = partition.get(key) {
                *target = Some(u8::deserialize(value).map_err(|_| message)?);
            }
        }
        for (key, target) in [
            ("playSpeedDefault", &mut preferences.speed),
            (
                "longPressSpeedDefault",
                &mut preferences.long_press_speed_default,
            ),
        ] {
            if let Some(value) = video.get(key) {
                *target = Some(value.as_f64().ok_or("播放倍速格式无效")?);
            }
        }
        if let Some(value) = video.get("speedsList") {
            preferences.speeds_list =
                Some(Vec::<f64>::deserialize(value).map_err(|_| "倍速列表格式无效")?);
        }
        preferences.validate()?;
        let skipped = setting.len() + video.len() - preferences.count();
        Ok(Self::Settings {
            preferences: Box::new(preferences),
            skipped,
        })
    }
}

pub(super) fn export_accounts(
    accounts: &BTreeMap<String, Arc<Credentials>>,
    roles: &Roles,
) -> Result<Value> {
    let mut document = Map::new();
    for (uid, account) in accounts {
        let cookies = Zeroizing::new(
            serde_json::to_string(&account.cookies).map_err(|_| "无法编码账号备份")?,
        );
        let types: Vec<_> = roles
            .0
            .iter()
            .enumerate()
            .filter_map(|(index, owner)| (owner.as_ref() == Some(uid)).then_some(index))
            .collect();
        document.insert(
            uid.clone(),
            json!({
                "cookies": encrypt(&cookies)?,
                "accessKey": account.access_key.as_deref().map(encrypt).transpose()?,
                "refresh": account.refresh.as_deref().map(encrypt).transpose()?,
                "type": types,
            }),
        );
    }
    Ok(Value::Object(document))
}

pub(super) fn export_settings(preferences: &Preferences) -> Value {
    let mut setting = preferences.danmaku.values();
    setting.extend(preferences.controls.values());
    // Flutter's SettingBoxKey.subtitleBgOpacity uses this spelling on disk.
    if let Some(opacity) = setting.remove("subtitleBgOpacity") {
        setting.insert("subtitleBgOpaticy".into(), opacity);
    }
    let mut video = Map::new();
    if let Some(index) = preferences.follow_order_type {
        setting.insert("followOrderType".into(), json!(index));
    }
    if let Some(order) = &preferences.nav_bar_sort {
        setting.insert("navBarSort".into(), json!(order));
    }
    if let Some(order) = &preferences.tab_bar_sort {
        setting.insert("tabBarSort".into(), json!(order));
    }
    if let Some(index) = preferences.default_home_page {
        setting.insert("defaultHomePage".into(), json!(index));
    }
    if let Some(mode) = preferences.theme_mode {
        setting.insert("themeMode".into(), json!(mode));
    }
    if let Some(mode) = &preferences.display_mode {
        setting.insert("displayMode".into(), json!(mode));
    }
    for (key, color) in [
        ("customColor", preferences.custom_color),
        ("customThemeSlot", preferences.custom_theme_slot),
    ] {
        if let Some(value) = color {
            setting.insert(key.into(), json!(value));
        }
    }
    for (key, width) in [
        ("recommendCardWidth", preferences.recommend_card_width),
        ("smallCardWidth", preferences.small_card_width),
    ] {
        if let Some(value) = width {
            setting.insert(key.into(), json!(value));
        }
    }
    for (key, value) in [
        ("dynamicColor", preferences.dynamic_color),
        ("directExitOnBack", preferences.direct_exit_on_back),
        ("useSideBar", preferences.use_side_bar),
        ("optTabletNav", preferences.opt_tablet_nav),
        ("enableMYBar", preferences.enable_my_bar),
        ("floatingNavBar", preferences.floating_nav_bar),
        ("isPureBlackTheme", preferences.is_pure_black_theme),
        ("showHotRcmd", preferences.show_hot_rcmd),
        ("autoPlayEnable", preferences.autoplay),
        ("continuePlayingPart", preferences.resume_part),
        ("recordSearchHistory", preferences.record_search_history),
        ("saveReply", preferences.save_reply),
        ("searchSuggestion", preferences.search_suggestion),
        ("enableHotKey", preferences.enable_hot_key),
        ("enableSearchRcmd", preferences.enable_search_rcmd),
        (
            "hideInvalidSubscriptionVideos",
            preferences.hide_invalid_subscription_videos,
        ),
        ("filterBlockedAuthors", preferences.filter_blocked_authors),
        (
            "checkCooperativeAuthors",
            preferences.check_cooperative_authors,
        ),
    ] {
        if let Some(value) = value {
            setting.insert(key.into(), json!(value));
        }
    }
    if let Some(mode) = preferences.cache_video_fit {
        video.insert("cacheVideoFit".into(), json!(mode));
    }
    if let Some(mode) = preferences.play_repeat {
        video.insert("playRepeat".into(), json!(mode));
    }
    if let Some(speed) = preferences.speed {
        video.insert("playSpeedDefault".into(), json!(speed));
    }
    if let Some(speed) = preferences.long_press_speed_default {
        video.insert("longPressSpeedDefault".into(), json!(speed));
    }
    if let Some(speeds) = &preferences.speeds_list {
        video.insert("speedsList".into(), json!(speeds));
    }
    json!({ "setting": setting, "video": video })
}

fn optional_secret(value: Option<&Value>) -> Result<Option<String>> {
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value)) => decrypt(value).map(Some),
        _ => Err("账号凭证格式无效".into()),
    }
}

fn decrypt(value: &str) -> Result<String> {
    if !value.starts_with(PREFIX) {
        return Ok(value.to_owned());
    }
    let encoded = value.strip_prefix(V1).ok_or("不支持的凭证密文版本")?;
    let invalid = "凭证密文损坏或版本不兼容";
    let mut bytes = Zeroizing::new(STANDARD.decode(encoded).map_err(|_| invalid)?);
    let nonce: [u8; NONCE_LEN] = bytes
        .get(..NONCE_LEN)
        .ok_or(invalid)?
        .try_into()
        .map_err(|_| invalid)?;
    let plain = PORTABLE_KEY
        .open_in_place(
            Nonce::assume_unique_for_key(nonce),
            Aad::empty(),
            &mut bytes[NONCE_LEN..],
        )
        .map_err(|_| invalid)?;
    Ok(std::str::from_utf8(plain).map_err(|_| invalid)?.to_owned())
}

fn encrypt(value: &str) -> Result<String> {
    if value.is_empty() {
        return Ok(String::new());
    }
    let invalid = "无法加密账号备份";
    let mut nonce = [0; NONCE_LEN];
    SystemRandom::new().fill(&mut nonce).map_err(|_| invalid)?;
    let mut cipher = Zeroizing::new(value.as_bytes().to_vec());
    let tag = PORTABLE_KEY
        .seal_in_place_separate_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::empty(),
            &mut cipher,
        )
        .map_err(|_| invalid)?;
    let mut bytes = Vec::with_capacity(nonce.len() + cipher.len() + tag.as_ref().len());
    bytes.extend_from_slice(&nonce);
    bytes.extend_from_slice(&cipher);
    bytes.extend_from_slice(tag.as_ref());
    Ok(format!("{V1}{}", STANDARD.encode(bytes)))
}
