import { expect, open, test } from "nsh/test";

type Query = { action: string; roleRevision?: number; tagId?: number; keyword?: string; page: number };
const profile = (revision: number) => ({
  revision, accounts: ["1", "2"], roles: [String(revision), null, null, null],
  roleRevisions: [revision, 0, 0, 0], preferences: {},
});
const page = (name: string, mid = "1", hasMore = false) => ({ items: [{ name, mid, signature: "" }], hasMore });
const empty = { items: [], hasMore: false };

async function launch(query: (request: Query) => unknown, revision = () => 1) {
  const app = await open("./App.tsx", {
    width: 320, height: 380, clock: {},
    host: { handlers: {
      "profile.command": () => profile(revision()),
      "vod.query": (data: unknown) => query(data as Query),
    } },
  });
  await app.press("label:我的");
  await app.press("label:关注");
  return app;
}

test("following groups retry independently and page by tag including zero on short screens", async () => {
  let attempts = 0;
  let failed = false;
  const reads: unknown[] = [];
  const app = await launch(q => {
    if (q.action === "followGroups") {
      if (!attempts++) throw new Error("分组超时");
      return [{ id: 0, name: "默认", count: 2 }, { id: -10, name: "特别关注" }];
    }
    if (q.action === "following") return page(q.keyword || "所有作者");
    if (q.action !== "followGroup") return empty;
    reads.push([q.roleRevision, q.tagId, q.page]);
    if (q.tagId === -10) return empty;
    if (q.page === 1) return page("甲", "1", true);
    if (!failed) { failed = true; throw new Error("成员超时"); }
    return page("乙", "2");
  });
  await app.waitFor("text:所有作者");
  await app.press("label:重试分组");
  await app.waitFor("text:默认 (2)");
  await app.press("label:默认");
  await app.waitFor("text:成员超时");
  expect(app.count("text:该分组暂无关注")).toBe(0);
  expect(app.layout("label:重试")?.clipped).toBe(false);
  await app.press("label:重试");
  await app.waitFor("text:乙");
  expect(app.count("text:甲")).toBe(1);
  await app.press("label:特别关注");
  await app.waitFor("text:该分组暂无关注");
  await app.type("label:搜索关注的用户", "星河");
  await app.press("label:搜索");
  await app.waitFor("text:星河");
  await app.press("label:全部关注");
  await app.waitFor("text:所有作者");
  expect(reads).toEqual([[1, 0, 1], [1, 0, 2], [1, 0, 2], [1, -10, 1]]);
});

test("an empty group can refresh by pull, retry in place and return to all authors", async () => {
  let reads = 0;
  let complete!: (value: unknown) => void;
  const app = await launch(q => {
    if (q.action === "followGroups") return [{ id: 7, name: "旅行" }];
    if (q.action === "following") return page("所有作者");
    if (q.action !== "followGroup" || q.tagId !== 7) return empty;
    ++reads;
    if (reads === 2) throw new Error("读取失败");
    if (reads === 3) return new Promise(resolve => { complete = resolve; });
    return empty;
  });
  await app.press("label:旅行");
  const hint = "text:该分组暂无关注";
  await app.waitFor(hint);
  expect(app.layout(hint)?.clipped).toBe(false);
  await app.drag(hint, { y: 280 });
  await app.clock!.runFor(500);
  expect(reads).toBe(2);
  await app.waitFor("text:读取失败");
  expect(app.count(hint)).toBe(0);
  await app.press("label:重试");
  await app.waitFor("text:正在加载…");
  expect(app.count(hint)).toBe(0);
  complete(page("新作者"));
  await app.waitFor("text:新作者");
  await app.press("label:全部关注");
  await app.waitFor("text:所有作者");
  expect(reads).toBe(3);
});

test("reselecting a group scrolls to its first author without requesting another page", async () => {
  let reads = 0;
  const app = await launch(q => {
    if (q.action === "followGroups") return [{ id: 7, name: "旅行" }];
    if (q.action !== "followGroup") return empty;
    ++reads;
    return { items: Array.from({ length: 30 }, (_, i) => ({ mid: String(i + 1), name: "作者" + i, signature: "" })), hasMore: false };
  });
  await app.press("label:旅行");
  const first = "label:查看 作者0 的投稿";
  await app.scroll(first, 1080);
  expect(app.layout("label:查看 作者16 的投稿")?.clipped).toBe(false);
  await app.press("label:旅行");
  await app.clock!.runFor(500);
  expect(app.layout(first)?.clipped).toBe(false);
  expect(reads).toBe(1);
});

test("following groups are available in my space and private in nested creator spaces", async () => {
  let directories = 0;
  const app = await open("./App.tsx", {
    width: 320, height: 640, clock: {},
    host: { handlers: {
      "profile.command": profile(1),
      "vod.query": (data: unknown) => {
        const q = data as Query & { mid?: string };
        if (q.action === "creator") return { name: "用户" + q.mid, followingCount: 1 };
        if (q.action === "following") return page(q.mid === "42" ? "其他关注" : "我的关注");
        if (q.action === "followGroups") {
          ++directories;
          return [{ id: 9, name: "音乐" }];
        }
        if (q.action === "followGroup") return page("音乐人", "42");
        return empty;
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的空间 UID 1");
  await app.press("label:查看关注");
  await app.press("label:音乐");
  await app.press("label:查看 音乐人 的投稿");
  await app.press("label:查看关注");
  await app.waitFor("text:其他关注");
  expect(app.count("label:搜索关注的用户")).toBe(0);
  expect(app.count("label:音乐")).toBe(0);
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.waitFor("text:音乐人");
  expect(directories).toBe(1);
});

test("following groups ignore old pages after switching tags and main accounts", async () => {
  let revision = 1;
  let oldTag!: (result: unknown) => void;
  let oldReader!: (result: unknown) => void;
  const app = await launch(q => {
    if (q.action === "followGroups") return q.roleRevision === 1
      ? [{ id: 8, name: "音乐" }, { id: -2, name: "旧组" }] : [{ id: 9, name: "新组" }];
    if (q.action === "following") return page("账号" + q.roleRevision);
    if (q.action === "followGroup") return new Promise(resolve => {
      if (q.tagId === 8) oldTag = resolve;
      else oldReader = resolve;
    });
    return empty;
  }, () => revision);
  await app.press("label:音乐");
  await app.press("label:旧组");
  oldTag(page("旧分组成员"));
  await app.setLifecycle("background");
  expect(app.count("text:旧分组成员")).toBe(0);
  revision = 2;
  await app.setLifecycle("active");
  await app.waitFor("text:账号2");
  oldReader(page("旧账号成员"));
  await app.waitFor("label:新组");
  expect(app.count("label:旧组")).toBe(0);
  expect(app.count("text:旧账号成员")).toBe(0);
});
