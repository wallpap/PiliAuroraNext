import { signal } from "nsh";
import type { AuthorChecks, DiscoveryVideo } from "./DiscoveryList";
import { partKey, type Part, type PlaybackDetail, type createPlaybackSession } from "./PlaybackSession";
import type { PlayerState } from "./Player";
import type { Collection } from "./VideoCollection";

// Order is part of the Flutter video.playRepeat backup format.
export const repeatLabels = ["播完暂停", "顺序播放", "单个循环", "列表循环", "自动连播"];
const pause = 0, single = 2, cycle = 3, related = 4;
type Media = PlaybackDetail & { aid?: string | null; parts: Part[]; collection?: Collection; isSeason: boolean };
type Step = -1 | 1;
type Target = { part: Part } | { address: string } | "replay" | "related";

export function playbackTarget(media: Media, part: Part, repeat: number, manual?: Step): Target | undefined {
  if (media.live || (!manual && repeat === pause)) return;
  if (!manual && repeat === single) return "replay";
  const step = manual ?? 1;
  const index = media.parts.findIndex((item) => partKey(item) === partKey(part));
  if (index < 0) return;
  const adjacent = media.parts[index + step];
  if (adjacent) return { part: adjacent };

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
  open: (address: string) => void;
  canLeave: () => boolean;
  filterKey: () => string;
  checks: AuthorChecks;
  recommendations: (bvid: string) => Promise<DiscoveryVideo[]>;
}) {
  const { playback, media, repeat } = options;
  const pending = signal(false);
  const error = signal("");
  let playing: number | undefined;
  let revision = 0;
  const cancel = () => {
    ++revision;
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
      ? playbackTarget(video, part, repeat(), step) : undefined;
  };
  const advance = (step?: Step, replay?: () => void, finish?: () => void) => {
    cancel();
    const next = target(step);
    if (!next) return finish?.();
    if (next === "replay") return replay?.();
    if (next !== "related" && "part" in next) {
      void playback.select(media()!, next.part, 0, true);
    } else if (options.canLeave()) {
      if (next === "related") void recommend(media()!.video.bvid, finish);
      else options.open(next.address);
    } else finish?.();
  };
  // Only accepted states reach this point. Paused restore at EOF, a failed
  // ticket and repeated EOF clock events must never initiate a new session.
  const observe = (state: PlayerState, replay: () => void, finish?: () => void) => {
    if ((!state.ended || state.failed || !state.ready) && (pending() || error())) cancel();
    if (!state.ready || state.failed || media()?.live) {
      playing = undefined;
    } else if (state.ended) {
      const completed = playing === state.generation;
      playing = undefined;
      if (completed) advance(undefined, replay, finish);
    } else if (state.playing) {
      playing = state.generation;
    }
  };
  const canStep = (step: Step) => {
    const next = target(step);
    return !!next && typeof next !== "string" && ("part" in next || options.canLeave());
  };
  const stop = () => {
    playing = undefined;
    cancel();
  };
  return { observe, cancel, stop, pending, error, canStep, step: (step: Step) => advance(step) };
}

export type PlaybackOrder = ReturnType<typeof createPlaybackOrder>;
