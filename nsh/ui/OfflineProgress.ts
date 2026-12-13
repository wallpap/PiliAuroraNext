import { host, signal } from "nsh";
import type { PlayerState } from "./Player";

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
    if (state.ended || !state.playing || performance.now() - owner.lastWrite >= 15000) void flush();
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
