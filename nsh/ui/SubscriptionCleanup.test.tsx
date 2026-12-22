import { expect, open, test } from "nsh/test";
import { createSubscriptionCleanup, type SubscriptionQuery } from "./SubscriptionCleanup";

const row = { id: "1", kind: "season", title: "合集", count: 1 };
const folder = { ...row, kind: "folder", title: "收藏夹" };
const media = { id: "987654321012345678", valid: null };
const directory = (...items: unknown[]) => ({ items, hasMore: false, complete: true });
function cleanup(query: (q: SubscriptionQuery) => unknown, hide = false) {
  return createSubscriptionCleanup(async <T,>(q: SubscriptionQuery) => await query(q) as T, hide, () => {});
}

test("cleanup snapshots all pages before review, checks each aid once and never retries unknown writes", async () => {
  const calls: SubscriptionQuery[] = [];
  let refresh = 0;
  const session = createSubscriptionCleanup(async <T,>(q: SubscriptionQuery) => {
    calls.push(q);
    switch (q.action) {
      case "folderDirectory": return (q.page === 1 ? { ...directory(folder), hasMore: true } : directory(row)) as T;
      case "subscriptionContents": return directory(media) as T;
      case "subscriptionAvailability": return false as T;
      case "unsubscribe": return { state: q.kind === "folder" ? "saved" : "unknown" } as T;
      default: throw new Error("unexpected request");
    }
  }, false, () => refresh++);
  await session.scan();
  expect(calls.map((q) => q.action)).toEqual(["folderDirectory", "folderDirectory", "subscriptionContents",
    "subscriptionAvailability", "subscriptionContents"]);
  expect(session.plans().length).toBe(2);
  await Promise.all([session.apply(), session.apply()]);
  await session.apply();
  expect(calls.length).toBe(7);
  expect(session.progress().includes("另有 1 项结果待确认")).toBe(true);
  session.close();
  expect(refresh).toBe(1);
});

test("incomplete or looping pages, restricted videos and empty subscriptions are not removal candidates", async () => {
  const rows = ["empty", "total", "access", "repeat", "valid", "stale"].map((id) => ({ ...row, id, count: 0 }));
  const session = cleanup((q) => {
    if (q.action === "folderDirectory") return directory(...rows);
    if (q.action === "subscriptionAvailability") throw new Error("未获授权");
    if (q.action !== "subscriptionContents") throw new Error("unexpected request");
    if (q.id === "empty") return directory();
    if (q.id === "access") return directory(media);
    if (q.id === "valid") return directory({ ...media, valid: true });
    if (q.id === "stale") throw new Error("网络错误");
    return { ...directory({ ...media, valid: false }), total: 3, hasMore: q.id === "repeat" };
  });
  await session.scan();
  expect(session.plans().length).toBe(0);
  expect(session.skipped()).toBe(4);
  const loop = cleanup(() => ({ ...directory({ ...folder, invalid: true }), hasMore: true }));
  await loop.scan();
  expect(loop.phase()).toBe("error");
  expect(loop.plans().length).toBe(0);
});

test("cleanup hides only confirmed invalid videos in mixed subscriptions and stops after disposal", async () => {
  const writes: SubscriptionQuery[] = [];
  const session = cleanup((q) => {
    if (q.action === "folderDirectory") return directory(folder, { ...row, invalid: true });
    if (q.action === "subscriptionContents") return directory({ ...media, valid: false }, { id: "2", valid: true });
    writes.push(q);
    session.dispose();
    return 1;
  }, true);
  await session.scan();
  expect(session.plans().length).toBe(2);
  await session.apply();
  expect(writes).toEqual([{ action: "hideSubscriptionMedia", kind: "folder", id: "1", aids: [media.id] }]);
});

test("a complete rescan restores local visibility and favors positive evidence on overlapping pages", async () => {
  const session = cleanup((q) => {
    if (q.action === "folderDirectory") return directory(folder);
    if (q.action !== "subscriptionContents") throw new Error("unexpected request");
    return { ...directory({ ...media, valid: q.page === 1 }), hasHidden: q.page === 1, hasMore: q.page === 1 };
  }, true);
  await session.scan();
  expect(session.plans()[0].aids).toEqual([]);
});

test("stopping an in-flight check prevents follow-up queries and never opens a stale review", async () => {
  let resume!: (value: unknown) => void;
  let calls = 0;
  const session = cleanup(() => {
    calls++;
    return new Promise((resolve) => { resume = resolve; });
  });
  const pending = session.scan();
  session.close();
  resume(directory(row));
  await pending;
  expect(calls).toBe(1);
  expect(session.phase()).toBe("closed");
});

test("phone subscription cleanup previews the exact target and can be abandoned without a write", async () => {
  let saved = 0;
  const app = await open("./App.tsx", {
    width: 320, height: 640, clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [4, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as SubscriptionQuery & { roleRevision: number };
        if (q.action === "folderDirectory" && !saved) return directory({ ...folder, invalid: true });
        if (q.action === "unsubscribe" && q.kind === "folder" && q.roleRevision === 4) {
          saved++;
          return { state: "saved" };
        }
        return directory();
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的订阅");
  await app.waitFor("label:清理失效");
  expect(app.layout("label:清理失效")?.clipped).toBe(false);
  await app.press("label:清理失效");
  await app.waitFor("text:取消订阅收藏夹");
  await app.press("id:vod-back");
  expect(saved).toBe(0);
  await app.press("label:清理失效");
  await app.press("label:确认清理");
  await app.press("label:刷新核对");
  await app.waitFor("text:暂无订阅");
  expect(saved).toBe(1);
});
