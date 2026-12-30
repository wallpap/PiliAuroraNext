import { expect, open, test } from "nsh/test";

const topic = { id: "9007199254740999", name: "白夜", views: 12345, discuss: 45 };
const post = { id: "7", author: "乙", text: "白夜日记", pictures: [] };
const empty = { items: [], hasMore: false, offset: null };
const profile = { revision: 1, accounts: ["1", "2"], roles: ["1", null, "2", null],
  roleRevisions: [8, 0, 20, 0], preferences: {} };

for (const guest of [true, false]) test("recommended topics keep the route and reader for " +
  (guest ? "a guest" : "separate main and recommendation accounts"), async () => {
  const reads: unknown[] = [];
  const app = await open("./App.tsx", { width: 320, height: 568, host: { handlers: {
    "profile.command": guest ? { ...profile, accounts: [], roles: [null, null, null, null] } : profile,
    "vod.query": (data: unknown) => {
      const q = data as Record<string, unknown>;
      if (q.action === "dynamics") reads.push(q.action);
      if (q.action === "recommendedTopics") {
        reads.push(q);
        return { ...empty, items: [topic, topic] };
      }
      if (q.action === "dynamicTopic") {
        reads.push(q);
        return { ...topic, description: "夜色" };
      }
      if (q.action === "dynamicTopicFeed") {
        reads.push([q.id, q.roleRevision, q.recommendRevision]);
        return { ...empty, items: [post] };
      }
      if (q.action === "dynamicDetail") { reads.push(q); return post; }
      return empty;
    },
  } } });
  await app.press("label:动态");
  expect(app.layout("label:推荐话题")!.clipped).toBe(false);
  await app.press("label:推荐话题");
  await app.waitFor("text:1.2万浏览 · 45讨论");
  expect(app.count("label:查看话题白夜")).toBe(1);
  await app.press("label:查看话题白夜");
  await app.waitFor("text:夜色");
  await app.press("label:乙的动态，白夜日记");
  await app.host.send("vod.back");
  await app.waitFor("label:乙的动态，白夜日记");
  await app.press("id:vod-back");
  await app.waitFor("label:查看话题白夜");
  await app.press("id:vod-back");
  await app.waitFor(guest ? "label:前往账号与备份" : "label:写动态");
  const roleRevision = guest ? null : 8;
  expect(reads).toEqual([...(guest ? [] : ["dynamics"]), { action: "recommendedTopics", recommendRevision: 20 },
    { action: "dynamicTopic", id: topic.id, roleRevision }, [topic.id, roleRevision, 20],
    { action: "dynamicDetail", id: post.id, roleRevision }]);
});

test("topic refresh retains rows on failure and a new recommendation owner discards a late retry", async () => {
  let revision = 1;
  let finish!: (result: unknown) => void;
  const reads: number[] = [];
  const app = await open("./App.tsx", { width: 1024, height: 720, clock: {}, host: { handlers: {
    "profile.command": () => ({ ...profile, revision, roleRevisions: [8, 0, 19 + revision, 0] }),
    "vod.query": (data: unknown) => {
      const q = data as { action: string; recommendRevision: number };
      if (q.action !== "recommendedTopics") return empty;
      reads.push(q.recommendRevision);
      if (reads.length === 2) throw new Error("刷新话题失败");
      if (reads.length === 3) return new Promise(resolve => { finish = resolve; });
      return revision === 1 ? { ...empty, items: [topic] } : empty;
    },
  } } });
  await app.press("label:动态");
  await app.press("label:推荐话题");
  await app.waitFor("label:查看话题白夜");
  await app.press("label:刷新推荐话题");
  await app.waitFor("text:刷新话题失败");
  expect(app.count("label:查看话题白夜")).toBe(1);
  await app.press("label:重试");
  await app.setLifecycle("background");
  ++revision;
  await app.setLifecycle("active");
  await app.waitFor("text:暂无推荐话题");
  finish({ ...empty, items: [topic] });
  await app.clock!.runFor(50);
  expect(app.count("label:查看话题白夜")).toBe(0);
  expect(reads).toEqual([20, 20, 20, 21]);
});

test("a covered topic list restores its scroll and defers a new reader until back", async () => {
  let revision = 1;
  const reads: number[] = [];
  const topics = Array.from({ length: 25 }, (_, i) => ({ ...topic, id: String(i + 1), name: "白夜" + i }));
  const app = await open("./App.tsx", { width: 360, height: 560, host: { handlers: {
    "profile.command": () => ({ ...profile, revision, roleRevisions: [8, 0, 19 + revision, 0] }),
    "vod.query": (data: unknown) => {
      const q = data as { action: string; recommendRevision: number };
      if (q.action === "dynamicTopic") return topic;
      if (q.action !== "recommendedTopics") return empty;
      reads.push(q.recommendRevision);
      return { ...empty, items: revision === 1 ? topics : [topic] };
    },
  } } });
  await app.press("label:动态");
  await app.press("label:推荐话题");
  await app.scroll("id:recommended-topics", 760);
  const row = "label:查看话题白夜15";
  const y = app.layout(row)!.y;
  await app.press(row);
  await app.press("id:vod-back");
  expect(app.layout(row)!.y).toBe(y);
  await app.press(row);
  await app.setLifecycle("background");
  ++revision;
  await app.setLifecycle("active");
  await app.waitFor("text:暂无话题动态");
  expect(reads).toEqual([20]);
  await app.press("id:vod-back");
  await app.waitFor("label:查看话题白夜");
  expect(reads).toEqual([20, 21]);
});

async function composer(lookup: (keyword: string, page: number) => unknown) {
  const writes: unknown[] = [];
  const reads: unknown[] = [];
  let revision = 1;
  const app = await open("./App.tsx", { width: 360, height: 680, clock: {}, host: { handlers: {
    "profile.command": () => ({ ...profile, revision, roleRevisions: [7 + revision, 0, 20, 0] }),
    "vod.query": (data: unknown) => {
      const q = data as { action: string; keyword: string; page: number; roleRevision: number };
      if (q.action === "recommendedTopics") return { ...empty, items: [topic] };
      if (q.action === "dynamicTopic") return { ...topic, name: "白夜新名" };
      if (q.action === "dynamics") return { ...empty, items: [post] };
      if (q.action === "dynamicDetail") return post;
      if (q.action === "searchPublishTopics") {
        reads.push([q.keyword, q.page, q.roleRevision]);
        return lookup(q.keyword, q.page);
      }
      if (q.action === "publishDynamic") {
        writes.push(q);
        return { state: "published", id: "101" };
      }
      return empty;
    },
  } } });
  await app.press("label:动态");
  return { app, reads, writes, replace: () => ++revision };
}

test("participation uses the canonical name and preserves a draft when returning to the topic", async () => {
  const { app, reads, writes } = await composer(() => empty);
  await app.press("label:推荐话题");
  await app.press("label:查看话题白夜");
  await app.waitFor("text:#白夜新名");
  await app.press("label:参与话题");
  await app.waitFor("label:更换话题");
  await app.type("label:动态正文", "🌙");
  await app.host.send("vod.back");
  await app.waitFor("text:#白夜新名");
  await app.press("label:继续草稿");
  expect(app.value("label:动态正文")).toBe("🌙");
  await app.press("label:发布动态");
  expect(writes).toEqual([{ action: "publishDynamic", roleRevision: 8, message: "🌙", repostId: null,
    topic: { id: topic.id, name: "白夜新名" } }]);
  expect(reads).toEqual([]);
  await app.waitFor("text:#白夜新名");
});

test("topic search drops stale rows, retries the failed page and keeps the chosen topic separate from a repost", async () => {
  let finish!: (result: unknown) => void;
  let attempt = 0;
  const { app, reads, writes } = await composer((keyword, page) => {
    if (!keyword) return new Promise(resolve => { finish = resolve; });
    if (page === 1) return { items: [{ ...topic, id: "1", name: "白天" }], hasMore: true };
    if (!attempt++) throw new Error("下一页失败");
    return { ...empty, items: [topic] };
  });
  await app.press("label:乙的动态，白夜日记");
  await app.press("label:转发");
  await app.press("label:选择话题");
  await app.type("label:搜索话题", "白");
  await app.press("label:搜索");
  await app.waitFor("text:下一页失败");
  await app.press("label:重试");
  await app.waitFor("label:选择话题白夜");
  finish({ ...empty, items: [{ ...topic, name: "旧结果" }] });
  await app.clock!.runFor(50);
  expect(app.count("text:旧结果")).toBe(0);
  await app.press("label:选择话题白夜");
  await app.press("label:更换话题");
  expect(app.value("label:搜索话题")).toBe("白");
  await app.host.send("vod.back");
  await app.press("label:确认转发");
  expect(reads).toEqual([["", 1, 8], ["白", 1, 8], ["白", 2, 8], ["白", 2, 8]]);
  expect(writes).toEqual([{ action: "publishDynamic", roleRevision: 8, message: "", repostId: "7",
    topic: { id: topic.id, name: topic.name } }]);
});

test("cancel restores a scrolled topic search and removing the selection omits it from the write", async () => {
  const rows = Array.from({ length: 48 }, (_, i) => ({ ...topic, id: String(i + 1), name: "星河" + i }));
  const { app, writes } = await composer(() => ({ ...empty, items: rows }));
  await app.press("label:写动态");
  await app.type("label:动态正文", "正文");
  await app.press("label:选择话题");
  await app.scroll("id:topic-results", 1250);
  expect(app.layout("label:选择话题星河22")!.clipped).toBe(false);
  await app.press("label:取消");
  await app.press("label:选择话题");
  expect(app.layout("label:选择话题星河22")!.clipped).toBe(false);
  await app.press("label:选择话题星河22");
  await app.press("label:更换话题");
  await app.press("label:选择话题星河23");
  await app.waitFor("text:星河23");
  await app.press("label:移除话题");
  await app.press("label:发布动态");
  expect(writes).toEqual([{ action: "publishDynamic", message: "正文", repostId: null, roleRevision: 8 }]);
});

test("replacing credentials for the same user clears the topic search, draft and late response", async () => {
  let finish!: (result: unknown) => void;
  const { app, reads, replace } = await composer(keyword => keyword
    ? new Promise(resolve => { finish = resolve; }) : empty);
  await app.press("label:写动态");
  await app.type("label:动态正文", "旧正文");
  await app.press("label:选择话题");
  await app.waitFor("text:没有找到话题");
  await app.type("label:搜索话题", "白夜");
  await app.clock!.runFor(320);
  await app.setLifecycle("background");
  replace();
  await app.setLifecycle("active");
  await app.waitFor("label:写动态");
  finish({ ...empty, items: [topic] });
  await app.press("label:写动态");
  expect(app.value("label:动态正文")).toBe("");
  await app.press("label:选择话题");
  await app.waitFor("text:没有找到话题");
  expect(app.value("label:搜索话题")).toBe("");
  expect(app.count("label:选择话题白夜")).toBe(0);
  expect(reads).toEqual([["", 1, 8], ["白夜", 1, 8], ["", 1, 9]]);
});

test("reopening a topic shares the pending like and merges a concurrent favorite", async () => {
  const writes: unknown[] = [];
  let finish!: (result: unknown) => void;
  let details = 0;
  const app = await open("./App.tsx", { width: 320, height: 560, clock: {}, host: { handlers: {
    "profile.command": profile,
    "vod.query": (data: unknown) => {
      const q = data as { action: string; kind: string; active: boolean };
      if (q.action === "recommendedTopics") return { ...empty, items: [topic] };
      if (q.action === "dynamicTopic") {
        ++details;
        return { ...topic, like: { active: false, count: 79 }, favorite: { active: false, count: 21 } };
      }
      if (q.action === "setTopicReaction") {
        writes.push(q);
        if (writes.length === 1) return new Promise(resolve => { finish = resolve; });
        return { state: "applied" };
      }
      return empty;
    },
  } } });
  await app.press("label:动态");
  await app.press("label:推荐话题");
  await app.press("label:查看话题白夜");
  expect(app.layout("label:收藏话题")!.clipped).toBe(false);
  await app.press("label:点赞话题");
  await app.host.send("vod.back");
  await app.press("label:查看话题白夜");
  expect(app.accessibility("label:点赞话题")?.disabled).toBe(true);
  await app.press("label:收藏话题");
  await app.waitFor("text:22");
  finish({ state: "applied" });
  await app.clock!.runFor(20);
  await app.waitFor("text:80");
  await app.press("label:取消收藏话题");
  await app.press("label:取消点赞话题");
  await app.waitFor("text:79");
  expect(app.count("text:21")).toBe(1);
  expect(details).toBe(1);
  const base = { action: "setTopicReaction", id: topic.id, roleRevision: 8 };
  expect(writes).toEqual([{ ...base, kind: "like", active: true }, { ...base, kind: "favorite", active: true },
    { ...base, kind: "favorite", active: false }, { ...base, kind: "like", active: false }]);
});

test("a rejected topic change is retryable while a lost receipt requires a fresh header", async () => {
  let writes = 0;
  let details = 0;
  const app = await open("./App.tsx", { width: 360, height: 640, host: { handlers: {
    "profile.command": profile,
    "vod.query": (data: unknown) => {
      const q = data as { action: string };
      if (q.action === "recommendedTopics") return { ...empty, items: [topic] };
      if (q.action === "dynamicTopic") {
        if (++details === 2) throw new Error("核对失败");
        return { ...topic, like: { active: false, count: 11 }, favorite: { active: details === 3, count: details } };
      }
      if (q.action === "setTopicReaction") {
        if (++writes === 1) return { state: "rejected", message: "操作被拒绝" };
        return { state: "unknown" };
      }
      return empty;
    },
  } } });
  await app.press("label:动态");
  await app.press("label:推荐话题");
  await app.press("label:查看话题白夜");
  await app.press("label:收藏话题");
  await app.waitFor("text:操作被拒绝");
  await app.press("label:收藏话题");
  await app.waitFor("label:刷新核对");
  expect(app.accessibility("label:收藏话题")?.disabled).toBe(true);
  await app.press("label:刷新核对");
  await app.waitFor("text:核对失败");
  expect(app.accessibility("label:收藏话题")?.disabled).toBe(true);
  await app.press("label:刷新核对");
  await app.waitFor("label:取消收藏话题");
  expect(writes).toBe(2);
  expect(details).toBe(3);
});
