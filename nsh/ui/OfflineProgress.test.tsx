import { expect, open, test } from "nsh/test";
import { createOfflineProgress, restartPosition } from "./PlaybackProgress";
import type { PlayerState } from "./Player";

const id = "nsh-BV1xx411c7mD-1-64";
const bvid = `offline:${id}`;
const frame: PlayerState = {
  generation: 1, source: `${bvid}:${id}`, ready: true, failed: false, message: "",
  playing: true, positionMs: 4500, durationMs: 60000,
};
type Save = { ticket: number; positionMs: number };

async function play(save: (sample: Save) => unknown) {
  let ticket = 0;
  const app = await open("./App.tsx", {
    width: 380, height: 850, clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: ["1", "1", null, null],
        roleRevisions: [1, 2, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Save & { action: string };
        switch (q.action) {
          case "downloadJobs": return [{ id, job: { title: "下载视频", part: "第一集" }, completed: true }];
          case "detail": return { offline: id, video: { bvid, title: "下载视频", author: "" },
            selected: id, parts: [{ cid: id, number: 1, title: "第一集" }] };
          case "offlineMedia": return { ticket: ++ticket, resumeMs: 4000 };
          case "saveOfflineProgress": return save({ ticket: q.ticket, positionMs: q.positionMs });
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:下载");
  await app.press("label:离线播放");
  await app.waitFor("text:正在缓冲…");
  const send = (sample: Partial<PlayerState>) => app.host.send("preview.player-state", { ...frame, ...sample });
  return { app, send };
}

test("offline saves only confirmed samples, including a pause at the same position and a replay after EOF", async () => {
  const positions: number[] = [];
  const { app, send } = await play(({ positionMs }) => positions.push(positionMs));
  await send({ playing: false, positionMs: 4000 });
  await send({});
  await send({ generation: 2, playing: false });
  await send({ source: "other", playing: false });
  await send({ ready: false, playing: false });
  await send({ failed: true, playing: false, positionMs: 0 });
  expect(positions).toEqual([]);
  await send({ playing: false });
  await send({ playing: false });
  await send({ playing: false, positionMs: 8000 });
  await send({ playing: false, positionMs: 59960, ended: true });
  await send({ playing: false, positionMs: 59960, ended: true });
  await send({ positionMs: 1234.7 });
  await app.press("id:vod-back");
  expect(positions).toEqual([4500, 8000, -1, 1234]);
  expect(app.host.calls().filter((call) => (call.data as { action?: string })?.action === "report")).toEqual([]);
});

test("offline progress writes at the periodic interval and flushes on exit", async () => {
  const saves: Save[] = [];
  const { app, send } = await play((sample) => saves.push(sample));
  await send({});
  await app.clock!.runFor(15100);
  await send({ positionMs: 19500 });
  await send({ positionMs: 19750 });
  expect(saves).toEqual([{ ticket: 1, positionMs: 19500 }]);
  await app.press("label:显示播放控件");
  await app.press("id:vod-back");
  expect(saves).toEqual([{ ticket: 1, positionMs: 19500 }, { ticket: 1, positionMs: 19750 }]);
});

test("offline close waits for the final checkpoint and coalesces seeks during a slow save", async () => {
  const saves: Save[] = [];
  let release!: () => void;
  const progress = createOfflineProgress(async (sample) => {
    saves.push(sample);
    if (saves.length === 1) return new Promise<void>((resolve) => { release = resolve; });
  });
  progress.begin(1);
  progress.observe(frame);
  const pause = { ...frame, playing: false };
  progress.observe({ ...pause, positionMs: 19500 });
  await Promise.resolve();
  progress.observe({ ...pause, positionMs: 20000 });
  progress.observe({ ...pause, positionMs: 25500 });
  const leaving = progress.close();
  const reopening = progress.close();
  expect(saves).toEqual([{ ticket: 1, positionMs: 19500 }]);
  release();
  await Promise.all([leaving, reopening]);
  progress.begin(2);
  progress.observe({ ...pause, generation: 1, ended: true });
  progress.observe({ ...pause, generation: 2, positionMs: 25500 });
  await progress.close();
  expect(saves).toEqual([{ ticket: 1, positionMs: 19500 }, { ticket: 1, positionMs: 25500 }]);
});

test("offline save failure keeps the last position for retry on leave", async () => {
  const saves: Save[] = [];
  const { app, send } = await play((sample) => {
    saves.push(sample);
    if (saves.length === 1) throw new Error("disk full");
  });
  await send({});
  await send({ playing: false, positionMs: 6300 });
  await app.waitFor("text:无法保存离线播放进度");
  await app.press("id:vod-back");
  expect(saves).toEqual([{ ticket: 1, positionMs: 6300 }, { ticket: 1, positionMs: 6300 }]);
});

test("a closing ticket ignores late samples while its last write drains", async () => {
  const positions: number[] = [];
  let release!: () => void;
  const progress = createOfflineProgress(async ({ positionMs }) => {
    positions.push(positionMs);
    if (positions.length === 1) await new Promise<void>((resolve) => { release = resolve; });
  });
  progress.begin(1);
  progress.observe(frame);
  const closing = progress.close();
  await Promise.resolve();
  progress.observe({ ...frame, playing: false, ended: true });
  const drained = progress.close();
  release();
  await Promise.all([closing, drained]);
  expect(positions).toEqual([4500]);
});

test("a duration estimate never converts an observed timestamp into a restart or completion", async () => {
  const positions: number[] = [];
  const { app, send } = await play(({ positionMs }) => positions.push(positionMs));
  await send({});
  await send({ playing: false, positionMs: 60000 });
  await app.press("id:vod-back");
  expect(positions).toEqual([60000]);
});

test("automatic handoff starts at zero after EOF and accepts a valid position with unknown duration", () => {
  expect(restartPosition({ ...frame, positionMs: 59960, ended: true })).toBe(0);
  expect(restartPosition({ ...frame, positionMs: 60000 })).toBe(0);
  expect(restartPosition({ ...frame, durationMs: 0 })).toBe(4500);
});
