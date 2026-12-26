import { expect, open, test } from "nsh/test";

const clip = { bvid: "BV1xx411c7mD", author: "旅人", title: "夜航纪录", cover: null };
const post = { id: "9007199254740993", mid: "42", author: "旅人", text: "夜航日志", pictures: [] };
const empty = { items: [], hasMore: false };
type Request = {
  action: string; mid: string; page: number; keyword: string; order: string; roleRevision: number | null;
  input: string; id: string; offset: string | null; feed: { search: { keyword: string; mid: string; page: number } };
};

async function launch(reply: (query: Request) => unknown, guest = false) {
  const app = await open("./App.tsx", {
    width: guest ? 1060 : 320, height: 760, platform: guest ? "windows" : "android", clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["42"], roles: [guest ? null : "42", null, null, null],
        roleRevisions: [7, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Request;
        if (q.action === "creator") return { name: "旅人" };
        if (q.action === "creatorVideos" && !q.keyword) return empty;
        return reply(q) ?? empty;
      },
    } },
  });
  if (guest) {
    await app.press("label:搜索");
    await app.type("id:vod-input", "42");
    await app.press("id:vod-submit");
    await app.press("label:打开 UID 42 的空间");
  } else {
    await app.press("label:我的");
    await app.press("label:我的空间 UID 42");
  }
  await app.type("label:作者投稿关键词", "未提交的投稿筛选");
  await app.press("label:搜索空间");
  await app.waitFor("label:空间搜索关键词");
  return app;
}

test("searches a creator's videos and posts independently and restores both results and the archive draft", async () => {
  const videos: unknown[] = [];
  const posts: unknown[] = [];
  const app = await launch((q) => {
    if (q.action === "creatorVideos") {
      videos.push([q.mid, q.roleRevision, q.keyword, q.order, q.page]);
      if (q.page === 1) return { items: [clip], count: 2, hasMore: true };
      return { items: [clip, { ...clip, bvid: "BV1Kb411W75N", title: "夜航下集" }], hasMore: false };
    }
    if (q.action === "dynamics") {
      const { mid, keyword, page } = q.feed.search;
      posts.push([mid, q.roleRevision, keyword, page, q.offset]);
      if (page === 1) return { items: [post], offset: "next+/", total: 2 };
      if (posts.length === 2) throw new Error("动态搜索中断");
      if (page === 2) return { items: [post], offset: "last" };
      return { items: [{ ...post, id: "12", text: "夜航后记" }], offset: "next+/" };
    }
    if (q.action === "dynamicDetail") return { ...post, id: q.id, text: "动态全文 " + q.id };
    if (q.action === "detail") throw new Error("视频入口 " + q.input);
  });
  expect(app.enabled("label:搜索")).toBe(false);
  expect(app.count("text:搜索「旅人」的动态、视频")).toBe(1);
  await app.type("label:空间搜索关键词", "  夜航  ");
  await app.press("label:搜索");
  await app.waitFor("text:视频 2");
  await app.waitFor("text:动态 2");
  expect(app.layout("label:刷新搜索结果")?.clipped).toBe(false);
  await app.press("label:加载更多");
  await app.waitFor("text:夜航下集");
  await app.press("id:vod-card-" + clip.bvid);
  await app.waitFor("text:视频入口 " + clip.bvid);
  await app.press("id:vod-back");
  await app.press("label:空间搜索动态");
  await app.waitFor("text:动态搜索中断");
  await app.press("label:重试");
  await app.waitFor("label:旅人的动态，夜航后记");
  expect(app.count("label:旅人的动态，夜航日志")).toBe(1);
  expect(app.count("label:加载更多")).toBe(0);
  await app.press("label:旅人的动态，夜航后记");
  await app.waitFor("text:动态全文 12");
  await app.host.send("vod.back");
  await app.waitFor("label:旅人的动态，夜航后记");
  expect(app.accessibility("label:空间搜索动态")?.selected).toBe(true);
  await app.press("label:空间搜索视频");
  await app.waitFor("text:夜航下集");
  await app.host.send("vod.back");
  expect(app.value("label:作者投稿关键词")).toBe("未提交的投稿筛选");
  expect(videos).toEqual([["42", 7, "夜航", "relevance", 1], ["42", 7, "夜航", "relevance", 2]]);
  expect(posts).toEqual([
    ["42", 7, "夜航", 1, null], ["42", 7, "夜航", 2, "next+/"],
    ["42", 7, "夜航", 2, "next+/"], ["42", 7, "夜航", 3, "last"],
  ]);
});

test("guest space search drops both late result sets and waits to backfill the hidden tab", async () => {
  const calls: unknown[] = [];
  let oldVideos!: (v: unknown) => void;
  let oldPosts!: (v: unknown) => void;
  const app = await launch((q) => {
    if (q.action === "creatorVideos") {
      calls.push([q.keyword, q.mid, q.roleRevision]);
      if (q.keyword === "旧") return new Promise((resolve) => { oldVideos = resolve; });
      return { ...empty, count: 0 };
    }
    if (q.action === "dynamics") {
      const { page, mid, keyword } = q.feed.search;
      calls.push([keyword, mid, q.roleRevision, page]);
      if (keyword === "旧") return new Promise((resolve) => { oldPosts = resolve; });
      if (page === 1) return { items: [], offset: "B", total: 1 };
      return { items: [post], offset: null };
    }
  }, true);
  await app.type("label:空间搜索关键词", "旧");
  await app.press("label:搜索");
  await app.press("label:清空");
  await app.type("label:空间搜索关键词", "新");
  await app.press("label:搜索");
  await app.waitFor("text:没有找到匹配的视频");
  oldVideos({ items: [clip], count: 90, hasMore: true });
  oldPosts({ items: [{ ...post, text: "旧内容" }], total: 99, offset: "A" });
  await app.clock!.runFor(50);
  expect(app.count("text:视频 0")).toBe(1);
  expect(app.count("text:动态 1")).toBe(1);
  expect(app.count("text:夜航纪录")).toBe(0);
  expect(calls).toEqual([["旧", "42", null], ["旧", "42", null, 1], ["新", "42", null], ["新", "42", null, 1]]);
  await app.press("label:空间搜索动态");
  await app.waitFor("label:旅人的动态，夜航日志");
  expect(app.count("text:旧内容")).toBe(0);
  expect(calls[4]).toEqual(["新", "42", null, 2]);
  await app.type("label:空间搜索关键词", "增补");
  expect(app.count("label:空间搜索动态")).toBe(0);
  await app.press("label:清空");
  await app.press("label:清空");
  await app.waitFor("label:搜索空间");
});
