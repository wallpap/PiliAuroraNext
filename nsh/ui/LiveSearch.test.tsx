import { expect, open, test } from "nsh/test";

const profile = {
  revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [8, 0, 0, 0], preferences: {},
};
const input = "label:直播间链接或房间号";
const room = { id: "42", title: "琴房", author: "琴师", watched: "2万人看过", cover: null };
const anchor = { id: "42", mid: "9007199254740993", title: "琴师", cover: null, area: "音乐", fans: 12000, streaming: true };
type Query = { action: string; page: number; target: { kind: string }; keyword: string;
  input: string; mid: string; privateRevision?: number };

test("live search keeps room pages and host results when visiting a room and creator space", async () => {
  const queries: unknown[] = [];
  const app = await open("./App.tsx", {
    platform: "android", width: 320, height: 760, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "creator" && q.mid === anchor.mid) return { name: "空间主人" };
        if (q.action === "detail") throw new Error("打开 " + q.input);
        if (q.action !== "search") return { items: [], hasMore: false };
        queries.push([q.keyword, q.target.kind, q.page]);
        if (q.target.kind === "liveUser") return { items: [anchor], hasMore: false, numResults: 1 };
        if (q.page === 1) return { items: [], hasMore: true, numResults: 23 };
        return { items: [room], hasMore: false };
      },
    } },
  });
  await app.press("label:直播");
  await app.press("label:关注直播");
  await app.type(input, " 琴 ");
  await app.press("label:搜索");
  await app.waitFor("label:琴房");
  const author = app.layout("text:琴师")!;
  expect(author.y < app.layout("text:琴房")!.y).toBe(true);
  expect(app.layout("text:2万人看过")?.clipped).toBe(false);
  expect(app.count("text:正在直播 23")).toBe(1);
  await app.press("label:主播");
  await app.waitFor("label:琴师的直播间");
  expect(app.layout("text:分区: 音乐    关注数: 1.2万")?.clipped).toBe(false);
  await app.press("label:琴师的直播间");
  await app.waitFor("text:打开 live42");
  await app.press("id:vod-back");
  await app.press("label:琴师的空间");
  await app.waitFor("text:空间主人");
  await app.press("id:vod-back");
  await app.waitFor("label:琴师的直播间");
  await app.press("label:正在直播");
  await app.waitFor("label:琴房");
  await app.press("id:vod-back");
  await app.waitFor("label:返回推荐");
  expect(app.value(input)).toBe("");
  expect(queries).toEqual([["琴", "live", 1], ["琴", "live", 2], ["琴", "liveUser", 1]]);
});

test("live search keeps the selected tab across edits and resets its count on failed refresh", async () => {
  const queries: string[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 720, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action !== "search") return { items: [], hasMore: false };
        queries.push(q.keyword + " " + q.target.kind);
        if (queries.length === 4) throw new Error("搜索失败");
        if (q.keyword === "琴师") return { items: [anchor], hasMore: false, numResults: 1 };
        return { items: [], hasMore: false, numResults: 0 };
      },
    } },
  });
  await app.press("label:直播");
  await app.type(input, "琴");
  await app.submit(input);
  await app.waitFor("text:未找到直播间");
  await app.press("label:主播");
  await app.waitFor("text:未找到主播");
  await app.type(input, "师");
  await app.submit(input);
  await app.waitFor("label:琴师的直播间");
  expect(app.count("text:主播 1")).toBe(1);
  await app.press("label:刷新搜索");
  await app.waitFor("text:搜索失败");
  expect(app.count("text:主播 1")).toBe(0);
  await app.press("label:重试");
  await app.waitFor("text:主播 1");
  expect(queries).toEqual(["琴 live", "琴 liveUser", "琴师 liveUser", "琴师 liveUser", "琴师 liveUser"]);
});

test("reselecting a live search tab scrolls its current list to the top without reloading", async () => {
  const queries: string[] = [];
  const app = await open("./App.tsx", {
    platform: "android", width: 320, height: 720, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action !== "search") return { items: [], hasMore: false };
        queries.push(q.target.kind);
        const item = q.target.kind === "liveUser" ? anchor : room;
        const items = Array.from({ length: 40 }, (_, i) => ({ ...item, id: String(i + 1), title: item.title + i }));
        return { items, hasMore: false, numResults: items.length };
      },
    } },
  });
  await app.press("label:直播");
  await app.type(input, "琴");
  await app.submit(input);
  for (const [tab, first] of [["正在直播", "琴房0"], ["主播", "琴师0的直播间"]]) {
    if (tab === "主播") await app.press("label:主播");
    const target = "label:" + first;
    await app.waitFor(target);
    const top = app.layout(target)!.y;
    await app.scroll(target, 640);
    expect(app.layout(target)?.y === top).toBe(false);
    await app.press("label:" + tab);
    await app.clock!.runFor(600);
    expect(app.layout(target)?.y).toBe(top);
  }
  expect(queries).toEqual(["live", "liveUser"]);
});

test("clearing a host search discards its pending results and resets the tab for a new keyword", async () => {
  const queries: string[] = [];
  let finish!: (value: unknown) => void;
  const app = await open("./App.tsx", {
    width: 320, height: 720, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action !== "search") return { items: [], hasMore: false };
        queries.push(q.target.kind);
        if (queries.length === 2) return new Promise(reply => { finish = reply; });
        return { items: [q.target.kind === "liveUser" ? anchor : room], hasMore: false };
      },
    } },
  });
  await app.press("label:直播");
  await app.type(input, "琴");
  await app.submit(input);
  await app.press("label:主播");
  await app.press("label:清空");
  await app.type(input, "   ");
  await app.submit(input);
  finish({ items: [anchor], hasMore: false });
  await app.clock!.runFor(100);
  expect(app.count("label:琴师的直播间")).toBe(0);
  expect(app.count("label:推荐直播")).toBe(1);
  await app.type(input, "123琴");
  await app.submit(input);
  await app.waitFor("label:琴房");
  await app.press("label:主播");
  await app.waitFor("label:琴师的直播间");
  await app.press("id:vod-back");
  await app.type(input, "琴房");
  await app.submit(input);
  await app.waitFor("label:琴房");
  expect(queries).toEqual(["live", "liveUser", "live", "liveUser", "live"]);
});

test("main and recommendation role switches replace live results and the feed behind them", async () => {
  let revision = 1;
  const searches: string[] = [];
  const late: Array<(value: unknown) => void> = [];
  const app = await open("./App.tsx", {
    width: 360, height: 720, clock: {},
    host: { handlers: {
      "profile.command": () => ({ ...profile, revision, accounts: ["1", "2"],
        roles: [revision === 1 ? "1" : "2", null, revision === 3 ? "1" : null, null],
        roleRevisions: [revision === 1 ? 8 : 9, 0, revision === 3 ? 4 : 0, 0] }),
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "liveRooms") return { items: [{ ...room, title: "推荐内容" + revision }], hasMore: false };
        if (q.action !== "search") return { items: [], hasMore: false };
        searches.push(q.target.kind);
        if (q.target.kind === "liveUser" && revision < 3) return new Promise(reply => late.push(reply));
        const item = q.target.kind === "liveUser" ? anchor : room;
        return { items: [{ ...item, title: item.title + revision }], hasMore: false };
      },
    } },
  });
  await app.press("label:直播");
  await app.waitFor("label:推荐内容1");
  await app.type(input, "琴");
  await app.submit(input);
  await app.waitFor("label:琴房1");
  await app.press("label:主播");
  for (const next of [2, 3]) {
    await app.setLifecycle("background");
    revision = next;
    await app.setLifecycle("active");
    await app.clock!.runFor(100);
  }
  await app.waitFor("label:琴师3的直播间");
  expect(late.length).toBe(2);
  for (const finish of late) finish({ items: [anchor], hasMore: false });
  await app.clock!.runFor(100);
  expect(app.count("label:琴师的直播间")).toBe(0);
  await app.press("label:正在直播");
  await app.waitFor("label:琴房3");
  await app.press("id:vod-back");
  await app.waitFor("label:推荐内容3");
  expect(searches).toEqual(["live", "liveUser", "liveUser", "liveUser", "live"]);
});

test("live search drops late results after privacy changes and opens numeric IDs directly", async () => {
  const revisions: unknown[] = [];
  let resolve!: (data: unknown) => void;
  let changed = false;
  const app = await open("./App.tsx", {
    width: 380, height: 780, clock: {},
    host: { handlers: {
      "profile.command": () => changed ? { ...profile, revision: 2, roleRevisions: [8, 0, 4, 0], incognito: true } : profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "detail") throw new Error("打开 " + q.input);
        if (q.action !== "search") return { items: [], hasMore: false };
        revisions.push(q.privateRevision ?? null);
        if (!changed) return new Promise(reply => { resolve = reply; });
        return { items: [room], hasMore: false };
      },
    } },
  });
  await app.press("label:直播");
  await app.type(input, "琴");
  await app.press("label:搜索");
  await app.setLifecycle("background");
  changed = true;
  await app.setLifecycle("active");
  await app.waitFor("label:琴房");
  resolve({ items: [{ ...room, title: "过期" }], hasMore: false });
  await app.clock!.runFor(500);
  expect(app.count("label:过期")).toBe(0);
  await app.press("label:清空");
  await app.type(input, "000");
  await app.press("label:打开直播间");
  await app.waitFor("text:请输入有效的直播间号");
  await app.press("label:清空");
  await app.type(input, "0012");
  await app.press("label:打开直播间");
  await app.waitFor("text:打开 live12");
  expect(revisions).toEqual([null, 4]);
});
