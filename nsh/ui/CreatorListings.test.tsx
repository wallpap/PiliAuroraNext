import { expect, open, test } from "nsh/test";

const cover = "https://i0.hdslb.com/cover.jpg";
const first = { id: "14", title: "夏日来信", cover };
const second = { id: "15", title: "秋日来信", cover: null };
const third = { id: "16", title: "冬日来信", cover };
const video = { bvid: "BV1Kb411W75N", title: "正片", author: "旅人", cover };
const page = (...items: unknown[]) => ({ items, hasMore: false });
type Query = { action: string; kind: string; mid: string; page: number; roleRevision: number | null; input: string; id: string };

async function space(entry: "guest" | "own", query: (request: Query) => unknown, platform: "android" | "windows" = "android") {
  const app = await open("./App.tsx", {
    platform, width: platform === "android" ? 320 : 1100, height: 960, clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["42"], roles: [entry === "own" ? "42" : null, null, null, null],
        roleRevisions: [7, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "creator") return { name: "旅人" };
        if (q.action === "search") return page(video);
        return query(q) ?? page();
      },
    } },
  });
  if (entry === "guest") {
    await app.type("id:vod-input", "81");
    await app.press("id:vod-submit");
    await app.press("label:打开 UID 81 的空间");
  } else {
    await app.press("label:我的");
    await app.press("label:我的空间 UID 42");
  }
  await app.waitFor("label:追番");
  expect(app.layout("label:追番")?.clipped).toBe(false);
  expect(app.layout("label:课堂")?.clipped).toBe(false);
  return app;
}

test("guest bangumi adapts its grid and retries after a duplicate page until the unique total is reached", async () => {
  const reads: unknown[] = [];
  const app = await space("guest", (q) => {
    if (q.action !== "creatorListing") return;
    reads.push([q.mid, q.kind, q.page, q.roleRevision]);
    if (q.page === 1) return { items: [first, second], hasMore: true, itemCount: 3 };
    if (q.page === 2) return { items: [second], hasMore: true };
    if (reads.length === 3) throw new Error("追番分页中断");
    return { items: [second, third], hasMore: true };
  });
  expect(reads).toEqual([]);
  await app.press("label:追番");
  await app.waitFor("label:夏日来信");
  await app.longPress("label:夏日来信");
  await app.waitFor("id:gallery-image");
  await app.host.send("vod.back");
  await app.waitFor("text:追番分页中断");
  expect(app.count("label:秋日来信")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("label:冬日来信");
  expect(app.count("label:秋日来信")).toBe(1);
  expect(app.count("label:加载更多")).toBe(0);
  const left = app.layout("label:夏日来信")!;
  const right = app.layout("label:秋日来信")!;
  expect(left.y).toBe(right.y);
  expect(left.x + left.width < right.x).toBe(true);
  expect(app.layout("label:冬日来信")!.y > left.y).toBe(true);
  await app.setViewport(1100, 960);
  await app.clock!.runFor(50);
  expect(app.layout("label:冬日来信")!.y).toBe(app.layout("label:夏日来信")!.y);
  expect(reads).toEqual([1, 2, 3, 3].map((n) => ["81", "bangumi", n, null]));
});

test("desktop bangumi previews on secondary click and opens the keyboard-focused card on Enter", async () => {
  const opened: string[] = [];
  const app = await space("own", (q) => {
    if (q.action === "creatorListing") return page(first, second);
    if (q.action === "detail") {
      opened.push(q.input);
      return { video, isSeason: true, parts: [] };
    }
  }, "windows");
  await app.press("label:追番");
  await app.waitFor("role:button[夏日来信]");
  expect(app.accessibility("label:秋日来信")?.role).toBe("button");
  await app.rightClick("label:夏日来信");
  await app.waitFor("id:gallery-image");
  expect(opened).toEqual([]);
  await app.press("label:关闭图片");
  await app.hover("label:追番");
  const background = () => app.viewStyle("label:夏日来信")?.backgroundColor;
  const initial = background();
  for (let i = 0; i < 40 && background() === initial; i++) await app.keyboard.press("tab");
  expect(background() !== initial).toBe(true);
  await app.keyboard.press("enter");
  expect(opened).toEqual(["ss14"]);
});

test("own bangumi refreshes on return only after a confirmed unfollow in season detail", async () => {
  let following = true;
  const reads: unknown[] = [];
  const opened: string[] = [];
  const app = await space("own", (q) => {
    if (q.action === "creatorListing") {
      reads.push([q.mid, q.kind, q.page, q.roleRevision]);
      return following ? page(first) : page();
    }
    if (q.action === "detail") {
      opened.push(q.input);
      return { video, isSeason: true, selected: "22", season: { id: first.id, kind: 1, roleRevision: 7 },
        parts: [{ cid: "66", episodeId: "22", title: "第一集" }] };
    }
    if (q.action === "episodeMedia") return { ticket: opened.length };
    if (q.action === "seasonFollow") return following;
    if (q.action === "setSeasonFollow") {
      expect(q).toEqual({ action: "setSeasonFollow", id: first.id, selected: false, roleRevision: 7 });
      following = false;
      return false;
    }
  });
  await app.press("label:追番");
  await app.press("label:夏日来信");
  await app.waitFor("label:取消追番");
  await app.press("id:vod-back");
  await app.press("label:夏日来信");
  await app.press("label:取消追番");
  await app.waitFor("label:追番");
  expect(opened).toEqual(["ss14", "ss14"]);
  expect(reads).toEqual([["42", "bangumi", 1, 7]]);
  await app.press("id:vod-back");
  await app.waitFor("text:暂无追番");
  expect(reads).toEqual([["42", "bangumi", 1, 7], ["42", "bangumi", 1, 7]]);
});

test("articles keep earlier pages on retry and route matching cv and opus IDs independently", async () => {
  const id = "9007199254740993";
  const article = { id, opus: false, title: "旅行手记", cover, published: "昨天", views: 12345, replies: 0 };
  const opus = { ...article, opus: true, title: "徒步随笔", cover: null };
  const reads: unknown[] = [];
  const opened: unknown[] = [];
  const app = await space("guest", (q) => {
    if (q.action === "creatorListing") {
      reads.push([q.mid, q.kind, q.page, q.roleRevision]);
      if (q.page === 1) return { items: [article], hasMore: true };
      if (reads.length === 2) throw new Error("专栏分页中断");
      return page(article, opus);
    }
    if (q.action === "detail") {
      opened.push(q.input);
      return { article: { id, title: article.title, author: "旅人", truncated: false,
        blocks: [{ kind: "text", text: "完整专栏正文" }] } };
    }
    if (q.action === "dynamicDetail") {
      opened.push([q.id, q.roleRevision]);
      return { id, author: "旅人", text: "完整图文正文", pictures: [] };
    }
  });
  await app.press("label:专栏");
  await app.waitFor("label:旅行手记");
  expect(app.accessibility("label:旅行手记")?.description).toBe("昨天，12345 次阅读，0 条评论");
  expect(app.layout("label:旅行手记 >> text:1.2万")?.clipped).toBe(false);
  expect(app.layout("label:旅行手记 >> text:0")?.clipped).toBe(false);
  await app.longPress("label:旅行手记");
  await app.waitFor("id:gallery-image");
  await app.press("label:关闭图片");
  await app.waitFor("text:专栏分页中断");
  expect(app.count("label:旅行手记")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("label:徒步随笔");
  expect(app.count("label:旅行手记")).toBe(1);
  await app.setViewport(1100, 960);
  await app.clock!.runFor(50);
  const left = app.layout("label:旅行手记")!;
  const right = app.layout("label:徒步随笔")!;
  expect(left.y).toBe(right.y);
  expect(left.x + left.width < right.x).toBe(true);
  await app.press("label:旅行手记");
  await app.waitFor("text:完整专栏正文");
  await app.press("id:vod-back");
  await app.press("label:徒步随笔");
  await app.waitFor("text:完整图文正文");
  await app.host.send("vod.back");
  await app.waitFor("label:徒步随笔");
  await app.press("label:主页");
  await app.press("label:投稿");
  await app.waitFor("label:徒步随笔");
  expect(app.accessibility("label:专栏")?.selected).toBe(true);
  expect(opened).toEqual(["cv" + id, [id, null]]);
  expect(reads).toEqual([1, 2, 2].map((n) => ["81", "article", n, null]));
});
