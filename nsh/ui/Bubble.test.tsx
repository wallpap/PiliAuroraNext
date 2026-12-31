import { expect, open, test } from "nsh/test";

const id = "9007199254740993";
const url = "https://www.bilibili.com/bubble/home/" + id;
const catalog = {
  title: "旅途", categories: [{ id: "0", name: "全部" }, { id: "42", name: "游记" }],
  sorts: [{ value: 1, name: "新回复" }, { value: 2, name: "新发布" }], sort: 1,
};
function page(title: string, count = 1, total = count) {
  const items = Array.from({ length: count }, (_, index) => ({
    id: "12345678901234567" + String(index).padStart(2, "0"), title: title + index, time: "昨天",
  }));
  return { items, received: count, total, catalog };
}

type Query = { action: string; input: string; id: string; roleRevision: number | null; subject?: unknown;
  sort: number | null; category: string | null; page: number };
async function start(read: (query: Query) => unknown, options: {
  revision?: () => number; windows?: boolean; input?: boolean; opus?: (url: string) => unknown;
} = {}) {
  const requests: Query[] = [];
  const app = await open("./App.tsx", {
    platform: options.windows ? "windows" : "android", width: 320, height: 520, clock: {},
    host: { params: options.input ? {} : { startVideo: url }, handlers: {
      "profile.command": () => {
        const revision = options.revision?.();
        return { revision: revision ?? 1, accounts: revision ? ["81"] : [], roles: [revision ? "81" : null],
          roleRevisions: [revision ?? 0], preferences: {} };
      },
      "vod.query": (data: unknown) => {
        const q = data as Query;
        requests.push(q);
        if (q.action === "detail" && q.input.includes("/opus/")) return options.opus?.(q.input);
        if (q.action === "detail") return { bubble: q.input.split("/").pop() };
        if (q.action === "bubble") return read(q);
        if (q.action === "dynamicDetail") return { id: q.id, author: "旅人", avatar: null, published: "",
          title: null, text: "动态摘要", opus: true, topic: null, pictures: [], video: null, original: null, like: null };
        return { items: [], hasMore: false };
      },
    } },
  });
  if (options.input) {
    await app.type("id:vod-input", url);
    await app.submit("id:vod-input");
  }
  return { app, requests, reads: () => requests.filter(q => q.action === "bubble") };
}

test("bubble link opens from search, retries the same page, counts raw rows and opens the exact post", async () => {
  let failed = false;
  const { app, requests, reads } = await start(q => {
    if (q.page === 1) return page("沿途", 1, 3);
    if (!failed) {
      failed = true;
      throw new Error("续页中断");
    }
    return { ...page("沿途", 2, 3), catalog: null };
  }, { input: true, windows: true });
  await app.waitFor("text:续页中断");
  expect(app.count("text:旅途小站")).toBe(1);
  expect(app.layout("label:排序")?.clipped).toBe(false);
  expect(app.accessibility("label:沿途0")?.description).toBe("昨天");
  await app.press("label:重试");
  await app.waitFor("label:沿途1");
  expect(app.count("label:沿途0")).toBe(1);
  await app.setViewport(1024, 640);
  expect(app.layout("label:沿途1")!.x > app.layout("label:沿途0")!.x).toBe(true);
  await app.press("label:沿途1");
  await app.waitFor("text:动态摘要");
  await app.host.send("vod.back");
  await app.waitFor("label:沿途1");
  expect(requests.filter(q => q.action === "dynamicDetail").map(q => q.id)).toEqual(["1234567890123456701"]);
  expect(requests.some(q => q.action === "search")).toBe(false);
  expect(reads().map(q => [q.id, q.roleRevision, q.category, q.sort, q.page])).toEqual([
    [id, null, null, null, 1], [id, null, null, null, 2], [id, null, null, null, 2],
  ]);
  await app.press("id:vod-back");
  await app.waitFor("id:vod-input");
});

test("bubble tabs keep independent scroll and same-directory refresh, retire removed categories and tap to top", async () => {
  let version = 0;
  const { app, reads } = await start(q => {
    if (q.category) return { ...page("游记", 32), catalog: null };
    if (++version < 3) return page("沿途", 32);
    return { ...page("更新"), catalog: { ...catalog, categories: [{ id: "0", name: "全部" }, { id: "9", name: "精选" }] } };
  });
  await app.waitFor("label:沿途0");
  await app.scroll("id:bubble-posts-all", 560);
  const position = app.layout("label:沿途11")!.y;
  await app.press("label:游记");
  await app.waitFor("label:游记0");
  await app.scroll("id:bubble-posts-42", 672);
  const other = app.layout("label:游记13")!.y;
  await app.press("label:全部");
  expect(app.layout("label:沿途11")?.y).toBe(position);
  await app.press("label:刷新小站");
  await app.press("label:游记");
  expect(app.layout("label:游记13")?.y).toBe(other);
  await app.press("label:游记13");
  await app.waitFor("text:动态摘要");
  await app.host.send("vod.back");
  expect(app.layout("label:游记13")?.y).toBe(other);
  await app.press("label:游记");
  await app.wait(500);
  expect(app.layout("label:游记0")?.clipped).toBe(false);
  await app.press("label:全部");
  await app.press("label:刷新小站");
  await app.waitFor("label:精选");
  await app.press("label:精选");
  expect(reads().map(q => q.category)).toEqual([null, "42", null, null, "9"]);
});

test("bubble posts keep the summary on full-text errors and use the opus URL and draw discussion when retried", async () => {
  const post = "1234567890123456700";
  const address = "https://www.bilibili.com/opus/" + post;
  const attempts: string[] = [];
  const { app, requests, reads } = await start(() => page("沿途"), {
    opus(input) {
      attempts.push(input);
      if (attempts.length <= 2) throw new Error("需要额外验证");
      return { article: { id: post, title: "山中", author: "旅人", opusSubject: { draw: "9007199254740999" },
        blocks: [{ kind: "text", text: "长图文正文" }], truncated: false } };
    },
  });
  await app.waitFor("label:沿途0");
  await app.press("label:沿途0");
  await app.press("label:阅读图文全文");
  await app.waitFor("text:需要额外验证");
  await app.press("id:vod-back");
  await app.waitFor("text:动态摘要");
  await app.press("label:阅读图文全文");
  await app.press("label:重试");
  await app.waitFor("text:长图文正文");
  await app.press("label:复制链接");
  expect(app.clipboard()).toBe(address);
  await app.press("label:外部打开");
  expect(app.openedUrls()).toEqual([address]);
  await app.press("label:评论");
  await app.waitFor("text:图文评论");
  expect(requests.filter(q => q.action === "comments").map(q => q.subject)).toEqual([{ draw: "9007199254740999" }]);
  await app.host.send("vod.back");
  await app.host.send("vod.back");
  await app.waitFor("text:动态摘要");
  await app.host.send("vod.back");
  await app.waitFor("label:沿途0");
  expect(attempts).toEqual([address, address, address]);
  expect(reads().length).toBe(1);
});

test("bubble sorting dismisses on back and replaces the whole query including pending tab reads", async () => {
  let finish!: (response: unknown) => void;
  const { app, reads } = await start(q => {
    if (q.sort === 2) return { ...page(q.category ? "新分类" : "最新"), catalog: { ...catalog, sort: 2 } };
    if (q.category) return new Promise(resolve => { finish = resolve; });
    return page("沿途");
  });
  await app.waitFor("label:排序");
  await app.press("label:游记");
  await app.press("label:排序");
  expect(app.accessibility("label:新回复")?.selected).toBe(true);
  await app.host.send("vod.back");
  expect(app.count("label:新发布")).toBe(0);
  await app.press("label:排序");
  await app.press("label:新发布");
  await app.waitFor("label:最新0");
  expect(app.accessibility("label:全部")?.selected).toBe(true);
  finish(page("旧分类"));
  await app.press("label:游记");
  await app.waitFor("label:新分类0");
  expect(app.count("label:旧分类0")).toBe(0);
  expect(reads().map(q => [q.category, q.sort])).toEqual([[null, null], ["42", null], [null, 2], ["42", 2]]);
});

test("bubble refresh retains posts on failure and discards old credentials and retired Android links", async () => {
  let revision = 7;
  let finish!: (response: unknown) => void;
  let oldReads = 0;
  const { app, reads } = await start(q => {
    if (q.id === "23") return { ...page("空", 0), catalog: { title: null, categories: [], sorts: [], sort: null } };
    if (q.roleRevision === 8) return page("新账号");
    if (++oldReads === 1) return page("原帖");
    if (oldReads === 2) throw new Error("刷新失败");
    return new Promise(resolve => { finish = resolve; });
  }, { revision: () => revision });
  await app.waitFor("label:原帖0");
  await app.press("label:刷新小站");
  await app.waitFor("text:刷新失败");
  expect(app.count("label:原帖0")).toBe(1);
  await app.press("label:重试");
  await app.setLifecycle("background");
  revision = 8;
  await app.setLifecycle("active");
  await app.waitFor("label:新账号0");
  finish(page("失效", 1, 2));
  await app.press("label:排序");
  await app.host.send("vod.open", "https://m.bilibili.com/bubble/home/23");
  await app.waitFor("text:暂无帖子");
  expect(app.count("label:排序")).toBe(0);
  expect(app.count("label:新回复")).toBe(0);
  expect(reads().map(q => [q.id, q.roleRevision])).toEqual([[id, 7], [id, 7], [id, 7], [id, 8], ["23", 8]]);
});
