import { expect, open, test } from "nsh/test";
import { fitLabels, initialFit, pictureBounds } from "./VideoFit";

test("Flutter fit indices size the picture relative to the physical viewport", () => {
  const bounds = (mode: number) => pictureBounds(mode, 480, 360, 1920, 1080);
  expect(fitLabels.map((_, mode) => bounds(mode))).toEqual([
    { width: 1, height: 1 }, { width: 0.75, height: 1 }, { width: 1, height: 4 / 3 },
    { width: 1, height: 4 / 3 }, { width: 0.75, height: 1 },
    { width: 0.25, height: 1 / 3 }, { width: 0.25, height: 1 / 3 },
    { width: 0.75, height: 1 }, { width: 1, height: 1 },
  ]);
  expect(pictureBounds(1, 480, 360, 1920, 1080, 2)).toEqual({ width: 1.5, height: 2 });
  expect(pictureBounds(0, 480, 360, 1920, 1080, 0.75)).toEqual({ width: 0.75, height: 0.75 });
  expect(pictureBounds(6, 1600, 900, 400, 400)).toEqual({ width: 1, height: 0.5625 });
  expect(pictureBounds(2, 0, 900, 400, 400)).toBe(undefined);
  expect(pictureBounds(2, 1, 100000, 256, 256)?.height).toBe(16);
  expect(fitLabels.map((_, mode) => initialFit(mode, 720, 1280))).toEqual([1, 1, 2, 3, 4, 5, 6, 1, 1]);
});

test("portrait playback permits an explicit stretch, rolls back failed saves and retries with the current revision", async () => {
  const bvid = "BV1Kb411W75N";
  const writes: unknown[] = [];
  let cacheVideoFit = 8, revision = 3;
  const app = await open("./App.tsx", { width: 320, height: 800, host: {
    params: { startVideo: bvid }, handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; revision: number; preferences: { cacheVideoFit: number } };
        if (q.action === "setPreferences") {
          writes.push([q.revision, q.preferences]);
          if (writes.length === 1) throw new Error("disk full");
          cacheVideoFit = q.preferences.cacheVideoFit;
          ++revision;
        }
        return { revision, accounts: [], roles: [], roleRevisions: [], preferences: { cacheVideoFit } };
      },
      "vod.query": (data: unknown) => {
        const { action } = data as { action: string };
        if (action === "detail") return { video: { bvid, title: "竖屏", author: "" },
          parts: [{ cid: "11", number: 1, title: "上" }], selected: "11", isSeason: false };
        if (action === "media") return { ticket: 1 };
        return { items: [], hasMore: false };
      },
    },
  } });
  const menu = async () => {
    await app.press("label:更多播放选项");
    await app.press("label:画面比例");
  };
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", { generation: 1, source: `${bvid}:11`, ready: true,
    playing: false, failed: false, positionMs: 0, durationMs: 60000, message: "", videoWidth: 720, videoHeight: 1280 });
  await menu();
  expect(app.accessibility("label:自动")?.selected).toBe(true);
  expect(app.layout("label:16:9")?.clipped).toBe(false);
  await app.press("label:拉伸");
  await app.waitFor("text:播放设置未保存，请重试");
  await menu();
  expect(app.accessibility("label:自动")?.selected).toBe(true);
  await app.press("label:拉伸");
  await menu();
  expect(app.accessibility("label:拉伸")?.selected).toBe(true);
  await app.press("label:4:3");
  expect(writes).toEqual([[3, { cacheVideoFit: 0 }], [3, { cacheVideoFit: 0 }], [4, { cacheVideoFit: 7 }]]);
});
