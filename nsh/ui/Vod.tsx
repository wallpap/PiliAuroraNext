import { cleanup, host, List, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { currentWindow, Window, isAvailable as desktopWindowAvailable } from "nsh/desktop";
import { Blacklist, blockWriter } from "./Blacklist";
import { Comments } from "./Comments";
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
import { Downloads, DownloadVideo, type DownloadJob } from "./Downloads";
import { createLiveSession, LiveRooms, RecentLiveChat } from "./Live";
import { badge } from "./DirectMessages";
import type { Contact } from "./DirectSession";
import { createInbox, Messages, type Inbox } from "./Messages";
import { createOfflineProgress, restartPosition } from "./OfflineProgress";
import { Player, type LoadRequest, type PlayerState } from "./Player";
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

type Shelf = HistorySession | FavoritesSession | WatchLaterSession
  | ReturnType<typeof createFollowingSession> | ReturnType<typeof createLiveSession> | ReturnType<typeof createSeasonSession>;
type StaticPage = "searchHistory" | "downloads" | "creator" | "dynamics" | "messages";
type LibraryPage = Shelf["mode"] | StaticPage;

const libraryTitles: Record<LibraryPage, string> = {
  searchHistory: "搜索历史", history: "观看历史", favorites: "收藏", downloads: "下载", later: "稍后再看",
  following: "关注", creator: "作者空间", seasons: "番剧与影视", live: "直播", dynamics: "动态", messages: "消息",
};
type Part = { cid: string; number: number; title: string; episodeId?: string; episodeBvid?: string };
const partKey = (part: Part) => part.episodeId ?? part.cid;
const partTitle = (part: Part) => part.episodeId ? part.title : `P${part.number} ${part.title}`;
type Detail = {
  aid: string | null; authorId: string | null; video: Video; description: string; coinLimit?: number;
  parts: Part[]; selected: string; explicitPart: boolean; isSeason: boolean;
  live?: { id: string; status: number | null };
  offline?: string;
  collection?: Collection;
  season?: { id: string; kind: number; lastEpisode: string | null; roleRevision: number | null };
};
type Ticket = { ticket: number; quality?: number; qualities?: number[]; line?: number; resumeMs?: number };
type Resume = { cid: string | null; positionMs: number };
type Query =
  | { action: "detail"; input: string }
  | { action: "resume"; bvid: string; cid: string }
  | { action: "episodeResume"; id: string; cid: string }
  | { action: "liveMedia"; room: string; line: number }
  | { action: "offlineMedia"; id: string }
  | { action: "offlineIndex" }
  | { action: "episodeMedia"; id: string; cid: string; quality?: number }
  | { action: "media"; bvid: string; cid: string; quality?: number };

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
  const detail = signal<Detail | null>(null);
  const detailError = signal("");
  const selectedPart = signal("");
  const plan = signal<LoadRequest | undefined>(undefined);
  const speed = signal(1);
  const volume = signal(100);
  const qualityError = signal("");
  const resolvingMedia = signal(false);
  const playbackStatus = signal("");
  const playbackFailed = signal(false);
  const viewport = signal({ width: 0, height: 0 });
  const fullScreen = signal(false);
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
  const accountStatus = signal<AccountStatus | null>(null);
  const cinema = signal(false);
  const mainRevision = () => accountStatus()?.roles[0] ? accountStatus()!.roleRevisions[0] : undefined;
  const followingChanged = () => {
    const owner = shelf();
    if (owner?.mode === "live") return owner.followingChanged;
    return owner?.mode === "following" ? owner.reload : undefined;
  };
  const libraryRoute = (page: LibraryPage | null): Shelf | StaticPage | null => {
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
  const commentsOpen = signal(false);
  const commentsLoaded = signal(false);
  const chatOpen = signal(false);
  let initialPartIndex = 0;
  let routeRevision = 0;
  let playRevision = 0;
  let attemptedPosition = 0;
  let attemptedAutoplay = true;
  let attemptedQuality: number | undefined;
  let liveLine = 0;
  let liveRecovery = 0;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let lastState: PlayerState | undefined;
  let alive = true;
  let progressWrite = Promise.resolve();
  const offlineProgress = createOfflineProgress();
  let watched: { bvid: string; cid: string; revision: number; started: boolean; playing: boolean;
    season?: { id: string; kind: number; episode: string };
    seconds: number; sent: number | null; sentAt: number } | undefined;

  const subtitleTarget = (): SubtitleTarget | undefined => {
    const video = detail();
    if (!video || video.live || video.offline) return;
    const part = video.parts.find((part) => partKey(part) === selectedPart());
    const bvid = part?.episodeBvid ?? video.video.bvid;
    if (part && bvid) return {
      bvid, cid: part.cid, episode: part.episodeId, roleRevision: accountStatus()?.roleRevisions[3],
    };
  };
  const downloadTarget = (): DownloadJob | undefined => {
    const video = detail();
    const quality = plan()?.quality;
    if (!video || video.live || video.offline || !quality || resolvingMedia() || playbackFailed()) return;
    const part = video.parts.find((part) => partKey(part) === selectedPart());
    if (part) return {
      source: part.episodeId ? `ep${part.episodeId}` : video.video.bvid,
      cid: part.cid, quality, title: video.video.title, part: partTitle(part),
    };
  };

  const report = (finished = false) => {
    const last = watched;
    if (!last?.started || last.revision !== accountStatus()?.roleRevisions[1]) return;
    const seconds = finished ? -1 : last.seconds;
    if (last.sent === seconds || last.sent === -1) return;
    last.sent = seconds;
    last.sentAt = Date.now();
    progressWrite = progressWrite.then(async () => {
      if (last.revision !== accountStatus()?.roleRevisions[1]) return;
      await host.call("vod.query", {
        action: "report", bvid: last.bvid, cid: last.cid, seconds, roleRevision: last.revision,
        season: last.season,
      });
    }).catch(() => {});
  };

  const observeProgress = (state: PlayerState) => {
    const last = watched;
    if (!last || !state.ready || state.failed) return;
    const wasPlaying = last.playing;
    last.playing = state.playing;
    last.started ||= state.playing;
    if (state.playing && last.sent === -1) {
      last.sent = null;
      last.sentAt = 0;
    }
    last.seconds = Math.floor(state.positionMs / 1000);
    const finished = state.ended === true;
    if (finished || (wasPlaying && !state.playing) ||
        (state.playing && Date.now() - last.sentAt >= 15000)) {
      report(finished);
    }
  };

  const setFullScreen = (enabled: boolean) => {
    if (fullScreen() === enabled) return;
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
      refreshDiscovery();
    }
  });

  const play = async (
    video: Detail, selected: string, positionMs?: number,
    autoplay = accountStatus()?.preferences.autoplay ?? true,
    quality?: number, changingQuality = false,
  ) => {
    clearTimeout(reconnect);
    const part = video.parts.find((part) => partKey(part) === selected);
    if (!part) return;
    const retainingPlayer = changingQuality && plan() !== undefined;
    const { cid, episodeId } = part;
    if (!changingQuality) {
      report();
      watched = undefined;
    }
    const revision = ++playRevision;
    const rate = video.live ? 1 : speed();
    const historyRevision = accountStatus()?.roles[1] ? accountStatus()?.roleRevisions[1] : undefined;
    selectedPart.set(selected);
    attemptedPosition = positionMs ?? 0;
    attemptedAutoplay = autoplay;
    resolvingMedia.set(true);
    qualityError.set("");
    playbackFailed.set(false);
    playbackStatus.set("正在获取播放地址…");
    try {
      if (video.offline) {
        await offlineProgress.close();
        if (revision !== playRevision) return;
      }
      const result = await query<Ticket>(video.live ? { action: "liveMedia", room: video.live.id, line: liveLine }
        : video.offline ? { action: "offlineMedia", id: video.offline }
          : episodeId ? { action: "episodeMedia", id: episodeId, cid, quality }
            : { action: "media", bvid: video.video.bvid, cid, quality });
      if (revision !== playRevision) return;
      playbackStatus.set("正在缓冲…");
      attemptedQuality = result.quality;
      liveLine = result.line ?? 0;
      const bvid = episodeId ? part.episodeBvid : video.video.bvid;
      if (!changingQuality && !video.live && !video.offline && bvid &&
          (!episodeId || video.season) && historyRevision !== undefined) {
        watched = {
          bvid, cid, revision: historyRevision, started: false,
          season: episodeId && video.season ? { id: video.season.id, kind: video.season.kind, episode: episodeId } : undefined,
          playing: false, seconds: 0, sent: null, sentAt: 0,
        };
      }
      if (video.offline) {
        offlineProgress.begin(result.ticket);
        attemptedPosition = positionMs ?? result.resumeMs ?? 0;
      }
      plan.set({ ...result, positionMs: changingQuality || video.offline ? attemptedPosition : positionMs ?? 0,
        autoplay, speed: rate, title: video.video.title, volume: volume() });
    } catch (error) {
      if (revision !== playRevision) return;
      if (retainingPlayer) {
        playbackStatus.set("");
        qualityError.set(errorText(error));
      } else {
        playbackStatus.set(errorText(error));
        playbackFailed.set(true);
      }
    } finally {
      if (revision === playRevision) resolvingMedia.set(false);
    }
  };

  const scheduleLiveRecovery = (video: Detail, state: PlayerState) => {
    if (!video.live || !attemptedAutoplay || liveRecovery >= 1 || resolvingMedia()) return;
    const owner = routeRevision;
    const generation = state.generation;
    ++liveRecovery;
    playbackStatus.set("直播连接中断，正在尝试备用线路…");
    reconnect = setTimeout(() => {
      if (owner !== routeRevision || plan()?.ticket !== generation || !playbackFailed()) return;
      ++liveLine;
      void play(video, selectedPart(), 0, true);
    }, 750);
  };

  const onPlayerState = (state: PlayerState) => {
    const current = detail();
    const part = current?.parts.find((part) => partKey(part) === selectedPart());
    if (!current || !part) return;
    const source = `${part.episodeId ? `ep${part.episodeId}` : current.video.bvid}:${part.cid}`;
    if (state.ready && state.source !== source) return;
    lastState = state;
    const streamEnded = !!current.live && state.ended === true;
    if (!resolvingMedia() || state.generation !== plan()?.ticket || state.failed) {
      playbackStatus.set(streamEnded ? "直播连接已结束，可重新连接" : state.message);
      playbackFailed.set(state.failed || streamEnded);
    }
    if (state.failed || streamEnded) scheduleLiveRecovery(current, state);
    if (current.offline) offlineProgress.observe(state);
    else observeProgress(state);
    if (state.ready && !state.failed && !current.live) attemptedPosition = restartPosition(state);
  };

  const retry = () => {
    const video = detail();
    if (!video) return;
    if (video.live) ++liveLine;
    void play(video, selectedPart(), attemptedPosition, attemptedAutoplay, attemptedQuality);
  };

  const movePlayer = (popout: boolean, state = lastState) => {
    const video = detail();
    if (!video || popout === detached()) return;
    const owns = state?.ready && !state.failed && state.generation === plan()?.ticket;
    const position = owns && state ? restartPosition(state) : attemptedPosition;
    const playing = owns && state ? state.playing : attemptedAutoplay;
    const quality = plan()?.quality ?? attemptedQuality;
    lastState = undefined;
    plan.set(undefined);
    setFullScreen(false);
    detached.set(popout);
    void play(video, selectedPart(), video.live ? 0 : position, playing, quality, true);
  };

  let retryDetail: (() => void) | undefined;
  const open = async (address: string, restoredCid?: string, restoredPosition?: number, keepLibrary = false) => {
    retryDetail = undefined;
    clearTimeout(reconnect);
    liveRecovery = 0;
    liveLine = 0;
    if (detail()?.offline) void offlineProgress.close();
    report();
    watched = undefined;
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
    commentsOpen.set(false);
    commentsLoaded.set(false);
    chatOpen.set(false);
    setFullScreen(false);
    detached.set(false);
    lastState = undefined;
    const revision = ++routeRevision;
    ++playRevision;
    route.set(address);
    plan.set(undefined);
    speed.set(accountStatus()?.preferences.speed ?? 1);
    qualityError.set("");
    pipError.set("");
    attemptedQuality = undefined;
    detail.set(null);
    detailError.set("");
    resolvingMedia.set(false);
    playbackStatus.set("");
    playbackFailed.set(false);
    host.post("vod.has-back", true);
    try {
      if (address.startsWith("offline:") && !address.startsWith("offline:nsh-")) {
        if (!await query({ action: "offlineIndex" })) await host.call("legacy.restore");
        if (revision !== routeRevision) return;
      }
      const result = await query<Detail>({ action: "detail", input: address });
      if (revision !== routeRevision) return;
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
      initialPartIndex = Math.max(0, result.parts.findIndex((part) => partKey(part) === selected));
      detail.set(result);
      void play(result, selected, position,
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
      host.post("vod.has-back", !!discovery.search());
      return;
    }
    if (settingsOpen() === "blacklist") {
      settingsOpen.set("settings");
      return;
    }
    if (settingsOpen()) {
      settingsOpen.set(false);
      host.post("vod.has-back", !!discovery.search());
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
    if (videoPanel()) {
      videoPanel.set(null);
      return;
    }
    if (detail()?.offline) void offlineProgress.close();
    report();
    watched = undefined;
    relatedOpen.set(false);
    collectionOpen.set(false);
    commentsOpen.set(false);
    commentsLoaded.set(false);
    chatOpen.set(false);
    ++routeRevision;
    ++playRevision;
    clearTimeout(reconnect);
    plan.set(undefined);
    retryDetail = undefined;
    route.set(null);
    detached.set(false);
    lastState = undefined;
    detail.set(null);
    resolvingMedia.set(false);
    host.post("vod.has-back", !!library() || !!discovery.search());
    if (!discovery.started()) discovery.refresh();
  };
  const submit = (value: string) => {
    const text = value.trim();
    if (!text) return;
    if (/^(https?:\/\/|BV[0-9A-Za-z]{10}$|(?:av|ss|ep|live)[0-9]+$)/.test(text)) {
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
    if (detail()?.offline) void offlineProgress.close();
    report();
    clearTimeout(reconnect);
    alive = false;
    inbox()?.dispose();
    discovery.dispose();
    shelf()?.dispose();
    ++routeRevision;
    ++playRevision;
  });
  const updateProfile = (status: AccountStatus) => {
    if (!alive) return;
    const previous = accountStatus();
    if (previous && status.revision <= previous.revision) return;
    if (previous?.roleRevisions[0] !== status.roleRevisions[0]) {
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
      } else if (mainChanged) {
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
  const openFromLibrary = (bvid: string, cid?: string, positionMs?: number) => {
    void open(bvid, cid, positionMs, true);
  };
  const discoveryShortcuts = () => {
    const roles = accountStatus()?.roles;
    const link = (page: LibraryPage, label = libraryTitles[page]) => ({ label, run: () => openLibrary(page) });
    return [
      ...(roles?.[1] || roles?.[0] ? [link("history", "历史")] : []),
      ...(roles?.[0] ? [link("favorites"), link("later"), link("following"), link("dynamics"),
        link("messages", badge("消息", inbox()?.total()))] : []),
      link("seasons"), link("live"), link("downloads"), link("searchHistory"),
    ];
  };
  const pageTitle = () => {
    if (profileOpen()) return "账号与备份";
    if (settingsOpen()) return settingsOpen() === "blacklist" ? "黑名单" : "设置";
    if (route()) {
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
  const playbackColumnWidth = () => Math.floor((viewport().width - 2 * detailInset - detailColumnGap) * 0.62);
  const playerWidth = () => {
    const { width, height } = viewport();
    if (inPip()) return Math.max(1, Math.min(width, height * 16 / 9));
    if (fullScreen()) return Math.max(1, Math.min(width - 2 * detailInset, (height - 136) * 16 / 9));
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
    onQuality: (quality: number, state: PlayerState) => {
      const video = detail();
      if (video) void play(video, selectedPart(), restartPosition(state), state.playing, quality, true);
    },
    onState: onPlayerState,
  };

  return (
    <View
      onLayout={({ bounds }) => {
        viewport.set({ width: bounds.size.width, height: bounds.size.height });
      }}
      style={{
        flex: 1, backgroundColor: inPip() ? "#000000" : color.background,
        paddingTop: inPip() ? 0 : "env(safe-area-inset-top)",
        paddingBottom: inPip() ? 0 : "env(safe-area-inset-bottom)",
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
          {detail()?.offline && !!offlineProgress.error() && <Text style={{ color: color.secondary }}>{offlineProgress.error()}</Text>}
          {!!playbackStatus() && <Text style={{ color: color.secondary }}>{playbackStatus()}</Text>}
        </Scroll>
      </Window>}
      <View accessibilityElementsHidden={fullScreen() || inPip()} style={{
        flexDirection: "row", alignItems: "center", paddingHorizontal: 16, minHeight: 58,
        gap: 12, borderBottomWidth: 1, borderBottomColor: color.divider,
        display: fullScreen() || inPip() ? "none" : "flex",
      }}>
        {(route() || profileOpen() || settingsOpen() || library() || discovery.search()) &&
          <Action label="返回" testID="vod-back" run={back} />}
        <Text style={{ color: color.text, fontSize: 20, fontWeight: "700", minWidth: 0, flexShrink: 1, numberOfLines: 1 }}>
          {pageTitle()}
        </Text>
        {!route() && !profileOpen() && !settingsOpen() && !library() && !discovery.editing() && (
          <View style={{ flexGrow: 1, flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Action label="设置" run={() => {
              settingsOpen.set("settings");
              host.post("vod.has-back", true);
            }} />
            <Action label="账号与备份" testID="profile-open" run={() => {
              profileOpen.set(true);
              host.post("vod.has-back", true);
            }} />
          </View>
        )}
      </View>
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
              setComposing={composingDynamic.set} openVideo={openFromLibrary} />}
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
        : !route() && library() === "searchHistory" ? (
          <SearchHistory assist={discovery.assist} submit={(word) => { selectLibrary(null); submit(word); }} />
        )
        : !route() && library() === "downloads" ? <Downloads open={openFromLibrary} />
        : !route() && (creator() || library() === "dynamics" || library() === "messages") ? null
        : !route() && shelf() ? (
          <Each of={[shelf()!]}>{(session) => {
            const owner = session();
            switch (owner.mode) {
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
          <Discovery session={discovery} submit={submit} shortcuts={discoveryShortcuts()}
            openCreator={(mid) => { openLibrary("creator"); creator.set(mid); }}
            open={(bvid) => void open(bvid)} />
        )
        : detail() ? (
          <Scroll style={{ flex: 1 }} scrollable={!fullScreen() && !inPip()}
            contentStyle={{ padding: inPip() ? 0 : detailInset }}>
            <View style={{
              flexDirection: splitDetail() ? "row" : "column",
              alignItems: splitDetail() ? "flex-start" : "stretch",
              gap: splitDetail() ? detailColumnGap : inPip() ? 0 : 12,
            }}>
              <View style={{
                flexDirection: "column", width: splitDetail() ? playbackColumnWidth() : "100%",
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
                  detach={desktopWindowAvailable ? (state) => movePlayer(true, state) : undefined}
                  fullScreen={fullScreen()}
                  toggleFullscreen={() => setFullScreen(!fullScreen())}
                />}
                {!inPip() && !!pipError() && <Text style={{ color: color.secondary }}>{pipError()}</Text>}
                {!inPip() && !detached() && <>
                  {!!qualityError() && <Text style={{ color: color.secondary }}>{qualityError()}</Text>}
                  {detail()?.offline && !!offlineProgress.error() && <Text style={{ color: color.secondary }}>{offlineProgress.error()}</Text>}
                  {!!playbackStatus() && <Text style={{ color: color.secondary }}>{playbackStatus()}</Text>}
                  {playbackFailed() && <Action label={detail()?.live ? "重新连接" : "重试播放"} run={retry} />}
                </>}
              </View>
              {!inPip() && <View accessibilityElementsHidden={fullScreen()} style={{
                display: fullScreen() ? "none" : "flex", flex: splitDetail() ? 1 : undefined,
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
                            if (video && partKey(part()) !== selectedPart()) void play(video, partKey(part()));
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
                    {detail()?.aid && <Action label={commentsOpen() ? "收起评论" : "评论"} run={() => {
                      commentsLoaded.set(true);
                      commentsOpen.set(!commentsOpen());
                    }} />}
                  </View>
                  {commentsLoaded() && detail()?.aid && (
                    <Comments aid={detail()!.aid!} visible={commentsOpen()} revision={mainRevision()} />
                  )}
                  <Each of={relatedOpen() ? [`${detail()!.video.bvid}:${filterRevision()}`] : []}>
                    {() => <RelatedVideos bvid={detail()!.video.bvid} checks={checks} open={openFromLibrary} />}
                  </Each>
                  {collectionOpen() && detail()?.collection && (
                    <VideoCollection collection={detail()!.collection!} bvid={detail()!.video.bvid} cid={selectedPart()}
                      open={(entry) => {
                        const current = detail();
                        if (!current) return;
                        if (entry.bvid === current.video.bvid && (!entry.cid || current.parts.some((part) => part.cid === entry.cid))) {
                          if (entry.cid && entry.cid !== selectedPart()) void play(current, entry.cid);
                          return;
                        }
                        openFromLibrary(entry.address);
                      }} />
                  )}
                  {chatOpen() && !fullScreen() && detail()?.live && <RecentLiveChat room={detail()!.live!.id} />}
                </View>
              </View>}
            </View>
          </Scroll>
        ) : (
          <View style={{ padding: 16, gap: 12 }}>
            <Text style={{ color: color.secondary }}>{detailError() || "正在打开视频…"}</Text>
            {!!detailError() && <Action label="重试" run={() => retryDetail?.()} />}
          </View>
        )}
    </View>
  );
}
