import { expect, open, test } from "nsh/test";

const automatic = "#0 0x0 @ 0Hz";
const normal = "#1 1080x2400 @ 60Hz";
const fast = "#4 1080x2400 @ 120Hz";
const otherScreen = "#4 1080x2400 @ 90Hz";

test("Android keeps the active mode separate from the confirmed preference and retries failures", async () => {
  const edits: unknown[] = [];
  let reads = 0;
  let revision = 7;
  let preferences = {};
  let active = normal;
  const app = await open("./App.tsx", { platform: "android", width: 320, height: 720, clock: {}, host: { handlers: {
    "profile.command": (data: unknown) => {
      const q = data as { action: string; revision: number; preferences: object };
      if (q.action === "setPreferences") {
        edits.push([q.revision, q.preferences]);
        if (edits.length === 1) throw new Error("帧率保存失败");
        preferences = q.preferences;
        revision++;
      }
      return { revision, roles: [], accounts: [], roleRevisions: [], preferences };
    },
    "display.preferred": true,
    "display.modes": () => {
      if (++reads === 1) throw new Error("读取屏幕失败");
      return { supported: [normal, fast], active };
    },
    "vod.query": { items: [], hasMore: false },
  } } });
  const applied = () => app.host.posts().filter(event => event.name === "display.preferred").map(event => event.data);
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "刷新率");
  expect(reads).toBe(0);
  await app.press("label:屏幕帧率");
  await app.waitFor("text:读取屏幕失败");
  await app.press("label:重新读取帧率");
  await app.waitFor("text:" + normal + "  [系统]");
  expect(app.accessibility("label:自动")?.selected).toBe(true);
  expect(app.layout("label:" + fast)?.clipped).toBe(false);
  await app.press("label:自动");
  expect(edits).toEqual([]);
  await app.press("label:" + fast);
  await app.waitFor("text:帧率保存失败");
  expect(app.accessibility("label:自动")?.selected).toBe(true);
  expect(applied()).toEqual([]);
  active = fast;
  await app.press("label:" + fast);
  expect(app.accessibility("label:" + fast)?.selected).toBe(true);
  expect(applied()).toEqual([fast]);
  await app.wait(150);
  expect(reads).toBe(3);
  expect(app.count("text:" + fast + "  [系统]")).toBe(1);
  await app.setLifecycle("background");
  active = normal;
  await app.setLifecycle("active");
  await app.waitFor("text:" + normal + "  [系统]");
  expect(app.accessibility("label:" + fast)?.selected).toBe(true);
  await app.setViewport(680, 320);
  expect(app.layout("label:完成")?.clipped).toBe(false);
  await app.host.send("vod.back");
  expect(app.count("text:屏幕帧率设置")).toBe(0);
  expect(app.value("label:搜索设置")).toBe("刷新率");
  await app.setViewport(320, 720);
  await app.press("label:屏幕帧率");
  await app.waitFor("label:自动");
  await app.press("label:自动");
  await app.press("label:完成");
  expect(edits).toEqual([[7, { displayMode: fast }], [7, { displayMode: fast }], [8, { displayMode: automatic }]]);
  expect(applied()).toEqual([fast, automatic]);
});

for (const platform of ["android", "windows"] as const)
test(platform + " restores and imports display preferences only for Android windows", async () => {
  let revision = 1;
  let displayMode = otherScreen;
  const writes: unknown[] = [];
  const app = await open("./App.tsx", { platform, width: 380, height: 760, host: { handlers: {
    "profile.command": (data: unknown) => {
      const q = data as { action: string; preferences: { displayMode: string } };
      if (q.action === "commit") {
        displayMode = fast;
        revision++;
      } else if (q.action === "setPreferences") {
        writes.push(q.preferences);
        displayMode = q.preferences.displayMode;
        revision++;
      }
      return { revision, roles: [], accounts: [], roleRevisions: [], preferences: { displayMode } };
    },
    "profile.import": { id: 1, summary: { imported: 1, skipped: 0 } },
    "display.preferred": true,
    "display.modes": { supported: [normal, fast], active: normal },
    "vod.query": { items: [], hasMore: false },
  } } });
  const applied = () => app.host.posts().filter(event => event.name === "display.preferred").map(event => event.data);
  if (platform === "android") await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "显示模式");
  if (platform === "android") {
    expect(applied()).toEqual([otherScreen]);
    await app.press("label:屏幕帧率");
    await app.waitFor("label:自动");
    expect(app.accessibility("label:自动")?.selected).toBe(true);
    expect(app.accessibility("label:" + fast)?.selected).toBe(false);
    expect(writes).toEqual([]);
    await app.press("label:自动");
    await app.press("label:完成");
    expect(writes).toEqual([{ displayMode: automatic }]);
  } else {
    await app.waitFor("text:没有匹配的设置");
  }
  await app.press("label:清除设置搜索");
  await app.press("label:关闭设置搜索");
  await app.press("label:设置分类 账号与隐私");
  await app.press("label:管理账号与备份");
  await app.press("id:profile-import-settings");
  await app.press("id:profile-confirm-import");
  await app.waitFor("text:备份已导入");
  expect(applied()).toEqual(platform === "android" ? [otherScreen, automatic, fast] : []);
});
