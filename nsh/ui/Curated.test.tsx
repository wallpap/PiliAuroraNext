import { expect, open, test } from "nsh/test";
import { createAuthorChecks } from "./DiscoveryList";
import { createDiscoverySession } from "./DiscoverySession";

const issues = [{ number: 53, name: "第 53 期" }, { number: 51, name: "往期" }, { number: 50, name: "" }];
const directory = { revision: 17, issues };
const video = (title: string) => ({ bvid: title, title, cover: null, author: "作者" });
const page = (title: string, hasMore = false) => ({ items: [video(title)], hasMore });
const profile = { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: { showHotRcmd: true } };

test("weekly uses directory order, skips gaps, and retries an issue without refetching the directory", async () => {
  const queries: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 390, height: 740,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; number: number };
        if (q.action === "weeklyIssues") { queries.push(q); return directory; }
        if (q.action !== "weekly") return page("其他频道");
        queries.push(q);
        if (queries.length === 3) throw new Error("期数读取失败");
        return { ...page(`周刊 ${q.number}`), name: `本周精选 ${q.number}`, label: `精选 ${q.number}`, reminder: "周五更新" };
      },
    } },
  });
  await app.press("label:热门");
  await app.press("label:打开每周必看");
  await app.waitFor("text:周刊 53");
  expect(app.enabled("label:下期")).toBe(false);
  expect(app.count("text:本周精选 53")).toBe(1);
  expect(app.count("text:精选 53")).toBe(1);
  expect(app.count("text:周五更新")).toBe(1);
  await app.press("label:上期");
  await app.waitFor("text:期数读取失败");
  expect(app.count("text:周刊 53")).toBe(0);
  expect(app.count("text:本周精选 53")).toBe(0);
  expect(app.count("text:精选 53")).toBe(0);
  expect(app.count("text:周五更新")).toBe(0);
  await app.press("label:重试");
  await app.waitFor("text:周刊 51");
  await app.press("label:选择期数");
  expect(app.accessibility("label:第 51 期 · 往期")?.selected).toBe(true);
  await app.press("label:第 50 期");
  await app.waitFor("text:周刊 50");
  expect(app.enabled("label:上期")).toBe(false);
  await app.press("label:下期");
  await app.waitFor("text:周刊 51");
  await app.press("id:vod-back");
  expect(app.accessibility("label:热门")?.selected).toBe(true);
  await app.press("label:打开每周必看");
  await app.waitFor("text:周刊 51");
  expect(queries).toEqual([{ action: "weeklyIssues" },
    ...[53, 51, 51, 50, 51].map((number) => ({ action: "weekly", number, revision: 17 }))]);
});

test("weekly dialog centers the current issue and dismisses before the channel in both orientations", async () => {
  const reads: number[] = [];
  const issues = Array.from({ length: 100 }, (_, i) => ({ number: 100 - i, name: `第 ${100 - i} 期` }));
  const app = await open("./App.tsx", {
    width: 320, height: 600, platform: "android", safeArea: { top: 24, bottom: 16, left: 0, right: 0 },
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; number: number };
        if (q.action === "weeklyIssues") return { revision: 17, issues };
        if (q.action !== "weekly") return page("推荐内容");
        reads.push(q.number);
        return page(`周刊 ${q.number}`);
      },
    } },
  });
  await app.press("label:热门");
  await app.press("label:打开每周必看");
  await app.waitFor("label:周刊 100");
  await app.press("label:选择期数");
  expect(app.layout("id:weekly-dialog")).toMatchObject({ width: 240, height: 240, clipped: false });
  expect(app.enabled("label:第 100 期")).toBe(false);
  await app.scroll("id:weekly-issues", 18 * 44);
  await app.press("label:第 80 期");
  await app.waitFor("label:周刊 80");
  await app.press("label:选择期数");
  for (const [width, height] of [[320, 600], [640, 320]]) {
    await app.setViewport(width, height);
    const box = app.layout("id:weekly-dialog")!;
    const selected = app.layout("label:第 80 期")!;
    expect(box.clipped).toBe(false);
    expect(box.width).toBe(box.height);
    expect(selected.clipped).toBe(false);
    expect(Math.abs(selected.y + 22 - box.y - box.height / 2)).toBeLessThanOrEqual(1);
  }
  await app.host.send("vod.back");
  await app.waitFor("label:选择期数");
  expect(app.count("id:weekly-dialog")).toBe(0);
  await app.press("label:选择期数");
  await app.press("id:weekly-backdrop", { position: { x: 2, y: 2 } });
  expect(app.count("id:weekly-dialog")).toBe(0);
  expect(reads).toEqual([100, 80]);
  await app.host.send("vod.back");
  await app.waitFor("label:打开每周必看");
});

test("directory errors retry the directory; refresh retains a valid selection and drops missing issues", async () => {
  let attempt = 0;
  const reads: number[] = [];
  const app = await open("./App.tsx", {
    width: 390, height: 740,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; number: number };
        if (q.action === "weeklyIssues") {
          if (++attempt === 1) throw new Error("目录暂时不可用");
          if (attempt === 4) return { ...directory, issues: issues.slice(2) };
          if (attempt === 5) return { ...directory, issues: [] };
          return directory;
        }
        if (q.action !== "weekly") return page("推荐内容");
        reads.push(q.number);
        return page(`精选 ${q.number}`);
      },
    } },
  });
  await app.press("label:热门");
  expect(app.layout("label:打开排行榜")!.y).toBe(app.layout("label:打开入站必刷")!.y);
  await app.press("label:打开每周必看");
  await app.waitFor("text:目录暂时不可用");
  expect(app.count("label:选择期数")).toBe(0);
  await app.press("label:重试");
  await app.waitFor("text:精选 53");
  await app.press("label:上期");
  await app.press("label:首页");
  await app.waitFor("text:精选 51");
  await app.press("label:首页");
  await app.waitFor("text:精选 50");
  await app.press("label:首页");
  await app.waitFor("text:暂无每周必看期数");
  expect(app.count("label:选择期数")).toBe(0);
  expect(app.count("text:精选 50")).toBe(0);
  expect(reads).toEqual([53, 51, 51, 50]);
});

test("weekly refresh keeps the last confirmed issue through errors and pending author checks", async () => {
  let catalogs = 0;
  let retry = false;
  let verify!: (blocked: boolean) => void;
  const app = await open("./App.tsx", {
    width: 320, height: 640,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; number: number };
        if (q.action === "weeklyIssues") return ++catalogs === 1 ? directory : { ...directory, issues: issues.slice(1) };
        if (q.action === "checkAuthors") return new Promise<boolean>(resolve => { verify = resolve; });
        if (q.action !== "weekly") return page("推荐内容");
        if (q.number === 53) return { ...page("旧内容"), name: "上次周刊" };
        if (!retry) throw new Error("本次刷新失败");
        return { name: "新版周刊", items: [{ ...video("新内容"), checkAuthors: 8 }], hasMore: false };
      },
    } },
  });
  await app.press("label:热门");
  await app.press("label:打开每周必看");
  await app.waitFor("label:旧内容");
  await app.press("label:首页");
  await app.waitFor("text:本次刷新失败");
  expect(app.count("label:旧内容")).toBe(1);
  expect(app.count("text:上次周刊")).toBe(1);
  expect(app.layout("label:重试")?.clipped).toBe(false);
  retry = true;
  await app.press("label:重试");
  expect(app.count("text:上次周刊")).toBe(1);
  expect(app.count("label:新内容")).toBe(0);
  verify(false);
  await app.waitFor("label:新内容");
  expect(app.count("text:新版周刊")).toBe(1);
  expect(app.count("label:旧内容")).toBe(0);
  expect(catalogs).toBe(2);
});

test("home readers retain pagination through a search, but never across recommendation role changes", async () => {
  const reads: string[] = [];
  let revision = 1;
  const app = await open("./App.tsx", {
    width: 400, height: 740,
    host: { handlers: {
      "profile.command": () => ({ ...profile, revision, roleRevisions: [0, 0, revision, 0] }),
      "vod.query": (data: unknown) => {
        const q = data as { action: string; page: number };
        const key = `${revision}:${q.action}:${q.page}`;
        reads.push(key);
        return page(key, q.action === "precious" && q.page < 2);
      },
    } },
  });
  await app.waitFor("text:1:recommendations:1");
  await app.press("label:热门");
  await app.press("label:打开入站必刷");
  await app.press("label:推荐");
  await app.press("label:热门");
  await app.press("label:打开入站必刷");
  await app.waitFor("text:1:precious:2");
  await app.type("id:vod-input", "搜索");
  await app.press("id:vod-submit");
  await app.waitFor("text:1:search:1");
  await app.press("id:vod-back");
  await app.waitFor("text:1:precious:2");
  expect(app.count("label:加载更多")).toBe(0);
  await app.host.send("vod.back");
  await app.waitFor("label:打开入站必刷");
  await app.press("label:推荐");
  await app.press("label:首页");
  ++revision;
  await app.press("label:设置");
  await app.press("id:vod-back");
  await app.waitFor("text:2:recommendations:1");
  await app.press("label:热门");
  await app.press("label:打开入站必刷");
  await app.waitFor("text:2:precious:2");
  expect(app.count("text:2:precious:1")).toBe(1);
  expect(app.count("text:1:precious:2")).toBe(0);
  expect(reads).toEqual(["1:recommendations:1", "1:popular:1", "1:precious:1", "1:precious:2", "1:search:1",
    "1:recommendations:1", "2:recommendations:1", "2:popular:1", "2:precious:1", "2:precious:2"]);
});

const many = (prefix: string) => Array.from({ length: 60 }, (_, i) => video(`${prefix}-${i}`));

test("popular rows adapt to available width and the shortcut opens the cached ranking feed", async () => {
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 360, height: 740,
    host: { handlers: {
      "vod.has-back": () => null,
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const { action } = data as { action: string };
        reads.push(action);
        return { items: many(action), hasMore: false };
      },
    } },
  });
  await app.press("label:热门");
  await app.waitFor("label:打开排行榜");
  const row = (index: number) => app.layout(`id:vod-card-popular-${index}`)!;
  expect(row(1).y > row(0).y).toBe(true);
  expect(app.layout("label:打开入站必刷")?.clipped).toBe(false);
  await app.setViewport(1080, 740);
  expect(row(1).y).toBe(row(0).y);
  expect(row(1).x > row(0).x).toBe(true);
  await app.press("label:打开排行榜");
  await app.waitFor("label:第 1 名 ranking-0");
  const hasBack = () => app.host.posts().filter((event) => event.name === "vod.has-back").at(-1)?.data;
  expect(hasBack()).toBe(true);
  expect(app.accessibility("label:热门")?.selected).toBe(true);
  expect(app.accessibility("label:分区")?.selected).toBe(false);
  await app.host.send("vod.back");
  await app.waitFor("label:打开排行榜");
  expect(hasBack()).toBe(false);
  await app.press("label:分区");
  expect(app.accessibility("label:分区")?.selected).toBe(true);
  expect(app.count("id:vod-back")).toBe(0);
  await app.press("label:热门");
  await app.press("label:打开排行榜");
  expect(reads).toEqual(["recommendations", "popular", "ranking"]);
});

test("a grid and a search reader restore their own visible rows after navigation, but not on refresh", async () => {
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 400, height: 780, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const { action } = data as { action: string };
        if (action === "detail") throw new Error("视频详情占位");
        reads.push(action);
        return { items: many(action), hasMore: false };
      },
    } },
  });
  const shown = (title: string) => app.layout(`id:vod-card-${title}`)?.clipped === false;
  await app.waitFor("text:recommendations-0");
  const stride = app.layout("id:vod-card-recommendations-2")!.y - app.layout("id:vod-card-recommendations-0")!.y;
  await app.scroll("id:vod-card-recommendations-0", stride * 10);
  expect(shown("recommendations-20")).toBe(true);
  await app.press("label:热门");
  expect(shown("popular-0")).toBe(true);
  await app.scroll("id:vod-card-popular-0", 930);
  expect(shown("popular-10")).toBe(true);
  await app.press("label:推荐");
  expect(shown("recommendations-20")).toBe(true);
  await app.press("id:vod-card-recommendations-20");
  await app.waitFor("text:视频详情占位");
  await app.press("id:vod-back");
  expect(shown("recommendations-20")).toBe(true);
  await app.type("id:vod-input", "测试");
  await app.press("id:vod-submit");
  await app.scroll("id:vod-card-search-0", 1010);
  expect(shown("search-11")).toBe(true);
  await app.press("label:筛选");
  await app.waitFor("id:search-filter-backdrop");
  await app.host.send("vod.back");
  expect(app.count("id:search-filter-backdrop")).toBe(0);
  expect(shown("search-11")).toBe(true);
  await app.press("id:vod-back");
  expect(shown("recommendations-20")).toBe(true);
  await app.press("label:热门");
  expect(shown("popular-10")).toBe(true);
  await app.press("label:热门");
  expect(shown("popular-0")).toBe(true);
  expect(app.layout("label:打开排行榜")?.clipped).toBe(false);
  await app.scroll("id:vod-card-popular-0", 930);
  await app.press("label:首页");
  expect(shown("popular-0")).toBe(true);
  await app.press("label:首页");
  expect(shown("popular-0")).toBe(true);
  expect(reads).toEqual(["recommendations", "popular", "search", "popular"]);
});

test("desktop fills a short grid, fits seven cards across and opens search from the rail", async () => {
  let pages = 0;
  const app = await open("./App.tsx", {
    width: 1706, height: 890,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        if ((data as { action: string }).action !== "recommendations") return { items: [], hasMore: false };
        pages++;
        return { items: many("grid").slice((pages - 1) * 14, pages * 14), hasMore: pages < 2 };
      },
    } },
  });
  await app.waitFor("text:grid-14");
  expect(pages).toBe(2);
  const row = (index: number) => app.layout(`id:vod-card-grid-${index}`)!.y;
  expect(row(0)).toBe(row(6));
  expect(row(7) > row(0)).toBe(true);
  await app.setViewport(1266, 754);
  expect(row(0)).toBe(row(4));
  expect(row(5) > row(0)).toBe(true);
  await app.setViewport(960, 640);
  expect(row(0)).toBe(row(3));
  expect(row(4) > row(0)).toBe(true);
  expect(app.count("id:vod-input")).toBe(0);
  expect(app.layout("id:profile-open")!.x < 130).toBe(true);
  const first = app.layout("label:直播")!;
  const last = app.layout("label:影视")!;
  expect((first.x + last.x + last.width) / 2).toBe((960 + 130) / 2);
  expect(app.layout("label:分区")!.height).toBe(42);
  await app.press("label:搜索");
  await app.waitFor("id:vod-input");
});

test("scrolling near the end stops at errors and resumes empty pages only on the active tab", async () => {
  const pages: number[] = [];
  const app = await open("./App.tsx", {
    width: 400, height: 780, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; page: number };
        if (q.action !== "precious") return page("推荐");
        pages.push(q.page);
        if (pages.length === 2) throw new Error("分页中断");
        return { items: q.page === 1 ? many("精选") : [], hasMore: q.page < 11 };
      },
    } },
  });
  await app.press("label:热门");
  await app.press("label:打开入站必刷");
  await app.scroll("id:vod-card-精选-0", 1600);
  expect(pages).toEqual([1]);
  await app.scroll("id:vod-card-精选-18", 6000);
  expect(pages).toEqual([1, 2]);
  await app.press("label:推荐");
  await app.press("label:热门");
  await app.press("label:打开入站必刷");
  expect(pages).toEqual([1, 2]);
  await app.scroll("id:vod-card-精选-58", -820);
  await app.scroll("id:vod-card-精选-50", 820);
  expect(pages).toEqual([1, 2]);
  await app.press("label:重试");
  expect(pages).toEqual([1, 2, 2, 3, 4, 5, 6]);
  await app.press("label:推荐");
  await app.clock!.runFor(1000);
  expect(pages.length).toBe(7);
  await app.press("label:热门");
  await app.press("label:打开入站必刷");
  expect(pages.slice(7)).toEqual([7, 8, 9, 10, 11]);
});

test("late directories cannot start a second request after reset or disposal; hidden issues wait", async () => {
  const queries: unknown[] = [];
  const replies: Array<(data: unknown) => void> = [];
  const session = createDiscoverySession(createAuthorChecks(), <T,>(query: Record<string, unknown>) => {
    queries.push(query);
    return new Promise<T>((resolve) => replies.push((data) => resolve(data as T)));
  });
  const finish = async (index: number, data: unknown) => {
    replies[index](data);
    for (let i = 0; i < 6; ++i) await Promise.resolve();
  };
  session.selectFeed("weekly");
  session.refresh();
  await finish(0, directory);
  expect(session.issue()).toBe(null);
  session.selectFeed("popular");
  await finish(1, { revision: null, issues });
  expect(queries.length).toBe(3);
  session.selectFeed("weekly");
  await Promise.resolve();
  expect(queries[3]).toEqual({ action: "weekly", number: 53, revision: null });
  session.selectIssue(51);
  await finish(3, { ...page("旧期"), label: "旧标签" });
  expect(session.weeklyInfo().label).toBe(undefined);
  expect(queries[4]).toEqual({ action: "weekly", number: 51, revision: null });
  expect(session.items()).toEqual([]);
  await finish(4, { ...page("新期"), label: "新标签" });
  expect(session.weeklyInfo().label).toBe("新标签");
  expect(session.items()).toEqual([video("新期")]);
  session.reload();
  session.dispose();
  await finish(2, page("热门"));
  await finish(5, directory);
  expect(queries.length).toBe(6);
  expect(session.issues()).toEqual([]);
});
