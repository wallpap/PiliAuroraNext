import { expect, open, test } from "nsh/test";
import { createDirectMessages } from "./DirectSession";

const profile = { revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [8, 0, 0, 0], preferences: {} };
const contact = { peer: "42", name: "收件人", sequence: "10", unread: 0, preview: "最近消息" };
const card = { aid: "9007199254740993", authorId: "99", title: "分享测试", author: "作者", cover: null };
const detail = {
  ...card, video: { ...card, bvid: "BV1Kb411W75N" }, description: "",
  parts: [{ cid: "33", number: 1, title: "第一集" }], selected: "33",
};
const history = {
  items: [{ id: "30", sequence: "10", text: "收到的视频", media: "av1234", outgoing: false }], cursor: null, recalls: [],
};
type Request = Record<string, unknown>;

function launch(handler: (request: Request, revision: number) => unknown, content?: (query: Request) => unknown) {
  return open("./App.tsx", {
    width: 420, height: 780,
    host: { handlers: {
      "profile.command": () => profile,
      "vod.query": (data: unknown) => {
        const query = data as Request;
        const response = content?.(query);
        if (response !== undefined) return response;
        if (query.action === "detail") return detail;
        if (query.action === "media") return { ticket: 1, quality: 64, qualities: [64] };
        if (query.action === "resume") return null;
        if (query.action !== "messages") return { items: [], hasMore: false };
        const request = query.request as Request;
        if (request.kind === "unread") return {};
        if (request.kind === "privateUnread") return 0;
        return handler(request, Number(query.roleRevision));
      },
    } },
  });
}

async function openPicker(app: Awaited<ReturnType<typeof launch>>) {
  await app.type("id:vod-input", "av1234");
  await app.press("id:vod-submit");
  await app.press("label:私信分享");
}

test("paginates recipients independently and retries only a rejected note", async () => {
  const writes: unknown[] = [];
  const pages: unknown[] = [];
  const app = await launch((request, revision) => {
    if (request.kind === "sessions") {
      pages.push(request.cursor);
      if (pages.length === 2) throw new Error("下一页失败");
      return { items: request.cursor ? [contact, contact] : [], cursor: "990" };
    }
    writes.push([request, revision]);
    return writes.length === 2 ? { state: "rejected", message: "请修改" } : { state: "sent" };
  });
  await openPicker(app);
  await app.press("label:下一页失败，重试");
  expect(pages).toEqual([null, "990", "990"]);
  expect(app.count("label:分享给收件人")).toBe(1);
  expect(app.layout("label:分享给收件人")!.width).toBeGreaterThan(200);
  expect(app.count("label:更多联系人")).toBe(0);
  await app.press("label:分享给收件人");
  expect(writes.length).toBe(0);
  await app.type("label:分享附言", "试试这个");
  await app.press("label:发送分享");
  await app.waitFor("text:卡片已发送，附言未发送：请修改");
  expect(app.value("label:分享附言")).toBe("试试这个");
  await app.host.send("vod.back");
  await app.press("label:私信分享");
  await app.press("label:分享给收件人");
  await app.press("label:仅发送附言");
  await app.waitFor("text:分享已发送");
  expect(writes).toEqual([
    [{ kind: "sendVideo", peer: "42", card }, 8],
    [{ kind: "sendText", peer: "42", text: "试试这个" }, 8],
    [{ kind: "sendText", peer: "42", text: "试试这个" }, 8],
  ]);
});

test("pauses recipient pagination while confirming and resumes at the next cursor", async () => {
  const pages: unknown[] = [];
  let finish!: (value: unknown) => void;
  const app = await launch((request) => {
    pages.push(request.cursor);
    if (!request.cursor) return { items: [contact], cursor: "990" };
    if (request.cursor === "990") return new Promise((resolve) => { finish = resolve; });
    return { items: [{ ...contact, name: "另一位", peer: "43" }], cursor: null };
  });
  await openPicker(app);
  await app.press("label:分享给收件人");
  finish({ items: [contact], cursor: "980" });
  await app.type("label:分享附言", "稍候");
  expect(pages).toEqual([null, "990"]);
  await app.press("label:更换收件人");
  await app.waitFor("label:分享给另一位");
  expect(pages).toEqual([null, "990", "980"]);
});

test("does not send a note after a lost card receipt until the chat is reviewed", async () => {
  const writes: unknown[] = [];
  let reads = 0;
  const app = await launch((request) => {
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    if (request.kind === "conversation") {
      if (++reads === 1) throw new Error("加载记录失败");
      return history;
    }
    writes.push(request.kind);
    if (request.kind === "sendVideo") throw new Error("连接中断");
    return { state: "sent" };
  });
  await openPicker(app);
  await app.press("label:分享给收件人");
  await app.type("label:分享附言", "不重复发卡片");
  await app.press("label:发送分享");
  await app.waitFor("text:分享卡片发送结果待确认，请核对聊天记录。");
  expect(writes).toEqual(["sendVideo"]);
  await app.press("label:查看私信");
  await app.waitFor("label:加载记录失败，重试");
  expect(app.count("label:已核对，卡片已发")).toBe(0);
  await app.press("label:加载记录失败，重试");
  await app.press("label:已核对，卡片已发");
  await app.press("label:仅发送附言");
  await app.waitFor("text:分享已发送");
  expect(writes).toEqual(["sendVideo", "sendText"]);
});

test("viewing a chat from an article author's video leaves the reader stack", async () => {
  const app = await launch(request => {
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    if (request.kind === "conversation") return history;
  }, query => {
    if (query.action === "detail" && query.input === "cv1") return { article: {
      id: "1", title: "作者专栏", mid: card.authorId, author: card.author, blocks: [], truncated: false,
    } };
    if (query.action === "creator") return { name: card.author };
    if (query.action === "creatorOverview") return { filters: [] };
    if (query.action === "creatorVideos") return {
      items: [{ ...card, address: detail.video.bvid }], hasMore: false, cursor: null,
    };
  });
  await app.type("id:vod-input", "cv1");
  await app.press("id:vod-submit");
  await app.press("label:进入作者的空间");
  const video = "id:vod-card-" + detail.video.bvid;
  await app.press(video);
  await app.waitFor("label:私信分享");
  await app.press("id:vod-back");
  await app.press(video);
  await app.press("label:私信分享");
  await app.press("label:分享给收件人");
  await app.press("label:查看私信");
  await app.waitFor("text:收到的视频");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.waitFor("id:vod-input");
});

test("keeps the unrelated text draft when sharing back into the original chat", async () => {
  const writes: unknown[] = [];
  const app = await launch((request) => {
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    if (request.kind === "conversation") return history;
    writes.push(request.kind);
    return { state: "sent" };
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.type("label:私信正文", "聊天草稿");
  await app.press("label:查看视频");
  await app.press("label:私信分享");
  await app.press("label:分享给收件人");
  await app.press("label:发送分享");
  await app.waitFor("text:分享已发送");
  await app.press("label:查看私信");
  await app.waitFor("text:收到的视频");
  expect(app.value("label:私信正文")).toBe("聊天草稿");
  expect(writes).toEqual(["sendVideo"]);
});

test("never automatically replays an uncertain note and allows confirming it in chat", async () => {
  const writes: unknown[] = [];
  const app = await launch((request) => {
    if (request.kind === "sessions") return { items: [contact], cursor: null };
    if (request.kind === "conversation") return history;
    writes.push(request.kind);
    if (writes.length === 1) return { state: "rejected", message: "卡片发送失败" };
    return { state: request.kind === "sendText" ? "unknown" : "sent" };
  });
  await openPicker(app);
  await app.press("label:分享给收件人");
  await app.type("label:分享附言", "不要发两次");
  await app.press("label:发送分享");
  await app.waitFor("text:卡片发送失败");
  expect(app.value("label:分享附言")).toBe("不要发两次");
  expect(writes).toEqual(["sendVideo"]);
  await app.press("label:发送分享");
  await app.waitFor("text:卡片已发送，附言发送结果待确认，请核对聊天记录。");
  expect(app.count("label:仅发送附言")).toBe(0);
  await app.press("label:查看私信");
  await app.press("label:已核对，附言已发");
  await app.waitFor("label:私信正文");
  expect(app.count("label:分享附言")).toBe(0);
  expect(writes).toEqual(["sendVideo", "sendVideo", "sendText"]);
});

test("routes a forward to a different peer without mixing the two chat drafts", async () => {
  const other = { ...contact, peer: "77", name: "另一位" };
  const calls: unknown[] = [];
  const app = await launch((request) => {
    if (request.kind === "sessions") return { items: [contact, other], cursor: null };
    calls.push([request.kind, request.peer]);
    if (request.kind === "conversation") return request.peer === "42" ? history : { ...history, items: [] };
    return { state: "sent" };
  });
  await app.press("label:消息");
  await app.press("label:与收件人的私信");
  await app.type("label:私信正文", "原会话草稿");
  await app.press("label:查看视频");
  await app.press("label:私信分享");
  await app.press("label:分享给另一位");
  await app.type("label:分享附言", "发给另一位");
  await app.press("label:查看私信");
  await app.waitFor("text:暂无聊天记录");
  expect(app.value("label:分享附言")).toBe("发给另一位");
  await app.press("label:发送分享");
  await app.waitFor("text:分享已发送");
  expect(app.value("label:私信正文")).toBe("");
  expect(calls).toEqual([["conversation", "42"], ["conversation", "77"], ["sendVideo", "77"],
    ["sendText", "77"], ["conversation", "77"]]);
  await app.press("id:vod-back");
  await app.press("label:与收件人的私信");
  expect(app.value("label:私信正文")).toBe("原会话草稿");
});

test("shares one send lock and abandons the follow-up on session disposal", async () => {
  const writes: unknown[] = [];
  let confirm!: () => void;
  const session = createDirectMessages(async <T,>(request: Request) => {
    writes.push(request.kind);
    await new Promise<void>((resolve) => { confirm = resolve; });
    return { state: "sent" } as T;
  });
  const state = session.chat("42");
  state.refresh = () => {};
  state.draft.set("普通消息");
  state.beginShare(card);
  state.note.set("附言");
  const draft = state.share()!;
  const pending = session.send("42", draft);
  await session.send("42");
  await session.send("42", draft);
  session.dispose();
  confirm();
  await pending;
  expect(writes).toEqual(["sendVideo"]);
});
