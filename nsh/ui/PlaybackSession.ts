import { host, signal } from "nsh";
import { createHistoryProgress, createOfflineProgress, createProgressWatch, restartPosition } from "./PlaybackProgress";
import type { LoadRequest, PlayerState } from "./Player";
import type { AccountStatus } from "./Profile";

export type Part = { cid: string; number: number; title: string; episodeId?: string; episodeBvid?: string; episodeAid?: string };
export const partKey = (part: Part) => part.episodeId ?? part.cid;
export const partTitle = (part: Part) => part.episodeId ? part.title : `P${part.number} ${part.title}`;
export type PlaybackDetail = {
  video: { bvid: string; title: string };
  live?: { id: string; status: number | null };
  offline?: string;
  season?: { id: string; kind: number; lastEpisode: string | null; roleRevision: number | null };
  course?: { id: string };
};
type Ticket = { ticket: number; quality?: number; qualities?: number[]; line?: number; resumeMs?: number;
  lineQualities?: (number | null)[] };
export type LiveLines = { selected: number; qualities: (number | null)[] };
type MediaQuery =
  | { action: "liveMedia"; room: string; line: number }
  | { action: "offlineMedia"; id: string }
  | { action: "episodeMedia"; id: string; cid: string; quality?: number; line: number }
  | { action: "courseMedia"; seasonId: string; id: string; cid: string; quality?: number; line: number }
  | { action: "media"; bvid: string; cid: string; quality?: number; line: number };
type Selection = {
  video: PlaybackDetail; part: Part; source: string;
  positionMs?: number; autoplay: boolean; quality?: number; line?: number; recovered: boolean;
  confirmed?: { quality: number; line?: number };
};

function mediaQuery({ video, part }: Selection, line: number, quality?: number): MediaQuery {
  if (video.live) return { action: "liveMedia", room: video.live.id, line };
  if (video.offline) return { action: "offlineMedia", id: video.offline };
  if (video.course && part.episodeId) {
    return { action: "courseMedia", seasonId: video.course.id, id: part.episodeId, cid: part.cid, quality, line };
  }
  if (part.episodeId) return { action: "episodeMedia", id: part.episodeId, cid: part.cid, quality, line };
  return { action: "media", bvid: video.video.bvid, cid: part.cid, quality, line };
}

export function createPlaybackSession(
  account: () => AccountStatus | null,
  request: (query: MediaQuery) => Promise<Ticket> = (query) => host.call("vod.query", query),
) {
  const selection = signal<Selection | undefined>();
  const selected = () => selection()?.part;
  const plan = signal<LoadRequest | undefined>();
  const liveLines = signal<LiveLines>();
  const resolving = signal(false);
  const status = signal("");
  const failed = signal(false);
  const qualityError = signal("");
  const speed = signal(1);
  const volume = signal(100);
  const offline = createOfflineProgress();
  const historyRevision = () => {
    const profile = account();
    return profile?.roles[1] ? profile.roleRevisions[1] : undefined;
  };
  const startHistory = createHistoryProgress(historyRevision);
  let history: ReturnType<typeof startHistory> | undefined;
  let revision = 0;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let qualityNotice: ReturnType<typeof setTimeout> | undefined;

  const clearQualityError = () => {
    clearTimeout(qualityNotice);
    qualityError.set("");
  };

  // Manual switches keep the working ticket eligible for observations during lookup.
  // A handoff must withdraw it before a new surface can consume a plan.
  const load = async (target: Selection, options: { newQuality?: number; line?: number; manualLine?: boolean; message?: string } = {}) => {
    const { newQuality, line = target.line ?? 0, message = "正在获取播放地址…" } = options;
    const switching = newQuality !== undefined || !!options.manualLine;
    const keepPlaying = switching && !!plan() && !failed();
    const requestId = ++revision;
    clearTimeout(reconnect);
    resolving.set(true);
    if (!keepPlaying) {
      watch.stop();
      plan.set(undefined);
    }
    clearQualityError();
    failed.set(false);
    status.set(message);
    try {
      if (target.video.offline) {
        await offline.close();
        if (requestId !== revision) return;
      }
      const ticket = await request(mediaQuery(target, line, newQuality ?? target.quality));
      if (requestId !== revision) return;
      if (options.manualLine && ticket.line !== line) {
        // The service can shrink the pool between opening the menu and the lookup.
        // Cycling is intentional for automatic recovery only.
        const selected = target.line ?? 0;
        if (ticket.lineQualities?.length && selected < ticket.lineQualities.length) {
          liveLines.set({ selected, qualities: ticket.lineQualities });
        }
        throw new Error("所选线路已不可用，请重新选择");
      }
      watch.stop();
      if (target.video.offline) {
        offline.begin(ticket.ticket);
        target.positionMs ??= ticket.resumeMs;
      }
      target.quality = ticket.quality;
      target.line = target.video.live ? ticket.line ?? 0 : ticket.line;
      if (target.video.live) {
        liveLines.set(ticket.lineQualities?.length ? { selected: target.line ?? 0, qualities: ticket.lineQualities } : undefined);
      }
      if (switching) target.recovered = false;
      status.set("正在缓冲…");
      failed.set(false);
      plan.set({
        ticket: ticket.ticket, quality: ticket.quality, qualities: ticket.qualities,
        positionMs: target.video.live ? 0 : target.positionMs ?? 0, autoplay: target.autoplay,
        title: target.video.video.title, speed: target.video.live ? 1 : speed(), volume: volume(),
      });
    } catch (error) {
      if (requestId !== revision) return;
      const message = error instanceof Error ? error.message : "读取失败，请重试";
      if (keepPlaying) {
        // The playing source may also have failed while the lookup was pending.
        if (failed()) return recover(target, !plan());
        status.set("");
        qualityError.set(message);
        qualityNotice = setTimeout(clearQualityError, 3000);
      } else if (!restoreQuality(target)) {
        status.set(message);
        failed.set(true);
      }
    } finally {
      if (requestId === revision) resolving.set(false);
    }
  };

  // A ticket only means the URL lookup succeeded. Keep the last working
  // quality until the replacement decoder has actually presented a frame.
  const restoreQuality = (target: Selection) => {
    const previous = target.confirmed;
    if (!previous || previous.quality === target.quality) return false;
    target.quality = previous.quality;
    target.line = previous.line;
    target.recovered = true;
    void load(target, { message: "新画质不可用，正在恢复原画质…" });
    return true;
  };

  const nextLine = (target: Selection) => target.line === undefined ? load(target)
    : load(target, { line: target.line + 1, message: "正在尝试备用线路…" });
  const recover = (target: Selection, stalled = false) => {
    // For a stalled single URL, allow one fresh lookup even without a mirror.
    if ((target.line !== undefined || stalled) && !target.recovered) {
      target.recovered = true;
      void nextLine(target);
    } else restoreQuality(target);
  };

  const watch = createProgressWatch((ticket) => {
    const current = selection();
    if (!current || plan()?.ticket !== ticket || !current.autoplay) return;
    // Withdraw the native source so a late frame cannot undo a terminal timeout.
    plan.set(undefined);
    status.set("播放超时，请重试");
    failed.set(true);
    if (!resolving()) recover(current, true);
  });

  const finishPart = () => {
    history?.flush();
    history = undefined;
    if (selection()?.video.offline) void offline.close();
  };
  const select = (video: PlaybackDetail, part: Part, positionMs?: number,
    autoplay = account()?.preferences.autoplay ?? true) => {
    finishPart();
    const { episodeId, cid } = part;
    const bvid = episodeId ? part.episodeBvid : video.video.bvid;
    const roleRevision = historyRevision();
    if (!video.live && !video.offline && bvid && (!episodeId || video.season) && roleRevision !== undefined) {
      history = startHistory({
        bvid, cid, roleRevision,
        season: episodeId && video.season ? { id: video.season.id, kind: video.season.kind, episode: episodeId } : undefined,
      });
    }
    const episode = video.course ? "pugvep" : "ep";
    const current = {
      video, part, positionMs, autoplay, recovered: false,
      source: `${episodeId ? episode + episodeId : video.video.bvid}:${cid}`,
    };
    selection.set(current);
    liveLines.set(undefined);
    return load(current);
  };

  const retry = () => {
    const current = selection();
    if (current && !resolving()) return nextLine(current);
  };
  const observe = (state: PlayerState) => {
    const target = selection();
    if (!target || state.generation !== plan()?.ticket) return false;
    // The host cannot supply a source when a ticket has expired before open.
    if (state.ready && (state.source !== target.source || !Number.isFinite(state.positionMs) || state.positionMs < 0)) {
      return false;
    }
    const streamEnded = !!target.video.live && state.ended === true;
    // During a quality lookup the old ticket can finish. Let its EOF advance
    // the playlist before the late response can reopen the completed part.
    if (resolving() && !streamEnded && state.ready && state.ended && !state.failed) {
      ++revision;
      resolving.set(false);
    }
    if (!resolving() || state.failed || streamEnded) {
      const buffering = state.buffering && state.playWhenReady && !state.failed && !state.ended;
      status.set(streamEnded ? "直播连接已结束，可重新连接" : buffering ? "正在缓冲…" : state.message);
      failed.set(state.failed || streamEnded);
    }
    if (!target.video.offline) watch.observe(state);
    if (state.ready && !state.failed && !streamEnded) {
      target.autoplay = !state.ended && (state.playWhenReady ?? state.playing);
    }
    if (target.video.live) {
      if (failed() && target.autoplay && !target.recovered && !resolving()) {
        target.recovered = true;
        status.set("直播连接中断，正在尝试备用线路…");
        reconnect = setTimeout(() => {
          if (target === selection() && state.generation === plan()?.ticket && failed()) void retry();
        }, 750);
      }
    } else if (state.failed && !resolving() && !target.video.offline) {
      recover(target);
    } else if (state.ready && !state.failed) {
      if (target.quality !== undefined &&
          (target.confirmed?.quality !== target.quality || target.confirmed.line !== target.line)) {
        target.confirmed = { quality: target.quality, line: target.line };
      }
      target.positionMs = restartPosition(state);
      if (target.video.offline) offline.observe(state);
      else history?.observe(state);
    }
    return true;
  };
  const changeQuality = (quality: number) => {
    const current = selection();
    if (current && !current.video.live && plan() && !resolving() && !failed()) return load(current, { newQuality: quality, line: 0 });
  };
  const changeLiveLine = (line: number) => {
    const current = selection();
    const lines = liveLines();
    if (!current?.video.live || !lines || resolving() || !Number.isInteger(line) || line < 0 ||
      line >= lines.qualities.length || line === lines.selected) return;
    return load(current, { line, manualLine: true, message: "正在切换直播线路…" });
  };
  const handoff = () => {
    const current = selection();
    if (current) return load(current);
  };
  const close = () => {
    ++revision;
    clearTimeout(reconnect);
    watch.stop();
    finishPart();
    selection.set(undefined);
    liveLines.set(undefined);
    plan.set(undefined);
    resolving.set(false);
    status.set("");
    failed.set(false);
    clearQualityError();
  };
  return {
    selected, plan, speed, volume, resolving, status, failed, qualityError, progressError: offline.error,
    positionMs: () => selection()?.positionMs,
    live: () => !!selection()?.video.live,
    stopAutoplay: () => {
      clearTimeout(reconnect);
      watch.stop();
      const current = selection();
      if (current) current.autoplay = false;
    },
    select, observe, retry, changeQuality, liveLines, changeLiveLine, handoff, close,
  };
}
