import { expect, open, test } from "nsh/test";
import { createPlaybackSession } from "./PlaybackSession";
import { createSleepTimer } from "./SleepTimer";
import type { PlayerState } from "./Player";

const bvid = "BV1Kb411W75N";
const parts = [
  { cid: "11", number: 1, title: "开头" },
  { cid: "22", number: 2, title: "结尾" },
];
const frame: PlayerState = {
  generation: 1, source: `${bvid}:11`, ready: true, playing: true, failed: false,
  positionMs: 5100, durationMs: 60000, message: "",
};

const video = { video: { bvid, title: "测试" } };

test("sleep follows a part change, rejects late frames and stops only once after acknowledgement", async () => {
  let now = 0, ticket = 0, stops = 0;
  const playback = createPlaybackSession(() => null, async () => ({ ticket: ++ticket }));
  const sleep = createSleepTimer(playback, () => {}, () => now);
  const send = (state: PlayerState) => playback.observe(state) && sleep.observe(state, () => { ++stops; });
  await playback.select(video, parts[0]);
  send(frame);
  sleep.start(15);
  now = 60000;
  sleep.tick();
  expect(sleep.remaining()).toBe(840);
  sleep.unbind();
  await playback.select(video, parts[1]);
  const second = { ...frame, generation: 2, source: bvid + ":22" };
  send(second);
  now = 900000;
  send(frame);
  expect(stops).toBe(0);
  sleep.tick();
  expect(stops).toBe(1);
  send({ ...second, playing: false });
  send(second);
  expect(stops).toBe(1);
  sleep.start(15);
  sleep.cancel();
  now += 900000;
  sleep.tick();
  expect(stops).toBe(1);
  playback.close();
});

test("sleep consumes the bound EOF, drops a wait on handoff and never waits on live", async () => {
  let now = 0, ticket = 0, stops = 0;
  const playback = createPlaybackSession(() => null, async () => ({ ticket: ++ticket }));
  const sleep = createSleepTimer(playback, () => {}, () => now);
  const send = (state: PlayerState) => playback.observe(state) && sleep.observe(state, () => { ++stops; });
  sleep.finish.set(true);
  await playback.select(video, parts[0]);
  const expire = () => { sleep.start(15); now += 900000; sleep.tick(); };
  send(frame);
  expire();
  expect(sleep.waiting()).toBe(true);
  expect(send({ ...frame, playing: false, ended: true })).toBe(true);
  expect(sleep.active()).toBe(false);
  send(frame);
  expire();
  sleep.unbind();
  expect(sleep.active()).toBe(false);
  await playback.select({ ...video, live: { id: "1", status: 1 } }, parts[0]);
  send({ ...frame, generation: 2 });
  expire();
  expect(stops).toBe(1);
  await playback.handoff();
  expect(playback.plan()?.autoplay).toBe(false);
  playback.close();
});

test("sleep follows play intent through startup and rebuffering, including a state received at expiry", async () => {
  let now = 0, stops = 0;
  const playback = createPlaybackSession(() => null, async () => ({ ticket: 1 }));
  const sleep = createSleepTimer(playback, () => {}, () => now);
  const send = (state: PlayerState) => playback.observe(state) && sleep.observe(state, () => { ++stops; });
  const buffer = { ...frame, playing: false, playWhenReady: true };
  const paused = { ...buffer, playWhenReady: false };
  const expire = () => { sleep.start(15); now += 900000; };
  await playback.select(video, parts[0]);
  sleep.finish.set(true);
  send({ ...buffer, ready: false, playWhenReady: false });
  expire();
  sleep.tick();
  expect(sleep.waiting()).toBe(true);
  send(frame);
  expect(stops).toBe(0);
  send(buffer);
  expire();
  sleep.tick();
  expect(sleep.waiting()).toBe(true);
  expect(stops).toBe(0);
  expect(send({ ...paused, ended: true })).toBe(true);
  send(frame);
  expire();
  send(paused);
  expect(sleep.active()).toBe(false);
  expire();
  send(buffer);
  expect(sleep.waiting()).toBe(true);
  sleep.finish.set(false);
  expire();
  send(buffer);
  expect(stops).toBe(1);
  send(paused);
  send(frame);
  expect(stops).toBe(1);
  playback.close();
});

test("quality changes follow confirmed playback during the lookup and survive a failed replacement", async () => {
  let accept!: (ticket: { ticket: number; quality: number }) => void;
  const playback = createPlaybackSession(() => null, async (query) => {
    if (query.action !== "media") throw new Error("unexpected source");
    if (query.quality === 80) return new Promise((resolve) => { accept = resolve; });
    if (query.quality === 32) throw new Error("切换失败");
    return { ticket: 1, quality: 64 };
  });
  await playback.select(video, parts[0]);
  playback.observe(frame);
  playback.speed.set(1.5);
  playback.volume.set(60);
  await playback.changeQuality(32);
  expect(playback.qualityError()).toBe("切换失败");
  expect(playback.plan()?.ticket).toBe(1);
  expect(playback.failed()).toBe(false);
  const switching = playback.changeQuality(80);
  playback.observe({ ...frame, positionMs: 7500, playing: false });
  accept({ ticket: 2, quality: 80 });
  await switching;
  expect(playback.plan()).toMatchObject({ ticket: 2, quality: 80, speed: 1.5, volume: 60,
    positionMs: 7500, autoplay: false });
  expect(playback.observe({ ...frame, ended: true })).toBe(false);
  expect(playback.qualityError()).toBe("");
});

test("a quality that never presents a frame rolls back once to the confirmed source", async () => {
  const requests: [number, number][] = [];
  const playback = createPlaybackSession(() => null, async (q) => {
    if (q.action !== "media") throw new Error("unexpected media");
    const quality = q.quality ?? 64;
    return { ticket: requests.push([quality, q.line]), quality };
  });
  await playback.select(video, parts[0]);
  playback.observe({ ...frame, playing: false, positionMs: 8000 });
  await playback.changeQuality(80);
  playback.observe({ ...frame, generation: 2, ready: false, positionMs: 0, playing: false });
  const fail = (generation: number) => playback.observe({ ...frame, generation, playing: false, ready: false,
    positionMs: 0, failed: true, message: "解码失败" });
  fail(2);
  await Promise.resolve();
  expect(playback.plan()).toMatchObject({ ticket: 3, quality: 64, autoplay: false, positionMs: 8000 });
  expect(fail(2)).toBe(false);
  fail(3);
  expect(playback.failed()).toBe(true);
  expect(requests).toEqual([[64, 0], [80, 0], [64, 0]]);
  await playback.retry();
  playback.observe({ ...frame, generation: 4 });
  await playback.changeQuality(80);
  playback.observe({ ...frame, generation: 5 });
  fail(5);
  expect(playback.plan()?.ticket).toBe(5);
  expect(playback.failed()).toBe(true);
});

test("failing to resolve a new quality's backup still restores the working quality and line", async () => {
  const requests: [number, number][] = [];
  const playback = createPlaybackSession(() => null, async (q) => {
    if (q.action !== "media") throw new Error("unexpected media");
    const quality = q.quality ?? 64;
    const ticket = requests.push([quality, q.line]);
    if (quality === 80 && q.line === 1) throw new Error("备用线路暂不可用");
    return { ticket, quality, line: q.line };
  });
  const failure = { ...frame, ready: false, playing: false, failed: true, message: "连接中断" };
  await playback.select(video, parts[0]);
  playback.observe(failure);
  await Promise.resolve();
  playback.observe({ ...frame, generation: 2 });
  await playback.changeQuality(80);
  playback.observe({ ...failure, generation: 3 });
  await Promise.resolve();
  await Promise.resolve();
  expect(requests).toEqual([[64, 0], [64, 1], [80, 0], [80, 1], [64, 1]]);
  expect(playback.plan()).toMatchObject({ ticket: 5, quality: 64, autoplay: true, positionMs: 5100 });
  expect(playback.failed()).toBe(false);
});

test("completion during a quality lookup lets playback order advance and revokes the late replacement", async () => {
  let resolve!: () => void;
  const playback = createPlaybackSession(() => null, async (q) => {
    if (q.action === "media" && q.quality === 80) {
      return new Promise((accept) => { resolve = () => accept({ ticket: 2, quality: 80 }); });
    }
    return { ticket: 1, quality: 64 };
  });
  await playback.select(video, parts[0]);
  playback.observe(frame);
  const pending = playback.changeQuality(80);
  playback.observe({ ...frame, ended: true, playing: false, positionMs: 60000 });
  expect(playback.resolving()).toBe(false);
  resolve();
  await pending;
  expect(playback.plan()?.ticket).toBe(1);
  expect(playback.status()).toBe("");
});

test("a rejected lookup still recovers a stream that failed while switching quality", async () => {
  let reject!: (error: Error) => void;
  const requests: [number, number][] = [];
  const playback = createPlaybackSession(() => null, async (q) => {
    if (q.action !== "media") throw new Error("unexpected media");
    const quality = q.quality ?? 64;
    const ticket = requests.push([quality, q.line]);
    if (quality === 80) return new Promise((_, fail) => { reject = fail; });
    return { ticket, quality, line: q.line };
  });
  await playback.select(video, parts[0]);
  playback.observe(frame);
  const pending = playback.changeQuality(80);
  playback.observe({ ...frame, ready: false, playing: false, failed: true, message: "播放中断" });
  reject(new Error("画质不可用"));
  await pending;
  expect(requests).toEqual([[64, 0], [80, 0], [64, 1]]);
  expect(playback.plan()).toMatchObject({ ticket: 3, quality: 64, autoplay: true, positionMs: 5100 });
  expect(playback.qualityError()).toBe("");
  expect(playback.failed()).toBe(false);
});

test("the quality menu returns to the working stream if the replacement fails before its first picture", async () => {
  const requests: number[] = [];
  const app = await open("./App.tsx", { width: 380, height: 820, clock: {}, host: {
    params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; quality?: number };
        if (q.action === "detail") return { ...video, parts, selected: "11" };
        if (q.action === "media") {
          const quality = q.quality ?? 64;
          if (quality === 32) throw new Error("画质暂不可用");
          return { ticket: requests.push(quality), quality, qualities: [32, 64, 80] };
        }
        return { items: [], hasMore: false };
      },
    },
  } });
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", frame);
  await app.press("label:更多播放选项");
  await app.press("label:选择画质");
  await app.press("label:1080P");
  await app.host.send("preview.player-state", { ...frame, generation: 2, ready: false, playing: false,
    failed: true, message: "播放失败" });
  await app.host.send("preview.player-state", { ...frame, generation: 3 });
  expect(requests).toEqual([64, 80, 64]);
  expect(app.count("label:重试播放")).toBe(0);
  expect(app.enabled("label:暂停视频")).toBe(true);
  await app.press("label:更多播放选项");
  await app.press("label:选择画质");
  expect(app.accessibility("label:720P")?.selected).toBe(true);
  await app.press("label:480P");
  await app.waitFor("text:画质暂不可用");
  await app.clock!.runFor(3100);
  expect(app.count("text:画质暂不可用")).toBe(0);
  expect(app.count("label:重试播放")).toBe(0);
  expect(requests).toEqual([64, 80, 64]);
});

test("DASH recovery keeps the last confirmed position, pause and quality, and only retries once", async () => {
  const requests: [number, number | undefined][] = [];
  const playback = createPlaybackSession(() => null, async (q) => {
    if (q.action !== "media") throw new Error("unexpected media");
    return { ticket: requests.push([q.line, q.quality]), line: q.line % 2, quality: q.quality ?? 64 };
  });
  const fail = (generation: number) => playback.observe({ ...frame, generation, ready: false, playing: false,
    positionMs: 0, failed: true, message: "播放失败" });
  await playback.select(video, parts[0]);
  playback.speed.set(1.5);
  playback.volume.set(45);
  playback.observe({ ...frame, playing: false, positionMs: 12999 });
  expect(fail(1)).toBe(true);
  expect(fail(1)).toBe(false);
  await Promise.resolve();
  expect(playback.plan()).toMatchObject({ ticket: 2, quality: 64, autoplay: false,
    positionMs: 12999, speed: 1.5, volume: 45 });
  expect(playback.failed()).toBe(false);
  await playback.handoff();
  expect(fail(3)).toBe(true);
  expect(playback.failed()).toBe(true);
  await playback.retry();
  playback.observe({ ...frame, generation: 4, playing: false, playWhenReady: true });
  await playback.changeQuality(80);
  expect(fail(5)).toBe(true);
  await Promise.resolve();
  expect(playback.plan()).toMatchObject({ ticket: 6, quality: 80, autoplay: true, positionMs: 5100 });
  expect(requests).toEqual([[0, undefined], [1, 64], [1, 64], [2, 64], [0, 80], [1, 80]]);
});

test("a late episode mirror cannot replace another part and a single line still offers manual retry", async () => {
  let release!: () => void;
  const playback = createPlaybackSession(() => null, async (q) => {
    if (q.action === "episodeMedia" && q.id === "123" && q.cid === "11") {
      if (!q.line) return { ticket: 1, quality: 80, line: 0 };
      return new Promise((resolve) => { release = () => resolve({ ticket: 3, quality: 80, line: 1 }); });
    }
    return { ticket: 2, quality: 64 };
  });
  const failure = { ...frame, ready: false, playing: false, failed: true, message: "播放中断" };
  await playback.select(video, { ...parts[0], episodeId: "123" });
  playback.observe({ ...failure, source: "ep123:11" });
  expect(playback.status()).toBe("正在尝试备用线路…");
  await playback.select(video, parts[1]);
  release();
  await Promise.resolve();
  await Promise.resolve();
  expect(playback.plan()?.ticket).toBe(2);
  playback.observe({ ...failure, generation: 2, source: bvid + ":22" });
  expect(playback.failed()).toBe(true);
  expect(playback.resolving()).toBe(false);
  expect(playback.status()).toBe("播放中断");
});

test("startup and mid-stream stalls use separate deadlines and leave an exhausted line for manual retry", async () => {
  const lines: number[] = [];
  const reports: number[] = [];
  const app = await open("./App.tsx", { width: 380, height: 820, clock: {}, host: {
    params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: [null, "1", null, null],
        roleRevisions: [0, 1, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; line: number; seconds: number };
        if (q.action === "detail") return { ...video, parts, selected: "11" };
        if (q.action === "media") return { ticket: lines.push(q.line), line: q.line, quality: 64 };
        if (q.action === "report") reports.push(q.seconds);
        return { items: [], hasMore: false };
      },
    },
  } });
  const send = (sample: Partial<PlayerState>) => app.host.send("preview.player-state", { ...frame, ...sample });
  const buffering = { playing: false, playWhenReady: true, buffering: true };
  await app.waitFor("text:正在缓冲…");
  await send(buffering);
  expect(app.shows("text:正在缓冲…")).toBe(true);
  expect(app.enabled("label:暂停视频")).toBe(true);
  await app.clock!.runFor(14900);
  await send(buffering);
  expect(lines).toEqual([0]);
  await app.clock!.runFor(200);
  expect(lines).toEqual([0, 1]);
  expect(reports).toEqual([]);
  await send({ generation: 2 });
  await app.clock!.runFor(14000);
  await send({ generation: 2, positionMs: 12000 });
  await send({ generation: 2, ...buffering, positionMs: 12000 });
  expect(reports).toEqual([5]);
  await app.clock!.runFor(29900);
  expect(app.count("label:重试播放")).toBe(0);
  await app.clock!.runFor(200);
  await send({ generation: 2, positionMs: 14000 });
  expect(app.count("label:重试播放")).toBe(1);
  expect(lines).toEqual([0, 1]);
  await app.press("label:重试播放");
  expect(lines).toEqual([0, 1, 2]);
});

test("pause, audio suppression, a new part and back cancel stall recovery even on a single URL", async () => {
  const reads: string[] = [];
  const app = await open("./App.tsx", { width: 380, height: 820, clock: {}, host: {
    params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; cid: string };
        if (q.action === "detail") return { ...video, parts, selected: "11" };
        if (q.action === "media") return { ticket: reads.push(q.cid), quality: 64 };
        return { items: [], hasMore: false };
      },
    },
  } });
  const send = (sample: Partial<PlayerState>) => app.host.send("preview.player-state", { ...frame, ...sample });
  await app.waitFor("text:正在缓冲…");
  await send({});
  await send({ playing: false, playWhenReady: false, buffering: true });
  await app.clock!.runFor(31000);
  expect(app.count("text:正在缓冲…")).toBe(0);
  await send({ playing: false, playWhenReady: true, buffering: false });
  await app.clock!.runFor(31000);
  expect(reads).toEqual(["11"]);
  await send({});
  await app.press("id:vod-part-2");
  await send({});
  await app.clock!.runFor(31000);
  expect(reads).toEqual(["11", "22"]);
  await send({ generation: 2, source: bvid + ":22" });
  await app.clock!.runFor(15100);
  expect(reads).toEqual(["11", "22", "22"]);
  await send({ generation: 3, source: bvid + ":22" });
  await app.press("id:vod-back");
  await app.clock!.runFor(31000);
  expect(reads).toEqual(["11", "22", "22"]);
});

test("replacement and close revoke pending media and reject a late error with no source", async () => {
  let release!: (ticket: { ticket: number }) => void;
  const playback = createPlaybackSession(() => null, async (query) => {
    if (query.action === "media" && query.cid === "22") return { ticket: 2 };
    return new Promise((resolve) => { release = resolve; });
  });
  const pending = playback.select(video, parts[0]);
  await playback.select(video, parts[1]);
  release({ ticket: 1 });
  await pending;
  expect(playback.plan()?.ticket).toBe(2);
  expect(playback.observe({ ...frame, ready: false, failed: true, source: "" })).toBe(false);
  expect(playback.observe({ ...frame, generation: 2, ready: false, failed: true, source: "" })).toBe(true);
  const leaving = playback.select(video, parts[0]);
  playback.close();
  release({ ticket: 3 });
  await leaving;
  expect(playback.plan()).toBeUndefined();
  expect(playback.selected()).toBeUndefined();
  expect(playback.resolving()).toBe(false);
});

test("an offline retry reads its saved position once and handoff prefers the confirmed position, including zero", async () => {
  let attempt = 0;
  const playback = createPlaybackSession(() => null, async () => {
    if (++attempt === 1) throw new Error("读取失败");
    return { ticket: attempt, resumeMs: 5432 };
  });
  const offline = { ...video, offline: "item" };
  await playback.select(offline, parts[0]);
  await playback.retry();
  expect(playback.plan()?.positionMs).toBe(5432);
  expect(playback.positionMs()).toBe(5432);
  playback.observe({ ...frame, generation: 2, playing: false, positionMs: 0 });
  expect(playback.positionMs()).toBe(0);
  await playback.handoff();
  expect(playback.plan()).toMatchObject({ ticket: 3, positionMs: 0, autoplay: false });
  await playback.select(offline, parts[0], 0, false);
  expect(playback.plan()?.positionMs).toBe(0);
});

test("live handoff respects a user pause and discards the raw stream position", async () => {
  let ticket = 0;
  const playback = createPlaybackSession(() => null, async () => ({ ticket: ++ticket }));
  await playback.select({ ...video, live: { id: "11", status: 1 } }, parts[0], 9000);
  expect(playback.plan()?.positionMs).toBe(0);
  playback.observe({ ...frame, playing: false });
  await playback.handoff();
  expect(playback.plan()).toMatchObject({ ticket: 2, positionMs: 0, autoplay: false });
  playback.observe({ ...frame, generation: 2, playing: false, playWhenReady: true });
  await playback.handoff();
  expect(playback.plan()).toMatchObject({ ticket: 3, positionMs: 0, autoplay: true });
});

test("room chat is opt-in, allows an immediate retry and stops polling when collapsed", async () => {
  let reads = 0;
  const app = await open("./App.tsx", {
    width: 380, height: 850, clock: {},
    host: { params: { startVideo: "live11" }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; room: string };
        if (q.action === "detail") return { video: { bvid: "live11", title: "直播" },
          live: { id: "11", status: 1 }, parts: [parts[0]], selected: "11" };
        if (q.action === "liveMedia") return { ticket: 1, line: 0 };
        if (q.action === "liveChat") {
          expect(q.room).toBe("11");
          if (++reads === 1) throw new Error("读取失败");
          return [{ user: "甲", message: `发言${reads}` }];
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.waitFor("text:直播中");
  expect(app.count("text:房间号 11")).toBe(1);
  expect(reads).toBe(0);
  await app.press("label:近期弹幕");
  await app.waitFor("text:读取失败");
  await app.press("label:刷新近期弹幕");
  await app.waitFor("text:发言2");
  await app.clock!.runFor(12100);
  await app.waitFor("text:发言3");
  expect(app.count("text:发言2")).toBe(0);
  await app.press("label:收起近期弹幕");
  await app.clock!.runFor(13000);
  expect(reads).toBe(3);
});

test("manual live lines preserve pause on lookup failure and handoff and ignore late responses", async () => {
  const lines: number[] = [];
  let release!: () => void;
  const playback = createPlaybackSession(() => null, async q => {
    if (q.action !== "liveMedia") throw new Error("expected live media");
    const ticket = lines.push(q.line);
    if (ticket === 2) throw new Error("线路暂不可用");
    if (ticket === 5) await new Promise<void>(resolve => { release = resolve; });
    return { ticket, line: q.line, lineQualities: [150, 80, null] };
  });
  await playback.select({ ...video, live: { id: "11", status: 1 } }, parts[0]);
  playback.observe({ ...frame, playing: false });
  await playback.changeQuality(150);
  await playback.changeLiveLine(0);
  await playback.changeLiveLine(3);
  await playback.changeLiveLine(2);
  expect(playback.plan()?.ticket).toBe(1);
  expect(playback.failed()).toBe(false);
  expect(playback.qualityError()).toBe("线路暂不可用");
  await playback.changeLiveLine(1);
  expect(playback.plan()).toMatchObject({ ticket: 3, positionMs: 0, autoplay: false });
  expect(playback.liveLines()?.selected).toBe(1);
  await playback.handoff();
  expect(playback.plan()).toMatchObject({ ticket: 4, positionMs: 0, autoplay: false });
  const late = playback.changeLiveLine(2);
  await playback.changeLiveLine(0);
  playback.close();
  release();
  await late;
  expect(lines).toEqual([0, 2, 1, 1, 2]);
  expect(playback.plan()).toBe(undefined);
  expect(playback.liveLines()).toBe(undefined);
});

test("live line selection rejects a wrapped route and survives the old stream ending during lookup", async () => {
  let ticket = 0;
  let release!: () => void;
  const playback = createPlaybackSession(() => null, async q => {
    if (q.action !== "liveMedia") throw new Error("expected live media");
    const lineQualities = ++ticket === 1 ? [150, 150, 150] : [150, 150];
    if (ticket === 3) await new Promise<void>(resolve => { release = resolve; });
    return { ticket, line: q.line % lineQualities.length, lineQualities };
  });
  await playback.select({ ...video, live: { id: "11", status: 1 } }, parts[0]);
  await playback.changeLiveLine(2);
  expect(playback.liveLines()).toEqual({ selected: 0, qualities: [150, 150] });
  expect(playback.plan()?.ticket).toBe(1);
  const pending = playback.changeLiveLine(1);
  playback.observe({ ...frame, ended: true, playing: false });
  release();
  await pending;
  expect(playback.plan()).toMatchObject({ ticket: 3, autoplay: true });
  expect(playback.liveLines()?.selected).toBe(1);
  expect(playback.failed()).toBe(false);
  playback.close();
});

test("live line menu switches during playback and failure, supersedes reconnect and stops on back", async () => {
  const lines: number[] = [];
  const app = await open("./App.tsx", {
    width: 380, height: 850, clock: {},
    host: { params: { startVideo: "live11" }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; line: number };
        if (q.action === "detail") return { video: { bvid: "live11", title: "直播" },
          live: { id: "11" }, parts: [parts[0]], selected: "11" };
        if (q.action === "liveMedia") return { ticket: lines.push(q.line), line: q.line % 3, lineQualities: [150, 80, null] };
        return { items: [], hasMore: false };
      },
    } },
  });
  const send = (generation: number, ended = false) => app.host.send("preview.player-state", {
    ...frame, generation, source: "live11:11", playing: !ended, ended,
  });
  await app.waitFor("label:播放线路");
  await send(1);
  await app.press("label:播放线路");
  expect(app.accessibility("label:线路 1")?.selected).toBe(true);
  expect(app.count("text:线路 2 · 流畅 · FLV · H.264")).toBe(1);
  await app.press("label:线路 3");
  await send(2, true);
  await app.press("label:播放线路");
  await app.press("label:线路 2");
  await app.clock!.runFor(800);
  expect(lines).toEqual([0, 2, 1]);
  await send(3, true);
  await app.clock!.runFor(800);
  await send(4, true);
  await app.clock!.runFor(800);
  expect(lines).toEqual([0, 2, 1, 2]);
  await app.press("label:播放线路");
  expect(app.accessibility("label:线路 3")?.selected).toBe(true);
  await app.press("label:线路 1");
  await send(5, true);
  await app.press("id:vod-back");
  await app.clock!.runFor(800);
  expect(lines).toEqual([0, 2, 1, 2, 0]);
  expect(app.count("label:播放线路")).toBe(0);
});

test("live recovery runs once per room and stops on back", async () => {
  const lines: number[] = [];
  const app = await open("./App.tsx", {
    width: 380, height: 850, clock: {},
    host: { params: { startVideo: "live11" }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; line: number };
        if (q.action === "detail") return { video: { bvid: "live11", title: "直播" },
          live: { id: "11" }, parts: [parts[0]], selected: "11" };
        if (q.action === "liveMedia") return { ticket: lines.push(q.line), line: q.line };
        return { items: [], hasMore: false };
      },
    } },
  });
  const end = (generation: number) => app.host.send("preview.player-state", {
    ...frame, generation, source: "live11:11", playing: false, ended: true,
  });
  await app.waitFor("text:正在缓冲…");
  await end(1);
  await app.clock!.runFor(800);
  await end(2);
  await app.clock!.runFor(800);
  expect(lines).toEqual([0, 1]);
  await app.press("label:重新连接");
  expect(lines).toEqual([0, 1, 2]);
  await app.host.send("vod.open", "live11");
  const buffering = (generation: number) => app.host.send("preview.player-state", {
    ...frame, generation, source: "live11:11", playing: false, playWhenReady: true, buffering: true,
  });
  await buffering(4);
  await app.clock!.runFor(15100);
  expect(lines).toEqual([0, 1, 2, 0, 1]);
  await buffering(5);
  await app.clock!.runFor(15100);
  expect(app.count("label:重新连接")).toBe(1);
  await app.host.send("vod.open", "live11");
  await end(6);
  await app.press("id:vod-back");
  await app.clock!.runFor(800);
  expect(lines).toEqual([0, 1, 2, 0, 1, 0]);
});

test("mobile fullscreen overlays controls without resizing or replacing the playing surface", async () => {
  let plans = 0;
  let status = { revision: 1, accounts: [], roles: [null, null, null, null],
    roleRevisions: [0, 0, 0, 0], preferences: { enableShowDanmaku: false } };
  const app = await open("./App.tsx", {
    width: 854, height: 480,
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; preferences: typeof status.preferences };
        if (q.action === "setPreferences") status = { ...status, revision: status.revision + 1, preferences: q.preferences };
        return status;
      },
      "vod.query": (data: unknown) => {
        switch ((data as { action: string }).action) {
          case "detail": return { video: { bvid, title: "画面测试", author: "" }, parts, selected: "11" };
          case "media": return { ticket: ++plans, quality: 64 };
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  await app.waitFor("label:全屏播放");
  await app.host.send("preview.player-state", { ...frame, playing: false, playWhenReady: false });
  await app.press("label:全屏播放");
  expect(app.layout("id:fullscreen-surface")!.height).toBe(480);
  expect(app.count("label:退出全屏")).toBe(0);
  await app.press("label:显示播放控件");
  await app.press("label:播放倍速");
  expect(app.layout("label:0.5×")?.clipped).toBe(false);
  expect(app.layout("label:退出全屏")!.x > app.layout("label:播放倍速")!.x).toBe(true);
  expect(app.layout("id:fullscreen-surface")!.height).toBe(480);
  await app.press("label:隐藏播放控件");
  await app.press("label:显示播放控件");
  expect(app.count("label:0.5×")).toBe(0);
  await app.press("label:退出全屏");
  await app.waitFor("label:播放视频");
  await app.press("label:全屏播放");
  await app.press("label:显示播放控件");
  await app.press("label:播放倍速");
  await app.waitFor("label:0.5×");
  await app.host.send("vod.back");
  expect(app.count("label:0.5×")).toBe(0);
  expect(app.count("label:全屏播放")).toBe(1);
  await app.setViewport(320, 780);
  await app.host.send("preview.player-state", { ...frame, durationMs: 7200000, bufferedMs: 45000 });
  expect(app.layout("label:视频进度")!.y < app.layout("label:暂停视频")!.y).toBe(true);
  expect(app.layout("label:全屏播放")?.clipped).toBe(false);
  expect(app.layout("label:全屏播放")!.y).toBe(app.layout("label:暂停视频")!.y);
  expect(app.layout("text:0:05 / 2:00:00")?.clipped).toBe(false);
  await app.press("label:开启弹幕");
  expect(app.accessibility("label:关闭弹幕")?.selected).toBe(true);
  await app.press("label:更多播放选项");
  await app.press("label:播放信息");
  expect(app.layout("label:复制画面尺寸")?.clipped).toBe(false);
  await app.press("label:复制画面尺寸");
  expect(app.clipboard()).toBe("画面尺寸：暂无");
  await app.press("label:复制所选画质");
  expect(app.clipboard()).toBe("所选画质：720P");
  await app.host.send("preview.player-state", { ...frame, videoWidth: 1280, videoHeight: 720 });
  await app.press("label:来源");
  await app.press("label:复制已缓冲至");
  expect(app.clipboard()).toBe("已缓冲至：0:45");
  await app.press("label:收起播放信息");
  await app.press("label:更多播放选项");
  await app.press("label:播放信息");
  expect(app.count("text:1280 × 720")).toBe(1);
  await app.press("label:来源");
  expect(app.count("label:复制已缓冲至")).toBe(0);
  await app.press("label:收起播放信息");
  await app.press("label:更多播放选项");
  await app.press("label:定时暂停");
  expect(app.layout("label:60 分钟")?.clipped).toBe(false);
  await app.press("label:到点后播完本集再暂停");
  await app.press("label:15 分钟");
  await app.waitFor("label:取消定时");
  expect(app.layout("label:开始定时")?.clipped).toBe(false);
  await app.type("label:自定义定时", "25:00");
  await app.press("label:开始定时");
  await app.waitFor("text:请输入 1 分钟至 24 小时 59 分钟");
  expect(app.count("label:取消定时")).toBe(1);
  await app.clear("label:自定义定时");
  await app.type("label:自定义定时", "１：３０");
  await app.press("label:开始定时");
  await app.waitFor("text:剩余 1:30:00");
  await app.type("label:自定义定时", "7");
  await app.press("label:开始定时");
  await app.waitFor("text:剩余 7:00");
  await app.press("label:取消定时");
  await app.press("label:收起定时暂停");
  await app.press("label:更多播放选项");
  await app.press("label:播放音量");
  expect(app.layout("label:音量")?.clipped).toBe(false);
  await app.press("label:静音");
  await app.waitFor("text:0%");
  await app.press("label:解除静音");
  await app.waitFor("text:100%");
  await app.press("label:播放倍速");
  await app.press("label:1.5×");
  await app.waitFor("text:1.5×");
  await app.setViewport(854, 480);
  expect(app.layout("id:vod-intro")!.x > app.layout("label:全屏播放")!.x).toBe(true);
  expect(app.layout("id:vod-part-1")?.clipped).toBe(false);
  await app.press("label:更多播放选项");
  expect(app.count("label:选择画质")).toBe(1);
  await app.setViewport(1200, 720);
  expect(app.layout("label:定时暂停")?.clipped).toBe(false);
  expect(app.layout("label:播放信息")?.clipped).toBe(false);
  expect(app.layout("label:全屏播放")?.clipped).toBe(false);
  expect(app.count("label:更多播放选项")).toBe(0);
  expect(app.count("label:选择画质")).toBe(1);
  expect(app.count("label:关闭弹幕")).toBe(1);
  await app.host.send("preview.player-state", { ...frame, durationMs: 0 });
  expect(app.count("label:视频进度")).toBe(0);
  expect(plans).toBe(1);
});

test("controls, retries and history share the selected part even if its request fails", async () => {
  const reads: string[] = [];
  const reports: string[] = [];
  const app = await open("./App.tsx", {
    width: 420, height: 850, clock: {},
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: [null, "1", null, null],
        roleRevisions: [0, 4, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; cid: string; seconds: number; quality?: number };
        switch (q.action) {
          case "detail": return { video: { bvid, title: "测试", author: "" }, parts, selected: "11" };
          case "media":
            reads.push(`${q.cid}:${q.quality ?? "auto"}`);
            if (reads.length === 2) throw new Error("第二集暂不可用");
            return { ticket: reads.length, quality: 64 };
          case "report": reports.push(`${q.cid}:${q.seconds}`); return null;
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  const send = (sample: Partial<PlayerState>) => app.host.send("preview.player-state", { ...frame, ...sample });
  await app.waitFor("text:正在缓冲…");
  await send({ source: "unrelated" });
  expect(app.enabled("label:播放视频")).toBe(false);
  await send({});
  await send({ positionMs: 9200 });
  await app.press("id:vod-part-2");
  await app.waitFor("text:第二集暂不可用");
  await send({ ready: false, failed: true, message: "迟到的错误" });
  expect(app.shows("text:第二集暂不可用")).toBe(true);
  expect(app.enabled("label:播放视频")).toBe(false);
  await app.press("label:重试播放");
  await send({ generation: 3, source: `${bvid}:22`, positionMs: 2100 });
  await send({ generation: 3, source: `${bvid}:22`, playing: false, ended: true, positionMs: 59970 });
  await app.press("id:vod-back");
  expect(reads).toEqual(["11:auto", "22:auto", "22:auto"]);
  expect(reports).toEqual(["11:5", "11:9", "22:2", "22:-1"]);
});
