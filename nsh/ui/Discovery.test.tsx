import { expect, open, test } from "nsh/test";
import { createAuthorChecks, createDiscoveryList } from "./DiscoveryList";

const video = { bvid: "BV1Kb411W75N", title: "普通视频", author: "作者", cover: null };
const collab = { ...video, bvid: "BV1Kb411W75M", title: "合作视频", checkAuthors: 8 };
const last = { ...video, bvid: "BV1Kb411W75L", title: "最后一条" };
const profile = {
  revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [8, 0, 0, 0], preferences: {},
};

test("filters cooperation before opening a card and preserves the server rank", async () => {
  const calls: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 400, height: 850,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const request = data as Record<string, unknown>;
        if (request.action === "ranking") return { items: [collab, { ...video, position: 4 }], hasMore: false };
        if (request.action === "checkAuthors") {
          calls.push(request);
          return true;
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:排行榜");
  await app.waitFor("label:第 4 名 普通视频");
  expect(app.count(`id:vod-card-${collab.bvid}`)).toBe(0);
  expect(app.count("text:正在核对合作作者…")).toBe(0);
  expect(calls).toEqual([{ action: "checkAuthors", bvid: collab.bvid, roleRevision: 8 }]);
});

test("replaces the grid placeholder with an accessible card after a passing check", async () => {
  const app = await open("./App.tsx", {
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const request = data as Record<string, unknown>;
        if (request.action === "checkAuthors") return false;
        return { items: [collab], hasMore: false };
      },
    } },
  });
  await app.waitFor("label:合作视频");
  expect(app.count("text:正在核对合作作者…")).toBe(0);
});

test("limits empty-page reads and retries only the failed search page", async () => {
  const pages: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 420, height: 760,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const request = data as Record<string, unknown>;
        if (request.action !== "search") return { items: [], hasMore: false };
        pages.push(request.page);
        if (pages.length === 6) throw new Error("补页失败");
        if (request.page === 6) return { items: [last], hasMore: false };
        return { items: [], hasMore: true };
      },
    } },
  });
  await app.type("id:vod-input", "搜索内容");
  await app.press("id:vod-submit");
  await app.waitFor("label:加载更多");
  expect(pages).toEqual([1, 2, 3, 4, 5]);
  await app.press("label:加载更多");
  await app.waitFor("text:补页失败");
  await app.press("label:重试");
  await app.waitFor("text:最后一条");
  expect(pages).toEqual([1, 2, 3, 4, 5, 6, 6]);
});

test("shows ordinary cards immediately, resolves in place and backfills pages with no growth", async () => {
  let reply!: (blocked: boolean) => void;
  const checks = createAuthorChecks(() => new Promise<boolean>((resolve) => { reply = resolve; }));
  const list = createDiscoveryList(checks);
  const pages: number[] = [];
  const loading = list.load(async (page) => {
    pages.push(page);
    if (page === 1) return { items: [collab, video, video], hasMore: true };
    if (page === 2) return { items: [video, { ...collab, bvid: "BV1Kb411W75Q" }], hasMore: true };
    return { items: [last], hasMore: false };
  });
  await Promise.resolve();
  expect(list.items()).toEqual([collab, video]);
  expect(list.loading()).toBe(true);
  reply(false);
  await loading;
  expect(list.items()[0].checkAuthors).toBe(undefined);
  const loadingMore = list.load();
  await Promise.resolve();
  reply(true);
  await loadingMore;
  expect(list.items().map((item) => item.title)).toEqual(["合作视频", "普通视频", "最后一条"]);
  expect(pages).toEqual([1, 2, 3]);
  expect(list.more()).toBe(false);
});

test("shares two slots, joins the same lookup and drops a queued owner on disposal", async () => {
  const running: string[] = [];
  const replies: Array<(blocked: boolean) => void> = [];
  const checks = createAuthorChecks((bvid) => {
    running.push(bvid);
    return new Promise<boolean>((resolve) => replies.push(resolve));
  });
  const feed = createDiscoveryList(checks);
  const related = createDiscoveryList(checks);
  const loading = feed.load(async () => ({ items: [collab, { ...video, checkAuthors: 8 }], hasMore: false }));
  const pending = related.load(async () => ({ items: [collab, { ...last, checkAuthors: 8 }], hasMore: false }));
  await Promise.resolve();
  expect(running).toEqual([collab.bvid, video.bvid]);
  related.dispose();
  replies[0](true);
  replies[1](false);
  await Promise.all([loading, pending]);
  expect(running).toEqual([collab.bvid, video.bvid]);
  expect(feed.items().map((item) => item.bvid)).toEqual([video.bvid]);
});

test("a new generation never uses a late blacklist decision from the previous filter", async () => {
  const replies: Array<(blocked: boolean) => void> = [];
  const checks = createAuthorChecks(() => new Promise<boolean>((resolve) => replies.push(resolve)));
  const list = createDiscoveryList(checks);
  const read = async () => ({ items: [collab], hasMore: false });
  const old = list.load(read);
  await Promise.resolve();
  checks.invalidate();
  const fresh = list.load(read);
  await Promise.resolve();
  expect(replies.length).toBe(2);
  replies[1](true);
  await fresh;
  replies[0](false);
  await old;
  expect(list.items()).toEqual([]);
});

test("a failed author check cannot expose the video or advance the cursor", async () => {
  let attempts = 0;
  const pages: number[] = [];
  const checks = createAuthorChecks(async () => {
    if (++attempts === 1) throw new Error("补查中断");
    return false;
  });
  const list = createDiscoveryList(checks);
  await list.load(async (page) => {
    pages.push(page);
    return { items: [video, collab], hasMore: false };
  });
  expect(list.items()).toEqual([video]);
  expect(list.error()).toBe("补查中断");
  await list.load();
  expect(list.items().map((item) => item.bvid)).toEqual([video.bvid, collab.bvid]);
  expect(pages).toEqual([1, 1]);
});
