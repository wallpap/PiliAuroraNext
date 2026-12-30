import { expect, open, test } from "nsh/test";

const id = "9007199254740993";
const messages = [
  { uid: id, user: "甲", message: "晚安" },
  { uid: "8", user: "乙", message: "广告一条" },
  { uid: "9", user: "丙", message: "早安" },
];
type Request = { action: string; room: string; roleRevision: number; rule: unknown; remove: boolean };

async function liveRoom(handle: (q: Request) => unknown) {
  const app = await open("./App.tsx", {
    width: 380, height: 1080, clock: {},
    host: { params: { startVideo: "live11" }, handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [8, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Request;
        if (q.action === "detail") return { video: { bvid: "live11", title: "直播" },
          live: { id: "11", status: 1 }, parts: [{ cid: "11", number: 1, title: "直播间" }], selected: "11" };
        if (q.action === "liveMedia") return { ticket: 1, line: 0 };
        if (q.action === "liveChat") return messages;
        if (q.action === "liveBlockRules" || q.action === "changeLiveBlock") {
          expect([q.room, q.roleRevision]).toEqual(["11", 8]);
          return handle(q);
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.waitFor("text:直播中");
  await app.press("label:近期弹幕");
  return app;
}

test("live block filters recent messages by substring and exact UID across writes and polls", async () => {
  const writes: unknown[] = [];
  const app = await liveRoom(q => {
    if (q.action === "liveBlockRules") return { keywords: ["广告"], users: [] };
    writes.push([q.rule, q.remove]);
    return { state: "saved", user: { uid: id, name: "甲" } };
  });
  await app.waitFor("text:早安");
  expect(app.count("text:广告一条")).toBe(0);
  await app.press("label:弹幕屏蔽");
  await app.press("label:删除规则 广告");
  await app.press("label:取消");
  expect(writes.length).toBe(0);
  await app.press("label:删除规则 广告");
  await app.press("label:确认删除");
  await app.waitFor("text:广告一条");
  await app.type("label:直播屏蔽内容", " 早 ");
  await app.press("label:添加规则");
  await app.waitFor("label:删除规则 早");
  await app.press("label:用户");
  await app.type("label:直播屏蔽内容", id);
  await app.press("label:添加规则");
  await app.waitFor("label:删除规则 " + id);
  await app.clock!.runFor(12100);
  expect(app.count("text:晚安")).toBe(0);
  expect(app.count("text:早安")).toBe(0);
  await app.press("label:删除规则 " + id);
  await app.press("label:确认删除");
  await app.waitFor("text:晚安");
  expect(writes).toEqual([[{ keyword: "广告" }, true], [{ keyword: "早" }, false], [{ user: id }, false], [{ user: id }, true]]);
});

test("live block retries a failed read, reconciles unknown writes and ignores late rules after collapse", async () => {
  let reads = 0;
  let writes = 0;
  let finish!: (data: unknown) => void;
  const app = await liveRoom(q => {
    if (q.action === "changeLiveBlock") return ++writes === 1 ? { state: "rejected", message: "规则被拒绝" } : { state: "unknown" };
    if (++reads === 1) throw new Error("读取失败");
    if (reads === 3) return new Promise(reply => { finish = reply; });
    return { keywords: [], users: [] };
  });
  await app.waitFor("text:屏蔽规则读取失败，请刷新规则");
  expect(app.count("text:晚安")).toBe(0);
  await app.press("label:刷新屏蔽规则");
  await app.waitFor("text:晚安");
  await app.press("label:弹幕屏蔽");
  await app.type("label:直播屏蔽内容", "晚");
  await app.press("label:添加规则");
  await app.waitFor("text:规则被拒绝");
  await app.press("label:添加规则");
  await app.waitFor("text:操作结果不明，请核对列表。");
  await app.press("label:收起近期弹幕");
  await app.press("label:近期弹幕");
  await app.waitFor("text:晚安");
  finish({ keywords: ["晚"], users: [] });
  await app.clock!.runFor(100);
  expect(app.count("text:晚安")).toBe(1);
  expect(reads).toBe(4);
});
