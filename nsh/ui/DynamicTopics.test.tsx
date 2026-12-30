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
