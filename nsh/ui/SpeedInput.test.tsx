import { expect, open, test } from "nsh/test";
import { parseSpeed } from "./SpeedInput";

test("custom speed accepts decimals in the host range and rejects partial numbers", () => {
  expect(parseSpeed(".25")).toBe(0.25);
  expect(parseSpeed(" １．３５ ")).toBe(1.35);
  expect(parseSpeed("4,0")).toBe(4);
  for (const invalid of ["", "0.249", "4.01", "0x2", "1e0", "1.2.3", "1×", "-1", "1."]) {
    expect(parseSpeed(invalid)).toBe(undefined);
  }
});

test("default and hold speed changes persist independently at phone width", async () => {
  const writes: unknown[] = [];
  let preferences = {};
  const app = await open("./App.tsx", { width: 320, height: 720, platform: "android", host: { handlers: {
    "profile.command": (request: unknown) => {
      const q = request as { preferences?: object; revision: number };
      if (q.preferences) {
        writes.push([q.revision, q.preferences]);
        preferences = { ...preferences, ...q.preferences };
      }
      return { revision: 1 + writes.length, accounts: [], roles: [], roleRevisions: [], preferences };
    },
    "vod.query": { items: [], hasMore: false },
  } } });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.type("label:搜索设置", "自定义倍速");
  await app.type("label:自定义默认播放倍速", "1.35");
  await app.press("label:应用默认播放倍速");
  await app.waitFor("label:1.35×");
  expect(app.accessibility("label:1.35×")?.selected).toBe(true);
  await app.type("label:自定义默认长按倍速", "2.75");
  await app.press("label:应用默认长按倍速");
  await app.waitFor("label:默认长按倍速 2.75×");
  expect(app.accessibility("label:默认长按倍速 2.75×")?.selected).toBe(true);
  expect(writes).toEqual([[1, { speed: 1.35 }], [2, { longPressSpeedDefault: 2.75 }]]);
});

test("a custom speed survives a temporary dynamic hold on a narrow player", async () => {
  const bvid = "BV1Kb411W75N";
  const app = await open("./App.tsx", { width: 320, height: 720, platform: "android",
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [],
        preferences: { enableAutoLongPressSpeed: true } },
      "vod.query": (request: unknown) => {
        const { action } = request as { action: string };
        if (action === "detail") return { video: { bvid, title: "倍速", author: "" },
          parts: [{ cid: "11", number: 1, title: "上" }], selected: "11" };
        if (action === "media") return { ticket: 1 };
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", { generation: 1, source: bvid + ":11", ready: true, playing: true,
    failed: false, positionMs: 5000, durationMs: 60000, message: "" });
  await app.press("label:更多播放选项");
  await app.press("label:播放倍速");
  expect(app.layout("label:应用播放倍速")?.clipped).toBe(false);
  await app.type("label:自定义播放倍速", "5");
  await app.press("label:应用播放倍速");
  await app.waitFor("text:请输入 0.25 至 4 之间的倍速");
  await app.clear("label:自定义播放倍速");
  await app.type("label:自定义播放倍速", "1.35");
  await app.press("label:应用播放倍速");
  await app.waitFor("text:1.35×");
  await app.press("label:更多播放选项");
  await app.longPress("id:player-surface");
  expect(app.count("id:player-feedback")).toBe(0);
  await app.press("label:更多播放选项");
  await app.press("label:播放倍速");
  expect(app.accessibility("label:1.35×")?.selected).toBe(true);
  expect(app.layout("label:4×")?.clipped).toBe(false);
});
