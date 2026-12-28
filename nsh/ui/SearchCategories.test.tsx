import { expect, open, test } from "nsh/test";
import { createAuthorChecks } from "./DiscoveryList";
import { createDiscoverySession } from "./DiscoverySession";

const video = { bvid: "BV1Kb411W75N", title: "视频甲", author: "甲", cover: null };
const user = { kind: "user", id: "9007199254740993", title: "用户甲", fans: 0, videos: 7, signature: "签名", cover: null };
const room = { kind: "live", id: "42", title: "直播甲", author: "主播", area: "游戏", cover: null };
const season = { kind: "season", id: "42", title: "番剧甲", label: "动画", areas: "中国", progress: "全 3 集", cover: null };
const profile = { revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [8, 0, 0, 0], preferences: {} };
const page = (...items: unknown[]) => ({ items, hasMore: false });
const keyword = "测试 -排除";
type Query = { action: string; keyword: string; page: number; input: string; mid: string;
  target?: { kind: string; group?: string; order?: string }; filters?: { titleOnly: boolean } };

async function start(query: (q: Query) => unknown, status = () => profile) {
  const app = await open("./App.tsx", {
    width: 360, height: 800, clock: {},
    host: { handlers: {
      "profile.command": status,
      "vod.query": (data: unknown) => query(data as Query) ?? page(),
    } },
  });
  await app.type("id:vod-input", keyword);
  await app.press("id:vod-submit");
  return app;
}

test("inline sorting and title matching use the submitted tab and only reload on a change", async () => {
  const reads: Query[] = [];
  const app = await start(q => {
    if (q.action === "search") reads.push(q);
    return page();
  });
  await app.setViewport(320, 420);
  expect(app.layout("label:排序")!.y).toBe(app.layout("label:筛选")!.y);
  await app.press("label:排序");
  await app.host.send("vod.back");
  expect(app.count("label:新发布")).toBe(0);
  await app.press("label:排序");
  await app.press("label:默认排序");
  await app.press("label:排序");
  await app.press("label:新发布");
  await app.press("label:仅匹配标题");
  await app.press("label:筛选");
  await app.press("label:应用筛选");
  expect(reads.length).toBe(3);
  const filters = { order: "pubdate", duration: 0, tids: 0, titleOnly: false };
  expect(reads[1]).toEqual({ action: "search", keyword, page: 1, filters });
  expect(reads[2].filters).toEqual({ ...filters, titleOnly: true });
  await app.press("label:视频");
  expect(app.accessibility("label:排序")?.description).toBe("默认排序");
  expect(app.accessibility("label:仅匹配标题")?.selected).toBe(false);
  await app.press("label:综合");
  expect(app.accessibility("label:排序")?.description).toBe("新发布");
  expect(app.accessibility("label:仅匹配标题")?.selected).toBe(true);
  await app.clear("id:vod-input");
  await app.type("id:vod-input", "1234");
  await app.submit("id:vod-input");
  expect(app.accessibility("label:排序")?.description).toBe("默认排序");
  expect(app.count("label:仅匹配标题")).toBe(0);
  expect(reads.length).toBe(5);
  await app.clear("id:vod-input");
  await app.type("id:vod-input", "18446744073709551615");
  await app.submit("id:vod-input");
  expect(app.count("label:仅匹配标题")).toBe(1);
});

test("user and video filters are independent drafts, and space navigation keeps both lists", async () => {
  const reads: Query[] = [];
  const spaces: string[] = [];
  const app = await start((q) => {
    if (q.action === "creator") {
      spaces.push(q.mid);
      return { name: "作者名片", following: null, blocked: null };
    }
    if (q.action !== "search") return;
    reads.push(q);
    return page(q.target?.kind === "user" ? user : video);
  });
  await app.press("label:视频");
  await app.press("label:筛选");
  await app.press("label:仅匹配标题");
  await app.press("label:应用筛选");
  await app.press("label:用户");
  await app.waitFor(`text:UID ${user.id}`);
  await app.waitFor("text:0 粉丝 · 7 投稿 · 签名");
  await app.press("label:筛选");
  await app.press("label:UP主");
  await app.press("id:vod-back");
  await app.waitFor("text:用户甲");
  await app.press("label:筛选");
  expect(app.accessibility("label:全部用户")?.selected).toBe(true);
  expect(app.accessibility("label:默认排序")?.selected).toBe(true);
  await app.press("label:认证用户");
  await app.press("label:粉丝从少到多");
  await app.press("label:应用筛选");
  await app.waitFor("text:认证用户 · 粉丝从少到多");
  await app.press(`id:search-user-${user.id}`);
  await app.waitFor("text:作者名片");
  await app.press("id:vod-back");
  await app.waitFor("text:用户甲");
  await app.press("label:视频");
  await app.waitFor("text:默认排序 · 仅匹配标题");
  await app.waitFor("text:视频甲");
  await app.press("label:用户");
  await app.waitFor("text:认证用户 · 粉丝从少到多");
  expect(spaces).toEqual(["1", user.id]);
  expect(reads.slice(3)).toEqual([
    { action: "search", keyword, page: 1, target: { kind: "user", group: "all", order: "default" } },
    { action: "search", keyword, page: 1, target: { kind: "user", group: "verified", order: "fansAsc" } },
  ]);
  await app.press("id:vod-back");
  await app.waitFor("label:推荐");
});

test("article search retries the exact cv address and retains the category on return", async () => {
  const item = { kind: "article", id: "9007199254740993", title: "专栏条目", author: "作者",
    cover: null, category: "科技", views: 0, description: "专栏简介" };
  const opened: string[] = [];
  let reads = 0;
  const app = await start((q) => {
    if (q.action === "search" && q.target?.kind === "article") {
      reads++;
      return page(item);
    }
    if (q.action === "detail") {
      opened.push(q.input);
      if (opened.length === 1) throw new Error("专栏暂不可用");
      return { article: { id: item.id, title: item.title, author: item.author, truncated: true,
        blocks: [{ kind: "heading", text: "第一章" }, { kind: "text", text: "段落内容" },
          { kind: "divider" }, { kind: "code", text: "示例代码" }] } };
    }
  });
  await app.press("label:专栏");
  await app.waitFor("text:专栏简介");
  await app.waitFor("text:科技 · 0 阅读");
  await app.press(`id:search-article-${item.id}`);
  await app.waitFor("text:专栏暂不可用");
  await app.press("label:重试");
  await app.waitFor("text:第一章");
  await app.waitFor("text:段落内容");
  expect(app.count("text:文章过长，仅显示部分正文。")).toBe(1);
  const normal = app.layout("text:段落内容")!.height;
  await app.press("label:大字号");
  expect(app.layout("text:段落内容")!.height > normal).toBe(true);
  expect(app.count("text:示例代码")).toBe(1);
  await app.press("label:标准字号");
  expect(app.layout("text:段落内容")!.height).toBe(normal);
  await app.press("id:vod-back");
  await app.waitFor(`id:search-article-${item.id}`);
  expect(reads).toBe(1);
  expect(opened).toEqual([`cv${item.id}`, `cv${item.id}`]);
});

test("season and live routes do not confuse equal numeric IDs or reuse stale rows", async () => {
  const queries: string[] = [];
  const opened: string[] = [];
  const app = await start((q) => {
    if (q.action === "detail") { opened.push(q.input); throw new Error(`详情 ${q.input}`); }
    if (q.action !== "search" || !q.target || q.target.kind === "all") return;
    queries.push(q.target.kind);
    if (q.target.kind === "live") return page(room);
    return page(q.target.kind === "cinema" ? { ...season, title: "影视乙" } : season);
  });
  for (const [tab, title, address] of [
    ["番剧", "番剧甲", "ss42"], ["影视", "影视乙", "ss42"], ["直播间", "直播甲", "live42"], ["番剧", "番剧甲", "ss42"],
  ]) {
    await app.press(`label:${tab}`);
    await app.waitFor(`text:${title}`);
    expect(app.accessibility(`label:${tab}`)?.selected).toBe(true);
    expect(app.count("text:全 3 集")).toBe(tab === "直播间" ? 0 : 1);
    expect(app.count("text:游戏")).toBe(tab === "直播间" ? 1 : 0);
    expect(app.count("label:筛选")).toBe(0);
    await app.press(`label:${title}`);
    await app.waitFor(`text:详情 ${address}`);
    await app.press("id:vod-back");
    await app.waitFor(`text:${title}`);
  }
  expect(queries).toEqual(["bangumi", "cinema", "live"]);
  expect(opened).toEqual(["ss42", "ss42", "live42", "ss42"]);
});

test("a filtered live page retries its own cursor across tabs, not the edited input", async () => {
  const reads: Query[] = [];
  const app = await start((q) => {
    if (q.action !== "search") return;
    if (q.target?.kind !== "live") return page(video);
    reads.push(q);
    if (q.keyword !== keyword) return page({ ...room, title: "新直播" });
    if (q.page === 1) return { items: [room], hasMore: true };
    if (q.page === 2) return { items: [room], hasMore: true };
    if (reads.length === 3) throw new Error("直播翻页中断");
    return page({ ...room, id: "43", title: "直播乙" });
  });
  await app.press("label:直播间");
  await app.waitFor("text:直播甲");
  await app.clear("id:vod-input");
  await app.type("id:vod-input", "编辑中");
  const draft = app.value("id:vod-input");
  await app.waitFor("text:直播翻页中断");
  await app.press("label:视频");
  await app.waitFor("text:视频甲");
  expect(app.count("label:重试")).toBe(0);
  await app.press("label:直播间");
  await app.press("label:重试");
  await app.waitFor("text:直播乙");
  expect(app.count("text:直播甲")).toBe(1);
  expect(reads).toEqual([1, 2, 3, 3].map((page) => ({ action: "search", keyword, page, target: { kind: "live" } })));
  await app.press("id:vod-submit");
  await app.waitFor("text:新直播");
  expect(reads[4]).toEqual({ action: "search", keyword: draft, page: 1, target: { kind: "live" } });
  expect(app.count("text:直播乙")).toBe(0);
});

test("account changes discard hidden tabs, whereas a manual reload only resets the active tab", async () => {
  let revision = 1;
  const reads: string[] = [];
  const app = await start((q) => {
    if (q.action !== "search") return;
    reads.push(`${revision}:${q.target?.kind ?? "video"}`);
    return page({ ...(q.target?.kind === "user" ? user : video), title: `第 ${revision} 代` });
  }, () => ({ ...profile, revision, roleRevisions: [8 + revision, 0, 0, 0] }));
  await app.press("label:用户");
  await app.press("label:刷新");
  await app.press("label:视频");
  await app.press("label:用户");
  await app.setLifecycle("background");
  ++revision;
  await app.setLifecycle("active");
  await app.waitFor("text:第 2 代");
  await app.press("label:视频");
  await app.waitFor("text:第 2 代");
  expect(app.count("text:第 1 代")).toBe(0);
  expect(reads).toEqual(["1:all", "1:user", "1:user", "1:video", "2:user", "2:video"]);
});

test("only the front tab acquires a free read slot, including during automatic backfill", async () => {
  const reads: unknown[] = [];
  const pending: Array<(data: unknown) => void> = [];
  const session = createDiscoverySession(createAuthorChecks(), <T,>(q: Record<string, unknown>) => {
    reads.push([q.keyword, (q.target as { kind: string } | undefined)?.kind ?? "video", q.page]);
    return new Promise<T>((resolve) => pending.push((data) => resolve(data as T)));
  });
  const finish = async (index: number, result: unknown) => {
    pending[index](result);
    await Promise.resolve(); // host reply
    await Promise.resolve(); // first-page metadata
    await Promise.resolve(); // page commit / admission
  };
  session.submit("旧");
  session.selectTab("user");
  session.selectTab("bangumi");
  session.selectTab("live");
  expect(reads).toEqual([["旧", "all", 1], ["旧", "user", 1]]);
  await finish(1, { items: [], hasMore: true });
  expect(reads[2]).toEqual(["旧", "live", 1]);
  await finish(2, page(room));
  expect(session.entries()).toEqual([room]);
  expect(reads.length).toBe(3);
  session.selectTab("user");
  await Promise.resolve();
  expect(reads[3]).toEqual(["旧", "user", 2]);
  session.submit("新");
  expect(reads.length).toBe(4);
  await finish(0, page(video));
  expect(reads[4]).toEqual(["新", "user", 1]);
  await finish(4, page(user));
  await finish(3, page({ ...user, title: "旧结果" }));
  expect(session.entries()).toEqual([user]);
  expect(reads.length).toBe(5);
  session.dispose();
});

test("mixed first page keeps its count and highlights while later pages use the same video query", async () => {
  const reads: Query[] = [];
  const app = await start(q => {
    if (q.action !== "search") return;
    reads.push(q);
    if (q.target?.kind === "all") return { items: [], users: [user], hasMore: true, numResults: 110 };
    if (q.target?.kind === "user") return { ...page(), numResults: 0 };
    return { ...page(video), numResults: 7 };
  });
  await app.waitFor("text:视频甲");
  expect(app.count("text:用户甲")).toBe(1);
  expect(app.count("text:99+")).toBe(1);
  expect(app.accessibility("label:综合")?.description).toBe("110 条结果");
  expect(app.count("id:page-heading")).toBe(0);
  expect(app.count("text:搜索结果 · " + keyword)).toBe(0);
  expect(reads).toEqual([
    { action: "search", keyword, page: 1, target: { kind: "all" } },
    { action: "search", keyword, page: 2, filters: { order: "totalrank", duration: 0, tids: 0, titleOnly: false } },
  ]);
  await app.press("label:用户");
  await app.waitFor("text:没有找到用户");
  expect(app.accessibility("label:用户")?.description).toBe("0 条结果");
  expect(app.layout("label:用户")?.clipped).toBe(false);
  expect(app.layout("label:用户")?.y).toBe(app.layout("id:search-tabs")!.y);
  await app.press("label:综合");
  await app.waitFor("text:用户甲");
  expect(app.count("text:视频甲")).toBe(1);
  expect(reads.length).toBe(3);
  await app.press("label:筛选");
  await app.press("label:仅匹配标题");
  await app.press("label:应用筛选");
  await app.waitFor("text:视频甲");
  expect(app.count("text:用户甲")).toBe(0);
  expect(app.accessibility("label:综合")?.description).toBe("7 条结果");
  expect(reads[3].filters?.titleOnly).toBe(true);
  await app.press("label:视频");
  expect(reads[4].filters?.titleOnly).toBe(false);
  expect(app.count("text:默认排序 · 仅匹配标题")).toBe(0);
  await app.press("label:综合");
  expect(app.count("text:默认排序 · 仅匹配标题")).toBe(1);
  expect(reads.length).toBe(5);
});

test("a late mixed result cannot replace a newer keyword's count, rows or highlights", async () => {
  let settle!: (data: unknown) => void;
  const app = await start(q => {
    if (q.action !== "search") return;
    if (q.keyword === keyword) return new Promise(resolve => { settle = resolve; });
    return { ...page({ ...video, title: "有效视频" }), media: [season], numResults: 3 };
  });
  await app.clear("id:vod-input");
  await app.type("id:vod-input", "新词");
  await app.submit("id:vod-input");
  await app.waitFor("text:有效视频");
  settle({ ...page(video), users: [user], numResults: 1234 });
  await app.clock!.runFor(300);
  expect(app.accessibility("label:综合")?.description).toBe("3 条结果");
  expect(app.count("text:用户甲")).toBe(0);
  expect(app.count("text:视频甲")).toBe(0);
  expect(app.count("text:番剧甲")).toBe(1);
  expect(app.count("text:有效视频")).toBe(1);
});

test("article filters survive tab switches, but a title expression reopens mixed search", async () => {
  const reads: Query[] = [];
  const app = await start(q => {
    if (q.action !== "search") return;
    reads.push(q);
    if (q.target?.kind === "article") return { ...page(), numResults: 0 };
    return page(video);
  });
  await app.setViewport(320, 620);
  await app.press("label:专栏");
  await app.waitFor("text:没有找到专栏");
  expect(app.layout("label:专栏")?.clipped).toBe(false);
  expect(app.layout("label:专栏")?.y).toBe(app.layout("id:search-tabs")!.y);
  await app.press("label:筛选");
  await app.waitFor("text:专栏筛选");
  await app.press("label:最新发布");
  await app.press("label:科技");
  await app.press("label:应用筛选");
  await app.waitFor("text:最新发布 · 科技");
  expect(app.layout("label:专栏")?.clipped).toBe(false);
  await app.press("label:综合");
  await app.waitFor("text:视频甲");
  await app.press("label:专栏");
  await app.press("label:筛选");
  expect(app.accessibility("label:科技")?.selected).toBe(true);
  await app.press("label:重置");
  await app.press("id:vod-back");
  await app.waitFor("text:最新发布 · 科技");
  const initial = { kind: "article", order: "totalrank", categoryId: 0 };
  expect(reads.slice(1)).toEqual([initial, { kind: "article", order: "pubdate", categoryId: 17 }]
    .map(target => ({ action: "search", keyword, page: 1, target })));
  await app.press("label:编辑关键词");
  await app.clear("id:vod-input");
  await app.type("id:vod-input", "另一篇");
  await app.submit("id:vod-input");
  expect(reads[3]).toEqual({ action: "search", keyword: "另一篇", page: 1, target: initial });
  await app.type("id:vod-input", " -广告");
  await app.submit("id:vod-input");
  await app.waitFor("text:视频甲");
  expect(reads[4]).toEqual({ action: "search", keyword: "另一篇 -广告", page: 1, target: { kind: "all" } });
  expect(app.accessibility("label:综合")?.selected).toBe(true);
  expect(app.accessibility("label:专栏")?.description).toBe(undefined);
});

test("reselecting the current result tab scrolls to its highlights without reloading", async () => {
  let loads = 0;
  const app = await start(q => {
    if (q.action !== "search") return;
    ++loads;
    return { users: [user], hasMore: false, items: Array.from({ length: 30 }, (_, index) => ({
      ...video, title: "视频" + index, bvid: "v" + index,
    })) };
  });
  await app.waitFor("text:用户甲");
  await app.scroll("id:vod-card-v0", 1800);
  await app.waitFor("text:视频18");
  await app.press("label:综合");
  await app.clock!.runFor(800);
  expect(app.layout("text:用户甲")?.clipped).toBe(false);
  expect(loads).toBe(1);
});

test("five empty user pages automatically continue before a confirmed end", async () => {
  const pages: number[] = [];
  const app = await start((q) => {
    if (q.target?.kind !== "user") return;
    pages.push(q.page);
    return { items: [], hasMore: q.page < 6 };
  });
  await app.press("label:用户");
  await app.waitFor("text:正在加载用户…");
  expect(pages).toEqual([1, 2, 3, 4, 5]);
  expect(app.count("text:没有找到用户")).toBe(0);
  await app.clock!.runFor(300);
  await app.waitFor("text:没有找到用户");
  expect(pages).toEqual([1, 2, 3, 4, 5, 6]);
});
