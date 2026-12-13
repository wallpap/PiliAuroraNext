import { expect, open, test } from "nsh/test";
import { createAuthorChecks } from "./DiscoveryList";
import { createDiscoverySession } from "./DiscoverySession";

const issues = [{ number: 53, name: "第 53 期" }, { number: 51, name: "往期" }, { number: 50, name: "" }];
const directory = { revision: 17, issues };
const video = (title: string) => ({ bvid: title, title, cover: null, author: "作者" });
const page = (title: string, hasMore = false) => ({ items: [video(title)], hasMore });
const profile = { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} };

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
        return page(`周刊 ${q.number}`);
      },
    } },
  });
  await app.press("label:每周必看");
  await app.waitFor("text:周刊 53");
  expect(app.enabled("label:下期")).toBe(false);
  await app.press("label:上期");
  await app.waitFor("text:期数读取失败");
  expect(app.count("text:周刊 53")).toBe(0);
  await app.press("label:重试");
  await app.waitFor("text:周刊 51");
  await app.press("label:选择期数");
  await app.press("label:第 50 期");
  await app.waitFor("text:周刊 50");
  expect(app.enabled("label:上期")).toBe(false);
  await app.press("label:下期");
  await app.waitFor("text:周刊 51");
  await app.press("label:热门");
  await app.press("label:每周必看");
  await app.waitFor("text:周刊 51");
  expect(queries).toEqual([{ action: "weeklyIssues" },
    ...[53, 51, 51, 50, 51].map((number) => ({ action: "weekly", number, revision: 17 }))]);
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
  expect(app.layout("label:推荐")!.y).toBe(app.layout("label:入站必刷")!.y);
  await app.press("label:每周必看");
  await app.waitFor("text:目录暂时不可用");
  expect(app.count("label:选择期数")).toBe(0);
  await app.press("label:重试");
  await app.waitFor("text:精选 53");
  await app.press("label:上期");
  await app.press("label:刷新");
  await app.waitFor("text:精选 51");
  await app.press("label:刷新");
  await app.waitFor("text:精选 50");
  await app.press("label:刷新");
  await app.waitFor("text:暂无每周必看期数");
  expect(app.count("label:选择期数")).toBe(0);
  expect(app.count("text:精选 50")).toBe(0);
  expect(reads).toEqual([53, 51, 51, 50]);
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
  await app.press("label:入站必刷");
  await app.press("label:推荐");
  await app.press("label:入站必刷");
  await app.press("label:加载更多");
  await app.waitFor("text:1:precious:2");
  await app.type("id:vod-input", "搜索");
  await app.press("id:vod-submit");
  await app.waitFor("text:1:search:1");
  await app.press("id:vod-back");
  await app.waitFor("text:1:precious:2");
  expect(app.count("label:加载更多")).toBe(0);
  await app.press("label:推荐");
  await app.press("label:刷新");
  ++revision;
  await app.press("label:设置");
  await app.press("id:vod-back");
  await app.waitFor("text:2:recommendations:1");
  await app.press("label:入站必刷");
  await app.waitFor("text:2:precious:1");
  expect(app.count("text:1:precious:2")).toBe(0);
  expect(reads).toEqual(["1:recommendations:1", "1:precious:1", "1:precious:2", "1:search:1",
    "1:recommendations:1", "2:recommendations:1", "2:precious:1"]);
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
  await finish(3, page("旧期"));
  expect(queries[4]).toEqual({ action: "weekly", number: 51, revision: null });
  expect(session.items()).toEqual([]);
  await finish(4, page("新期"));
  expect(session.items()).toEqual([video("新期")]);
  session.reload();
  session.dispose();
  await finish(2, page("热门"));
  await finish(5, directory);
  expect(queries.length).toBe(6);
  expect(session.issues()).toEqual([]);
});
