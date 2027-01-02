import { signal } from "nsh";
import type { AuthorChecks, DiscoveryVideo } from "./DiscoveryList";
import type { createNumberedList } from "./FilteredList";
import { partKey, type Part, type PlaybackDetail, type createPlaybackSession } from "./PlaybackSession";
import type { PlayerState } from "./Player";
import type { Collection } from "./VideoCollection";

// Order is part of the Flutter video.playRepeat backup format.
export const repeatLabels = ["播完暂停", "顺序播放", "单个循环", "列表循环", "自动连播"];
const pause = 0, sequential = 1, single = 2, cycle = 3, related = 4;
type Media = PlaybackDetail & { aid?: string | null; parts: Part[]; collection?: Collection; isSeason: boolean };
type Step = -1 | 1;
export type LibraryQueue = {
  title: string;
  playAll?: ReturnType<typeof signal<boolean>>;
  videos: () => readonly { bvid: string; title: string }[];
  hasMore: () => boolean;
  error?: () => string;
  load: () => Promise<void>;
  current: () => boolean;
};
export type OpenQueue = (address: string, queue: LibraryQueue) => void;

type QueuePages = Pick<ReturnType<typeof createNumberedList>,
  "position" | "started" | "more" | "loading" | "error" | "loadForPlayback">;

export function listQueue(title: string, list: QueuePages, videos: LibraryQueue["videos"], playAll = false): LibraryQueue {
  const position = list.position();
  return {
    title, videos,
    playAll: playAll ? signal(true) : undefined,
    current: () => list.started() && position === list.position(),
    hasMore: () => list.more() || list.loading() || !!list.error(),
    load: list.loadForPlayback, error: list.error,
  };
}

type Target = { part: Part } | { address: string } | { more: LibraryQueue } | "replay" | "related";

// An archive can identify a video only by its AV address. Detail always
// exposes the canonical BV id, so compare both identifiers across the queue.
function sameVideo(media: Media | null, address: string) {
  return media?.video.bvid === address || (!!media?.aid && address === "av" + media.aid);
}

export function playbackTarget(media: Media, part: Part, repeat: number, manual?: Step, queue?: LibraryQueue): Target | undefined {
  if (media.live || (!manual && repeat === pause)) return;
  if (!manual && repeat === single) return "replay";
  const step = manual ?? 1;
  const index = media.parts.findIndex((item) => partKey(item) === partKey(part));
  if (index < 0) return;
  const adjacent = media.parts[index + step];
  if (adjacent) return { part: adjacent };

  if (queue) {
    if (!queue.current()) return;
    const videos = queue.videos();
    const index = videos.findIndex((video) => sameVideo(media, video.bvid));
    if (index < 0) return;
    const neighbor = videos[index + step];
    if (neighbor) return { address: neighbor.bvid };
    if (queue.hasMore()) return step > 0 ? { more: queue } : undefined;
    if (repeat !== cycle) return;
    if (videos.length > 1) return { address: videos[step > 0 ? 0 : videos.length - 1].bvid };
    if (media.parts.length > 1) return { part: media.parts[step > 0 ? 0 : media.parts.length - 1] };
    return manual ? undefined : "replay";
  }

  // A multi-part upload occupies one place in its collection, usually
  // identified by the first CID. Never reopen it as a new video on P2.
  const entries = media.collection?.sections.flatMap((section) => section.entries) ?? [];
  if (entries.length && !media.offline && !media.isSeason) {
    const same = (entry: typeof entries[number]) => entry.bvid === media.video.bvid ||
      (!!media.aid && !entry.bvid && entry.address.split("?")[0].split("/").pop() === `av${media.aid}`);
    const anchor = entries.findIndex(same);
    if (anchor >= 0) {
      for (let distance = 1; distance < entries.length; ++distance) {
        const next = anchor + distance * step;
        if (repeat !== cycle && (next < 0 || next >= entries.length)) break;
        const entry = entries[(next + entries.length) % entries.length];
        if (!same(entry)) return { address: entry.address };
      }
    }
  }
  if (repeat === cycle) {
    if (media.parts.length > 1) return { part: media.parts[step > 0 ? 0 : media.parts.length - 1] };
    if (!manual) return "replay";
  }
  if (!manual && repeat === related && !media.offline && !media.isSeason && !part.episodeId) return "related";
}

export function createPlaybackOrder(options: {
  playback: ReturnType<typeof createPlaybackSession>;
  media: () => Media | null;
  repeat: () => number;
  queue?: () => LibraryQueue | undefined;
  open: (address: string) => void;
  canLeave: () => boolean;
  filterKey: () => string;
  checks: AuthorChecks;
  recommendations: (bvid: string) => Promise<DiscoveryVideo[]>;
  allowRelated?: () => boolean;
}) {
  const { playback, media } = options;
  const currentQueue = () => {
    const queue = options.queue?.();
    if (queue?.current()) return queue;
  };
  // Explicit play-all starts a sequential queue without changing the saved mode.
  const repeat = () => {
    const mode = options.repeat();
    if (currentQueue()?.playAll?.() || (mode === related && options.allowRelated?.() === false)) return sequential;
    return mode;
  };
  const pending = signal(false);
  const error = signal("");
  let playing: number | undefined;
  let manualRead = false;
  let revision = 0;
  const cancel = () => {
    ++revision;
    manualRead = false;
    pending.set(false);
    error.set("");
  };
  const recommend = async (bvid: string, finish?: () => void) => {
    const owner = ++revision;
    const plan = playback.plan();
    const filter = options.filterKey();
    const current = () => owner === revision && plan === playback.plan() && !playback.resolving() &&
      !playback.failed() && repeat() === related && options.filterKey() === filter && options.canLeave();
    pending.set(true);
    try {
      const videos = await options.recommendations(bvid);
      for (const item of videos) {
        if (!current()) return;
        if (!item.bvid || item.bvid === bvid) continue;
        if (item.checkAuthors !== undefined && await options.checks.check(item.bvid, item.checkAuthors, current)) continue;
        if (current()) options.open(item.bvid);
        return;
      }
      if (current()) error.set("暂无可连播的推荐视频");
    } catch {
      if (current()) error.set("无法获取下一条推荐，已停止连播");
    } finally {
      if (owner === revision) {
        pending.set(false);
        if (error() && current()) finish?.();
      }
    }
  };
  const target = (step?: Step) => {
    const video = media();
    const part = playback.selected();
    return video && part && playback.plan() && !playback.resolving() && !playback.failed()
      ? playbackTarget(video, part, repeat(), step, options.queue?.()) : undefined;
  };
  const readNext = async (queue: LibraryQueue, step?: Step, replay?: () => void, finish?: () => void) => {
    if (!step && queue.error?.()) {
      error.set("播放列表加载失败，请重试");
      finish?.();
      return;
    }
    const owner = ++revision;
    const plan = playback.plan();
    const mode = repeat();
    const current = () => owner === revision && plan === playback.plan() && mode === repeat() &&
      options.queue?.() === queue && queue.current() && options.canLeave();
    manualRead = !!step;
    pending.set(true);
    try {
      await queue.load();
      if (!current()) return;
      const next = target(step);
      if (next && typeof next !== "string" && "more" in next) {
        error.set("未能加载下一条，请重试");
        finish?.();
      } else advance(step, replay, finish);
    } catch {
      if (current()) {
        error.set("播放列表加载失败，请重试");
        finish?.();
      }
    } finally {
      if (owner === revision) {
        if (!error()) manualRead = false;
        pending.set(false);
      }
    }
  };
  const advance = (step?: Step, replay?: () => void, finish?: () => void) => {
    cancel();
    const next = target(step);
    if (!next) return finish?.();
    if (next === "replay") return replay?.();
    if (typeof next !== "string" && "part" in next) {
      void playback.select(media()!, next.part, 0, true);
    } else if (options.canLeave()) {
      if (next === "related") void recommend(media()!.video.bvid, finish);
      else if ("more" in next) void readNext(next.more, step, replay, finish);
      else options.open(next.address);
    } else finish?.();
  };
  // Only accepted states reach this point. Paused restore at EOF, a failed
  // ticket and repeated EOF clock events must never initiate a new session.
  const observe = (state: PlayerState, replay: () => void, finish?: () => void) => {
    if (((!state.ended && !manualRead) || state.failed || !state.ready) && (pending() || error())) cancel();
    if (!state.ready || state.failed || media()?.live) {
      playing = undefined;
    } else if (state.ended) {
      const completed = playing === state.generation;
      playing = undefined;
      if (completed && !(manualRead && pending())) advance(undefined, replay, finish);
    } else if (state.playing) {
      playing = state.generation;
    }
  };
  const canStep = (step: Step) => {
    const next = target(step);
    return !pending() && !!next && typeof next !== "string" && ("part" in next || options.canLeave());
  };
  const selectRepeat = () => {
    cancel();
    currentQueue()?.playAll?.set(false);
  };
  const currentIndex = () => {
    const current = media();
    return currentQueue()?.videos().findIndex((item) => sameVideo(current, item.bvid)) ?? -1;
  };
  const choose = (queue: LibraryQueue, bvid: string) => {
    if (currentQueue() !== queue || !options.canLeave() || !queue.videos().some((item) => item.bvid === bvid)) return;
    cancel();
    if (!sameVideo(media(), bvid)) options.open(bvid);
  };
  const stop = () => {
    playing = undefined;
    cancel();
  };
  return { observe, cancel, stop, pending, error, currentQueue, currentIndex, repeat, selectRepeat, choose, canStep,
    step: (step: Step) => advance(step) };
}

export type PlaybackOrder = ReturnType<typeof createPlaybackOrder>;
