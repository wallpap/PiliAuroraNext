import { expect, open, test } from "nsh/test";

const profile = {
  revision: 1, accounts: ["11", "22"], roles: ["11", "22", null, null],
  roleRevisions: [1, 2, 0, 0], preferences: {},
};
const empty = { items: [], hasMore: false };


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
  await app.press("id:vod-back");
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
