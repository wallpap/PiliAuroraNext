import { cleanup, host, List, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { currentWindow, Window, isAvailable as desktopWindowAvailable } from "nsh/desktop";
import { Article, type ArticleData } from "./Article";
import { Blacklist, blockWriter } from "./Blacklist";
import { Comments } from "./Comments";
import { createCommentSession, type CommentSession } from "./CommentSession";
import { Action, color } from "./Controls";
import { Discovery } from "./Discovery";
import { createDiscoverySession } from "./DiscoverySession";
import { createAuthorChecks } from "./DiscoveryList";
import { Dynamics } from "./Dynamics";
import { createFollowingSession, Creator, Following } from "./Following";
import { History } from "./History";
import { createHistorySession, type HistorySession } from "./HistorySession";
import { Favorites } from "./Favorites";
import { createFavoritesSession, type FavoritesSession } from "./FavoritesSession";
import { Downloads, DownloadVideo } from "./Downloads";
import { createDownloadSession, type DownloadJob, type DownloadSession } from "./DownloadSession";
import { createLiveSession, LiveRooms, RecentLiveChat } from "./Live";
import { HomeBar, HomeRail, HomeTools, type Destination } from "./HomeNavigation";
import { PersonalMenu } from "./PersonalMenu";
import { badge } from "./DirectMessages";
import type { Contact } from "./DirectSession";
import { createInbox, Messages, type Inbox } from "./Messages";
import { createPlaybackSession, partKey, partTitle, type Part, type PlaybackDetail } from "./PlaybackSession";
import { Player } from "./Player";
import { Profile, profileStatus, type AccountStatus } from "./Profile";
import { RelatedVideos } from "./RelatedVideos";
import { createSeasonSession, FollowSeason, Seasons } from "./Seasons";
import { SearchFilters, UserSearchFilters } from "./SearchFilters";
import { SearchHistory } from "./SearchHistory";
import { Settings } from "./Settings";
import type { SubtitleTarget } from "./Subtitles";
import { VideoCollection, type Collection } from "./VideoCollection";
import type { Video } from "./VideoRow";
import { VideoActions, type VideoPanel } from "./VideoActions";
import { WatchLater } from "./WatchLater";
import { createWatchLaterSession, type WatchLaterSession } from "./WatchLaterSession";

type Shelf = HistorySession | FavoritesSession | WatchLaterSession | DownloadSession
  | ReturnType<typeof createFollowingSession> | ReturnType<typeof createLiveSession> | ReturnType<typeof createSeasonSession>;
type StaticPage = "personal" | "searchHistory" | "creator" | "dynamics" | "messages";
type LibraryPage = Shelf["mode"] | StaticPage;

const libraryTitles: Record<LibraryPage, string> = {
  personal: "我的", searchHistory: "搜索历史", history: "观看历史", favorites: "收藏", downloads: "下载", later: "稍后再看",
  following: "关注", creator: "作者空间", seasons: "番剧与影视", live: "直播", dynamics: "动态", messages: "消息",
};
type Detail = PlaybackDetail & {
  aid: string | null; authorId: string | null; video: Video; description: string; coinLimit?: number;
  parts: Part[]; selected: string; explicitPart: boolean; isSeason: boolean;
  collection?: Collection;
};
type Resume = { cid: string | null; positionMs: number };
type Query =
  | { action: "detail"; input: string }
  | { action: "resume"; bvid: string; cid: string }
  | { action: "episodeResume"; id: string; cid: string };

const query = <T,>(request: Query) => host.call<T>("vod.query", request);
const errorText = (error: unknown) => error instanceof Error ? error.message : "读取失败，请重试";
const detailInset = 16;
const detailColumnGap = 20;
const detailSplitWidth = 920;

export function Vod() {
  const window = currentWindow();
  const checks = createAuthorChecks();
  const discovery = createDiscoverySession(checks);
  const route = signal<string | null>(null);
  const content = signal<Detail | { article: ArticleData } | null>(null);
  const detail = () => {
    const value = content();
    return value && !("article" in value) ? value : null;
  };
  const article = () => {
    const value = content();
    return value && "article" in value ? value.article : null;
  };
  const detailError = signal("");
  const accountStatus = signal<AccountStatus | null>(null);
  const playback = createPlaybackSession(accountStatus);
  const { plan, speed, volume, resolving: resolvingMedia, status: playbackStatus, failed: playbackFailed,
    progressError, qualityError, retry } = playback;
  const selectedPart = () => {
    const part = playback.selected();
    return part ? partKey(part) : "";
  };
  const viewport = signal({ width: 0, height: 0 });
  const fullScreen = signal(false);
  const controlsVisible = signal(false);
  const immersive = () => !desktopWindowAvailable && fullScreen() && !inPip() && !playbackFailed();
  const inPip = signal(false);
  const pipError = signal("");
  const detached = signal(false);
  const floating = signal(false);
  const profileOpen = signal(false);
  const settingsOpen = signal<false | "settings" | "blacklist">(false);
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
  const followingChanged = () => {
    const owner = shelf();
    if (owner?.mode === "live") return owner.followingChanged;
    return owner?.mode === "following" ? owner.reload : undefined;
  };
  const libraryRoute = (page: LibraryPage | null): Shelf | StaticPage | null => {
    if (page === "downloads") return createDownloadSession();
    if (page === "live") return createLiveSession(mainRevision());
    if (page === "seasons") return createSeasonSession(cinema);
    const status = accountStatus();
    if (page === "history") {
      if (!status || (!status.roles[1] && !status.roles[0])) return null;
      return createHistorySession([status.roleRevisions[1], status.roles[1] ? null : status.roleRevisions[0]]);
    }
    if (page === "later" || page === "favorites" || page === "following") {
      if (!status?.roles[0]) return null;
      if (page === "following") return createFollowingSession();
      return page === "later" ? createWatchLaterSession(status.roleRevisions[0]) : createFavoritesSession(status.roleRevisions[0]);
    }
    return page;
  };
  const selectLibrary = (page: LibraryPage | null) => {
    shelf()?.dispose();
    currentLibrary.set(libraryRoute(page));
  };
  const inbox = signal<Inbox | null>(null);
  const creator = signal<string | null>(null);
  const selectedDynamic = signal<string | null>(null);
  const dynamicsVisited = signal(false);
  const composingDynamic = signal(false);
  const creatorOpen = signal(false);
  const videoPanel = signal<VideoPanel>(null);
  const relatedOpen = signal(false);
  const collectionOpen = signal(false);
  const comments = signal<CommentSession | null>(null);
  const commentsOpen = signal(false);
  const readingComments = () => commentsOpen() && !!comments() && !fullScreen() && !inPip();
  const resetComments = () => {
    commentsOpen.set(false);
    comments()?.dispose();
    comments.set(null);
  };
  const openComments = () => {
    const aid = detail()?.aid;
    const cv = article()?.id;
    const subject = cv ? { article: cv } : aid ? { video: aid } : null;
    if (!subject) return;
    if (!comments()) comments.set(createCommentSession(subject, mainRevision()));
    commentsOpen.set(true);
  };
  const chatOpen = signal(false);
  let initialPartIndex = 0;
  let routeRevision = 0;
  let alive = true;

  const subtitleTarget = (): SubtitleTarget | undefined => {
    const video = detail();
    if (!video || video.live || video.offline) return;
    const part = playback.selected();
    const bvid = part?.episodeBvid ?? video.video.bvid;
    if (part && bvid) return {
      bvid, cid: part.cid, episode: part.episodeId, roleRevision: accountStatus()?.roleRevisions[3],
    };
  };
  const downloadTarget = (): DownloadJob | undefined => {
    const video = detail();
    const quality = plan()?.quality;
    if (!video || video.live || video.offline || !quality || resolvingMedia() || playbackFailed()) return;
    const part = playback.selected();
    if (part) return {
      source: part.episodeId ? `ep${part.episodeId}` : video.video.bvid,
      cid: part.cid, quality, title: video.video.title, part: partTitle(part),
    };
  };

  const setFullScreen = (enabled: boolean) => {
    if (fullScreen() === enabled) return;
    controlsVisible.set(false);
    fullScreen.set(enabled);
    if (desktopWindowAvailable) {
      window.setMode(enabled ? "fullScreen" : "normal");
    } else {
      host.post("vod.fullscreen", enabled);
    }
  };

  const refreshDiscovery = () => {
    checks.invalidate();
    filterRevision.set(filterRevision() + 1);
    discovery.refresh();
  };
  const changeBlock = blockWriter((revision) => {
    if (!alive || mainRevision() !== revision) return;
    const owner = shelf();
    if (owner?.mode === "following") owner.reload();
    if (owner?.mode === "live") owner.followingChanged();
    if (accountStatus()?.preferences.filterBlockedAuthors !== false) {
      if (owner?.mode === "live") owner.reload();
      comments()?.invalidate();
      refreshDiscovery();
    }
  });

  const movePlayer = (popout: boolean) => {
    if (!detail() || popout === detached()) return;
    void playback.handoff();
    setFullScreen(false);
    detached.set(popout);
  };

  let retryDetail: (() => void) | undefined;
  const open = async (address: string, restoredCid?: string, restoredPosition?: number, keepLibrary = false) => {
    retryDetail = undefined;
    playback.close();
    // Cover the library before replacing it so the destination list never
    // mounts or requests a snapshot underneath a direct detail launch.
    const revision = ++routeRevision;
    route.set(address);
    profileOpen.set(false);
    settingsOpen.set(false);
    discovery.editing.set(false);
    if (!keepLibrary) {
      selectLibrary(address.startsWith("offline:") ? "downloads" : null);
      creator.set(null);
      selectedDynamic.set(null);
      composingDynamic.set(false);
    }
    creatorOpen.set(false);
    videoPanel.set(null);
    relatedOpen.set(false);
    collectionOpen.set(false);
    resetComments();
    chatOpen.set(false);
    setFullScreen(false);
    detached.set(false);
    speed.set(accountStatus()?.preferences.speed ?? 1);
    pipError.set("");
    content.set(null);
    detailError.set("");
    host.post("vod.has-back", true);
    try {
      const owner = shelf();
      if (owner?.mode === "downloads" && !keepLibrary) {
        await owner.restore(address);
        if (revision !== routeRevision) return;
      }
      const main = mainRevision();
      const result = await query<Detail | { article: ArticleData }>({ action: "detail", input: address });
      if (revision !== routeRevision) return;
      if ("article" in result) {
        if (mainRevision() !== main) throw new Error("主账号已变更，请重新打开专栏");
        content.set(result);
        return;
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
      if (result.season && !restore && status?.roles[0] &&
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
      content.set(result);
      void playback.select(result, result.parts[initialPartIndex], position,
        restore ? false : !!result.live || (accountStatus()?.preferences.autoplay ?? true));
    } catch (error) {
      if (revision !== routeRevision) return;
      retryDetail = () => void open(address, restoredCid, restoredPosition, keepLibrary);
      detailError.set(errorText(error));
    }
  };

  const back = () => {
    if (profileOpen()) {
      profileOpen.set(false);
      host.post("vod.has-back", !!library() || !!discovery.search());
      return;
    }
    if (settingsOpen() === "blacklist") {
      settingsOpen.set("settings");
      return;
    }
    if (settingsOpen()) {
      settingsOpen.set(false);
      host.post("vod.has-back", !!library() || !!discovery.search());
      return;
    }
    if (library() && !route()) {
      const owner = shelf();
      if (owner && "back" in owner && owner.back()) return;
      if (library() === "messages" && inbox()?.direct.back()) return;
      if (creator()) {
        creator.set(null);
        if (library() === "following") return;
      }
      if (library() === "dynamics" && composingDynamic()) {
        composingDynamic.set(false);
        return;
      }
      if (library() === "dynamics" && selectedDynamic()) {
        selectedDynamic.set(null);
        return;
      }
      selectLibrary(null);
      host.post("vod.has-back", !!discovery.search());
      return;
    }
    if (!route()) {
      if (discovery.editing()) discovery.editing.set(false);
      else if (discovery.search()) {
        discovery.selectFeed(discovery.feed());
        host.post("vod.has-back", false);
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
    if (videoPanel()) {
      videoPanel.set(null);
      return;
    }
    playback.close();
    relatedOpen.set(false);
    collectionOpen.set(false);
    resetComments();
    chatOpen.set(false);
    ++routeRevision;
    retryDetail = undefined;
    route.set(null);
    detached.set(false);
    content.set(null);
    host.post("vod.has-back", !!library() || !!discovery.search());
    if (!discovery.started()) discovery.refresh();
  };
  const submit = (value: string) => {
    const text = value.trim();
    if (!text) return;
    if (/^(https?:\/\/|BV[0-9A-Za-z]{10}$|(?:av|ss|ep|live|[cC][vV])[0-9]+$)/.test(text)) {
      void open(text);
    } else {
      discovery.submit(text);
      host.post("vod.has-back", true);
    }
  };
  cleanup(host.on("vod.open", (data) => {
    if (typeof data === "string" && data) void open(data);
  }));
  cleanup(host.on("vod.back", back));
  cleanup(host.on("vod.pip-state", (data) => inPip.set(data === true)));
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
    comments()?.dispose();
    inbox()?.dispose();
    discovery.dispose();
    shelf()?.dispose();
    ++routeRevision;
  });
  const updateProfile = (status: AccountStatus) => {
    if (!alive) return;
    const previous = accountStatus();
    if (previous && status.revision <= previous.revision) return;
    if (previous?.roleRevisions[0] !== status.roleRevisions[0]) {
      resetComments();
      videoPanel.set(null);
      inbox()?.dispose();
      inbox.set(status.roles[0] ? createInbox(status.roleRevisions[0]) : null);
      dynamicsVisited.set(library() === "dynamics");
      selectedDynamic.set(null);
      composingDynamic.set(false);
    }
    accountStatus.set(status);
    discovery.assist.configure(status);
    const owner = shelf();
    if (owner?.mode === "live" && previous?.roleRevisions[0] !== status.roleRevisions[0]) {
      owner.mainChanged(mainRevision());
    }
    if (previous && owner) {
      const mainChanged = previous.roleRevisions[0] !== status.roleRevisions[0];
      if (owner.mode === "seasons") {
        if (mainChanged) owner.mainChanged(!!status.roles[0]);
        if (previous.roleRevisions[2] !== status.roleRevisions[2]) owner.catalogChanged();
      } else if (owner.mode === "live") {
        if (mainChanged || previous.roleRevisions[2] !== status.roleRevisions[2] ||
            status.preferences.filterBlockedAuthors !== previous.preferences.filterBlockedAuthors) owner.reload();
      } else if (owner.mode === "history") {
        if (previous.roleRevisions[1] !== status.roleRevisions[1] || (!status.roles[1] && mainChanged)) selectLibrary(owner.mode);
      } else if (mainChanged && owner.mode !== "downloads") {
        if (owner.mode === "following") creator.set(null);
        selectLibrary(owner.mode);
      }
    }
    if (previous && (status.roleRevisions[0] !== previous.roleRevisions[0] ||
        status.preferences.filterBlockedAuthors !== previous.preferences.filterBlockedAuthors ||
        status.preferences.checkCooperativeAuthors !== previous.preferences.checkCooperativeAuthors)) {
      refreshDiscovery();
    } else if (previous && status.roleRevisions[2] !== previous.roleRevisions[2]) {
      discovery.refresh();
    }
  };
  const { startVideo, startCid, startPositionMs } = host.params;
  void profileStatus().then(updateProfile, () => {}).then(() => {
    if (!alive || routeRevision !== 0 || discovery.started()) return;
    if (typeof startVideo === "string") {
      void open(
        startVideo,
        typeof startCid === "string" ? startCid : undefined,
        typeof startPositionMs === "number" ? startPositionMs : 0,
      );
    } else {
      discovery.refresh();
    }
  });
  const openLibrary = (mode: LibraryPage) => {
    creator.set(null);
    selectLibrary(mode);
    if (mode === "dynamics") dynamicsVisited.set(true);
    host.post("vod.has-back", true);
  };
  const openChat = (owner: Inbox, contact: Contact) => {
    if (videoPanel() !== "share" || inbox() !== owner) return;
    videoPanel.set(null);
    back();
    openLibrary("messages");
    owner.selected.set("direct");
    owner.direct.selected.set(contact);
  };
  const openFromLibrary = (address: string, cid?: string, positionMs?: number) => {
    void open(address, cid, positionMs, true);
  };
  const rail = () => viewport().width >= 760;
  const showTools = () => !route() && !profileOpen() && !settingsOpen() && !library() && !discovery.editing();
  const home = () => showTools() && !discovery.search();
  const tools = {
    settings: () => {
      settingsOpen.set("settings");
      host.post("vod.has-back", true);
    },
    profile: () => {
      profileOpen.set(true);
      host.post("vod.has-back", true);
    },
  };
  const link = (page: LibraryPage, label = libraryTitles[page]): Destination =>
    ({ label, run: () => openLibrary(page) });
  const navigation = () => ({
    home: () => discovery.selectFeed("recommendations"),
    dynamics: accountStatus()?.roles[0] ? () => openLibrary("dynamics") : undefined,
    mine: () => openLibrary("personal"),
  });
  const homeTools = () => {
    const unread = inbox()?.total();
    return { ...tools, messages: accountStatus()?.roles[0]
      ? { ...link("messages", badge("消息", unread)), unread } : undefined };
  };
  const personal = () => {
    const roles = accountStatus()?.roles;
    return [
      ...(roles?.[1] || roles?.[0] ? [link("history", "历史")] : []),
      ...(roles?.[0] ? [link("favorites"), link("later"), link("following")] : []),
      link("downloads"), link("searchHistory"),
    ];
  };
  const pageTitle = () => {
    if (profileOpen()) return "账号与备份";
    if (settingsOpen()) return settingsOpen() === "blacklist" ? "黑名单" : "设置";
    if (route()) {
      if (article() && readingComments()) return "专栏评论";
      if (article() || /^cv[0-9]+$/i.test(route()!)) return "专栏详情";
      if (detail()?.live) return "直播间";
      if (detail()?.isSeason) return "剧集详情";
      if (detail()?.offline) return "离线播放";
      return "视频详情";
    }
    if (creator()) return "作者空间";
    if (composingDynamic()) return "动态编辑";
    if (selectedDynamic()) return "动态详情";
    const page = library();
    if (page) return libraryTitles[page];
    if (discovery.editing()) return discovery.tab() === "user" ? "用户筛选" : "视频筛选";
    return discovery.search() ? "搜索" : "PiliAurora";
  };
  const splitDetail = () => desktopWindowAvailable && viewport().width >= detailSplitWidth &&
    !fullScreen() && !inPip() && !detached();
  const splitArticle = () => readingComments() && viewport().width >= detailSplitWidth;
  const commentsBesidePlayer = () => readingComments() && (splitDetail() ||
    (viewport().width >= 650 && viewport().height < 520));
  const playbackColumnWidth = () => Math.floor((viewport().width - 2 * detailInset - detailColumnGap) * 0.62);
  const commentPlayerWidth = () => Math.min(playbackColumnWidth(), viewport().width - 360 - 2 * detailInset);
  const playerWidth = () => {
    const { width, height } = viewport();
    if (inPip()) return Math.max(1, Math.min(width, height * 16 / 9));
    if (immersive()) return width;
    if (fullScreen()) return Math.max(1, Math.min(width - 2 * detailInset, (height - 136) * 16 / 9));
    if (commentsBesidePlayer()) return commentPlayerWidth();
    if (splitDetail()) return playbackColumnWidth();
    return Math.max(0, Math.min(width - 2 * detailInset, Math.max(172, height - 224) * 16 / 9));
  };
  const playbackProps = {
    get plan() { return plan(); },
    get live() { return !!detail()?.live; },
    get offline() { return !!detail()?.offline; },
    get subtitles() { return subtitleTarget(); },
    get disabled() { return resolvingMedia(); },
    get speed() { return speed(); },
    get initialVolume() { return volume(); },
    onVolume: (value: number) => volume.set(value),
    onSpeed: (rate: number) => speed.set(rate),
    onQuality: playback.changeQuality,
    onState: playback.observe,
  };

  return (
    <View
      onLayout={({ bounds }) => {
        viewport.set({ width: bounds.size.width, height: bounds.size.height });
      }}
      style={{
        flex: 1, backgroundColor: inPip() || immersive() ? "#000000" : color.background,
        paddingTop: inPip() || immersive() ? 0 : "env(safe-area-inset-top)",
        paddingBottom: inPip() || immersive() ? 0 : "env(safe-area-inset-bottom)",
      }}
    >
      {desktopWindowAvailable && <Window id="vod-playback" parent="main" kind="normal"
        open={detached()} title={detail()?.video.title ?? "PiliAurora"} level={floating() ? "floating" : "normal"}
        defaultSize={{ width: 800, height: 550 }} defaultPosition="parentCenter" restoreBounds
        onOpenChange={({ open, reason }) => { if (!open && reason !== "parentClose") movePlayer(false); }}>
        <Scroll style={{ flex: 1, backgroundColor: color.background }} contentStyle={{ padding: 12, gap: 8 }}>
          <Player width={0} {...playbackProps} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Action label="回到主窗口" run={() => movePlayer(false)} />
            <Action label={floating() ? "取消置顶" : "置顶"} primary={floating()} run={() => floating.set(!floating())} />
            {playbackFailed() && <Action label={detail()?.live ? "重新连接" : "重试播放"} run={retry} />}
          </View>
          {!!qualityError() && <Text style={{ color: color.secondary }}>{qualityError()}</Text>}
          {detail()?.offline && !!progressError() && <Text style={{ color: color.secondary }}>{progressError()}</Text>}
          {!!playbackStatus() && <Text style={{ color: color.secondary }}>{playbackStatus()}</Text>}
        </Scroll>
      </Window>}
      {!home() && <View accessibilityElementsHidden={fullScreen() || inPip()} style={{
        flexDirection: "row", alignItems: "center", paddingHorizontal: 16, minHeight: 58,
        gap: 12, borderBottomWidth: 1, borderBottomColor: color.divider,
        display: fullScreen() || inPip() ? "none" : "flex",
      }}>
        {(route() || profileOpen() || settingsOpen() || library() || discovery.search()) &&
          <Action label="返回" testID="vod-back" run={back} />}
        <Text style={{ color: color.text, fontSize: 20, fontWeight: "700", minWidth: 0, flexShrink: 1, numberOfLines: 1 }}>
          {pageTitle()}
        </Text>
        {article() && (
          <View style={{ flexGrow: 1, alignItems: "flex-end" }}>
            <Action label={readingComments() ? "收起评论" : "评论"}
              run={() => readingComments() ? commentsOpen.set(false) : openComments()} />
          </View>
        )}
        {showTools() && (
          <View style={{ flexGrow: 1, alignItems: "flex-end" }}>
            <HomeTools actions={tools} />
          </View>
        )}
      </View>}
      {library() === "messages" && (
        <View accessibilityElementsHidden={!!route()} style={{
          flex: 1, flexDirection: "column", display: route() ? "none" : "flex",
        }}>
          <Each of={inbox() ? [inbox()!] : []}>
            {(owner) => <Messages inbox={owner()} openVideo={openFromLibrary} visible={() => !route()} />}
          </Each>
        </View>
      )}
      {dynamicsVisited() && (
        <View accessibilityElementsHidden={library() !== "dynamics" || !!route()} style={{
          flex: 1, display: library() === "dynamics" && !route() ? "flex" : "none",
        }}>
          <Each of={mainRevision() === undefined ? [] : [mainRevision()!]}>
            {(revision) => <Dynamics revision={revision()} checks={checks} filterRevision={filterRevision()} selected={selectedDynamic()}
              select={selectedDynamic.set} composing={composingDynamic()}
              setComposing={composingDynamic.set} open={openFromLibrary} />}
          </Each>
          {mainRevision() === undefined && (
            <Text style={{ padding: 16, color: color.secondary }}>请先在账号与备份中设置主账号</Text>
          )}
        </View>
      )}
      {creator() && (
        <View accessibilityElementsHidden={!!route()} style={{ flex: 1, display: route() ? "none" : "flex" }}>
          <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, alignItems: "center" }}>
            <Each of={[`${creator()}:${mainRevision()}`]}>
              {() => <Creator mid={creator()!} revision={mainRevision()} hidden={!!route()}
                changeBlock={changeBlock} followingChanged={followingChanged()} open={openFromLibrary} searchPublic={(keyword, mid) => {
                  discovery.searchCreator(keyword, mid);
                  creator.set(null);
                  selectLibrary(null);
                }} />}
            </Each>
          </Scroll>
        </View>
      )}
      {profileOpen() ? <Profile onChange={updateProfile} />
        : settingsOpen() === "blacklist" && mainRevision() !== undefined ? (
          <Each of={[mainRevision()!]}>
            {(revision) => <Blacklist revision={revision()} changeBlock={changeBlock} />}
          </Each>
        ) : settingsOpen() ? <Settings onChange={updateProfile} manageBlacklist={() => settingsOpen.set("blacklist")} />
        : !route() && library() === "personal" ? (
          <PersonalMenu status={accountStatus()} tools={tools} open={openLibrary} />
        )
        : !route() && library() === "searchHistory" ? (
          <SearchHistory assist={discovery.assist} submit={(word) => { selectLibrary(null); submit(word); }} />
        )
        : !route() && (creator() || library() === "dynamics" || library() === "messages") ? null
        : !route() && shelf() ? (
          <Each of={[shelf()!]}>{(session) => {
            const owner = session();
            switch (owner.mode) {
              case "downloads": return <Downloads session={owner} open={openFromLibrary} />;
              case "following": return <Following session={owner} open={creator.set} />;
              case "live": return <LiveRooms session={owner} open={openFromLibrary} />;
              case "seasons": return <Seasons session={owner} signedIn={mainRevision() !== undefined} open={openFromLibrary} />;
              case "later": return <WatchLater session={owner} open={openFromLibrary} />;
              case "history": return <History session={owner} open={openFromLibrary} />;
              case "favorites": return <Favorites session={owner} open={openFromLibrary} />;
            }
          }}</Each>
        )
        : !route() && discovery.editing() && discovery.search() ? (
          discovery.tab() === "user"
            ? <UserSearchFilters keyword={discovery.search()!.keyword} current={discovery.search()!.users}
                apply={(users) => discovery.apply({ users })} />
            : <SearchFilters keyword={discovery.search()!.keyword} current={discovery.search()!.filters}
                apply={(filters) => discovery.apply({ filters })} />
        )
        : route() === null ? (
          <View style={{ flex: 1, flexDirection: rail() ? "row" : "column" }}>
            {!discovery.search() && rail() && <HomeRail nav={navigation()} personal={personal()} />}
            <Discovery session={discovery} submit={submit} tools={home() ? homeTools() : undefined}
              live={() => openLibrary("live")} seasons={() => openLibrary("seasons")}
              openCreator={(mid) => { openLibrary("creator"); creator.set(mid); }}
              open={(bvid) => void open(bvid)} />
            {!discovery.search() && !rail() && <HomeBar nav={navigation()} />}
          </View>
        )
        : article() ? (
          <View style={{ flex: 1, flexDirection: "row", justifyContent: "center" }}>
            <Article data={article()!} hidden={readingComments() && !splitArticle()} />
            {readingComments() && (
              <View style={{
                backgroundColor: color.background,
                ...(splitArticle()
                  ? { width: Math.min(460, Math.round(viewport().width * 0.4)), borderLeftWidth: 1, borderLeftColor: color.divider }
                  : { position: "absolute" as const, top: 0, bottom: 0, left: 0, right: 0 }),
              }}>
                <Comments session={comments()!} />
              </View>
            )}
          </View>
        )
        : detail() ? (
          <View style={{ flex: 1, flexDirection: commentsBesidePlayer() ? "row" : "column" }}>
            <Scroll style={{
              flex: readingComments() ? (commentsBesidePlayer() ? undefined : detached() ? 0.15 : 0.75) : 1,
              width: commentsBesidePlayer() ? commentPlayerWidth() + 2 * detailInset : undefined,
              minWidth: 0, minHeight: 0,
            }} scrollable={!fullScreen() && !inPip()} contentStyle={{ padding: inPip() || immersive() ? 0 : detailInset }}>
            <View style={{
              flexDirection: splitDetail() ? "row" : "column",
              alignItems: splitDetail() ? "flex-start" : "stretch",
              gap: splitDetail() ? detailColumnGap : inPip() ? 0 : 12,
            }}>
              <View style={{
                flexDirection: "column", width: splitDetail() && !readingComments() ? playbackColumnWidth() : "100%",
                minWidth: 0, gap: inPip() ? 0 : 12,
              }}>
                {detached() ? (
                  <View style={{ alignItems: "flex-start" }}>
                    <Action label="查看独立播放窗口" run={() => Window.get("vod-playback")?.focus()} />
                  </View>
                ) : <Player
                  width={playerWidth()}
                  {...playbackProps}
                  compact={inPip()}
                  enterPip={host.params.androidPip === true ? () => void enterPip() : undefined}
                  detach={desktopWindowAvailable ? () => movePlayer(true) : undefined}
                  fullScreen={fullScreen()}
                  immersiveHeight={immersive() ? viewport().height : undefined}
                  controlsVisible={controlsVisible()}
                  toggleControls={() => controlsVisible.set(!controlsVisible())}
                  toggleFullscreen={() => setFullScreen(!fullScreen())}
                />}
                {!inPip() && !!pipError() && <Text style={{ color: color.secondary }}>{pipError()}</Text>}
                {!inPip() && !detached() && <>
                  {!!qualityError() && <Text style={{ color: color.secondary }}>{qualityError()}</Text>}
                  {detail()?.offline && !!progressError() && <Text style={{ color: color.secondary }}>{progressError()}</Text>}
                  {!!playbackStatus() && <Text style={{ color: color.secondary }}>{playbackStatus()}</Text>}
                  {playbackFailed() && <Action label={detail()?.live ? "重新连接" : "重试播放"} run={retry} />}
                </>}
              </View>
              {!inPip() && <View accessibilityElementsHidden={fullScreen() || readingComments()} style={{
                display: fullScreen() || readingComments() ? "none" : "flex", flex: splitDetail() ? 1 : undefined,
                flexDirection: "column", minWidth: 0, gap: 12,
              }}>
                <Text style={{ color: color.text, fontSize: 21, fontWeight: "700" }}>{detail()?.video.title}</Text>
                {detail()?.authorId ? (
                  <View style={{ alignItems: "flex-start", gap: 8 }}>
                    <Action label={creatorOpen() ? "收起作者空间" : detail()!.video.author || "作者空间"}
                      run={() => creatorOpen.set(!creatorOpen())} />
                    <Each of={creatorOpen() ? [`${detail()!.authorId}:${mainRevision()}`] : []}>
                      {() => <Creator mid={detail()!.authorId!} revision={mainRevision()} changeBlock={changeBlock}
                        followingChanged={followingChanged()} open={openFromLibrary} currentVideo={detail()!.video.bvid} />}
                    </Each>
                  </View>
                ) : !!detail()?.video.author && <Text style={{ color: color.secondary, fontSize: 14 }}>{detail()?.video.author}</Text>}
                <Each of={detail()?.aid && inbox() && mainRevision() !== undefined ? [`${detail()!.aid}:${mainRevision()}`] : []}>
                  {() => {
                    const owner = shelf();
                    return <VideoActions aid={detail()!.aid!} authorId={detail()!.authorId} video={detail()!.video}
                      coinLimit={detail()!.coinLimit} favoritesChanged={owner?.mode === "favorites" ? owner.favoritesChanged : undefined}
                      laterChanged={owner?.mode === "later" ? owner.reload : undefined}
                      revision={mainRevision()!} inbox={inbox()!} panel={videoPanel()} setPanel={videoPanel.set} openChat={openChat} />;
                  }}
                </Each>
                {(detail()?.parts.length ?? 0) > 1 && (
                <List
                  each={detail()?.parts ?? []} horizontal estimatedItemSize={156}
                  initialScrollIndex={initialPartIndex}
                  keyExtractor={partKey} style={{ height: 52 }}
                  contentStyle={{ gap: 8 }}
                >
                    {(part) => (
                      <View style={{ width: 148, justifyContent: "center" }}>
                        <Button
                          testID={`vod-part-${part().number}`}
                          accessibilityLabel={partTitle(part())}
                          accessibilityState={{ selected: partKey(part()) === selectedPart() }}
                          onPress={() => {
                            const video = detail();
                            if (video && partKey(part()) !== selectedPart()) void playback.select(video, part());
                          }}
                          style={{
                            minHeight: 44, paddingHorizontal: 8, justifyContent: "center", borderRadius: 6,
                            backgroundColor: partKey(part()) === selectedPart() ? color.accent : color.surface,
                          }}
                        >
                          <Text style={{
                            numberOfLines: 2, fontSize: 13,
                            color: partKey(part()) === selectedPart() ? color.background : color.text,
                          }}>{partTitle(part())}</Text>
                        </Button>
                      </View>
                    )}
                </List>
                )}
                {!!detail()?.description && <Text style={{ color: color.secondary, fontSize: 14 }}>{detail()?.description}</Text>}
                {detail()?.season && mainRevision() !== undefined && (
                  <Each of={[`${detail()!.season!.id}:${mainRevision()}`]}>
                    {() => {
                      const owner = shelf();
                      return <FollowSeason id={detail()!.season!.id} kind={detail()!.season!.kind} revision={mainRevision()!}
                        changed={owner?.mode === "seasons" ? owner.subscriptionsChanged : undefined} />;
                    }}
                  </Each>
                )}
                {!detail()?.live && !detail()?.offline && <DownloadVideo job={downloadTarget()} />}
                <View style={{ alignItems: "flex-start", gap: 8 }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {!detail()?.isSeason && !detail()?.live && !detail()?.offline && (
                      <Action label={relatedOpen() ? "收起相关推荐" : "相关推荐"} run={() => relatedOpen.set(!relatedOpen())} />
                    )}
                    {detail()?.collection && (
                      <Action label={collectionOpen() ? "收起合集" : "查看合集"} run={() => collectionOpen.set(!collectionOpen())} />
                    )}
                    {detail()?.live && <Action label={chatOpen() ? "收起近期弹幕" : "近期弹幕"} run={() => chatOpen.set(!chatOpen())} />}
                    {detail()?.aid && <Action label="评论" run={openComments} />}
                  </View>
                  <Each of={relatedOpen() ? [`${detail()!.video.bvid}:${filterRevision()}`] : []}>
                    {() => <RelatedVideos bvid={detail()!.video.bvid} checks={checks} open={openFromLibrary} />}
                  </Each>
                  {collectionOpen() && detail()?.collection && (
                    <VideoCollection collection={detail()!.collection!} bvid={detail()!.video.bvid} cid={selectedPart()}
                      open={(entry) => {
                        const current = detail();
                        if (!current) return;
                        if (entry.bvid === current.video.bvid) {
                          if (!entry.cid || entry.cid === selectedPart()) return;
                          const part = current.parts.find((item) => item.cid === entry.cid);
                          if (part) {
                            void playback.select(current, part);
                            return;
                          }
                        }
                        openFromLibrary(entry.address);
                      }} />
                  )}
                  {chatOpen() && !fullScreen() && detail()?.live && <RecentLiveChat room={detail()!.live!.id} />}
                </View>
              </View>}
            </View>
            </Scroll>
            {readingComments() && <Comments session={comments()!} close={() => commentsOpen.set(false)} />}
          </View>
        ) : (
          <View style={{ padding: 16, gap: 12 }}>
            <Text style={{ color: color.secondary }}>{detailError() || "正在加载详情…"}</Text>
            {!!detailError() && <Action label="重试" run={() => retryDetail?.()} />}
          </View>
        )}
    </View>
  );
}
