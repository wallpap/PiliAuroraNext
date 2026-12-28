import { expect, open, test } from "nsh/test";

const guest = { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} };
const saved = { ...guest, revision: 2, accounts: ["42"] };
type Command = { action: string; id?: number };

test("the rail avatar follows the main role and leaving an old personal timeline restores mine", async () => {
  let status = { ...saved, roles: ["42", null, null, null], roleRevisions: [9, 0, 0, 0] };
  const app = await open("./App.tsx", { width: 1024, height: 740, host: { handlers: {
    "profile.command": () => status,
    "vod.has-back": () => null,
    "vod.query": () => ({ items: [], hasMore: false }),
  } } });
  const hasBack = () => app.host.posts().filter((event) => event.name === "vod.has-back").at(-1)?.data;
  await app.press("label:个人中心");
  await app.press("label:我的动态");
  await app.waitFor("label:刷新空间动态");
  expect(hasBack()).toBe(true);
  await app.setLifecycle("background");
  status = { ...saved, revision: 3, roles: [null, null, null, null], roleRevisions: [10, 0, 0, 0] };
  await app.setLifecycle("active");
  await app.waitFor("label:登录或选择主账号");
  expect(app.count("label:刷新空间动态")).toBe(0);
  await app.host.send("vod.back");
  await app.waitFor("label:推荐");
  expect(hasBack()).toBe(false);
  await app.press("label:账号与备份");
  await app.waitFor("label:扫码登录");
  expect(hasBack()).toBe(true);
  await app.host.send("vod.back");
  await app.waitFor("label:推荐");
  expect(hasBack()).toBe(false);
});

test("login check uses the main revision and distinguishes failure from expiry", async () => {
  let calls = 0;
  const app = await open("./App.tsx", { width: 385, height: 837, host: { handlers: {
    "profile.command": { ...saved, roles: ["42", null, null, null], roleRevisions: [9, 0, 0, 0] },
    "vod.query": (query: unknown) => {
      if ((query as Command).action !== "mainLogin") return { items: [], hasMore: false };
      expect(query).toEqual({ action: "mainLogin", roleRevision: 9 });
      if (++calls === 1) throw new Error("请求超时");
      return calls === 3;
    },
  } } });
  await app.press("label:个人中心");
  await app.waitFor("label:我的空间 UID 42");
  await app.press("label:账号与备份");
  for (const text of ["请求超时", "主账号登录已失效，请在本机账号中更新凭据。", "主账号登录有效"]) {
    await app.press("label:检查主账号登录状态");
    await app.waitFor("text:" + text);
  }
});

function launch(command: (q: Command) => unknown, inspect = () => ({})) {
  return open("./App.tsx", {
    width: 320, height: 680, clock: {},
    host: { handlers: {
      "profile.command": (data: unknown) => command(data as Command),
      "profile.import": inspect,
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
}

test("account removal and backup inspection are exclusive and back only discards the preview", async () => {
  const commands: Command[] = [];
  let id = 0;
  const app = await launch((q) => {
    if (q.action !== "status") commands.push(q);
    return { ...saved, roles: ["42", null, "42", null] };
  }, () => ({ id: ++id, summary: { imported: 2, skipped: 1, recordSearchHistory: true } }));
  await app.press("label:个人中心");
  await app.press("label:账号与备份");
  await app.waitFor("text:主账号 · 推荐");
  await app.press("label:移除");
  expect(app.enabled("id:profile-role-main")).toBe(false);
  await app.press("id:vod-back");
  expect(app.count("label:确认移除")).toBe(0);
  await app.scroll("text:UID 42", 680);
  expect(app.layout("id:profile-import-settings")?.clipped).toBe(false);
  await app.press("id:profile-import-settings");
  await app.waitFor("text:将开启本机搜索记录。");
  expect(app.enabled("label:扫码登录")).toBe(false);
  await app.press("id:vod-back");
  expect(commands).toEqual([{ action: "discard", id: 1 }]);
  await app.press("id:profile-import-settings");
  await app.press("id:profile-confirm-import");
  await app.waitFor("text:备份已导入");
  expect(commands).toEqual([{ action: "discard", id: 1 }, { action: "commit", id: 2 }]);
});

test("login back cancels polling and a new scan requires explicit local save", async () => {
  let polls = 0;
  let saves = 0;
  const started: number[] = [];
  const cancelled: number[] = [];
  const app = await launch((q) => {
    switch (q.action) {
      case "beginLogin": started.push(q.id!); return { width: 2, modules: "1010" };
      case "pollLogin": return ++polls === 1 ? "scanned" : "authorised";
      case "cancelLogin": cancelled.push(q.id!); return null;
      case "completeLogin": saves++; return saved;
      default: return guest;
    }
  });
  await app.press("id:profile-open");
  await app.press("label:扫码登录");
  await app.waitFor("text:请用哔哩哔哩客户端扫码");
  await app.press("id:vod-back");
  await app.waitFor("label:扫码登录");
  await app.clock!.runFor(2500);
  expect(polls).toBe(0);
  expect(cancelled).toEqual([started[0]]);
  await app.press("label:扫码登录");
  await app.clock!.runFor(1250);
  await app.waitFor("text:请在手机上确认登录");
  await app.clock!.runFor(1250);
  await app.waitFor("label:保存账号");
  expect(saves).toBe(0);
  await app.press("label:保存账号");
  await app.waitFor("text:UID 42");
  expect(saves).toBe(1);
  await app.press("id:vod-back");
  await app.waitFor("id:home-bar");
});
