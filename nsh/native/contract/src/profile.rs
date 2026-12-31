mod auth;
mod backup;
mod controls;
mod danmaku;
pub mod diagnostics;
pub use danmaku::DanmakuPreferences;
mod saved_replies;
mod search_history;
mod subscription_media;

pub use search_history::HistoryEdit;

use std::{
    collections::{BTreeMap, BTreeSet},
    io::Read,
    sync::{Arc, LazyLock, Mutex},
    time::{Duration, Instant},
};

pub use backup::Kind;
use backup::{Backup, Summary, export_accounts, export_settings};
use controls::ControlPreferences;
use ring::digest::{SHA256, digest};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use zeroize::{Zeroize, Zeroizing};

pub const BACKUP_LIMIT: usize = 2 * 1024 * 1024;
const PROFILE_VERSION: u8 = 1;
const ACCOUNT_LIMIT: usize = 64;
const IMPORT_TIMEOUT: Duration = Duration::from_secs(300);

pub type Result<T> = std::result::Result<T, String>;

pub enum Document {
    Profile,
    SearchHistory,
    SubscriptionMedia,
    SavedReplies,
    Diagnostics,
}

pub trait Storage: Send + Sync {
    fn read(&self, document: Document) -> Result<Option<Zeroizing<Vec<u8>>>>;
    fn replace(&self, document: Document, plaintext: &[u8]) -> Result<()>;
}

pub fn read_backup(reader: impl Read) -> Result<Zeroizing<Vec<u8>>> {
    let mut bytes = Zeroizing::new(Vec::new());
    reader
        .take(BACKUP_LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "无法读取备份文件")?;
    if bytes.len() > BACKUP_LIMIT {
        return Err("备份文件超过 2 MiB".into());
    }
    Ok(bytes)
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Main,
    Heartbeat,
    Recommend,
    Video,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Roles([Option<String>; 4]);

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    pub tab_bar_sort: Option<Vec<u8>>,
    pub nav_bar_sort: Option<Vec<u8>>,
    pub default_home_page: Option<u8>,
    pub follow_order_type: Option<u8>,
    pub direct_exit_on_back: Option<bool>,
    pub use_side_bar: Option<bool>,
    pub opt_tablet_nav: Option<bool>,
    #[serde(rename = "enableMYBar")]
    pub enable_my_bar: Option<bool>,
    pub floating_nav_bar: Option<bool>,
    #[serde(flatten)]
    pub controls: ControlPreferences,
    #[serde(flatten)]
    pub danmaku: DanmakuPreferences,
    // Flutter's ThemeType.index: light, dark, system.
    pub theme_mode: Option<u8>,
    pub display_mode: Option<String>,
    pub dynamic_color: Option<bool>,
    pub custom_color: Option<i64>,
    pub custom_theme_slot: Option<i64>,
    pub is_pure_black_theme: Option<bool>,
    pub recommend_card_width: Option<f64>,
    pub small_card_width: Option<f64>,
    pub show_hot_rcmd: Option<bool>,
    pub autoplay: Option<bool>,
    pub resume_part: Option<bool>,
    pub speed: Option<f64>,
    pub long_press_speed_default: Option<f64>,
    pub speeds_list: Option<Vec<f64>>,
    // Flutter persists PlayRepeat.index in the video partition.
    pub play_repeat: Option<u8>,
    pub cache_video_fit: Option<u8>,
    pub filter_blocked_authors: Option<bool>,
    pub hide_invalid_subscription_videos: Option<bool>,
    pub check_cooperative_authors: Option<bool>,
    pub record_search_history: Option<bool>,
    pub save_reply: Option<bool>,
    pub search_suggestion: Option<bool>,
    pub enable_hot_key: Option<bool>,
    pub enable_search_rcmd: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BarOrder {
    TabBarSort,
    NavBarSort,
}

impl Preferences {
    fn validate(&self) -> Result<()> {
        self.danmaku.validate()?;
        self.controls.validate()?;
        if self.follow_order_type.is_some_and(|index| index > 1) {
            return Err("关注排序无效".into());
        }
        if self.default_home_page.is_some_and(|index| index >= 3) {
            return Err("默认启动页无效".into());
        }
        for (order, limit) in [(&self.tab_bar_sort, 6), (&self.nav_bar_sort, 3)] {
            if let Some(order) = order
                && order
                    .iter()
                    .enumerate()
                    .any(|(position, id)| *id >= limit || order[..position].contains(id))
            {
                return Err("导航顺序无效".into());
            }
        }
        if self.theme_mode.is_some_and(|mode| mode > 2) {
            return Err("主题模式无效".into());
        }
        // Flutter stores DisplayMode.toString(). Hardware support is checked on Android.
        if let Some(mode) = &self.display_mode {
            static MODE: LazyLock<regex::Regex> = LazyLock::new(|| {
                regex::Regex::new(
                    r"^#[1-9][0-9]{0,9} [1-9][0-9]{0,9}x[1-9][0-9]{0,9} @ [1-9][0-9]{0,9}Hz$",
                )
                .unwrap()
            });
            if mode != "#0 0x0 @ 0Hz" && !MODE.is_match(mode) {
                return Err("屏幕帧率格式无效".into());
            }
        }
        for width in [self.recommend_card_width, self.small_card_width]
            .into_iter()
            .flatten()
        {
            if !(150.0..=500.0).contains(&width) {
                return Err("列表宽度超出 150–500 dp 的范围".into());
            }
        }
        // Legacy signed ARGB and Flutter's unsigned Color.toARGB32() share the same bits.
        for color in [self.custom_color, self.custom_theme_slot]
            .into_iter()
            .flatten()
        {
            if !(i64::from(i32::MIN)..=i64::from(u32::MAX)).contains(&color) {
                return Err("主题颜色无效".into());
            }
        }
        if self.cache_video_fit.is_some_and(|mode| mode > 8) {
            return Err("画面比例无效".into());
        }
        if self.play_repeat.is_some_and(|mode| mode > 4) {
            return Err("播放顺序无效".into());
        }
        for (name, speed) in [
            ("默认播放", self.speed),
            ("长按", self.long_press_speed_default),
        ] {
            if speed.is_some_and(|value| !(0.25..=4.0).contains(&value)) {
                return Err(format!("{name}倍速超出 0.25–4 的范围"));
            }
        }
        if let Some(speeds) = &self.speeds_list {
            // Both the settings page and the player render every preset.
            if speeds.len() > 128 || !speeds.contains(&1.0) {
                return Err("倍速列表须包含 1×，最多支持 128 项".into());
            }
            if speeds.iter().any(|speed| !(0.25..=4.0).contains(speed))
                || speeds.windows(2).any(|pair| pair[0] >= pair[1])
            {
                return Err("倍速应在 0.25–4 之间，按升序排列且不重复".into());
            }
        }
        Ok(())
    }

    fn count(&self) -> usize {
        [
            self.theme_mode.is_some(),
            self.tab_bar_sort.is_some(),
            self.nav_bar_sort.is_some(),
            self.default_home_page.is_some(),
            self.follow_order_type.is_some(),
            self.direct_exit_on_back.is_some(),
            self.use_side_bar.is_some(),
            self.opt_tablet_nav.is_some(),
            self.enable_my_bar.is_some(),
            self.floating_nav_bar.is_some(),
            self.display_mode.is_some(),
            self.dynamic_color.is_some(),
            self.custom_color.is_some(),
            self.custom_theme_slot.is_some(),
            self.is_pure_black_theme.is_some(),
            self.recommend_card_width.is_some(),
            self.small_card_width.is_some(),
            self.show_hot_rcmd.is_some(),
            self.autoplay.is_some(),
            self.resume_part.is_some(),
            self.speed.is_some(),
            self.long_press_speed_default.is_some(),
            self.speeds_list.is_some(),
            self.play_repeat.is_some(),
            self.cache_video_fit.is_some(),
            self.filter_blocked_authors.is_some(),
            self.hide_invalid_subscription_videos.is_some(),
            self.check_cooperative_authors.is_some(),
            self.record_search_history.is_some(),
            self.save_reply.is_some(),
            self.search_suggestion.is_some(),
            self.enable_hot_key.is_some(),
            self.enable_search_rcmd.is_some(),
        ]
        .into_iter()
        .filter(|defined| *defined)
        .count()
            + self.danmaku.values().len()
            + self.controls.values().len()
    }

    fn apply_edit(&mut self, mut edit: Self) {
        // Match ThemePreferences.saveColor without synthesizing keys on backup import.
        if let Some(selection) = edit.custom_color {
            let is_custom = |value: &i64| !(0..19).contains(value);
            let slot = if is_custom(&selection) {
                Some(selection)
            } else {
                self.custom_color.filter(is_custom)
            };
            edit.custom_theme_slot = edit.custom_theme_slot.or(slot);
        }
        self.merge(edit);
    }

    fn merge(&mut self, imported: Self) {
        self.controls.merge(imported.controls);
        if imported.tab_bar_sort.is_some() {
            self.tab_bar_sort = imported.tab_bar_sort;
        }
        if imported.nav_bar_sort.is_some() {
            self.nav_bar_sort = imported.nav_bar_sort;
        }
        self.default_home_page = imported.default_home_page.or(self.default_home_page);
        self.follow_order_type = imported.follow_order_type.or(self.follow_order_type);
        self.direct_exit_on_back = imported.direct_exit_on_back.or(self.direct_exit_on_back);
        self.use_side_bar = imported.use_side_bar.or(self.use_side_bar);
        self.opt_tablet_nav = imported.opt_tablet_nav.or(self.opt_tablet_nav);
        self.enable_my_bar = imported.enable_my_bar.or(self.enable_my_bar);
        self.floating_nav_bar = imported.floating_nav_bar.or(self.floating_nav_bar);
        self.danmaku.merge(imported.danmaku);
        self.theme_mode = imported.theme_mode.or(self.theme_mode);
        if imported.display_mode.is_some() {
            self.display_mode = imported.display_mode;
        }
        self.dynamic_color = imported.dynamic_color.or(self.dynamic_color);
        self.custom_color = imported.custom_color.or(self.custom_color);
        self.custom_theme_slot = imported.custom_theme_slot.or(self.custom_theme_slot);
        self.is_pure_black_theme = imported.is_pure_black_theme.or(self.is_pure_black_theme);
        self.recommend_card_width = imported.recommend_card_width.or(self.recommend_card_width);
        self.small_card_width = imported.small_card_width.or(self.small_card_width);
        self.show_hot_rcmd = imported.show_hot_rcmd.or(self.show_hot_rcmd);
        self.autoplay = imported.autoplay.or(self.autoplay);
        self.resume_part = imported.resume_part.or(self.resume_part);
        self.speed = imported.speed.or(self.speed);
        self.long_press_speed_default = imported
            .long_press_speed_default
            .or(self.long_press_speed_default);
        if let Some(speeds) = imported.speeds_list {
            self.speeds_list = Some(speeds);
        }
        self.play_repeat = imported.play_repeat.or(self.play_repeat);
        self.cache_video_fit = imported.cache_video_fit.or(self.cache_video_fit);
        self.record_search_history = imported
            .record_search_history
            .or(self.record_search_history);
        self.save_reply = imported.save_reply.or(self.save_reply);
        self.search_suggestion = imported.search_suggestion.or(self.search_suggestion);
        self.enable_hot_key = imported.enable_hot_key.or(self.enable_hot_key);
        self.enable_search_rcmd = imported.enable_search_rcmd.or(self.enable_search_rcmd);
        self.hide_invalid_subscription_videos = imported
            .hide_invalid_subscription_videos
            .or(self.hide_invalid_subscription_videos);
        self.filter_blocked_authors = imported
            .filter_blocked_authors
            .or(self.filter_blocked_authors);
        self.check_cooperative_authors = imported
            .check_cooperative_authors
            .or(self.check_cooperative_authors);
    }
}

#[derive(Deserialize, Serialize)]
pub struct Credentials {
    uid: String,
    cookies: BTreeMap<String, String>,
    access_key: Option<String>,
    refresh: Option<String>,
}

impl Credentials {
    fn new(
        uid: &str,
        cookies: BTreeMap<String, String>,
        access_key: Option<String>,
        refresh: Option<String>,
    ) -> Result<Self> {
        let account = Self {
            uid: uid.into(),
            cookies,
            access_key,
            refresh,
        };
        account.validate()?;
        Ok(account)
    }

    fn validate(&self) -> Result<()> {
        if !valid_uid(&self.uid)
            || self.cookies.get("DedeUserID") != Some(&self.uid)
            || self.cookies.len() > 64
            || self
                .cookies
                .iter()
                .any(|(name, value)| !valid_cookie(name, value))
            || self
                .cookies
                .iter()
                .map(|(name, value)| name.len() + value.len() + 3)
                .sum::<usize>()
                > 8192
            || [&self.access_key, &self.refresh].iter().any(|secret| {
                secret
                    .as_deref()
                    .is_some_and(|value| value.len() > 4096 || value.chars().any(char::is_control))
            })
        {
            return Err("账号 UID 或凭证内容无效".into());
        }
        Ok(())
    }

    pub fn uid(&self) -> &str {
        &self.uid
    }

    pub fn cookie_header(&self) -> Zeroizing<String> {
        let mut header = Zeroizing::new(String::new());
        for (name, value) in &self.cookies {
            if !header.is_empty() {
                header.push_str("; ");
            }
            header.push_str(name);
            header.push('=');
            header.push_str(value);
        }
        header
    }

    pub fn csrf(&self) -> Option<&str> {
        self.cookies
            .get("bili_jct")
            .map(String::as_str)
            .filter(|value| !value.is_empty())
    }
}

impl Drop for Credentials {
    fn drop(&mut self) {
        for value in self.cookies.values_mut() {
            value.zeroize();
        }
        self.access_key.zeroize();
        self.refresh.zeroize();
    }
}

fn valid_cookie(name: &str, value: &str) -> bool {
    !name.is_empty()
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&byte))
        && value.bytes().all(|byte| {
            (name == "SESSDATA" && byte == b',')
                || matches!(byte, 0x21 | 0x23..=0x2b | 0x2d..=0x3a | 0x3c..=0x5b | 0x5d..=0x7e)
        })
}

pub(crate) fn valid_uid(value: &str) -> bool {
    !value.starts_with('0')
        && value.bytes().all(|byte| byte.is_ascii_digit())
        && value.parse::<u64>().is_ok_and(|uid| uid > 0)
}

#[derive(Clone, Serialize, Deserialize)]
struct Snapshot {
    #[serde(skip)]
    temporary_incognito: bool,
    version: u8,
    revision: u32,
    accounts: BTreeMap<String, Arc<Credentials>>,
    roles: Roles,
    #[serde(default)]
    role_revisions: [u32; 4],
    preferences: Preferences,
    receipts: BTreeSet<String>,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            temporary_incognito: false,
            version: PROFILE_VERSION,
            revision: 0,
            accounts: BTreeMap::new(),
            roles: Roles::default(),
            role_revisions: [0; 4],
            preferences: Preferences::default(),
            receipts: BTreeSet::new(),
        }
    }
}

impl Snapshot {
    fn advance_revisions(&mut self, previous: &Self) {
        self.revision = self.revision.wrapping_add(1);
        for role in [Role::Main, Role::Heartbeat, Role::Recommend, Role::Video] {
            // Search uses the recommendation role's request guards, even when
            // its credentials are suppressed for the current privacy mode.
            let privacy_changed =
                matches!(role, Role::Recommend) && previous.incognito() != self.incognito();
            if privacy_changed
                || !same_credentials(previous.account(role).as_ref(), self.account(role).as_ref())
            {
                let revision = &mut self.role_revisions[role as usize];
                *revision = revision.wrapping_add(1);
            }
        }
    }

    fn incognito(&self) -> bool {
        !self.accounts.is_empty()
            && (self.temporary_incognito || self.roles.0[Role::Heartbeat as usize].is_none())
    }

    fn search_credentials(&self) -> Option<Arc<Credentials>> {
        if self.incognito() {
            return None;
        }
        self.account(Role::Recommend)
    }

    fn overview(&self) -> Value {
        let mut roles = self.roles.clone();
        if self.temporary_incognito {
            roles.0[Role::Heartbeat as usize] = None;
        }
        json!({
            "revision": self.revision,
            "accounts": self.accounts.keys().collect::<Vec<_>>(),
            "roles": roles.0,
            "incognito": self.incognito(),
            "temporaryIncognito": self.temporary_incognito,
            "roleRevisions": self.role_revisions,
            "preferences": self.preferences,
        })
    }

    fn account(&self, role: Role) -> Option<Arc<Credentials>> {
        if matches!(role, Role::Heartbeat) && self.temporary_incognito {
            return None;
        }
        self.accounts
            .get(self.roles.0[role as usize].as_ref()?)
            .cloned()
    }
}

struct Pending {
    id: u32,
    revision: u32,
    digest: String,
    inspected: Instant,
    input: Backup,
}

#[derive(Default)]
struct Runtime {
    snapshot: Option<Snapshot>,
    pending: Option<Pending>,
    next_import: u32,
    login: Option<auth::Login>,
    last_login_id: u64,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Command {
    Status,
    Diagnostics {
        edit: Option<diagnostics::Edit>,
    },
    PlayerEvent {
        event: diagnostics::PlayerEvent,
    },
    #[serde(rename_all = "camelCase")]
    InspectReplies {
        role_revision: u32,
        text: String,
    },
    #[serde(rename_all = "camelCase")]
    ExportReplies {
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SavedReplies {
        role_revision: u32,
        remove: Option<String>,
        #[serde(default)]
        clear: bool,
    },
    SetIncognito {
        revision: u32,
        mode: IncognitoMode,
    },
    SearchHistory {
        #[serde(flatten)]
        edit: HistoryEdit,
    },
    Commit {
        id: u32,
    },
    ResetBarOrder {
        revision: u32,
        key: BarOrder,
    },
    SetPreferences {
        revision: u32,
        preferences: Box<Preferences>,
    },
    Discard {
        id: u32,
    },
    Assign {
        revision: u32,
        role: Role,
        uid: Option<String>,
    },
    AssignRoles {
        revision: u32,
        roles: [Option<String>; 4],
    },
    Remove {
        revision: u32,
        uid: String,
    },
    BeginLogin {
        id: u64,
        uid: Option<String>,
    },
    PollLogin {
        id: u64,
    },
    CancelLogin {
        id: u64,
    },
    CompleteLogin {
        id: u64,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IncognitoMode {
    Temporary,
    Permanent,
    Off,
}

impl Command {
    pub fn calls_passport(&self) -> bool {
        matches!(self, Self::BeginLogin { .. } | Self::PollLogin { .. })
    }
}

pub struct Profile {
    storage: Arc<dyn Storage>,
    pub(crate) diagnostics: diagnostics::Recorder,
    runtime: Mutex<Runtime>,
    searches: Mutex<Option<Vec<String>>>,
    subscription_media: Mutex<Option<subscription_media::Hidden>>,
    passport: auth::Passport,
}

pub(crate) struct RoleAccount {
    pub revision: u32,
    pub credentials: Option<Arc<Credentials>>,
}

pub(crate) struct DiscoveryAccount {
    pub main: RoleAccount,
    pub filter: bool,
    pub cooperative: bool,
}

pub(crate) type HistoryOwner = (u32, Option<u32>);
type HistoryAccount = (HistoryOwner, Option<Arc<Credentials>>);

fn same_credentials(left: Option<&Arc<Credentials>>, right: Option<&Arc<Credentials>>) -> bool {
    match (left, right) {
        (Some(left), Some(right)) => Arc::ptr_eq(left, right),
        (None, None) => true,
        _ => false,
    }
}

#[cfg(test)]
pub(crate) mod tests;

impl Profile {
    pub fn new(storage: impl Storage + 'static) -> Self {
        Self::with_sampler(storage, |_| None)
    }

    pub fn with_sampler<S: Storage + 'static>(
        storage: S,
        sample: fn(&S) -> Option<diagnostics::Counters>,
    ) -> Self {
        let storage = Arc::new(storage);
        let source = storage.clone();
        Self {
            diagnostics: diagnostics::Recorder::new(storage.clone(), move || sample(&source)),
            storage,
            runtime: Mutex::new(Runtime::default()),
            searches: Mutex::default(),
            subscription_media: Mutex::default(),
            passport: auth::Passport::default(),
        }
    }

    pub fn command(&self, command: Command) -> Result<Value> {
        use diagnostics::Category;
        let category = match command {
            Command::Diagnostics { edit } => return self.diagnostics.snapshot(edit),
            Command::PlayerEvent { event } => {
                self.diagnostics.player(event);
                return Ok(Value::Null);
            }
            Command::Status => Category::Profile,
            Command::BeginLogin { .. }
            | Command::PollLogin { .. }
            | Command::CompleteLogin { .. }
            | Command::CancelLogin { .. } => Category::Login,
            Command::SetPreferences { .. } | Command::ResetBarOrder { .. } => Category::Settings,
            Command::SearchHistory { .. } | Command::SavedReplies { .. } => Category::Local,
            Command::InspectReplies { .. }
            | Command::ExportReplies { .. }
            | Command::Commit { .. }
            | Command::Discard { .. } => Category::Backup,
            _ => Category::Account,
        };
        let start = Instant::now();
        let result = self.execute(command);
        self.diagnostics.completed(category, start, &result);
        result
    }

    fn execute(&self, command: Command) -> Result<Value> {
        match command {
            Command::InspectReplies {
                role_revision,
                text,
            } => {
                return self.inspect(Kind::Replies(role_revision), text.as_bytes());
            }
            Command::ExportReplies { role_revision } => {
                let bytes = self.export(Kind::Replies(role_revision))?;
                return String::from_utf8(bytes)
                    .map(Value::String)
                    .map_err(|_| "无法导出评论".into());
            }
            Command::BeginLogin { id, uid } => return self.begin_login(id, uid.as_deref()),
            Command::PollLogin { id } => return self.poll_login(id),
            Command::SearchHistory { edit } => return self.search_history(edit),
            _ => {}
        }
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        match command {
            Command::Status => Ok(snapshot.overview()),
            Command::SavedReplies {
                role_revision,
                remove,
                clear,
            } => self.saved_replies(snapshot, role_revision, remove.as_deref(), clear),
            Command::SetIncognito { revision, mode } => {
                if snapshot.revision != revision {
                    return Err("账号已变更，请刷新后重试".into());
                }
                if snapshot.accounts.is_empty() {
                    return Err("请先登录".into());
                }
                let mut next = snapshot.clone();
                let heartbeat = Role::Heartbeat as usize;
                match mode {
                    IncognitoMode::Temporary => {
                        if snapshot.incognito() {
                            return Ok(snapshot.overview());
                        }
                        next.temporary_incognito = true;
                        next.advance_revisions(snapshot);
                        let result = next.overview();
                        state.snapshot = Some(next);
                        return Ok(result);
                    }
                    IncognitoMode::Permanent => next.roles.0[heartbeat] = None,
                    IncognitoMode::Off => {
                        let main = next.roles.0[Role::Main as usize]
                            .clone()
                            .ok_or("请先选择主账号")?;
                        next.roles.0[heartbeat] = Some(main);
                    }
                }
                next.temporary_incognito = false;
                self.save(&mut state, next)
            }
            Command::Discard { id } => {
                if state
                    .pending
                    .as_ref()
                    .is_some_and(|pending| pending.id == id)
                {
                    state.pending = None;
                }
                Ok(Value::Null)
            }
            Command::Commit { id } => self.commit(&mut state, id),
            Command::ResetBarOrder { revision, key } => {
                if snapshot.revision != revision {
                    return Err("设置已更新，请刷新后重试".into());
                }
                let mut next = snapshot.clone();
                match key {
                    BarOrder::TabBarSort => next.preferences.tab_bar_sort = None,
                    BarOrder::NavBarSort => next.preferences.nav_bar_sort = None,
                }
                self.save(&mut state, next)
            }
            Command::SetPreferences {
                revision,
                preferences,
            } => {
                if snapshot.revision != revision {
                    return Err("设置已更新，请刷新后重试".into());
                }
                preferences.validate()?;
                let mut next = snapshot.clone();
                next.preferences.apply_edit(*preferences);
                self.save(&mut state, next)
            }
            Command::AssignRoles {
                revision,
                mut roles,
            } => {
                if snapshot.revision != revision {
                    return Err("账号用途已变更，请重新选择".into());
                }
                if roles
                    .iter()
                    .flatten()
                    .any(|uid| !snapshot.accounts.contains_key(uid))
                {
                    return Err("找不到该账号".into());
                }
                let mut next = snapshot.clone();
                let heartbeat = Role::Heartbeat as usize;
                // A detailed edit to another role must not promote temporary
                // incognito just because the picker displays an anonymous owner.
                if next.temporary_incognito && roles[heartbeat].is_none() {
                    roles[heartbeat] = next.roles.0[heartbeat].clone();
                } else {
                    next.temporary_incognito = false;
                }
                next.roles.0 = roles;
                self.save(&mut state, next)
            }
            Command::Assign {
                revision,
                role,
                uid,
            } => {
                if snapshot.revision != revision {
                    return Err("账号用途已变更，请刷新后重试".into());
                }
                if uid
                    .as_ref()
                    .is_some_and(|uid| !snapshot.accounts.contains_key(uid))
                {
                    return Err("找不到该账号".into());
                }
                let mut next = snapshot.clone();
                if matches!(role, Role::Heartbeat) {
                    next.temporary_incognito = false;
                }
                next.roles.0[role as usize] = uid;
                self.save(&mut state, next)
            }
            Command::Remove { revision, uid } => {
                if snapshot.revision != revision {
                    return Err("账号已变更，请刷新后重试".into());
                }
                let mut next = snapshot.clone();
                if next.accounts.remove(&uid).is_none() {
                    return Err("找不到该账号".into());
                }
                for owner in &mut next.roles.0 {
                    if owner.as_ref() == Some(&uid) {
                        *owner = None;
                    }
                }
                self.save(&mut state, next)
            }
            Command::CancelLogin { id } => {
                state.last_login_id = state.last_login_id.max(id);
                if state.login.as_ref().is_some_and(|login| login.id == id) {
                    state.login = None;
                }
                Ok(Value::Null)
            }
            Command::CompleteLogin { id } => self.complete_login(&mut state, id),
            Command::InspectReplies { .. }
            | Command::Diagnostics { .. }
            | Command::PlayerEvent { .. }
            | Command::ExportReplies { .. }
            | Command::BeginLogin { .. }
            | Command::PollLogin { .. }
            | Command::SearchHistory { .. } => {
                unreachable!("handled before acquiring the profile lock")
            }
        }
    }

    pub fn inspect(&self, kind: Kind, bytes: &[u8]) -> Result<Value> {
        if kind == Kind::Diagnostics {
            return Err("诊断记录仅支持导出".into());
        }
        if bytes.len() > BACKUP_LIMIT {
            return Err("备份文件超过 2 MiB".into());
        }
        let fingerprint = format!("{}:{:?}", kind.filename(), digest(&SHA256, bytes));
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        let already_imported = snapshot.receipts.contains(&fingerprint);
        state.pending = None;
        if already_imported {
            return Ok(json!({ "alreadyImported": true }));
        }
        let current = state.snapshot.as_ref().expect("profile loaded");
        let input = Backup::decode(kind, bytes, current)?;
        let summary = match &input {
            Backup::Replies { rows, skipped, .. } => Summary {
                imported: rows.len(),
                skipped: *skipped,
                assigned: 0,
                search_suggestion: None,
                record_search_history: None,
            },
            Backup::Accounts { accounts, roles } => Summary {
                imported: accounts.len(),
                skipped: 0,
                assigned: roles.0.iter().filter(|owner| owner.is_some()).count(),
                search_suggestion: None,
                record_search_history: None,
            },
            Backup::Settings {
                preferences,
                skipped,
            } => Summary {
                imported: preferences.count(),
                skipped: *skipped,
                assigned: 0,
                search_suggestion: preferences.search_suggestion,
                record_search_history: preferences.record_search_history,
            },
        };
        let revision = current.revision;
        state.next_import = state.next_import.wrapping_add(1);
        let id = state.next_import;
        state.pending = Some(Pending {
            id,
            revision,
            digest: fingerprint,
            inspected: Instant::now(),
            input,
        });
        Ok(json!({ "id": id, "summary": summary }))
    }

    pub fn export(&self, kind: Kind) -> Result<Vec<u8>> {
        if kind == Kind::Diagnostics {
            return serde_json::to_vec_pretty(&self.diagnostics.snapshot(None)?)
                .map_err(|_| "无法生成诊断文件".into());
        }
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        let value = match kind {
            Kind::Accounts => export_accounts(&snapshot.accounts, &snapshot.roles)?,
            Kind::Settings => export_settings(&snapshot.preferences),
            Kind::Replies(revision) => return self.export_replies(snapshot, revision),
            Kind::Diagnostics => unreachable!("diagnostics do not depend on the account snapshot"),
        };
        serde_json::to_vec_pretty(&value).map_err(|_| "无法生成备份文件".into())
    }

    pub fn account(&self, role: Role) -> Result<Option<Arc<Credentials>>> {
        Ok(self.role_account(role)?.credentials)
    }

    pub(crate) fn role_account(&self, role: Role) -> Result<RoleAccount> {
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        Ok(RoleAccount {
            revision: snapshot.role_revisions[role as usize],
            credentials: snapshot.account(role),
        })
    }

    pub(crate) fn search_account(&self, private_revision: Option<u32>) -> Result<RoleAccount> {
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        let revision = snapshot.role_revisions[Role::Recommend as usize];
        if private_revision.is_some_and(|expected| !snapshot.incognito() || expected != revision) {
            return Err("无痕状态已更新，请重新搜索".into());
        }
        Ok(RoleAccount {
            revision,
            credentials: snapshot.search_credentials(),
        })
    }

    pub(crate) fn search_board_account(
        &self,
        revision: u32,
        trending: bool,
    ) -> Result<Option<Arc<Credentials>>> {
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        let enabled = if trending {
            snapshot.preferences.enable_hot_key
        } else {
            snapshot.preferences.enable_search_rcmd
        };
        if snapshot.revision != revision || enabled == Some(false) {
            return Err("搜索设置已更新，请重新打开搜索".into());
        }
        Ok(snapshot.search_credentials())
    }

    // Unsubmitted text needs explicit consent. A role revision alone cannot
    // invalidate an in-flight request when the user turns suggestions off.
    pub(crate) fn suggestion_account(&self, revision: u32) -> Result<Option<Arc<Credentials>>> {
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        if snapshot.revision != revision || snapshot.preferences.search_suggestion != Some(true) {
            return Err("搜索联想未开启或设置已更新".into());
        }
        Ok(snapshot.search_credentials())
    }

    pub(crate) fn playback_quality(&self) -> Result<(u8, Option<u32>)> {
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let controls = &self.load(&mut state)?.preferences.controls;
        Ok((
            controls.default_video_qa.unwrap_or(64),
            controls.default_audio_qa,
        ))
    }

    pub(crate) fn discovery_account(&self) -> Result<DiscoveryAccount> {
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        Ok(DiscoveryAccount {
            main: RoleAccount {
                revision: snapshot.role_revisions[Role::Main as usize],
                credentials: snapshot.account(Role::Main),
            },
            filter: snapshot.preferences.filter_blocked_authors.unwrap_or(true),
            cooperative: snapshot
                .preferences
                .check_cooperative_authors
                .unwrap_or(true),
        })
    }

    pub(crate) fn history_account(&self) -> Result<HistoryAccount> {
        let mut state = self.runtime.lock().map_err(|_| "无法访问本机数据")?;
        let snapshot = self.load(&mut state)?;
        let heartbeat = snapshot.role_revisions[Role::Heartbeat as usize];
        Ok(match snapshot.account(Role::Heartbeat) {
            Some(account) => ((heartbeat, None), Some(account)),
            None => (
                (
                    heartbeat,
                    Some(snapshot.role_revisions[Role::Main as usize]),
                ),
                snapshot.account(Role::Main),
            ),
        })
    }

    fn load<'a>(&self, state: &'a mut Runtime) -> Result<&'a Snapshot> {
        if state.snapshot.is_none() {
            let snapshot = match self.storage.read(Document::Profile)? {
                Some(bytes) => {
                    let snapshot: Snapshot =
                        serde_json::from_slice(&bytes).map_err(|_| "本机数据格式无效")?;
                    if snapshot.version != PROFILE_VERSION {
                        return Err("本机数据版本不受支持".into());
                    }
                    snapshot
                }
                None => Snapshot::default(),
            };
            state.snapshot = Some(snapshot);
        }
        Ok(state.snapshot.as_ref().expect("profile loaded"))
    }

    fn commit(&self, state: &mut Runtime, id: u32) -> Result<Value> {
        let current = state.snapshot.as_ref().expect("profile loaded");
        let pending = state
            .pending
            .as_ref()
            .filter(|pending| {
                pending.id == id
                    && pending.revision == current.revision
                    && pending.inspected.elapsed() < IMPORT_TIMEOUT
            })
            .ok_or("导入摘要已失效，请重新选择文件")?;
        let mut next = current.clone();
        match &pending.input {
            Backup::Replies { revision, rows, .. } => {
                let result = self.merge_replies(current, *revision, rows)?;
                state.pending = None;
                return Ok(result);
            }
            Backup::Accounts { accounts, roles } => {
                for (uid, account) in accounts {
                    next.accounts.insert(uid.clone(), account.clone());
                }
                if next.accounts.len() > ACCOUNT_LIMIT {
                    return Err("本机最多保存 64 个账号".into());
                }
                for (owner, imported) in next.roles.0.iter_mut().zip(&roles.0) {
                    if let Some(imported) = imported {
                        *owner = Some(imported.clone());
                    }
                }
            }
            Backup::Settings { preferences, .. } => next.preferences.merge((**preferences).clone()),
        }
        next.receipts.insert(pending.digest.clone());
        let saved = self.save(state, next)?;
        state.pending = None;
        Ok(saved)
    }

    fn save(&self, state: &mut Runtime, mut next: Snapshot) -> Result<Value> {
        let current = state.snapshot.as_ref().expect("profile loaded");
        if next.roles.0[Role::Heartbeat as usize].is_none() {
            next.temporary_incognito = false;
        }
        next.advance_revisions(current);
        let bytes = Zeroizing::new(serde_json::to_vec(&next).map_err(|_| "无法编码本机数据")?);
        if bytes.len() > BACKUP_LIMIT {
            return Err("本机数据超过 2 MiB".into());
        }
        self.storage.replace(Document::Profile, &bytes)?;
        let overview = next.overview();
        state.snapshot = Some(next);
        Ok(overview)
    }
}
