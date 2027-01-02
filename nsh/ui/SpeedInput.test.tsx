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
  await app.press("label:搜索设置");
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

test("speed list edits stay local until saved and retain both defaults across reset", async () => {
  const edits: unknown[] = [];
  let preferences = { speedsList: [0.5, 1, 1.75, 2, 3], speed: 2, longPressSpeedDefault: 3 };
  let fail = true;
  const app = await open("./App.tsx", { width: 320, height: 720, platform: "android", host: { handlers: {
    "profile.command": (data: unknown) => {
      const q = data as { revision: number; preferences?: object };
      if (q.preferences) {
        if (fail) { fail = false; throw new Error("保存失败"); }
        edits.push([q.revision, q.preferences]);
        preferences = { ...preferences, ...q.preferences };
      }
      return { revision: 20 + edits.length, accounts: [], roles: [], roleRevisions: [], preferences };
    },
    "vod.query": { items: [], hasMore: false },
  } } });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "倍速列表");
  await app.press("label:管理倍速列表");
  for (const value of [1, 2, 3]) {
    await app.press(`label:选择倍速 ${value}×`);
    expect(app.accessibility("label:删除该项")?.disabled).toBe(true);
  }
  await app.press("label:选择倍速 1.75×");
  await app.press("label:删除该项");
  expect(app.count("label:选择倍速 1.75×")).toBe(0);
  await app.host.send("vod.back");
  expect(app.count("label:新增倍速")).toBe(0);
  await app.press("label:管理倍速列表");
  await app.press("label:选择倍速 1.75×");
  await app.press("label:设为长按倍速");
  await app.press("label:自动双倍长按");
  expect(app.count("label:设为长按倍速")).toBe(0);
  expect(app.accessibility("label:删除该项")?.disabled).toBe(true);
  await app.press("label:选择倍速 3×");
  await app.press("label:删除该项");
  await app.type("label:新增倍速", "1.00");
  await app.press("label:添加");
  await app.waitFor("text:该倍速已存在");
  await app.clear("label:新增倍速");
  await app.type("label:新增倍速", "１．４");
  await app.press("label:添加");
  expect(app.accessibility("label:选择倍速 1.4×")?.selected).toBe(true);
  await app.press("label:设为默认倍速");
  expect(app.layout("label:保存")?.clipped).toBe(false);
  await app.press("label:保存");
  await app.waitFor("text:保存失败");
  expect(app.accessibility("label:选择倍速 1.4×")?.selected).toBe(true);
  expect(edits).toEqual([]);
  await app.press("label:保存");
  await app.waitFor("label:1.4×");
  expect(app.accessibility("label:1.4×")?.selected).toBe(true);
  expect(app.count("label:3×")).toBe(0);
  await app.press("label:管理倍速列表");
  await app.setViewport(720, 320);
  await app.press("label:重置列表");
  expect(app.layout("label:保存")?.clipped).toBe(false);
  await app.press("label:保存");
  expect(edits).toEqual([
    [20, { speedsList: [0.5, 1, 1.4, 1.75, 2], speed: 1.4, longPressSpeedDefault: 1.75, enableAutoLongPressSpeed: true }],
    [21, { speedsList: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3] }],
  ]);
});

test("a custom speed survives a temporary dynamic hold on a narrow player", async () => {
  const bvid = "BV1Kb411W75N";
  const app = await open("./App.tsx", { width: 320, height: 720, platform: "android",
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [],
        preferences: { enableAutoLongPressSpeed: true, speedsList: [0.25, 1, 1.65, 3, 4] } },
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
  expect(app.count("label:0.5×")).toBe(0);
  expect(app.layout("label:1.65×")?.clipped).toBe(false);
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
