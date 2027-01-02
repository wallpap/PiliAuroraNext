import { expect, open, test } from "nsh/test";

const mid = "9007199254740993";
const author = { mid, name: "甲", face: null, signature: "" };
const second = { ...author, mid: "42", name: "乙" };
const third = { ...author, mid: "43", name: "丙" };
const others = Array.from({ length: 12 }, (_, index) => ({ ...author, mid: String(index + 100), name: String(index) }));
const profile = {
  revision: 1, accounts: ["1"], roles: ["1", null, null, null],
  roleRevisions: [8, 0, 0, 0], preferences: {},
};
const card = { ...author, following: true, blocked: false, fans: 3 };
const empty = { items: [], hasMore: false };
type Query = Record<string, unknown>;

const launch = (query: (request: Query) => unknown, signedIn = true) => open("./App.tsx", {
  width: 400, height: 860,
  host: { handlers: {
    "profile.command": signedIn ? profile : { ...profile, accounts: [], roles: [null, null, null, null] },
    "vod.query": (data: unknown) => {
      const request = data as Query;
      if (request.action === "following") return { ...empty, items: [author] };
      return query(request) ?? empty;
    },
  } },
});

test("confirms creator blocks and refreshes discovery without restoring follow on unblock", async () => {
  const writes: Query[] = [];
  let feeds = 0;
  const app = await launch((request) => {
    if (request.action === "recommendations") ++feeds;
    if (request.action === "creator") return card;
    if (request.action === "setAuthorBlocked") {
      writes.push(request);
      return { state: "saved" };
    }
  });
  await app.press("label:我的");
  await app.press("label:关注");
  await app.press("label:查看 甲 的投稿");
  await app.waitFor("label:取消关注");
  await app.press("label:拉黑");
  await app.press("label:取消");
  expect(writes.length).toBe(0);
  await app.press("label:拉黑");
  await app.press("label:确认拉黑");
  await app.waitFor("label:解除拉黑");
  expect(app.count("label:取消关注")).toBe(0);
  await app.press("label:解除拉黑");
  await app.press("label:确认解除拉黑");
  await app.waitFor("label:关注");
  expect(writes).toEqual([true, false].map((blocked) => ({ action: "setAuthorBlocked", mid, blocked, roleRevision: 8 })));
  expect(feeds).toBe(1);
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  expect(app.accessibility("label:我的")?.selected).toBe(true);
  await app.press("label:首页");
  await app.waitFor("label:推荐");
  expect(feeds).toBe(2);
});

test("guards both relationship buttons until an uncertain change is checked", async () => {
  let reads = 0;
  let writes = 0;
  const app = await launch((request) => {
    if (request.action === "creator" && request.mid === mid) {
      if (++reads === 1) return card;
      return { ...card, blocked: reads === 2 ? null : true, following: false };
    }
    if (request.action === "setAuthorBlocked") {
      ++writes;
      return { state: "unknown" };
    }
  });
  await app.press("label:我的");
  await app.press("label:关注");
  await app.press("label:查看 甲 的投稿");
  await app.press("label:拉黑");
  await app.press("label:确认拉黑");
  await app.waitFor("label:刷新名片");
  expect(app.enabled("label:拉黑")).toBe(false);
  expect(app.enabled("label:取消关注")).toBe(false);
  await app.press("label:刷新名片");
  await app.waitFor("text:暂时无法核对黑名单状态");
  expect(app.enabled("label:关注")).toBe(false);
  await app.press("label:刷新名片");
  await app.waitFor("label:解除拉黑");
  expect(writes).toBe(1);
});

test("blacklist opens spaces and videos, retaining the list until a relationship changes", async () => {
  let reads = 0;
  let blocked = true;
  const app = await launch((request) => {
    if (request.action === "blockedAuthors") {
      reads++;
      return { items: blocked ? [{ ...author, addedAt: 1705288500 }] : [], hasMore: false };
    }
    if (request.action === "creator") return { ...card, following: false, blocked };
    if (request.action === "creatorVideos") return {
      items: [{ bvid: "BV1Kb411W75N", title: "作者投稿", author: "甲", cover: null }], hasMore: false,
    };
    if (request.action === "detail") throw new Error("视频入口");
    if (request.action === "setAuthorBlocked") {
      blocked = false;
      return { state: "saved" };
    }
  });
  await app.press("label:设置");
  await app.press("label:设置分类 账号与隐私");
  await app.press("label:管理黑名单");
  const space = `label:打开 UID ${mid} 的空间`;
  await app.press(space);
  await app.waitFor("id:creator-identity");
  await app.press("id:vod-card-BV1Kb411W75N");
  await app.waitFor("text:视频入口");
  await app.press("id:vod-back");
  await app.waitFor("id:creator-identity");
  await app.press("id:vod-back");
  await app.waitFor(space);
  expect(reads).toBe(1);
  await app.press(space);
  await app.press("label:解除拉黑");
  await app.press("label:确认解除拉黑");
  await app.waitFor("label:拉黑");
  await app.press("id:vod-back");
  await app.waitFor("text:黑名单为空");
  expect(reads).toBe(2);
  await app.press("id:vod-back");
  await app.waitFor("label:管理黑名单");
});

test("continues through a duplicate blacklist page and skips repeated authors", async () => {
  const pages: unknown[] = [];
  const app = await launch((request) => {
    if (request.action !== "blockedAuthors") return;
    pages.push(request.page);
    return { items: request.page === 3 ? [second] : [author], hasMore: request.page !== 3, total: null };
  });
  await app.press("label:设置");
  await app.press("label:设置分类 账号与隐私");
  await app.press("label:管理黑名单");
  await app.waitFor("text:乙");
  expect(app.count("text:甲")).toBe(1);
  expect(pages).toEqual([1, 2, 3]);
});

test("bounds repeated blacklist pages without losing the next offset", async () => {
  const pages: unknown[] = [];
  const app = await launch((request) => {
    if (request.action !== "blockedAuthors") return;
    pages.push(request.page);
    if (request.page === 12) return { items: [second], hasMore: false, total: 2 };
    return { items: [author], hasMore: true, total: 2 };
  });
  await app.press("label:设置");
  await app.press("label:设置分类 账号与隐私");
  await app.press("label:管理黑名单");
  await app.waitFor("text:连续多页没有新增内容，请重试");
  expect(pages.length).toBe(11);
  await app.press("label:重试");
  await app.waitFor("text:乙");
  expect(app.count("text:甲")).toBe(1);
  expect(pages.slice(11)).toEqual([12]);
});

test("replays the offset boundary after removing an earlier author and retries the same page", async () => {
  const pages: unknown[] = [];
  const writes: Query[] = [];
  const app = await launch((request) => {
    if (request.action === "blockedAuthors") {
      pages.push(request.page);
      if (pages.length === 3) throw new Error("补页失败");
      if (request.page === 1) return { items: [author], total: 15, hasMore: true };
      if (pages.length === 2) return { items: [second, ...others], total: 15, hasMore: true };
      return { items: [second, ...others, third], total: 14, hasMore: false };
    }
    if (request.action === "setAuthorBlocked") {
      writes.push(request);
      return { state: "saved" };
    }
  });
  await app.press("label:设置");
  await app.press("label:设置分类 账号与隐私");
  await app.press("label:管理黑名单");
  await app.waitFor("text:乙");
  expect(app.count("label:加载更多")).toBe(0);
  await app.press(`label:解除拉黑 UID ${mid}`);
  await app.press("label:确认解除拉黑");
  await app.waitFor("text:补页失败");
  expect(app.count("text:甲")).toBe(0);
  expect(app.count("text:乙")).toBe(1);
  await app.press("label:重试");
  await app.scroll("text:乙", 1200);
  await app.waitFor("text:丙");
  expect(pages).toEqual([1, 2, 2, 2]);
  expect(writes).toEqual([{ action: "setAuthorBlocked", mid, blocked: false, roleRevision: 8 }]);
  await app.press("id:vod-back");
  await app.waitFor("label:管理黑名单");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.waitFor("id:vod-input");
});

test("retains the list across rejection and failed verification, never replays a write", async () => {
  let requests = 0;
  let writes = 0;
  const app = await launch((request) => {
    if (request.action === "blockedAuthors") {
      if (++requests === 2) throw new Error("核对失败");
      return { items: requests === 1 ? [author, ...others] : [], hasMore: requests === 1, total: null };
    }
    if (request.action === "setAuthorBlocked") {
      if (++writes === 1) return { state: "rejected", message: "拒绝解除" };
      throw new Error("回执丢失");
    }
  });
  await app.press("label:设置");
  await app.press("label:设置分类 账号与隐私");
  await app.press("label:管理黑名单");
  const button = `label:解除拉黑 UID ${mid}`;
  await app.press(button);
  await app.press("label:取消");
  expect(writes).toBe(0);
  await app.press(button);
  await app.press("label:确认解除拉黑");
  await app.waitFor("text:拒绝解除");
  await app.press(button);
  await app.press("label:确认解除拉黑");
  await app.waitFor("text:操作结果待确认，请刷新黑名单核对");
  expect(app.enabled(button)).toBe(false);
  await app.press("label:刷新黑名单");
  await app.waitFor("text:核对失败");
  expect(app.enabled(button)).toBe(false);
  await app.press("label:重试");
  await app.waitFor("text:黑名单为空");
  expect(writes).toBe(2);
});

for (const blocked of [false, true, null]) {
  test("video intro never offers blacklist changes, blocked=" + blocked, async () => {
    const video = { bvid: "BV1Kb411W75N", title: "播放中的视频", author: "甲", cover: null };
    const writes: Query[] = [];
    const app = await launch((request) => {
      switch (request.action) {
        case "detail": return { authorId: mid, description: "", selected: "44", video,
          parts: [{ cid: "44", number: 1, title: "开头" }] };
        case "media": return { ticket: 1, quality: 64, qualities: [64] };
        case "creator": return { ...card, blocked };
        case "setAuthorBlocked": writes.push(request); return { state: "saved" };
      }
    });
    await app.type("id:vod-input", video.bvid);
    await app.press("id:vod-submit");
    await app.press("label:甲");
    await app.waitFor("text:暂无投稿");
    expect(app.count("label:拉黑")).toBe(0);
    expect(app.count("label:解除拉黑")).toBe(0);
    expect(app.count("text:暂时无法核对黑名单状态")).toBe(0);
    if (blocked) expect(app.count("label:取消关注")).toBe(0);
    else expect(app.enabled("label:取消关注")).toBe(blocked === false);
    expect(writes).toEqual([]);
  });
}

test("does not offer blacklist management to guests", async () => {
  const app = await launch(() => empty, false);
  await app.press("label:设置");
  await app.press("label:设置分类 账号与隐私");
  await app.waitFor("text:指定主账号后可管理黑名单");
  expect(app.count("label:管理黑名单")).toBe(0);
});
