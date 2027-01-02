import { expect, open, test } from "nsh/test";
import { dynamicText } from "./DynamicText";

async function importFromDynamics(assignMain: boolean) {
  const reads: number[] = [];
  let revision = 1;
  let main = false;
  const app = await open("./App.tsx", {
    width: 385, height: 837,
    host: { handlers: {
      "profile.import": () => ({ id: 1, summary: { imported: 1, assigned: assignMain ? 1 : 0, skipped: 0 } }),
      "profile.command": (data: unknown) => {
        const q = data as { action: string; role?: string; uid?: string };
        if (q.action === "commit") { ++revision; main = assignMain; }
        if (q.action === "assign") { ++revision; main = q.role === "main" && q.uid === "42"; }
        return { revision, accounts: revision > 1 ? ["42"] : [], roles: [main ? "42" : null, null, null, null],
          roleRevisions: [main ? 1 : 0, 0, 0, 0], preferences: {} };
      },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; roleRevision: number };
        if (q.action !== "dynamics") return { items: [], hasMore: false };
        reads.push(q.roleRevision);
        if (reads.length > 1) throw new Error("重复读取动态");
        return { items: [{ id: "7", author: "甲", text: "主账号动态", pictures: [] }], offset: null };
      },
    } },
  });
  await app.press("label:动态");
  await app.press("label:前往账号与备份");
  await app.press("id:profile-import-accounts");
  await app.press("id:profile-confirm-import");
  await app.waitFor("text:UID 42");
  return { app, reads };
}

test("importing a main account from guest dynamics requests exactly one first page", async () => {
  const { app, reads } = await importFromDynamics(true);
  await app.press("id:vod-back");
  await app.waitFor("text:主账号动态");
  expect(reads).toEqual([1]);
});

test("import without roles waits for explicit main account selection before loading dynamics", async () => {
  const { app, reads } = await importFromDynamics(false);
  expect(reads).toEqual([]);
  await app.press("label:将 UID 42 设为主账号");
  await app.waitFor("text:主账号");
  await app.press("id:vod-back");
  await app.waitFor("text:主账号动态");
  expect(reads).toEqual([1]);
});

const mainProfile = {
  revision: 1, accounts: ["1"], roles: ["1", null, null, null],
  roleRevisions: [8, 0, 0, 0], preferences: {},
};

test("desktop rail keeps the active timeline across mine and search", async () => {
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 1180, height: 800,
    host: { handlers: {
      "profile.command": mainProfile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; feed: string };
        if (q.action === "dynamics") reads.push(q.feed);
        return { items: [], offset: null, hasMore: false };
      },
    } },
  });
  await app.press("label:动态");
  await app.press("label:投稿");
  expect(app.accessibility("label:动态")?.selected).toBe(true);
  await app.press("label:我的");
  expect(app.accessibility("label:我的")?.selected).toBe(true);
  await app.press("label:搜索");
  await app.waitFor("id:vod-input");
  await app.host.send("vod.back");
  await app.waitFor("label:切换账号");
  await app.press("label:动态");
  expect(app.accessibility("label:投稿")?.selected).toBe(true);
  await app.press("label:首页");
  expect(app.accessibility("label:首页")?.selected).toBe(true);
  expect(reads).toEqual(["all", "video"]);
});

test("category tabs request distinct feeds from the first page", async () => {
  const reads: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 360, height: 640,
    host: { handlers: {
      "profile.command": mainProfile,
      "vod.query": (data: unknown) => {
        const q = data as Record<string, unknown>;
        if (q.action === "dynamics") reads.push([q.feed, q.offset, q.roleRevision]);
        return { items: [], offset: null, hasMore: false };
      },
    } },
  });
  await app.press("label:动态");
  for (const tab of ["投稿", "番剧", "专栏", "UP", "全部"]) await app.press("label:" + tab);
  expect(reads).toEqual(["all", "video", "pgc", "article", "own", "all"].map(feed => [feed, null, 8]));
});

test("refresh failure keeps this feed visible until a successful empty retry", async () => {
  let reads = 0;
  const app = await open("./App.tsx", {
    width: 360, height: 640,
    host: { handlers: {
      "profile.command": mainProfile,
      "vod.query": (data: unknown) => {
        if ((data as { action: string }).action !== "dynamics") return { items: [], hasMore: false };
        if (++reads === 2) throw new Error("刷新失败");
        return { items: reads === 1 ? [{ id: "7", author: "甲", text: "上次内容", pictures: [] }] : [], offset: null };
      },
    } },
  });
  await app.press("label:动态");
  await app.waitFor("text:上次内容");
  await app.press("label:全部动态");
  await app.waitFor("text:刷新失败");
  expect(app.count("text:上次内容")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("text:没有数据");
  expect(app.count("text:上次内容")).toBe(0);
  expect(reads).toBe(3);
});

test("author links return to the retained timeline or the original repost detail", async () => {
  let reads = 0;
  const post = { id: "7", author: "甲", mid: "42", text: "正文", pictures: [] };
  const app = await open("./App.tsx", { host: { handlers: {
    "profile.command": mainProfile,
    "vod.query": (data: unknown) => {
      const q = data as Record<string, unknown>;
      if (q.action === "dynamics") { ++reads; return { items: [post], offset: null }; }
      if (q.action === "dynamicDetail") return { ...post, original: { ...post, id: "8", author: "乙", mid: "43" } };
      if (q.action === "creator") return { name: "作者" + q.mid, following: false, blocked: false };
      return { items: [], hasMore: false };
    },
  } } });
  await app.press("label:动态");
  await app.longPress("label:我的动态");
  await app.waitFor("text:作者1");
  await app.press("id:vod-back");
  await app.press("label:进入甲的空间");
  await app.waitFor("text:作者42");
  await app.press("id:vod-back");
  await app.press("label:甲的动态，正文");
  await app.press("label:进入乙的空间");
  await app.waitFor("text:作者43");
  await app.press("id:vod-back");
  await app.waitFor("label:进入乙的空间");
  expect(reads).toBe(1);
});

test("inline dynamic links route only the pressed node", () => {
  const opened: string[] = [];
  const body = dynamicText([
    { text: "@星河", mid: "9007199254740999" }, { text: " 你好" },
    { text: "[笑]", emote: { url: "https://i1.hdslb.com/a.png", size: 20 } }, { text: "\n" },
    { text: "原文", address: "https://www.bilibili.com/read/cv42" }, { text: "原文", address: "rl42" },
    { text: "#白夜#", topicId: "9007199254740998" },
  ], { openCreator: (id) => opened.push("creator:" + id), open: (input) => opened.push(input),
    openTopic: (id, name) => opened.push(name + id) });
  const paragraph = body.document.blocks[0];
  if (paragraph.type !== "paragraph") throw new Error("missing paragraph");
  expect(paragraph.content[2]).toEqual({ type: "image", src: "https://i1.hdslb.com/a.png", alt: "[笑]", width: 20, height: 20 });
  for (const node of paragraph.content) if (node.type === "link") body.onLinkPress(node);
  body.onLinkPress({ url: "https://example.org/" });
  expect(opened).toEqual(["creator:9007199254740999", "https://www.bilibili.com/read/cv42", "rl42", "白夜9007199254740998"]);
});

test("inline dynamic links retain the post and its original on a short screen", async () => {
  const post = { id: "7", author: "甲", text: "@星河 你好[笑]", pictures: [] };
  const mid = "9007199254740999";
  const address = "https://www.bilibili.com/read/cv42";
  const reads: unknown[] = [];
  const app = await open("./App.tsx", { width: 340, height: 480, host: { handlers: {
    "profile.command": mainProfile,
    "vod.query": (data: unknown) => {
      const q = data as Record<string, unknown>;
      if (q.action === "dynamics") return { items: [post], offset: null };
      if (q.action === "dynamicDetail") {
        reads.push(q.id);
        return { ...post, spans: [{ text: "@星河", mid }, { text: " 你好[笑]" }],
          original: { id: "8", author: "乙", text: "专栏 原文", pictures: [], collectionId: "99",
            spans: [{ text: "专栏", address }, { text: " 原文" }] } };
      }
      if (q.action === "detail") {
        reads.push(q.input);
        return { article: { id: "42", author: "作者", title: "标题",
          blocks: [{ kind: "text", text: "完整正文" }], truncated: false } };
      }
      return { items: [], hasMore: false };
    },
  } } });
  await app.press("label:动态");
  await app.press("label:甲的动态，" + post.text);
  expect(app.count("text:" + post.text)).toBe(1);
  expect(app.count("text:专栏 原文")).toBe(1);
  await app.press("label:查看文集");
  await app.waitFor("text:完整正文");
  await app.press("id:vod-back");
  await app.waitFor("text:专栏 原文");
  expect(reads).toEqual(["7", "rl99"]);
});

test("topic sort, cursor and nested detail survive back navigation", async () => {
  const id = "9007199254740998";
  const reads: unknown[] = [];
  let finish!: (response: unknown) => void;
  const post = { id: "7", author: "甲", text: "白夜日记", pictures: [], topic: "白夜", topicId: id };
  const latest = { id: "9", author: "乙", text: "新动态", pictures: [] };
  const app = await open("./App.tsx", { width: 360, height: 640, host: { handlers: {
    "profile.command": mainProfile,
    "vod.query": (data: unknown) => {
      const q = data as Record<string, unknown>;
      if (q.action === "dynamics") return { items: [post], offset: null };
      if (q.action === "dynamicDetail") return q.id === post.id ? post : latest;
      if (q.action === "dynamicTopic") {
        expect([q.id, q.roleRevision]).toEqual([id, 8]);
        return { name: "白夜", description: "话题简介", views: 12, discuss: 2 };
      }
      if (q.action === "dynamicTopicFeed") {
        reads.push([q.id, q.roleRevision, q.sort, q.offset]);
        if (q.offset === "hot") return { items: [], offset: "hot2" };
        if (q.offset === "hot2") return new Promise(resolve => { finish = resolve; });
        if (q.sort === 2 && !q.offset) return { items: [], offset: "next+/" };
        return { items: q.sort === 2 ? [latest] : [], offset: q.sort === 2 ? null : "hot", selected: q.sort || 1,
          sorts: [{ sort: 1, label: "热门" }, { sort: 2, label: "最新" }] };
      }
      return { items: [], offset: null };
    },
  } } });
  await app.press("label:动态");
  await app.press("label:甲的动态，白夜日记");
  await app.press("label:查看话题白夜");
  await app.waitFor("text:话题简介");
  await app.press("label:最新");
  finish({ items: [post], offset: null, selected: 1 });
  await app.waitFor("label:乙的动态，新动态");
  expect(app.accessibility("label:最新")?.selected).toBe(true);
  await app.press("label:乙的动态，新动态");
  await app.press("id:vod-back");
  await app.waitFor("label:乙的动态，新动态");
  await app.press("id:vod-back");
  await app.waitFor("label:查看话题白夜");
  expect(reads).toEqual([[id, 8, 0, null], [id, 8, 1, "hot"], [id, 8, 1, "hot2"],
    [id, 8, 2, null], [id, 8, 2, "next+/"]]);
});

const foldEntry = { id: "7", author: "甲", text: "白夜日记", pictures: [], topic: "白夜", topicId: "9007199254740998" };
const topicPost = (id: string) => ({ id, author: "乙", text: "动态" + id, pictures: [] });
const foldedPage = {
  items: [topicPost("1"), topicPost("2")], offset: null, selected: 1,
  sorts: [{ sort: 1, label: "热门" }, { sort: 2, label: "最新" }],
  fold: { index: 1, description: "展开更多动态", count: 3 },
};

async function openFoldedTopic(query: (q: Record<string, unknown>) => unknown, profile = () => mainProfile,
  space = false, reads?: string[]) {
  const app = await open("./App.tsx", { width: 340, height: 880, clock: {}, host: { handlers: {
    "profile.command": profile,
    "vod.query": (data: unknown) => {
      const q = data as Record<string, unknown>;
      if (q.action === "creator") return { name: "甲" };
      if (q.action === "dynamics" || q.action === "dynamicTopic" || q.action === "dynamicDetail") reads?.push(q.action);
      if (q.action === "dynamics") return { items: [foldEntry], offset: null };
      if (q.action === "dynamicDetail") return q.id === foldEntry.id ? foldEntry : topicPost(String(q.id));
      if (q.action === "dynamicTopic") return { name: "白夜", views: 12, discuss: 2 };
      if (q.action === "dynamicTopicFeed" || q.action === "dynamicTopicFold" || q.action === "checkAuthors") return query(q);
      return { items: [], offset: null };
    },
  } } });
  if (space) {
    await app.type("id:vod-input", "42");
    await app.press("id:vod-submit");
    await app.press("label:打开 UID 42 的空间");
    await app.waitFor("label:作者投稿关键词");
  }
  await app.press("label:动态");
  await app.press("label:甲的动态，白夜日记");
  await app.press("label:查看话题白夜");
  await app.waitFor("label:展开更多动态");
  return app;
}

test("topic fold merges at its verified position with a concurrent continuation and keeps nested details", async () => {
  let finishPage!: (page: unknown) => void;
  let finishFold!: (page: unknown) => void;
  const reads: unknown[] = [];
  const app = await openFoldedTopic(q => {
    if (q.action === "checkAuthors") {
      reads.push([q.bvid, q.roleRevision]);
      return q.bvid === "blocked";
    }
    if (q.action === "dynamicTopicFold") {
      reads.push(q);
      return new Promise(resolve => { finishFold = resolve; });
    }
    reads.push([q.offset, q.sort]);
    if (q.offset) return new Promise(resolve => { finishPage = resolve; });
    return { ...foldedPage, items: [{ ...topicPost("0"), checkAuthors: ["blocked"] }, ...foldedPage.items],
      fold: { ...foldedPage.fold, index: 2 }, offset: "next+/" };
  });
  const y = (id: string) => app.layout("label:乙的动态，动态" + id)!.y;
  const foldY = app.layout("label:展开更多动态")!.y;
  expect(y("1") < foldY && foldY < y("2")).toBe(true);
  await app.press("label:展开更多动态");
  await app.waitFor("text:正在展开动态…");
  finishPage({ items: [topicPost("3")], offset: null });
  await app.waitFor("text:动态3");
  finishFold({ items: [topicPost("1"), topicPost("3"), { ...topicPost("4"), checkAuthors: ["blocked"] },
    { ...topicPost("5"), checkAuthors: ["allowed"] }, topicPost("5")] });
  await app.waitFor("text:动态5");
  expect(y("1") < y("5") && y("5") < y("2") && y("2") < y("3")).toBe(true);
  expect(app.count("text:动态3")).toBe(1);
  expect(app.count("text:动态5")).toBe(1);
  expect(app.count("text:动态4")).toBe(0);
  await app.press("label:乙的动态，动态5");
  await app.press("id:vod-back");
  await app.waitFor("label:乙的动态，动态5");
  expect(app.count("label:展开更多动态")).toBe(0);
  expect(reads).toEqual([[null, 0], ["blocked", 8], ["next+/", 1],
    { action: "dynamicTopicFold", id: foldEntry.topicId, sort: 1, roleRevision: 8, recommendRevision: 0 }, ["blocked", 8], ["allowed", 8]]);
});

test("a failed overlapping author check cannot remove the verified fold or duplicate it on retry", async () => {
  let rejectCheck!: (error: Error) => void;
  let pages = 0;
  const app = await openFoldedTopic(q => {
    if (q.action === "checkAuthors") return new Promise((_, reject) => { rejectCheck = reject; });
    if (q.action === "dynamicTopicFold") return { items: [topicPost("3"), topicPost("4")] };
    if (!q.offset) return { ...foldedPage, offset: "next" };
    pages++;
    return { items: [{ ...topicPost("3"), checkAuthors: ["pending"] }, topicPost("4"), topicPost("5")], offset: null };
  });
  await app.waitFor("text:正在核对合作作者…");
  await app.press("label:展开更多动态");
  await app.waitFor("text:动态3");
  expect(app.count("text:动态4")).toBe(1);
  rejectCheck(new Error("合作作者核验中断"));
  await app.waitFor("text:合作作者核验中断");
  expect(app.count("text:动态3")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("text:动态5");
  expect(pages).toBe(2);
  for (const id of ["3", "4", "5"]) expect(app.count("text:动态" + id)).toBe(1);
});

test("a long unfolded topic returns to its scrolled card after nested detail", async () => {
  const posts = Array.from({ length: 50 }, (_, i) => topicPost(String(i + 10)));
  const app = await openFoldedTopic(q => q.action === "dynamicTopicFold" ? { items: posts } : foldedPage);
  await app.press("label:展开更多动态");
  await app.waitFor("text:动态10");
  await app.scroll("id:topic-feed", 2400);
  const selected = posts.find(post => app.layout("label:乙的动态，" + post.text)?.clipped === false);
  expect(Number(selected?.id) > 15).toBe(true);
  const target = "label:乙的动态，" + selected!.text;
  const y = app.layout(target)!.y;
  await app.press(target);
  await app.press("id:vod-back");
  await app.waitFor(target);
  expect(app.layout(target)!.y).toBe(y);
});

for (const space of [false, true]) test("topic recommendations follow role and privacy changes from " +
  (space ? "guest space" : "the main timeline"), async () => {
  let revision = 1;
  const reads: string[] = [];
  const requests: unknown[] = [];
  let finishFold!: (result: unknown) => void;
  let finishPage!: (result: unknown) => void;
  const app = await openFoldedTopic(q => {
    requests.push([q.action, q.roleRevision, q.recommendRevision, q.offset ?? null]);
    if (q.action === "dynamicTopicFold") return new Promise(resolve => { finishFold = resolve; });
    if (q.offset) return new Promise(resolve => { finishPage = resolve; });
    return { ...foldedPage, items: [topicPost(String(revision))], offset: revision === 2 ? "next" : null };
  }, () => ({ ...mainProfile, revision, roles: [space ? null : "1", null, "2", null], incognito: revision === 3,
    roleRevisions: [8, 0, revision === 1 ? 20 : 21, 0] }), space, reads);
  await app.press("label:展开更多动态");
  for (const id of [2, 3]) {
    await app.setLifecycle("background");
    revision = id;
    await app.setLifecycle("active");
    await app.waitFor("text:动态" + id);
  }
  finishPage({ items: [topicPost("8")], offset: "old" });
  finishFold({ items: [topicPost("9")] });
  await app.clock!.runFor(50);
  expect(app.count("text:动态8")).toBe(0);
  expect(app.count("text:动态9")).toBe(0);
  expect(reads).toEqual(["dynamics", "dynamicDetail", "dynamicTopic"]);
  const main = space ? null : 8;
  expect(requests).toEqual([["dynamicTopicFeed", main, 20, null], ["dynamicTopicFold", main, 20, null],
    ["dynamicTopicFeed", main, 21, null], ["dynamicTopicFeed", main, 21, "next"], ["dynamicTopicFeed", main, 21, null]]);
});

test("topic pagination keeps its cursor and skips duplicates of already expanded posts", async () => {
  const offsets: unknown[] = [];
  let continuePage!: (page: unknown) => void;
  const app = await openFoldedTopic(q => {
    if (q.action === "dynamicTopicFold") return { items: [topicPost("4")] };
    offsets.push(q.offset);
    if (q.offset === "next") return new Promise(resolve => { continuePage = resolve; });
    if (q.offset === "last") return { items: [topicPost("6")], offset: null };
    return { ...foldedPage, offset: "next" };
  });
  await app.press("label:展开更多动态");
  await app.waitFor("text:动态4");
  continuePage({ items: [topicPost("4")], offset: "last" });
  await app.waitFor("text:动态6");
  expect(app.count("text:动态4")).toBe(1);
  expect(offsets).toEqual([null, "next", "last"]);
});

test("an empty or failed topic fold stays retryable even when it is the only row", async () => {
  let attempts = 0;
  const app = await openFoldedTopic(q => {
    if (q.action === "dynamicTopicFeed") return { ...foldedPage, items: [], fold: { ...foldedPage.fold, index: 0 } };
    if (++attempts === 1) return { items: [] };
    if (attempts === 2) throw new Error("展开失败");
    return { items: [topicPost("6")] };
  });
  expect(app.count("text:暂无话题动态")).toBe(0);
  await app.press("label:展开更多动态");
  await app.waitFor("text:暂无可展开的动态");
  await app.press("label:重试展开折叠动态");
  await app.waitFor("text:展开失败");
  await app.press("label:重试展开折叠动态");
  await app.waitFor("text:动态6");
  expect(attempts).toBe(3);
});

test("topic fold ignores previous refresh, sort, filter and account responses", async () => {
  let revision = 1;
  const pending: ((result: unknown) => void)[] = [];
  const app = await openFoldedTopic(q => {
    if (q.action === "dynamicTopicFeed") return { ...foldedPage, selected: q.sort || 1 };
    return new Promise(resolve => pending.push(resolve));
  }, () => ({ ...mainProfile, revision, roleRevisions: [revision === 3 ? 9 : 8, 0, 0, 0],
    preferences: { filterBlockedAuthors: revision > 1 } }));
  for (const label of ["刷新话题动态", "最新"]) {
    await app.press("label:展开更多动态");
    await app.press("label:" + label);
    await app.waitFor("label:展开更多动态");
  }
  await app.press("label:展开更多动态");
  await app.setLifecycle("background");
  revision++;
  await app.setLifecycle("active");
  await app.waitFor("label:展开更多动态");
  expect(app.accessibility("label:最新")?.selected).toBe(true);
  await app.press("label:展开更多动态");
  expect(pending.length).toBe(4);
  for (const respond of pending.slice(0, 3)) respond({ items: [topicPost("8")] });
  await app.clock!.runFor(50);
  expect(app.count("text:动态8")).toBe(0);
  expect(app.count("text:正在展开动态…")).toBe(1);
  await app.setLifecycle("background");
  revision++;
  await app.setLifecycle("active");
  await app.waitFor("label:甲的动态，白夜日记");
  pending[3]({ items: [topicPost("9")] });
  await app.clock!.runFor(50);
  expect(app.count("text:动态9")).toBe(0);
});

test("followed author selection scopes pagination and can be cleared", async () => {
  const feeds: unknown[] = [];
  const authors: unknown[] = [];
  const mid = "9007199254740999";
  const app = await open("./App.tsx", { width: 360, height: 640, host: { handlers: {
    "profile.command": mainProfile,
    "vod.query": (data: unknown) => {
      const q = data as Record<string, unknown>;
      if (q.action === "dynamicAuthors") {
        expect(q.roleRevision).toBe(8);
        authors.push(q.offset);
        if (!q.offset) return {
          live: { count: 4, items: [{ mid, name: "星河", room: "9527" }] },
          items: [{ mid, name: "星河", updated: true }], offset: "next",
        };
        if (authors.length === 2) throw new Error("作者读取失败");
        return { items: [{ mid: "2", name: "流星" }], offset: "next" };
      }
      if (q.action === "dynamics") {
        feeds.push([q.feed, q.offset]);
        const next = typeof q.feed === "object" && !q.offset;
        return { items: [{ id: q.offset ?? "1", author: "星河", text: q.offset ?? "动态首条", pictures: [] }],
          offset: next ? "下一条" : null };
      }
      return { items: [], hasMore: false };
    },
  } } });
  await app.press("label:动态");
  await app.waitFor("label:重新加载关注作者");
  await app.press("label:重新加载关注作者");
  await app.waitFor("label:筛选流星的动态");
  expect(app.count("text:Live(4)")).toBe(1);
  expect(app.count("label:观看星河的直播")).toBe(0);
  await app.press("label:关注直播");
  await app.waitFor("label:观看星河的直播");
  await app.press("label:筛选星河的动态");
  await app.waitFor("text:下一条");
  expect(app.accessibility("label:UP")?.selected).toBe(true);
  expect(app.count("label:观看星河的直播")).toBe(1);
  await app.press("label:全部动态");
  await app.waitFor("text:动态首条");
  await app.press("label:UP");
  await app.waitFor("text:下一条");
  expect(authors).toEqual([null, "next", "next"]);
  const sequence = [["all", null], [{ up: mid }, null], [{ up: mid }, "下一条"]];
  expect(feeds).toEqual([...sequence, ...sequence]);
});

test("covered timelines and followed authors resume a short page when returning", async () => {
  const reads: string[] = [];
  const pending: (() => void)[] = [];
  const app = await open("./App.tsx", { width: 1180, height: 800, clock: {}, host: { handlers: {
    "profile.command": mainProfile,
    "vod.query": (data: unknown) => {
      const { action, offset } = data as { action: string; offset: string | null };
      if (action !== "dynamics" && action !== "dynamicAuthors") return { items: [], hasMore: false };
      reads.push(action + ":" + offset);
      const item = action === "dynamicAuthors" ? { mid: offset ?? "1", name: offset ? "乙" : "甲" }
        : { id: offset ?? "1", author: "甲", text: offset ? "第二条" : "第一条", pictures: [] };
      if (offset) return { items: [item], offset: null };
      return new Promise(resolve => pending.push(() => resolve({ items: [item], offset: "2" })));
    },
  } } });
  await app.press("label:动态");
  await app.press("label:我的");
  for (const finish of pending) finish();
  await app.clock!.runFor(50);
  expect(reads.length).toBe(2);
  await app.press("label:动态");
  await app.waitFor("text:第二条");
  await app.waitFor("label:筛选乙的动态");
  expect(reads.sort()).toEqual(["dynamicAuthors:2", "dynamicAuthors:null", "dynamics:2", "dynamics:null"]);
});

test("guest dynamics opens account setup and returns without requesting a private feed", async () => {
  let reads = 0;
  const app = await open("./App.tsx", {
    width: 320, height: 640,
    host: { handlers: {
      "profile.command": { ...mainProfile, accounts: [], roles: [null, null, null, null] },
      "vod.query": (value: unknown) => {
        if ((value as { action: string }).action === "dynamics") ++reads;
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:动态");
  await app.waitFor("text:账号未登录");
  expect(app.accessibility("label:全部")?.selected).toBe(true);
  for (const tab of ["投稿", "番剧", "专栏", "UP"]) {
    expect(app.layout("label:" + tab)?.clipped).toBe(false);
    await app.press("label:" + tab);
    expect(app.accessibility("label:" + tab)?.selected).toBe(true);
  }
  expect(app.count("text:点击重试")).toBe(1);
  expect(app.layout("label:重新加载关注作者")!.x).toBe(8);
  expect(app.layout("label:刷新关注作者")!.y).toBeGreaterThan(app.layout("label:重新加载关注作者")!.y);
  expect(app.layout("label:写动态")?.clipped).toBe(false);
  expect(app.layout("label:前往账号与备份")?.clipped).toBe(false);
  await app.press("label:前往账号与备份");
  await app.waitFor("text:账号与备份");
  await app.press("id:vod-back");
  await app.waitFor("label:前往账号与备份");
  expect(app.accessibility("label:UP")?.selected).toBe(true);
  await app.setViewport(1080, 360);
  expect(app.layout("label:前往账号与备份")?.clipped).toBe(false);
  await app.press("label:写动态");
  await app.waitFor("text:账号与备份");
  expect(reads).toBe(0);
});

async function openRepost() {
  const src = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const post = { id: "1", author: "甲", text: "转发", pictures: [src, src, src, src],
    original: { id: "2", author: "乙", text: "照片", pictures: Array(5).fill(src) } };
  const app = await open("./App.tsx", {
    width: 360, height: 920, clock: {},
    host: { handlers: {
      "profile.command": mainProfile,
      "vod.query": (value: unknown) => (value as { action: string }).action === "dynamics"
        ? { items: [post], offset: null } : { items: [], hasMore: false },
    } },
  });
  await app.press("label:动态");
  await app.waitFor("text:转发 乙：照片");
  return app;
}

test("gallery pages, zooms and dismisses without leaking gestures to the next photo", async () => {
  const app = await openRepost();
  const photo = "id:gallery-image";
  const drag = async (x: number, y: number) => {
    await app.touch([{ id: 1, actions: [{ type: "down", target: photo, position: { x: 180, y: 320 } }] }]);
    await app.touch([{ id: 1, actions: [{ type: "move", position: { x, y } }] }]);
    await app.touch([{ id: 1, actions: [{ type: "up" }] }]);
  };
  await app.press("label:乙的动态第 4 张图片");
  await drag(40, 324);
  await app.waitFor("text:图片 5 / 5");
  await drag(40, 320);
  await drag(180, 360);
  expect(app.count("text:图片 5 / 5")).toBe(1);
  await app.press(photo);
  await app.press(photo);
  await app.wait(500);
  await app.waitFor("label:还原图片");
  await drag(310, 320);
  expect(app.count("text:图片 5 / 5")).toBe(1);
  await app.keyboard.press("left");
  await app.waitFor("text:图片 4 / 5");
  await app.waitFor("label:放大图片");
  await app.press(photo);
  await app.press("label:下一张");
  await app.wait(300);
  await app.waitFor("text:图片 5 / 5");
  await drag(180, 600);
  expect(app.count(photo)).toBe(0);
  await app.press("label:乙的动态第 1 张图片");
  await app.press(photo);
  await app.wait(300);
  expect(app.count(photo)).toBe(0);
});

test("a repost keeps both galleries and aligns an incomplete final row", async () => {
  const app = await openRepost();
  const picture = (id: number, n: number) => app.layout(`id:post-${id}-image-${n}`)!;
  expect(app.layout("label:甲的动态，转发")?.clipped).toBe(false);
  expect(picture(1, 0).width > 100).toBe(true);
  expect(picture(1, 0).y).toBe(picture(1, 1).y);
  expect(picture(1, 2).y > picture(1, 1).y).toBe(true);
  expect(picture(2, 0).y).toBe(picture(2, 2).y);
  expect(picture(2, 1).x).toBe(picture(2, 4).x);
  await app.press("label:乙的动态第 4 张图片");
  await app.waitFor("text:图片 4 / 5");
  expect(app.layout("id:gallery-image")!.width > 280).toBe(true);
  await app.press("label:下一张");
  await app.waitFor("text:图片 5 / 5");
  expect(app.enabled("label:下一张")).toBe(false);
  await app.press("label:上一张");
  await app.press("label:关闭图片");
  await app.waitFor("text:转发 乙：照片");
  expect(app.accessibility("label:全部")?.selected).toBe(true);
});

test("dynamic comments use the explicit subject, preserve drafts and consume thread back before detail", async () => {
  const subject = { dynamic: "9007199254740999" };
  const post = { id: "42", author: "甲", text: "说说", pictures: [], commentSubject: subject };
  const reads: unknown[] = [];
  let details = 0;
  const app = await open("./App.tsx", {
    width: 360, height: 760,
    host: { handlers: {
      "profile.command": mainProfile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; subject: unknown; root?: string; roleRevision?: number };
        if (q.action === "dynamics") return { items: [post], offset: null };
        if (q.action === "dynamicDetail") { details++; return post; }
        if (q.action === "comments") {
          reads.push([q.subject, q.root, q.roleRevision]);
          return { items: [{ id: q.root ? "2" : "1", author: "乙", message: q.root ? "楼中楼" : "主楼",
            likes: 0, replies: q.root ? 0 : 1, vote: "none", ownUid: null }], hasMore: false, count: 1, offset: null };
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:动态");
  await app.press("label:甲的动态，说说");
  await app.waitFor("label:评论");
  expect(reads.length).toBe(0);
  await app.press("label:评论");
  await app.waitFor("text:主楼");
  expect(app.accessibility("label:评论")?.selected).toBe(true);
  await app.type("label:评论内容", "主楼草稿");
  await app.press("label:1 条回复");
  await app.waitFor("text:楼中楼");
  await app.press("id:vod-back");
  await app.waitFor("text:主楼");
  await app.press("id:vod-back");
  await app.waitFor("label:查看点赞列表");
  expect(app.accessibility("label:评论")?.selected).toBe(false);
  await app.press("label:评论");
  expect(app.value("label:评论内容")).toBe("主楼草稿");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.waitFor("label:甲的动态，说说");
  expect(reads).toEqual([[subject, null, mainProfile.roleRevisions[0]], [subject, "1", mainProfile.roleRevisions[0]]]);
  expect(details).toBe(1);
});

test("keeps the dynamic feed and detail when returning from a video", async () => {
  const post = {
    id: "903455619683459751", author: "动态作者", avatar: null, published: "",
    topic: null, title: null, text: "动态摘要", pictures: [], video: null, like: null, original: null,
  };
  const queries: Array<Record<string, unknown>> = [];
  let pageRequests = 0;
  const app = await open("./App.tsx", {
    width: 420,
    height: 760,
    host: {
      handlers: {
        "profile.command": mainProfile,
        "vod.query": (data: unknown) => {
          const query = data as Record<string, unknown>;
          queries.push(query);
          if (query.action === "dynamics") {
            if (query.offset) {
              if (++pageRequests === 1) throw new Error("请重试动态分页");
              return { items: [post, { ...post, id: "903455619683459752", text: "第二条动态" }], offset: null };
            }
            return { items: [post], offset: "next_20" };
          }
          if (query.action === "dynamicDetail") {
            return {
              ...post, text: "动态全文",
              video: { bvid: "BV1Kb411W75N", title: "动态中的视频", author: "动态作者", cover: null },
            };
          }
          if (query.action === "detail") throw new Error("测试视频入口");
          return { items: [], hasMore: false };
        },
      },
    },
  });

  await app.press("label:动态");
  await app.waitFor("text:动态摘要");
  await app.waitFor("text:请重试动态分页");
  await app.press("label:重试");
  await app.waitFor("text:第二条动态");
  expect(app.count("text:动态摘要")).toBe(1);
  expect(queries.filter((query) => query.action === "dynamics").map((query) => query.offset))
    .toEqual([null, "next_20", "next_20"]);

  await app.press("label:动态作者的动态，动态摘要");
  await app.waitFor("text:动态全文");
  await app.press("id:vod-card-BV1Kb411W75N");
  await app.waitFor("text:测试视频入口");
  expect(queries.find((query) => query.action === "detail")?.input).toBe("BV1Kb411W75N");
  await app.press("id:vod-back");
  await app.waitFor("text:动态全文");
  await app.press("id:vod-back");
  await app.waitFor("text:第二条动态");
  expect(queries.filter((query) => query.action === "dynamicDetail")).toEqual([
    { action: "dynamicDetail", id: post.id, roleRevision: 8 },
  ]);
});

test("reads a reposted article by cv ID and returns through the retained dynamic", async () => {
  const articleId = "9007199254740993";
  const original = { id: "102", author: "作者", title: "原文标题", text: "摘要", pictures: [], articleId };
  const post = { id: "101", author: "甲", text: "推荐阅读", pictures: [], original };
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 420, height: 760,
    host: { handlers: {
      "profile.command": mainProfile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; input: string };
        if (q.action === "dynamics") { reads.push("feed"); return { items: [post], offset: null }; }
        if (q.action === "dynamicDetail") { reads.push("post"); return post; }
        if (q.action === "detail") {
          reads.push(q.input);
          return { article: { id: articleId, author: "作者", title: "原文标题",
            blocks: [{ kind: "text", text: "完整正文" }, { kind: "image", ratio: 1.5,
              url: "https://i0.hdslb.com/article.jpg@1280w.webp" }], truncated: false } };
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:动态");
  await app.waitFor("text:转发 作者：原文标题");
  await app.press("label:甲的动态，推荐阅读");
  await app.press("label:阅读专栏全文");
  await app.waitFor("text:完整正文");
  await app.failImages("https://i0.hdslb.com/article.jpg@1600w.webp");
  await app.press("label:查看专栏图片");
  await app.waitFor("text:图片 1 / 1");
  await app.waitFor("text:图片加载失败");
  await app.press("label:重新加载图片");
  await app.waitFor("id:gallery-image");
  expect(app.count("label:下一张")).toBe(0);
  await app.press("label:关闭图片");
  await app.press("id:vod-back");
  await app.waitFor("label:阅读专栏全文");
  await app.press("id:vod-back");
  await app.waitFor("text:转发 作者：原文标题");
  expect(reads).toEqual(["feed", "post", `cv${articleId}`]);
});

test("checks the whole repost, retries its raw offset and stops at a cursor cycle", async () => {
  const first = "BV1Kb411W75N";
  const second = "BV1Kb411W75M";
  const post = { id: "1", author: "甲", text: "可见动态", pictures: [] };
  const offsets: unknown[] = [];
  const checks: unknown[] = [];
  let verified!: (blocked: boolean) => void;
  const app = await open("./App.tsx", {
    width: 420, height: 850,
    host: { handlers: {
      "profile.command": mainProfile,
      "vod.query": (data: unknown) => {
        const q = data as Record<string, unknown>;
        if (q.action === "dynamics") {
          offsets.push(q.offset);
          if (!q.offset) return { items: [{ ...post, checkAuthors: [first] }], offset: "20_+/" };
          if (q.offset === "20_+/") return { items: [post, {
            ...post, id: "2", text: "被屏蔽的转发", checkAuthors: [first, second],
          }], offset: "30" };
          return { items: [{ ...post, id: "3", text: "通过补查", checkAuthors: [first] }], offset: "20_+/" };
        }
        if (q.action === "checkAuthors") {
          checks.push([q.bvid, q.roleRevision]);
          if (checks.length === 1) return new Promise<boolean>(resolve => { verified = resolve; });
          if (checks.length === 3) throw new Error("作者补查中断");
          return q.bvid === second;
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:动态");
  await app.waitFor("text:正在核对合作作者…");
  expect(offsets).toEqual([null]);
  verified(false);
  await app.waitFor("text:作者补查中断");
  expect(app.count("text:可见动态")).toBe(1);
  expect(app.count("text:被屏蔽的转发")).toBe(0);
  await app.press("label:重试");
  await app.waitFor("label:甲的动态，通过补查");
  expect(app.count("text:正在核对合作作者…")).toBe(0);
  expect(app.count("text:被屏蔽的转发")).toBe(0);
  expect(app.count("label:加载更多")).toBe(0);
  expect(offsets).toEqual([null, "20_+/", "20_+/", "30"]);
  expect(checks).toEqual([[first, 8], [first, 8], [second, 8], [first, 8], [second, 8], [first, 8]]);
});

test("refreshes the discovery feed on filter changes without dropping an uncertain draft", async () => {
  let revision = 1;
  let writes = 0;
  const reads: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 420, height: 850,
    host: { handlers: {
      "profile.command": () => ({ ...mainProfile, revision, preferences: { filterBlockedAuthors: revision % 2 === 1 } }),
      "vod.query": (data: unknown) => {
        const q = data as Record<string, unknown>;
        if (q.action === "publishDynamic") { ++writes; return { state: "unknown" }; }
        if (q.action === "dynamics") {
          reads.push([q.feed === "own", q.offset]);
          if (q.feed === "own" && !q.offset) return { items: [], offset: "a" };
          if (q.feed === "own" && reads.length === 4) throw new Error("核对中断");
          return { items: [{ id: "1", author: "甲", text: `第 ${revision} 版`, pictures: [] }], offset: null };
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:动态");
  await app.waitFor("text:第 1 版");
  await app.press("label:写动态");
  await app.type("label:动态正文", "核对前不能重发");
  await app.press("label:发布动态");
  await app.waitFor("label:查看我的动态");
  await app.press("id:vod-back");
  await app.press("label:首页");
  ++revision;
  await app.press("label:设置");
  await app.press("id:vod-back");
  await app.press("label:动态");
  await app.waitFor("text:第 2 版");
  await app.press("label:继续草稿");
  expect(app.count("label:已核对，继续编辑")).toBe(0);
  await app.press("label:查看我的动态");
  await app.waitFor("text:核对中断");
  await app.press("label:重试");
  await app.waitFor("text:第 2 版");
  await app.press("label:首页");
  ++revision;
  await app.press("label:设置");
  await app.press("id:vod-back");
  await app.press("label:动态");
  await app.press("label:继续草稿");
  await app.press("label:已核对，继续编辑");
  expect(app.value("label:动态正文")).toBe("核对前不能重发");
  expect(writes).toBe(1);
  expect(reads).toEqual([[false, null], [false, null], [true, null], [true, "a"], [true, "a"]]);
});

test("refreshes an uncertain like before accepting another write", async () => {
  const id = "903455619683459751";
  const writes: unknown[] = [];
  let liked = false;
  const app = await open("./App.tsx", {
    host: {
      handlers: {
        "profile.command": mainProfile,
        "vod.query": (data: unknown) => {
          const query = data as Record<string, unknown>;
          const post = {
            id, author: "动态作者", avatar: null, published: "", topic: null,
            title: null, text: "待核对点赞", pictures: [], video: null, original: null,
            like: { liked, count: liked ? 4 : 3 },
          };
          if (query.action === "dynamics") return { items: [post], offset: null };
          if (query.action === "dynamicDetail") return post;
          if (query.action === "setDynamicLike") {
            writes.push(query);
            liked = query.liked === true;
            return liked ? { state: "unknown" } : { state: "applied", liked, count: null };
          }
          return { items: [], hasMore: false };
        },
      },
    },
  });
  await app.press("label:动态");
  await app.press("label:动态作者的动态，待核对点赞");
  await app.press("label:点赞");
  await app.waitFor("label:刷新点赞状态");
  expect(app.enabled("label:点赞")).toBe(false);
  await app.press("label:刷新点赞状态");
  await app.waitFor("text:4 赞");
  await app.press("label:取消点赞");
  await app.waitFor("text:3 赞");
  expect(writes).toEqual([
    { action: "setDynamicLike", id, liked: true, roleRevision: 8 },
    { action: "setDynamicLike", id, liked: false, roleRevision: 8 },
  ]);
});

test("discard requires confirmation and keeping a draft preserves its text and code point count", async () => {
  const app = await open("./App.tsx", {
    width: 320, height: 600,
    host: { handlers: {
      "profile.command": mainProfile,
      "vod.query": { items: [], offset: null, hasMore: false },
    } },
  });
  await app.press("label:动态");
  await app.press("label:写动态");
  await app.type("label:动态正文", "你好🌙");
  await app.waitFor("text:3/1000");
  await app.press("label:丢弃草稿");
  expect(app.count("label:发布动态")).toBe(0);
  await app.press("label:保留草稿");
  expect(app.value("label:动态正文")).toBe("你好🌙");
  await app.press("label:丢弃草稿");
  await app.press("label:确认丢弃");
  await app.press("label:写动态");
  expect(app.value("label:动态正文")).toBe("");
  expect(app.enabled("label:发布动态")).toBe(false);
});

test("keeps a draft and waits for an own-feed read before resubmission", async () => {
  const id = "903455619683459751";
  const message = "今天的第一条动态";
  const writes: unknown[] = [];
  let ownReads = 0;
  const app = await open("./App.tsx", {
    host: {
      handlers: {
        "profile.command": mainProfile,
        "vod.query": (data: unknown) => {
          const query = data as Record<string, unknown>;
          if (query.action === "dynamics") {
            if (query.feed === "own" && ++ownReads === 1) throw new Error("读取我的动态失败");
            return { items: [], offset: null };
          }
          if (query.action === "publishDynamic") {
            writes.push(query);
            if (writes.length === 1) return { state: "rejected", message: "发布未成功" };
            if (writes.length === 2) return { state: "unknown" };
            return { state: "published", id };
          }
          if (query.action === "dynamicDetail" && query.id === id) {
            return {
              id, author: "动态作者", avatar: null, published: "", topic: null,
              title: null, text: message, pictures: [], video: null, like: null, original: null,
            };
          }
          return { items: [], hasMore: false };
        },
      },
    },
  });

  await app.press("label:动态");
  await app.press("label:写动态");
  await app.type("label:动态正文", message);
  expect(app.value("label:动态正文")).toBe(message);
  await app.press("id:vod-back");
  await app.press("label:首页");
  await app.press("label:动态");
  await app.press("label:继续草稿");
  expect(app.value("label:动态正文")).toBe(message);

  await app.press("label:发布动态");
  await app.waitFor("text:发布未成功");
  expect(app.value("label:动态正文")).toBe(message);
  await app.press("label:发布动态");
  await app.press("label:查看我的动态");
  await app.waitFor("text:读取我的动态失败");
  await app.press("label:继续草稿");
  expect(app.count("label:已核对，继续编辑")).toBe(0);
  await app.press("label:查看我的动态");
  await app.waitFor("text:没有数据");
  await app.press("label:继续草稿");
  await app.press("label:已核对，继续编辑");
  expect(app.value("label:动态正文")).toBe(message);
  expect(writes.length).toBe(2);
  await app.press("label:发布动态");
  await app.press("label:查看已发布动态");
  await app.waitFor(`text:${message}`);
  const write = { action: "publishDynamic", message, repostId: null, roleRevision: 8 };
  expect(writes).toEqual([write, write, write]);
});

test("reposts a dynamic with an empty message and the original string id", async () => {
  const id = "903455619683459751";
  const post = {
    id, author: "动态作者", avatar: null, published: "", topic: null,
    title: null, text: "转发源动态", pictures: [], video: null, like: null, original: null,
  };
  const writes: unknown[] = [];
  const app = await open("./App.tsx", {
    host: {
      handlers: {
        "profile.command": mainProfile,
        "vod.query": (data: unknown) => {
          const query = data as Record<string, unknown>;
          if (query.action === "dynamics") return { items: [post], offset: null };
          if (query.action === "dynamicDetail") return post;
          if (query.action === "publishDynamic") {
            writes.push(query);
            return { state: "published", id: null };
          }
          return { items: [], hasMore: false };
        },
      },
    },
  });

  await app.press("label:动态");
  await app.press("label:动态作者的动态，转发源动态");
  await app.press("label:转发");
  await app.waitFor("text:转发 动态作者 的动态");
  expect(app.count("label:添加图片")).toBe(0);
  await app.press("label:确认转发");
  await app.waitFor("text:已转发");
  expect(writes).toEqual([
    { action: "publishDynamic", message: "", repostId: id, roleRevision: 8 },
  ]);
});

test("keeps local picks, retries only missing uploads and publishes an image-only post", async () => {
  const uploads: unknown[] = [];
  const writes: unknown[] = [];
  const picture = (index: number) => ({
    img_src: `https://i0.hdslb.com/bfs/new_dyn/${index}.png`, img_width: 1, img_height: 1,
  });
  const app = await open("./App.tsx", {
    width: 420, height: 820,
    host: { handlers: {
      "profile.command": mainProfile,
      "vod.query": (data: unknown) => {
        const query = data as Record<string, unknown>;
        if (query.action === "dynamics") return { items: [], offset: null };
        if (query.action === "uploadDynamicPicture") {
          uploads.push(query);
          if (uploads.length === 2) throw new Error("上传中断");
          return picture(uploads.length);
        }
        if (query.action === "publishDynamic") {
          writes.push(query);
          return { state: "published", id: null };
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  await app.press("label:动态");
  await app.press("label:写动态");
  await app.press("label:添加图片");
  expect(app.enabled("label:发布动态")).toBe(false);
  app.onPick(() => [1, 2, 3].map((index) => ({
    name: `${index}.png`, type: "image/png", data: Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0)),
  })));
  await app.press("label:添加图片");
  await app.press("label:移除第 2 张图片");
  await app.press("id:vod-back");
  await app.press("label:继续草稿");
  expect(uploads.length).toBe(0);
  expect(app.count("label:移除第 2 张图片")).toBe(1);
  await app.press("label:发布动态");
  await app.waitFor("text:第 2 张图片上传未确认，动态尚未提交。请重试或移除图片。");
  expect(writes.length).toBe(0);
  await app.press("label:发布动态");
  await app.waitFor("text:已发布");
  expect(uploads.length).toBe(3);
  expect(uploads[0]).toEqual({ action: "uploadDynamicPicture", data: png, roleRevision: 8 });
  expect(writes).toEqual([{
    action: "publishDynamic", message: "", repostId: null, roleRevision: 8, pictures: [picture(1), picture(3)],
  }]);
});
