import { expect, open, test } from "nsh/test";
import { danmakuControl, danmakuValues, type DanmakuOptions } from "./Danmaku";
import { createPlayerSettings } from "./PlayerSettings";
import type { AccountStatus } from "./Profile";

const bvid = "BV1Kb411W75N";
const frame = { generation: 1, source: `${bvid}:11`, ready: true, playing: true, failed: false,
  positionMs: 2000, durationMs: 60000, message: "" };
const status = { revision: 3, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0] };
type Edit = { action: string; revision: number; preferences: Partial<DanmakuOptions> };

test("only effective danmaku settings reach the renderer; PiP hiding is temporary", () => {
  const values = danmakuValues({ ...{ speed: 2, autoplay: true }, pipNoDanmaku: true,
    danmakuFontScale: 1.1, danmakuFontScaleFS: 1.8, danmakuOpacity: 0 });
  const inline = danmakuControl(values, false, false);
  const settings = JSON.parse(inline.options);
  expect(inline.enabled).toBe(true);
  expect(settings.speed).toBe(undefined);
  expect(settings.autoplay).toBe(undefined);
  expect(settings.danmakuOpacity).toBe(0);
  expect(settings.danmakuFontScale).toBe(1.1);
  expect(JSON.parse(danmakuControl(values, true, false).options).danmakuFontScale).toBe(1.8);
  expect(danmakuControl(values, true, true).enabled).toBe(false);
  expect(danmakuControl(values, false, false)).toEqual(inline);
});

test("overlapping edits coalesce against confirmed revisions and stop on disposal", async () => {
  let current: AccountStatus = { ...status, preferences: {
    autoplay: null, speed: null, playRepeat: null, cacheVideoFit: null, resumePart: null, isPureBlackTheme: null, filterBlockedAuthors: null,
    hideInvalidSubscriptionVideos: null, checkCooperativeAuthors: null, recordSearchHistory: null, searchSuggestion: null,
  } };
  let release!: () => void;
  const writes: unknown[] = [];
  const session = createPlayerSettings(() => current, (next) => { current = next; }, async (revision, patch) => {
    writes.push([revision, patch]);
    if (revision !== 4) await new Promise<void>((resolve) => { release = resolve; });
    return { ...current, revision: revision + 1, preferences: { ...current.preferences, ...patch } };
  });
  const first = session.change({ danmakuWeight: 3 });
  session.change({ danmakuWeight: 5 });
  session.change({ danmakuOpacity: 0.3 });
  session.change({ playRepeat: 2 });
  expect(session.repeat()).toBe(2);
  expect(writes.length).toBe(1);
  expect(session.danmaku().danmakuWeight).toBe(5);
  release();
  await first;
  expect(writes).toEqual([[3, { danmakuWeight: 3 }], [4, { danmakuWeight: 5, danmakuOpacity: 0.3, playRepeat: 2 }]]);
  const last = session.change({ mergeDanmaku: true });
  session.change({ pipNoDanmaku: true });
  session.dispose();
  release();
  await last;
  expect(writes.length).toBe(3);
  expect(current.revision).toBe(5);
});

test("narrow player edits keep imported filters and roll back failed saves without reopening media", async () => {
  let plans = 0;
  let current = { ...status, preferences: { danmakuBlockType: [7], danmakuOpacity: 0.6 } as Partial<DanmakuOptions> };
  const writes: Edit[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 860,
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": async (data: unknown) => {
        const q = data as Edit;
        if (q.action === "setPreferences") {
          writes.push(q);
          if (writes.length === 3) throw new Error("写入失败");
          current = { ...current, revision: current.revision + 1, preferences: { ...current.preferences, ...q.preferences } };
        }
        return current;
      },
      "vod.query": (data: unknown) => {
        switch ((data as { action: string }).action) {
          case "detail": return { video: { bvid, title: "弹幕测试", author: "" },
            parts: [{ cid: "11", number: 1, title: "第一集" }], selected: "11" };
          case "media": return { ticket: ++plans, quality: 64 };
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  await app.waitFor("label:全屏播放");
  await app.host.send("preview.player-state", frame);
  await app.press("label:更多播放选项");
  await app.press("label:弹幕设置");
  expect(app.layout("label:显示区域")?.clipped).toBe(false);
  expect(app.layout("text:60%")?.clipped).toBe(false);
  await app.press("label:弹幕过滤");
  expect(app.layout("label:屏蔽彩色弹幕")?.clipped).toBe(false);
  await app.press("label:屏蔽彩色弹幕");
  await app.press("label:屏蔽顶部弹幕");
  expect(app.accessibility("label:屏蔽彩色弹幕")?.selected).toBe(true);
  expect(app.accessibility("label:屏蔽顶部弹幕")?.selected).toBe(true);
  expect(writes.map((q) => [q.revision, q.preferences])).toEqual([
    [3, { danmakuBlockType: [7, 6] }], [4, { danmakuBlockType: [7, 6, 5] }],
  ]);
  await app.press("label:收起弹幕设置");
  await app.press("label:关闭弹幕");
  await app.waitFor("text:弹幕设置未保存，请重试");
  expect(app.accessibility("label:关闭弹幕")?.selected).toBe(true);
  await app.press("label:关闭弹幕");
  await app.waitFor("label:开启弹幕");
  await app.setViewport(1280, 840);
  await app.press("label:弹幕设置");
  await app.press("label:重置弹幕设置");
  expect(app.count("label:开启弹幕")).toBe(1);
  expect(current.preferences.danmakuBlockType).toEqual([]);
  expect(current.preferences.danmakuOpacity).toBe(1);
  expect(current.preferences.mergeDanmakuScale).toBe(true);
  expect(current.preferences.mergeDanmakuThreshold).toBe(7);
  expect(current.preferences.mergeDanmakuLogBase).toBe(7);
  expect(plans).toBe(1);
});

test("settings search finds danmaku switches and persists slider releases in Flutter units", async () => {
  const writes: Edit[] = [];
  let preferences: Partial<DanmakuOptions> = { danmakuShowArea: 0.65, pipNoDanmaku: true };
  const app = await open("./App.tsx", {
    width: 320, height: 680, host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as Edit;
        if (q.action === "setPreferences") {
          writes.push(q);
          preferences = { ...preferences, ...q.preferences };
        }
        return { ...status, revision: 3 + writes.length, preferences };
      },
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "显示区域");
  expect(app.count("label:不透明度")).toBe(0);
  expect(app.layout("text:65%")?.clipped).toBe(false);
  await app.drag("label:显示区域", { x: 140 });
  expect(writes.map((q) => q.preferences)).toEqual([{ danmakuShowArea: 1 }]);
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "画中画");
  expect(app.accessibility("label:画中画隐藏弹幕")?.checked).toBe("true");
  await app.press("label:画中画隐藏弹幕");
  expect(writes[1].preferences).toEqual({ pipNoDanmaku: false });
  expect(writes[1].revision).toBe(4);
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "字体粗细");
  await app.drag("label:字体粗细", { x: 140 });
  expect(writes[2].preferences).toEqual({ fontWeight: 8 });
  expect(app.layout("text:9")?.clipped).toBe(false);
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "描边粗细");
  await app.drag("label:描边粗细", { x: -140 });
  expect(writes[3].preferences).toEqual({ strokeWidth: 0 });
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "海量弹幕");
  await app.press("label:海量弹幕");
  expect(writes[4].preferences).toEqual({ danmakuMassiveMode: true });
});
