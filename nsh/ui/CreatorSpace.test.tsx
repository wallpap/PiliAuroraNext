import { expect, open, test } from "nsh/test";

const id = "9007199254740993";
const season = { id, kind: "season", title: "山川", cover: "https://i0.hdslb.com/cover.jpg", count: 2, published: 1700000000 };
const series = { ...season, kind: "series", title: "河流", count: 0 };
const first = { bvid: "BV1Kb411W75N", title: "第一集", author: "", cover: null };
const second = { ...first, bvid: "BV1xx411c7mD", title: "第二集" };
const folder = { id, title: "旅途", count: 3, public: true, selected: false };
const subscription = { ...season, author: "星河", authorId: "81", views: 42 };
const page = (...items: unknown[]) => ({ items, hasMore: false });
const clip = { address: first.bvid, title: first.title, cover: null, views: 42, danmaku: 8,
  published: null, badge: null, duration: 60 };
const nextClip = { ...clip, address: second.bvid, title: second.title };
const emptySection = { items: [], count: 0 };
const overview = {
  filters: [], videos: emptySection, favorites: emptySection, articles: emptySection, bangumi: emptySection,
  coins: emptySection, likes: emptySection,
};
type Query = {
  action: string; mid: string; roleRevision: number | null; page: number;
  kind: string; id: string; reverse: boolean; input: string;
  collected: boolean; order: string; keyword: string; cursor?: string; target: unknown;
  request: { kind: string; liked: boolean };
};

async function space(query: (request: Query) => unknown, guest = false, mid = "42") {
  const app = await open("./App.tsx", {
    platform: "android", width: 320, height: 800, clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["42"], roles: [guest ? null : "42", null, null, null],
        roleRevisions: [7, 0, 0, 0], preferences: { playRepeat: 0 } },
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "folderDirectory" && !q.mid) return page();
        if (q.action === "creator") return { name: q.mid === "81" ? "星河的空间" : "旅人" };
        if (q.action === "search") return page(first);
        return query(q) ?? page();
      },
    } },
  });
  if (guest || mid !== "42") {
    await app.type("id:vod-input", mid);
    await app.press("id:vod-submit");
    await app.press("label:打开 UID " + mid + " 的空间");
  } else {
    await app.press("label:我的");
    await app.press("label:我的空间 UID 42");
  }
  await app.waitFor("label:作者投稿关键词");
  return app;
}

test("my dynamics opens the main account timeline even in incognito and does not change other space defaults", async () => {
  const reads: unknown[] = [];
  const app = await open("./App.tsx", {
    platform: "android", width: 360, height: 780,
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["42"], roles: ["42", null, null, null], incognito: true,
        roleRevisions: [7, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Query & { feed: unknown };
        if (q.action === "creator") return { name: "旅人", fans: 1, vipStatus: 1, vipType: 2 };
        if (q.action === "fans") return page({ mid: "81", name: "星河", signature: "" });
        if (q.action === "dynamics") {
          reads.push([q.feed, q.roleRevision]);
          return { items: [{ id: "75", author: "旅人", text: "近况", pictures: [] }], offset: null };
        }
        if (q.action === "creatorVideos") reads.push([q.mid, q.roleRevision]);
        return page();
      },
    } },
  });
  await app.press("label:我的");
  await app.waitFor("label:大会员");
  expect(app.layout("label:大会员")?.clipped).toBe(false);
  expect(reads).toEqual([]);
  await app.press("label:我的动态");
  await app.waitFor("label:旅人的动态，近况");
  expect(reads).toEqual([[{ space: "42" }, 7]]);
  await app.press("label:查看粉丝");
  await app.press("label:查看 星河 的投稿");
  await app.waitFor("label:作者投稿关键词");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.waitFor("label:旅人的动态，近况");
  await app.press("id:vod-back");
  await app.press("label:我的空间 UID 42");
  await app.waitFor("label:作者投稿关键词");
  expect(reads).toEqual([[{ space: "42" }, 7], ["81", 7], ["42", 7]]);
});

test("submission retries reuse the cursor, sort resets it and web queries omit it", async () => {
  const reads: unknown[] = [];
  const cursor = id + ":456";
  const app = await space((q) => {
    if (q.action !== "creatorVideos") return;
    reads.push([q.mid, q.roleRevision, q.order ?? "pubdate", q.keyword, q.page, "cursor" in q ? q.cursor : "web"]);
    if (q.keyword || q.order === "stow") return page(first);
    if (q.order === "click") return { ...page(nextClip), cursor: null, count: 1, playAll: true };
    if (q.page === 1) return { items: [clip], hasMore: true, cursor, count: 2, playAll: true };
    if (reads.length === 2) throw new Error("投稿分页中断");
    return { ...page(clip, nextClip), cursor: null, count: null, playAll: true };
  });
  await app.waitFor("text:投稿分页中断");
  expect(app.count("text:第一集")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("text:第二集");
  expect(app.count("text:第一集")).toBe(1);
  await app.press("label:最多播放");
  expect(app.count("text:第一集")).toBe(0);
  await app.press("label:最多收藏");
  await app.waitFor("text:第一集");
  await app.press("label:最新发布");
  await app.type("label:作者投稿关键词", "山川");
  await app.press("label:搜投稿");
  await app.waitFor("text:投稿搜索 · 山川");
  expect(reads).toEqual([
    ["42", 7, "pubdate", "", 1, ""], ["42", 7, "pubdate", "", 2, cursor],
    ["42", 7, "pubdate", "", 2, cursor], ["42", 7, "click", "", 1, ""],
    ["42", 7, "stow", "", 1, "web"], ["42", 7, "pubdate", "", 1, ""],
    ["42", 7, "pubdate", "", 2, cursor], ["42", 7, "pubdate", "山川", 1, "web"],
  ]);
});

test("guest overview loads on demand and keeps the retried coin list across tab changes", async () => {
  const reads: unknown[] = [];
  const app = await space((q) => {
    if (q.action === "creatorOverview") {
      reads.push([q.mid, q.roleRevision]);
      return { ...overview, coins: { items: [clip], count: 2 } };
    }
    if (q.action === "creatorListing") {
      reads.push([q.mid, q.roleRevision, q.kind, q.page]);
      if (q.page === 1) return { items: [clip], hasMore: true };
      if (reads.length === 3) throw new Error("投币列表中断");
      return page(clip, nextClip);
    }
  }, true, "81");
  expect(reads).toEqual([]);
  await app.press("label:主页");
  await app.waitFor("label:查看更多最近投币的视频");
  expect(reads).toEqual([["81", null]]);
  await app.press("label:查看更多最近投币的视频");
  await app.waitFor("text:投币列表中断");
  expect(app.count("label:第一集")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("label:第二集");
  expect(app.count("label:第一集")).toBe(1);
  await app.host.send("vod.back");
  await app.press("label:投稿");
  await app.waitFor("label:作者投稿关键词");
  await app.press("label:主页");
  await app.press("label:查看更多最近投币的视频");
  await app.waitFor("label:第二集");
  expect(reads).toEqual([["81", null], ["81", null, "coins", 1], ["81", null, "coins", 2], ["81", null, "coins", 2]]);
});

test("my likes fit below the toolbar and refresh each covered view only on return after unliking", async () => {
  const third = { ...clip, address: "av123", title: "第三集" };
  let liked = true;
  const reads: unknown[] = [];
  const opened: string[] = [];
  const app = await space((q) => {
    if (q.action === "creatorOverview") {
      reads.push([q.mid, q.roleRevision]);
      return { ...overview, likes: { items: [liked ? clip : nextClip], count: liked ? 3 : 2, visible: false } };
    }
    if (q.action === "creatorListing") {
      reads.push([q.kind, q.page, q.roleRevision]);
      return liked ? page(clip, nextClip, third) : page(nextClip, third);
    }
    if (q.action === "detail") {
      opened.push(q.input);
      return { aid: "33", video: first, selected: "11", coinLimit: 1, parts: [{ cid: "11", number: 1, title: "首集" }] };
    }
    if (q.action === "media") return { ticket: 1 };
    if (q.action === "videoReaction") {
      if (q.request.kind === "like") liked = q.request.liked;
      return { state: q.request.kind === "read" ? "current" : "confirmed", snapshot: { favorite: false, like: liked, coin: 0 } };
    }
  });
  await app.press("label:主页");
  await app.waitFor("text:仅自己可见");
  await app.press("label:查看更多最近点赞的视频");
  await app.waitFor("label:第三集");
  const toolbar = app.layout("label:刷新最近点赞的视频")!;
  const left = app.layout("label:第一集")!;
  const right = app.layout("label:第二集")!;
  expect(toolbar.y + toolbar.height <= left.y).toBe(true);
  expect(left.width >= 138 && right.width >= 138).toBe(true);
  expect(left.y).toBe(right.y);
  expect(left.x + left.width < right.x).toBe(true);
  expect(app.layout("label:第三集")!.y > left.y).toBe(true);
  await app.press("label:第一集");
  await app.press("label:已点赞");
  await app.waitFor("text:已取消点赞");
  expect(opened).toEqual([first.bvid]);
  const home = ["42", 7];
  const likes = ["likes", 1, 7];
  expect(reads).toEqual([home, likes]);
  await app.press("id:vod-back");
  await app.waitFor("label:第二集");
  expect(app.count("label:第一集")).toBe(0);
  expect(reads).toEqual([home, likes, likes]);
  await app.press("id:vod-back");
  await app.waitFor("label:查看更多最近点赞的视频");
  await app.waitFor("label:第二集");
  expect(reads).toEqual([home, likes, likes, home]);
});

test("guest collections keep mixed IDs separate and retain the archive and directory across back", async () => {
  const reads: unknown[] = [];
  const app = await space((q) => {
    if (q.action === "creatorCollections") {
      reads.push([q.mid, q.page, q.roleRevision]);
      if (q.page === 1) return { items: [season], hasMore: true };
      if (reads.length === 2) throw new Error("合集加载中断");
      return page(season, series);
    }
    if (q.action === "creatorCollectionVideos") {
      reads.push([q.kind, q.id, q.roleRevision]);
      return page();
    }
  }, true);
  expect(reads).toEqual([]);
  await app.type("label:作者投稿关键词", "未提交");
  expect(app.layout("label:全部合集/列表")?.clipped).toBe(false);
  await app.press("label:全部合集/列表");
  await app.waitFor("label:合集 · 山川");
  await app.longPress("label:合集 · 山川");
  await app.waitFor("id:gallery-image");
  await app.host.send("vod.back");
  await app.waitFor("text:合集加载中断");
  await app.press("label:重试");
  await app.waitFor("label:列表 · 河流");
  expect(app.count("label:合集 · 山川")).toBe(1);
  expect(app.count("text:列表: 0")).toBe(1);
  await app.setViewport(1100, 800);
  await app.clock!.runFor(50);
  const left = app.layout("label:合集 · 山川")!;
  const right = app.layout("label:列表 · 河流")!;
  expect(app.layout("id:creator-identity")!.width).toBe(760);
  expect(left.y).toBe(right.y);
  expect(left.x + left.width < right.x).toBe(true);
  await app.press("label:列表 · 河流");
  await app.waitFor("text:暂无视频");
  expect(app.accessibility("label:播放全部")?.disabled).toBe(true);
  await app.press("id:vod-back");
  await app.waitFor("label:列表 · 河流");
  await app.press("label:投稿");
  expect(app.value("label:作者投稿关键词")).toBe("未提交");
  await app.press("label:全部合集/列表");
  await app.waitFor("label:列表 · 河流");
  expect(reads).toEqual([["42", 1, null], ["42", 2, null], ["42", 2, null], ["series", id, null]]);
});

const frame = { generation: 1, source: second.bvid + ":11", ready: true, playing: true,
  failed: false, positionMs: 1000, durationMs: 60000, message: "" };

function playback(q: Query, opened: string[]) {
  if (q.action === "detail") {
    opened.push(q.input);
    return { video: q.input === first.bvid ? first : second, selected: "11", isSeason: false,
      parts: [{ cid: "11", number: 1, title: "正片" }] };
  }
  if (q.action === "media") return { ticket: opened.length };
}

test("play all advances through the submission cursor and keeps the most played order on return", async () => {
  const pages: unknown[] = [];
  const opened: string[] = [];
  const app = await space((q) => {
    if (q.action !== "creatorVideos") return playback(q, opened);
    if (q.order !== "click") return page(first);
    pages.push([q.page, q.cursor]);
    if (q.page === 1) return { items: [nextClip], hasMore: true, cursor: "123", count: 3, playAll: true };
    return { ...page({ ...clip, address: "ep123", title: "番剧" }, clip), cursor: null, count: null, playAll: false };
  });
  await app.press("label:最多播放");
  await app.waitFor("text:第二集");
  await app.press("label:播放全部");
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", frame);
  await app.host.send("preview.player-state", { ...frame, playing: false, ended: true, positionMs: 60000 });
  await app.waitFor("text:正在缓冲…");
  expect(opened).toEqual([second.bvid, first.bvid]);
  await app.press("id:vod-back");
  await app.waitFor("text:第一集");
  expect(app.accessibility("label:最多播放")?.selected).toBe(true);
  expect(app.layout("text:第二集")!.y < app.layout("text:第一集")!.y).toBe(true);
  expect(pages).toEqual([[1, ""], [2, "123"]]);
});

test("play all follows the displayed collection order across a page boundary and back", async () => {
  const pages: unknown[] = [];
  const opened: string[] = [];
  const app = await space((q) => {
    if (q.action === "creatorCollections") return page(season, series);
    if (q.action === "creatorCollectionVideos") {
      pages.push([q.mid, q.roleRevision, q.kind, q.id, q.page, q.reverse]);
      if (q.page === 1) return { items: [q.reverse ? second : first], hasMore: true };
      return page(first);
    }
    return playback(q, opened);
  });
  await app.press("label:全部合集/列表");
  await app.press("label:合集 · 山川");
  await app.waitFor("label:第一集");
  expect(app.layout("label:刷新视频列表")?.clipped).toBe(false);
  await app.press("label:倒序");
  await app.waitFor("label:第二集");
  await app.press("label:播放全部");
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", frame);
  await app.press("label:更多播放选项");
  await app.press("label:播放顺序");
  expect(app.accessibility("label:顺序播放")?.selected).toBe(true);
  await app.press("label:播放列表");
  await app.waitFor("label:播放第 1 条 第二集");
  await app.host.send("vod.back");
  await app.host.send("preview.player-state", { ...frame, playing: false, ended: true, positionMs: 60000 });
  await app.waitFor("text:正在缓冲…");
  expect(opened).toEqual([second.bvid, first.bvid]);
  await app.press("id:vod-back");
  await app.waitFor("label:第一集");
  expect(app.accessibility("label:倒序")?.selected).toBe(true);
  expect(app.layout("label:第二集")!.y < app.layout("label:第一集")!.y).toBe(true);
  await app.host.send("vod.back");
  await app.waitFor("label:合集 · 山川");
  expect(pages).toEqual([
    ["42", 7, "season", id, 1, false], ["42", 7, "season", id, 2, false],
    ["42", 7, "season", id, 1, true], ["42", 7, "season", id, 2, true],
  ]);
});

test("a collapsed folder section pauses duplicate-page reads until reopened", async () => {
  const pages: number[] = [];
  let finish!: (value: unknown) => void;
  const app = await space((q) => {
    if (q.action !== "folderDirectory" || q.collected) return;
    pages.push(q.page);
    if (q.page === 1) return { items: [folder], hasMore: true };
    if (q.page === 2) return new Promise((resolve) => { finish = resolve; });
    return page({ ...folder, id: "82", title: "远方" });
  });
  await app.press("label:收藏");
  await app.waitFor("label:收藏夹 · 旅途");
  await app.press("label:收藏夹");
  finish({ items: [folder], hasMore: true });
  await app.clock!.runFor(50);
  expect(pages).toEqual([1, 2]);
  expect(app.enabled("label:刷新空间收藏")).toBe(true);
  await app.press("label:收藏夹");
  await app.waitFor("label:收藏夹 · 远方");
  expect(app.count("label:收藏夹 · 旅途")).toBe(1);
  expect(pages).toEqual([1, 2, 3]);
});

test("space favorites keep independent sections and restore folder search, order and nested creators", async () => {
  const directory: unknown[] = [];
  const videos: unknown[] = [];
  const states: unknown[] = [];
  const app = await space((q) => {
    if (q.action === "folderDirectory") {
      directory.push([q.mid, q.roleRevision, q.collected, q.page]);
      if (!q.collected) return { ...page(folder), total: 1 };
      if (q.page === 1) return { items: [subscription], hasMore: true, total: 2 };
      if (directory.length === 3) throw new Error("订阅分页中断");
      return page(subscription, { ...folder, kind: "folder", invalid: true, title: "旧收藏" });
    }
    if (q.action === "subscriptionState") states.push(q.target);
    if (q.action === "creatorFolderVideos") {
      videos.push([q.kind, q.id, q.roleRevision, q.page, q.order, q.keyword]);
      if (q.kind === "season") return page(second);
      if (q.page === 2) return page(first, second);
      return { items: [first], hasMore: !!q.keyword };
    }
  });
  expect(directory).toEqual([]);
  expect(app.layout("label:收藏")?.clipped).toBe(false);
  await app.press("label:收藏");
  await app.waitFor("label:收藏夹 · 旅途");
  await app.waitFor("label:合集 · 山川");
  expect(app.count("text:3个内容 · 公开")).toBe(1);
  expect(app.count("text:2个视频 · 42播放")).toBe(1);
  await app.press("label:收藏夹");
  expect(app.count("label:收藏夹 · 旅途")).toBe(0);
  await app.waitFor("text:订阅分页中断");
  await app.press("label:重试加载订阅");
  await app.waitFor("label:收藏夹 · 旧收藏");
  expect(app.accessibility("label:收藏夹 · 旧收藏")?.disabled).toBe(true);
  expect(app.count("label:合集 · 山川")).toBe(1);
  await app.press("label:合集 · 山川");
  await app.waitFor("label:第二集");
  const play = app.layout("label:播放全部")!;
  expect(play.x + play.width <= 320 && play.y + play.height <= app.layout("label:第二集")!.y).toBe(true);
  expect(app.count("label:搜索当前收藏夹")).toBe(0);
  await app.press("label:查看作者 星河");
  await app.waitFor("text:星河的空间");
  await app.host.send("vod.back");
  await app.waitFor("label:第二集");
  await app.press("id:vod-back");
  expect(app.count("label:收藏夹 · 旅途")).toBe(0);
  await app.press("label:收藏夹");
  await app.press("label:收藏夹 · 旅途");
  await app.waitFor("label:第一集");
  expect(app.count("label:订阅收藏夹")).toBe(0);
  expect(app.count("label:编辑 旅途")).toBe(0);
  await app.type("label:搜索当前收藏夹", "音乐");
  await app.press("label:搜索");
  await app.type("label:搜索当前收藏夹", "新输入");
  await app.press("label:最多播放");
  await app.waitFor("label:第二集");
  expect(app.count("label:第一集")).toBe(1);
  await app.host.send("vod.back");
  await app.waitFor("label:第一集");
  expect(app.value("label:搜索当前收藏夹")).toBe("");
  expect(app.accessibility("label:最多播放")?.selected).toBe(true);
  await app.press("id:vod-back");
  await app.waitFor("label:收藏夹 · 旧收藏");
  expect(states).toEqual([]);
  expect(directory).toEqual([["42", 7, false, 1], ["42", 7, true, 1], ["42", 7, true, 2], ["42", 7, true, 2]]);
  expect(videos).toEqual([
    ["season", id, 7, 1, "mtime", ""], ["folder", id, 7, 1, "mtime", ""],
    ["folder", id, 7, 1, "mtime", "音乐"], ["folder", id, 7, 2, "mtime", "音乐"],
    ["folder", id, 7, 1, "view", "音乐"], ["folder", id, 7, 2, "view", "音乐"],
    ["folder", id, 7, 1, "view", ""],
  ]);
});

test("an uncertain season subscription requires a relation read and only invalidates my subscriptions", async () => {
  const reads: unknown[] = [];
  const writes: unknown[] = [];
  const directory: boolean[] = [];
  const app = await space((q) => {
    if (q.action === "folderDirectory") {
      directory.push(q.collected);
      if (!q.collected) return page(folder);
      return writes.length ? page(subscription) : page();
    }
    if (q.action === "creatorCollections") return page(season, series);
    if (q.action === "creatorCollectionVideos") return page({ ...first, aid: "33" });
    if (q.action === "subscriptionState") {
      reads.push([q.target, q.roleRevision]);
      return reads.length > 1;
    }
    if (q.action === "subscribe" || q.action === "unsubscribe") {
      writes.push([q.action, q.kind, q.id, q.roleRevision]);
      return { state: "unknown" };
    }
  });
  await app.press("label:收藏");
  await app.waitFor("text:暂无订阅");
  await app.press("label:全部合集/列表");
  await app.press("label:列表 · 河流");
  await app.waitFor("label:第一集");
  expect(reads).toEqual([]);
  await app.press("id:vod-back");
  await app.press("label:合集 · 山川");
  await app.waitFor("label:订阅合集");
  const refresh = app.layout("label:刷新视频列表")!;
  expect(refresh.x + refresh.width <= 320 && !refresh.clipped).toBe(true);
  await app.press("label:订阅合集");
  await app.waitFor("label:订阅结果待确认，刷新核对");
  await app.press("label:订阅结果待确认，刷新核对");
  await app.waitFor("label:取消订阅合集");
  expect(writes).toEqual([["subscribe", "season", id, 7]]);
  const read = [{ kind: "season", aid: "33", bvid: first.bvid }, 7];
  expect(reads).toEqual([read, read]);
  await app.press("id:vod-back");
  expect(directory).toEqual([false, true]);
  await app.press("label:收藏");
  await app.waitFor("label:合集 · 山川");
  expect(directory).toEqual([false, true, true]);
});

test("public folders support guests and only offer subscription to another signed-in creator", async () => {
  const reads: unknown[] = [];
  const writes: unknown[] = [];
  const query = (q: Query) => {
    if (q.action === "folderDirectory" && !q.collected) return page(folder);
    if (q.action === "creatorFolderVideos") return page(first);
    if (q.action === "subscriptionState") {
      reads.push([q.target, q.roleRevision]);
      return false;
    }
    if (q.action === "subscribe") {
      writes.push([q.kind, q.id, q.roleRevision]);
      return { state: "saved" };
    }
  };
  const guest = await space(query, true, "81");
  await guest.press("label:收藏");
  await guest.press("label:收藏夹 · 旅途");
  await guest.waitFor("label:第一集");
  expect(guest.count("label:订阅收藏夹")).toBe(0);
  expect(reads).toEqual([]);
  const app = await space(query, false, "81");
  await app.press("label:收藏");
  await app.press("label:收藏夹 · 旅途");
  await app.waitFor("label:订阅收藏夹");
  await app.press("label:订阅收藏夹");
  await app.waitFor("label:取消订阅收藏夹");
  expect(reads).toEqual([[{ kind: "folder", id }, 7]]);
  expect(writes).toEqual([["folder", id, 7]]);
});

test("removing a video reloads my covered folder and its count without reading my subscriptions twice", async () => {
  let removed = false;
  const reads: string[] = [];
  const app = await space((q) => {
    if (q.action === "folderDirectory") {
      reads.push(q.collected ? "subscriptions" : "folders");
      return q.collected ? page() : page({ ...folder, count: removed ? 1 : 2 });
    }
    if (q.action === "creatorFolderVideos") {
      reads.push("videos" + q.page);
      return removed ? { ...page(second), total: 1 } : { ...page(first, second), total: 2 };
    }
    if (q.action === "detail") return { aid: "33", video: first, selected: "11", coinLimit: 1,
      parts: [{ cid: "11", number: 1, title: "首集" }] };
    if (q.action === "media") return { ticket: 1 };
    if (q.action === "videoReaction") return { state: "current", snapshot: { favorite: true, like: false, coin: 0 } };
    if (q.action === "folders") return [{ ...folder, selected: true }];
    if (q.action === "favorite") {
      removed = true;
      return [folder];
    }
  });
  await app.press("label:收藏");
  await app.press("label:收藏夹 · 旅途");
  await app.press("label:第一集");
  await app.press("label:已收藏");
  await app.press("label:移出 旅途");
  await app.waitFor("text:已移出收藏夹");
  await app.press("label:关闭收藏");
  expect(reads).toEqual(["folders", "subscriptions", "videos1"]);
  await app.press("id:vod-back");
  await app.waitFor("label:第二集");
  expect(app.count("label:第一集")).toBe(0);
  expect(app.count("text:共1条视频")).toBe(1);
  await app.press("id:vod-back");
  await app.waitFor("text:1个内容 · 公开");
  expect(reads).toEqual(["folders", "subscriptions", "videos1", "videos1", "folders"]);
});
