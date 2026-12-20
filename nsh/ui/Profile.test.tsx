import { expect, open, test } from "nsh/test";

const guest = { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} };
const saved = { ...guest, revision: 2, accounts: ["42"] };
type Command = { action: string; id?: number };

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
  await app.press("id:profile-open");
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
  await app.press("id:profile-open");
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
