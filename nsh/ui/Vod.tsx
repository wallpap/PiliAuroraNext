import { cleanup, host, List, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { currentWindow, Window, isAvailable as desktopWindowAvailable } from "nsh/desktop";
import { Comments } from "./Comments";
import { Action, color } from "./Controls";
import { Creator, Following } from "./Following";
import { FavoriteEditor, Library, type LibraryMode } from "./Library";
import { Downloads, DownloadVideo, type DownloadJob } from "./Downloads";
import { LiveRooms, RecentLiveChat } from "./Live";
import { Player, type LoadRequest, type PlayerState } from "./Player";
import { Profile, profileStatus, type AccountStatus } from "./Profile";
import { RelatedVideos } from "./RelatedVideos";
import { FollowSeason, Seasons } from "./Seasons";
import { Settings } from "./Settings";
import type { SubtitleTarget } from "./Subtitles";
import { VideoCollection, type Collection } from "./VideoCollection";
import { VideoRow, type Video } from "./VideoRow";
import { AddWatchLater, WatchLater } from "./WatchLater";

type LibraryPage = LibraryMode | "downloads" | "later" | "following" | "seasons" | "live";
const libraryTitles: Record<LibraryPage, string> = {
  history: "观看历史", favorites: "收藏", downloads: "下载", later: "稍后再看",
  following: "关注", seasons: "番剧与影视", live: "直播",
};
const feeds = [
  { id: "recommendations", label: "推荐" },
  { id: "popular", label: "热门" },
  { id: "ranking", label: "排行榜" },
] as const;
const categories = [
  { id: 0, title: "全站" }, { id: 1005, title: "动画" }, { id: 1003, title: "音乐" },
  { id: 1004, title: "舞蹈" }, { id: 1008, title: "游戏" }, { id: 1010, title: "知识" },
  { id: 1012, title: "科技" }, { id: 1018, title: "运动" }, { id: 1013, title: "汽车" },
  { id: 1020, title: "美食" }, { id: 1024, title: "动物" }, { id: 1007, title: "鬼畜" },
  { id: 1014, title: "时尚" }, { id: 1002, title: "娱乐" }, { id: 1001, title: "影视" },
];
type Page = { items: Video[]; hasMore: boolean };
type Part = { cid: string; number: number; title: string; episodeId?: string; episodeBvid?: string };
const partKey = (part: Part) => part.episodeId ?? part.cid;
const partTitle = (part: Part) => part.episodeId ? part.title : `P${part.number} ${part.title}`;
type Detail = {
  aid: string | null; authorId: string | null; video: Video; description: string;
  parts: Part[]; selected: string; explicitPart: boolean; isSeason: boolean;
  live?: { id: string; status: number | null };
  offline?: string;
  collection?: Collection;
  season?: { id: string; kind: number; lastEpisode: string | null; roleRevision: number | null };
};
type Ticket = { ticket: number; quality?: number; qualities?: number[]; line?: number };
type Resume = { cid: string | null; positionMs: number };
type Query =
  | { action: "recommendations"; page: number }
  | { action: "popular"; page: number }
  | { action: "ranking"; category: number }
  | { action: "search"; keyword: string; page: number }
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

export function Vod() {
  const window = currentWindow();
  const input = signal("");
  const feed = signal<(typeof feeds)[number]["id"]>("recommendations");
  const category = signal(0);
  const list = signal<Video[]>([]);
  const keyword = signal("");
  const loadingList = signal(false);
  const canLoadMore = signal(false);
  const listError = signal("");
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
  const playerWidth = signal(0);
  const viewport = signal({ width: 0, height: 0 });
  const fullScreen = signal(false);
  const inPip = signal(false);
  const pipError = signal("");
  const detached = signal(false);
  const floating = signal(false);
  const profileOpen = signal(false);
  const settingsOpen = signal(false);
  const library = signal<LibraryPage | null>(null);
  const creator = signal<string | null>(null);
  const cinema = signal(false);
  const creatorOpen = signal(false);
  const favoriteOpen = signal(false);
  const relatedOpen = signal(false);
  const collectionOpen = signal(false);
  const commentsOpen = signal(false);
  const commentsLoaded = signal(false);
  const chatOpen = signal(false);
  const accountStatus = signal<AccountStatus | null>(null);
  const mainRevision = () => accountStatus()?.roles[0] ? accountStatus()!.roleRevisions[0] : undefined;
  let initialPartIndex = 0;
  let nextPage = 1;
  let listRevision = 0;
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
    if (!last || !state.ready) return;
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

  const loadList = async (search: string, reset: boolean) => {
    if (reset) {
      ++listRevision;
      nextPage = 1;
      keyword.set(search);
      list.set([]);
      canLoadMore.set(false);
    } else if (loadingList()) {
      return;
    }
    const revision = listRevision;
    const page = nextPage;
    loadingList.set(true);
    listError.set("");
    try {
      const selectedFeed = feed();
      const response = await query<Page>(search
        ? { action: "search", keyword: search, page }
        : selectedFeed === "ranking" ? { action: "ranking", category: category() }
          : { action: selectedFeed, page });
      if (revision !== listRevision) return;
      const seen = new Set(list().map((video) => video.bvid));
      const added = response.items.filter((video) => {
        if (seen.has(video.bvid)) return false;
        seen.add(video.bvid);
        return true;
      });
      list.set([...list(), ...added]);
      canLoadMore.set(response.hasMore && page < 100);
      nextPage = page + 1;
    } catch (error) {
      if (revision === listRevision) listError.set(errorText(error));
    } finally {
      if (revision === listRevision) loadingList.set(false);
    }
  };

  const play = async (
    video: Detail, selected: string, positionMs = 0,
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
    attemptedPosition = positionMs;
    attemptedAutoplay = autoplay;
    resolvingMedia.set(true);
    qualityError.set("");
    playbackFailed.set(false);
    playbackStatus.set("正在获取播放地址…");
    try {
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
      plan.set({ ...result, positionMs: changingQuality ? attemptedPosition : positionMs,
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
    if (state.source && state.source !== source && state.ready) return;
    lastState = state;
    const streamEnded = !!current.live && state.ended === true;
    if (!resolvingMedia() || state.generation !== plan()?.ticket || state.failed) {
      playbackStatus.set(streamEnded ? "直播连接已结束，可重新连接" : state.message);
      playbackFailed.set(state.failed || streamEnded);
    }
    if (state.failed || streamEnded) scheduleLiveRecovery(current, state);
    observeProgress(state);
    if (state.ready && !current.live) attemptedPosition = Math.floor(state.positionMs);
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
    const owns = state?.ready && state.generation === plan()?.ticket;
    const position = owns && state ? Math.floor(state.positionMs) : attemptedPosition;
    const playing = owns && state ? state.playing : attemptedAutoplay;
    const quality = plan()?.quality ?? attemptedQuality;
    lastState = undefined;
    plan.set(undefined);
    setFullScreen(false);
    detached.set(popout);
    void play(video, selectedPart(), video.live ? 0 : position, playing, quality, true);
  };

  const open = async (address: string, restoredCid?: string, restoredPosition = 0, keepLibrary = false) => {
    clearTimeout(reconnect);
    liveRecovery = 0;
    liveLine = 0;
    report();
    watched = undefined;
    profileOpen.set(false);
    settingsOpen.set(false);
    if (!keepLibrary) {
      library.set(address.startsWith("offline:") ? "downloads" : null);
      creator.set(null);
    }
    creatorOpen.set(false);
    favoriteOpen.set(false);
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
      const restore = !!restored;
      let selected = restored ? partKey(restored) : result.selected;
      let position = restore && !result.live ? restoredPosition : 0;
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
      if (revision === routeRevision) detailError.set(errorText(error));
    }
  };

  const back = () => {
    if (profileOpen()) {
      profileOpen.set(false);
      host.post("vod.has-back", false);
      return;
    }
    if (settingsOpen()) {
      settingsOpen.set(false);
      host.post("vod.has-back", false);
      return;
    }
    if (library() && !route()) {
      if (creator()) {
        creator.set(null);
        return;
      }
      library.set(null);
      host.post("vod.has-back", false);
      return;
    }
    if (!route()) return;
    if (fullScreen()) {
      setFullScreen(false);
      return;
    }
    report();
    watched = undefined;
    favoriteOpen.set(false);
    relatedOpen.set(false);
    collectionOpen.set(false);
    commentsOpen.set(false);
    commentsLoaded.set(false);
    chatOpen.set(false);
    ++routeRevision;
    ++playRevision;
    clearTimeout(reconnect);
    plan.set(undefined);
    route.set(null);
    detached.set(false);
    lastState = undefined;
    detail.set(null);
    resolvingMedia.set(false);
    host.post("vod.has-back", library() !== null);
    if (!list().length && !loadingList() && !listError()) void loadList(keyword(), true);
  };
  const submit = (value: string) => {
    const text = value.trim();
    if (!text) return;
    if (/^(https?:\/\/|BV[0-9A-Za-z]{10}$|(?:av|ss|ep|live)[0-9]+$)/.test(text)) {
      void open(text);
    } else {
      void loadList(text, true);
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
    report();
    clearTimeout(reconnect);
    alive = false;
    ++listRevision;
    ++routeRevision;
    ++playRevision;
  });
  const updateProfile = (status: AccountStatus) => {
    if (!alive) return;
    const previous = accountStatus();
    if (previous && status.revision <= previous.revision) return;
    accountStatus.set(status);
    if (previous && (status.roleRevisions[0] !== previous.roleRevisions[0] ||
        status.preferences.filterBlockedAuthors !== previous.preferences.filterBlockedAuthors ||
        (!keyword() && status.roleRevisions[2] !== previous.roleRevisions[2]))) {
      void loadList(keyword(), true);
    }
  };
  const { startVideo, startCid, startPositionMs } = host.params;
  void profileStatus().then(updateProfile, () => {}).then(() => {
    if (!alive || routeRevision !== 0 || listRevision !== 0) return;
    if (typeof startVideo === "string") {
      void open(
        startVideo,
        typeof startCid === "string" ? startCid : undefined,
        typeof startPositionMs === "number" ? startPositionMs : 0,
      );
    } else {
      void loadList("", true);
    }
  });
  const openLibrary = (mode: LibraryPage) => {
    creator.set(null);
    library.set(mode);
    host.post("vod.has-back", true);
  };
  const openFromLibrary = (bvid: string, cid?: string, positionMs?: number) => {
    void open(bvid, cid, positionMs, true);
  };
  const selectFeed = (next: (typeof feeds)[number]["id"]) => {
    feed.set(next);
    input.set("");
    void loadList("", true);
  };
  const pageTitle = () => {
    if (profileOpen()) return "账号与备份";
    if (settingsOpen()) return "设置";
    if (route()) {
      if (detail()?.live) return "直播间";
      if (detail()?.isSeason) return "剧集详情";
      if (detail()?.offline) return "离线播放";
      return "视频详情";
    }
    if (creator()) return "作者空间";
    const page = library();
    return page ? libraryTitles[page] : "PiliAurora";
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
      if (video) void play(video, selectedPart(), Math.floor(state.positionMs), state.playing, quality, true);
    },
    onState: onPlayerState,
  };

  return (
    <View
      onLayout={({ bounds }) => {
        viewport.set({ width: bounds.size.width, height: bounds.size.height });
        playerWidth.set(Math.max(0, Math.min(
          bounds.size.width - 32, Math.max(172, bounds.size.height - 224) * 16 / 9,
        )));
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
          {qualityError() && <Text style={{ color: color.secondary }}>{qualityError()}</Text>}
          {playbackStatus() && <Text style={{ color: color.secondary }}>{playbackStatus()}</Text>}
        </Scroll>
      </Window>}
      <View style={{
        flexDirection: "row", alignItems: "center", paddingHorizontal: 16, minHeight: 58,
        gap: 12, borderBottomWidth: 1, borderBottomColor: color.divider,
        display: fullScreen() || inPip() ? "none" : "flex",
      }}>
        {(route() || profileOpen() || settingsOpen() || library()) && <Action label="返回" testID="vod-back" run={back} />}
        <Text style={{ color: color.text, fontSize: 20, fontWeight: "700" }}>
          {pageTitle()}
        </Text>
        {!route() && !profileOpen() && !settingsOpen() && !library() && (
          <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Action label="设置" run={() => {
              settingsOpen.set(true);
              host.post("vod.has-back", true);
            }} />
            <Action label="账号与备份" testID="profile-open" run={() => {
              profileOpen.set(true);
              host.post("vod.has-back", true);
            }} />
          </View>
        )}
      </View>
      {profileOpen() ? <Profile onChange={updateProfile} />
        : settingsOpen() ? <Settings onChange={updateProfile} />
        : !route() && library() === "downloads" ? <Downloads open={openFromLibrary} />
        : !route() && library() === "history" ? <Library mode="history" open={openFromLibrary} />
        : !route() && library() === "favorites" ? <Library mode="favorites" open={openFromLibrary} />
        : !route() && library() === "later" ? <WatchLater revision={accountStatus()!.roleRevisions[0]} open={openFromLibrary} />
        : !route() && library() === "seasons" ? (
          <Each of={[mainRevision() ?? -1]}>
            {(owner) => <Seasons open={openFromLibrary} cinema={cinema()} select={cinema.set}
              revision={owner() < 0 ? undefined : owner()} />}
          </Each>
        )
        : !route() && library() === "live" ? <LiveRooms open={openFromLibrary} />
        : !route() && library() === "following" ? creator() ? (
          <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16 }}>
            <Creator mid={creator()!} revision={mainRevision()} open={openFromLibrary} />
          </Scroll>
        ) : <Following open={(mid) => creator.set(mid)} />
        : route() === null
        ? (
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", padding: 16, gap: 8 }}>
              <Input
                testID="vod-input" accessibilityLabel="搜索视频或输入链接"
                placeholder="搜索视频、BV 号或粘贴链接"
                returnKeyType="search"
                value={input()} onChange={({ value }) => input.set(value)}
                onSubmit={({ text }) => submit(text)}
                style={{
                  flex: 1, minHeight: 42, paddingHorizontal: 12, borderRadius: 6,
                  color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary,
                }}
              />
              <Action label="搜索或打开" testID="vod-submit" primary run={() => submit(input())} />
            </View>
            <View style={{
              flexDirection: "row", flexWrap: "wrap", alignItems: "center",
              paddingHorizontal: 16, paddingBottom: 8, gap: 12,
            }}>
              {(accountStatus()?.roles[1] || accountStatus()?.roles[0]) &&
                <Action label="历史" run={() => openLibrary("history")} />}
              {accountStatus()?.roles[0] && <Action label="收藏" run={() => openLibrary("favorites")} />}
              {accountStatus()?.roles[0] && <Action label="稍后再看" run={() => openLibrary("later")} />}
              {accountStatus()?.roles[0] && <Action label="关注" run={() => openLibrary("following")} />}
              <Action label="番剧与影视" run={() => openLibrary("seasons")} />
              <Action label="直播" run={() => openLibrary("live")} />
              <Action label="下载" run={() => openLibrary("downloads")} />
            </View>
            <View style={{
              flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8,
              paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderTopColor: color.divider,
            }}>
              <Each of={feeds}>
                {(tab) => <Action label={tab().label} primary={!keyword() && feed() === tab().id} run={() => selectFeed(tab().id)} />}
              </Each>
              <Action label="刷新" disabled={loadingList()} run={() => void loadList(keyword(), true)} />
            </View>
            {keyword() && <Text style={{ paddingHorizontal: 16, color: color.secondary, fontSize: 14, numberOfLines: 1 }}>
              {`搜索结果 · ${keyword()}`}
            </Text>}
            {!keyword() && feed() === "ranking" && (
              <List each={categories} horizontal estimatedItemSize={72} keyExtractor={(entry) => entry.id.toString()}
                style={{ height: 48 }} contentStyle={{ paddingHorizontal: 16, gap: 8 }}>
                {(entry) => <Action label={entry().title} primary={category() === entry().id} run={() => {
                  category.set(entry().id);
                  void loadList("", true);
                }} />}
              </List>
            )}
            <List
              each={list()} estimatedItemSize={101} keyExtractor={(item) => item.bvid}
              style={{ flex: 1 }}
              contentStyle={{ paddingHorizontal: 16 }}
            >
              {(item, index) => (
                <VideoRow video={item()} open={() => void open(item().bvid)}
                  rank={!keyword() && feed() === "ranking" ? index() + 1 : undefined} />
              )}
            </List>
            {listError() ? (
              <View style={{ padding: 16, gap: 8 }}>
                <Text style={{ color: color.text }}>{listError()}</Text>
                <Action label="重试" run={() => void loadList(keyword(), false)} />
              </View>
            ) : loadingList() ? (
              <Text style={{ padding: 16, color: color.secondary }}>正在加载视频…</Text>
            ) : canLoadMore() ? (
              <View style={{ padding: 12, alignItems: "center" }}>
                <Action label="加载更多" run={() => void loadList(keyword(), false)} />
              </View>
            ) : !list().length ? (
              <Text style={{ padding: 16, color: color.secondary }}>没有找到视频</Text>
            ) : null}
          </View>
        )
        : detail() ? (
          <Scroll style={{ flex: 1 }} scrollable={!fullScreen() && !inPip()}
            contentStyle={{ padding: inPip() ? 0 : 16, gap: inPip() ? 0 : 12 }}>
            {detached() ? (
              <View style={{ alignItems: "flex-start", gap: 8 }}>
                <Action label="查看独立播放窗口" run={() => Window.get("vod-playback")?.focus()} />
              </View>
            ) : <Player
              width={inPip()
                ? Math.max(1, Math.min(viewport().width, viewport().height * 16 / 9))
                : fullScreen()
                ? Math.max(1, Math.min(viewport().width - 32, (viewport().height - 136) * 16 / 9))
                : playerWidth()}
              {...playbackProps}
              compact={inPip()}
              enterPip={host.params.androidPip === true ? () => void enterPip() : undefined}
              detach={desktopWindowAvailable ? (state) => movePlayer(true, state) : undefined}
              fullScreen={fullScreen()}
              toggleFullscreen={() => setFullScreen(!fullScreen())}
            />}
            {!inPip() && <>
            {pipError() && <Text style={{ color: color.secondary }}>{pipError()}</Text>}
            {!detached() && <>
              {qualityError() && <Text style={{ color: color.secondary }}>{qualityError()}</Text>}
              {playbackStatus() && <Text style={{ color: color.secondary }}>{playbackStatus()}</Text>}
              {playbackFailed() && <Action label={detail()?.live ? "重新连接" : "重试播放"} run={retry} />}
            </>}
            <View style={{ display: fullScreen() ? "none" : "flex", gap: 12 }}>
              <Text style={{ color: color.text, fontSize: 21, fontWeight: "700" }}>{detail()?.video.title}</Text>
              {detail()?.authorId ? (
                <View style={{ alignItems: "flex-start", gap: 8 }}>
                  <Action label={creatorOpen() ? "收起作者空间" : detail()!.video.author || "作者空间"}
                    run={() => creatorOpen.set(!creatorOpen())} />
                  {creatorOpen() && <Creator mid={detail()!.authorId!} revision={mainRevision()} open={openFromLibrary}
                    currentVideo={detail()!.video.bvid} />}
                </View>
              ) : detail()?.video.author && <Text style={{ color: color.secondary, fontSize: 14 }}>{detail()?.video.author}</Text>}
              {detail()?.aid && accountStatus()?.roles[0] && (
                <View style={{ gap: 8, alignItems: "flex-start" }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
                    <Action label={favoriteOpen() ? "关闭收藏" : "收藏到…"} run={() => favoriteOpen.set(!favoriteOpen())} />
                    <AddWatchLater aid={detail()!.aid!} revision={accountStatus()!.roleRevisions[0]} />
                  </View>
                  {favoriteOpen() && <FavoriteEditor aid={detail()!.aid!} revision={accountStatus()!.roleRevisions[0]} />}
                </View>
              )}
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
              {detail()?.description && <Text style={{ color: color.secondary, fontSize: 14 }}>{detail()?.description}</Text>}
              {detail()?.season && mainRevision() !== undefined && (
                <Each of={[`${detail()!.season!.id}:${mainRevision()}`]}>
                  {() => <FollowSeason id={detail()!.season!.id} kind={detail()!.season!.kind}
                    revision={mainRevision()!} />}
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
                {relatedOpen() && <RelatedVideos bvid={detail()!.video.bvid} open={openFromLibrary} />}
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
            </View>
            </>}
          </Scroll>
        ) : (
          <View style={{ padding: 16, gap: 12 }}>
            <Text style={{ color: color.secondary }}>{detailError() || "正在打开视频…"}</Text>
            {detailError() && <Action label="重试" run={() => { const address = route(); if (address) void open(address, undefined, 0, !!library()); }} />}
          </View>
        )}
    </View>
  );
}
