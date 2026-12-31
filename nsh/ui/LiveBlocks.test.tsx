import { expect, open, test } from "nsh/test";

const id = "9007199254740993";
const messages = [
  { uid: id, user: "甲", message: "晚安" },
  { uid: "8", user: "乙", message: "广告一条" },
  { uid: "9", user: "丙", message: "早安" },
];
type Request = { action: string; room: string; roleRevision: number; rule: unknown; remove: boolean; content: unknown };

async function liveRoom(handle: (q: Request) => unknown, chat: () => unknown = () => messages, revision = () => 8) {
  const app = await open("./App.tsx", {
    width: 380, height: 1080, clock: {},
    host: { params: { startVideo: "live11" }, handlers: {
      "profile.command": () => ({ revision: revision(), accounts: ["1"], roles: ["1", null, null, null],
        roleRevisions: [revision(), 0, 0, 0], preferences: {} }),
      "vod.query": (data: unknown) => {
        const q = data as Request;
        if (q.action === "detail") return { video: { bvid: "live11", title: "直播" },
          live: { id: "11", status: 1 }, parts: [{ cid: "11", number: 1, title: "直播间" }], selected: "11" };
        if (q.action === "liveMedia") return { ticket: 1, line: 0 };
        if (q.action === "liveChat") return chat();
        if (["liveBlockRules", "changeLiveBlock", "liveEmotes", "sendLiveChat"].includes(q.action)) {
          expect([q.room, q.roleRevision]).toEqual(["11", revision()]);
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

const draft = "label:直播弹幕内容";
const send = "label:发送直播弹幕";
const emotes = "label:直播表情";

test("live chat inserts inline emotes and shares the in-flight lock with direct sends", async () => {
  const writes: unknown[] = [];
  let reads = 0;
  let refreshes = 0;
  let finish!: (value: unknown) => void;
  const url = "https://i0.hdslb.com/smile.png";
  const app = await liveRoom(q => {
    if (q.action === "liveBlockRules") return { keywords: ["广告"], users: [] };
    if (q.action === "liveEmotes") {
      if (++reads === 1) throw new Error("暂不可用");
      return [
        { name: "小表情", items: [{ label: "[笑]", unique: null, url, available: true }] },
        { name: "大表情", items: [{ label: "挥手", unique: "official_wave", url, available: true }] },
      ];
    }
    writes.push(q.content);
    return new Promise(reply => { finish = reply; });
  }, () => { ++refreshes; return messages; });
  expect(reads).toBe(0);
  await app.type(draft, "晚安");
  await app.press(emotes);
  await app.waitFor("text:直播表情读取失败");
  await app.press("label:刷新直播表情");
  await app.waitFor("label:插入表情 [笑]");
  await app.press("label:插入表情 [笑]");
  await app.press("label:大表情");
  await app.press("label:发送表情 挥手");
  expect(app.accessibility(send)?.disabled).toBe(true);
  expect(app.accessibility("label:发送表情 挥手")?.disabled).toBe(true);
  finish({ state: "sent" });
  await app.waitFor("text:发送成功");
  await app.press(send);
  await app.type(draft, "新草稿");
  finish({ state: "sent" });
  await app.waitFor("text:发送成功");
  await app.press(send);
  expect(writes).toEqual([{ emote: "official_wave" }, { text: "晚安[笑]" }, { text: "晚安[笑]新草稿" }]);
  finish({ state: "sent" });
  await app.waitFor("text:发送成功");
  expect(app.accessibility(send)?.disabled).toBe(true);
  expect(refreshes).toBe(4);
  expect(app.count("text:广告一条")).toBe(0);
});

test("live chat preserves uncertain drafts without resending and ignores a collapsed panel receipt", async () => {
  const writes: unknown[] = [];
  let finish!: (value: unknown) => void;
  const app = await liveRoom(q => {
    if (q.action === "liveBlockRules") return { keywords: [], users: [] };
    writes.push(q.content);
    if (writes.length === 1) return { state: "unknown" };
    if (writes.length === 2) return { state: "rejected", message: "已被拒绝" };
    return new Promise(reply => { finish = reply; });
  });
  await app.type(draft, "草稿");
  await app.press(send);
  await app.waitFor("text:发送结果待确认，请先核对近期弹幕");
  await app.clock!.runFor(12100);
  expect(writes.length).toBe(1);
  await app.press(send);
  await app.waitFor("text:已被拒绝");
  await app.press(send);
  await app.press("label:收起近期弹幕");
  await app.press("label:近期弹幕");
  expect(app.accessibility(send)?.disabled).toBe(true);
  await app.type(draft, "新的内容");
  finish({ state: "sent" });
  await app.clock!.runFor(100);
  expect(app.count("text:发送成功")).toBe(0);
  await app.press(send);
  expect(writes).toEqual([{ text: "草稿" }, { text: "草稿" }, { text: "草稿" }, { text: "草稿新的内容" }]);
  finish({ state: "sent" });
});

test("background suspends chat polling and only matching credentials restore a draft", async () => {
  let revision = 8;
  let reads = 0;
  let finish!: (value: unknown) => void;
  const app = await liveRoom(q => {
    if (q.action === "liveBlockRules") return { keywords: [], users: [] };
    return new Promise(reply => { finish = reply; });
  }, () => { ++reads; return messages; }, () => revision);
  await app.type(draft, "当前草稿");
  await app.setLifecycle("background");
  await app.clock!.runFor(25000);
  expect(reads).toBe(1);
  await app.setLifecycle("active");
  await app.waitFor("text:晚安");
  expect(app.value(draft)).toBe("当前草稿");
  await app.press(send);
  await app.setLifecycle("background");
  ++revision;
  await app.setLifecycle("active");
  await app.waitFor("text:晚安");
  expect(app.value(draft)).toBe("");
  await app.type(draft, "新的草稿");
  finish({ state: "sent" });
  await app.clock!.runFor(100);
  expect(app.value(draft)).toBe("新的草稿");
  expect(app.count("text:发送成功")).toBe(0);
  expect(reads).toBe(3);
});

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
