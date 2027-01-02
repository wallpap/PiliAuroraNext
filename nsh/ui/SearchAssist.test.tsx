import { expect, open, test } from "nsh/test";
import { createSearchAssist, hasTitleRules } from "./SearchAssist";

type Request = { action: string; operation?: string; revision: number; keyword: string;
  preferences: { searchSuggestion?: boolean; recordSearchHistory?: boolean } };
async function start(options: {
  history?: string[];
  preferences?: Request["preferences"];
  suggest?: (word: string) => string[];
  fail?: (operation: string) => boolean;
} = {}) {
  let words = options.history ?? [];
  let revision = 7;
  let preferences = options.preferences ?? {};
  const status = () => ({ revision, accounts: [], roles: [null, null, null, null],
    roleRevisions: [0, 0, 0, 0], preferences });
  const suggestions: Request[] = [];
  const edits: Request[] = [];
  const searches: string[] = [];
  const app = await open("./App.tsx", {
    width: 390, height: 830, clock: {},
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as Request;
        if (q.action === "setPreferences") {
          if (options.fail?.("setPreferences")) throw new Error("disk");
          preferences = { ...preferences, ...q.preferences };
          ++revision;
        }
        if (q.action !== "searchHistory") return status();
        edits.push(q);
        if (options.fail?.(q.operation!)) throw new Error("disk");
        if (q.operation === "record") words = [q.keyword, ...words.filter((word) => word !== q.keyword)];
        if (q.operation === "remove") words = words.filter((word) => word !== q.keyword);
        if (q.operation === "clear") words = [];
        return words;
      },
      "vod.query": (data: unknown) => {
        const q = data as Request;
        if (q.action === "searchBoard") return [];
        if (q.action === "searchSuggestions") {
          suggestions.push(q);
          return options.suggest?.(q.keyword) ?? [q.keyword + " 联想"];
        }
        if (q.action === "detail") throw new Error("打开视频");
        if (q.action === "search") searches.push(q.keyword);
        return { items: [], hasMore: false };
      },
    } },
  });
  return { app, suggestions, searches, edits, wait: (ms: number) => app.clock!.runFor(ms) };
}

test("ordinary input matches local history first; remote hints require opt-in and a quiet interval", async () => {
  const { app, suggestions, searches, edits, wait } = await start({
    history: ["Rust 教程", "无关", "Rust"],
    suggest: () => ["RUST 教程", "Rust 入门"],
  });
  await app.type("id:vod-input", "rust");
  await wait(500);
  expect(suggestions).toEqual([]);
  expect(app.count("label:历史：Rust 教程")).toBe(1);
  expect(app.count("label:历史：Rust")).toBe(0);
  await app.press("label:设置");
  await app.press("label:设置分类 内容与互动");
  await app.press("label:在线搜索联想");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await wait(500);
  expect(suggestions).toEqual([]);
  await app.clear("id:vod-input");
  await app.type("id:vod-input", "Rus");
  await wait(130);
  await app.type("id:vod-input", "t");
  await wait(125);
  expect(suggestions).toEqual([]);
  await wait(100);
  expect(suggestions).toEqual([{ action: "searchSuggestions", keyword: "Rust", revision: 8 }]);
  expect(app.count("label:历史：Rust 教程")).toBe(1);
  expect(app.count("label:联想：RUST 教程")).toBe(0);
  expect(app.layout("label:联想：Rust 入门")!.y > app.layout("label:历史：Rust 教程")!.y).toBe(true);
  await app.press("label:联想：Rust 入门");
  expect(searches).toEqual(["Rust 入门"]);
  expect(app.value("id:vod-input")).toBe("Rust 入门");
  expect(app.count("label:收起搜索提示")).toBe(0);
  await app.press("label:刷新");
  await app.press("label:用户");
  expect(edits.map((op) => op.operation)).toEqual(["list", "record"]);
  expect(edits[1].keyword).toBe("Rust 入门");
});

test("rules, links, IDs and cleared or submitted drafts never trigger online hints", async () => {
  const { app, suggestions, searches, edits, wait } = await start({
    preferences: { searchSuggestion: true }, history: ["原词 -排除"],
  });
  for (const term of ["https://b23.tv/x", "BV1Kb411W75A", "av42", "cv123", "CV123", "rl123", "RL123", "123", "“片语", '"词"', "原词 -排"]) {
    await app.clear("id:vod-input");
    await app.type("id:vod-input", term);
    await wait(300);
  }
  await app.press("label:历史：原词 -排除");
  await app.clear("id:vod-input");
  await app.type("id:vod-input", "废弃");
  await app.press("label:清除搜索输入");
  expect(app.value("id:vod-input")).toBe("");
  expect(app.count("label:清除搜索输入")).toBe(0);
  await wait(300);
  await app.type("id:vod-input", "明确提交");
  await app.submit("id:vod-input");
  await wait(300);
  await app.clear("id:vod-input");
  expect(app.accessibility("label:综合")?.selected).toBe(true);
  expect(app.count("label:编辑关键词")).toBe(1);
  await app.type("id:vod-input", "av123");
  await app.press("id:vod-submit");
  await app.waitFor("text:打开视频");
  expect(searches).toEqual(["原词 -排除", "明确提交"]);
  expect(edits.filter((q) => q.operation === "record").map((q) => q.keyword)).toEqual(searches);
  expect(suggestions).toEqual([]);
});

test("editing a submitted word restores it and immediately requests allowed suggestions", async () => {
  const { app, suggestions, searches, edits } = await start({
    preferences: { searchSuggestion: true }, history: ["动画制作"],
  });
  await app.type("id:vod-input", "动画");
  await app.submit("id:vod-input");
  await app.clear("id:vod-input");
  await app.type("id:vod-input", "草稿");
  await app.press("label:编辑关键词");
  expect(app.value("id:vod-input")).toBe("动画");
  expect(app.count("label:历史：动画制作")).toBe(1);
  expect(app.count("label:联想：动画 联想")).toBe(1);
  expect(suggestions.map(q => q.keyword)).toEqual(["动画"]);
  expect(searches).toEqual(["动画"]);
  expect(edits.filter(q => q.operation === "record").length).toBe(1);
  await app.press("id:vod-back");
  await app.waitFor("label:推荐");
});

test("search landing trims suggestions and preserves local matches before online duplicates", async () => {
  const { app, wait, searches, suggestions } = await start({
    preferences: { searchSuggestion: true }, history: [" Rust 教程 ", "Rust 教程"],
    suggest: () => ["  ", " rust ", "RUST 教程", " Rust 入门  "],
  });
  await app.press("id:vod-submit");
  await app.type("id:vod-input", "Rust");
  await wait(250);
  await app.type("id:vod-input", " ");
  await wait(250);
  expect(suggestions.length).toBe(1);
  expect(app.count("label:历史：Rust 教程")).toBe(1);
  expect(app.count("label:联想：RUST 教程")).toBe(0);
  expect(app.count("label:联想：rust")).toBe(0);
  expect(app.layout("label:搜索：Rust")!.height >= 48).toBe(true);
  await app.press("label:联想：Rust 入门");
  expect(searches).toEqual(["Rust 入门"]);
});

test("landing keeps the confirmed setting after a failed save, and recovers from a failed history read", async () => {
  let failRead = true;
  const { app, searches } = await start({ history: ["历史搜索"],
    fail: (op) => op === "setPreferences" || (op === "list" && failRead) });
  await app.press("id:vod-submit");
  await app.waitFor("text:读取搜索历史失败");
  failRead = false;
  await app.press("label:重新读取");
  await app.waitFor("label:重新搜索：历史搜索");
  const toggle = "label:记录本机搜索历史";
  await app.press(toggle);
  await app.waitFor("text:搜索记录设置未保存，请重试");
  expect(app.accessibility(toggle)?.checked).toBe("true");
  await app.type("id:vod-input", "历史");
  await app.press("label:历史：历史搜索");
  expect(searches).toEqual(["历史搜索"]);
});

test("routes complete title rules only when a positive search term remains", () => {
  for (const text of ['"动画 制作"', '动画 -预告', '新歌 －“现场 版”', '曲目 -3', '“诗”', '-x 🐈 米']) {
    expect(hasTitleRules(text)).toBe(true);
  }
  for (const text of ['-排除', '－“只有排除”', '🐈 -词', '未闭合 “片语', 'A-1', 'a -+b', '"引号"紧邻', '测试 “！”']) {
    expect(hasTitleRules(text)).toBe(false);
  }
});

test("one in-flight suggestion coalesces edits and drops late results, even across settings", async () => {
  const finish: Array<(result: string[]) => void> = [];
  const calls: string[] = [];
  const assist = createSearchAssist(({ keyword }) => {
    calls.push(keyword);
    return new Promise((resolve) => finish.push(resolve));
  }, undefined, (run) => { run(); return () => {}; });
  assist.configure({ revision: 1, preferences: { searchSuggestion: true, recordSearchHistory: false } });
  for (const term of ["a", "ab", "abc"]) assist.change(term);
  expect(calls).toEqual(["a"]);
  finish[0](["旧联想"]);
  await Promise.resolve();
  expect(assist.hints()).toEqual([]);
  expect(calls).toEqual(["a", "abc"]);
  assist.change("abcd");
  assist.configure({ revision: 2, preferences: { searchSuggestion: false, recordSearchHistory: false } });
  finish[1](["不再显示"]);
  await Promise.resolve();
  assist.change("新输入");
  expect(assist.hints()).toEqual([]);
  expect(calls).toEqual(["a", "abc"]);
});

test("a failed online lookup keeps local matches and closing the hints does not change the draft", async () => {
  const { app, searches, suggestions, wait } = await start({
    history: ["搜索历史条目"], preferences: { searchSuggestion: true },
    suggest: () => { throw new Error("offline"); },
  });
  await app.type("id:vod-input", "搜索");
  await wait(240);
  expect(suggestions.length).toBe(1);
  expect(app.count("label:历史：搜索历史条目")).toBe(1);
  await app.press("label:收起搜索提示");
  expect(app.count("label:历史：搜索历史条目")).toBe(0);
  await app.submit("id:vod-input");
  expect(searches).toEqual(["搜索"]);
});

test("a late local read cannot replace a committed submission or revive a released page", async () => {
  const finish: Array<(words: string[]) => void> = [];
  const assist = createSearchAssist(async () => [], () => new Promise((resolve) => finish.push(resolve)));
  assist.configure({ revision: 1, preferences: {} });
  assist.change("词");
  assist.remember("新词");
  finish[1](["新词"]);
  await Promise.resolve();
  finish[0](["旧词"]);
  await Promise.resolve();
  expect(assist.history()).toEqual(["新词"]);
  assist.load();
  assist.dispose();
  finish[2](["已离页"]);
  await Promise.resolve();
  expect(assist.history()).toEqual(["新词"]);
  expect(assist.hints()).toEqual([]);
});

test("turning off local recording hides matches but still permits review, reuse, removal and confirmed clear", async () => {
  const { app, edits, searches } = await start({ history: ["旧词", "更多"] });
  await app.press("label:设置");
  await app.press("label:设置分类 内容与互动");
  await app.press("label:记录本机搜索历史");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.type("id:vod-input", "旧");
  expect(app.count("label:历史：旧词")).toBe(0);
  expect(edits.length).toBe(0);
  await app.press("label:我的");
  await app.longPress("label:历史");
  await app.press("label:重新搜索：旧词");
  expect(searches).toEqual(["旧词"]);
  await app.press("id:vod-back");
  await app.press("label:我的");
  await app.longPress("label:历史");
  await app.press("label:删除搜索：旧词");
  expect(app.count("text:旧词")).toBe(0);
  await app.setViewport(360, 640);
  const top = app.layout("text:更多")!.y;
  await app.press("label:清空搜索历史");
  expect(app.layout("text:更多")!.y).toBe(top);
  expect(app.layout("id:confirm-dialog")?.clipped).toBe(false);
  expect(app.layout("label:确认清空")?.clipped).toBe(false);
  expect(app.layout("label:取消")!.y).toBe(app.layout("label:确认清空")!.y);
  await app.press("id:dialog-backdrop", { position: { x: 12, y: 100 } });
  expect(app.count("id:confirm-dialog")).toBe(0);
  await app.press("label:清空搜索历史");
  await app.press("label:取消");
  expect(app.count("text:更多")).toBe(1);
  await app.press("label:清空搜索历史");
  await app.press("label:确认清空");
  await app.waitFor("text:暂无搜索历史");
  await app.press("id:vod-back");
  expect(edits.map((q) => q.operation)).toEqual(["list", "list", "remove", "clear"]);
});

test("history recording waits for a successful save and long press removes without searching", async () => {
  let fail = true;
  const { app, searches, edits } = await start({ history: ["旧词", "保留词"],
    fail: (op) => op === "setPreferences" && fail });
  await app.setViewport(360, 640);
  await app.press("label:我的");
  await app.longPress("label:历史");
  const toggle = "label:记录本机搜索历史";
  expect(app.layout(toggle)?.clipped).toBe(false);
  await app.press(toggle);
  await app.waitFor("text:搜索记录设置未保存，请重试");
  expect(app.accessibility(toggle)?.checked).toBe("true");
  fail = false;
  await app.press(toggle);
  expect(app.accessibility(toggle)?.checked).toBe("false");
  expect(app.count("text:搜索记录设置未保存，请重试")).toBe(0);
  await app.longPress("label:重新搜索：旧词");
  expect(searches).toEqual([]);
  expect(app.count("label:重新搜索：旧词")).toBe(0);
  await app.press("label:重新搜索：保留词");
  expect(searches).toEqual(["保留词"]);
  expect(edits.map((q) => q.operation)).toEqual(["list", "remove"]);
});

test("history chips wrap without hiding the delete target or shortening the submitted word", async () => {
  const word = "搜索".repeat(30);
  const { app, searches } = await start({ history: ["甲", "乙", word] });
  await app.press("label:我的");
  await app.longPress("label:历史");
  const first = app.layout("label:重新搜索：甲")!;
  expect(app.layout("label:重新搜索：乙")!.y).toBe(first.y);
  expect(app.layout(`label:重新搜索：${word}`)!.y > first.y).toBe(true);
  expect(app.layout(`label:删除搜索：${word}`)?.clipped).toBe(false);
  await app.press(`label:重新搜索：${word}`);
  expect(searches).toEqual([word]);
});

test("a failed history edit preserves the last confirmed words and does not block search", async () => {
  const { app, searches } = await start({ history: ["旧词"], fail: (op) => op !== "list" });
  await app.press("label:我的");
  await app.longPress("label:历史");
  await app.press("label:删除搜索：旧词");
  await app.waitFor("text:保存搜索历史失败");
  await app.press("label:重新读取");
  await app.press("label:重新搜索：旧词");
  await app.waitFor("text:保存搜索历史失败");
  expect(searches).toEqual(["旧词"]);
});

test("editing clears visible hints immediately and leaving cancels debounce without resubmitting on return", async () => {
  const { app, suggestions, wait } = await start({ preferences: { searchSuggestion: true } });
  await app.type("id:vod-input", "当前");
  await wait(240);
  expect(app.count("text:当前 联想")).toBe(1);
  await app.type("id:vod-input", "词");
  expect(app.count("text:当前 联想")).toBe(0);
  await app.press("label:我的");
  await app.longPress("label:历史");
  await wait(300);
  await app.press("id:vod-back");
  expect(app.accessibility("label:我的")?.selected).toBe(true);
  await app.press("label:首页");
  await wait(300);
  expect(app.value("id:vod-input")).toBe("当前词");
  expect(suggestions.length).toBe(1);
});
