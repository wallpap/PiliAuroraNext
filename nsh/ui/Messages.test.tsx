import { expect, open, test } from "nsh/test";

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

test("retries a notification cursor, deduplicates and returns from a video", async () => {
  const cursor = { id: "1705288500000000001", time: "1705288500" };
  const row = { id: "1", title: "回复", body: "第一条", video: "av1234" };
  const requests: unknown[] = [];
  const app = await launch((request, revision) => {
    if (request.kind === "unread") return { reply: 2, at: 1 };
    requests.push([request.cursor, revision]);
    if (request.cursor && requests.length === 2) throw new Error("下一页失败");
    return { items: request.cursor ? [row, { id: "2", title: "回复", body: "第二条" }] : [row], cursor };
  });
  await app.press("label:消息 · 3");
  await app.press("label:回复我的");
  await app.press("label:加载更多");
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
  await app.waitFor("label:消息 · 1");
});

test("keeps the system notice and badge until the first cursor is acknowledged", async () => {
  const writes: unknown[] = [];
  const ack = "1705288500000000001";
  const app = await launch((request) => {
    if (request.kind === "unread") return { system: 4 };
    if (request.kind === "readSystem") {
      writes.push(request.cursor);
      if (writes.length === 1) throw new Error("确认失败");
      return true;
    }
    return { items: [{ id: "1", title: "系统", body: "查看通知内容" }], cursor: null, ack };
  });
  await app.press("label:消息 · 4");
  await app.press("label:系统通知");
  await app.waitFor("label:已读确认失败，重试确认");
  expect(app.layout("id:notices")!.height).toBeGreaterThan(100);
  expect(app.count("text:系统通知 · 4")).toBe(1);
  expect(app.count("text:查看通知内容")).toBe(1);
  await app.press("label:已读确认失败，重试确认");
  await app.press("id:vod-back");
  await app.waitFor("label:消息");
  expect(writes).toEqual([ack, ack]);
});
