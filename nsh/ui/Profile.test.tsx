import { expect, open, test } from "nsh/test";

const guest = { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} };
const saved = { ...guest, revision: 2, accounts: ["42"] };
type Command = { action: string; id?: number };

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
