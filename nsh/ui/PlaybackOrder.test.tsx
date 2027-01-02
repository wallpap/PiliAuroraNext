import { expect, open, test } from "nsh/test";
import { createAuthorChecks } from "./DiscoveryList";
import { createPlaybackOrder, playbackTarget } from "./PlaybackOrder";
import { createPlaybackSession } from "./PlaybackSession";
import type { PlayerState } from "./Player";

const bvid = "BV1Kb411W75N";
const next = "BV1xx411c7mD";
const parts = [
  { cid: "11", number: 1, title: "上" },
  { cid: "22", number: 2, title: "下" },
];
const media = { video: { bvid, title: "第一集", author: "" }, parts, isSeason: false, selected: "11" };
const frame = (generation = 1, cid = "11", ended = false): PlayerState => ({
  generation, source: `${bvid}:${cid}`, ready: true, playing: !ended, ended, failed: false,
  positionMs: ended ? 60000 : 1000, durationMs: 60000, message: "",
});

test("watch later resumes a covered read, retries after duplicate pages and wraps after its final page", async () => {
  let finishPage!: (page: unknown) => void;
  const reads: number[] = [];
  const details: string[] = [];
  let tickets = 0;
  const app = await open("./App.tsx", { width: 360, height: 800, clock: {}, host: { handlers: {
    "profile.command": { revision: 1, accounts: ["1"], roles: ["1", null, null, null],
      roleRevisions: [1, 0, 0, 0], preferences: { playRepeat: 3 } },
    "vod.query": (data: unknown) => {
      const q = data as { action: string; page: number; input: string };
      if (q.action === "watchLater") {
        reads.push(q.page);
        if (q.page === 2) return new Promise((resolve) => { finishPage = resolve; });
        if (q.page < 7) return { items: [{ aid: "1", video: media.video }], hasMore: true };
        if (q.page === 7) return { items: [{ aid: "2", video: { ...media.video, bvid: next } }], hasMore: true };
        return { items: [], hasMore: false };
      }
      if (q.action === "detail") {
        details.push(q.input);
        return { ...media, parts: [parts[0]], video: { ...media.video, bvid: q.input } };
      }
      if (q.action === "media") return { ticket: ++tickets };
      return { items: [], hasMore: false };
    },
  } } });
  await app.press("label:我的");
  await app.press("label:稍后再看");
  await app.press("id:later-1");
  await app.waitFor("text:正在缓冲…");
  finishPage({ items: [{ aid: "1", video: media.video }], hasMore: true });
  await app.clock!.runFor(50);
  expect(reads).toEqual([1, 2]);
  await app.host.send("preview.player-state", frame());
  await app.press("label:更多播放选项");
  await app.press("label:播放顺序");
  expect(app.count("text:播放列表 · 1 / 1+")).toBe(1);
  await app.press("label:播放列表");
  expect(app.layout("id:playlist-panel")?.clipped).toBe(false);
  expect(app.accessibility("label:播放第 1 条 第一集")?.selected).toBe(true);
  await app.waitFor("label:加载失败，重试");
  expect(reads).toEqual([1, 2, 3, 4, 5, 6]);
  await app.press("label:加载失败，重试");
  await app.waitFor("label:播放第 2 条 第一集");
  expect(reads).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  await app.host.send("vod.back");
  expect(app.count("id:playlist-panel")).toBe(0);
  await app.press("label:更多播放选项");
  await app.press("label:播放顺序");
  await app.press("label:下一集");
  await app.waitFor("text:正在缓冲…");
  expect(details).toEqual([bvid, next]);
  await app.host.send("preview.player-state", { ...frame(2), source: next + ":11" });
  await app.host.send("preview.player-state", { ...frame(2, "11", true), source: next + ":11" });
  await app.waitFor("text:正在缓冲…");
  expect(details).toEqual([bvid, next, bvid]);
  await app.host.send("preview.player-state", frame(3));
  await app.setViewport(1280, 800);
  await app.press("label:播放顺序");
  await app.press("label:播放列表");
  await app.press("label:播放第 2 条 第一集");
  await app.waitFor("text:正在缓冲…");
  expect(details).toEqual([bvid, next, bvid, next]);
  await app.press("id:vod-back");
  await app.waitFor("id:later-2");
  expect(reads).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
});

test("Flutter order prefers parts before collection sections and only cycles at real boundaries", () => {
  const section = (id: string) => ({ title: id, entries: [{ address: id, bvid: id, cid: "11", title: id }] });
  const grouped = { ...media, collection: { title: "合集", sections: [section(bvid), section(next)] } };
  expect(playbackTarget(grouped, parts[0], 0)).toBe(undefined);
  expect(playbackTarget(grouped, parts[0], 2)).toBe("replay");
  expect(playbackTarget(grouped, parts[0], 4)).toEqual({ part: parts[1] });
  expect(playbackTarget(grouped, parts[1], 4)).toEqual({ address: next });
  expect(playbackTarget(grouped, parts[0], 3, -1)).toEqual({ address: next });
  expect(playbackTarget(media, parts[1], 1)).toBe(undefined);
  expect(playbackTarget(media, parts[1], 3)).toEqual({ part: parts[0] });
  expect(playbackTarget(media, parts[1], 4)).toBe("related");
  expect(playbackTarget({ ...media, isSeason: true }, parts[1], 4)).toBe(undefined);
  expect(playbackTarget({ ...media, offline: "item" }, parts[1], 4)).toBe(undefined);
  expect(playbackTarget({ ...media, live: { id: "1", status: 1 } }, parts[0], 2)).toBe(undefined);
  expect(playbackTarget({ ...media, parts: [parts[0]] }, parts[0], 3)).toBe("replay");
});

test("only a played ticket can complete once, replay in place or start the adjacent part unpaused", async () => {
  let mode = 2, tickets = 0, replays = 0, completions = 0;
  const playback = createPlaybackSession(() => null, async () => ({ ticket: ++tickets }));
  const order = createPlaybackOrder({
    playback, repeat: () => mode, media: () => media, checks: createAuthorChecks(), recommendations: async () => [],
    filterKey: () => "", canLeave: () => true, open: () => { throw new Error("unexpected navigation"); },
  });
  const send = (sample: PlayerState) => {
    if (playback.observe(sample)) order.observe(sample, () => ++replays, () => ++completions);
  };
  await playback.select(media, parts[0], 0, false);
  send(frame(1, "11", true));
  expect(replays).toBe(0);
  send(frame());
  send(frame(2, "11", true));
  send(frame(1, "22", true));
  send(frame(1, "11", true));
  send(frame(1, "11", true));
  expect(replays).toBe(1);
  expect(tickets).toBe(1);
  mode = 1;
  send(frame());
  send(frame(1, "11", true));
  send(frame(1, "11", true));
  await Promise.resolve();
  expect(playback.plan()).toMatchObject({ ticket: 2, autoplay: true, positionMs: 0 });
  expect(playback.selected()).toEqual(parts[1]);
  expect(completions).toBe(0);
  send(frame(2, "22"));
  send(frame(2, "22", true));
  send(frame(2, "22", true));
  expect(completions).toBe(1);
  expect(tickets).toBe(2);
  playback.close();
});

test("phone order controls persist one index and manual steps, automatic steps and stale frames share the active part", async () => {
  let revision = 2, playRepeat = 0;
  const edits: unknown[] = [], reads: string[] = [];
  const app = await open("./App.tsx", { width: 320, height: 900, host: {
    params: { startVideo: bvid }, handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; revision: number; preferences: { playRepeat: number } };
        if (q.action === "setPreferences") {
          edits.push([q.revision, q.preferences]);
          playRepeat = q.preferences.playRepeat;
          ++revision;
        }
        return { revision, accounts: [], roles: [], roleRevisions: [], preferences: { playRepeat, autoplay: false } };
      },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; cid: string };
        if (q.action === "detail") return media;
        if (q.action === "media") return { ticket: reads.push(q.cid) };
        return { items: [], hasMore: false };
      },
    },
  } });
  const send = (sample: PlayerState) => app.host.send("preview.player-state", sample);
  const menu = async () => {
    await app.press("label:更多播放选项");
    await app.press("label:播放顺序");
  };
  await app.waitFor("text:正在缓冲…");
  await send(frame());
  await menu();
  expect(app.accessibility("label:播完暂停")?.selected).toBe(true);
  expect(app.enabled("label:上一集")).toBe(false);
  expect(app.layout("label:列表循环")?.clipped).toBe(false);
  await app.press("label:列表循环");
  expect(edits).toEqual([[2, { playRepeat: 3 }]]);
  await send(frame(1, "11", true));
  await send(frame(1, "11", true));
  await send(frame(2, "22"));
  await send(frame(2, "22", true));
  await send(frame(3, "11"));
  await menu();
  expect(app.accessibility("label:列表循环")?.selected).toBe(true);
  await app.press("label:上一集");
  expect(reads).toEqual(["11", "22", "11", "22"]);
});

test("a failed queue waits for an explicit next step even when playback ends", async () => {
  let reads = 0, finished = 0;
  const opened: string[] = [];
  const videos = [media.video];
  const queue = {
    title: "收藏夹", videos: () => videos, current: () => true, hasMore: () => !reads,
    error: () => reads ? "" : "中断",
    async load() { ++reads; videos.push({ ...media.video, bvid: next }); },
  };
  const playback = createPlaybackSession(() => null, async () => ({ ticket: 1 }));
  const order = createPlaybackOrder({
    playback, repeat: () => 3, media: () => media, checks: createAuthorChecks(), queue: () => queue,
    filterKey: () => "", canLeave: () => true, open: (address) => opened.push(address), recommendations: async () => [],
  });
  await playback.select(media, parts[1]);
  order.observe(frame(1, "22"), () => {});
  order.observe(frame(1, "22", true), () => {}, () => { ++finished; });
  expect(finished).toBe(1);
  expect(reads).toBe(0);
  expect(order.canStep(1)).toBe(true);
  order.step(1);
  await Promise.resolve();
  expect(reads).toBe(1);
  expect(opened).toEqual([next]);
  playback.close();
});

test("manual playlist reads survive playing frames but lose navigation rights on cancel, reload or handoff", async () => {
  let tickets = 0;
  let valid = true;
  let release!: () => void;
  const opened: string[] = [];
  const videos = [media.video];
  const queue = {
    title: "收藏夹", videos: () => videos, current: () => valid, hasMore: () => true,
    load: () => new Promise<void>((resolve) => { release = resolve; }),
  };
  const playback = createPlaybackSession(() => null, async () => ({ ticket: ++tickets }));
  const order = createPlaybackOrder({
    playback, repeat: () => 1, media: () => media, checks: createAuthorChecks(), queue: () => queue,
    filterKey: () => "", canLeave: () => true, open: (address) => opened.push(address), recommendations: async () => [],
  });
  await playback.select(media, parts[1]);
  for (const reason of ["cancel", "reload", "handoff", "ok"]) {
    valid = true;
    videos.length = 1;
    order.step(1);
    order.observe(frame(tickets, "22"), () => {});
    expect(order.pending()).toBe(true);
    if (reason === "cancel") order.cancel();
    if (reason === "reload") valid = false;
    if (reason === "handoff") await playback.handoff();
    videos.push({ ...media.video, bvid: next });
    release();
    await Promise.resolve();
    expect(order.pending()).toBe(false);
    expect(opened).toEqual(reason === "ok" ? [next] : []);
  }
  playback.close();
});

test("pending recommendations cannot take over a replay, changed preferences or a new media ticket", async () => {
  let filter = "0", tickets = 0, allow = true, requests = 0;
  let release!: () => void;
  const opened: string[] = [];
  const playback = createPlaybackSession(() => null, async () => ({ ticket: ++tickets }));
  const order = createPlaybackOrder({
    playback, repeat: () => 4, media: () => media, checks: createAuthorChecks(),
    filterKey: () => filter, canLeave: () => true, open: (address) => opened.push(address),
    allowRelated: () => allow,
    recommendations: () => new Promise((resolve) => {
      requests++;
      release = () => resolve([{ bvid: next, title: "", author: "", cover: null }]);
    }),
  });
  const send = (sample: PlayerState) => {
    if (playback.observe(sample)) order.observe(sample, () => {});
  };
  await playback.select(media, parts[1]);
  for (const reason of ["cancel", "replay", "filter", "preference", "ticket"]) {
    allow = true;
    send(frame(1, "22"));
    send(frame(1, "22", true));
    expect(order.pending()).toBe(true);
    if (reason === "cancel") order.cancel();
    if (reason === "replay") send(frame(1, "22"));
    if (reason === "filter") filter = "1";
    if (reason === "preference") allow = false;
    if (reason === "ticket") await playback.select(media, parts[0]);
    release();
    await Promise.resolve();
    expect(order.pending()).toBe(false);
    if (!allow) {
      const before = requests;
      send(frame(1, "22"));
      send(frame(1, "22", true));
      expect(requests).toBe(before);
      expect(order.error()).toBe("");
    }
  }
  expect(opened).toEqual([]);
  playback.close();
});

test("recommended autoplay checks coauthors and keeps fullscreen across videos", async () => {
  const details: string[] = [], checked: string[] = [];
  let plans = 0;
  const app = await open("./App.tsx", { width: 854, height: 480, clock: {}, host: {
    params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [1, 0, 0, 0], preferences: { playRepeat: 4 } },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; input: string; bvid: string; roleRevision: number };
        if (q.action === "detail") {
          details.push(q.input);
          return { ...media, video: { ...media.video, bvid: q.input }, parts: [parts[0]] };
        }
        if (q.action === "media") return { ticket: ++plans };
        if (q.action === "related") return [{ bvid }, { bvid: "blocked", checkAuthors: 1 }, { bvid: next, checkAuthors: 1 }];
        if (q.action === "checkAuthors") {
          checked.push(`${q.bvid}:${q.roleRevision}`);
          return q.bvid === "blocked";
        }
        return { items: [], hasMore: false };
      },
    },
  } });
  const send = (sample: PlayerState) => app.host.send("preview.player-state", sample);
  await app.waitFor("text:正在缓冲…");
  await send(frame());
  await app.press("label:全屏播放");
  await send(frame(1, "11", true));
  await app.clock!.runFor(50);
  expect(checked).toEqual(["blocked:1", `${next}:1`]);
  expect(details).toEqual([bvid, next]);
  expect(plans).toBe(2);
  expect(app.count("id:fullscreen-surface")).toBe(1);
});
