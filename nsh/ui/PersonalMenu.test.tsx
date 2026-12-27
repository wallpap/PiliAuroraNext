import { expect, open, test } from "nsh/test";

const profile = {
  revision: 1, accounts: ["11", "22"], roles: ["11", "22", null, null],
  roleRevisions: [1, 2, 0, 0], preferences: {},
};
const empty = { items: [], hasMore: false };

test("my space sorts the submitted search and returns to the dashboard", async () => {
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 720, platform: "android",
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (request: unknown) => {
        const q = request as { action: string; mid: string; page: number; keyword: string; order?: string };
        if (q.action === "creator") return { name: "夜航" };
        if (q.action === "creatorVideos") reads.push([q.mid, q.page, q.keyword, q.order ?? "pubdate"].join(":"));
        return empty;
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的空间 UID 11");
  await app.waitFor("id:creator-identity");
  expect(app.count("id:page-heading")).toBe(0);
  expect(app.layout("label:最多收藏")?.clipped).toBe(false);
  await app.type("label:作者投稿关键词", "星河");
  await app.press("label:搜投稿");
  await app.type("label:作者投稿关键词", "待提交");
  await app.press("label:最多播放");
  await app.press("label:最多收藏");
  expect(reads).toEqual(["11:1::pubdate", "11:1:星河:pubdate", "11:1:星河:click", "11:1:星河:stow"]);
  await app.press("id:vod-back");
  await app.waitFor("label:我的空间 UID 11");
  await app.press("label:账号与备份");
  await app.waitFor("text:本机账号");
});

test("space keeps the archive, nested fans and dynamic detail on their own back steps", async () => {
  const reads: unknown[] = [];
  const post = { id: "75", author: "夜航", text: "近况", pictures: [] };
  const app = await open("./App.tsx", {
    width: 360, height: 800, platform: "android",
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (request: unknown) => {
        const q = request as { action: string; mid: string; roleRevision: number; feed: unknown };
        if (q.action === "creator") return { name: q.mid === "11" ? "夜航" : "访客", fans: 1 };
        if (q.action === "fans") {
          reads.push([q.mid, q.roleRevision]);
          return { items: [{ mid: "42", name: "访客", signature: "" }], hasMore: false };
        }
        if (q.action === "dynamics") {
          reads.push([q.feed, q.roleRevision]);
          return { items: [post], offset: null };
        }
        if (q.action === "dynamicDetail") return post;
        return empty;
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的空间 UID 11");
  await app.type("label:作者投稿关键词", "待提交");
  await app.press("label:查看粉丝");
  expect(reads).toEqual([["11", 1]]);
  expect(app.layout("label:刷新粉丝列表")?.clipped).toBe(false);
  await app.waitFor("text:访客");
  await app.press("label:查看 访客 的投稿");
  await app.waitFor("text:UID 42");
  await app.press("id:vod-back");
  expect(app.layout("label:刷新粉丝列表")?.clipped).toBe(false);
  await app.waitFor("label:查看 访客 的投稿");
  await app.press("id:vod-back");
  await app.press("label:动态");
  await app.waitFor("label:夜航的动态，近况");
  await app.press("label:夜航的动态，近况");
  await app.waitFor("text:近况");
  expect(app.count("id:page-heading")).toBe(0);
  await app.waitFor("label:转发");
  await app.press("label:转发");
  await app.waitFor("text:动态编辑");
  await app.press("id:vod-back");
  await app.waitFor("text:近况");
  expect(app.count("id:page-heading")).toBe(0);
  await app.press("id:vod-back");
  await app.press("label:投稿");
  expect(app.value("label:作者投稿关键词")).toBe("待提交");
  await app.press("label:动态");
  await app.waitFor("label:夜航的动态，近况");
  expect(reads).toEqual([["11", 1], [{ space: "11" }, 1]]);
});

test("fans keep both pages after visiting a creator and refresh with the main role", async () => {
  const pages: number[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 720, platform: "android",
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (request: unknown) => {
        const q = request as { action: string; page: number; roleRevision: number; mid: string };
        if (q.action === "creator") return { name: q.mid === "42" ? "作者乙" : "我的账号", fans: 2 };
        if (q.action !== "fans" || q.roleRevision !== 1) return empty;
        pages.push(q.page);
        const first = q.page === 1;
        return { items: [{ mid: first ? "41" : "42", name: first ? "甲" : "乙", signature: "" }], hasMore: first };
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:粉丝");
  await app.waitFor("label:查看 甲 的投稿");
  expect(app.count("label:搜索关注的用户")).toBe(0);
  await app.waitFor("label:查看 乙 的投稿");
  await app.press("label:查看 乙 的投稿");
  await app.waitFor("text:作者乙");
  await app.press("id:vod-back");
  await app.waitFor("label:查看 乙 的投稿");
  expect(pages).toEqual([1, 2]);
  await app.press("label:刷新粉丝列表");
  await app.waitFor("label:查看 甲 的投稿");
  await app.waitFor("label:查看 乙 的投稿");
  expect(pages).toEqual([1, 2, 1, 2]);
});

test("desktop toolbar hints follow the hovered button", async () => {
  const app = await open("./App.tsx", {
    platform: "windows", width: 1100, height: 760, clock: {},
    host: { handlers: { "profile.command": profile, "vod.query": empty } },
  });
  await app.press("label:我的");
  await app.waitFor("label:切换账号");
  expect(app.count("text:切换账号")).toBe(0);
  await app.hover("label:切换账号");
  await app.clock!.runFor(1000);
  expect(app.count("text:切换账号")).toBe(1);
  await app.hover("label:设置");
  await app.clock!.runFor(1000);
  expect(app.count("text:切换账号")).toBe(0);
  expect(app.count("text:设置")).toBe(1);
});

test("personal retries the main card, keeps zero fans and reloads after settings", async () => {
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 640,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (request: unknown) => {
        const { action, mid } = request as { action: string; mid: string };
        if (action !== "creator") return empty;
        reads.push(mid);
        if (reads.length === 1) throw new Error("离线");
        return { name: "夜航笔记", signature: "看星星", followingCount: 42, fans: 0 };
      },
    } },
  });
  await app.press("label:我的");
  await app.waitFor("label:个人资料读取失败，点击重试");
  expect(app.layout("label:稍后再看")?.clipped).toBe(false);
  await app.press("label:个人资料读取失败，点击重试");
  await app.waitFor("text:夜航笔记");
  expect(app.count("text:0")).toBe(1);
  expect(app.count("text:42")).toBe(1);
  expect(app.layout("label:我的订阅")!.y).toBe(app.layout("label:稍后再看")!.y);
  expect(app.layout("label:设置")!.y < app.layout("label:关注")!.y).toBe(true);
  await app.press("label:设置");
  await app.waitFor("label:管理黑名单");
  await app.press("id:vod-back");
  await app.waitFor("text:夜航笔记");
  expect(reads).toEqual(["11", "11", "11"]);
  await app.press("label:首页");
  await app.waitFor("id:home-bar");
});

test("personal hides the previous card after clearing the main role and keeps the history account", async () => {
  let status: typeof profile = profile;
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 400, height: 760,
    host: { handlers: {
      "profile.command": () => status,
      "vod.query": (request: unknown) => {
        const { action, mid } = request as { action: string; mid: string };
        if (action !== "creator") return empty;
        reads.push(mid);
        return { name: "旧账号", fans: 9 };
      },
    } },
  });
  await app.press("label:我的");
  await app.waitFor("text:旧账号");
  status = { ...profile, revision: 2, roles: [null, "22", null, null], roleRevisions: [3, 2, 0, 0] };
  await app.press("id:profile-open");
  await app.waitFor("label:主账号，匿名");
  await app.press("id:vod-back");
  await app.waitFor("text:选择主账号");
  expect(app.count("text:旧账号")).toBe(0);
  expect(app.count("label:历史")).toBe(1);
  expect(app.count("label:收藏")).toBe(0);
  expect(app.count("label:我的订阅")).toBe(0);
  expect(reads).toEqual(["11"]);
});
