import { cleanup, host, Image, List, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { currentWindow, isAvailable as desktopWindowAvailable } from "nsh/desktop";
import { Action, color } from "./Controls";
import { FavoriteEditor, Library, type LibraryMode } from "./Library";
import { LegacyDownloads } from "./LegacyDownloads";
import { Player, type LoadRequest, type PlayerState } from "./Player";
import { Profile, profileStatus, type AccountStatus } from "./Profile";

export type Video = {
  bvid: string;
  title: string;
  author: string;
  cover: string | null;
};
type Page = { items: Video[]; hasMore: boolean };
type Part = { cid: string; number: number; title: string };
type Detail = { aid: string | null; video: Video; description: string; parts: Part[]; selected: string; explicitPart: boolean };
type Ticket = { ticket: number };
type Resume = { cid: string | null; positionMs: number };
type Query =
  | { action: "recommendations"; page: number }
  | { action: "search"; keyword: string; page: number }
  | { action: "detail"; input: string }
  | { action: "resume"; bvid: string; cid: string }
  | { action: "media"; bvid: string; cid: string };

const query = <T,>(request: Query) => host.call<T>("vod.query", request);
const errorText = (error: unknown) => error instanceof Error ? error.message : "读取失败，请重试";

export function Vod() {
  const window = currentWindow();
  const input = signal("");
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
  const resolvingMedia = signal(false);
  const playbackStatus = signal("");
  const playbackFailed = signal(false);
  const playerWidth = signal(0);
  const viewport = signal({ width: 0, height: 0 });
  const fullScreen = signal(false);
  const profileOpen = signal(false);
  const library = signal<LibraryMode | "downloads" | null>(null);
  const favoriteOpen = signal(false);
  const accountStatus = signal<AccountStatus | null>(null);
  let initialPartIndex = 0;
  let nextPage = 1;
  let listRevision = 0;
  let routeRevision = 0;
  let playRevision = 0;
  let attemptedPosition = 0;
  let attemptedAutoplay = true;
  let alive = true;
  let progressWrite = Promise.resolve();
  let watched: { bvid: string; cid: string; revision: number; started: boolean; playing: boolean;
    seconds: number; sent: number | null; sentAt: number } | undefined;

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
      const response = await query<Page>(search
        ? { action: "search", keyword: search, page }
        : { action: "recommendations", page });
      if (revision !== listRevision) return;
      const seen = new Set(list().map((video) => video.bvid));
      const added = response.items.filter((video) => !seen.has(video.bvid));
      list.set([...list(), ...added]);
      canLoadMore.set(response.hasMore && added.length > 0 && page < 100);
      nextPage = page + 1;
    } catch (error) {
      if (revision === listRevision) listError.set(errorText(error));
    } finally {
      if (revision === listRevision) loadingList.set(false);
    }
  };

  const play = async (
    video: Detail, cid: string, positionMs = 0,
    autoplay = accountStatus()?.preferences.autoplay ?? true,
  ) => {
    report();
    watched = undefined;
    const revision = ++playRevision;
    const speed = accountStatus()?.preferences.speed ?? 1;
    const historyRevision = accountStatus()?.roles[1] ? accountStatus()?.roleRevisions[1] : undefined;
    selectedPart.set(cid);
    attemptedPosition = positionMs;
    attemptedAutoplay = autoplay;
    resolvingMedia.set(true);
    playbackFailed.set(false);
    playbackStatus.set("正在获取播放地址…");
    try {
      const result = await query<Ticket>({ action: "media", bvid: video.video.bvid, cid });
      if (revision !== playRevision) return;
      playbackStatus.set("正在缓冲…");
      if (historyRevision !== undefined) {
        watched = {
          bvid: video.video.bvid, cid, revision: historyRevision, started: false,
          playing: false, seconds: 0, sent: null, sentAt: 0,
        };
      }
      plan.set({ ticket: result.ticket, positionMs, autoplay, speed });
    } catch (error) {
      if (revision !== playRevision) return;
      playbackStatus.set(errorText(error));
      playbackFailed.set(true);
    } finally {
      if (revision === playRevision) resolvingMedia.set(false);
    }
  };

  const open = async (address: string, restoredCid?: string, restoredPosition = 0) => {
    report();
    watched = undefined;
    profileOpen.set(false);
    library.set(null);
    favoriteOpen.set(false);
    setFullScreen(false);
    const revision = ++routeRevision;
    ++playRevision;
    route.set(address);
    plan.set(undefined);
    detail.set(null);
    detailError.set("");
    resolvingMedia.set(false);
    playbackStatus.set("");
    playbackFailed.set(false);
    host.post("vod.has-back", true);
    try {
      const result = await query<Detail>({ action: "detail", input: address });
      if (revision !== routeRevision) return;
      const restore = !!restoredCid && result.parts.some((part) => part.cid === restoredCid);
      let cid = restore ? restoredCid! : result.selected;
      let position = restore ? restoredPosition : 0;
      const status = accountStatus();
      if (!restore && !result.explicitPart && status?.roles[0]) {
        try {
          const resume = await query<Resume | null>({ action: "resume", bvid: result.video.bvid, cid });
          if (revision !== routeRevision) return;
          if (resume?.cid && status.roleRevisions[0] === accountStatus()?.roleRevisions[0] &&
              (resume.cid === cid || ((status.preferences.resumePart ?? true) &&
                result.parts.some((part) => part.cid === resume.cid)))) {
            cid = resume.cid;
            position = resume.positionMs;
          }
        } catch {
          if (revision !== routeRevision) return;
        }
      }
      initialPartIndex = Math.max(0, result.parts.findIndex((part) => part.cid === cid));
      detail.set(result);
      void play(result, cid, position,
        restore ? false : accountStatus()?.preferences.autoplay ?? true);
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
    if (library()) {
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
    ++routeRevision;
    ++playRevision;
    plan.set(undefined);
    route.set(null);
    detail.set(null);
    resolvingMedia.set(false);
    host.post("vod.has-back", false);
    if (!list().length && !loadingList() && !listError()) void loadList(keyword(), true);
  };
  const submit = (value: string) => {
    const text = value.trim();
    if (!text) return;
    if (/^(https?:\/\/|BV[0-9A-Za-z]{10}$|av[0-9]+$)/.test(text)) {
      void open(text);
    } else {
      void loadList(text, true);
    }
  };
  cleanup(host.on("vod.open", (data) => {
    if (typeof data === "string" && data) void open(data);
  }));
  cleanup(host.on("vod.back", back));
  cleanup(() => {
    report();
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
    if (previous && status.roleRevisions[2] !== previous.roleRevisions[2] && !keyword()) {
      void loadList("", true);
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
  const openLibrary = (mode: LibraryMode | "downloads") => {
    library.set(mode);
    host.post("vod.has-back", true);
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
        flex: 1, backgroundColor: color.background,
        paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      <View style={{
        flexDirection: "row", alignItems: "center", paddingHorizontal: 16, minHeight: 58,
        gap: 12, borderBottomWidth: 1, borderBottomColor: color.divider,
        display: fullScreen() ? "none" : "flex",
      }}>
        {(route() || profileOpen() || library()) && <Action label="返回" testID="vod-back" run={back} />}
        <Text style={{ color: color.text, fontSize: 20, fontWeight: "700" }}>
          {profileOpen() ? "账号与备份" : library() === "downloads" ? "旧版下载"
            : library() === "history" ? "观看历史"
            : library() === "favorites" ? "收藏" : route() ? "视频详情" : "PiliAurora"}
        </Text>
        {!route() && !profileOpen() && !library() && (
          <View style={{ flex: 1, alignItems: "flex-end" }}>
            <Action label="账号与备份" testID="profile-open" run={() => {
              profileOpen.set(true);
              host.post("vod.has-back", true);
            }} />
          </View>
        )}
      </View>
      {profileOpen() ? <Profile onChange={updateProfile} /> : library() === "downloads" ? <LegacyDownloads />
        : library() === "history" ? <Library mode="history" open={open} />
        : library() === "favorites" ? <Library mode="favorites" open={open} /> : route() === null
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
              flexDirection: "row", alignItems: "center", justifyContent: "space-between",
              paddingHorizontal: 16, paddingBottom: 8, gap: 12,
            }}>
              <Text style={{ numberOfLines: 1, flex: 1, color: color.text, fontSize: 17, fontWeight: "700" }}>
                {keyword() ? `搜索结果 · ${keyword()}` : "推荐视频"}
              </Text>
              {keyword() && <Action label="推荐" run={() => { input.set(""); void loadList("", true); }} />}
              {(accountStatus()?.roles[1] || accountStatus()?.roles[0]) &&
                <Action label="历史" run={() => openLibrary("history")} />}
              {accountStatus()?.roles[0] && <Action label="收藏" run={() => openLibrary("favorites")} />}
              <Action label="旧版下载" run={() => openLibrary("downloads")} />
            </View>
            <List
              each={list()} estimatedItemSize={101} keyExtractor={(item) => item.bvid}
              style={{ flex: 1 }}
              contentStyle={{ paddingHorizontal: 16 }}
            >
              {(item) => (
                <Button
                  testID={`vod-card-${item().bvid}`}
                  accessibilityLabel={item().title} onPress={() => void open(item().bvid)}
                  style={{
                    height: 101, flexDirection: "row", justifyContent: "flex-start", alignItems: "center", gap: 12,
                    borderBottomColor: color.divider, borderBottomWidth: 1,
                  }}
                >
                  <View style={{ width: 136, height: 76, borderRadius: 6, overflow: "hidden", backgroundColor: color.surface }}>
                    {item().cover && <Image src={item().cover!} style={{ width: "100%", height: "100%" }} />}
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                    <Text style={{ numberOfLines: 2, color: color.text, fontSize: 16, fontWeight: "600" }}>
                      {item().title}
                    </Text>
                    <Text style={{ numberOfLines: 1, color: color.secondary, fontSize: 13 }}>{item().author}</Text>
                  </View>
                </Button>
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
          <Scroll style={{ flex: 1 }} scrollable={!fullScreen()} contentStyle={{ padding: 16, gap: 12 }}>
            <Player
              width={fullScreen()
                ? Math.max(1, Math.min(viewport().width - 32, (viewport().height - 136) * 16 / 9))
                : playerWidth()}
              plan={plan()}
              disabled={resolvingMedia()}
              fullScreen={fullScreen()}
              toggleFullscreen={() => setFullScreen(!fullScreen())}
              onState={(state) => {
                const current = detail();
                if (!current || (state.source && state.source !== `${current.video.bvid}:${selectedPart()}`)) return;
                playbackStatus.set(state.message);
                playbackFailed.set(state.failed);
                observeProgress(state);
                if (state.ready) attemptedPosition = Math.floor(state.positionMs);
              }}
            />
            {playbackStatus() && <Text style={{ color: color.secondary }}>{playbackStatus()}</Text>}
            {playbackFailed() && <Action label="重试播放" run={() => {
              const video = detail();
              if (video) void play(video, selectedPart(), attemptedPosition, attemptedAutoplay);
            }} />}
            {!fullScreen() && (
              <>
              <Text style={{ color: color.text, fontSize: 21, fontWeight: "700" }}>{detail()?.video.title}</Text>
              <Text style={{ color: color.secondary, fontSize: 14 }}>{detail()?.video.author}</Text>
              {detail()?.aid && accountStatus()?.roles[0] && (
                <View style={{ gap: 8, alignItems: "flex-start" }}>
                  <Action label={favoriteOpen() ? "关闭收藏" : "收藏到…"} run={() => favoriteOpen.set(!favoriteOpen())} />
                  {favoriteOpen() && <FavoriteEditor aid={detail()!.aid!} revision={accountStatus()!.roleRevisions[0]} />}
                </View>
              )}
              {(detail()?.parts.length ?? 0) > 1 && (
              <List
                each={detail()?.parts ?? []} horizontal estimatedItemSize={156}
                initialScrollIndex={initialPartIndex}
                keyExtractor={(part) => part.cid} style={{ height: 52 }}
                contentStyle={{ gap: 8 }}
              >
                  {(part) => (
                    <View style={{ width: 148, justifyContent: "center" }}>
                      <Button
                        testID={`vod-part-${part().number}`}
                        accessibilityLabel={`P${part().number} ${part().title}`}
                        accessibilityState={{ selected: part().cid === selectedPart() }}
                        onPress={() => {
                          const video = detail();
                          if (video && part().cid !== selectedPart()) void play(video, part().cid);
                        }}
                        style={{
                          minHeight: 44, paddingHorizontal: 8, justifyContent: "center", borderRadius: 6,
                          backgroundColor: part().cid === selectedPart() ? color.accent : color.surface,
                        }}
                      >
                        <Text style={{
                          numberOfLines: 2, fontSize: 13,
                          color: part().cid === selectedPart() ? color.background : color.text,
                        }}>{`P${part().number} ${part().title}`}</Text>
                      </Button>
                    </View>
                  )}
              </List>
              )}
              {detail()?.description && <Text style={{ color: color.secondary, fontSize: 14 }}>{detail()?.description}</Text>}
              </>
            )}
          </Scroll>
        ) : (
          <View style={{ padding: 16, gap: 12 }}>
            <Text style={{ color: color.secondary }}>{detailError() || "正在打开视频…"}</Text>
            {detailError() && <Action label="重试" run={() => { const address = route(); if (address) void open(address); }} />}
          </View>
        )}
    </View>
  );
}
