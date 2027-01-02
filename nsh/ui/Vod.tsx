import { SeasonIntro, SeasonTabs, type SeasonInfo } from "./SeasonIntro";
import { CourseIntro, type CourseInfo } from "./CourseIntro";
import { batch, cleanup, computed, effect, host, lifecycle, Overlay, platform, reduceMotion, Scroll, type ScrollRef, signal, type Signal, Text, untracked, View, type ViewStyle } from "nsh";
import { VideoParts, VideoTabs, VideoTitle, type Intro } from "./VideoIntro";
import { createHeaderScroll } from "./VideoHeader";
import { Window, isAvailable as desktopWindowAvailable } from "nsh/desktop";
import { tabSlide, tabSwipe } from "./TabSwipe";
import type { WatchedUpload } from "./CreatorArchive";
import { createFullscreen } from "./Fullscreen";
import { createGallery, Gallery } from "./Gallery";
import { Article, opusAddress, type ArticleData } from "./Article";
import { ArticleCollection, type ArticleCollectionData } from "./ArticleCollection";
import { Bubble } from "./Bubble";
import { MatchInfo } from "./MatchInfo";
import { MusicDetail, musicAddress } from "./MusicDetail";
import type { Contest } from "./MatchCard";
import { DanmakuRules } from "./DanmakuRules";
import { Blacklist, blockWriter } from "./Blacklist";
import { Comments, MainReply } from "./Comments";
import { createCommentSession, type CommentSession, type Subject } from "./CommentSession";
import { Action, BackButton, color, enterStyle, Loading, showScrollbars } from "./Controls";
import { applyTheme } from "./Paint";
import { Discovery, DiscoveryMenu, type EmbeddedChannel } from "./Discovery";
import { createDiscoverySession } from "./DiscoverySession";
import { paginationActive, setPaginationActive } from "./FilteredList";
import { createAuthorChecks, type DiscoveryVideo } from "./DiscoveryList";
import { createDynamicEditor, DynamicDetail, DynamicEditorPanel, Dynamics, type DynamicEditor, type DynamicNavigation } from "./Dynamics";
import type { TopicRoute } from "./DynamicTopics";
import { createFollowingSession, InlineCreator, Following } from "./Following";
import { CreatorSpace, type SpaceNavigation } from "./CreatorSpace";
import { History } from "./History";
import { createHistorySession, type HistorySession } from "./HistorySession";
import { Favorites } from "./Favorites";
import { createFavoritesSession, type FavoritesSession } from "./FavoritesSession";
import { Downloads, DownloadSheet, createVideoDownload } from "./Downloads";
import { createDownloadSession, type DownloadJob, type DownloadSession } from "./DownloadSession";
import { createLiveSession, LivePanel, LiveRooms } from "./Live";
import { HomeBar, HomeRail, ShellActions, type Destination } from "./HomeNavigation";
import { navigationLayout, type BarKey, type RootTab } from "./Navigation";
import { PersonalMenu, readIdentity } from "./PersonalMenu";
import { SavedReplies } from "./SavedReplies";
import { badge } from "./DirectMessages";
import type { Contact } from "./DirectSession";
import { createInbox, Messages, type Inbox } from "./Messages";
import { createPlaybackSession, partKey, partTitle, type Part, type PlaybackDetail } from "./PlaybackSession";
import { controlDefaults, createPlayerSettings } from "./PlayerSettings";
import { createPlaybackOrder, listQueue, type LibraryQueue, type OpenQueue } from "./PlaybackOrder";
import { Player, type DanmakuActions, type PlayerState } from "./Player";
import { PlayerButton } from "./PlayerControls";
import { Profile, profileStatus, type AccountStatus } from "./Profile";
import { relatedVideos, RelatedVideos } from "./RelatedVideos";
import { createSeasonSession, FollowSeason, Seasons } from "./Seasons";
import { ArticleSearchFilters, SearchFilters, UserSearchFilters } from "./SearchFilters";
import { createSleepTimer } from "./SleepTimer";
import { SearchHistory } from "./SearchHistory";
import { Settings, SettingsSearchBar, settingsTitle, splitSettings, type SettingsSection } from "./Settings";
import { Diagnostics } from "./Diagnostics";
import { automaticDisplayMode } from "./DisplayModeSettings";
import { createPlaybackMetadata, watchOnlineTotal, type MetadataTarget } from "./PlaybackMetadata";
import { VideoTool } from "./VideoTool";
import { VideoCollection, type Collection } from "./VideoCollection";
import type { Video } from "./VideoRow";
import { createVideoActions, GuestVideoActions, VideoActions, type VideoPanel } from "./VideoActions";
import { WatchLater } from "./WatchLater";
import { createWatchLaterSession, type WatchLaterSession } from "./WatchLaterSession";

type ChannelSession = ReturnType<typeof createLiveSession> | ReturnType<typeof createSeasonSession>;
type Shelf = HistorySession | FavoritesSession | WatchLaterSession | DownloadSession
  | ReturnType<typeof createFollowingSession<"following" | "fans">> | ChannelSession;
type StaticPage = "personal" | "searchHistory" | "creator" | "dynamics" | "messages" | "savedReplies";
type LibraryPage = Shelf["mode"] | StaticPage;

const libraryTitles: Record<LibraryPage, string> = {
  savedReplies: "我的评论",
  personal: "我的", searchHistory: "搜索历史", history: "观看历史", favorites: "收藏", subscriptions: "我的订阅", downloads: "下载", later: "稍后再看",
  following: "关注", fans: "粉丝", creator: "作者空间", seasons: "番剧与影视", live: "直播", dynamics: "动态", messages: "消息",
};
type Detail = PlaybackDetail & {
  aid: string | null; authorId: string | null; video: Video; description: string; coinLimit?: number;
  parts: Part[]; selected: string; explicitPart: boolean; isSeason: boolean;
  collection?: Collection; intro?: Intro; season?: SeasonInfo; course?: CourseInfo;
};
type Resume = { cid: string | null; positionMs: number };
type ReadingResult = { article: ArticleData } | { articleCollection: ArticleCollectionData };
type MusicOrigin = { bvid: string; cid: string; positionMs?: number; queue?: LibraryQueue; revision?: number };
const musicPage = (music: string, origin?: MusicOrigin) => ({
  music, origin, videos: signal(false), discussion: signal<CommentSession | null>(null),
});
type SpacePage = { mid: string; navigation: Signal<SpaceNavigation | null> };
type ReadingPage = ReadingResult | SpacePage
  | ReturnType<typeof musicPage>
  | { bubble: string; sorting: Signal<boolean> }
  | { postId: string; postNavigation: Signal<DynamicNavigation | null> }
  | { subject: Subject; discussion: Signal<CommentSession | null> }
  | { match: Contest | { id: string }; discussion: Signal<CommentSession | null> };

function readingAddress(page: ReadingPage) {
  if ("music" in page) return musicAddress(page.music);
  if ("bubble" in page) return "https://www.bilibili.com/bubble/home/" + page.bubble;
  if ("postId" in page) return "post:" + page.postId;
  if ("subject" in page) return "comments:" + JSON.stringify(page.subject);
  if ("match" in page) return "match:" + page.match.id;
  if ("article" in page) return page.article.opusSubject ? opusAddress(page.article.id) : "cv" + page.article.id;
  if ("articleCollection" in page) return "rl" + page.articleCollection.id;
  return "space:" + page.mid;
}

type Query =
  | { action: "detail"; input: string }
  | { action: "resume"; bvid: string; cid: string }
  | { action: "episodeResume"; id: string; cid: string };

const query = <T,>(request: Query) => host.call<T>("vod.query", request);
const errorText = (error: unknown) => error instanceof Error ? error.message : "读取失败，请重试";
const detailInset = 16;
const detailSplitWidth = 920;

export function Vod() {
  const checks = createAuthorChecks();
  const discovery = createDiscoverySession(checks);
  const route = signal<string | null>(null);
  const content = signal<Detail | ReadingPage | null>(null);
  const detail = computed(() => {
    const value = content();
    return value && "video" in value ? value : null;
  });
  // Keep the reader and its collection mounted under a child detail. Returning
  // to a document already on this path restores its own scroll and font size.
  const pages = signal<ReadingPage[]>([]);
  const reading = () => {
    const value = content();
    return value && !("video" in value) ? value : null;
  };
  const showPages = (next: ReadingPage[]) => {
    const current = next[next.length - 1];
    pages.set(next);
    route.set(current ? readingAddress(current) : null);
    content.set(current ?? null);
  };
  const visit = (page: ReadingPage) => {
    const key = readingAddress(page);
    const index = pages().findIndex(item => readingAddress(item) === key);
    showPages(index < 0 ? [...pages(), page] : pages().slice(0, index + 1));
  };
  const article = () => {
    const value = content();
    return value && "article" in value ? value.article : null;
  };
  const detailError = signal("");
  const accountStatus = signal<AccountStatus | null>(null);
  const layout = signal(navigationLayout());
  const hasTab = (id: RootTab) => layout().tabs.some(tab => tab.id === id);
  const root = signal<RootTab>("home");
  const { hasSearchBack } = discovery;
  let searchOrigin: "personal" | "dynamics" | null = null;
  const browseSearch = () => {
    const source = library();
    if (!discovery.browse(accountStatus(), source === "personal" || source === "dynamics")) return;
    if (source === "personal" || source === "dynamics") {
      searchOrigin = source;
      selectLibrary(null);
    }
  };
  const playback = createPlaybackSession(accountStatus);
  const { plan, speed, volume, resolving: resolvingMedia, status: playbackStatus, failed: playbackFailed,
    progressError, qualityError, retry } = playback;
  const selectedPart = () => {
    const part = playback.selected();
    return part ? partKey(part) : "";
  };
  const viewport = signal({ width: 0, height: 0 });
  const detailSize = signal({ width: 0, height: 0 });
  const screen = createFullscreen(viewport, () => settings.controls().fullScreenMode);
  const { active: fullScreen, inPip } = screen;
  if (platform.os === "android") {
    effect(() => host.post("vod.system-bars", {
      dark: color.isDark, player: fullScreen() || inPip(),
      horizontalScreen: accountStatus()?.preferences.horizontalScreen ?? controlDefaults.horizontalScreen,
    }));
  }
  const pipError = signal("");
  const detached = signal(false);
  const floating = signal(false);
  const profileOpen = signal(false);
  const menuVideo = signal<DiscoveryVideo>();
  let cardBack: (() => void) | undefined;
  const closeCard = () => menuVideo.set(undefined);
  let profileBack: (() => boolean) | undefined;
  let settingsBack: (() => boolean) | undefined;
  let accountSwitchBack: (() => void) | undefined;
  const danmakuActions = signal<DanmakuActions>();
  let playerBack: (() => void) | null = null;
  const settingsQuery = signal<string | null>(null);
  const themeVisible = signal(false);
  const barEditor = signal<BarKey | null>(null);
  const settingsSection = signal<SettingsSection>("all");
  const settingsOpen = signal<false | "settings" | "blacklist" | "rules" | "diagnostics">(false);
  const filterRevision = signal(0);
  const currentLibrary = signal<Shelf | StaticPage | null>(null);
  const shelf = () => {
    const current = currentLibrary();
    return typeof current === "string" ? null : current;
  };
  const library = () => {
    const current = currentLibrary();
    return typeof current === "string" ? current : current?.mode;
  };
  const cinema = signal(false);
  const mainRevision = () => accountStatus()?.roles[0] ? accountStatus()!.roleRevisions[0] : undefined;
  const topicScope = () => ({
    recommendRevision: accountStatus()?.roleRevisions[2] ?? null,
    incognito: !!accountStatus()?.incognito,
    filterRevision: filterRevision(),
  });
  const avatar = signal<string | null>(null);
  let avatarRequest = 0;
  let initialCard: ReturnType<typeof readIdentity> | undefined;
  const fetchCard = (mid: string, revision: number) => {
    const owner = ++avatarRequest;
    const request = readIdentity(mid, revision);
    void request.then(card => {
      if (alive && owner === avatarRequest && mainRevision() === revision && accountStatus()?.roles[0] === mid) avatar.set(card.avatar);
    }, () => {});
    return request;
  };
  const readCard = () => {
    const request = initialCard ?? fetchCard(accountStatus()!.roles[0]!, mainRevision()!);
    initialCard = undefined;
    return request;
  };
  const liveSession = (home = false) => createLiveSession(mainRevision(), undefined,
    () => accountStatus()?.incognito ? accountStatus()?.roleRevisions[2] : undefined, home);
  // Home tabs keep their readers across unmounts. A pushed library page owns its own session.
  const channels = new Map<NonNullable<EmbeddedChannel>, ChannelSession>();
  const embedded = signal<EmbeddedChannel>(null);
  const channel = () => {
    const id = embedded();
    return id ? channels.get(id) : undefined;
  };
  const selectEmbedded = (id: EmbeddedChannel) => {
    if (id === embedded()) return channel()?.scrollToTop();
    if (id && !channels.has(id)) {
      channels.set(id, id === "live" ? liveSession(true) : createSeasonSession(signal(id === "cinema")));
    }
    embedded.set(id);
    if (id && discovery.hasChannelBack()) discovery.back();
  };
  const followingChanged = (revision: number | undefined, refreshList = true) => {
    if (!alive || revision !== mainRevision()) return;
    const live = channels.get("live");
    if (live?.mode === "live") live.followingChanged();
    const owner = shelf();
    if (owner?.mode === "live") owner.followingChanged();
    if (refreshList && owner?.mode === "following") owner.reload();
  };
  const onFollowingChanged = () => {
    const revision = mainRevision();
    return () => followingChanged(revision);
  };
  const libraryRoute = (page: LibraryPage | null): Shelf | StaticPage | null => {
    if (page === "downloads") return createDownloadSession();
    if (page === "live") return liveSession();
    if (page === "seasons") return createSeasonSession(cinema);
    const status = accountStatus();
    if (page === "history") {
      if (!status || (!status.roles[1] && !status.roles[0])) return null;
      return createHistorySession([status.roleRevisions[1], status.roles[1] ? null : status.roleRevisions[0]]);
    }
    if (page === "later" || page === "favorites" || page === "subscriptions" || page === "following" || page === "fans") {
      if (!status?.roles[0]) return null;
      if (page === "following" || page === "fans") {
        const revision = mainRevision()!;
        return createFollowingSession(page, revision, undefined, {
          preferences: { status: accountStatus, update: updateProfile }, changed: () => followingChanged(revision, false),
        });
      }
      return page === "later" ? createWatchLaterSession(status.roleRevisions[0]) : createFavoritesSession(status.roleRevisions[0], undefined, page,
        status.preferences.hideInvalidSubscriptionVideos === true);
    }
    return page;
  };
  let fromPersonal = false;
  const selectLibrary = (page: LibraryPage | null) => {
    shelf()?.dispose();
    const next = libraryRoute(page);
    currentLibrary.set(next ?? (page && fromPersonal ? "personal" : null));
    if (!next || next === "personal") fromPersonal = false;
  };
  const inbox = signal<Inbox | null>(null);
  effect(() => {
    const owner = inbox();
    if (!owner || !paginationActive() || owner.pending()) return;
    const timer = setTimeout(() => void owner.refresh(), owner.nextCheck());
    cleanup(() => clearTimeout(timer));
  });
  const gallery = createGallery();
  const creator = signal<{ mid: string; initialPosts: boolean } | null>(null);
  const openCreator = (mid: string, initialPosts = false) => creator.set({ mid, initialPosts });
  const selectedDynamic = signal<string | null>(null);
  const topicRoute = signal<TopicRoute>(null);
  const dynamicsVisited = signal(false);
  const editor = signal<DynamicEditor | null>(null);
  const composingDynamic = () => editor()?.composing();
  const librarySpace = signal<SpaceNavigation | null>(null);
  const spaceNavigation = () => {
    const path = pages();
    for (let index = path.length - 1; index >= 0; --index) {
      const page = path[index];
      if ("navigation" in page) return page.navigation();
    }
    return librarySpace();
  };
  const dynamicNavigation = signal<DynamicNavigation | null>(null);
  const creatorOpen = signal(false);
  const authorVersion = signal(0);
  // A phone opens the same member page as an article. Keep the player mounted
  // until a different item is selected, including while searching the space.
  const videoSpace = signal<{ page: SpacePage; added: boolean; current?: WatchedUpload } | null>(null);
  const showAuthor = (mid: string) => {
    if (platform.os !== "android" || viewport().width > viewport().height) {
      creatorOpen.set(!creatorOpen());
      return;
    }
    const existing = pages().find((page): page is SpacePage => "mid" in page && page.mid === mid);
    const page = existing ?? { mid, navigation: signal<SpaceNavigation | null>(null) };
    const video = detail();
    const current = video?.aid ? { aid: video.aid, bvid: video.video.bvid } : undefined;
    batch(() => {
      videoSpace.set({ page, added: !existing, current });
      if (!existing) pages.set([...pages(), page]);
      else if (current) existing.navigation()?.watched(mid, current);
    });
  };
  const videoPanel = signal<VideoPanel>(null);
  const showRelated = () => settings.controls().showRelatedVideo &&
    interactiveVideo() && !detail()?.isSeason && !detail()?.course && !detail()?.live;
  const showReply = () => !!detail()?.course || (detail()?.isSeason
    ? settings.controls().showBangumiReply : settings.controls().showVideoReply);
  const collectionOpen = signal(false);
  const comments = signal<CommentSession | null>(null);
  const commentsOpen = signal(false);
  const readingComments = () => commentsOpen() && !!comments() && !fullScreen() && !inPip();
  const resetComments = () => {
    commentsOpen.set(false);
    comments()?.dispose();
    comments.set(null);
  };
  const currentAid = computed(() => detail()?.isSeason ? playback.selected()?.episodeAid : detail()?.aid);
  const courseLesson = () => detail()?.course && playback.selected()?.episodeId;
  effect(() => {
    if (!detail()?.isSeason) return;
    // Automatic advances can replace the episode while its discussion is mounted.
    playback.selected();
    untracked(() => {
      resetComments();
      videoPanel.set(null);
    });
  });
  const openComments = () => {
    const aid = currentAid();
    const document = article();
    if (!document && !showReply()) return;
    const lesson = courseLesson();
    const subject = document ? document.opusSubject ?? { article: document.id }
      : lesson ? { course: lesson } : aid ? { video: aid } : null;
    if (!subject) return;
    if (!comments()) comments.set(createCommentSession(subject, mainRevision()));
    commentsOpen.set(true);
  };
  const chatOpen = signal(false);
  // Detail mounts before playback.select publishes the first selection. List reads its start index only once.
  let initialPartIndex = 0;
  const allParts = signal(false);
  const hideIntro = () => readingComments() || allParts();
  const interactiveVideo = () => !!currentAid() && !detail()?.offline;
  const selectPart = (part: Part) => {
    const video = detail();
    if (video && partKey(part) !== selectedPart()) {
      order.cancel();
      void playback.select(video, part);
    }
    allParts.set(false);
  };
  let routeRevision = 0;
  let alive = true;

  const metadataTarget = (): MetadataTarget | undefined => {
    const video = detail();
    if (!video || video.live || video.offline) return;
    const part = playback.selected();
    const bvid = part?.episodeId ? part.episodeBvid : video.video.bvid;
    if (part && bvid) return {
      bvid, cid: part.cid, episode: part.episodeId, roleRevision: accountStatus()?.roleRevisions[3],
    };
  };
  const downloadTarget = (): DownloadJob | undefined => {
    const video = detail();
    const quality = plan()?.quality;
    if (!video || video.live || video.offline || video.course || !quality || resolvingMedia() || playbackFailed()) return;
    const part = playback.selected();
    if (part) return {
      source: part.episodeId ? `ep${part.episodeId}` : video.video.bvid,
      cid: part.cid, quality, title: video.video.title, part: partTitle(part),
    };
  };

  let awaitingFirstPlay = false;
  const setFullScreen = (enabled: boolean) => {
    awaitingFirstPlay = false;
    screen.set(enabled);
  };

  const refreshDiscovery = () => {
    for (const page of pages()) if ("discussion" in page) page.discussion()?.invalidate();
    checks.invalidate();
    filterRevision.set(filterRevision() + 1);
    discovery.refresh();
  };
  const blacklistVersion = signal(0);
  const blocksChanged = (revision: number) => {
    if (!alive || mainRevision() !== revision) return;
    const owner = shelf();
    if (owner?.mode === "fans") owner.reload();
    followingChanged(revision);
    if (accountStatus()?.preferences.filterBlockedAuthors !== false) {
      const live = channels.get("live");
      if (live?.mode === "live") live.reload();
      if (owner?.mode === "live") owner.reload();
      comments()?.invalidate();
      refreshDiscovery();
    }
  };
  // List writes reconcile their own offset boundary; writes from a space invalidate it.
  const changeFromList = blockWriter(blocksChanged);
  const changeBlock = blockWriter((revision) => {
    blocksChanged(revision);
    if (alive && revision === mainRevision()) blacklistVersion.set(blacklistVersion() + 1);
  });

  const movePlayer = (popout: boolean) => {
    if (!detail() || popout === detached()) return;
    order.cancel();
    void playback.handoff();
    setFullScreen(false);
    detached.set(popout);
  };

  const queue = signal<LibraryQueue>();
  const subscriptionsChanged = (revision: number) => {
    if (!alive || revision !== mainRevision()) return;
    spaceNavigation()?.changed("subscriptions");
    const owner = shelf();
    if (owner?.mode === "subscriptions") owner.subscriptionsChanged();
  };
  const openQueue: OpenQueue = (address, source) => {
    if (!source.current()) return;
    queue.set(source);
    void open(address, undefined, undefined, "playlist");
  };
  const fromPlaylist = (address: string) => {
    const owner = shelf();
    if (owner?.mode !== "later" && owner?.mode !== "favorites" && owner?.mode !== "subscriptions") return;
    const list = owner.mode === "later" ? owner.list : owner.active();
    const videos = owner.mode === "later" ? computed(() => owner.list.items().map((item) => item.video)) : owner.items;
    const title = owner.mode === "later" ? "稍后再看" : owner.folder()?.title ?? libraryTitles[owner.mode];
    openQueue(address, listQueue(title, list, videos));
  };
  let retryDetail: (() => void) | undefined;
  let markWatched: (() => void) | undefined;
  const open = async (address: string, restoredCid?: string, restoredPosition?: number, origin?: "library" | "advance" | "playlist") => {
    const keepLibrary = !!origin;
    const continuing = origin === "advance";
    if (!continuing && origin !== "playlist") queue.set(undefined);
    order.cancel();
    gallery.close();
    menuVideo.set(undefined);
    retryDetail = undefined;
    markWatched = undefined;
    playback.close();
    // Cover the library before replacing it so the destination list never
    // mounts or requests a snapshot underneath a direct detail launch.
    const revision = ++routeRevision;
    route.set(address);
    profileOpen.set(false);
    if (!keepLibrary) settingsOpen.set(false);
    discovery.editing.set(false);
    discovery.sorting.set(false);
    discovery.searchHelp.set(false);
    if (!keepLibrary) {
      pages.set([]);
      selectLibrary(address.startsWith("offline:") ? "downloads" : hasSearchBack() ? null : rootPage());
      creator.set(null);
      selectedDynamic.set(null);
      topicRoute.set(null);
      editor()?.composing.set(false);
    }
    creatorOpen.set(false);
    videoSpace.set(null);
    allParts.set(false);
    videoPanel.set(null);
    collectionOpen.set(false);
    resetComments();
    chatOpen.set(false);
    if (!continuing) {
      setFullScreen(false);
      screen.portrait.set(false);
      detached.set(false);
      speed.set(accountStatus()?.preferences.speed ?? 1);
    }
    pipError.set("");
    content.set(null);
    detailError.set("");
    try {
      const cached = pages().findIndex(page => readingAddress(page) === address);
      if (cached >= 0) return showPages(pages().slice(0, cached + 1));
      const owner = shelf();
      if (owner?.mode === "downloads" && !keepLibrary) {
        await owner.restore(address);
        if (revision !== routeRevision) return;
      }
      const main = mainRevision();
      const result = await query<Detail | ReadingResult | { bubble: string } | { music: string }>({ action: "detail", input: address });
      if (revision !== routeRevision) return;
      if ("music" in result) return visit(musicPage(result.music));
      if ("bubble" in result) return visit({ bubble: result.bubble, sorting: signal(false) });
      if ("article" in result || "articleCollection" in result) {
        if (mainRevision() !== main) throw new Error("主账号已变更，请重新打开" +
          ("article" in result && result.article.opusSubject ? "图文" : "专栏"));
        visit(result);
        return;
      }
      if (result.course) {
        if (mainRevision() !== main) throw new Error("主账号已变更，请重新打开课堂");
        if (!result.selected) {
          content.set(result);
          return;
        }
      }
      const restored = restoredCid && result.parts.find((part) =>
        part.cid === restoredCid && (!result.isSeason || !result.explicitPart || partKey(part) === result.selected));
      // History belongs to the heartbeat role. Never replace a completed or
      // missing part with another account's resume point, even on detail retry.
      const history = keepLibrary && library() === "history" && restoredPosition !== undefined && !result.live;
      const restore = !!restored || history;
      let selected = restored ? partKey(restored) : result.selected;
      const unambiguous = !restoredCid && (result.explicitPart || result.parts.length === 1);
      let position = !result.live && (restored || (history && unambiguous)) ? restoredPosition ?? 0 : undefined;
      const status = accountStatus();
      if (continuing) {
        position = 0;
      } else if (result.season && !restore && status?.roles[0] &&
          status.roleRevisions[0] === result.season.roleRevision) {
        const recent = !result.explicitPart && (status.preferences.resumePart ?? true)
          ? result.parts.find((part) => part.episodeId === result.season!.lastEpisode)
          : undefined;
        const episode = recent ?? result.parts.find((part) => partKey(part) === selected);
        if (episode?.episodeId) {
          try {
            const resumed = await query<number | null>({ action: "episodeResume", id: episode.episodeId, cid: episode.cid });
            if (revision !== routeRevision) return;
            if (status.roleRevisions[0] === accountStatus()?.roleRevisions[0]) {
              selected = episode.episodeId;
              position = resumed ?? 0;
            }
          } catch {
            if (revision !== routeRevision) return;
            if (status.roleRevisions[0] === accountStatus()?.roleRevisions[0]) {
              selected = episode.episodeId;
            }
          }
        }
      } else if (!result.isSeason && !result.live && !result.offline && !restore && !result.explicitPart && status?.roles[0]) {
        try {
          const resume = await query<Resume | null>({ action: "resume", bvid: result.video.bvid, cid: selected });
          if (revision !== routeRevision) return;
          if (resume?.cid && status.roleRevisions[0] === accountStatus()?.roleRevisions[0] &&
              (resume.cid === selected || ((status.preferences.resumePart ?? true) &&
                result.parts.some((part) => part.cid === resume.cid)))) {
            selected = resume.cid;
            position = resume.positionMs;
          }
        } catch {
          if (revision !== routeRevision) return;
        }
      }
      initialPartIndex = result.parts.findIndex((part) => partKey(part) === selected);
      if (initialPartIndex < 0) throw new Error("所选分集暂不可用");
      const { aid, authorId } = result;
      const space = spaceNavigation();
      if (space && aid && authorId && !result.isSeason && !result.live && !result.offline) {
        markWatched = () => {
          if (main === mainRevision() && space === spaceNavigation()) {
            space.watched(authorId, { aid, bvid: result.video.bvid });
          }
        };
      }
      awaitingFirstPlay = !continuing && !restore && !result.live;
      content.set(result);
      void playback.select(result, result.parts[initialPartIndex], position,
        !restore && (continuing || !!result.live || !!queue()?.playAll?.() || (accountStatus()?.preferences.autoplay ?? true)));
    } catch (error) {
      if (revision !== routeRevision) return;
      if (continuing) {
        setFullScreen(false);
        detached.set(false);
      }
      retryDetail = () => void open(address, restoredCid, restoredPosition, origin);
      detailError.set(errorText(error));
    }
  };

  const back = () => {
    const author = videoSpace();
    if (author) {
      if (gallery.selection()) return gallery.close();
      if (author.page.navigation()?.back()) return;
      if (author.added) pages.set(pages().filter(page => page !== author.page));
      videoSpace.set(null);
      return;
    }
    if (fullScreen() && videoPanel()) {
      if (!actions()?.savingFavorite()) videoPanel.set(null);
      return;
    }
    if (videoPanel() === "signin") {
      if (!profileBack?.()) videoPanel.set(null);
      return;
    }
    if (playerBack) return playerBack();
    if (gallery.selection()) return gallery.close();
    if (accountSwitchBack) return accountSwitchBack();
    if (cardBack) return cardBack();
    if (profileOpen()) {
      if (profileBack?.()) return;
      profileOpen.set(false);
      return;
    }
    const page = reading();
    if (page && "bubble" in page && page.sorting()) return page.sorting.set(false);
    if (page && "music" in page && page.videos()) return page.videos.set(false);
    if (page && "navigation" in page && page.navigation()?.back()) return;
    if (page && "discussion" in page && page.discussion()?.back()) return;
    if (page && "postId" in page && composingDynamic()) {
      editor()?.back();
      return;
    }
    if (page && "postNavigation" in page && page.postNavigation()?.back()) return;
    if (creator() && !route() && librarySpace()?.back()) return;
    if ((settingsOpen() === "blacklist" || settingsOpen() === "rules") && !route()) {
      if (creator()) creator.set(null);
      else settingsOpen.set("settings");
      return;
    }
    if (settingsOpen() && !route()) {
      if (settingsBack?.()) return;
      if (settingsOpen() === "diagnostics") {
        settingsOpen.set("settings");
        return;
      }
      if (themeVisible()) {
        themeVisible.set(false);
        return;
      }
      if (settingsQuery() !== null) {
        settingsQuery.set(null);
        return;
      }
      if (!splitSettings() && settingsSection() !== "all") {
        settingsSection.set("all");
        return;
      }
      settingsOpen.set(false);
      return;
    }
    if (library() && !route()) {
      if ((library() === "subscriptions" || library() === "personal" || library() === "live") && creator()) {
        creator.set(null);
        return;
      }
      const owner = shelf();
      if (owner && "back" in owner && owner.back()) return;
      if (library() === "messages" && inbox()?.back()) return;
      if (creator()) {
        creator.set(null);
        if (library() === "following" || library() === "fans" || library() === "dynamics") return;
      }
      if (library() === "dynamics" && composingDynamic()) {
        editor()?.back();
        return;
      }
      if (library() === "dynamics" && selectedDynamic()) {
        if (!dynamicNavigation()?.back()) selectedDynamic.set(null);
        return;
      }
      if (library() === "dynamics" && topicRoute()) {
        topicRoute.set(topicRoute() === "list" ? null : "list");
        return;
      }
      if (fromPersonal) return openLibrary("personal");
      if (rootTab()) return backToFirst();
      selectLibrary(hasSearchBack() ? null : rootPage());
      return;
    }
    if (!route()) {
      if (!hasSearchBack() && !hasHomeBack()) return backToFirst();
      const session = channel();
      if (!hasSearchBack() && session) {
        session.back();
        return;
      }
      discovery.back();
      if (!hasSearchBack() && (searchOrigin || root() !== "home")) {
        selectLibrary(searchOrigin ?? rootPage());
        searchOrigin = null;
        return;
      }
      return;
    }
    if (fullScreen()) {
      setFullScreen(false);
      return;
    }
    if (commentsOpen()) {
      if (!comments()?.back()) commentsOpen.set(false);
      return;
    }
    if (allParts()) {
      allParts.set(false);
      return;
    }
    if (videoPanel()) {
      videoPanel.set(null);
      return;
    }
    if (page && "music" in page && page.origin && page.origin.revision === mainRevision()) {
      const { bvid, cid, positionMs, queue: source } = page.origin;
      pages.set(pages().slice(0, -1));
      queue.set(source?.current() ? source : undefined);
      void open(bvid, cid, positionMs, "playlist");
      return;
    }
    closeDetail(page ? pages().slice(0, -1) : pages());
  };
  const closeDetail = (remaining: ReadingPage[]) => {
    order.cancel();
    videoSpace.set(null);
    playback.close();
    queue.set(undefined);
    collectionOpen.set(false);
    resetComments();
    chatOpen.set(false);
    ++routeRevision;
    retryDetail = undefined;
    markWatched = undefined;
    detached.set(false);
    showPages(remaining);
    if (!route() && !library() && !embedded() && !discovery.started()) {
      if (!homeStarted) startHome();
      else discovery.refresh();
    }
  };
  const openMusic = (id: string) => {
    const video = detail();
    const part = playback.selected();
    if (!video || !part) return;
    const path = pages();
    for (const [index, page] of path.entries()) {
      if ("music" in page && page.music === id) {
        // A BGM tag targets the song even when its related list opened this video.
        page.videos.set(false);
        return closeDetail(path.slice(0, index + 1));
      }
    }
    closeDetail([...path, musicPage(id, { bvid: video.video.bvid, cid: part.cid,
      positionMs: playback.positionMs(), queue: queue(), revision: mainRevision() })]);
  };
  const submit = (value: string) => {
    const text = value.trim();
    if (!text) return browseSearch();
    if (/^(https?:\/\/|BV[0-9A-Za-z]{10}$|(?:av|ss|ep|live|[cC][vV]|[rR][lL])[0-9]+$)/.test(text)) {
      void open(text);
    } else {
      discovery.submit(text);
    }
  };
  cleanup(host.on("vod.open", (data) => {
    if (typeof data === "string" && data) void open(data);
  }));
  cleanup(host.on("vod.back", back));
  const enterPip = async () => {
    const owner = routeRevision;
    pipError.set("");
    try {
      await host.call("vod.pip", true);
    } catch (error) {
      if (owner === routeRevision) pipError.set(errorText(error));
    }
  };
  cleanup(() => {
    playback.close();
    alive = false;
    editor()?.dispose();
    comments()?.dispose();
    inbox()?.dispose();
    discovery.dispose();
    for (const session of channels.values()) session.dispose();
    shelf()?.dispose();
    ++routeRevision;
  });
  // Publish the account and filter revisions together so a new feed only mounts once.
  const savingRecording = signal(false);
  const recordingError = signal("");
  const updateProfile = (status: AccountStatus) => batch(() => {
    if (!alive) return;
    const previous = accountStatus();
    if (previous && status.revision <= previous.revision) return;
    const mainChanged = previous?.roleRevisions[0] !== status.roleRevisions[0];
    const recommendationChanged = previous?.roleRevisions[2] !== status.roleRevisions[2];
    const blockedFilterChanged = status.preferences.filterBlockedAuthors !== previous?.preferences.filterBlockedAuthors;
    if (mainChanged) {
      videoSpace.set(null);
      if (queue()) {
        order.stop();
        queue.set(undefined);
      }
      avatar.set(null);
      const mid = status.roles[0];
      if (library() === "personal" && creator()?.mid !== mid) creator.set(null);
      const revision = status.roleRevisions[0];
      initialCard = mid ? fetchCard(mid, revision) : undefined;
      gallery.close();
      if (menuVideo()) closeCard();
      resetComments();
      videoPanel.set(null);
      inbox()?.dispose();
      inbox.set(mid ? createInbox(revision, () => followingChanged(revision)) : null);
      if (!mid && (library() === "messages" || library() === "savedReplies")) selectLibrary(fromPersonal ? "personal" : rootPage());
      if (!mid && (settingsOpen() === "blacklist" || settingsOpen() === "rules")) settingsOpen.set("settings");
      dynamicsVisited.set(library() === "dynamics");
      selectedDynamic.set(null);
      topicRoute.set(null);
      editor()?.dispose();
      editor.set(mid ? createDynamicEditor(revision) : null);
    }
    applyTheme(status.preferences);
    const displayMode = status.preferences.displayMode ?? automaticDisplayMode;
    if (platform.os === "android" && displayMode !== (previous?.preferences.displayMode ?? automaticDisplayMode)) {
      host.post("display.preferred", displayMode);
    }
    recordingError.set("");
    accountStatus.set(status);
    if (detail() && !showReply()) commentsOpen.set(false);
    discovery.configure(status);
    if (previous && mainChanged && pages().length) {
      const page = reading();
      const retained = pages().filter(item => "discussion" in item || "postId" in item || "bubble" in item);
      pages.set(retained);
      if (page && "mid" in page) visit({ mid: page.mid, navigation: signal<SpaceNavigation | null>(null) });
      else if (page && ("article" in page || "articleCollection" in page)) void open(readingAddress(page), undefined, undefined, "library");
    }
    const owner = shelf();
    const updateChannel = (session: ChannelSession) => {
      if (session.mode === "seasons") {
        if (mainChanged) session.mainChanged(!!status.roles[0]);
        if (recommendationChanged) session.catalogChanged();
      } else {
        if (mainChanged) session.mainChanged(mainRevision());
        if (mainChanged || recommendationChanged || blockedFilterChanged || !!previous?.incognito !== !!status.incognito) {
          session.reload();
        }
      }
    };
    for (const session of channels.values()) updateChannel(session);
    if (owner?.mode === "seasons" || owner?.mode === "live") updateChannel(owner);
    else if (previous && owner) {
      if (owner.mode === "history") {
        if (previous.roleRevisions[1] !== status.roleRevisions[1] || (!status.roles[1] && mainChanged)) selectLibrary(owner.mode);
      } else if (mainChanged && owner.mode !== "downloads") {
        creator.set(null);
        selectLibrary(owner.mode);
      }
    }
    if (previous && (mainChanged || blockedFilterChanged ||
        status.preferences.checkCooperativeAuthors !== previous.preferences.checkCooperativeAuthors)) {
      refreshDiscovery();
    } else if (previous && recommendationChanged) {
      discovery.refresh();
    }
  });
  const setRecording = async (recordSearchHistory: boolean) => {
    const current = accountStatus();
    if (!current || savingRecording()) return;
    savingRecording.set(true);
    recordingError.set("");
    try {
      updateProfile(await host.call<AccountStatus>("profile.command", {
        action: "setPreferences", revision: current.revision, preferences: { recordSearchHistory },
      }));
    } catch {
      if (alive && accountStatus() === current) recordingError.set("搜索记录设置未保存，请重试");
    } finally {
      if (alive) savingRecording.set(false);
    }
  };
  let foreground = lifecycle() === "active";
  let resumeRevision = 0;
  setPaginationActive(foreground);
  effect(() => {
    const active = lifecycle() === "active";
    if (active === foreground) return;
    foreground = active;
    const owner = ++resumeRevision;
    if (!active) return setPaginationActive(false);
    void profileStatus().then((status) => {
      if (owner === resumeRevision) updateProfile(status);
    }, () => {}).finally(() => {
      if (alive && owner === resumeRevision) setPaginationActive(true);
    });
  });
  const { startVideo, startCid, startPositionMs } = host.params;
  void profileStatus().then(updateProfile, () => {}).then(() => {
    if (!alive || routeRevision !== 0 || discovery.started()) return;
    const initial = navigationLayout(accountStatus()?.preferences);
    layout.set(initial);
    if (!library() && !hasSearchBack()) root.set(initial.initial);
    if (typeof startVideo === "string") {
      if (root() === "dynamics") dynamicsVisited.set(true);
      void open(
        startVideo,
        typeof startCid === "string" ? startCid : undefined,
        typeof startPositionMs === "number" ? startPositionMs : 0,
      );
    } else if (!library() && !hasSearchBack()) selectRoot(root());
  });
  const rootPage = () => root() === "mine" ? "personal" : root() === "dynamics" ? "dynamics" : null;
  let homeStarted = false;
  const startHome = () => {
    if (homeStarted) return;
    homeStarted = true;
    const id = layout().channel;
    if (id === "live" || id === "bangumi" || id === "cinema") selectEmbedded(id);
    else discovery.selectFeed(id);
  };
  const selectRoot = (id: RootTab) => {
    root.set(id);
    if (id === "home") {
      selectLibrary(null);
      startHome();
    } else openLibrary(id === "mine" ? "personal" : "dynamics");
  };
  const openLibrary = (mode: LibraryPage) => {
    if (mode === "personal" && hasTab("mine")) root.set("mine");
    if (mode === "dynamics" && hasTab("dynamics")) root.set("dynamics");
    fromPersonal = library() === "personal" && mode !== "dynamics" && mode !== "personal";
    settingsOpen.set(false);
    creator.set(null);
    selectLibrary(mode);
    if (mode === "dynamics") dynamicsVisited.set(true);
  };
  const openChat = (owner: Inbox, contact: Contact) => {
    if (videoPanel() !== "share" || inbox() !== owner) return;
    videoPanel.set(null);
    closeDetail([]);
    openLibrary("messages");
    owner.selected.set(null);
    owner.direct.selected.set(contact);
  };
  const actionOwner = computed(() => interactiveVideo() && inbox() && mainRevision() !== undefined
    ? [currentAid(), mainRevision()].join(":") : undefined);
  const actions = signal<ReturnType<typeof createVideoActions>>();
  effect(() => {
    const key = actionOwner();
    if (!key) {
      actions.set(undefined);
      return;
    }
    untracked(() => {
      const owner = shelf();
      const video = detail()!;
      const revision = mainRevision()!;
      actions.set(createVideoActions({
        aid: currentAid()!, authorId: video.authorId, coinLimit: video.coinLimit,
        video: video.isSeason ? { ...video.video, bvid: playback.selected()?.episodeBvid ?? "" } : video.video,
        intro: video.intro, isSeason: video.isSeason,
        favoritesChanged: () => {
          if (!alive || revision !== mainRevision()) return;
          spaceNavigation()?.changed("favorites");
          if (owner?.mode === "favorites") owner.favoritesChanged();
        },
        activityChanged: (change) => {
          if (!alive || revision !== mainRevision()) return;
          const space = spaceNavigation();
          if (change.kind === "coin" || change.kind === "triple") space?.changed("coins");
          if (change.kind !== "coin" || change.withLike) space?.changed("likes");
        },
        laterChanged: owner?.mode === "later" ? owner.reload : undefined,
        revision, inbox: inbox()!, openChat,
      }));
    });
  });
  function ActionBar(props: { compact?: boolean }) {
    return <>
      {!props.compact && !actions() && interactiveVideo() && !detail()?.course && !detail()?.isSeason &&
        mainRevision() === undefined && <GuestVideoActions intro={detail()?.intro} bvid={detail()!.video.bvid}
          panel={videoPanel()} setPanel={videoPanel.set} />}
      <Each of={actions() ? [actions()!] : []} key={(session) => session.aid + ":" + session.revision}>
      {(session) => <VideoActions session={session()} compact={props.compact}
        panel={videoPanel()} setPanel={videoPanel.set} />}
    </Each></>;
  }
  const openFromLibrary = (address: string, cid?: string, positionMs?: number) => {
    void open(address, cid, positionMs, "library");
  };
  const openReaderSpace = (mid: string) => {
    resetComments();
    visit({ mid, navigation: signal<SpaceNavigation | null>(null) });
  };
  const openPost = (postId: string) => visit({ postId, postNavigation: signal<DynamicNavigation | null>(null) });
  const viewOwn = () => {
    const current = editor();
    if (!current) return;
    if (videoSpace()) closeDetail([]);
    current.viewOwn();
    if (reading()) showPages([]);
    selectedDynamic.set(null);
    topicRoute.set(null);
    openLibrary("dynamics");
  };
  function Space(props: { mid: string; initialPosts?: boolean; currentVideo?: WatchedUpload;
    hidden: boolean; register: (navigation: SpaceNavigation | null) => void }) {
    const changed = onFollowingChanged();
    const revision = mainRevision();
    return <CreatorSpace goBack={back} mid={props.mid} initialPosts={props.initialPosts} currentVideo={props.currentVideo}
      revision={mainRevision()} hidden={props.hidden} openQueue={openQueue}
      updateAvatar={src => { ++avatarRequest; initialCard = undefined; avatar.set(src); }}
      followPreferences={{ status: accountStatus, update: updateProfile }}
      viewer={accountStatus()?.roles[0] ?? undefined}
      checks={checks} filterRevision={filterRevision()} topicScope={topicScope} preview={gallery.preview} subscriptionsChanged={subscriptionsChanged}
      register={props.register} editor={editor()} viewOwn={viewOwn}
      changeBlock={changeBlock} followingChanged={() => {
        changed();
        if (alive && revision === mainRevision() && props.mid === detail()?.authorId) authorVersion.set(authorVersion() + 1);
      }} open={openFromLibrary} searchPublic={(keyword, mid) => {
        if (videoSpace()) closeDetail([]);
        if (reading()) showPages([]);
        settingsOpen.set(false);
        discovery.searchCreator(keyword, mid);
        creator.set(null);
        selectLibrary(null);
      }} />;
  }
  const homeCreator = (mid: string) => {
    openLibrary("creator");
    openCreator(mid);
  };
  function ChannelContent() {
    return <Each of={channel() ? [channel()!] : []}>{(item) => {
      const session = item();
      if (session.mode === "live") {
        return <LiveRooms embedded session={session} open={openFromLibrary} openCreator={homeCreator} preview={gallery.preview}
          openSearch={() => openLibrary("live")} />;
      }
      return <Seasons embedded session={session} signedIn={mainRevision() !== undefined}
        preview={gallery.preview} open={openFromLibrary} />;
    }}</Each>;
  }
  const desktopHome = () => rail() && !hasSearchBack() && !discovery.input();
  const rail = () => layout().side || viewport().width >= 760;
  const rootTab = () => {
    if (route() || creator() || settingsOpen() || profileOpen()) return false;
    if (library() === "dynamics") return hasTab("dynamics") && !selectedDynamic() && !topicRoute() && !composingDynamic();
    return library() === "personal" ? hasTab("mine") : !library() && !hasSearchBack();
  };
  const hasHomeBack = () => !library() && (channel()?.hasBack() ?? discovery.hasChannelBack());
  const returnToFirst = () => !accountStatus()?.preferences.directExitOnBack && root() !== layout().tabs[0].id;
  const backToFirst = () => { if (returnToFirst()) selectRoot(layout().tabs[0].id); };
  const hasBack = computed(() => !rootTab() || !!menuVideo() || !!gallery.selection() || hasHomeBack() || returnToFirst());
  effect(() => host.post("vod.has-back", hasBack()));
  const scanError = signal("");
  let activeScan: object | undefined;
  effect(() => {
    if (!rootTab() || library() || menuVideo() || gallery.selection()) {
      activeScan = undefined;
      scanError.set("");
    }
  });
  const scan = async () => {
    if (activeScan) return;
    const owner = {};
    activeScan = owner;
    scanError.set("");
    try {
      const address = await host.call<string>("qr.scan", {
        dark: color.isDark, surface: color.background, foreground: color.onSurface, primary: color.primary,
      }, { timeout: 0 });
      if (alive && activeScan === owner && address) void open(address);
    } catch (error) {
      if (alive && activeScan === owner) scanError.set(errorText(error));
    } finally {
      if (activeScan === owner) activeScan = undefined;
    }
  };
  const tools = {
    settings: () => {
      barEditor.set(null);
      themeVisible.set(false);
      settingsQuery.set(null);
      settingsSection.set("all");
      settingsOpen.set("settings");
    },
    profile: () => {
      profileOpen.set(true);
    },
  };
  const link = (page: "history" | "favorites" | "subscriptions" | "later" | "following" | "downloads" | "searchHistory" | "messages",
    label = libraryTitles[page]): Destination => ({
    icon: page === "searchHistory" ? "search" : page === "messages" ? undefined : page,
    label, run: () => openLibrary(page),
  });
  const navigation = () => ({
    layout: layout(), selected: root(), drawer: layout().tabletDrawer && viewport().width >= 760 && layout().tabs.length > 1,
    home: () => {
      if (library()) return selectRoot("home");
      (channel() ?? discovery).topOrRefresh();
    },
    dynamics: () => { if (library() !== "dynamics") openLibrary("dynamics"); },
    mine: () => { if (library() !== "personal") openLibrary("personal"); },
  });
  const homeTools = () => {
    const unread = inbox()?.total();
    return { ...tools, showSettings: !hasTab("mine"), scan: platform.os === "android" && !library() ? scan : undefined,
      avatar: avatar(), mine: accountStatus()?.roles[0] ? navigation().mine : undefined,
      messages: accountStatus()?.roles[0]
      ? { ...link("messages", badge("消息", unread)), unread } : undefined };
  };
  const personal = () => {
    const roles = accountStatus()?.roles;
    return [
      ...(roles?.[1] || roles?.[0] ? [link("history", "历史")] : []),
      ...(roles?.[0] ? [link("favorites"), link("subscriptions"), link("later"), link("following")] : []),
      link("downloads"), link("searchHistory"),
    ];
  };
  const filterPage = computed(() => {
    const tab = discovery.tab();
    return (tab === "article" || tab === "user") && discovery.editing() && discovery.search() ? tab : null;
  });
  const searchingSettings = computed(() => settingsQuery() !== null && settingsOpen() === "settings" && !route() &&
    !profileOpen() && !themeVisible() && !barEditor());
  const pageTitle = () => {
    if (videoSpace()) return videoSpace()!.page.navigation()?.title();
    if (profileOpen()) return "账号与备份";
    if (settingsOpen() === "settings" && !route() && themeVisible()) return "选择应用主题";
    if (settingsOpen() === "settings" && !route() && barEditor()) return barEditor() === "navBarSort" ? "Navbar编辑" : "首页标签页编辑";
    if (settingsOpen() === "diagnostics" && !route()) return "日志与诊断";
    if (settingsOpen() && !creator() && !route()) return settingsOpen() === "blacklist" ? "黑名单" : settingsOpen() === "rules" ? "弹幕屏蔽" :
      searchingSettings() ? "搜索设置" : settingsTitle(settingsSection());
    if (route()) {
      const page = reading();
      if (page && "article" in page) return (page.article.opusSubject ? "图文" : "专栏") + (readingComments() ? "评论" : "详情");
      if (page && "articleCollection" in page) return "专栏文集";
      if (page && "postId" in page && composingDynamic()) return "动态编辑";
      if (page && "music" in page) return page.videos() ? "使用该音乐的稿件" : page.discussion()?.thread() ? "评论详情" : "音乐详情";
      if (page && "discussion" in page) return page.discussion()?.thread() ? "评论详情" : "match" in page ? "比赛详情" : "查看评论";
      if (page && "navigation" in page) return page.navigation()?.title();
      return detached() ? detail()?.video.title : undefined;
    }
    if (creator()) return spaceNavigation()?.title();
    if (composingDynamic()) return "动态编辑";
    const page = library();
    if (page === "personal" && !hasTab("mine")) return "我的";
    if (page === "dynamics" && !hasTab("dynamics") && !topicRoute() && !selectedDynamic()) return "动态";
    if (page === "messages") return inbox()?.title() ?? "消息";
    if (page && page !== "personal" && page !== "dynamics") return libraryTitles[page];
    if (filterPage()) return filterPage() === "article" ? "专栏筛选" : "用户筛选";
  };
  let introScroll: ScrollRef | undefined;
  let relatedScroll: ScrollRef | undefined;
  let scrollComments: (() => void) | undefined;
  const selectVideoTab = (showComments: boolean) => {
    if (showComments !== readingComments()) {
      if (showComments) openComments();
      else commentsOpen.set(false);
      return;
    }
    if (showComments) scrollComments?.();
    else (desktopVideo() ? relatedScroll : introScroll)?.scrollTo({ y: 0, animated: !reduceMotion() });
  };

  function VideoPages() {
    const width = signal(0);
    const drag = signal<number | null>(null);
    const tabs = () => !allParts() && (interactiveVideo() || !!courseLesson());
    const sliding = () => platform.os === "android" && tabs() && showReply();
    const scope = computed(() => {
      const session = comments();
      if (!sliding() || !width() || fullScreen() || inPip() || videoSpace() || videoPanel() || gallery.selection() ||
          (readingComments() && (session?.thread() || session?.writing() || session?.deleting() || session?.composing()))) return null;
      return [detail()?.video.bvid, selectedPart(), mainRevision(), width(), readingComments()].join("/");
    });
    const swipe = tabSwipe(scope, step => {
      if (readingComments() !== (step > 0)) selectVideoTab(step > 0);
    }, drag.set);
    effect(() => {
      scope();
      drag.set(null);
    });
    const progress = () => Math.max(0, Math.min(1, Number(readingComments()) - (drag() ?? 0) / Math.max(1, width())));
    const pane = (replies: boolean): ViewStyle => {
      const active = readingComments() === replies;
      return {
        position: "absolute", top: 0, bottom: 0, left: 0, right: 0,
        pointerEvents: active ? "auto" : "none",
        display: active || sliding() ? "flex" : "none",
        ...sliding() && tabSlide(Number(replies) - progress(), drag() !== null),
      };
    };
    return <View {...swipe} accessibilityElementsHidden={fullScreen()} style={{
      display: fullScreen() ? "none" : "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0,
      borderLeftWidth: splitDetail() ? 1 : 0, borderLeftColor: color.divider,
    }}>
      {tabs() && !(sliding() && readingComments() && comments()?.thread()) &&
        <VideoTabs related={desktopVideo()} showReply={showReply()} comments={readingComments()}
        progress={progress()} dragging={drag() !== null} count={comments()?.total() ?? detail()?.intro?.replies}
        danmaku={!detached() && metadataTarget() ? {
          enabled: settings.danmaku().enableShowDanmaku, actions: danmakuActions(),
        } : undefined}
        select={selectVideoTab} />}
      <View onLayout={({ bounds }) => width.set(bounds.size.width)}
        style={{ flex: 1, minHeight: 0, overflow: "hidden", display: allParts() ? "none" : "flex" }}>
        <View accessibilityElementsHidden={readingComments()} style={pane(false)}>
          {desktopVideo() ? (
            <Scroll scrollbar={showScrollbars} ref={(ref) => { relatedScroll = ref; }}
              testID="vod-related" style={{ flex: 1 }} contentStyle={{ padding: 12 }}>
              <Each of={[`${detail()!.video.bvid}:${filterRevision()}`]}>
                {() => <RelatedVideos bvid={detail()!.video.bvid} checks={checks} open={openFromLibrary} />}
              </Each>
            </Scroll>
          ) : <VideoInfo />}
        </View>
        <View accessibilityElementsHidden={!readingComments()} style={pane(true)}>
          {comments() && (sliding() || readingComments()) ?
            <Comments preview={gallery.preview} session={comments()!} visible={readingComments()}
              signIn={() => videoPanel.set("signin")}
              videoHeader={videoHeader}
              bindScroll={(scroll) => { scrollComments = scroll; }} />
            : drag() !== null && <Loading label="正在加载评论…" />}
        </View>
      </View>
      {allParts() && <VideoParts parts={detail()!.parts} current={playback.selected()} all
        select={selectPart} toggle={() => allParts.set(false)} />}
    </View>;
  }

  function VideoInfo() {
    const hidden = () => !desktopVideo() && hideIntro();
    const header = createHeaderScroll(videoHeader, () => !hidden());
    return (
      <Scroll scrollbar={showScrollbars} ref={(ref) => { introScroll = ref; header.bind(ref); }} testID="vod-intro" accessibilityElementsHidden={hidden()}
        style={{ flex: 1, minHeight: 0, flexDirection: "column", marginTop: header.margin() }}
        onLayout={({ bounds }) => header.height.set(bounds.size.height)}
        onScroll={({ offset }) => header.scroll(offset.y)}
        contentStyle={{ paddingHorizontal: detailInset, paddingBottom: detailInset, gap: 12,
          minHeight: inlineHeader() ? header.height() + header.padding() : undefined,
          paddingTop: detailInset + header.padding() }}>
        {!detail()?.season && <View style={{ flexDirection: desktopVideo() ? "row" : "column", gap: 12 }}>
          <View style={{ flex: desktopVideo() ? 1 : undefined, minWidth: 0 }}>
            {detail()?.authorId && !detail()?.offline ? (
              <Each of={[`${detail()!.authorId}:${mainRevision()}:${authorVersion()}:${blacklistVersion()}`]}>
                {() => <InlineCreator mid={detail()!.authorId!} revision={mainRevision()}
                  owner={{ name: detail()!.video.author, avatar: detail()!.intro?.avatar, expanded: creatorOpen(),
                    toggle: () => showAuthor(detail()!.authorId!), signIn: () => videoPanel.set("signin") }}
                  followingChanged={onFollowingChanged()} open={openFromLibrary}
                  currentVideo={detail()!.aid ? { aid: detail()!.aid!, bvid: detail()!.video.bvid } : undefined} />}
              </Each>
            ) : !!detail()?.video.author && <Text style={{ color: color.secondary, fontSize: 14 }}>{detail()?.video.author}</Text>}
          </View>
          {desktopVideo() && <View style={{ flex: 1, minWidth: 0 }}><ActionBar /></View>}
        </View>}
        {detail()?.course ? <CourseIntro course={detail()!.course!} video={detail()!.video}
          description={detail()!.description} views={detail()!.intro?.views}
          parts={detail()!.parts} current={playback.selected()} select={selectPart} />
          : detail()?.season ? <SeasonIntro season={detail()!.season!} video={detail()!.video}
          intro={detail()!.intro} description={detail()!.description} /> : interactiveVideo() ? <VideoTitle title={detail()!.video.title} description={detail()!.description}
          online={online()} intro={detail()!.intro} bvid={detail()!.video.bvid}
          cid={playback.selected()?.cid} revision={mainRevision()} openMusic={openMusic} /> : <>
          <Text style={{ color: color.text, fontSize: 18, fontWeight: "600" }}>{detail()?.video.title}</Text>
          {!!online() && <Text style={{ color: color.secondary, fontSize: 12 }}>{online()}人正在看</Text>}
          {!!detail()?.description && <Text style={{ color: color.secondary, fontSize: 14 }}>{detail()?.description}</Text>}
        </>}
        {detail()?.season && mainRevision() !== undefined && (
          <Each of={[`${detail()!.season!.id}:${mainRevision()}`]}>
            {() => {
              const owner = shelf();
              const revision = mainRevision()!;
              return <FollowSeason id={detail()!.season!.id} kind={detail()!.season!.kind} revision={revision}
                changed={() => {
                  if (!alive || revision !== mainRevision()) return;
                  spaceNavigation()?.changed("bangumi");
                  for (const session of channels.values()) {
                    if (session.mode === "seasons") session.subscriptionsChanged();
                  }
                  if (owner?.mode === "seasons") owner.subscriptionsChanged();
                }} />;
            }}
          </Each>
        )}
        {!desktopVideo() && !fullScreen() && <ActionBar />}
        {(detail()?.season?.editions?.length ?? 0) > 1 &&
          <SeasonTabs season={detail()!.season!} open={openFromLibrary} />}
        {!detail()?.course && !allParts() && (detail()?.parts.length ?? 0) > 1 &&
          <VideoParts parts={detail()!.parts} current={playback.selected() ?? detail()!.parts[initialPartIndex]} all={false}
            select={selectPart} toggle={() => allParts.set(true)} />}
        {!detail()?.live && !detail()?.offline && !detail()?.course && <VideoExtras />}
        <View style={{ alignItems: "flex-start", gap: 8 }}>
          {detail()?.live && <LivePanel room={detail()!.live!} revision={mainRevision()} expanded={chatOpen()} visible={!fullScreen()}
            toggle={() => chatOpen.set(!chatOpen())} />}
          {collectionOpen() && detail()?.collection && (
            <VideoCollection collection={detail()!.collection!} bvid={detail()!.video.bvid} cid={selectedPart()}
              aid={detail()!.aid} revision={mainRevision()} subscriptionsChanged={subscriptionsChanged}
              open={(entry) => {
                const current = detail();
                if (!current) return;
                if (entry.bvid === current.video.bvid) {
                  if (!entry.cid || entry.cid === selectedPart()) return;
                  const part = current.parts.find((item) => item.cid === entry.cid);
                  if (part) {
                    selectPart(part);
                    return;
                  }
                }
                openFromLibrary(entry.address);
              }} />
          )}
          <Each of={!desktopVideo() && showRelated() ? [`${detail()!.video.bvid}:${filterRevision()}`] : []}>
            {() => <RelatedVideos bvid={detail()!.video.bvid} checks={checks} open={openFromLibrary} />}
          </Each>
        </View>
      </Scroll>
    );
  }

  function VideoExtras() {
    const download = createVideoDownload(downloadTarget);
    return <>
      <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: color.divider, paddingTop: 6 }}>
        <VideoTool icon="download" caption={download.busy() ? "准备中" : "下载"}
          label={download.busy() ? "正在准备下载…" : "选择下载画质"}
          disabled={!downloadTarget() || download.busy()} run={() => videoPanel.set("download")} />
        {detail()?.collection && <VideoTool icon="collection" caption="合集"
          label={collectionOpen() ? "收起合集" : "查看合集"} selected={collectionOpen()} run={() => collectionOpen.set(!collectionOpen())} />}
      </View>
      {videoPanel() === "download" && <DownloadSheet job={downloadTarget()} qualities={plan()?.qualities}
        close={() => videoPanel.set(null)} add={download.add} />}
      {!!download.message() && <Text style={{ color: color.secondary }}>{download.message()}</Text>}
    </>;
  }

  const splitArticle = () => readingComments() && viewport().width >= detailSplitWidth;
  const splitDetail = () => !fullScreen() && !inPip() && !detached() &&
    (viewport().width >= detailSplitWidth || (viewport().width >= 650 && viewport().height < 520));
  const settings = createPlayerSettings(accountStatus, updateProfile);
  const metadata = createPlaybackMetadata();
  effect(() => {
    const source = metadataTarget();
    const preferences = settings.controls();
    untracked(() => void metadata.select(source, preferences));
  });
  cleanup(() => { void metadata.select(); });
  const online = signal("");
  const onlineEnabled = computed(() => settings.controls().enableOnlineTotal && lifecycle() === "active" && !inPip());
  const onlineBvid = computed(() => metadataTarget()?.bvid);
  const onlineCid = computed(() => metadataTarget()?.cid);
  const heartbeatRevision = computed(() => accountStatus()?.roleRevisions[1]);
  effect(() => {
    online.set("");
    if (!onlineEnabled()) return;
    const bvid = onlineBvid();
    const cid = onlineCid();
    const roleRevision = heartbeatRevision();
    if (!bvid || !cid || roleRevision === undefined) return;
    cleanup(watchOnlineTotal(() => host.call<string>("vod.query", {
      action: "onlineTotal", bvid, cid, roleRevision,
    }), online.set));
  });
  const expandPortrait = () => screen.portrait() && settings.controls().enableVerticalExpand;
  const desktopVideo = computed(() => splitDetail() && viewport().width >= 1280 && viewport().height >= 600 &&
    showRelated() && !screen.portrait());
  const playerColumn = () => {
    const width = viewport().width;
    const available = detailSize().height || viewport().height;
    const preferred = expandPortrait() ? Math.max(276, Math.round(available * 9 / 16)) : Math.floor(width * (desktopVideo() ? 0.75 : 0.62));
    return Math.min(preferred, width - 320);
  };
  const playerWidth = () => splitDetail() ? playerColumn() : detailSize().width || viewport().width;
  const playerHeight = () => {
    const available = detailSize().height || viewport().height;
    if (fullScreen() || inPip()) return available;
    if (platform.os === "android" && !splitDetail() && screen.portrait() && viewport().height > viewport().width) {
      // Flutter sizes vertical video before subtracting the system bars. In a
      // nearly square window leave the tabs and one row reachable.
      const expanded = Math.max(viewport().height * 0.65, playerWidth());
      return Math.min(expanded, Math.max(available * 0.65, available - 44 - 56));
    }
    const limit = desktopVideo() ? available - 150 : splitDetail() ? available : available * 0.65;
    if (screen.portrait()) return limit;
    return Math.min(limit, playerWidth() * 9 / 16);
  };
  const headerOffset = signal(0);
  const pausedTicket = signal<number>();
  const inlineHeader = () => platform.os === "android" && !splitDetail() && !fullScreen() && !inPip() &&
    !allParts() && !detail()?.live && viewport().height > viewport().width && !!plan();
  const pinnedHeight = () => Math.min(playerHeight(), playerWidth() * 9 / 16);
  const headerLimit = () => inlineHeader() ? Math.max(0, playerHeight() - (pausedTicket() === plan()?.ticket ? 56 : pinnedHeight())) : 0;
  const headerInset = computed(() => Math.min(headerOffset(), headerLimit()));
  const videoHeader = {
    limit: headerLimit, inset: headerInset, move: headerOffset.set,
    covered: () => !!videoPanel() || !!videoSpace(),
  };
  const headerRatio = () => Math.max(0, pinnedHeight() - (playerHeight() - headerInset())) / Math.max(1, pinnedHeight() - 56);
  effect(() => {
    plan()?.ticket;
    inlineHeader();
    headerOffset.set(0);
  });
  const order = createPlaybackOrder({
    playback, media: detail, repeat: settings.repeat, checks, queue,
    recommendations: relatedVideos, allowRelated: () => settings.controls().showRelatedVideo,
    open: (address) => void open(address, undefined, undefined, "advance"),
    // Do not discard an active discussion, gallery or draft just because the video ended.
    canLeave: () => alive && !commentsOpen() && !gallery.selection() && !videoPanel() && !allParts() && !videoSpace(),
    filterKey: () => `${filterRevision()}:${accountStatus()?.roleRevisions.join(":")}`,
  });
  cleanup(settings.dispose);
  cleanup(order.cancel);
  const sleep = createSleepTimer(playback, order.stop);
  effect(() => {
    plan();
    sleep.unbind();
  });
  effect(() => {
    if (lifecycle() === "active") sleep.tick();
  });
  cleanup(sleep.cancel);
  const playbackProps = {
    settings, order, sleep, metadata,
    get online() { return online(); },
    get plan() { return plan(); },
    get live() { return !!detail()?.live; },
    get offline() { return !!detail()?.offline; },
    get mainRevision() { return mainRevision(); },
    get disabled() { return resolvingMedia(); },
    get message() { return playbackStatus() || qualityError() || (detail()?.offline ? progressError() : ""); },
    get retry() { return playbackFailed() ? retry : undefined; },
    get speed() { return speed(); },
    get initialVolume() { return volume(); },
    onVolume: (value: number) => volume.set(value),
    onSpeed: (rate: number) => speed.set(rate),
    onQuality: playback.changeQuality,
    get liveLines() { return playback.liveLines(); },
    onLiveLine: playback.changeLiveLine,
    onState: (state: PlayerState) => {
      if (!playback.observe(state)) return false;
      const paused = state.ready && !state.failed && (state.ended || !(state.playWhenReady ?? state.playing));
      if (state.ready && !state.failed && !paused && pausedTicket() === state.generation) headerOffset.set(0);
      if (state.ready || state.failed) pausedTicket.set(paused ? state.generation : undefined);
      if (state.ready && !state.failed) void metadata.firstFrame(volume() === 0 || !!state.systemMuted);
      if (state.ready && state.playing && !state.failed && !state.ended) {
        markWatched?.();
        markWatched = undefined;
        if (!awaitingFirstPlay) return true;
        awaitingFirstPlay = false;
        if (settings.controls().enableAutoEnter && !detached() && !inPip() && !videoSpace() && !videoPanel()) setFullScreen(true);
      }
      return true;
    },
  };

  return (
    <View
      onLayout={({ bounds }) => {
        viewport.set({ width: bounds.size.width, height: bounds.size.height });
      }}
      style={{
        flex: 1, backgroundColor: inPip() || fullScreen() ? "#000000" : color.background,
        paddingTop: inPip() || fullScreen() ? 0 : "env(safe-area-inset-top)",
        paddingLeft: inPip() || fullScreen() ? 0 : "env(safe-area-inset-left)",
        paddingRight: inPip() || fullScreen() ? 0 : "env(safe-area-inset-right)",
        paddingBottom: inPip() || fullScreen() ? 0 : "env(safe-area-inset-bottom)",
      }}
    >
      {desktopWindowAvailable && <Window id="vod-playback" parent="main" kind="normal"
        open={detached()} title={detail()?.video.title ?? "PiliAurora"} level={floating() ? "floating" : "normal"}
        defaultSize={{ width: 800, height: 550 }} defaultPosition="parentCenter" restoreBounds
        onOpenChange={({ open, reason }) => { if (!open && reason !== "parentClose") movePlayer(false); }}>
        <Player width={0} {...playbackProps} windowTools={() => <>
          <PlayerButton overlay label="回到主窗口" text="回到主窗口" run={() => movePlayer(false)} />
          <PlayerButton overlay label={floating() ? "取消置顶" : "置顶"} text={floating() ? "取消置顶" : "置顶"}
            selected={floating()} run={() => floating.set(!floating())} />
        </>} />
      </Window>}
      <View style={{ flex: 1, flexDirection: "row" }}>
      {rail() && rootTab() && <HomeRail nav={navigation()} personal={personal()} search={browseSearch}
        tools={library() || desktopHome() ? homeTools() : undefined} />}
      <View style={{ flex: 1, minWidth: 0 }}>
      {!!pageTitle() && <View testID="page-heading" accessibilityElementsHidden={fullScreen() || inPip()} style={{
        flexDirection: "row", alignItems: "center", paddingLeft: 6, paddingRight: 16, minHeight: 56, gap: 6,
        display: fullScreen() || inPip() ? "none" : "flex",
      }}>
        <BackButton run={back} />
        {searchingSettings() ? <SettingsSearchBar query={settingsQuery} /> :
        <Text style={{ color: color.text, fontSize: 16, fontWeight: "500", minWidth: 0, flexShrink: 1, numberOfLines: 1 }}>
          {pageTitle()}
        </Text>}
        {article() && (
          <View style={{ flexGrow: 1, alignItems: "flex-end" }}>
            <Action label={readingComments() ? "收起评论" : "评论"}
              run={() => readingComments() ? commentsOpen.set(false) : openComments()} />
          </View>
        )}
      </View>}
      {library() === "messages" && (
        <View accessibilityElementsHidden={!!route()} style={{
          flex: 1, flexDirection: "column", display: route() ? "none" : "flex",
        }}>
          <Each of={inbox() ? [inbox()!] : []}>
            {(owner) => <Messages inbox={owner()} preview={gallery.preview} openVideo={openFromLibrary} openCreator={openReaderSpace}
              visible={() => !route() && !gallery.selection()} />}
          </Each>
        </View>
      )}
      {dynamicsVisited() && (
        <View accessibilityElementsHidden={library() !== "dynamics" || !!creator() || !!route() || profileOpen() || !!settingsOpen()} style={{
          flex: 1, flexDirection: "column", display: library() === "dynamics" && !creator() && !route() && !profileOpen() && !settingsOpen() ? "flex" : "none",
        }}>
          {rootTab() && !rail() && !hasTab("mine") && <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
            {!hasTab("home") && <ShellActions search={browseSearch} messages={homeTools().messages} />}
            <Action label="设置" run={tools.settings} />
          </View>}
          <Each of={[mainRevision() ?? "guest"]}>
            {() => <Dynamics goBack={back} registerDetail={dynamicNavigation.set} preview={gallery.preview} checks={checks}
              profile={tools.profile} topic={topicRoute()} showTopics={topicRoute.set} filterRevision={filterRevision()} topicScope={topicScope} selected={selectedDynamic()}
              avatar={avatar()} ownMid={accountStatus()?.roles[0] ?? undefined}
              select={selectedDynamic.set} editor={editor()} covered={!!creator() || !!route() || profileOpen() || !!settingsOpen() || library() !== "dynamics"}
              open={openFromLibrary} openCreator={openCreator} />}
          </Each>
        </View>
      )}
      {creator() && (
        <View accessibilityElementsHidden={!!route()} style={{ flex: 1, flexDirection: "column", display: route() ? "none" : "flex" }}>
            <Each of={[`${creator()!.mid}:${mainRevision()}:${creator()!.initialPosts}`]} key={(key) => key}>
              {() => <Space mid={creator()!.mid} initialPosts={creator()!.initialPosts} hidden={!!route()} register={librarySpace.set} />}
            </Each>
        </View>
      )}
      <Each of={pages()} key={page => readingAddress(page) + ":" + mainRevision()}>
        {item => {
          const page = item();
          const hidden = () => reading() !== page && videoSpace()?.page !== page;
          const motion = enterStyle("page");
          return <View accessibilityElementsHidden={hidden()} style={{ ...motion, flex: 1, flexDirection: "column", minHeight: 0,
            display: hidden() ? "none" : "flex" }}>
            {"mid" in page ? <Space mid={page.mid} hidden={hidden()} register={page.navigation.set}
              currentVideo={videoSpace()?.page === page ? videoSpace()?.current : undefined} />
              : "bubble" in page ? <Bubble id={page.bubble} revision={mainRevision()} hidden={hidden()}
                sorting={page.sorting} goBack={back} openPost={openPost} />
              : "postId" in page ? <>
                <View accessibilityElementsHidden={!!composingDynamic()} style={{ flex: 1, flexDirection: "column", display: composingDynamic() ? "none" : "flex" }}>
                  <DynamicDetail id={page.postId} hidden={hidden() || !!composingDynamic()} goBack={back}
                    registerDetail={page.postNavigation.set} preview={gallery.preview} checks={checks} topicScope={topicScope}
                    revision={mainRevision()} editor={editor()} openCreator={openReaderSpace} open={openFromLibrary} />
                </View>
                {!hidden() && editor() && <DynamicEditorPanel editor={editor()!} select={openPost} viewOwn={viewOwn} />}
              </>
              : "subject" in page ? <MainReply subject={page.subject} revision={mainRevision()} hidden={hidden()}
                preview={gallery.preview} register={page.discussion.set} />
              : "music" in page ? <MusicDetail id={page.music} revision={mainRevision()} hidden={hidden()}
                recommendRevision={accountStatus()?.roleRevisions[2]} filterRevision={filterRevision()} videos={page.videos}
                register={page.discussion.set} preview={gallery.preview} open={openFromLibrary} openCreator={openReaderSpace} />
              : "match" in page ? <MatchInfo contest={page.match} revision={mainRevision()} hidden={hidden()}
                register={page.discussion.set} preview={gallery.preview} open={openFromLibrary} />
              : "articleCollection" in page ? <ArticleCollection data={page.articleCollection} hidden={hidden()}
                preview={gallery.preview} open={openFromLibrary} openCreator={openReaderSpace} />
              : <View style={{ flex: 1, flexDirection: "row", justifyContent: "center" }}>
                <Article preview={gallery.preview} data={page.article} open={openFromLibrary} openCreator={openReaderSpace}
                  hidden={hidden() || (readingComments() && !splitArticle())} />
                {!hidden() && readingComments() && <View style={{
                  backgroundColor: color.background,
                  ...(splitArticle()
                    ? { width: Math.min(460, Math.round(viewport().width * 0.4)), borderLeftWidth: 1, borderLeftColor: color.divider }
                    : { position: "absolute" as const, top: 0, bottom: 0, left: 0, right: 0 }),
                }}>
                  <Comments preview={gallery.preview} session={comments()!} />
                </View>}
              </View>}
          </View>;
        }}
      </Each>
      {settingsOpen() === "blacklist" && mainRevision() !== undefined && (
        <View accessibilityElementsHidden={!!creator() || !!route()} style={{
          flex: 1, flexDirection: "column", display: creator() || route() ? "none" : "flex",
        }}>
          <Each of={[`${mainRevision()}:${blacklistVersion()}`]}>
            {() => <Blacklist revision={mainRevision()!} changeBlock={changeFromList} open={openCreator}
              visible={() => !creator() && !route()} />}
          </Each>
        </View>
      )}
      {profileOpen() ? <Profile onChange={updateProfile} registerBack={(handler) => { profileBack = handler; }} />
        : !route() && settingsOpen() === "blacklist" && mainRevision() !== undefined ? null
        : !route() && settingsOpen() === "rules" && mainRevision() !== undefined ?
          <Each of={[mainRevision()!]}>{(revision) => <DanmakuRules revision={revision()} />}</Each>
        : !route() && settingsOpen() === "diagnostics" ? <Diagnostics registerBack={(handler) => { settingsBack = handler; }} />
        : !route() && settingsOpen() ? <Settings manageRules={() => settingsOpen.set("rules")} onChange={updateProfile} query={settingsQuery} profile={tools.profile}
          diagnostics={() => settingsOpen.set("diagnostics")}
          section={settingsSection} themeVisible={themeVisible} barEditor={barEditor} registerBack={(handler) => { settingsBack = handler; }}
          manageBlacklist={() => settingsOpen.set("blacklist")} />
        : !route() && library() === "personal" && !creator() ? (
          <PersonalMenu status={accountStatus()} tools={homeTools()} search={!hasTab("home") && !rail() ? browseSearch : undefined}
            readCard={readCard} open={openLibrary} openSpace={openCreator} onChange={updateProfile}
            openFolder={(folder) => {
              openLibrary("favorites");
              const owner = shelf();
              if (owner?.mode === "favorites") owner.browse(folder);
            }}
            registerBack={(handler) => { accountSwitchBack = handler; }} />
        )
        : !route() && library() === "savedReplies" ? (
          <Each of={[mainRevision()!]}>{(revision) => <SavedReplies revision={revision()} preview={gallery.preview} open={openFromLibrary}
            openDiscussion={(subject) => visit({ subject, discussion: signal<CommentSession | null>(null) })}
            openMatch={(id) => visit({ match: { id }, discussion: signal<CommentSession | null>(null) })}
            openPost={openPost}
            registerBack={(handler) => { accountSwitchBack = handler; }} />}</Each>
        )
        : !route() && library() === "searchHistory" ? (
          <SearchHistory assist={discovery.assist} setRecording={setRecording}
            recordingDisabled={!accountStatus() || savingRecording()} recordingError={recordingError()}
            submit={(word) => { selectLibrary(null); submit(word); }} />
        )
        : !route() && (creator() || library() === "dynamics" || library() === "messages") ? null
        : !route() && shelf() ? (
          <Each of={[shelf()!]}>{(session) => {
            const owner = session();
            switch (owner.mode) {
              case "downloads": return <Downloads session={owner} open={openFromLibrary} />;
              case "fans":
              case "following": return <Following session={owner} open={openCreator} />;
              case "live": return <LiveRooms session={owner} open={openFromLibrary} openCreator={openCreator} />;
              case "seasons": return <Seasons session={owner} signedIn={mainRevision() !== undefined} open={openFromLibrary} preview={gallery.preview} />;
              case "later": return <WatchLater session={owner} open={fromPlaylist} />;
              case "history": return <History session={owner} open={openFromLibrary} />;
              case "subscriptions":
              case "favorites": return <Favorites session={owner} open={fromPlaylist} openCreator={openCreator} />;
            }
          }}</Each>
        )
        : !route() && filterPage() ? (
          filterPage() === "user"
            ? <UserSearchFilters keyword={discovery.search()!.keyword} current={discovery.search()!.users}
                apply={(users) => discovery.apply({ users })} />
            : <ArticleSearchFilters keyword={discovery.search()!.keyword}
                current={discovery.search()!.articles} apply={(articles) => discovery.apply({ articles })} />
        )
        : route() === null ? (
          <View accessibilityElementsHidden={discovery.editing()} style={{ flex: 1, flexDirection: rail() ? "row" : "column",
            pointerEvents: discovery.editing() ? "none" : "auto" }}>
            <Discovery channels={layout().home} desktop={desktopHome()} more={menuVideo.set} session={discovery} submit={submit} tools={rootTab() ? homeTools() : undefined}
              preferences={accountStatus()?.preferences} preview={gallery.preview}
              setRecording={setRecording} recordingDisabled={!accountStatus() || savingRecording()} recordingError={recordingError()}
              browse={browseSearch} back={back} history={() => openLibrary("searchHistory")}
              embedded={embedded} selectEmbedded={selectEmbedded} content={ChannelContent}
              openMatch={(match) => visit({ match, discussion: signal<CommentSession | null>(null) })}
              openCreator={homeCreator}
              open={(bvid) => void open(bvid)} />
          </View>
        )
        : reading() ? null
        : detail()?.course && !detail()?.selected && !playback.selected() ? (
          <View style={{ flex: 1, flexDirection: "column", alignSelf: "center", width: "100%", maxWidth: 792 }}>
            <VideoInfo />
          </View>
        ) : detail() ? (
          <View accessibilityElementsHidden={!!videoSpace()} onLayout={({ bounds }) => {
            if (!videoSpace()) detailSize.set(bounds.size);
          }} style={{ display: videoSpace() ? "none" : "flex", flex: 1, minHeight: 0, flexDirection: splitDetail() ? "row" : "column" }}>
            <View testID="vod-player-column" style={{ minWidth: 0, minHeight: 0, width: playerWidth() }}>
              {detached() ? (
                <View style={{ alignItems: "flex-start" }}>
                  <Action label="查看独立播放窗口" run={() => Window.get("vod-playback")?.focus()} />
                </View>
              ) : <Player
                width={playerWidth()}
                height={playerHeight() - headerInset()} headerRatio={headerRatio()}
                onPortrait={(value) => screen.portrait.set(value)}
                {...playbackProps}
                back={back}
                actions={() => <ActionBar compact />} actionOpen={!!videoPanel()}
                shortcutsDisabled={!!gallery.selection() || !!videoPanel() || !!allParts() || !!videoSpace()}
                compact={inPip()}
                registerBack={(handler) => { playerBack = handler; }}
                registerDanmaku={danmakuActions.set}
                enterPip={host.params.androidPip === true ? () => void enterPip() : undefined}
                detach={desktopWindowAvailable ? () => movePlayer(true) : undefined}
                fullScreen={fullScreen()}
                toggleFullscreen={() => setFullScreen(!fullScreen())}
              />}
              {desktopVideo() && <VideoInfo />}
              {!inPip() && !!pipError() && <Text style={{ color: color.secondary }}>{pipError()}</Text>}
            </View>
            {!inPip() && <VideoPages />}
          </View>
        ) : (
          <View style={{ padding: 16, gap: 12 }}>
            <BackButton run={back} />
            {detailError() ? <Text style={{ color: color.secondary }}>{detailError()}</Text> : <Loading label="正在加载详情…" />}
            {!!detailError() && <Action label="重试" run={() => retryDetail?.()} />}
          </View>
        )}
      {!!scanError() && <Text style={{ color: color.error, padding: 12 }}>{scanError()}</Text>}
      {rootTab() && !rail() && layout().tabs.length > 1 && <HomeBar nav={navigation()} />}
      </View>
      </View>
      {discovery.search() && discovery.editing() && !filterPage() && (
        <SearchFilters session={discovery} cancel={back} />
      )}
      {menuVideo() && <DiscoveryMenu video={menuVideo()!} revision={mainRevision()} close={closeCard}
        registerBack={(handler) => { cardBack = handler; }} preview={(url) => gallery.preview([url], 0)}
        openCreator={(mid) => { openLibrary("creator"); openCreator(mid); }} />}
      {videoPanel() === "signin" && <Overlay onCancel={back} style={{ top: 0, bottom: 0, left: 0, right: 0,
        backgroundColor: color.background, paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
        <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: 6, gap: 6 }}>
          <BackButton run={back} />
          <Text style={{ color: color.text, fontSize: 16 }}>登录或选择主账号</Text>
        </View>
        <Profile onChange={updateProfile} registerBack={(handler) => { profileBack = handler; }} />
      </Overlay>}
      <Gallery gallery={gallery} />
    </View>
  );
}
