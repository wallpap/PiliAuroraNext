import { expect, open, test } from "nsh/test";
import { createWatchLaterSession, type LaterEntry } from "./WatchLaterSession";

const first = { aid: "9007199254740993", positionMs: 65000,
  video: { bvid: "BV1Kb411W75N", title: "音乐", author: "甲", cover: null } };
const next = { aid: "42", completed: true, video: { ...first.video, bvid: "BV1Kb411W75A", title: "舞蹈" } };
const page = (...items: LaterEntry[]) => ({ items, count: items.length, hasMore: false });
type Request = { action: string; roleRevision: number; page: number; keyword: string; viewed: number; ascending: boolean };
const launch = async (query: (q: Request) => unknown) => {
  const app = await open("./App.tsx", {
    width: 360, height: 780, clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: ["1", null, null, null],
        roleRevisions: [8, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => query(data as Request) ?? page(),
    } },
  });
  await app.press("label:我的");
  await app.press("label:稍后再看");
  return app;
};

test("later restores search, draft and scroll after playback and retries the exact failed page", async () => {
  const reads: Request[] = [];
  const rows = Array.from({ length: 30 }, (_, i) => ({ ...first, aid: String(i + 1) }));
  const app = await launch((q) => {
    if (q.action === "detail") throw new Error("详情中断");
    if (q.action !== "watchLater") return;
    reads.push(q);
    if (!q.ascending) return page(first);
    if (q.page === 1) return { items: rows, count: 31, hasMore: true };
    if (reads.length === 5) throw new Error("分页中断");
    return page(next);
  });
  await app.waitFor("text:上次看到 1:05");
  await app.type("label:搜索稍后再看", " 音乐 ");
  await app.press("label:搜索");
  await app.press("label:未看完");
  await app.type("label:搜索稍后再看", "草稿");
  const draft = app.value("label:搜索稍后再看");
  await app.press("label:添加时间降序");
  expect(app.count("label:清空")).toBe(0);
  await app.waitFor("text:搜索结果 · 音乐 · 31 项");
  await app.scroll("id:later-1", 1010);
  await app.press("id:later-12");
  await app.waitFor("text:详情中断");
  await app.press("id:vod-back");
  expect(app.layout("id:later-12")?.clipped).toBe(false);
  expect(app.value("label:搜索稍后再看")).toBe(draft);
  await app.scroll("id:later-12", 3200);
  await app.waitFor("text:分页中断");
  await app.press("label:重试");
  await app.waitFor("text:已看完");
  expect(reads.slice(3)).toEqual([1, 2, 2].map((page) => ({
    action: "watchLater", roleRevision: 8, keyword: "音乐", viewed: 2, ascending: true, page,
  })));
  await app.press("id:vod-back");
  await app.waitFor("text:31 项");
  expect(reads[6].keyword).toBe("");
  expect(reads[6].viewed).toBe(2);
});

test("later selects across pages and submits one confirmed batch, preserving selection on rejection", async () => {
  const reads: number[] = [];
  const writes: unknown[] = [];
  const app = await launch((q) => {
    if (q.action === "watchLater") {
      reads.push(q.page);
      if (writes.length === 2) return page();
      return q.page === 1 ? { items: [first], count: 2, hasMore: true } : page(first, next);
    }
    if (q.action === "manageWatchLater") {
      writes.push(q);
      if (writes.length === 1) throw new Error("服务端拒绝");
      return { state: "saved" };
    }
  });
  await app.press("label:多选");
  await app.press("label:选择 音乐");
  await app.waitFor("id:later-42");
  await app.press("id:later-42");
  await app.waitFor("text:已选 2 项");
  await app.press("label:移除所选");
  await app.waitFor("text:从稍后再看移除 2 个视频？");
  await app.press("id:vod-back");
  expect(writes.length).toBe(0);
  await app.press("label:移除所选");
  await app.press("label:确认移除");
  await app.waitFor("text:服务端拒绝");
  await app.press("label:取消");
  await app.waitFor("text:已选 2 项");
  expect(reads).toEqual([1, 2]);
  await app.press("label:移除所选");
  await app.press("label:确认移除");
  await app.waitFor("text:暂无可播放的视频");
  expect(reads).toEqual([1, 2, 1]);
  expect(writes).toEqual(Array(2).fill({ action: "manageWatchLater", roleRevision: 8,
    change: { kind: "remove", aids: [first.aid, next.aid] } }));
});

test("later only clears an explicit scope, switches to readback on uncertainty and cancels single removals", async () => {
  let reads = 0;
  const writes: unknown[] = [];
  const app = await launch((q) => {
    if (q.action === "watchLater") { ++reads; return page(first); }
    if (q.action === "manageWatchLater") { writes.push(q); return { state: "unknown" }; }
  });
  await app.press("label:移除 音乐");
  await app.press("label:取消");
  await app.press("label:清空");
  await app.press("label:清空全部视频");
  await app.press("id:vod-back");
  expect(writes.length).toBe(0);
  await app.press("label:清空已看完视频");
  await app.press("label:确认清空");
  await app.waitFor("label:刷新核对");
  expect(app.count("label:确认清空")).toBe(0);
  expect(reads).toBe(1);
  await app.press("label:刷新核对");
  await app.waitFor("label:移除 音乐");
  expect(reads).toBe(2);
  expect(writes).toEqual([{ action: "manageWatchLater", roleRevision: 8,
    change: { kind: "clear", scope: "completed" } }]);
});

test("adding in detail invalidates the covered later list once it is visible", async () => {
  const writes: unknown[] = [];
  let reads = 0;
  const app = await launch((q) => {
    if (q.action === "watchLater") { ++reads; return page(first); }
    if (q.action === "detail") return { aid: first.aid, video: first.video, selected: "77", description: "简介",
      parts: [{ cid: "77", number: 1, title: "开头" }] };
    if (q.action === "media") return { ticket: 1 };
    if (q.action === "manageWatchLater") { writes.push(q); return { state: "saved" }; }
  });
  await app.press(`id:later-${first.aid}`);
  await app.press("label:加入稍后再看");
  await app.waitFor("label:已加入稍后再看");
  expect(reads).toBe(1);
  await app.press("id:vod-back");
  await app.waitFor("label:移除 音乐");
  expect(reads).toBe(2);
  expect(writes).toEqual([{ action: "manageWatchLater", roleRevision: 8, change: { kind: "add", aid: first.aid } }]);
});

test("later drops outdated counts, serializes confirmation and never reloads after disposal", async () => {
  const pending: Array<(value: ReturnType<typeof page>) => void> = [];
  let finish!: (receipt: { state: "saved" }) => void;
  let writes = 0;
  const session = createWatchLaterSession(4, () => new Promise((resolve) => pending.push(resolve)), () => {
    ++writes;
    return new Promise((resolve) => { finish = resolve; });
  });
  session.submit("新");
  pending[1](page(next));
  pending[0](page(first, next));
  await Promise.resolve();
  await Promise.resolve();
  expect(session.count()).toBe(1);
  expect(session.list.items()).toEqual([next]);
  session.prepare({ kind: "remove", aids: [first.aid] });
  expect(session.confirmation()).toBe(null);
  session.prepare({ kind: "remove", aids: [next.aid] });
  const saving = session.confirm();
  await session.confirm();
  session.back();
  session.submit("迟到");
  session.dispose();
  finish({ state: "saved" });
  await saving;
  expect(writes).toBe(1);
  expect(pending.length).toBe(2);
});
