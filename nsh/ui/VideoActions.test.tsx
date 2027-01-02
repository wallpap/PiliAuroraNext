import { expect, open, test } from "nsh/test";
import { createReactions, type ReactionRequest, type Receipt } from "./VideoReactions";

const aid = "9007199254740993";
const empty = { like: false, coin: 0, favorite: false };
const current = { state: "current", snapshot: empty } as const;
const detail = {
  intro: { likes: 123, coins: 25, favorites: 12, shares: 11 },
  aid, authorId: "88", description: "", selected: "44",
  video: { bvid: "BV1Kb411W75N", title: "视频互动", author: "作者", cover: null },
  parts: [{ cid: "44", number: 1, title: "开头" }, { cid: "45", number: 2, title: "第二段" }],
};

async function launch(handler: (request: ReactionRequest) => Receipt, limit = 2, signedIn = true,
  preferences = {}, online?: (cid: string) => string) {
  const app = await open("./App.tsx", {
    width: 380, height: 840, platform: "android", clock: {},
    host: { handlers: {
      "profile.command": () => ({ revision: 1, accounts: ["1"], roles: [signedIn ? "1" : null, null, null, null],
        roleRevisions: [9, 7, 0, 0], preferences }),
      "vod.query": (data: unknown) => {
        const query = data as Record<string, unknown>;
        switch (query.action) {
          case "detail": return { ...detail, coinLimit: limit };
          case "media": return { ticket: 1, quality: 64, qualities: [64] };
          case "messages": return (query.request as { kind: string }).kind === "unread" ? {} : 0;
          case "resume": return null;
          case "related": return [];
          case "folders": case "favorite":
            return [{ title: "默认收藏夹", selected: query.action === "favorite", id: "77", count: 1 }];
          case "onlineTotal":
            if (query.bvid !== detail.video.bvid || query.roleRevision !== 7) throw new Error("观看人数归属不匹配");
            return online?.(String(query.cid));
          case "videoReaction":
            if (query.aid !== aid || query.roleRevision !== 9) throw new Error("互动归属不匹配");
            return handler(query.request as ReactionRequest);
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  await app.type("id:vod-input", "av1234");
  await app.press("id:vod-submit");
  await app.waitFor("text:视频互动");
  return app;
}

const frame = { generation: 1, source: detail.video.bvid + ":44", ready: true, playing: true, failed: false,
  positionMs: 2000, durationMs: 60000, message: "" };

test("long press reviews triple without liking and votes stay exclusive across fullscreen", async () => {
  const requests: ReactionRequest[] = [];
  const app = await launch((request) => {
    requests.push(request);
    if (request.kind === "read") return { state: "current", snapshot: { ...empty, dislike: false } };
    return { state: "confirmed", snapshot: { ...empty, like: request.kind === "like", dislike: request.kind === "dislike" } };
  });
  await app.waitFor("label:点踩");
  await app.longPress("label:点赞");
  await app.waitFor("label:确认三连");
  await app.press("id:sheet-backdrop");
  expect(requests).toEqual([{ kind: "read" }]);
  await app.press("label:点赞");
  await app.waitFor("text:124");
  await app.host.send("preview.player-state", frame);
  await app.setViewport(320, 740);
  await app.press("label:全屏播放");
  await app.press("label:显示播放控件");
  expect(app.layout("label:一键三连")?.clipped).toBe(false);
  await app.press("label:点踩");
  await app.waitFor("label:已点踩");
  await app.host.send("vod.back");
  expect(app.count("label:点赞")).toBe(1);
  expect(app.count("text:123")).toBe(1);
  expect(app.accessibility("label:已点踩")?.selected).toBe(true);
  expect(requests).toEqual([{ kind: "read" }, { kind: "like", liked: true }, { kind: "dislike", disliked: true }]);
});

test("fullscreen shares reactions with the intro, keeps confirmations visible and handles back first", async () => {
  const requests: ReactionRequest[] = [];
  const app = await launch((request) => {
    requests.push(request);
    return request.kind === "like" ? { state: "confirmed", snapshot: { ...empty, like: true } } : current;
  });
  await app.host.send("preview.player-state", frame);
  await app.setViewport(320, 740);
  await app.press("label:全屏播放");
  await app.press("label:显示播放控件");
  for (const label of ["点赞", "投币", "收藏到…", "加入稍后再看", "一键三连"]) {
    expect(app.layout("label:" + label)?.clipped).toBe(false);
  }
  await app.press("label:点赞");
  await app.waitFor("label:已点赞");
  await app.setViewport(850, 420);
  await app.press("label:投币");
  await app.wait(3500);
  expect(app.layout("label:确认投 1 枚")?.clipped).toBe(false);
  await app.host.send("vod.back");
  expect(app.count("id:video-sheet")).toBe(0);
  expect(app.count("label:退出全屏")).toBe(1);
  await app.host.send("vod.back");
  expect(app.count("label:已点赞")).toBe(1);
  expect(requests).toEqual([{ kind: "read" }, { kind: "like", liked: true }]);
});

test("hidden fullscreen actions leave the intro enabled and online polling defaults off", async () => {
  let polls = 0;
  const app = await launch(() => current, 2, true, { showFSActionItem: false }, () => String(++polls));
  await app.host.send("preview.player-state", frame);
  await app.press("label:全屏播放");
  await app.press("label:显示播放控件");
  expect(app.count("label:点赞")).toBe(0);
  await app.host.send("vod.back");
  expect(app.count("label:点赞")).toBe(1);
  expect(polls).toBe(0);
});

test("online viewers share a timer across fullscreen, stop in PiP and resume on return", async () => {
  const calls: string[] = [];
  const app = await launch(() => current, 2, false, { enableOnlineTotal: true }, (cid) => {
    calls.push(cid);
    if (calls.length === 2) throw new Error("offline");
    return calls.length === 1 ? "1.2万" : "99";
  });
  await app.host.send("preview.player-state", frame);
  await app.waitFor("text:1.2万人正在看");
  await app.press("label:全屏播放");
  await app.press("label:显示播放控件");
  expect(app.layout("text:1.2万人正在看")?.clipped).toBe(false);
  await app.wait(10100);
  await app.press("label:显示播放控件");
  expect(app.count("text:1.2万人正在看")).toBe(0);
  expect(calls).toEqual(["44", "44"]);
  await app.host.send("vod.pip-state", true);
  await app.wait(11000);
  await app.host.send("vod.pip-state", false);
  await app.host.send("vod.back");
  await app.waitFor("text:99人正在看");
  expect(app.count("text:1.2万人正在看")).toBe(0);
  expect(calls).toEqual(["44", "44", "44"]);
});

test("guest actions preserve the player, share public links and never submit account operations", async () => {
  let reads = 0;
  const app = await launch(() => { ++reads; return current; }, 2, false);
  expect(reads).toBe(0);
  await app.setViewport(320, 800);
  for (const label of ["点赞", "点踩", "投币", "收藏", "加入稍后再看", "分享"]) {
    expect(app.layout("label:" + label)?.y).toBe(app.layout("label:点赞")!.y);
  }
  await app.press("label:点赞");
  await app.waitFor("label:扫码登录");
  await app.host.send("vod.back");
  await app.waitFor("label:分享");
  await app.press("label:关注");
  await app.waitFor("label:扫码登录");
  await app.host.send("vod.back");
  await app.press("label:分享");
  await app.press("label:复制链接");
  expect(app.clipboard()).toBe("https://www.bilibili.com/video/" + detail.video.bvid);
  expect(app.count("label:一键三连")).toBe(0);
  expect(reads).toBe(0);
});

test("retries a failed read and changes like state only after confirmed writes", async () => {
  const requests: ReactionRequest[] = [];
  const app = await launch((request) => {
    requests.push(request);
    if (requests.length === 1) throw new Error("互动读取失败");
    if (request.kind !== "like") return current;
    if (requests.length === 3) return { state: "rejected", message: "点赞被拒绝" };
    return { state: "confirmed", snapshot: { ...empty, like: request.liked } };
  });
  await app.waitFor("text:互动读取失败");
  expect(app.count("label:投币")).toBe(0);
  await app.press("label:刷新互动状态");
  await app.press("label:点赞");
  await app.waitFor("text:点赞被拒绝");
  await app.press("label:点赞");
  await app.press("label:已点赞");
  await app.waitFor("text:已取消点赞");
  expect(requests).toEqual([{ kind: "read" }, { kind: "read" }, { kind: "like", liked: true },
    { kind: "like", liked: true }, { kind: "like", liked: false }]);
});

test("the spend sheet fits a narrow viewport and backdrop dismissal never submits", async () => {
  const writes: ReactionRequest[] = [];
  const app = await launch((request) => {
    if (request.kind !== "read") writes.push(request);
    return current;
  });
  await app.setViewport(320, 700);
  await app.press("label:投币");
  await app.press("label:2 枚");
  expect(app.accessibility("label:2 枚")?.selected).toBe(true);
  for (const label of ["1 枚", "2 枚", "同时点赞", "确认投 2 枚"]) {
    expect(app.layout(`label:${label}`)?.clipped).toBe(false);
  }
  await app.press("id:sheet-backdrop");
  expect(app.count("id:video-sheet")).toBe(0);
  expect(writes).toEqual([]);
});

test("requires explicit coin confirmation, resets canceled choices and enforces the limit", async () => {
  const writes: ReactionRequest[] = [];
  const app = await launch((request) => {
    if (request.kind === "read") return current;
    writes.push(request);
    return { state: "confirmed", snapshot: { ...empty, like: true, coin: 2 } };
  });
  await app.press("label:投币");
  await app.press("label:2 枚");
  await app.press("label:同时点赞");
  await app.host.send("vod.back");
  await app.press("label:投币");
  expect(app.count("label:确认投 1 枚")).toBe(1);
  await app.press("label:2 枚");
  await app.press("label:同时点赞");
  expect(writes.length).toBe(0);
  await app.press("label:确认投 2 枚");
  await app.waitFor("label:已点赞");
  expect(app.enabled("label:已投 2 枚")).toBe(false);
  expect(writes).toEqual([{ kind: "coin", expected: empty, limit: 2, amount: 2, withLike: true }]);
});

test("preflight changes update the snapshot without charging and folder edits update triple", async () => {
  const app = await launch((request) => request.kind === "read" ? current : {
    state: "changed", snapshot: { like: true, coin: 1, favorite: false },
  }, 1);
  await app.press("label:投币");
  expect(app.count("label:2 枚")).toBe(0);
  await app.press("label:确认投 1 枚");
  await app.waitFor("text:互动状态已变化，本次没有提交。请重新确认。");
  expect(app.enabled("label:已投 1 枚")).toBe(false);
  await app.press("label:收藏到…");
  expect(app.accessibility("label:添加到 默认收藏夹")?.selected).toBe(false);
  await app.press("label:添加到 默认收藏夹");
  expect(app.accessibility("label:移出 默认收藏夹")?.selected).toBe(true);
  expect(app.count("label:已三连")).toBe(0);
  await app.press("label:关闭收藏");
  await app.waitFor("label:已收藏");
});

test("keeps likes available but never offers spending without a known limit", async () => {
  const app = await launch(() => current, 0);
  await app.waitFor("label:点赞");
  expect(app.enabled("label:点赞")).toBe(true);
  expect(app.enabled("label:投币")).toBe(false);
  await app.longPress("label:点赞");
  expect(app.count("label:确认三连")).toBe(0);
});

test("keeps completed triple steps and shows the actual spend", async () => {
  const writes: ReactionRequest[] = [];
  const app = await launch((request) => {
    if (request.kind === "read") return current;
    writes.push(request);
    return { state: "partial", snapshot: { like: false, favorite: true, coin: 1 } };
  });
  await app.longPress("label:点赞");
  await app.press("label:取消");
  await app.longPress("label:点赞");
  expect(writes.length).toBe(0);
  await app.press("label:确认三连");
  await app.waitFor("text:三连未全部完成，本次投币 1 枚");
  expect(app.count("label:已收藏")).toBe(1);
  expect(app.count("label:点赞")).toBe(1);
  await app.press("label:已投 1 枚");
  expect(app.count("label:2 枚")).toBe(0);
  expect(writes).toEqual([{ kind: "triple", expected: empty, limit: 2 }]);
});

test("a lost receipt and failed readback allow only reads until manual review", async () => {
  const requests: string[] = [];
  const app = await launch((request) => {
    requests.push(request.kind);
    if (requests.length === 1) return current;
    if (request.kind === "coin") throw new Error("断开连接");
    if (requests.length === 3) throw new Error("暂时无法核对");
    return { state: "current", snapshot: { ...empty, coin: 1 } };
  });
  await app.press("label:投币");
  await app.press("label:确认投 1 枚");
  await app.waitFor("text:暂时无法核对");
  expect(app.enabled("label:投币")).toBe(false);
  expect(app.enabled("label:点赞")).toBe(false);
  expect(requests).toEqual(["read", "coin", "read"]);
  expect(app.count("label:确认三连")).toBe(0);
  expect(app.count("label:已核对，继续操作")).toBe(0);
  await app.press("label:刷新互动状态");
  await app.waitFor("text:回执不明确，请核对最新状态：未点赞 · 已投 1 枚 · 未收藏");
  expect(app.enabled("label:已投 1 枚")).toBe(false);
  await app.press("label:已核对，继续操作");
  expect(app.enabled("label:已投 1 枚")).toBe(true);
  expect(requests).toEqual(["read", "coin", "read", "read"]);
});

test("a lost unlike receipt refreshes my space on return even after readback", async () => {
  let liked = true;
  const reads: unknown[] = [];
  const app = await open("./App.tsx", {
    platform: "android", width: 380, height: 840, clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["42"], roles: ["42", null, null, null],
        roleRevisions: [9, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; mid: string; roleRevision: number; request: ReactionRequest };
        if (q.action === "creator") return { name: "作者" };
        if (q.action === "creatorOverview") {
          reads.push([q.mid, q.roleRevision]);
          return { filters: [], likes: { items: liked ? [{ address: detail.video.bvid, title: "我的点赞" }] : [] } };
        }
        if (q.action === "detail") return detail;
        if (q.action === "media") return { ticket: 1 };
        if (q.action === "videoReaction") {
          if (q.request.kind === "read") return { state: "current", snapshot: { ...empty, like: liked } };
          liked = false;
          throw new Error("断开连接");
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的空间 UID 42");
  await app.press("label:主页");
  await app.press("label:我的点赞");
  await app.press("label:已点赞");
  await app.waitFor("label:已核对，继续操作");
  expect(reads).toEqual([["42", 9]]);
  await app.press("id:vod-back");
  await app.waitFor("text:空间主页暂无内容");
  expect(reads).toEqual([["42", 9], ["42", 9]]);
});

test("a disposed owner drops late writes and does not schedule readback", async () => {
  let reply!: (result: Receipt) => void;
  const requests: string[] = [];
  const reactions = createReactions((request) => {
    requests.push(request.kind);
    if (request.kind === "read") return Promise.resolve(current);
    return new Promise<Receipt>((resolve) => { reply = resolve; });
  });
  await Promise.resolve();
  const write = reactions.submit({ kind: "like", liked: true });
  await reactions.submit({ kind: "triple", expected: empty, limit: 2 });
  reactions.dispose();
  reply({ state: "unknown" });
  await write;
  expect(requests).toEqual(["read", "like"]);
  expect(reactions.snapshot()).toEqual(empty);
});
