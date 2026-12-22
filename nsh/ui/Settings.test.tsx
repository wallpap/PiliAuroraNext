import { expect, open, test } from "nsh/test";

test("settings search narrows individual controls and survives a round trip to accounts", async () => {
  const app = await open("./App.tsx", {
    width: 320, height: 600,
    host: { handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} },
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
  await app.press("label:设置");
  await app.type("label:搜索设置", "倍速");
  expect(app.count("label:打开视频时自动播放")).toBe(0);
  expect(app.layout("label:1.25×")?.clipped).toBe(false);
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "备份");
  await app.press("label:管理账号与备份");
  await app.waitFor("label:扫码登录");
  await app.press("id:vod-back");
  expect(app.value("label:搜索设置")).toBe("备份");
  await app.press("id:vod-back");
  expect(app.value("label:搜索设置")).toBe("");
  await app.type("label:搜索设置", "不存在的设置");
  await app.waitFor("text:没有匹配的设置");
  await app.press("label:清除设置搜索");
  await app.waitFor("label:打开视频时自动播放");
});

test("order search exposes the imported Flutter index and writes just the selected mode", async () => {
  let playRepeat = 4;
  const edits: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 600, host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; preferences: { playRepeat: number } };
        if (q.action === "setPreferences") {
          edits.push(q.preferences);
          playRepeat = q.preferences.playRepeat;
        }
        return { revision: 3 + edits.length, accounts: [], roles: [], roleRevisions: [], preferences: { playRepeat } };
      },
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
  await app.press("label:设置");
  await app.type("label:搜索设置", "循环");
  expect(app.accessibility("label:自动连播")?.selected).toBe(true);
  expect(app.count("label:打开视频时自动播放")).toBe(0);
  expect(app.count("label:1.25×")).toBe(0);
  await app.press("label:单个循环");
  expect(app.accessibility("label:单个循环")?.selected).toBe(true);
  expect(edits).toEqual([{ playRepeat: 2 }]);
});

test("painted controls expose confirmed switch and speed states at phone width", async () => {
  let preferences = {};
  const app = await open("./App.tsx", {
    width: 320, height: 900,
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; preferences: object };
        if (q.action === "setPreferences") preferences = { ...preferences, ...q.preferences };
        return { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences };
      },
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
  await app.press("label:设置");
  const filter = "label:按主账号黑名单过滤作者";
  await app.waitFor(filter);
  expect(app.accessibility(filter)?.checked).toBe("true");
  await app.press(filter);
  expect(app.accessibility(filter)?.checked).toBe("false");
  expect(app.enabled("label:检查合作视频作者")).toBe(false);
  expect(app.layout("label:1.25×")?.clipped).toBe(false);
  expect(app.layout("text:1.25×")?.height).toBe(app.layout("text:1×")?.height);
  const theme = "label:纯黑主题";
  expect(app.accessibility(theme)?.checked).toBe("false");
  await app.press(theme);
  expect(app.accessibility(theme)?.checked).toBe("true");
  expect(preferences).toEqual({ filterBlockedAuthors: false, isPureBlackTheme: true });
  const hide = "label:隐藏订阅中的失效视频";
  expect(app.accessibility(hide)?.checked).toBe("false");
  await app.press(hide);
  expect(app.accessibility(hide)?.checked).toBe("true");
  await app.press("label:1.25×");
  expect(app.accessibility("label:1.25×")?.selected).toBe(true);
  expect(app.accessibility("label:1×")?.selected).toBe(false);
  await app.press("label:返回");
  await app.waitFor("id:home-bar");
});
