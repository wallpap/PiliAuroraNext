import { host, signal } from "nsh";
import type { PlayerState } from "./Player";

const saveIntervalMs = 15000;

// Match Flutter's start and stall budgets. A host may stop publishing entirely
// during buffering, so the last sample must be able to expire on its own.
export function createProgressWatch(stalled: (ticket: number) => void) {
  let watch: { ticket: number; position: number; deadline: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    watch = undefined;
  };
  const check = () => {
    if (!watch) return;
    const remaining = watch.deadline - performance.now();
    if (remaining > 0) {
      timer = setTimeout(check, Math.ceil(remaining));
      return;
    }
    const { ticket } = watch;
    stop();
    stalled(ticket);
  };
  const observe = (state: PlayerState) => {
    if (!state.ready || state.ended || state.failed || !(state.playWhenReady ?? state.playing) ||
        (!state.playing && state.buffering === false)) return stop();
    if (watch?.ticket !== state.generation) {
      stop();
      watch = { ticket: state.generation, position: state.positionMs, deadline: performance.now() + 15000 };
      timer = setTimeout(check, 15000);
    } else if (state.positionMs !== watch.position) {
      // Repeated observations of an unchanged position are not progress.
      watch.position = state.positionMs;
      watch.deadline = performance.now() + 30000;
    }
  };
  return { observe, stop };
}

export function restartPosition(state: PlayerState) {
  if (state.ended || !Number.isFinite(state.positionMs) ||
      (state.durationMs > 0 && state.positionMs >= state.durationMs)) return 0;
  return Math.max(0, Math.floor(state.positionMs));
}

type Save = (sample: { ticket: number; positionMs: number }) => Promise<unknown>;
type Checkpoint = {
  ticket: number; position?: number; saved?: number; lastWrite: number; playing: boolean;
};

export function createOfflineProgress(save: Save = (sample) => host.call("vod.query", {
  action: "saveOfflineProgress", ...sample,
}, { timeout: 0 })) {
  const error = signal("");
  let owner: Checkpoint | undefined;
  let writing: Promise<void> | undefined;
  let queued: Checkpoint | undefined;

  // A pause or exit can race a periodic save. Keep only the latest sample and
  // drain it before a new player consumes the next ticket for this download.
  const drain = async () => {
    while (queued) {
      const current = queued;
      queued = undefined;
      const positionMs = current.position;
      if (positionMs === undefined || current.saved === positionMs) break;
      current.lastWrite = performance.now();
      try {
        await save({ ticket: current.ticket, positionMs });
        current.saved = positionMs;
        error.set("");
      } catch {
        error.set("无法保存离线播放进度");
      }
    }
    writing = undefined;
  };
  const flush = () => {
    if (!owner || owner.position === undefined || (!writing && owner.position === owner.saved)) return writing;
    queued = owner;
    writing ??= Promise.resolve().then(drain);
    return writing;
  };

  const observe = (state: PlayerState) => {
    if (!owner || state.generation !== owner.ticket || !state.ready || state.failed ||
        !Number.isFinite(state.positionMs) || state.positionMs < 0) return;
    const position = state.ended ? -1 : Math.floor(state.positionMs);
    const paused = owner.playing && !state.playing;
    owner.playing = state.playing;
    if (!paused && position === owner.position) return;
    // A paused first frame alone must not replace a previous completion or position.
    if (owner.position === undefined && !state.playing && !state.ended) owner.saved = position;
    owner.position = position;
    if (state.ended || !state.playing || performance.now() - owner.lastWrite >= saveIntervalMs) void flush();
  };

  const begin = (ticket: number) => {
    owner = { ticket, lastWrite: performance.now(), playing: false };
    error.set("");
  };
  const close = () => {
    const pending = flush();
    owner = undefined;
    return pending;
  };
  return { begin, observe, close, error };
}

type HistoryTarget = {
  bvid: string; cid: string; roleRevision: number;
  season?: { id: string; kind: number; episode: string };
};

export function createHistoryProgress(revision: () => number | undefined) {
  let writing = Promise.resolve();

  // A part keeps its history identity across changes of quality and window.
  // Serialize final reports with the first report of the next part.
  return (target: HistoryTarget) => {
    let playing = false;
    let seconds: number | undefined;
    let sent: number | undefined;
    let sentAt = -Infinity;
    const flush = () => {
      const value = seconds;
      if (value === undefined || sent === value || target.roleRevision !== revision()) return;
      sent = value;
      sentAt = performance.now();
      writing = writing.then(async () => {
        if (target.roleRevision !== revision()) return;
        await host.call("vod.query", { action: "report", ...target, seconds: value });
      }).catch(() => {});
    };
    const observe = (state: PlayerState) => {
      // Opening paused (including after completion) isn't a new viewing.
      if (!state.playing && state.playWhenReady && !state.ended) return;
      if (!state.playing && (seconds === undefined || seconds === -1)) return;
      const paused = playing && !state.playing;
      playing = state.playing;
      const replay = seconds === -1 && playing;
      seconds = state.ended ? -1 : Math.floor(state.positionMs / 1000);
      if (state.ended || paused || replay || (playing && performance.now() - sentAt >= saveIntervalMs)) flush();
    };
    return { observe, flush };
  };
}
