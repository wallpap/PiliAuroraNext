mod app_rpc;
mod article;
mod blacklist;
mod course;
mod curated;
mod danmaku;
mod danmaku_actions;
mod danmaku_rules;
mod dashboard;
pub use danmaku_actions::DanmakuAction;
mod discovery;
mod dynamics;
mod filtering;
mod library;
mod live;
mod matches;
mod messaging;
mod music;
mod offline;
mod pgc;
mod playback_metadata;
mod reactions;
pub(crate) mod replies;
mod search;
mod social;
#[cfg(test)]
mod test_http;

use std::{
    collections::{BTreeMap, HashSet, VecDeque},
    fmt::Write as _,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU32, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

#[cfg(test)]
use danmaku::{Danmaku, DanmakuSegment};
pub use danmaku::{DanmakuTrack, PlacedDanmaku};
use md5::{Digest, Md5};
use prost::Message;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

use crate::downloads;
use crate::profile::{Credentials, HistoryOwner, Profile, Role, RoleAccount};

pub const REFERER: &str = "https://www.bilibili.com/";
const SPACE_REFERER: &str = "https://space.bilibili.com/";
pub const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const API: &str = "https://api.bilibili.com";
const RESPONSE_LIMIT: u64 = 2 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const PAGE_SIZE: usize = 20;
const PLAN_TTL: Duration = Duration::from_secs(30);
const WBI_KEY_TTL: Duration = Duration::from_secs(3600);
const WBI_ORDER: [usize; 32] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29,
    28, 14, 39, 12, 38, 41, 13,
];

type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Query {
    #[serde(rename_all = "camelCase")]
    AccountDashboard {
        role_revision: u32,
    },
    Recommendations {
        page: u32,
    },
    #[serde(rename_all = "camelCase")]
    MatchInfo {
        cid: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    MusicTags {
        bvid: String,
        cid: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    MusicDetail {
        id: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    MusicVideos {
        id: String,
        recommend_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    MusicWish {
        id: String,
        active: bool,
        role_revision: u32,
    },
    SearchBoard {
        board: search::Board,
        revision: u32,
    },
    SearchSuggestions {
        keyword: String,
        revision: u32,
    },
    Search {
        keyword: String,
        #[serde(rename = "privateRevision")]
        private_revision: Option<u32>,
        page: u32,
        #[serde(default)]
        target: search::Target,
        filters: Option<search::Filters>,
    },
    Popular {
        page: u32,
    },
    WeeklyIssues,
    Weekly {
        number: u32,
        revision: Option<u32>,
    },
    Precious {
        page: u32,
    },
    Ranking {
        category: u16,
    },
    SeasonRanking {
        kind: u8,
    },
    Related {
        bvid: String,
    },
    #[serde(rename_all = "camelCase")]
    Fans {
        page: u32,
        #[serde(default)]
        newest: bool,
        mid: Option<String>,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    Following {
        page: u32,
        #[serde(default)]
        attention: bool,
        #[serde(default)]
        keyword: String,
        mid: Option<String>,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    SharedFollowing {
        kind: social::SharedFollowing,
        page: u32,
        mid: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    FollowGroups {
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    EditFollow {
        edit: social::FollowEdit,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    FollowDetails {
        mid: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    FollowGroup {
        tag_id: i64,
        #[serde(default)]
        attention: bool,
        page: u32,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    CheckAuthors {
        bvid: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    DanmakuAction {
        cid: String,
        role_revision: u32,
        operation: DanmakuAction,
    },
    #[serde(rename_all = "camelCase")]
    DanmakuPage {
        cid: String,
        segment: u32,
        page: u32,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    DanmakuRules {
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    AddDanmakuRule {
        role_revision: u32,
        kind: u8,
        filter: String,
    },
    #[serde(rename_all = "camelCase")]
    DeleteDanmakuRule {
        role_revision: u32,
        id: String,
    },
    #[serde(rename_all = "camelCase")]
    BlockedAuthors {
        page: u32,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SetAuthorBlocked {
        mid: String,
        blocked: bool,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    MainLogin {
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    Creator {
        mid: String,
        #[serde(default)]
        role_revision: social::SpaceReader,
    },
    CreatorVideos(social::CreatorVideos),
    #[serde(rename_all = "camelCase")]
    CreatorCollections {
        mid: String,
        page: u32,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    CreatorListing {
        mid: String,
        kind: social::Listing,
        page: u32,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    CreatorOverview {
        mid: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    SpacePrivacy {
        mid: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SaveSpacePrivacy {
        mid: String,
        role_revision: u32,
        values: BTreeMap<String, bool>,
    },
    #[serde(rename_all = "camelCase")]
    ProfileDetails {
        mid: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    EditProfile {
        mid: String,
        role_revision: u32,
        edit: social::ProfileEdit,
    },
    #[serde(rename_all = "camelCase")]
    UpowerRank {
        mid: String,
        privilege: Option<u32>,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    MemberGuard {
        mid: String,
        page: u32,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    CreatorOpus {
        mid: String,
        page: u32,
        offset: Option<String>,
        filter: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    CreatorCollectionVideos {
        mid: String,
        kind: social::CollectionKind,
        id: String,
        page: u32,
        reverse: bool,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    SetFollowing {
        mid: String,
        selected: bool,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    DynamicAuthors {
        offset: Option<String>,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    Dynamics {
        feed: dynamics::Feed,
        offset: Option<String>,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    DynamicDetail {
        id: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    Bubble {
        id: String,
        category: Option<String>,
        sort: Option<u32>,
        page: u32,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    RecommendedTopics {
        recommend_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    SearchPublishTopics {
        keyword: String,
        page: u32,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    DynamicTopic {
        id: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    SetTopicReaction {
        id: String,
        kind: dynamics::TopicReaction,
        active: bool,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    DynamicTopicFeed {
        id: String,
        sort: u32,
        offset: Option<String>,
        role_revision: Option<u32>,
        recommend_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    DynamicTopicFold {
        id: String,
        sort: u32,
        role_revision: Option<u32>,
        recommend_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    DynamicMentions {
        keyword: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    DynamicActivity {
        id: String,
        kind: dynamics::Activity,
        page: u32,
        offset: Option<String>,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    SetDynamicLike {
        id: String,
        liked: bool,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    UploadDynamicPicture {
        data: String,
        #[serde(default)]
        purpose: dynamics::PicturePurpose,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    DynamicVoteDraft {
        id: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SaveDynamicVote {
        id: Option<String>,
        draft: dynamics::VoteDraft,
        role_revision: u32,
    },
    PublishDynamic(dynamics::Publication),
    #[serde(rename_all = "camelCase")]
    Messages {
        request: messaging::Request,
        role_revision: u32,
    },
    Comments(replies::Read),
    #[serde(rename_all = "camelCase")]
    CommentDynamicId {
        subject: replies::Subject,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    CommentWrite {
        subject: replies::Subject,
        role_revision: u32,
        request: replies::Change,
    },
    Detail {
        input: String,
    },
    Media {
        bvid: String,
        cid: String,
        quality: Option<u64>,
        #[serde(default)]
        line: usize,
    },
    Seasons {
        cinema: bool,
        page: u32,
    },
    SeasonTimeline,
    SeasonConditions {
        kind: u32,
    },
    SeasonIndex {
        kind: u32,
        page: u32,
        filters: std::collections::BTreeMap<String, String>,
    },
    FollowedSeasons {
        cinema: bool,
        page: u32,
    },
    SeasonFollow {
        id: String,
    },
    #[serde(rename_all = "camelCase")]
    SetSeasonFollow {
        id: String,
        selected: bool,
        role_revision: u32,
    },
    EpisodeResume {
        id: String,
        cid: String,
    },
    EpisodeMedia {
        id: String,
        cid: String,
        quality: Option<u64>,
        #[serde(default)]
        line: usize,
    },
    #[serde(rename_all = "camelCase")]
    CourseMedia {
        season_id: String,
        id: String,
        cid: String,
        quality: Option<u64>,
        #[serde(default)]
        line: usize,
    },
    #[serde(rename_all = "camelCase")]
    OnlineTotal {
        bvid: String,
        cid: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    PlaybackMetadata {
        bvid: String,
        cid: String,
        episode: Option<String>,
        role_revision: Option<u32>,
    },
    SubtitleTracks {
        bvid: String,
        cid: String,
        episode: Option<String>,
    },
    SubtitleCues {
        token: u32,
    },
    LiveAreas,
    LiveRooms {
        page: u32,
        #[serde(default)]
        channel: bool,
        area: Option<live::Area>,
    },
    #[serde(rename_all = "camelCase")]
    FollowedLiveRooms {
        page: u32,
        role_revision: u32,
    },
    LiveMedia {
        room: String,
        #[serde(default)]
        line: usize,
    },
    LiveChat {
        room: String,
    },
    #[serde(rename_all = "camelCase")]
    LiveEmotes {
        room: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SendLiveChat {
        room: String,
        role_revision: u32,
        content: live::ChatContent,
    },
    #[serde(rename_all = "camelCase")]
    LiveBlockRules {
        room: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    ChangeLiveBlock {
        room: String,
        role_revision: u32,
        rule: live::BlockRule,
        remove: bool,
    },
    OfflineIndex,
    OfflineMedia {
        id: String,
    },
    SaveOfflineProgress {
        ticket: u32,
        #[serde(rename = "positionMs")]
        position_ms: i64,
    },
    DownloadJobs,
    DownloadProgress {
        id: String,
    },
    CreateDownload {
        job: downloads::managed::Job,
    },
    StartDownload {
        id: String,
    },
    PauseDownload {
        id: String,
    },
    RemoveDownload {
        id: String,
    },
    Resume {
        bvid: String,
        cid: String,
    },
    History {
        max: String,
        viewed: String,
        owner: Option<HistoryOwner>,
    },
    SearchHistory {
        keyword: String,
        page: u32,
        owner: Option<HistoryOwner>,
    },
    HistoryStatus {
        owner: HistoryOwner,
    },
    ManageHistory {
        owner: HistoryOwner,
        change: library::HistoryChange,
    },
    #[serde(rename_all = "camelCase")]
    Report {
        bvid: String,
        cid: String,
        seconds: i64,
        role_revision: u32,
        season: Option<pgc::EpisodeHistory>,
    },
    #[serde(rename_all = "camelCase")]
    Folders {
        aid: Option<String>,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    HideSubscriptionMedia {
        kind: library::SubscriptionKind,
        id: String,
        aids: Vec<String>,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SubscriptionContents {
        kind: library::SubscriptionKind,
        id: String,
        page: u32,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SubscriptionAvailability {
        aid: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SubscriptionSeason {
        id: String,
        page: u32,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    FolderDirectory {
        #[serde(default)]
        collected: bool,
        page: u32,
        mid: Option<String>,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    CreatorFolderVideos {
        kind: library::SubscriptionKind,
        id: String,
        page: u32,
        #[serde(default)]
        keyword: String,
        #[serde(default)]
        order: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    Folder {
        #[serde(default)]
        collected: bool,
        id: String,
        page: u32,
        #[serde(default)]
        keyword: String,
        #[serde(default)]
        order: String,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    FolderInfo {
        id: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SubscriptionState {
        target: library::SubscriptionTarget,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    Subscribe {
        kind: library::SubscriptionKind,
        id: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    Unsubscribe {
        kind: library::SubscriptionKind,
        id: String,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    ManageFolder {
        change: library::FolderChange,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    WatchLater {
        page: u32,
        keyword: String,
        viewed: u8,
        ascending: bool,
        role_revision: Option<u32>,
    },
    #[serde(rename_all = "camelCase")]
    ManageWatchLater {
        change: library::LaterChange,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    SaveWatchLater {
        aid: String,
        selected: bool,
        role_revision: u32,
    },
    #[serde(rename_all = "camelCase")]
    VideoReaction {
        aid: String,
        role_revision: u32,
        request: reactions::Request,
    },
    #[serde(rename_all = "camelCase")]
    Favorite {
        aid: String,
        folder: String,
        selected: bool,
        role_revision: u32,
    },
}

#[derive(Serialize)]
pub struct VideoCard {
    bvid: String,
    title: String,
    author: String,
    cover: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoPage<T = filtering::DiscoveryCard> {
    items: Vec<T>,
    has_more: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Part {
    cid: String,
    number: u32,
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    episode_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    episode_bvid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    episode_aid: Option<String>,
}

#[derive(Serialize)]
struct VideoIntro {
    avatar: Option<String>,
    views: Option<u64>,
    danmaku: Option<u64>,
    replies: Option<u64>,
    likes: Option<u64>,
    coins: Option<u64>,
    favorites: Option<u64>,
    shares: Option<u64>,
    published: Option<u64>,
}

impl VideoIntro {
    fn from_view(data: &Value) -> Self {
        let stat = &data["stat"];
        Self {
            avatar: data["owner"]["face"]
                .as_str()
                .and_then(|path| thumbnail(path, "144w_144h_1c")),
            views: stat["view"].as_u64(),
            danmaku: stat["danmaku"].as_u64(),
            replies: stat["reply"].as_u64(),
            likes: stat["like"].as_u64(),
            coins: stat["coin"].as_u64(),
            favorites: stat["favorite"].as_u64(),
            shares: stat["share"].as_u64(),
            published: data["pubdate"].as_u64().filter(|&ts| ts > 0),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Detail {
    #[serde(skip_serializing_if = "Option::is_none")]
    intro: Option<VideoIntro>,
    aid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    coin_limit: Option<u8>,
    author_id: Option<String>,
    is_season: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    season: Option<pgc::Season>,
    #[serde(skip_serializing_if = "Option::is_none")]
    course: Option<course::Course>,
    #[serde(skip_serializing_if = "Option::is_none")]
    live: Option<live::Room>,
    #[serde(skip_serializing_if = "Option::is_none")]
    offline: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    collection: Option<discovery::Collection>,
    video: VideoCard,
    description: String,
    parts: Vec<Part>,
    selected: String,
    explicit_part: bool,
}

pub struct MediaPlan {
    ticket: u32,
    pub bvid: String,
    pub cid: String,
    pub video: String,
    pub audio: Option<String>,
    pub kind: MediaKind,
    role_revision: Option<u32>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum MediaKind {
    Vod,
    Live,
    Offline,
}

impl MediaPlan {
    pub fn referer(&self) -> &'static str {
        match self.kind {
            MediaKind::Live => live::REFERER,
            MediaKind::Vod | MediaKind::Offline => REFERER,
        }
    }
}

#[derive(Serialize)]
struct MediaTicket {
    ticket: u32,
    #[serde(rename = "resumeMs", skip_serializing_if = "Option::is_none")]
    resume_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    quality: Option<u64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    qualities: Vec<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<usize>,
}

pub struct Catalog {
    agent: ureq::Agent,
    origin: String,
    app_origin: String,
    live_origin: String,
    im_origin: String,
    signing_key: Mutex<Option<(Instant, String)>>,
    next_ticket: AtomicU32,
    plans: Mutex<VecDeque<(Instant, MediaPlan)>>,
    danmaku_cache: danmaku::SegmentCache,
    danmaku_rules: Mutex<Option<danmaku_rules::Snapshot>>,
    profile: Option<Arc<Profile>>,
    downloads: Arc<downloads::Library>,
    managed_downloads: Option<Arc<downloads::managed::Managed>>,
    reaction_writes: Mutex<HashSet<(u32, u64)>>,
    favorite_write: Mutex<()>,
    watch_later_write: Mutex<()>,
    comment_writes: Mutex<HashSet<(u32, replies::Subject)>>,
    danmaku_write: Mutex<()>,
    relation_write: Mutex<()>,
    space_privacy_write: Mutex<()>,
    profile_write: Mutex<()>,
    dynamic_like_write: Mutex<()>,
    topic_writes: Mutex<HashSet<(u32, u64, dynamics::TopicReaction)>>,
    music_writes: Mutex<HashSet<(u32, String)>>,
    dynamic_publish_write: Mutex<()>,
    messaging: messaging::Writes,
    season_follow_write: Mutex<()>,
    blocked_authors: Mutex<Option<filtering::Blacklist>>,
    coauthors: filtering::Coauthors,
    history_pause: Mutex<Option<(HistoryOwner, bool)>>,
    subtitle_tracks: Mutex<VecDeque<playback_metadata::SubtitleSource>>,
}

impl Default for Catalog {
    fn default() -> Self {
        Self {
            agent: ureq::Agent::config_builder()
                .timeout_global(Some(REQUEST_TIMEOUT))
                .max_redirects(0)
                .build()
                .into(),
            origin: API.into(),
            app_origin: "https://app.bilibili.com".into(),
            live_origin: "https://api.live.bilibili.com".into(),
            im_origin: "https://api.vc.bilibili.com".into(),
            signing_key: Mutex::new(None),
            next_ticket: AtomicU32::new(1),
            plans: Mutex::new(VecDeque::new()),
            danmaku_cache: danmaku::SegmentCache::default(),
            danmaku_rules: Mutex::default(),
            profile: None,
            downloads: Arc::default(),
            managed_downloads: None,
            reaction_writes: Mutex::default(),
            favorite_write: Mutex::new(()),
            watch_later_write: Mutex::new(()),
            comment_writes: Mutex::default(),
            danmaku_write: Mutex::new(()),
            relation_write: Mutex::new(()),
            space_privacy_write: Mutex::new(()),
            profile_write: Mutex::new(()),
            dynamic_like_write: Mutex::new(()),
            topic_writes: Mutex::default(),
            music_writes: Mutex::default(),
            dynamic_publish_write: Mutex::new(()),
            messaging: messaging::Writes::default(),
            season_follow_write: Mutex::new(()),
            blocked_authors: Mutex::new(None),
            coauthors: filtering::Coauthors::default(),
            history_pause: Mutex::new(None),
            subtitle_tracks: Mutex::new(VecDeque::new()),
        }
    }
}

impl Catalog {
    pub fn with_profile(
        profile: Option<Arc<Profile>>,
        downloads: Arc<downloads::Library>,
        download_folder: Option<PathBuf>,
    ) -> Self {
        Self {
            profile,
            downloads,
            managed_downloads: download_folder
                .and_then(|folder| downloads::managed::Managed::open(folder).ok().map(Arc::new)),
            ..Self::default()
        }
    }

    pub fn query(&self, query: Query) -> Result<Value> {
        use crate::profile::diagnostics::Category;
        use Query::*;
        let category = match &query {
            Media { .. } => Category::Media,
            EpisodeMedia { .. } => Category::Episode,
            CourseMedia { .. } => Category::Course,
            LiveMedia { .. } => Category::LiveMedia,
            OfflineMedia { .. } => Category::Offline,
            PlaybackMetadata { .. }
            | SubtitleTracks { .. }
            | SubtitleCues { .. }
            | DanmakuPage { .. }
            | OnlineTotal { .. } => Category::Metadata,
            SaveOfflineProgress { .. } | Resume { .. } | EpisodeResume { .. } | Report { .. } => {
                Category::Progress
            }
            Search { .. }
            | SearchSuggestions { .. }
            | SearchBoard { .. }
            | SearchHistory { .. } => Category::Search,
            Detail { .. }
            | Related { .. }
            | MatchInfo { .. }
            | MusicDetail { .. }
            | MusicTags { .. }
            | MusicVideos { .. } => Category::Detail,
            Messages { .. } => Category::Messages,
            Comments(_) | CommentDynamicId { .. } | CommentWrite { .. } => Category::Comments,
            LiveAreas
            | LiveRooms { .. }
            | FollowedLiveRooms { .. }
            | LiveChat { .. }
            | LiveEmotes { .. }
            | SendLiveChat { .. }
            | LiveBlockRules { .. }
            | ChangeLiveBlock { .. } => Category::Live,
            OfflineIndex
            | DownloadJobs
            | DownloadProgress { .. }
            | CreateDownload { .. }
            | StartDownload { .. }
            | PauseDownload { .. }
            | RemoveDownload { .. } => Category::Downloads,
            History { .. }
            | HistoryStatus { .. }
            | ManageHistory { .. }
            | Folders { .. }
            | HideSubscriptionMedia { .. }
            | SubscriptionContents { .. }
            | SubscriptionAvailability { .. }
            | SubscriptionSeason { .. }
            | FolderDirectory { .. }
            | CreatorFolderVideos { .. }
            | Folder { .. }
            | FolderInfo { .. }
            | SubscriptionState { .. }
            | Subscribe { .. }
            | Unsubscribe { .. }
            | ManageFolder { .. }
            | WatchLater { .. }
            | ManageWatchLater { .. }
            | SaveWatchLater { .. }
            | Favorite { .. } => Category::Library,
            Recommendations { .. }
            | Popular { .. }
            | WeeklyIssues
            | Weekly { .. }
            | Precious { .. }
            | Ranking { .. }
            | SeasonRanking { .. }
            | Seasons { .. }
            | SeasonTimeline
            | SeasonConditions { .. }
            | SeasonIndex { .. } => Category::Discovery,
            AccountDashboard { .. }
            | MainLogin { .. }
            | ProfileDetails { .. }
            | EditProfile { .. }
            | SpacePrivacy { .. }
            | SaveSpacePrivacy { .. } => Category::Account,
            _ => Category::Social,
        };
        let start = Instant::now();
        let result = self.execute_query(query);
        if let Some(profile) = &self.profile {
            profile.diagnostics.completed(category, start, &result);
        }
        result
    }

    fn execute_query(&self, query: Query) -> Result<Value> {
        let response = match query {
            Query::AccountDashboard { role_revision } => {
                return self.account_dashboard(role_revision);
            }
            Query::Recommendations { page } => serde_json::to_value(self.recommendations(page)?),
            Query::MatchInfo { cid, role_revision } => {
                serde_json::to_value(self.match_info(&cid, role_revision)?)
            }
            Query::MusicTags {
                bvid,
                cid,
                role_revision,
            } => {
                return self.music_tags(&bvid, &cid, role_revision);
            }
            Query::MusicDetail { id, role_revision } => {
                return self.music_detail(&id, role_revision);
            }
            Query::MusicVideos {
                id,
                recommend_revision,
            } => return self.music_videos(&id, recommend_revision),
            Query::MusicWish {
                id,
                active,
                role_revision,
            } => return self.music_wish(&id, active, role_revision),
            Query::SearchBoard { board, revision } => {
                serde_json::to_value(self.search_board(board, revision)?)
            }
            Query::SearchSuggestions { keyword, revision } => {
                serde_json::to_value(self.search_suggestions(&keyword, revision)?)
            }
            Query::Search {
                keyword,
                private_revision,
                page,
                target,
                filters,
            } => serde_json::to_value(self.search(
                &keyword,
                page,
                target,
                filters,
                private_revision,
            )?),
            Query::Popular { page } => serde_json::to_value(self.popular(page)?),
            Query::WeeklyIssues => serde_json::to_value(self.weekly_issues()?),
            Query::Weekly { number, revision } => {
                serde_json::to_value(self.weekly(number, revision)?)
            }
            Query::Precious { page } => serde_json::to_value(self.precious(page)?),
            Query::Ranking { category } => serde_json::to_value(self.ranking(category)?),
            Query::SeasonRanking { kind } => return self.season_ranking(kind),
            Query::Related { bvid } => serde_json::to_value(self.related(&bvid)?),
            Query::Following {
                page,
                attention,
                keyword,
                mid,
                role_revision,
            } => {
                return self.relations(
                    social::Relations::Following(&keyword, attention),
                    page,
                    mid.as_deref(),
                    role_revision,
                );
            }
            Query::SharedFollowing {
                kind,
                page,
                mid,
                role_revision,
            } => return self.shared_following(kind, page, &mid, role_revision),
            Query::FollowGroups { role_revision } => return self.follow_groups(role_revision),
            Query::EditFollow {
                edit,
                role_revision,
            } => return self.edit_follow(edit, role_revision),
            Query::FollowDetails { mid, role_revision } => {
                return self.follow_details(&mid, role_revision);
            }
            Query::FollowGroup {
                tag_id,
                attention,
                page,
                role_revision,
            } => return self.follow_group(tag_id, page, attention, role_revision),
            Query::Fans {
                page,
                newest,
                mid,
                role_revision,
            } => {
                return self.relations(
                    social::Relations::Fans { newest },
                    page,
                    mid.as_deref(),
                    role_revision,
                );
            }
            Query::CheckAuthors {
                bvid,
                role_revision,
            } => serde_json::to_value(self.check_authors(&bvid, role_revision)?),
            Query::DanmakuAction {
                cid,
                role_revision,
                operation,
            } => return self.danmaku_action(&cid, role_revision, operation),
            Query::DanmakuPage {
                cid,
                segment,
                page,
                role_revision,
            } => return self.danmaku_page(&cid, segment, page, role_revision),
            Query::DanmakuRules { role_revision } => return self.list_danmaku_rules(role_revision),
            Query::AddDanmakuRule {
                role_revision,
                kind,
                filter,
            } => return self.add_danmaku_rule(role_revision, kind, &filter),
            Query::DeleteDanmakuRule { role_revision, id } => {
                return self.delete_danmaku_rule(role_revision, &id);
            }
            Query::BlockedAuthors {
                page,
                role_revision,
            } => return self.blacklist_page(page, role_revision),
            Query::SetAuthorBlocked {
                mid,
                blocked,
                role_revision,
            } => return self.set_author_blocked(&mid, blocked, role_revision),
            Query::MainLogin { role_revision } => {
                let (revision, account) = self.main_account()?;
                if revision != role_revision {
                    return Err("主账号已变更，请重新检查".into());
                }
                let response = self.get_bytes_for("/x/web-interface/nav", Some(&account));
                self.check_role(Role::Main, Some(revision))?;
                let body = serde_json::from_slice(&response?).map_err(|_| "无法读取登录状态")?;
                return main_login(body, account.uid()).map(Value::Bool);
            }
            Query::Creator { mid, role_revision } => return self.creator(&mid, role_revision),
            Query::CreatorVideos(query) => return self.creator_videos(query),
            Query::CreatorCollections {
                mid,
                page,
                role_revision,
            } => return self.creator_collections(&mid, page, role_revision),
            Query::CreatorListing {
                mid,
                kind,
                page,
                role_revision,
            } => return self.creator_listing(&mid, kind, page, role_revision),
            Query::CreatorOverview { mid, role_revision } => {
                return self.creator_overview(&mid, role_revision);
            }
            Query::SpacePrivacy { mid, role_revision } => {
                return self.space_privacy(&mid, role_revision);
            }
            Query::SaveSpacePrivacy {
                mid,
                role_revision,
                values,
            } => {
                return self.save_space_privacy(&mid, role_revision, &values);
            }
            Query::ProfileDetails { mid, role_revision } => {
                return self.profile_details(&mid, role_revision);
            }
            Query::EditProfile {
                mid,
                role_revision,
                edit,
            } => {
                return self.edit_profile(&mid, role_revision, edit);
            }
            Query::UpowerRank {
                mid,
                privilege,
                role_revision,
            } => {
                return self.upower_rank(&mid, privilege, role_revision);
            }
            Query::MemberGuard {
                mid,
                page,
                role_revision,
            } => {
                return self.member_guard(&mid, page, role_revision);
            }
            Query::CreatorOpus {
                mid,
                page,
                offset,
                filter,
                role_revision,
            } => return self.creator_opus(&mid, page, offset.as_deref(), &filter, role_revision),
            Query::CreatorCollectionVideos {
                mid,
                kind,
                id,
                page,
                reverse,
                role_revision,
            } => {
                return self.creator_collection_videos(
                    &mid,
                    kind,
                    &id,
                    page,
                    reverse,
                    role_revision,
                );
            }
            Query::SetFollowing {
                mid,
                selected,
                role_revision,
            } => {
                return self.set_following(&mid, selected, role_revision);
            }
            Query::DynamicAuthors {
                offset,
                role_revision,
            } => return self.dynamic_authors(offset.as_deref(), role_revision),
            Query::Dynamics {
                feed,
                offset,
                role_revision,
            } => serde_json::to_value(self.dynamics(feed, offset.as_deref(), role_revision)?),
            Query::DynamicDetail { id, role_revision } => {
                serde_json::to_value(self.dynamic_detail(&id, role_revision)?)
            }
            Query::Bubble {
                id,
                category,
                sort,
                page,
                role_revision,
            } => return self.bubble(&id, category.as_deref(), sort, page, role_revision),
            Query::RecommendedTopics { recommend_revision } => {
                return self.recommended_topics(recommend_revision);
            }
            Query::SearchPublishTopics {
                keyword,
                page,
                role_revision,
            } => return self.search_publish_topics(&keyword, page, role_revision),
            Query::DynamicTopic { id, role_revision } => {
                return self.dynamic_topic(&id, role_revision);
            }
            Query::SetTopicReaction {
                id,
                kind,
                active,
                role_revision,
            } => return self.set_topic_reaction(&id, kind, active, role_revision),
            Query::DynamicTopicFeed {
                id,
                sort,
                offset,
                role_revision,
                recommend_revision,
            } => serde_json::to_value(self.dynamic_topic_feed(
                &id,
                sort,
                offset.as_deref(),
                role_revision,
                recommend_revision,
            )?),
            Query::DynamicTopicFold {
                id,
                sort,
                role_revision,
                recommend_revision,
            } => {
                return self.dynamic_topic_fold(&id, sort, role_revision, recommend_revision);
            }
            Query::DynamicMentions {
                keyword,
                role_revision,
            } => {
                return self.dynamic_mentions(&keyword, role_revision);
            }
            Query::DynamicActivity {
                id,
                kind,
                page,
                offset,
                role_revision,
            } => return self.dynamic_activity(&id, kind, page, offset.as_deref(), role_revision),
            Query::SetDynamicLike {
                id,
                liked,
                role_revision,
            } => serde_json::to_value(self.set_dynamic_like(&id, liked, role_revision)?),
            Query::UploadDynamicPicture {
                data,
                purpose,
                role_revision,
            } => {
                serde_json::to_value(self.upload_dynamic_picture(&data, purpose, role_revision)?)
            }
            Query::DynamicVoteDraft { id, role_revision } => {
                serde_json::to_value(self.dynamic_vote_draft(&id, role_revision)?)
            }
            Query::SaveDynamicVote {
                id,
                draft,
                role_revision,
            } => return self.save_dynamic_vote(id.as_deref(), draft, role_revision),
            Query::PublishDynamic(request) => serde_json::to_value(self.publish_dynamic(request)?),
            Query::Messages {
                request,
                role_revision,
            } => return self.messages(request, role_revision),
            Query::Comments(read) => return self.comments(read),
            Query::CommentDynamicId {
                subject,
                role_revision,
            } => serde_json::to_value(self.comment_dynamic_id(&subject, role_revision)?),
            Query::CommentWrite {
                subject,
                role_revision,
                request,
            } => return self.comment_write(&subject, role_revision, request),
            Query::Detail { input } => return self.detail(&input),
            Query::Media {
                bvid,
                cid,
                quality,
                line,
            } => serde_json::to_value(self.media(bvid, cid, quality, line)?),
            Query::Seasons { cinema, page } => return self.seasons(cinema, page),
            Query::SeasonConditions { kind } => return self.season_conditions(kind),
            Query::SeasonIndex {
                kind,
                page,
                filters,
            } => return self.season_index(kind, page, filters),
            Query::SeasonTimeline => return self.season_timeline(),
            Query::FollowedSeasons { cinema, page } => return self.followed_seasons(cinema, page),
            Query::SeasonFollow { id } => return self.season_follow(&id),
            Query::SetSeasonFollow {
                id,
                selected,
                role_revision,
            } => {
                return self.set_season_follow(&id, selected, role_revision);
            }
            Query::EpisodeResume { id, cid } => return self.episode_resume(&id, &cid),
            Query::EpisodeMedia {
                id,
                cid,
                quality,
                line,
            } => serde_json::to_value(self.episode_media(&id, cid, quality, line)?),
            Query::CourseMedia {
                season_id,
                id,
                cid,
                quality,
                line,
            } => serde_json::to_value(self.course_media(&season_id, &id, cid, quality, line)?),
            Query::OnlineTotal {
                bvid,
                cid,
                role_revision,
            } => return self.online_total(&bvid, &cid, role_revision),
            Query::PlaybackMetadata {
                bvid,
                cid,
                episode,
                role_revision,
            } => serde_json::to_value(self.playback_metadata(
                &bvid,
                &cid,
                episode.as_deref(),
                role_revision,
            )?),
            Query::SubtitleTracks { bvid, cid, episode } => serde_json::to_value(
                self.playback_metadata(&bvid, &cid, episode.as_deref(), None)?
                    .tracks,
            ),
            Query::SubtitleCues { token } => serde_json::to_value(self.subtitle_cues(token)?),
            Query::LiveAreas => return self.live_areas(),
            Query::LiveRooms {
                page,
                channel,
                area,
            } => return self.live_rooms(page, channel, area),
            Query::FollowedLiveRooms {
                page,
                role_revision,
            } => {
                return self.followed_live_rooms(page, role_revision);
            }
            Query::LiveMedia { room, line } => serde_json::to_value(self.live_media(&room, line)?),
            Query::LiveChat { room } => return self.live_chat(&room),
            Query::LiveEmotes {
                room,
                role_revision,
            } => return self.live_emotes(&room, role_revision),
            Query::SendLiveChat {
                room,
                role_revision,
                content,
            } => return self.send_live_chat(&room, role_revision, content),
            Query::LiveBlockRules {
                room,
                role_revision,
            } => return self.live_block_rules(&room, role_revision),
            Query::ChangeLiveBlock {
                room,
                role_revision,
                rule,
                remove,
            } => return self.change_live_block(&room, role_revision, rule, remove),
            Query::OfflineIndex => return self.downloads.snapshot(),
            Query::OfflineMedia { id } => serde_json::to_value(self.offline_media(&id)?),
            Query::SaveOfflineProgress {
                ticket,
                position_ms,
            } => {
                self.managed()?
                    .save_playback(ticket, position_ms, self.downloads.revision())?;
                return Ok(Value::Null);
            }
            Query::DownloadJobs => serde_json::to_value(self.managed()?.snapshot()?),
            Query::DownloadProgress { id } => serde_json::to_value(self.managed()?.progress(&id)?),
            Query::CreateDownload { job } => serde_json::to_value(self.create_download(job)?),
            Query::StartDownload { id } => return self.start_download(&id),
            Query::PauseDownload { id } => {
                self.managed()?.pause(&id)?;
                Ok(Value::Null)
            }
            Query::RemoveDownload { id } => {
                self.managed()?.remove(&id)?;
                Ok(Value::Null)
            }
            Query::Resume { bvid, cid } => return self.resume(&bvid, &cid),
            Query::History { max, viewed, owner } => return self.history(&max, &viewed, owner),
            Query::SearchHistory {
                keyword,
                page,
                owner,
            } => return self.search_history(&keyword, page, owner),
            Query::HistoryStatus { owner } => return self.history_status(owner).map(Value::Bool),
            Query::ManageHistory { owner, change } => {
                serde_json::to_value(self.manage_history(owner, change)?)
            }
            Query::Report {
                bvid,
                cid,
                seconds,
                role_revision,
                season,
            } => return self.report(&bvid, &cid, seconds, role_revision, season.as_ref()),
            Query::Folders { aid, role_revision } => {
                return self.folders(aid.as_deref(), role_revision);
            }
            Query::HideSubscriptionMedia {
                kind,
                id,
                aids,
                role_revision,
            } => return self.hide_subscription_media(kind, &id, aids, role_revision),
            Query::SubscriptionContents {
                kind,
                id,
                page,
                role_revision,
            } => return self.subscription_contents(kind, &id, page, role_revision),
            Query::SubscriptionAvailability { aid, role_revision } => {
                return self.subscription_availability(&aid, role_revision);
            }
            Query::SubscriptionSeason {
                id,
                page,
                role_revision,
            } => return self.subscription_season(&id, page, role_revision),
            Query::FolderDirectory {
                page,
                role_revision,
                collected,
                mid,
            } => return self.folder_directory(page, role_revision, collected, mid.as_deref()),
            Query::CreatorFolderVideos {
                kind,
                id,
                page,
                keyword,
                order,
                role_revision,
            } => {
                return self.creator_folder_videos(
                    kind,
                    &id,
                    page,
                    &keyword,
                    &order,
                    role_revision,
                );
            }
            Query::Folder {
                collected,
                id,
                page,
                keyword,
                order,
                role_revision,
            } => return self.folder(&id, page, &keyword, &order, role_revision, collected),
            Query::FolderInfo { id, role_revision } => {
                serde_json::to_value(self.folder_info(&id, role_revision)?)
            }
            Query::SubscriptionState {
                target,
                role_revision,
            } => {
                return self
                    .subscription_state(target, role_revision)
                    .map(Value::Bool);
            }
            Query::Subscribe {
                kind,
                id,
                role_revision,
            } => serde_json::to_value(self.set_subscription(kind, &id, true, role_revision)?),
            Query::Unsubscribe {
                kind,
                id,
                role_revision,
            } => serde_json::to_value(self.set_subscription(kind, &id, false, role_revision)?),
            Query::ManageFolder {
                change,
                role_revision,
            } => serde_json::to_value(self.manage_folder(change, role_revision)?),
            Query::WatchLater {
                page,
                keyword,
                viewed,
                ascending,
                role_revision,
            } => return self.watch_later(page, &keyword, viewed, ascending, role_revision),
            Query::ManageWatchLater {
                change,
                role_revision,
            } => serde_json::to_value(self.manage_watch_later(change, role_revision)?),
            Query::SaveWatchLater {
                aid,
                selected,
                role_revision,
            } => return self.save_watch_later(aid, selected, role_revision),
            Query::VideoReaction {
                aid,
                role_revision,
                request,
            } => return self.video_reaction(&aid, role_revision, request),
            Query::Favorite {
                aid,
                folder,
                selected,
                role_revision,
            } => {
                return self.favorite(&aid, &folder, selected, role_revision);
            }
        };
        response.map_err(|_| "无法读取视频信息".into())
    }

    pub fn take_plan(&self, ticket: u32) -> Option<MediaPlan> {
        let plan = {
            let mut plans = self.plans.lock().ok()?;
            plans.retain(|(issued, _)| issued.elapsed() < PLAN_TTL);
            let index = plans.iter().position(|(_, plan)| plan.ticket == ticket)?;
            plans.remove(index)?.1
        };
        match plan.kind {
            MediaKind::Vod => self.check_role(Role::Video, plan.role_revision).ok()?,
            MediaKind::Live => self.check_role(Role::Heartbeat, plan.role_revision).ok()?,
            MediaKind::Offline => {
                if plan.role_revision.is_some() && self.downloads.revision() != plan.role_revision {
                    return None;
                }
                if let Some(storage) = &self.managed_downloads {
                    storage
                        .begin_playback(&plan.cid, ticket, plan.role_revision)
                        .ok()?;
                } else if plan.role_revision.is_none() {
                    return None;
                }
            }
        }
        Some(plan)
    }

    fn role_account(&self, role: Role) -> Option<RoleAccount> {
        self.profile.as_ref()?.role_account(role).ok()
    }

    // Public space reads can be anonymous. A guest request must never inherit
    // an account assigned while it was waiting for the host.
    fn main_reader(&self, expected: Option<u32>) -> Result<Option<RoleAccount>> {
        let session = self
            .profile
            .as_ref()
            .map(|profile| profile.role_account(Role::Main))
            .transpose()?;
        if credentials(&session).and(role_revision(&session)) != expected {
            return Err("主账号已变更，请刷新页面".into());
        }
        Ok(session)
    }

    fn recommend_reader(&self, expected: Option<u32>) -> Result<Option<RoleAccount>> {
        let reader = self
            .profile
            .as_ref()
            .map(|profile| profile.role_account(Role::Recommend))
            .transpose()?;
        let current = match expected {
            Some(_) => role_revision(&reader) == expected,
            None => credentials(&reader).is_none(),
        };
        if !current {
            return Err("推荐账号已变更，请刷新页面".into());
        }
        Ok(reader)
    }

    fn check_role(&self, role: Role, expected: Option<u32>) -> Result<()> {
        if role_revision(&self.role_account(role)) != expected {
            return Err("账号用途已变更，请重新加载".into());
        }
        Ok(())
    }

    fn recommendations(&self, page: u32) -> Result<VideoPage> {
        let page = valid_page(page)?;
        let filter = self.discovery_account();
        let session = self.role_account(Role::Recommend);
        let data = self.signed_role(
            "/x/web-interface/wbi/index/top/feed/rcmd",
            &[
                ("fresh_idx", &page.to_string()),
                ("ps", &PAGE_SIZE.to_string()),
                ("y_num", "4"),
            ],
            Role::Recommend,
            &session,
        )?;
        let entries = data["item"].as_array().ok_or("推荐响应缺少视频列表")?;
        let items = self.filtered_cards(entries, &filter)?;
        self.check_role(Role::Recommend, role_revision(&session))?;
        Ok(VideoPage {
            has_more: !entries.is_empty(),
            items,
        })
    }

    fn detail(&self, input: &str) -> Result<Value> {
        if let Some(id) = input.strip_prefix("offline:") {
            return serde_json::to_value(self.offline_detail(id)?)
                .map_err(|_| "无法读取下载详情".into());
        }
        let mut link = content_link(input)?;
        if let ContentLink::Short(url, requested) = link {
            let response = self
                .agent
                .get(url.as_str())
                .header("user-agent", USER_AGENT)
                .call()
                .map_err(request_error)?;
            let target = response
                .headers()
                .get("location")
                .and_then(|header| header.to_str().ok())
                .ok_or("短链接没有指向可打开的内容")?;
            let resolved = url.join(target).map_err(|_| "无法识别短链接目标")?;
            link = content_link(resolved.as_str())?;
            if let ContentLink::Video(_, part) = &mut link {
                *part = requested.or(*part);
            }
        }
        match link {
            ContentLink::Video(id, part) => serde_json::to_value(self.video_detail(&id, part)?),
            ContentLink::Season(id) => serde_json::to_value(self.season_detail(&id)?),
            ContentLink::Course(id) => serde_json::to_value(self.course_detail(&id)?),
            ContentLink::Live(id) => serde_json::to_value(self.live_detail(&id)?),
            ContentLink::Bubble(id) => return Ok(serde_json::json!({"bubble": id})),
            ContentLink::Music(id) => return Ok(serde_json::json!({"music": id})),
            ContentLink::Opus(id) => serde_json::to_value(self.opus(&id)?),
            ContentLink::Article(id) => serde_json::to_value(self.article(&id)?),
            ContentLink::ArticleCollection(id) => {
                serde_json::to_value(self.article_collection(&id)?)
            }
            ContentLink::Short(..) => return Err("短链接没有指向可打开的内容".into()),
        }
        .map_err(|_| "无法读取详情".into())
    }

    fn video_detail(&self, id: &str, requested: Option<u32>) -> Result<Detail> {
        let parameters = if let Some(aid) = id.strip_prefix("av") {
            [("aid", aid)]
        } else {
            [("bvid", id)]
        };
        let data = self.signed("/x/web-interface/wbi/view", parameters)?;
        let video = card(&data).ok_or("详情缺少视频信息")?;
        let parts: Vec<_> = data["pages"]
            .as_array()
            .ok_or("视频没有可播放的分 P")?
            .iter()
            .filter_map(|value| {
                let number = u32::try_from(value["page"].as_u64()?).ok()?;
                Some(Part {
                    cid: value["cid"].as_u64().filter(|cid| *cid > 0)?.to_string(),
                    number,
                    title: value["part"].as_str().unwrap_or_default().to_owned(),
                    episode_id: None,
                    episode_bvid: None,
                    episode_aid: None,
                })
            })
            .collect();
        let selected = if let Some(number) = requested {
            parts.iter().find(|part| part.number == number)
        } else {
            parts.first()
        }
        .ok_or("找不到链接指定的分 P")?
        .cid
        .clone();
        Ok(Detail {
            aid: data["aid"]
                .as_u64()
                .filter(|aid| *aid > 0)
                .map(|aid| aid.to_string()),
            intro: Some(VideoIntro::from_view(&data)),
            coin_limit: reactions::coin_limit(&data["copyright"]),
            author_id: library::number_string(&data["owner"]["mid"]),
            is_season: false,
            season: None,
            course: None,
            live: None,
            offline: None,
            collection: discovery::collection(&data["ugc_season"]),
            video,
            description: data["desc"].as_str().unwrap_or_default().to_owned(),
            parts,
            selected,
            explicit_part: requested.is_some(),
        })
    }

    fn media(
        &self,
        bvid: String,
        cid: String,
        quality: Option<u64>,
        line: usize,
    ) -> Result<MediaTicket> {
        if !valid_bvid(&bvid) || !positive_id(&cid) {
            return Err("视频或分 P 标识无效".into());
        }
        let session = self.role_account(Role::Video);
        let data = self.play_url(&bvid, &cid, Role::Video, &session)?;
        self.dash_ticket(bvid, cid, &data, role_revision(&session), quality, line)
    }

    fn dash_ticket(
        &self,
        bvid: String,
        cid: String,
        data: &Value,
        role_revision: Option<u32>,
        requested: Option<u64>,
        line: usize,
    ) -> Result<MediaTicket> {
        let dash = &data["dash"];
        let (preferred, audio_id) = self
            .profile
            .as_ref()
            .and_then(|profile| profile.playback_quality().ok())
            .unwrap_or((64, None));
        let (quality, qualities, video) = video_quality(&dash["video"], requested, preferred)?;
        let audio = audio_quality(&dash["audio"], audio_id).ok_or("此视频没有可用的 AAC 音频轨")?;
        // The two tracks can have different mirror counts. Keep each signed
        // URL verbatim and reuse a single-source track across all lines.
        let lines = video.len().max(audio.len());
        let index = line % lines;
        let mut ticket = self.store_ticket(MediaPlan {
            ticket: 0,
            bvid,
            cid,
            video: video[index % video.len()].to_owned(),
            audio: Some(audio[index % audio.len()].to_owned()),
            kind: MediaKind::Vod,
            role_revision,
        })?;
        ticket.quality = Some(quality);
        ticket.qualities = qualities;
        ticket.line = (lines > 1).then_some(index);
        Ok(ticket)
    }

    fn store_ticket(&self, mut plan: MediaPlan) -> Result<MediaTicket> {
        let ticket = self.next_ticket.fetch_add(1, Ordering::Relaxed);
        plan.ticket = ticket;
        let mut plans = self.plans.lock().map_err(|_| "无法创建播放会话")?;
        plans.retain(|(issued, _)| issued.elapsed() < PLAN_TTL);
        if plans.len() == 16 {
            plans.pop_front();
        }
        plans.push_back((Instant::now(), plan));
        Ok(MediaTicket {
            ticket,
            resume_ms: None,
            quality: None,
            qualities: Vec::new(),
            line: None,
        })
    }

    fn play_url(
        &self,
        bvid: &str,
        cid: &str,
        role: Role,
        session: &Option<RoleAccount>,
    ) -> Result<Value> {
        self.signed_role(
            "/x/player/wbi/playurl",
            &[
                ("bvid", bvid),
                ("cid", cid),
                (
                    "qn",
                    if matches!(role, Role::Video) {
                        "120"
                    } else {
                        "64"
                    },
                ),
                ("fnval", "16"),
                ("fnver", "0"),
                ("fourk", "0"),
            ],
            role,
            session,
        )
    }

    fn signed<const N: usize>(&self, path: &str, parameters: [(&str, &str); N]) -> Result<Value> {
        let path = self.signed_path(path, parameters)?;
        Self::decode_data(self.get_bytes(&path)?)
    }

    fn signed_role(
        &self,
        path: &str,
        parameters: &[(&str, &str)],
        role: Role,
        session: &Option<RoleAccount>,
    ) -> Result<Value> {
        self.signed_role_from(path, parameters, role, session, REFERER)
    }

    fn signed_role_from(
        &self,
        path: &str,
        parameters: &[(&str, &str)],
        role: Role,
        session: &Option<RoleAccount>,
        referer: &str,
    ) -> Result<Value> {
        let path = self.signed_path(path, parameters.iter().copied())?;
        let revision = role_revision(session);
        self.check_role(role, revision)?;
        let result = self.get_url(
            &format!("{}{path}", self.origin),
            referer,
            credentials(session),
            REQUEST_TIMEOUT,
        );
        self.check_role(role, revision)?;
        Self::decode_data(result?)
    }

    fn decode_data(bytes: Vec<u8>) -> Result<Value> {
        let response = serde_json::from_slice(&bytes).map_err(|_| "服务端返回了无法读取的响应")?;
        checked_data(response)
    }

    fn signed_path<'a>(
        &self,
        path: &str,
        parameters: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) -> Result<String> {
        let query = self.signed_params(parameters)?;
        Ok(format!("{path}?{query}"))
    }

    fn signed_params<'a>(
        &self,
        parameters: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) -> Result<String> {
        let key = self.signing_key()?;
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "系统时间无效")?
            .as_secs();
        Ok(sign(parameters, &key, timestamp))
    }

    fn signing_key(&self) -> Result<String> {
        if let Some((time, key)) = self
            .signing_key
            .lock()
            .map_err(|_| "无法读取视频服务签名")?
            .as_ref()
            && time.elapsed() < WBI_KEY_TTL
        {
            return Ok(key.clone());
        }
        // The anonymous navigation response carries the WBI keys alongside code -101.
        let bytes = self.get_bytes("/x/web-interface/nav")?;
        let response: Value = serde_json::from_slice(&bytes).map_err(|_| "视频服务未返回签名")?;
        let key_urls = &response["data"]["wbi_img"];
        let image = key_from_url(&key_urls["img_url"]).ok_or("视频服务未返回签名")?;
        let sub = key_from_url(&key_urls["sub_url"]).ok_or("视频服务未返回签名")?;
        let original = image + &sub;
        let key: String = WBI_ORDER
            .iter()
            .map(|&index| char::from(original.as_bytes()[index]))
            .collect();
        *self
            .signing_key
            .lock()
            .map_err(|_| "无法保存视频服务签名")? = Some((Instant::now(), key.clone()));
        Ok(key)
    }

    fn get_bytes(&self, path: &str) -> Result<Vec<u8>> {
        self.get_bytes_for(path, None)
    }

    fn get_data_for(
        &self,
        path: &str,
        parameters: &[(&str, &str)],
        account: Option<&Credentials>,
    ) -> Result<Value> {
        self.get_data_from(path, parameters, account, REFERER)
    }

    fn get_data_from(
        &self,
        path: &str,
        parameters: &[(&str, &str)],
        account: Option<&Credentials>,
        referer: &str,
    ) -> Result<Value> {
        let query: String = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(parameters.iter().copied())
            .finish();
        Self::decode_data(self.get_url(
            &format!("{}{path}?{query}", self.origin),
            referer,
            account,
            REQUEST_TIMEOUT,
        )?)
    }

    fn get_bytes_for(&self, path: &str, account: Option<&Credentials>) -> Result<Vec<u8>> {
        self.get_url(
            &format!("{}{path}", self.origin),
            REFERER,
            account,
            REQUEST_TIMEOUT,
        )
    }

    fn get_url(
        &self,
        url: &str,
        referer: &str,
        account: Option<&Credentials>,
        timeout: Duration,
    ) -> Result<Vec<u8>> {
        let mut request = self
            .agent
            .get(url)
            .config()
            .timeout_global(Some(timeout))
            .build()
            .header("user-agent", USER_AGENT)
            .header("referer", referer);
        if let Some(base) = [REFERER, SPACE_REFERER]
            .into_iter()
            .find(|&base| referer != base && referer.starts_with(base))
        {
            request = request.header("origin", base.trim_end_matches('/'));
        }
        if let Some(account) = account {
            request = request.header("cookie", account.cookie_header().as_str());
        }
        let mut response = request.call().map_err(request_error)?;
        response
            .body_mut()
            .with_config()
            .limit(RESPONSE_LIMIT)
            .read_to_vec()
            .map_err(|_| "读取视频服务响应失败".into())
    }
}

fn role_revision(session: &Option<RoleAccount>) -> Option<u32> {
    session.as_ref().map(|session| session.revision)
}

fn credentials(session: &Option<RoleAccount>) -> Option<&Credentials> {
    session.as_ref()?.credentials.as_deref()
}

fn request_error(error: ureq::Error) -> String {
    match error {
        ureq::Error::StatusCode(status) => format!("请求失败（HTTP {status}）"),
        ureq::Error::Timeout(_) => "请求超时，请重试".into(),
        _ => "无法连接服务，请检查网络后重试".into(),
    }
}

fn main_login(response: Value, uid: &str) -> Result<bool> {
    if response["code"].as_i64() == Some(-101) {
        return Ok(false);
    }
    let data = checked_data(response)?;
    match data["isLogin"].as_bool() {
        Some(false) => Ok(false),
        Some(true) => {
            let mid = blacklist::uid(&data["mid"]).ok_or("登录状态缺少账号信息")?;
            if mid.to_string() != uid {
                return Err("登录身份与主账号不一致，请更新凭据".into());
            }
            Ok(true)
        }
        None => Err("服务响应缺少登录状态".into()),
    }
}

fn checked_data(mut response: Value) -> Result<Value> {
    match response["code"].as_i64() {
        Some(0) if !response["data"].is_null() => Ok(response["data"].take()),
        Some(-101) => Err("此内容需要登录".into()),
        Some(-352) => Err("服务端要求额外验证，请检查登录状态或稍后重试（-352）".into()),
        Some(-404) => Err("此内容不可用".into()),
        Some(62002 | 62004) => Err("此视频不可用".into()),
        Some(code) => Err(format!("暂未获取内容，请稍后重试（{code}）")),
        None => Err("服务响应缺少状态".into()),
    }
}

fn key_from_url(value: &Value) -> Option<String> {
    let url = Url::parse(value.as_str()?).ok()?;
    let (name, _) = url.path_segments()?.next_back()?.rsplit_once('.')?;
    (name.len() == 32 && name.bytes().all(|byte| byte.is_ascii_hexdigit())).then(|| name.to_owned())
}

fn sign<'a>(
    values: impl IntoIterator<Item = (&'a str, &'a str)>,
    key: &str,
    timestamp: u64,
) -> String {
    let mut parameters: BTreeMap<_, _> = values
        .into_iter()
        .map(|(name, value)| (name, value.replace(['!', '\'', '(', ')', '*'], "")))
        .collect();
    parameters.insert("wts", timestamp.to_string());
    let mut query = String::new();
    for (name, value) in parameters {
        if !query.is_empty() {
            query.push('&');
        }
        query.push_str(name);
        query.push('=');
        for byte in value.bytes() {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
                query.push(char::from(byte));
            } else {
                write!(&mut query, "%{byte:02X}").expect("writing to a String cannot fail");
            }
        }
    }
    let mut digest = Md5::new();
    digest.update(&query);
    digest.update(key);
    format!("{query}&w_rid={:x}", digest.finalize())
}

// Offsets advance by the requested page size, even when the last page is
// short or some raw entries cannot be rendered as cards.
fn has_next_page(page: u32, raw_len: usize, total: Option<u64>) -> bool {
    has_next_page_of_size(page, PAGE_SIZE, raw_len, total)
}

fn has_next_page_of_size(page: u32, size: usize, raw_len: usize, total: Option<u64>) -> bool {
    raw_len > 0
        && total.map_or(raw_len >= size, |count| {
            u64::from(page) * (size as u64) < count
        })
}

fn valid_page(page: u32) -> Result<u32> {
    (1..=100)
        .contains(&page)
        .then_some(page)
        .ok_or_else(|| "页码超出范围".into())
}

fn valid_bvid(value: &str) -> bool {
    value.len() == 12
        && value.starts_with("BV")
        && value
            .bytes()
            .skip(2)
            .all(|byte| byte.is_ascii_alphanumeric())
}

// A detail can be reopened while its write is still in flight. Keep reads and
// writes for that account and subject behind the write until the HTTP call ends.
fn with_access<K: Eq + std::hash::Hash + Clone>(
    writes: &Mutex<HashSet<K>>,
    key: K,
    writing: bool,
    run: impl FnOnce() -> Result<Value>,
) -> Result<Value> {
    {
        let mut active = writes.lock().map_err(|_| "无法获取互动状态")?;
        if active.contains(&key) {
            return Err("互动处理中，请稍后刷新".into());
        }
        if writing {
            active.insert(key.clone());
        }
    }
    let result = run();
    if writing && let Ok(mut active) = writes.lock() {
        active.remove(&key);
    }
    result
}

fn positive_id(value: &str) -> bool {
    value.bytes().all(|byte| byte.is_ascii_digit())
        && value.parse::<u64>().is_ok_and(|number| number > 0)
}

fn video_id(value: &str) -> bool {
    valid_bvid(value) || value.strip_prefix("av").is_some_and(positive_id)
}

enum ContentLink {
    Video(String, Option<u32>),
    Season(String),
    Course(String),
    Live(String),
    Bubble(String),
    Music(String),
    Opus(String),
    Article(String),
    ArticleCollection(String),
    Short(Url, Option<u32>),
}

fn season_id(value: &str) -> bool {
    value
        .strip_prefix("ss")
        .or_else(|| value.strip_prefix("ep"))
        .is_some_and(positive_id)
}

fn content_link(input: &str) -> Result<ContentLink> {
    let input = input.trim();
    if video_id(input) {
        return Ok(ContentLink::Video(input.to_owned(), None));
    }
    if season_id(input) {
        return Ok(ContentLink::Season(input.to_owned()));
    }
    if let Some(id) = input.strip_prefix("pugv").filter(|id| season_id(id)) {
        return Ok(ContentLink::Course(id.to_owned()));
    }
    if let Some(room) = input.strip_prefix("live").filter(|id| positive_id(id)) {
        return Ok(ContentLink::Live(room.to_owned()));
    }
    if let Some(id) = article::cv_id(input) {
        return Ok(ContentLink::Article(id.to_owned()));
    }
    if let Some(id) = article::rl_id(input) {
        return Ok(ContentLink::ArticleCollection(id.to_owned()));
    }
    let invalid = "请输入 B 站视频、番剧、直播、专栏、图文、小站或音乐链接，或对应编号";
    if input.len() > 2048 {
        return Err(invalid.into());
    }
    let mut url = Url::parse(input).map_err(|_| invalid)?;
    if !matches!(url.scheme(), "http" | "https")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(invalid.into());
    }
    if url.host_str() == Some("music.bilibili.com") {
        return music::link(&url).ok_or_else(|| "音乐链接无效".into());
    }
    let page = url
        .query_pairs()
        .find(|(name, _)| name == "p")
        .map(|(_, value)| {
            value
                .parse::<u32>()
                .ok()
                .filter(|page| *page > 0)
                .ok_or("分 P 编号无效")
        })
        .transpose()?;
    match url.host_str() {
        Some("live.bilibili.com") => {
            let mut segments = url.path_segments().ok_or(invalid)?;
            let id = segments
                .next()
                .filter(|id| positive_id(id))
                .ok_or(invalid)?;
            if segments.all(str::is_empty) {
                return Ok(ContentLink::Live(id.to_owned()));
            }
            Err(invalid.into())
        }
        Some("b23.tv") if url.path().len() > 1 => {
            url.set_scheme("https").map_err(|()| invalid)?;
            Ok(ContentLink::Short(url, page))
        }
        Some("www.bilibili.com" | "m.bilibili.com" | "bilibili.com") => {
            let mut segments = url.path_segments().ok_or(invalid)?;
            let section = segments.next();
            if matches!(section, Some("bubble" | "opus")) {
                if section == Some("bubble") && segments.next() != Some("home") {
                    return Err(invalid.into());
                }
                let id = segments
                    .next()
                    .filter(|id| crate::profile::valid_uid(id))
                    .ok_or(invalid)?;
                if !segments.all(str::is_empty) {
                    return Err(invalid.into());
                }
                return Ok(if section == Some("bubble") {
                    ContentLink::Bubble(id.to_owned())
                } else {
                    ContentLink::Opus(id.to_owned())
                });
            }
            if section == Some("read") {
                let link = match segments.next().ok_or(invalid)? {
                    "readlist" | "mobile-readlist" => {
                        let id = segments.next().and_then(article::rl_id).ok_or(invalid)?;
                        ContentLink::ArticleCollection(id.to_owned())
                    }
                    cv => ContentLink::Article(article::cv_id(cv).ok_or(invalid)?.to_owned()),
                };
                if segments.all(str::is_empty) {
                    return Ok(link);
                }
                return Err(invalid.into());
            }
            if matches!(section, Some("bangumi" | "cheese")) && segments.next() == Some("play") {
                if let Some(id) = segments.next().filter(|id| season_id(id))
                    && segments.all(str::is_empty)
                {
                    return Ok(if section == Some("cheese") {
                        ContentLink::Course(id.to_owned())
                    } else {
                        ContentLink::Season(id.to_owned())
                    });
                }
                return Err(invalid.into());
            }
            let id = segments.next().filter(|id| video_id(id));
            if let (Some("video"), Some(id)) = (section, id)
                && segments.all(str::is_empty)
            {
                return Ok(ContentLink::Video(id.to_owned(), page));
            }
            Err(invalid.into())
        }
        _ => Err(invalid.into()),
    }
}

fn strip_highlights(text: &str) -> String {
    text.replace("<em class=\"keyword\">", "")
        .replace("<em class='keyword'>", "")
        .replace("</em>", "")
}

fn card(value: &Value) -> Option<VideoCard> {
    let bvid = value["bvid"].as_str().filter(|id| valid_bvid(id))?;
    media_card(value, bvid)
}

fn media_card(value: &Value, bvid: &str) -> Option<VideoCard> {
    let title = value["title"]
        .as_str()
        .map(strip_highlights)
        .filter(|title| !title.trim().is_empty())?;
    let author = value["author"]
        .as_str()
        .or_else(|| value["author_name"].as_str())
        .or_else(|| value["owner"]["name"].as_str())
        .or_else(|| value["upper"]["name"].as_str())
        .unwrap_or_default();
    let cover = value["pic"]
        .as_str()
        .or_else(|| value["cover"].as_str())
        .and_then(|path| thumbnail(path, "480w_270h_1c"));
    Some(VideoCard {
        bvid: bvid.to_owned(),
        title,
        author: author.to_owned(),
        cover,
    })
}

fn thumbnail(path: &str, size: &str) -> Option<String> {
    let mut image = image_source(path)?;
    write!(&mut image, "@{size}.webp").ok()?;
    Some(image)
}

fn image_source(path: &str) -> Option<String> {
    let url = Url::options()
        .base_url(Url::parse(REFERER).ok().as_ref())
        .parse(path)
        .ok()?;
    let host = url.host_str()?;
    let path = url.path();
    let allowed = host.ends_with(".hdslb.com")
        || (host == "archive.biliimg.com" && path.starts_with("/bfs/archive/"));
    (allowed && !path.contains('@')).then(|| format!("https://{host}{path}"))
}

fn audio_quality(tracks: &Value, preferred: Option<u32>) -> Option<Vec<&str>> {
    // AAC quality IDs are ordered by bitrate. Lossless and Dolby IDs are
    // separate formats, so an imported preference for either uses the best AAC.
    if let Some(limit @ (30216 | 30232 | 30280)) = preferred {
        let matched = select_track(tracks, "mp4a", |track| {
            let id = track["id"].as_u64()?;
            (matches!(id, 30216 | 30232 | 30280) && id <= u64::from(limit)).then_some(id)
        });
        if matched.is_some() {
            return matched;
        }
    }
    select_track(tracks, "mp4a", |track| {
        track["bandwidth"].as_u64().or_else(|| track["id"].as_u64())
    })
}

fn video_quality(
    tracks: &Value,
    requested: Option<u64>,
    preferred: u8,
) -> Result<(u64, Vec<u64>, Vec<&str>)> {
    let mut qualities: Vec<u64> = tracks
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|track| {
            track_urls(track, "avc")?;
            track["id"]
                .as_u64()
                .filter(|quality| (1..=127).contains(quality))
        })
        .collect();
    qualities.sort_unstable();
    qualities.dedup();
    let quality = match requested {
        Some(requested) if qualities.contains(&requested) => requested,
        Some(_) => return Err("当前账号没有此画质的 H.264 播放源".into()),
        None => *qualities
            .iter()
            .rev()
            .find(|quality| **quality <= u64::from(preferred))
            .or(qualities.first())
            .ok_or("此视频没有可用的 H.264 视频轨")?,
    };
    let video = select_track(tracks, "avc", |track| {
        (track["id"].as_u64() == Some(quality))
            .then(|| track["bandwidth"].as_u64().unwrap_or_default())
    })
    .ok_or("此视频没有可用的 H.264 视频轨")?;
    Ok((quality, qualities, video))
}

fn select_track<'a>(
    tracks: &'a Value,
    codec: &str,
    rank: impl Fn(&Value) -> Option<u64>,
) -> Option<Vec<&'a str>> {
    tracks
        .as_array()?
        .iter()
        .filter_map(|track| Some((rank(track)?, track_urls(track, codec)?)))
        .max_by_key(|(priority, _)| *priority)
        .map(|(_, urls)| urls)
}

fn track_urls<'a>(track: &'a Value, codec: &str) -> Option<Vec<&'a str>> {
    if !track["codecs"].as_str()?.starts_with(codec) {
        return None;
    }
    let primary = [track["baseUrl"].as_str(), track["base_url"].as_str()]
        .into_iter()
        .flatten();
    let backup = ["backupUrl", "backup_url"]
        .into_iter()
        .filter_map(|key| track[key].as_array())
        .flatten()
        .filter_map(Value::as_str);
    let mut seen = HashSet::new();
    let urls: Vec<_> = primary
        .chain(backup)
        .filter(|value| seen.insert(*value))
        .filter(|value| {
            Url::parse(value).is_ok_and(|url| {
                url.scheme() == "https"
                    && url.domain().is_some()
                    && url.username().is_empty()
                    && url.password().is_none()
                    && !value.chars().any(char::is_control)
            })
        })
        .collect();
    (!urls.is_empty()).then_some(urls)
}

#[cfg(test)]
mod tests {
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    use serde_json::json;

    use super::*;

    #[test]
    fn login_check_distinguishes_expiry_from_identity_and_service_errors() {
        let body = serde_json::json!({"code":0,"data":{"isLogin":true,"mid":"9007199254740999"}});
        assert!(main_login(body.clone(), "9007199254740999").unwrap());
        assert!(main_login(body, "1").is_err());
        assert!(!main_login(serde_json::json!({"code":-101}), "1").unwrap());
        assert!(main_login(serde_json::json!({"code":-352}), "1").is_err());
    }

    #[test]
    fn shared_service_errors_keep_the_code_without_echoing_remote_messages() {
        let error = checked_data(json!({"code": -509, "message": "private"})).unwrap_err();
        assert_eq!(error, "暂未获取内容，请稍后重试（-509）");
    }

    #[test]
    fn video_collections_keep_large_subscription_ids_and_legacy_sections() {
        let mut data = json!({"title":"合集","sections":[{"episodes":[
            {"bvid":"BV1Kb411W75N","title":"首集","cid":77}
        ]}]});
        let read =
            |value: &Value| serde_json::to_value(discovery::collection(value).unwrap()).unwrap();
        let legacy = read(&data);
        assert!(legacy.get("id").is_none());
        assert_eq!(legacy["sections"][0]["entries"][0]["cid"], "77");
        for id in [json!(9007199254740993_u64), json!("9007199254740993")] {
            data["id"] = id;
            assert_eq!(read(&data)["id"], "9007199254740993");
        }
    }

    #[test]
    fn season_detail_projects_editions_and_episode_subjects() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            profile: Some(crate::profile::tests::sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let data = json!({"code":0,"result":{
                "title":"剧集","season_id":"42","rating":{"score":9.5},
                "stat":{"views":1200,"danmakus":4},"cover":"https://invalid.example/test.jpg",
                "seasons":[{"season_id":"42","season_title":"第一季"},{"season_id":43,"title":"第二季"},
                    {"season_id":43,"title":"重复"},{"season_id":"other","title":"无效"}],
                "episodes":[{"aid":9007199254740993_u64,"cid":1,"id":22,"title":"第一集"}]
            }});
            test_http::serve(&listener, &data.to_string(), || {}).0
        });
        let detail = serde_json::to_value(catalog.season_detail("ep22").unwrap()).unwrap();
        assert_eq!(detail["parts"][0]["episodeAid"], "9007199254740993");
        assert_eq!(detail["season"]["score"], 9.5);
        assert_eq!(detail["season"]["editions"].as_array().unwrap().len(), 2);
        assert_eq!(detail["intro"]["danmaku"], 4);
        assert!(detail["video"]["cover"].is_null());
        assert!(server.join().unwrap().contains("ep_id=22"));
    }

    #[test]
    fn timeline_merges_both_feeds_and_keeps_partial_results() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            profile: Some(crate::profile::tests::sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            for index in 0..4 {
                let mut data = json!({"code":0,"result":[{"date":"12-25","is_today":1,
                    "episodes":[{"season_id":42,"episode_id":index+1,"title":"剧集","follow":1}]}]});
                if index == 3 {
                    data = json!({"code":-500});
                }
                let path = test_http::serve(&listener, &data.to_string(), || {}).0;
                let kind = if index % 2 == 0 { 1 } else { 4 };
                assert!(path.contains(&format!("/pgc/web/timeline?types={kind}&before=6&after=6")));
            }
        });
        let full = catalog.season_timeline().unwrap();
        assert_eq!(full["items"][0]["episodes"][1]["episode"], "2");
        assert_eq!(full["partial"], false);
        let partial = catalog.season_timeline().unwrap();
        assert_eq!(partial["items"][0]["episodes"][0]["badge"], "已追番");
        assert_eq!(partial["partial"], true);
        server.join().unwrap();
    }

    #[test]
    fn followed_seasons_stop_at_the_short_final_page() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let catalog = Catalog {
            profile: Some(crate::profile::tests::sample_profile()),
            origin: format!("http://{}", listener.local_addr().unwrap()),
            ..Catalog::default()
        };
        let server = thread::spawn(move || {
            let data =
                json!({"code":0,"data":{"total":21,"list":[{"season_id":42,"title":"剧集"}]}});
            test_http::serve(&listener, &data.to_string(), || {}).0
        });
        let page = catalog.followed_seasons(true, 2).unwrap();
        assert_eq!(page["items"][0]["id"], "42");
        assert_eq!(page["hasMore"], false);
        let path = server.join().unwrap();
        for field in ["/bangumi/follow/list?", "type=2", "pn=2", "ps=20"] {
            assert!(path.contains(field));
        }
    }

    #[test]
    fn uses_explicit_playable_h264_quality_and_retains_default() {
        let tracks = json!([
            {"id":32,"codecs":"avc1","baseUrl":"https://media.example/480.m4s"},
            {"id":64,"codecs":"avc1","baseUrl":"https://media.example/720.m4s"},
            {"id":80,"codecs":"avc1","baseUrl":"https://media.example/1080-low.m4s","bandwidth":10},
            {"id":80,"codecs":"avc1","baseUrl":"http://media.example/invalid.m4s",
                "backupUrl":["https://media.example/1080.m4s"],"bandwidth":20},
            {"id":120,"codecs":"hev1","baseUrl":"https://media.example/4k.m4s"}
        ]);
        let (default, available, _) = video_quality(&tracks, None, 64).unwrap();
        assert_eq!(default, 64);
        assert_eq!(available, [32, 64, 80]);
        let (quality, _, url) = video_quality(&tracks, Some(80), 64).unwrap();
        assert_eq!(quality, 80);
        assert_eq!(url, ["https://media.example/1080.m4s"]);
        assert!(video_quality(&tracks, Some(120), 64).is_err());
        assert_eq!(video_quality(&tracks, None, 16).unwrap().0, 32);
        assert_eq!(video_quality(&tracks, None, 74).unwrap().0, 64);
        assert_eq!(video_quality(&tracks, None, 127).unwrap().0, 80);
        let audio = json!([
            {"id":30216,"codecs":"mp4a","baseUrl":"https://media.example/64.m4s"},
            {"id":30280,"codecs":"mp4a","baseUrl":"https://media.example/192.m4s"}
        ]);
        assert_eq!(
            audio_quality(&audio, Some(30232)).unwrap(),
            ["https://media.example/64.m4s"]
        );
        assert_eq!(
            audio_quality(&audio, Some(30251)).unwrap(),
            ["https://media.example/192.m4s"]
        );
    }

    #[test]
    fn dash_lines_reuse_single_tracks_and_keep_distinct_signed_urls_in_service_order() {
        let catalog = Catalog::default();
        let video = "https://media.example/video.m4s";
        let mirror = "https://mirror.example/video.m4s?part=a%2Fb&v=2";
        let audio = "https://media.example/audio.m4s";
        let mut data = json!({"dash":{
            "video":[{"id":64,"codecs":"avc1","baseUrl":video,"base_url":video,
                "backupUrl":[video,"http://invalid.example/v","https://user@invalid.example/v"],
                "backup_url":[null, mirror, mirror]}],
            "audio":[{"codecs":"mp4a.40.2","id":30280,"base_url":audio}]
        }});
        let open = |data: &Value, line| {
            let ticket = catalog
                .dash_ticket(
                    "BV1xx411c7mD".into(),
                    "11".into(),
                    data,
                    None,
                    Some(64),
                    line,
                )
                .unwrap();
            let public = serde_json::to_value(&ticket).unwrap();
            assert!(!public.to_string().contains("https://"));
            let plan = catalog.take_plan(ticket.ticket).unwrap();
            assert!(catalog.take_plan(ticket.ticket).is_none());
            (ticket.line, plan.video, plan.audio.unwrap())
        };
        for (line, expected) in [(0, video), (1, mirror), (2, video)] {
            assert_eq!(
                open(&data, line),
                (Some(line % 2), expected.into(), audio.into())
            );
        }
        data["dash"]["video"][0]["backup_url"] = json!([]);
        assert_eq!(open(&data, 1), (None, video.into(), audio.into()));
        let other_audio = "https://mirror.example/audio.m4s";
        data["dash"]["audio"][0]["backupUrl"] = json!([other_audio]);
        assert_eq!(open(&data, 1), (Some(1), video.into(), other_audio.into()));
    }

    #[test]
    fn parses_video_links_and_rejects_unrelated_origins() {
        assert!(matches!(
            content_link("https://m.bilibili.com/video/BV1xx411c7mD/?p=3").unwrap(),
            ContentLink::Video(id, Some(3)) if id == "BV1xx411c7mD"
        ));
        assert!(matches!(
            content_link(" http://b23.tv/short ").unwrap(),
            ContentLink::Short(url, None) if url.scheme() == "https"
        ));
        for invalid in [
            "https://www.bilibili.com.other.invalid/video/BV1xx411c7mD",
            "https://unknown@www.bilibili.com/video/BV1xx411c7mD",
            "https://www.bilibili.com/video/BV1xx411c7mD?p=0",
            "https://www.bilibili.com/video/BV1xx411c7mD/irrelevant",
            "https://b23.tv:444/short",
            "av0",
        ] {
            assert!(content_link(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn video_intro_rejects_external_avatars_and_keeps_unknown_counts_distinct_from_zero() {
        let intro = VideoIntro::from_view(&json!({
            "owner": {"face": "https://example.com/avatar"},
            "stat": {"view": "--", "reply": -1}, "pubdate": 0
        }));
        assert!(intro.avatar.is_none());
        assert!(intro.views.is_none() && intro.replies.is_none() && intro.danmaku.is_none());
        assert!(intro.published.is_none());
    }

    #[test]
    fn replays_catalog_detail_and_dash_using_the_public_request_contract() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let bvid = "BV1xx411c7mD";
        let cid = "9007199254740993";
        let server = thread::spawn(move || {
            for _ in 0..6 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = String::new();
                let mut reader = BufReader::new(&mut stream);
                reader.read_line(&mut request).unwrap();
                let path = request.split_whitespace().nth(1).unwrap();
                loop {
                    let mut header = String::new();
                    reader.read_line(&mut header).unwrap();
                    if header == "\r\n" || header.is_empty() {
                        break;
                    }
                }
                let body = match path.split('?').next().unwrap() {
                    "/x/web-interface/nav" => json!({
                        "code": -101, "data": {"wbi_img": {
                            "img_url": "https://i.example/0123456789abcdef0123456789abcdef.png",
                            "sub_url": "https://i.example/fedcba9876543210fedcba9876543210.png"
                        }}
                    }),
                    "/x/web-interface/wbi/index/top/feed/rcmd" => {
                        assert!(path.contains("fresh_idx=1"));
                        let item = json!({"bvid": bvid, "title": "视频", "owner": {"name":"作者"}});
                        json!({"code":0, "data":{"item":[item, item]}})
                    }
                    "/x/web-interface/wbi/search/type" => {
                        assert!(path.contains("keyword=%E4%B8%AD%E6%96%87%20~"));
                        assert!(path.contains("&w_rid="));
                        json!({"code":0, "data":{"numPages":2, "result":[
                            {"bvid":bvid, "title":"<em class=\"keyword\">中文</em>", "author":"作者"}
                        ]}})
                    }
                    "/x/web-interface/wbi/view" => json!({"code":0, "data":{
                        "owner": {"face": "//i0.hdslb.com/face.jpg?secret=1"},
                        "stat": {"view": 12345, "danmaku": 0, "reply": 48, "like": 31, "coin": 2, "favorite": 0, "share": 9}, "pubdate": 1700000000,
                        "bvid": bvid, "title": "视频", "pages":[
                            {"cid": 24, "page": 1, "part": "第一段"},
                            {"cid": 9007199254740993_u64, "page": 2, "part": "第二段"}
                        ]
                    }}),
                    "/x/player/wbi/playurl" => {
                        assert!(path.contains(&format!("cid={cid}")));
                        json!({"code":0, "data":{"dash":{
                            "video":[
                                {"id":64,"codecs":"hev1","baseUrl":"https://media.example/hevc.m4s"},
                                {"id":64,"codecs":"avc1","baseUrl":"http://media.example/plain.m4s",
                                 "backup_url":["https://media.example/video.m4s"]},
                                {"id":80,"codecs":"avc1","baseUrl":"https://media.example/1080.m4s"}
                            ],
                            "audio":[{"id":30280,"codecs":"mp4a.40.2","base_url":"https://media.example/audio.m4s"}]
                        }}})
                    }
                    "/x/v2/dm/web/seg.so" => {
                        assert!(path.contains("segment_index=2"));
                        let body = DanmakuSegment {
                            entries: vec![
                                Danmaku {
                                    position_ms: 360_100,
                                    mode: 1,
                                    content: "新分段".into(),
                                    ..Default::default()
                                },
                                Danmaku {
                                    position_ms: 360_200,
                                    mode: 1,
                                    content: "同一秒".into(),
                                    ..Default::default()
                                },
                                Danmaku {
                                    position_ms: 361_000,
                                    mode: 7,
                                    content: "特殊弹幕".into(),
                                    ..Default::default()
                                },
                                Danmaku {
                                    position_ms: 354_000,
                                    mode: 1,
                                    content: "上一分段".into(),
                                    ..Default::default()
                                },
                            ],
                        }
                        .encode_to_vec();
                        write!(
                            stream,
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        )
                        .unwrap();
                        stream.write_all(&body).unwrap();
                        continue;
                    }
                    _ => unreachable!("unexpected catalogue request"),
                };
                let body = body.to_string();
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        let catalog = Catalog {
            origin,
            agent: ureq::Agent::config_builder()
                .timeout_global(Some(Duration::from_secs(3)))
                .proxy(None)
                .build()
                .into(),
            ..Catalog::default()
        };
        let recommended = catalog.query(Query::Recommendations { page: 1 }).unwrap();
        assert_eq!(recommended["items"].as_array().unwrap().len(), 1);
        let search = catalog
            .query(
                serde_json::from_value(json!({
                    "action":"search", "keyword":"中文 ~!", "page":1
                }))
                .unwrap(),
            )
            .unwrap();
        assert_eq!(search["items"][0]["title"], "中文");
        assert_eq!(search["hasMore"], true);
        let details = catalog
            .query(Query::Detail {
                input: format!("https://www.bilibili.com/video/{bvid}/?p=2"),
            })
            .unwrap();
        assert_eq!(details["selected"], cid);
        assert_eq!(
            details["intro"],
            json!({
                "avatar": "https://i0.hdslb.com/face.jpg@144w_144h_1c.webp",
                "views": 12345, "danmaku": 0, "replies": 48,
                "likes": 31, "coins": 2, "favorites": 0, "shares": 9, "published": 1700000000
            })
        );
        let ticket = catalog
            .query(serde_json::from_value(json!({"action":"media","bvid":bvid,"cid":cid})).unwrap())
            .unwrap();
        assert_eq!(ticket["quality"], 64);
        assert_eq!(ticket["qualities"], json!([64, 80]));
        let ticket = ticket["ticket"].as_u64().unwrap() as u32;
        let plan = catalog.take_plan(ticket).unwrap();
        assert_eq!(plan.cid, cid);
        assert_eq!(plan.video, "https://media.example/video.m4s");
        assert_eq!(
            plan.audio.as_deref(),
            Some("https://media.example/audio.m4s")
        );
        assert!(catalog.take_plan(ticket).is_none());
        let entries = catalog.danmaku(cid, 2, &Default::default()).unwrap();
        assert_eq!(entries.len(), 2);
        let mut track = DanmakuTrack::default();
        track.replace(entries);
        let frame: Vec<_> = track
            .frame(360_200)
            .map(|entry| (&*entry.content, entry.y))
            .collect();
        assert_eq!(frame, [("新分段", 8), ("同一秒", 59)]);
        assert_eq!(track.frame(359_999).count(), 0);
        assert_eq!(track.frame(374_000).count(), 0);
        server.join().unwrap();
    }
}
