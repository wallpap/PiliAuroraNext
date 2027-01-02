import { expect, open, test } from "nsh/test";
import type { AccountStatus } from "./Profile";
import { createSearchBoards, type Word } from "./SearchBoards";

const word = (title: string, pinned = false): Word => ({
  keyword: title + " 原词", title, pinned, icon: null, live: false, reason: null,
});

async function start(preferences: Record<string, boolean> = {}, history = ["上次搜索"], incognito = false) {
  let revision = 3;
  const requests: unknown[] = [];
  const edits: string[] = [];
  const submissions: string[] = [];
  let attempts = 0;
  const app = await open("./App.tsx", {
    width: 320, height: 680, clock: {},
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; preferences: Record<string, boolean>; operation: string; keyword: string };
        if (q.action === "setPreferences") {
          preferences = { ...preferences, ...q.preferences };
          revision++;
        }
        if (q.action !== "searchHistory") return { revision, preferences, incognito, accounts: [], roles: [], roleRevisions: [0, 0, 1, 0] };
        edits.push(q.operation);
        if (q.operation === "record") history = [q.keyword, ...history];
        if (q.operation === "remove") history = history.filter((word) => word !== q.keyword);
        if (q.operation === "clear") history = [];
        return history;
      },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; board: string; keyword: string };
        if (q.action === "searchBoard") {
          requests.push(data);
          if (q.board === "ranking") return [word("置顶词", true), word("榜首"), ...Array.from({ length: 29 }, (_, i) => word(`榜单${i + 2}`))];
          if (q.board === "discover") return [{ ...word("新作品"), reason: "大家在看" }];
          if (++attempts === 2) throw new Error("unavailable");
          return [word("热搜词"), { ...word("赛事"), live: true }];
        }
        if (q.action === "searchSuggestions") return ["新联想"];
        if (q.action === "search") submissions.push(q.keyword);
        return { items: [], hasMore: false };
      },
    } },
  });
  return { app, requests, submissions, edits };
}

test("empty search opens the Flutter boards, ranked words search by keyword and unwind through the same readers", async () => {
  const { app, requests, submissions, edits } = await start();
  expect(requests).toEqual([]);
  await app.press("id:vod-submit");
  await app.waitFor("label:搜索：热搜词");
  await app.press("label:视频搜索语法");
  await app.waitFor("label:知道了");
  await app.host.send("vod.back");
  expect(app.count("id:confirm-dialog")).toBe(0);
  expect(app.count("label:搜索：热搜词")).toBe(1);
  expect(requests).toEqual(["trending", "discover"].map((board) => ({ action: "searchBoard", board, revision: 3 })));
  expect(app.layout("label:完整榜单")?.clipped).toBe(false);
  expect(app.layout("label:刷新大家都在搜")?.clipped).toBe(false);
  expect(app.layout("text:大家都在搜")!.y > app.layout("text:搜索历史")!.y).toBe(true);
  expect(app.layout("text:直播中")?.clipped).toBe(false);
  await app.setViewport(960, 640);
  expect(app.layout("text:大家都在搜")!.x > app.layout("label:管理搜索历史")!.x).toBe(true);
  await app.press("label:刷新大家都在搜");
  await app.waitFor("text:刷新失败，已保留上次结果");
  expect(app.count("label:搜索：热搜词")).toBe(1);
  await app.press("label:完整榜单");
  await app.waitFor("text:bilibili热搜");
  expect(app.layout("text:↑")!.y < app.layout("text:1")!.y).toBe(true);
  await app.scroll("id:search-ranking", 810);
  await app.press("label:搜索：榜单18");
  await app.waitFor("label:编辑关键词");
  expect(app.value("id:vod-input")).toBe("榜单18 原词");
  expect(submissions).toEqual(["榜单18 原词"]);
  await app.host.send("vod.back", true);
  await app.waitFor("text:bilibili热搜");
  expect(app.layout("label:搜索：榜单18")?.clipped).toBe(false);
  await app.press("id:vod-back");
  await app.waitFor("text:大家都在搜");
  expect(requests.length).toBe(4);
  expect(edits).toEqual(["list", "record"]);
  await app.press("id:vod-back");
  expect(app.count("id:home-rail")).toBe(1);
});

test("empty field focus allows fast typing and respects disabled boards and recording without exposing saved words", async () => {
  const { app, requests, edits, submissions } = await start({ recordSearchHistory: false, enableSearchRcmd: false });
  await app.type("id:vod-input", "输入中");
  await app.clock!.runFor(300);
  expect(requests).toEqual([]);
  await app.press("label:清除搜索输入");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "大家都在搜");
  await app.press("label:大家都在搜");
  await app.press("id:vod-back"); // clear the settings filter
  await app.press("id:vod-back");
  await app.type("id:vod-input", "");
  await app.clock!.runFor(200);
  expect(app.count("text:未开启搜索记录")).toBe(1);
  expect(app.count("text:上次搜索")).toBe(0);
  expect(app.count("text:搜索发现")).toBe(0);
  expect(app.count("label:完整榜单")).toBe(0);
  await app.type("id:vod-input", "关键词");
  await app.press("label:搜索：关键词");
  expect(submissions).toEqual(["关键词"]);
  expect(requests).toEqual([]);
  expect(edits).toEqual([]);
});

test("typing on the landing page keeps opted-in suggestions and clears back to the same board", async () => {
  const { app, requests } = await start({ searchSuggestion: true });
  await app.press("id:vod-submit");
  await app.type("id:vod-input", "新");
  await app.clock!.runFor(300);
  expect(app.count("label:联想：新联想")).toBe(1);
  expect(app.count("text:大家都在搜")).toBe(0);
  await app.press("label:清除搜索输入");
  expect(app.count("text:大家都在搜")).toBe(1);
  expect(requests.length).toBe(2);
});

test("landing recording toggle loads hidden history on demand and keeps completed boards with the new revision", async () => {
  const { app, requests, edits } = await start({ recordSearchHistory: false });
  await app.press("id:vod-submit");
  await app.waitFor("label:搜索：热搜词");
  const toggle = "label:记录本机搜索历史";
  expect(app.accessibility(toggle)?.checked).toBe("false");
  expect(edits).toEqual([]);
  await app.press(toggle);
  await app.waitFor("label:重新搜索：上次搜索");
  expect(app.accessibility(toggle)?.checked).toBe("true");
  expect(app.layout("label:清空搜索历史")?.clipped).toBe(false);
  await app.press(toggle);
  expect(app.count("text:上次搜索")).toBe(0);
  expect(edits).toEqual(["list"]);
  expect(requests.length).toBe(2);
  await app.press("label:完整榜单");
  expect(requests[2]).toEqual({ action: "searchBoard", board: "ranking", revision: 5 });
  expect(app.layout("text:bilibili热搜")?.clipped).toBe(false);
  expect(app.layout("label:刷新bilibili热搜")?.clipped).toBe(false);
  expect(app.count("id:vod-input")).toBe(0);
  await app.press("id:vod-back");
  await app.press("label:完整榜单");
  expect(requests.length).toBe(3);
});

test("private landing keeps the recording switch disabled and saved words hidden", async () => {
  const { app, edits } = await start({}, ["旧记录"], true);
  await app.press("id:vod-submit");
  await app.waitFor("text:无痕模式下暂停记录");
  expect(app.accessibility("label:记录本机搜索历史")?.disabled).toBe(true);
  expect(app.count("text:旧记录")).toBe(0);
  expect(edits).toEqual([]);
});

test("empty history and a long chip preserve board placement, scroll and the exact submitted word", async () => {
  const term = "历史条目".repeat(24);
  const { app, requests, submissions } = await start({}, [term, ...Array.from({ length: 18 }, (_, i) => term + i)]);
  await app.setViewport(360, 550);
  await app.press("id:vod-submit");
  await app.waitFor(`label:重新搜索：${term}`);
  expect(app.layout(`label:重新搜索：${term}`)?.clipped).toBe(false);
  await app.scroll("id:search-home", 600);
  const before = app.layout("label:搜索：热搜词")!;
  expect(before.clipped).toBe(false);
  await app.type("id:vod-input", "历史");
  expect(app.layout(`label:历史：${term}`)?.clipped).toBe(false);
  await app.press("label:清除搜索输入");
  expect(app.layout("label:搜索：热搜词")?.y).toBe(before.y);
  expect(requests.length).toBe(2);
  await app.scroll("id:search-home", -800);
  await app.press("label:清空搜索历史");
  await app.press("label:确认清空");
  expect(app.count("label:清空搜索历史")).toBe(0);
  expect(app.layout("text:大家都在搜")?.clipped).toBe(false);
  await app.type("id:vod-input", term);
  await app.press(`label:搜索：${term}`);
  expect(submissions).toEqual([term]);
});

test("an empty ranking and a failed refresh can both be retried", async () => {
  let attempt = 0;
  const app = await open("./App.tsx", { width: 320, height: 480, host: { handlers: {
    "profile.command": () => ({ revision: 1, preferences: { recordSearchHistory: false },
      accounts: [], roles: [], roleRevisions: [0, 0, 0, 0] }),
    "vod.query": (data: unknown) => {
      const q = data as { action: string; board: string };
      if (q.action !== "searchBoard") return { items: [], hasMore: false };
      if (q.board !== "ranking") return [];
      ++attempt;
      if (attempt === 1) return [];
      if (attempt === 2) return { items: [] };
      return [word("首位")];
    },
  } } });
  await app.press("id:vod-submit");
  await app.press("label:完整榜单");
  await app.waitFor("text:暂无搜索词");
  await app.press("label:刷新bilibili热搜");
  await app.waitFor("text:加载失败，请刷新重试");
  await app.press("label:刷新bilibili热搜");
  await app.waitFor("label:搜索：首位");
  expect(app.count("text:加载失败，请刷新重试")).toBe(0);
});

test("board refresh is single-flight and disposed readers cannot publish a late account response", async () => {
  let calls = 0;
  let finish!: (value: Word[]) => void;
  const owner = createSearchBoards({ revision: 3, preferences: { enableSearchRcmd: false } } as AccountStatus, () => {
    ++calls;
    return new Promise((resolve) => { finish = resolve; });
  });
  owner.start();
  await owner.trending!.load();
  owner.dispose();
  finish([word("旧账号")]);
  await Promise.resolve();
  owner.expand();
  expect(calls).toBe(1);
  expect(owner.trending!.items()).toEqual([]);
});
