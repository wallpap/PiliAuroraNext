import { expect, open, test } from "nsh/test";

const status = { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences: {} };
const records = [
  { time: 100000, level: "info", channel: "player", category: "player", outcome: { playback: "playing" }, elapsedMs: null },
  { time: 90000, level: "error", channel: "runtime", category: "search", outcome: { http: 412 }, elapsedMs: 42 },
  { time: 80000, level: "warning", channel: "runtime", category: "library", outcome: "success", elapsedMs: 3500 },
];
const sample = { time: 101000, cpuPercent: 12.5, residentBytes: 1048576 };
const initial = { records, runtime: "warning", player: "info", dropped: 0, tracing: false, interval: 1000, samples: [sample] };

async function launch(platform: "android" | "windows", fail = false) {
  let snapshot = initial;
  let reads = 0;
  const edits: unknown[] = [];
  const exports: unknown[] = [];
  const app = await open("./App.tsx", { platform, width: platform === "android" ? 320 : 1120, height: 760, clock: {},
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const { action, edit } = data as { action: string; edit?: {
          kind: string; level: string; channel: string; interval: number; enabled: boolean;
        } };
        if (action !== "diagnostics") return status;
        if (edit) {
          edits.push(edit);
          if (edit.kind === "level") {
            if (edits.length === 1) throw new Error("存储空间不足");
            snapshot = { ...snapshot, [edit.channel]: edit.level };
          } else if (edit.kind === "performance") {
            snapshot = { ...snapshot, interval: edit.interval, tracing: edit.enabled };
          } else if (edit.kind === "clear") {
            snapshot = { ...snapshot, tracing: false, records: [], samples: [] };
          }
        } else if (++reads === 1 && fail) throw new Error("读取本机诊断记录失败");
        return snapshot;
      },
      "profile.export": (kind: unknown) => exports.push(kind) === 1 ? null : { saved: true },
      "vod.query": { items: [], hasMore: false },
    } },
  });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "性能记录");
  await app.press("label:查看日志与诊断");
  return { app, edits, exports, reads: () => reads };
}

test("diagnostic filters combine channel, severity and text without changing exported data", async () => {
  const { app, exports, edits } = await launch("android");
  await app.waitFor("text:最近日志 · 3 / 3");
  expect(app.layout("label:清除记录")?.clipped).toBe(false);
  await app.press("label:播放");
  await app.waitFor("text:最近日志 · 1 / 3");
  await app.press("label:筛选最低等级");
  await app.press("label:警告及以上");
  await app.waitFor("text:没有符合筛选条件的日志");
  await app.press("label:应用");
  await app.waitFor("text:最近日志 · 2 / 3");
  await app.type("label:搜索日志", "SeArCh");
  await app.press("label:搜索 · HTTP 412 · 42 ms");
  await app.press("label:复制日志");
  expect(app.clipboard()?.includes("应用 · 错误 · 搜索 · HTTP 412 · 42 ms")).toBe(true);
  await app.press("label:导出 JSON");
  expect(app.count("text:诊断文件已导出")).toBe(0);
  await app.press("label:导出 JSON");
  await app.waitFor("text:诊断文件已导出");
  expect(exports).toEqual(["diagnostics", "diagnostics"]);
  await app.press("label:清除记录");
  await app.host.send("vod.back");
  expect(edits).toEqual([]);
  expect(app.count("text:清除诊断记录？")).toBe(0);
  await app.press("label:清除记录");
  await app.press("label:确认清除");
  await app.waitFor("text:暂无诊断日志");
  expect(edits).toEqual([{ kind: "clear" }]);
  await app.host.send("vod.back");
  expect(app.value("label:搜索设置")).toBe("性能记录");
});

test("diagnostic levels and performance follow confirmed edits, recover and release refresh timers", async () => {
  const { app, edits, reads } = await launch("windows", true);
  await app.waitFor("text:读取本机诊断记录失败");
  await app.press("label:刷新诊断记录");
  await app.press("label:记录设置");
  await app.press("label:应用日志 调试");
  await app.waitFor("text:存储空间不足");
  expect(app.accessibility("label:应用日志 警告")?.selected).toBe(true);
  await app.press("label:应用日志 调试");
  expect(app.accessibility("label:应用日志 调试")?.selected).toBe(true);
  await app.press("label:播放日志 关闭");
  await app.press("label:250 毫秒");
  await app.press("label:开始采样");
  await app.waitFor("label:停止采样");
  expect(edits.slice(2)).toEqual([
    { kind: "level", channel: "player", level: "off" },
    { kind: "performance", enabled: false, interval: 250 },
    { kind: "performance", enabled: true, interval: 250 },
  ]);
  await app.setViewport(720, 320);
  expect(app.layout("label:完成")?.clipped).toBe(false);
  await app.press("label:完成");
  await app.waitFor("text:正在采样 · 1 条性能记录");
  await app.setLifecycle("background");
  await app.wait(6000);
  expect(reads()).toBe(2);
  await app.setLifecycle("active");
  await app.wait(5100);
  expect(reads()).toBe(3);
  await app.press("id:vod-back");
  await app.wait(6000);
  expect(reads()).toBe(3);
  expect(app.value("label:搜索设置")).toBe("性能记录");
});

test("only accepted player transitions reach diagnostics and carry no media or error text", async () => {
  const events: unknown[] = [];
  const bvid = "BV1Kb411W75N";
  const app = await open("./App.tsx", { platform: "android", width: 360, height: 800, clock: {},
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": (request: unknown) => {
        if ((request as { action: string }).action === "playerEvent") events.push(request);
        return status;
      },
      "vod.query": (request: unknown) => {
        const { action } = request as { action: string };
        if (action === "detail") return { video: { bvid, title: "私密标题", author: "" },
          parts: [{ cid: "11", number: 1, title: "上" }], selected: "11" };
        if (action === "media") return { ticket: 1 };
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.waitFor("text:正在缓冲…");
  const frame = { generation: 1, source: bvid + ":11", ready: true, playing: true, failed: false,
    videoWidth: 1920, videoHeight: 1080, positionMs: 5000, durationMs: 60000, message: "private" };
  await app.host.send("preview.player-state", { ...frame, generation: 42, failed: true });
  await app.host.send("preview.player-state", frame);
  await app.host.send("preview.player-state", { ...frame, positionMs: 6000 });
  await app.host.send("preview.player-state", { ...frame, playing: false });
  expect(events).toEqual([{ action: "playerEvent", event: "playing" }, { action: "playerEvent", event: "paused" }]);
});
