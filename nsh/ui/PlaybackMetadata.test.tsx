import { expect, open, test } from "nsh/test";
import { chapterAt, createPlaybackMetadata } from "./PlaybackMetadata";

const bvid = "BV1Kb411W75N";
const first = { bvid, cid: "11", roleRevision: 2 };
const tracks = [
  { token: 1, label: "简体中文", language: "zh-cn", ai: false },
  { token: 2, label: "英语", language: "ai-en", ai: true },
];
const chapters = [
  { title: "开场", startMs: 0, endMs: 10000, cover: "https://i0.hdslb.com/cover.jpg" },
  { title: "准备工作", startMs: 10000, endMs: 20000 },
  { title: "完成", startMs: 25000, endMs: 63000 },
  { title: "越界", startMs: 64000, endMs: 66000 },
];
const frame = { generation: 1, source: bvid + ":11", ready: true, playing: true, failed: false,
  positionMs: 11000, durationMs: 60000, message: "" };

test("chapter lookup preserves gaps and exact boundaries on backward and forward seeks", () => {
  expect([9999, 10000, 20000, 23000, 25000, 0, 66000].map((ms) => chapterAt(chapters, ms)))
    .toEqual([0, 1, -1, -1, 2, 0, -1]);
  expect(chapterAt([], 0)).toBe(-1);
});

test("only the latest part and video role can publish metadata, even after returning to the first part", async () => {
  let release!: () => void;
  let count = 0;
  const session = createPlaybackMetadata(async () => {
    const n = ++count;
    if (n === 1) await new Promise<void>((resolve) => { release = resolve; });
    return { tracks: [], chapters: [chapters[n - 1]] };
  });
  const old = session.select(first, true);
  await session.select({ ...first, cid: "22" }, true);
  await session.select(first, true);
  release();
  await old;
  expect(session.data()?.chapters).toEqual([chapters[2]]);
  await session.select({ ...first }, true);
  expect(count).toBe(3);
  await session.select({ ...first, roleRevision: 3 }, false);
  expect(session.data()).toBe(undefined);
  expect(count).toBe(3);
});

test("a failed language switch retains its old cues and a late track cannot undo a manual close", async () => {
  let release!: () => void;
  let fail = true;
  const session = createPlaybackMetadata(async () => ({ chapters, tracks }), async (token) => {
    if (token === 2 && fail) throw new Error("字幕列表已过期");
    if (token === 2) await new Promise<void>((resolve) => { release = resolve; });
    return [{ startMs: 0, endMs: 5000, text: "长句" }, { startMs: 1000, endMs: 2000, text: "短句" }];
  });
  await session.select(first, true);
  await session.choose(tracks[0]);
  expect(session.textAt(1000)).toBe("长句\n短句");
  expect(session.textAt(2000)).toBe("长句");
  await session.choose(tracks[1]);
  expect(session.error()).toBe("字幕列表已过期");
  expect(session.active()?.token).toBe(1);
  expect(session.textAt(4999)).toBe("长句");
  expect(session.textAt(5000)).toBe("");
  fail = false;
  const late = session.choose(tracks[1]);
  session.off();
  release();
  await late;
  expect(session.active()).toBe(undefined);
  expect(session.textAt(0)).toBe("");
  expect(session.pending()).toBe(undefined);
});

async function launch(showViewPoints = true, width = 320) {
  const requests: string[] = [];
  const plans: string[] = [];
  const app = await open("./App.tsx", {
    width, height: 720, clock: {}, platform: "android",
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [0, 0, 0, 2],
        preferences: { showViewPoints } },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; cid: string; roleRevision: number };
        switch (q.action) {
          case "detail": return { video: { bvid, title: "章节测试", author: "" },
            parts: [{ cid: "11", number: 1, title: "上" }, { cid: "22", number: 2, title: "下" }], selected: "11" };
          case "media": return { ticket: plans.push(q.cid), quality: 64, qualities: [64, 80] };
          case "playbackMetadata":
            requests.push(q.cid + ":" + q.roleRevision);
            return { tracks, chapters: q.cid === "11" ? chapters : [] };
          case "subtitleCues": return [{ startMs: 0, endMs: 50000, text: "正在播放" }];
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", frame);
  return { app, requests, plans };
}

test("phone chapters track the clock, toggle marks, seek and close before leaving playback", async () => {
  const { app, requests, plans } = await launch();
  expect(app.count("id:chapter-marks")).toBe(1);
  expect(app.count("text:准备工作")).toBe(1);
  await app.press("label:更多播放选项");
  await app.press("label:分段信息");
  await app.waitFor("id:chapter-panel");
  expect(app.layout("id:chapter-panel")?.clipped).toBe(false);
  expect(app.layout("label:跳转到分段 完成")?.clipped).toBe(false);
  expect(app.count("label:跳转到分段 越界")).toBe(0);
  expect(app.count("text:0:25 – 1:00")).toBe(1);
  expect(app.accessibility("label:跳转到分段 准备工作")?.selected).toBe(true);
  await app.host.send("preview.player-state", { ...frame, positionMs: 25000 });
  expect(app.accessibility("label:跳转到分段 完成")?.selected).toBe(true);
  await app.press("label:进度条分段标记");
  expect(app.count("id:chapter-marks")).toBe(0);
  await app.host.send("vod.back");
  expect(app.count("id:chapter-panel")).toBe(0);
  await app.press("label:更多播放选项");
  await app.longPress("label:分段信息");
  expect(app.count("id:chapter-marks")).toBe(1);
  await app.press("label:分段信息");
  await app.press("label:跳转到分段 开场");
  expect(app.count("id:chapter-panel")).toBe(0);
  await app.wait(3100);
  expect(app.count("id:player-compact-progress")).toBe(1);
  expect(app.count("id:chapter-marks")).toBe(1);
  expect(requests).toEqual(["11:2"]);
  expect(plans).toEqual(["11"]);
});

test("chapters and subtitles share a request through wide controls and are retired together on part changes", async () => {
  const { app, requests } = await launch(true, 1280);
  await app.press("label:分段信息");
  expect(app.layout("id:chapter-panel")?.width).toBe(360);
  await app.press("label:关闭分段信息");
  await app.press("label:字幕");
  await app.press("label:简体中文");
  await app.waitFor("text:正在播放");
  await app.press("label:收起字幕");
  expect(requests).toEqual(["11:2"]);
  await app.press("id:vod-part-2");
  await app.host.send("preview.player-state", { ...frame, generation: 2, source: bvid + ":22" });
  expect(app.count("label:分段信息")).toBe(0);
  expect(app.count("text:正在播放")).toBe(0);
  expect(requests).toEqual(["11:2", "22:2"]);
});

test("disabling chapter discovery keeps manual subtitle loading lazy and never shows markers", async () => {
  const { app, requests } = await launch(false);
  expect(requests).toEqual([]);
  await app.press("label:更多播放选项");
  await app.press("label:字幕");
  await app.waitFor("label:英语（AI）");
  await app.press("label:收起字幕");
  expect(requests).toEqual(["11:2"]);
  expect(app.count("id:chapter-marks")).toBe(0);
});
