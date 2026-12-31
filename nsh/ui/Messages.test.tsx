import { expect, open, test } from "nsh/test";
import { createDirectMessages, type Request as DirectRequest } from "./DirectSession";

const profile = {
  revision: 1, accounts: ["1", "2"], roles: ["1", null, null, null],
  roleRevisions: [8, 0, 0, 0], preferences: {},
};
type Request = Record<string, unknown>;

function launch(handler: (request: Request, revision: number) => unknown) {
  return open("./App.tsx", {
    width: 420, height: 780,
    host: { handlers: {
      "profile.command": (data: unknown) => (data as Request).action === "assign"
        ? { ...profile, revision: 2, roles: ["2", null, null, null], roleRevisions: [9, 0, 0, 0] } : profile,
      "vod.query": (data: unknown) => {
        const query = data as Request;
        if (query.action === "messages") return handler(query.request as Request, Number(query.roleRevision));
        if (query.action === "detail") throw new Error("视频详情入口");
        return { items: [], hasMore: false };
      },
    } },
  });
}

test("polls unread totals only in the foreground and restores polling on return", async () => {
  let reads = 0;
  const app = await open("./App.tsx", { clock: {}, host: { handlers: {
    "profile.command": profile,
    "vod.query": (data: unknown) => {
      const q = data as Request;
      if (q.action === "messages") {
        const kind = (q.request as Request).kind;
        if (kind === "unread") return { at: ++reads };
        if (kind === "privateUnread") return 0;
      }
      return { items: [], hasMore: false };
    },
  } } });
  await app.waitFor("label:消息 · 1");
  await app.setLifecycle("background");
  await app.clock!.runFor(301000);
  expect(reads).toBe(1);
  await app.setLifecycle("active");
  await app.clock!.runFor(301000);
  expect(reads >= 2).toBe(true);
});

test("opens the four shortcuts above sessions and returns without fetching sessions again", async () => {
  let reads = 0;
  const app = await launch((request) => {
    if (request.kind === "unread") return { at: 104 };
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") {
      reads++;
      return { items: [contact], cursor: null };
    }
    return { items: [], cursor: null };
  });
  await app.setViewport(320, 600);
  await app.press("label:消息 · 99+");
  await app.waitFor("label:与收件人的私信");
  const row = app.layout("label:与收件人的私信")!;
  let x = -1;
  for (const label of ["回复我的", "@我的", "收到的赞", "系统通知"]) {
    const item = app.layout(`label:${label}`)!;
    expect(item.clipped).toBe(false);
    expect(item.y + item.height <= row.y).toBe(true);
    expect(item.x > x).toBe(true);
    x = item.x;
  }
  await app.press("label:@我的");
  await app.waitFor("text:暂无消息");
  await app.press("id:vod-back");
  await app.waitFor("label:与收件人的私信");
  expect(app.count("text:99+")).toBe(0);
  expect(reads).toBe(1);
  await app.press("label:刷新会话");
  expect(reads).toBe(2);
});

test("stops endless filtered session cursors and resumes at the next cursor on retry", async () => {
  const cursors: unknown[] = [];
  const app = await launch((request) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind !== "sessions") return;
    cursors.push(request.cursor);
    if (request.cursor === "90") return { items: [contact], cursor: null };
    return { items: [], cursor: String(100 - cursors.length) };
  });
  await app.press("label:消息");
  await app.waitFor("label:连续多页没有新增内容，重试");
  expect(cursors).toEqual([null, "99", "98", "97", "96", "95", "94", "93", "92", "91"]);
  await app.press("label:连续多页没有新增内容，重试");
  await app.waitFor("label:与收件人的私信");
  expect(cursors.slice(10)).toEqual(["90"]);
});

test("retries a notification cursor, deduplicates and returns from a video", async () => {
  const cursor = { id: "1705288500000000001", time: "1705288500" };
  const row = { id: "1", title: "回复", body: "第一条", quote: "引用的原文", video: "av1234" };
  const requests: unknown[] = [];
  const app = await launch((request, revision) => {
    if (request.kind === "unread") return { reply: 2, at: 1 };
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    requests.push([request.cursor, revision]);
    if (request.cursor && requests.length === 2) throw new Error("下一页失败");
    return { items: request.cursor ? [row, { id: "2", title: "回复", body: "第二条" }] : [row], cursor };
  });
  await app.press("label:消息 · 3");
  await app.press("label:回复我的");
  await app.waitFor("text:引用的原文");
  const card = app.layout("label:查看视频")!;
  expect(card.width).toBeGreaterThan(300);
  expect(card.height).toBeGreaterThan(100);
  // A short first page fills the remaining viewport automatically.
  await app.waitFor("text:下一页失败");
  await app.press("label:重试");
  await app.waitFor("text:第二条");
  expect(app.count("text:第一条")).toBe(1);
  expect(app.count("label:加载更多")).toBe(0);
  await app.press("label:查看视频");
  await app.waitFor("text:视频详情入口");
  await app.press("id:vod-back");
  await app.waitFor("text:第二条");
  expect(requests).toEqual([[null, 8], [cursor, 8], [cursor, 8]]);
  await app.press("id:vod-back");
  await app.waitFor("label:与收件人的私信");
  await app.press("id:vod-back");
  await app.waitFor("label:消息 · 1");
});

test("aggregate likes keep the original card, retry the last user and return through space and video", async () => {
  const cardId = "1705288500000000001";
  const last = "9007199254740993";
  const person = { mid: last, name: "旅人", timestamp: 1705288500 };
  const reads: unknown[] = [];
  let notices = 0;
  const app = await launch((request, revision) => {
    if (request.kind === "unread") return { like: 1 };
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "notifications") {
      notices++;
      return { items: [{ id: "latest:" + cardId, title: "旅人等 2 人赞了你", body: "海边",
        latest: true, video: "av42", likeCard: { id: cardId, count: 2 } }], cursor: null };
    }
    if (request.kind !== "likeDetail") return { items: [], cursor: null };
    reads.push([revision, request.cardId, request.page, request.lastMid]);
    if (reads.length === 2) throw new Error("点赞翻页失败");
    if (reads.length === 4) throw new Error("刷新失败");
    if (reads.length === 5) return { items: [], lastMid: null };
    if (request.page === 1) return { items: [person], lastMid: last, business: "视频", title: "海岸" };
    return { items: [person, { ...person, mid: "88", name: "访客" }], lastMid: null };
  });
  await app.setViewport(320, 600);
  await app.press("label:消息 · 1");
  await app.press("label:收到的赞");
  await app.waitFor("label:查看点赞详情");
  expect(reads).toEqual([]);
  await app.press("label:查看点赞详情");
  await app.waitFor("text:点赞翻页失败");
  expect(app.count("text:视频 · 海岸")).toBe(1);
  expect(app.layout("label:查看 旅人 的空间")?.clipped).toBe(false);
  await app.press("label:重试");
  await app.waitFor("text:访客");
  expect(app.count("text:旅人")).toBe(1);
  await app.press("label:查看 旅人 的空间");
  await app.waitFor("label:作者投稿关键词");
  await app.host.send("vod.back");
  await app.waitFor("text:访客");
  await app.press("label:查看视频");
  await app.waitFor("text:视频详情入口");
  await app.press("id:vod-back");
  await app.waitFor("text:访客");
  await app.press("label:刷新点赞详情");
  await app.waitFor("text:刷新失败");
  expect(app.count("text:旅人")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("text:暂无点赞记录");
  expect(app.count("text:旅人")).toBe(0);
  await app.host.send("vod.back");
  await app.waitFor("label:查看点赞详情");
  expect(notices).toBe(1);
  expect(reads).toEqual([[8, cardId, 1, "0"], [8, cardId, 2, last], [8, cardId, 2, last],
    [8, cardId, 1, "0"], [8, cardId, 1, "0"]]);
});

test("a replaced main credential cannot publish a late like detail or trigger its next page", async () => {
  let revision = 8;
  let late!: (page: unknown) => void;
  const reads: number[] = [];
  const app = await open("./App.tsx", { platform: "android", width: 320, height: 640, clock: {}, host: { handlers: {
    "profile.command": () => ({ ...profile, revision, roleRevisions: [revision, 0, 0, 0] }),
    "vod.query": (data: unknown) => {
      const q = data as Request;
      const request = q.request as Request;
      if (q.action !== "messages") return { items: [], hasMore: false };
      if (request.kind === "unread") return {};
      if (request.kind === "privateUnread") return 0;
      if (request.kind === "notifications") return { items: [{ id: "11", title: "赞", body: "评论",
        likeCard: { id: "11", count: 3 } }], cursor: null };
      if (request.kind !== "likeDetail") return { items: [], cursor: null };
      reads.push(Number(q.roleRevision));
      if (q.roleRevision === 8) return new Promise(resolve => { late = resolve; });
      return { items: [{ mid: "9", name: "新记录" }], lastMid: null };
    },
  } } });
  await app.press("label:消息");
  await app.press("label:收到的赞");
  await app.press("label:查看点赞详情");
  await app.waitFor("label:刷新点赞详情");
  await app.setLifecycle("background");
  revision = 9;
  await app.setLifecycle("active");
  await app.waitFor("label:收到的赞");
  await app.press("label:收到的赞");
  await app.press("label:查看点赞详情");
  await app.waitFor("text:新记录");
  late({ items: [{ mid: "8", name: "旧记录" }], lastMid: "8" });
  await app.setViewport(640, 320);
  expect(app.count("text:旧记录")).toBe(0);
  expect(app.count("text:新记录")).toBe(1);
  expect(reads).toEqual([8, 9]);
});

test("keeps the system notice and badge until the first cursor is acknowledged", async () => {
  const writes: unknown[] = [];
  const ack = "1705288500000000001";
  let finish!: (value: unknown) => void;
  const app = await launch((request) => {
    if (request.kind === "unread") return { system: 4 };
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [], cursor: null };
    if (request.kind === "readSystem") {
      writes.push(request.cursor);
      if (writes.length === 1) throw new Error("确认失败");
      return true;
    }
    return new Promise((resolve) => { finish = resolve; });
  });
  await app.press("label:消息 · 4");
  await app.press("label:系统通知");
  await app.setLifecycle("background");
  finish({ items: [{ id: "1", title: "系统", body: "查看通知内容" }], cursor: null, ack });
  await app.waitFor("text:查看通知内容");
  expect(writes).toEqual([]);
  await app.setLifecycle("active");
  await app.waitFor("label:已读确认失败，重试确认");
  expect(app.layout("id:notices")!.height).toBeGreaterThan(100);
  expect(app.count("text:系统通知 · 4")).toBe(1);
  expect(app.count("text:查看通知内容")).toBe(1);
  await app.press("label:已读确认失败，重试确认");
  await app.press("id:vod-back");
  await app.waitFor("label:系统通知");
  await app.press("id:vod-back");
  await app.waitFor("label:消息");
  expect(writes).toEqual([ack, ack]);
});

const contact = { peer: "42", name: "收件人", sequence: "9007199254740994", unread: 0, preview: "最近消息" };
const message = { id: "30", sequence: contact.sequence, text: "聊天内容", outgoing: false, timestamp: 1705288500 };
const page = { items: [message], cursor: null, recalls: [] };

test("continues filtered sessions and retries older messages only at the top of a long chat", async () => {
  const sessions: unknown[] = [];
  const history: unknown[] = [];
  const messages = Array.from({ length: 25 }, (_, index) => ({
    ...message, id: String(50 - index), sequence: String(50 - index), text: "消息 " + index,
  }));
  const app = await launch((request) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") {
      sessions.push(request.cursor);
      if (!request.cursor) return { items: [], cursor: "101" };
      if (request.cursor === "101") return { items: [contact], cursor: "100" };
      return { items: [contact, { ...contact, peer: "43", name: "另一位" }], cursor: "101" };
    }
    history.push(request.cursor);
    if (!request.cursor) return { ...page, items: messages, cursor: "26" };
    if (history.length === 2) throw new Error("历史读取失败");
    return { ...page, items: [{ ...message, id: "25", sequence: "25", text: "最早记录" }], cursor: "26" };
  });
  await app.press("label:消息");
  await app.waitFor("label:与另一位的私信");
  expect(sessions).toEqual([null, "101", "100"]);
  expect(app.count("label:与收件人的私信")).toBe(1);
  await app.press("label:与收件人的私信");
  await app.waitFor("text:消息 0");
  expect(history).toEqual([null]);
  await app.scroll("id:conversation", -3200);
  await app.waitFor("label:历史读取失败，重试");
  expect(history).toEqual([null, "26"]);
  await app.press("label:历史读取失败，重试");
  await app.scroll("id:conversation", -240);
  await app.waitFor("text:最早记录");
  expect(history).toEqual([null, "26", "26"]);
});

test("private images open above the retained draft and recalled images cannot be reopened", async () => {
  let recalled = false;
  const app = await launch((request) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    return { ...page, items: [{ ...message, image: "https://i0.hdslb.com/a.jpg@640w.webp" }],
      recalls: recalled ? [message.id] : [] };
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.type("label:私信正文", "草稿");
  await app.press("label:查看私信图片");
  await app.waitFor("text:图片 1 / 1");
  await app.press("label:关闭图片");
  expect(app.value("label:私信正文")).toBe("草稿");
  recalled = true;
  await app.press("label:刷新记录");
  await app.waitFor("text:消息已撤回");
  expect(app.count("label:查看私信图片")).toBe(0);
});

test("image messages require confirmation, keep the text draft and reconcile a lost receipt without replay", async () => {
  const writes: unknown[] = [];
  let finish!: (data: unknown) => void;
  let reads = 0;
  const app = await launch((request, revision) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    if (request.kind === "sendImage") {
      writes.push([request, revision]);
      if (writes.length === 1) return new Promise(resolve => { finish = resolve; });
      return { state: "sent" };
    }
    if (++reads === 2) throw new Error("暂时离线");
    return page;
  });
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  app.onPick(() => [{ name: "chat.png", type: "image/png", data: Uint8Array.from(atob(png), byte => byte.charCodeAt(0)) }]);
  await app.setViewport(320, 610);
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.type("label:私信正文", "单独保留");
  const pick = async () => {
    await app.press("label:选择私信图片");
    await app.waitFor("label:待发送的图片");
    expect(app.layout("label:发送图片")!.clipped).toBe(false);
  };
  await pick();
  await app.host.send("vod.back");
  expect(writes).toEqual([]);
  await pick();
  await app.press("label:发送图片");
  expect(app.enabled("label:选择私信图片")).toBe(false);
  finish({ state: "unknown" });
  await app.waitFor("label:暂时离线，重试");
  expect(app.enabled("label:发送")).toBe(false);
  expect(app.count("label:已核对，继续编辑")).toBe(0);
  await app.press("label:暂时离线，重试");
  await app.press("label:已核对，继续编辑");
  expect(writes).toEqual([[{ kind: "sendImage", peer: "42", data: png }, 8]]);
  await pick();
  await app.press("label:发送图片");
  await app.waitFor("text:图片已发送");
  expect(app.value("label:私信正文")).toBe("单独保留");
  expect(writes.length).toBe(2);
});

test("only outgoing messages offer recall and stale history cannot restore a confirmed image", async () => {
  const id = "9007199254740993";
  const writes: unknown[] = [];
  const app = await launch((request, revision) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [{ ...contact, lastId: id }], cursor: null };
    if (request.kind === "recall") {
      writes.push([request, revision]);
      if (writes.length === 1) return { state: "rejected", message: "已超过撤回时间" };
      return { state: "sent" };
    }
    return { ...page, items: [{ ...message, media: "ep99" }, { ...message, id, sequence: "9007199254740995", outgoing: true,
      image: "https://i0.hdslb.com/bfs/im/test.png", text: "[图片]" }] };
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.type("label:私信正文", "未发出");
  await app.longPress("id:bubble-30");
  expect(app.count("label:撤回")).toBe(0);
  const choose = () => app.longPress("id:bubble-" + id);
  await choose();
  await app.press("label:取消");
  expect(writes.length).toBe(0);
  await choose();
  await app.press("label:撤回");
  await app.waitFor("text:已超过撤回时间");
  await choose();
  await app.press("label:撤回");
  await app.waitFor("text:消息已撤回");
  expect(app.value("label:私信正文")).toBe("未发出");
  await app.press("label:刷新记录");
  expect(app.count("label:查看私信图片")).toBe(0);
  await app.press("id:vod-back");
  await app.waitFor("text:消息已撤回");
  expect(writes).toEqual(Array(2).fill([{ kind: "recall", peer: "42", id }, 8]));
});

test("a background recall with a lost receipt waits for a fresh visible timeline and never repeats the write", async () => {
  const writes: unknown[] = [];
  let finish!: (value: unknown) => void;
  let reads = 0;
  const app = await launch(request => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    if (request.kind === "recall") {
      writes.push(request);
      return new Promise(reply => { finish = reply; });
    }
    if (++reads === 2) throw new Error("聊天连接中断");
    return { ...page, items: [{ ...message, outgoing: true }], recalls: reads > 1 ? [message.id] : [] };
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.longPress("id:bubble-30");
  await app.press("label:撤回");
  await app.setLifecycle("background");
  finish({ state: "unknown" });
  await app.waitFor("text:撤回结果待确认，请核对聊天记录。");
  expect(reads).toBe(1);
  await app.setLifecycle("active");
  await app.waitFor("label:聊天连接中断，重试");
  expect(app.enabled("label:选择私信图片")).toBe(false);
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  await app.waitFor("text:消息已撤回");
  await app.press("label:已核对，继续编辑");
  expect(reads).toBe(3);
  expect(writes).toEqual([{ kind: "recall", peer: "42", id: "30" }]);
});

test("resizing preserves the chat, switching peers keeps separate drafts and back returns to sessions", async () => {
  const reads: unknown[] = [];
  const app = await launch((request) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [contact, { ...contact, name: "乙", peer: "11" }], cursor: null };
    reads.push(request.peer);
    return { ...page, items: [message, { ...message, id: "29", sequence: "29", text: "发出的内容", outgoing: true }] };
  });
  await app.setViewport(320, 600);
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.waitFor("text:聊天内容");
  expect(app.layout("id:bubble-30")!.x < app.layout("id:bubble-29")!.x).toBe(true);
  expect(app.layout("label:发送")!.clipped).toBe(false);
  await app.type("label:私信正文", "甲的草稿");
  await app.setViewport(1080, 680);
  await app.waitFor("label:与乙的私信");
  expect(app.layout("id:sessions")!.x < app.layout("id:conversation")!.x).toBe(true);
  await app.press("label:与乙的私信");
  expect(app.value("label:私信正文")).toBe("");
  await app.press("label:与收件人的私信");
  expect(app.value("label:私信正文")).toBe("甲的草稿");
  await app.setViewport(360, 600);
  expect(reads).toEqual(["42", "11", "42"]);
  await app.press("id:vod-back");
  await app.waitFor("label:与乙的私信");
});

test("resuming at the latest message refreshes the chat and acknowledges only newly displayed rows", async () => {
  let reads = 0;
  const acks: unknown[] = [];
  const app = await launch(request => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    if (request.kind === "readConversation") { acks.push(request.sequence); return true; }
    if (++reads === 1) return page;
    return { ...page, items: [{ ...message, id: "31", sequence: "9007199254740995", text: "新私信" }, message] };
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.waitFor("text:聊天内容");
  await app.type("label:私信正文", "稍后发");
  await app.setLifecycle("background");
  expect(acks).toEqual([]);
  await app.setLifecycle("active");
  await app.waitFor("text:新私信");
  expect(app.value("label:私信正文")).toBe("稍后发");
  expect(acks).toEqual(["9007199254740995"]);
  expect(reads).toBe(2);
});

test("delays chat history and its visible watermark until the app resumes", async () => {
  let finish!: (value: unknown) => void;
  const writes: unknown[] = [];
  const reads: unknown[] = [];
  const app = await launch((request) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [{ ...contact, unread: 1 }], cursor: null };
    if (request.kind === "readConversation") {
      writes.push(request.sequence);
      return true;
    }
    reads.push(request.cursor);
    if (!request.cursor) return new Promise((resolve) => { finish = resolve; });
    return { ...page, items: [{ ...message, id: "20", sequence: "20", text: "上条消息" }] };
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.setLifecycle("background");
  finish({ ...page, cursor: "30" });
  await app.waitFor("text:聊天内容");
  expect(writes).toEqual([]);
  expect(reads).toEqual([null]);
  await app.setLifecycle("active");
  await app.waitFor("text:上条消息");
  expect(reads).toEqual([null, "30"]);
  expect(writes).toEqual([contact.sequence]);
});

test("acknowledges visible messages only, retries a failed watermark and preserves other badges", async () => {
  const writes: unknown[] = [];
  let unread = 3;
  const app = await launch((request) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return unread;
    if (request.kind === "sessions") return {
      items: [{ ...contact, unread: 1 }, { ...contact, name: "另一位", peer: "11", unread: 2 }], cursor: null,
    };
    if (request.kind === "readConversation") {
      writes.push(request);
      if (writes.length === 1) throw new Error("确认失败");
      unread = 2;
      return true;
    }
    if (request.cursor) return { ...page, items: [message, { ...message, id: "29", sequence: "99", text: "更早的消息" }] };
    return { ...page, cursor: "9007199254740994" };
  });
  await app.press("label:消息 · 3");
  await app.waitFor("id:unread-42");
  expect(writes.length).toBe(0);
  await app.press("label:与收件人的私信");
  await app.waitFor("text:聊天内容");
  await app.press("label:重试已读确认");
  expect(app.count("label:更早记录")).toBe(0);
  await app.waitFor("text:更早的消息");
  expect(app.count("text:聊天内容")).toBe(1);
  const ack = { kind: "readConversation", peer: "42", sequence: contact.sequence };
  expect(writes).toEqual([ack, ack]);
  await app.press("id:vod-back");
  await app.waitFor("text:收件人");
  expect(app.count("id:unread-11")).toBe(1);
  await app.press("id:vod-back");
  await app.waitFor("label:消息 · 2");
});

test("requires a successful history check before editing an uncertain direct message", async () => {
  let reads = 0;
  const writes: unknown[] = [];
  const app = await launch((request, revision) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    if (request.kind === "sendText") {
      writes.push([request, revision]);
      if (writes.length === 1) return { state: "rejected", message: "发送被拒绝" };
      if (writes.length === 2) throw new Error("连接中断");
      return { state: "sent" };
    }
    if (++reads === 2) throw new Error("聊天记录读取失败");
    return page;
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.type("label:私信正文", "保留这条私信");
  await app.press("label:发送");
  await app.waitFor("text:发送被拒绝");
  expect(app.value("label:私信正文")).toBe("保留这条私信");
  await app.press("label:发送");
  await app.waitFor("label:聊天记录读取失败，重试");
  expect(app.enabled("label:发送")).toBe(false);
  expect(app.count("label:已核对，继续编辑")).toBe(0);
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  expect(app.value("label:私信正文")).toBe("保留这条私信");
  await app.press("label:已核对，继续编辑");
  await app.press("label:发送");
  await app.waitFor("text:已发送");
  expect(app.value("label:私信正文")).toBe("");
  expect(writes.length).toBe(3);
  expect(writes[2]).toEqual([{ kind: "sendText", peer: "42", text: "保留这条私信" }, 8]);
});

test("returns from a shared video to the same chat and keeps the typed draft", async () => {
  let reads = 0;
  const app = await launch((request) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    ++reads;
    return { ...page, items: [{ ...message, media: "av1234", text: "视频分享" }] };
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.type("label:私信正文", "留在这里");
  await app.press("label:查看视频");
  await app.waitFor("text:视频详情入口");
  await app.press("id:vod-back");
  await app.waitFor("text:视频分享");
  expect(app.value("label:私信正文")).toBe("留在这里");
  expect(reads).toBe(1);
});

test("never resurrects a recalled share from another page or a stale session preview", async () => {
  let reads = 0;
  const app = await launch((request) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [{ ...contact, lastId: message.id }], cursor: null };
    if (++reads === 1) return { items: [], recalls: [message.id], cursor: "31" };
    return { ...page, items: [{ ...message, media: "ep1234", text: "已撤回的标题" }] };
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.waitFor("text:消息已撤回");
  expect(app.count("label:查看剧集")).toBe(0);
  await app.press("id:vod-back");
  await app.press("label:刷新会话");
  await app.waitFor("text:消息已撤回");
  await app.press("label:与收件人的私信");
  await app.waitFor("text:消息已撤回");
  expect(app.count("text:已撤回的标题")).toBe(0);
  expect(app.count("label:查看剧集")).toBe(0);
});

test("manages notifications without marking a chat as read and checks an uncertain switch", async () => {
  let muteReads = 0;
  const writes: unknown[] = [];
  const app = await launch((request, revision) => {
    if (request.kind === "sessions") return { items: [{ ...contact, unread: 5 }], cursor: null };
    if (request.kind === "contactSetting") {
      if (request.setting === "contentPush") return true;
      if (++muteReads === 1) throw new Error("读取失败");
      return muteReads >= 3;
    }
    if (request.kind === "privateUnread" || request.kind === "unread") return null;
    writes.push([request, revision]);
    return { state: request.setting === "mute" ? "unknown" : "saved" };
  });
  await app.press("label:消息");
  await app.longPress("label:与收件人的私信");
  await app.waitFor("text:UID 42");
  await app.press("label:重试读取消息免打扰");
  await app.press("label:开启消息免打扰");
  await app.waitFor("label:关闭消息免打扰");
  expect(muteReads).toBe(3);
  await app.press("label:关闭内容推送");
  await app.press("id:vod-back");
  expect(writes.length).toBe(1);
  await app.press("label:关闭内容推送");
  await app.press("label:确认关闭推送");
  await app.waitFor("label:开启内容推送");
  await app.press("id:vod-back");
  await app.waitFor("text:免打扰");
  await app.waitFor("id:unread-42");
  expect(writes).toEqual([
    [{ kind: "setContactSetting", peer: "42", setting: "mute", enabled: true }, 8],
    [{ kind: "setContactSetting", peer: "42", setting: "contentPush", enabled: false }, 8],
  ]);
});

test("requires confirmation, keeps rejected sessions and refreshes only after uncertain removal", async () => {
  let reads = 0;
  let removes = 0;
  const app = await launch((request) => {
    if (request.kind === "sessions") return { items: ++reads === 1 ? [contact] : [], cursor: null };
    if (request.kind === "removeSession") {
      if (++removes === 1) return { state: "rejected", message: "拒绝移除" };
      throw new Error("回执丢失");
    }
    return null;
  });
  await app.press("label:消息");
  await app.press("label:管理收件人的私信");
  await app.press("label:移除会话");
  await app.press("label:取消");
  expect(removes).toBe(0);
  await app.press("label:移除会话");
  await app.press("label:确认移除");
  await app.waitFor("text:拒绝移除");
  expect(reads).toBe(1);
  await app.press("label:移除会话");
  await app.press("label:确认移除");
  await app.waitFor("text:移除结果待确认，请核对会话列表（收件人）。");
  await app.waitFor("text:暂无一对一私信");
  expect(removes).toBe(2);
  expect(reads).toBe(2);
});

test("protects a draft while allowing removal of another session", async () => {
  const writes: unknown[] = [];
  const app = await launch((request) => {
    if (request.kind === "sessions") return { items: [contact, { ...contact, peer: "43", name: "乙" }], cursor: null };
    if (request.kind === "conversation") return page;
    if (request.kind === "removeSession") {
      writes.push(request);
      return { state: "saved" };
    }
    return null;
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.type("label:私信正文", "保留草稿");
  await app.press("id:vod-back");
  await app.press("label:管理收件人的私信");
  expect(app.enabled("label:移除会话")).toBe(false);
  await app.press("id:vod-back");
  await app.press("label:管理乙的私信");
  await app.press("label:移除会话");
  await app.press("label:确认移除");
  await app.waitFor("text:已移除会话");
  expect(app.count("label:与乙的私信")).toBe(0);
  await app.press("label:与收件人的私信");
  expect(app.value("label:私信正文")).toBe("保留草稿");
  expect(writes).toEqual([{ kind: "removeSession", peer: "43" }]);
});

test("invalidates stale inbox and picker reads after leaving a pending removal", async () => {
  const replies: Array<(value: unknown) => void> = [];
  const direct = createDirectMessages(((request: Request) => {
    if (request.kind === "sessions" || request.kind === "removeSession") {
      return new Promise<unknown>((resolve) => replies.push(resolve));
    }
    return Promise.resolve(null);
  }) as DirectRequest);
  const leave = direct.mount();
  const stale = { items: [contact], cursor: null };
  replies[0](stale);
  await Promise.resolve();
  const panel = direct.management;
  panel.open(contact);
  await panel.change("remove");
  const write = panel.change("remove");
  direct.back();
  void direct.list.load(true);
  const picker = direct.recipients();
  const stop = picker.start();
  expect(panel.pending()).toBe(contact.peer);
  replies[1]({ state: "saved" });
  await write;
  replies[2](stale);
  replies[3](stale);
  await Promise.resolve();
  expect(direct.list.contacts()).toEqual([]);
  expect(picker.contacts()).toEqual([]);
  leave();
  stop();
  direct.dispose();
});

test("discards the old draft and history on main account change", async () => {
  const app = await launch((request, revision) => {
    if (request.kind === "unread") return {};
    if (request.kind === "privateUnread") return 0;
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    return revision === 8 ? { ...page, items: [{ ...message, text: "原账号记录" }] } : page;
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.waitFor("text:原账号记录");
  await app.type("label:私信正文", "原账号草稿");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.press("label:个人中心");
  await app.press("label:账号与备份");
  await app.press("id:profile-role-main");
  await app.press("label:使用 2");
  await app.press("id:vod-back");
  await app.waitFor("label:我的空间 UID 2");
  await app.host.send("vod.back");
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.waitFor("text:聊天内容");
  expect(app.value("label:私信正文")).toBe("");
  expect(app.count("text:原账号记录")).toBe(0);
});
