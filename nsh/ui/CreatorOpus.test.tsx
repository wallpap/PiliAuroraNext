import { expect, open, test } from "nsh/test";

const image = { id: "9007199254740993", content: "", cover: "https://i0.hdslb.com/photo.jpg@640w.webp", ratio: 1.5, likes: "2万" };
const note = { id: "13", content: "旅行笔记", cover: null, ratio: 1, likes: "32" };
const photo = "label:查看图文 " + image.id;
type Query = {
  action: string; mid: string; roleRevision: number; id: string; page: number; offset: string | null; filter: string;
};

async function space(query: (q: Query) => unknown, platform: "android" | "windows" = "android") {
  const app = await open("./App.tsx", {
    platform, width: 320, height: 800, clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["42"], roles: ["42", null, null, null],
        roleRevisions: [7, 0, 0, 0], preferences: { playRepeat: 0 } },
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "creator") return { name: "旅人" };
        return query(q) ?? { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的空间 UID 42");
  await app.waitFor("label:作者投稿关键词");
  return app;
}

test("space opus keeps cover proportions, preview and detail navigation across pagination retries", async () => {
  const reads: unknown[] = [];
  const app = await space((q) => {
    if (q.action === "creatorOverview") return { filters: [] };
    if (q.action === "creatorOpus") {
      reads.push([q.mid, q.roleRevision, q.page, q.offset, q.filter]);
      if (q.page === 1) return { items: [image, note], offset: "A" };
      if (reads.length === 2) throw new Error("图文分页中断");
      if (q.page === 2) return { items: [note], offset: "B" };
      return { items: [{ ...note, id: "14", content: "沿途风景" }], offset: "A" };
    }
    if (q.action === "dynamicDetail") {
      reads.push([q.id, q.roleRevision]);
      return { id: q.id, author: "旅人", avatar: null, published: "", title: null, text: "图文全文",
        topic: null, pictures: [], video: null, original: null, like: null };
    }
  });
  expect(reads).toEqual([]);
  await app.press("label:图文");
  await app.waitFor(photo);
  expect(app.count("label:图文筛选")).toBe(0);
  expect(app.count("text:2万")).toBe(1);
  const left = app.layout(photo)!;
  const right = app.layout("label:旅行笔记")!;
  expect(left.y).toBe(right.y);
  expect(left.x + left.width < right.x).toBe(true);
  expect(Math.abs(left.height - left.width * image.ratio) < 2).toBe(true);
  expect(right.height < left.height).toBe(true);
  await app.longPress(photo);
  await app.waitFor("id:gallery-image");
  await app.host.send("vod.back");
  await app.waitFor("text:图文分页中断");
  await app.press("label:重试");
  await app.waitFor("label:沿途风景");
  expect(app.count("label:旅行笔记")).toBe(1);
  expect(app.count("label:加载更多")).toBe(0);
  expect(app.layout("label:沿途风景")!.x).toBe(right.x);
  await app.press(photo);
  await app.waitFor("text:图文全文");
  await app.host.send("vod.back");
  await app.waitFor("label:沿途风景");
  expect(reads).toEqual([
    ["42", 7, 1, null, "all"], ["42", 7, 2, "A", "all"], ["42", 7, 2, "A", "all"],
    ["42", 7, 3, "B", "all"], [image.id, 7],
  ]);
});

test("desktop space opus previews covers from the context menu", async () => {
  const app = await space((q) => {
    if (q.action === "creatorOverview") return { filters: [] };
    if (q.action === "creatorOpus") return { items: [{ ...image, likes: null }, { ...note, likes: "0" }], offset: null };
  }, "windows");
  await app.press("label:图文");
  await app.waitFor(photo);
  expect(app.accessibility(photo)?.description || "").toBe("");
  expect(app.accessibility("label:旅行笔记")?.description).toBe("0 赞");
  expect(app.count("text:0")).toBe(1);
  await app.rightClick(photo);
  await app.waitFor("id:gallery-image");
  await app.host.send("vod.back");
  await app.waitFor(photo);
});

for (const platform of ["android", "windows"] as const) {
  test(platform + " back closes the scrolled opus menu before leaving the space", async () => {
    const filters = Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: "分类" + i }));
    const app = await space((q) => {
      if (q.action === "creatorOverview") return { filters };
      if (q.action === "creatorOpus") return { items: [note], offset: null };
    }, platform);
    await app.setViewport(1100, 800);
    await app.press("label:图文");
    await app.press("label:图文筛选");
    await app.setViewport(320, 640);
    await app.scroll("label:图文筛选：分类0", 200);
    expect(app.layout("label:图文筛选：分类6")?.clipped).toBe(false);
    await app.press("label:图文筛选：分类6");
    await app.press("label:图文筛选");
    await app.scroll("label:图文筛选：分类0", 200);
    expect(app.accessibility("label:图文筛选：分类6")?.selected).toBe(true);
    await app.host.send("vod.back");
    expect(app.count("label:图文筛选：分类6")).toBe(0);
    expect(app.accessibility("label:图文筛选")?.description).toBe("分类6");
    await app.host.send("vod.back");
    expect(app.count("label:图文筛选")).toBe(0);
  });
}

test("space opus accepts late filters and discards a previous filter's pending page", async () => {
  const reads: unknown[] = [];
  let showFilters!: (value: unknown) => void;
  let finishPage!: (value: unknown) => void;
  const app = await space((q) => {
    if (q.action === "creatorOverview") return new Promise((resolve) => { showFilters = resolve; });
    if (q.action !== "creatorOpus") return;
    reads.push([q.filter, q.page, q.offset]);
    if (q.filter === "draw") return { items: [], offset: null };
    if (q.page === 1) return { items: [note], offset: "next" };
    if (reads.length > 2) return { items: [image], offset: null };
    return new Promise((resolve) => { finishPage = resolve; });
  });
  await app.press("label:图文");
  await app.waitFor("label:旅行笔记");
  expect(app.count("label:图文筛选")).toBe(0);
  showFilters({ filters: [{ value: "all", label: "全部图文" }, { value: "draw", label: "动态" }, { value: "article", label: "专栏" }] });
  await app.waitFor("label:图文筛选");
  expect(app.layout("label:图文筛选")?.clipped).toBe(false);
  expect(app.accessibility("label:图文筛选")?.description).toBe("全部图文");
  expect(app.count("label:图文筛选：动态")).toBe(0);
  await app.press("label:图文筛选");
  expect(app.count("label:图文筛选：全部图文")).toBe(1);
  expect(app.layout("label:图文筛选：专栏")?.clipped).toBe(false);
  await app.press("label:图文筛选：全部图文");
  expect(app.count("label:图文筛选：动态")).toBe(0);
  await app.press("label:图文筛选");
  await app.press("label:图文筛选：动态");
  await app.waitFor("text:暂无图文");
  finishPage({ items: [image], offset: "late" });
  await app.clock!.runFor(50);
  expect(app.count(photo)).toBe(0);
  expect(app.count("label:加载更多")).toBe(0);
  expect(app.accessibility("label:图文筛选")?.description).toBe("动态");
  await app.press("label:图文筛选");
  expect(app.accessibility("label:图文筛选：动态")?.selected).toBe(true);
  await app.press("label:图文筛选：全部图文");
  await app.waitFor("label:旅行笔记");
  await app.waitFor(photo);
  expect(reads).toEqual([["all", 1, null], ["all", 2, "next"], ["draw", 1, null], ["all", 1, null], ["all", 2, "next"]]);
});

test("retrying unavailable filters preserves the current opus page and cursor", async () => {
  const reads: unknown[] = [];
  let attempts = 0;
  const app = await space((q) => {
    if (q.action === "creatorOverview") {
      if (++attempts === 1) throw new Error("主页加载失败");
      return { filters: [{ value: "draw", label: "动态" }] };
    }
    if (q.action === "creatorOpus") {
      reads.push([q.page, q.offset]);
      return q.page === 1 ? { items: [note], offset: "next" } : { items: [image], offset: null };
    }
  });
  await app.press("label:图文");
  await app.waitFor("label:旅行笔记");
  await app.press("label:重试图文筛选");
  await app.waitFor("label:图文筛选");
  expect(app.count("label:重试图文筛选")).toBe(0);
  await app.waitFor(photo);
  expect(app.count("label:旅行笔记")).toBe(1);
  expect(reads).toEqual([[1, null], [2, "next"]]);
});

test("refreshing opus retries failed filters once without reloading healthy filters", async () => {
  let attempts = 0;
  let pages = 0;
  const app = await space((q) => {
    if (q.action === "creatorOverview") {
      if (++attempts === 1) throw new Error("断开连接");
      return { filters: [{ value: "draw", label: "动态" }] };
    }
    if (q.action === "creatorOpus") {
      ++pages;
      return { items: [note], offset: null };
    }
  });
  await app.press("label:图文");
  await app.waitFor("label:重试图文筛选");
  await app.press("label:刷新图文");
  await app.waitFor("label:图文筛选");
  await app.press("label:刷新图文");
  await app.waitFor("label:旅行笔记");
  expect([attempts, pages]).toEqual([2, 3]);
});

test("space opus clears a removed filter after refreshing the overview", async () => {
  const reads: string[] = [];
  let filters = [{ value: "article", label: "专栏" }];
  const app = await space((q) => {
    if (q.action === "creatorOverview") return { filters };
    if (q.action === "creatorOpus") {
      reads.push(q.filter);
      return { items: [q.filter === "all" ? note : image], offset: null };
    }
  });
  await app.press("label:图文");
  await app.press("label:图文筛选");
  await app.press("label:图文筛选：专栏");
  await app.waitFor(photo);
  filters = [];
  await app.press("label:主页");
  await app.press("label:刷新空间主页");
  await app.press("label:投稿");
  await app.press("label:图文");
  await app.waitFor("label:旅行笔记");
  expect(app.count("label:图文筛选")).toBe(0);
  expect(reads).toEqual(["all", "article", "all"]);
});
