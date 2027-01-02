import { expect, open, test } from "nsh/test";

const id = "9007199254740993";
const bvid = "BV1Kb411W75N";
type Query = { action: string; cid: string; roleRevision: number; operation: { kind: string; id: string } };
type PageQuery = { segment: number; page: number; cid: string };
async function launch(compose: boolean | null, preferences = {}, guest = false,
  page?: (query: PageQuery) => unknown, durationMs = 60000,
  write?: () => Promise<unknown>, interactive = false) {
  const writes: Query["operation"][] = [];
  let ticket = 0;
  const app = await open("./App.tsx", {
    width: 360, height: 900, platform: "android", clock: {},
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: [guest ? null : "1", null, null, null],
        roleRevisions: [8, 0, 0, 0], preferences },
      "vod.query": (data: unknown) => {
        const q = data as Query;
        switch (q.action) {
          case "detail": return { aid: interactive ? "17" : null, video: { bvid, title: "测试", author: "" },
            parts: [{ cid: "11", number: 1, title: "上" }, { cid: "22", number: 2, title: "下" }], selected: "11" };
          case "videoReaction": return { state: "current", snapshot: { like: false, coin: 0, favorite: false } };
          case "media": return { ticket: ++ticket };
          case "danmakuPage": return page?.(data as PageQuery) ??
            { items: [{ id, text: "你好", ms: 5000, mine: false }], hasMore: false };
          case "danmakuAction":
            if (q.cid !== "11" || q.roleRevision !== 8) throw new Error("错误归属");
            if (q.operation.kind === "stats") return { likes: 2, liked: false };
            writes.push(q.operation);
            return write?.() ?? { state: "saved", id };
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  await app.waitFor("label:全屏播放");
  await app.host.send("preview.player-state", { generation: 1, source: bvid + ":11", ready: true, playing: true,
    failed: false, positionMs: 2000, durationMs, message: "" });
  if (compose === null) return { app, writes };
  await app.press("label:更多播放选项");
  await app.press("label:弹幕设置");
  await app.press(compose ? "label:发弹幕" : "label:弹幕列表");
  return { app, writes };
}

const hit = { generation: 1, danmakuRequest: 1, id, ms: 1750, text: "点中的原文", mine: false };

const firstPage = { items: Array.from({ length: 30 }, (_, index) => ({
  id: "0", text: "弹幕" + index, ms: index * 100, mine: false,
})), hasMore: true };

test("scroll retries the failed page, keeps anonymous rows and returns to the inspected row", async () => {
  const pages: number[] = [];
  const { app } = await launch(false, {}, false, ({ page }) => {
    pages.push(page);
    if (page === 1) return firstPage;
    if (pages.length === 2) throw new Error("offline");
    return { items: [{ id, text: "最后一条", ms: 4000, mine: false }], hasMore: false };
  });
  await app.waitFor("label:互动 弹幕0");
  expect(pages).toEqual([1]);
  expect(app.count("label:点赞弹幕 弹幕0")).toBe(0);
  await app.press("label:互动 弹幕1");
  expect(app.count("label:举报弹幕")).toBe(0);
  expect(app.count("label:读取点赞状态")).toBe(0);
  await app.press("label:复制弹幕");
  expect(app.clipboard()).toBe("弹幕1");
  await app.press("label:返回列表");
  await app.scroll("id:danmaku-list", 1500);
  await app.waitFor("label:重试");
  expect(app.count("label:互动 弹幕29")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("label:互动 最后一条");
  await app.scroll("id:danmaku-list", 100);
  await app.press("label:互动 最后一条");
  await app.waitFor("label:点赞 · 2");
  await app.press("label:返回列表");
  await app.waitFor("label:互动 最后一条");
  expect(app.layout("label:互动 最后一条")?.clipped).toBe(false);
  expect(pages).toEqual([1, 2, 2]);
});

test("changing segment while scrolling ignores the old segment's late page", async () => {
  const reads: number[][] = [];
  let finish!: (value: unknown) => void;
  const { app } = await launch(false, {}, true, ({ segment, page }) => {
    reads.push([segment, page]);
    if (segment === 2) return { items: [{ id, text: "第二段", ms: 360100, mine: false }], hasMore: false };
    if (page === 1) return firstPage;
    return new Promise(resolve => { finish = resolve; });
  }, 720000);
  await app.waitFor("label:互动 弹幕0");
  await app.scroll("id:danmaku-list", 1500);
  await app.waitFor("text:正在读取弹幕…");
  await app.press("label:下一段");
  await app.waitFor("label:互动 第二段");
  finish({ items: [{ id, text: "迟到", ms: 4000, mine: false }], hasMore: false });
  await app.clock!.runFor(50);
  expect(app.count("label:互动 迟到")).toBe(0);
  expect(app.count("label:互动 第二段")).toBe(1);
  expect(reads).toEqual([[1, 1], [1, 2], [2, 1]]);
});

test("a late page cannot enter another part's list", async () => {
  let finish!: (value: unknown) => void;
  const { app } = await launch(false, {}, true, ({ cid, page }) => {
    if (cid === "22") return { items: [{ id, text: "下集", ms: 100, mine: false }], hasMore: false };
    if (page === 1) return firstPage;
    return new Promise(resolve => { finish = resolve; });
  });
  await app.waitFor("label:互动 弹幕0");
  await app.scroll("id:danmaku-list", 1500);
  await app.waitFor("text:正在读取弹幕…");
  await app.press("label:收起弹幕互动");
  await app.press("id:vod-part-2");
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", { generation: 2, source: bvid + ":22", ready: true, playing: true,
    failed: false, positionMs: 2000, durationMs: 60000, message: "" });
  await app.press("label:更多播放选项");
  await app.press("label:弹幕设置");
  await app.press("label:弹幕列表");
  await app.waitFor("label:互动 下集");
  finish({ items: [{ id, text: "迟到", ms: 4000, mine: false }], hasMore: false });
  await app.clock!.runFor(50);
  expect(app.count("label:互动 迟到")).toBe(0);
  expect(app.count("label:互动 下集")).toBe(1);
});

test("reopening a list while a like is pending prevents a second vote", async () => {
  let finish!: (value: unknown) => void;
  const { app, writes } = await launch(false, {}, false, undefined, 60000,
    () => new Promise(resolve => { finish = resolve; }));
  await app.press("label:点赞弹幕 你好");
  await app.clock!.runFor(50);
  expect(writes).toEqual([{ kind: "like", id, liked: true }]);
  await app.press("label:收起弹幕互动");
  await app.press("label:更多播放选项");
  await app.press("label:弹幕设置");
  await app.press("label:弹幕列表");
  await app.waitFor("label:点赞弹幕 你好");
  expect(app.accessibility("label:点赞弹幕 你好")?.disabled).toBe(true);
  finish({ state: "saved" });
  await app.clock!.runFor(50);
  expect(app.accessibility("label:点赞弹幕 你好")?.disabled).toBe(false);
  expect(writes.length).toBe(1);
});

test("list shortcuts copy and toggle likes on the exact row at phone width", async () => {
  const { app, writes } = await launch(false);
  await app.setViewport(320, 820);
  await app.waitFor("label:互动 你好");
  await app.longPress("label:互动 你好");
  expect(app.clipboard()).toBe("你好");
  expect(app.layout("label:举报弹幕 你好")?.clipped).toBe(false);
  await app.press("label:点赞弹幕 你好");
  await app.waitFor("label:取消点赞弹幕 你好");
  expect(app.count("text:3")).toBe(1);
  await app.press("label:互动 你好");
  await app.waitFor("label:取消点赞 · 3");
  await app.press("label:返回列表");
  await app.press("label:取消点赞弹幕 你好");
  await app.waitFor("label:点赞弹幕 你好");
  await app.press("label:举报弹幕 你好");
  await app.waitFor("label:提交举报");
  expect(writes).toEqual([{ kind: "like", id, liked: true }, { kind: "like", id, liked: false }]);
});

test("list recall waits for confirmation and removes only the owned row", async () => {
  const { app, writes } = await launch(false, {}, false, () => ({
    items: [{ id, text: "我的", ms: 500, mine: true }, { id: "23", text: "别人的", ms: 600, mine: false }],
    hasMore: false,
  }));
  await app.press("label:撤回弹幕 我的");
  await app.waitFor("label:确认撤回");
  expect(writes).toEqual([]);
  await app.press("label:确认撤回");
  await app.waitFor("text:弹幕已撤回");
  expect(app.count("label:互动 我的")).toBe(0);
  expect(app.count("label:互动 别人的")).toBe(1);
  expect(writes).toEqual([{ kind: "recall", id }]);
});

test("guest refresh keeps visible rows on failure and retries the same page", async () => {
  let reads = 0;
  const { app, writes } = await launch(false, {}, true, () => {
    reads++;
    if (reads === 2) throw new Error("offline");
    return { items: [{ id, text: reads === 1 ? "旧弹幕" : "新弹幕", ms: 100, mine: false }], hasMore: false };
  });
  await app.waitFor("label:互动 旧弹幕");
  expect(app.count("label:点赞弹幕 旧弹幕")).toBe(0);
  await app.press("label:刷新弹幕列表");
  await app.waitFor("label:重试");
  expect(app.count("label:互动 旧弹幕")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("label:互动 新弹幕");
  expect(app.count("label:互动 旧弹幕")).toBe(0);
  expect(writes).toEqual([]);
});

test("Android taps open the exact overlay row and back dismisses only that interaction", async () => {
  const { app, writes } = await launch(null);
  await app.press("id:player-surface", { position: { x: 120, y: 82 } });
  await app.host.send("preview.danmaku-hit", hit);
  await app.wait(280);
  await app.waitFor("label:点赞 · 2");
  await app.press("label:复制弹幕");
  expect(app.clipboard()).toBe(hit.text);
  await app.press("label:点赞 · 2");
  await app.waitFor("label:取消点赞 · 3");
  expect(writes).toEqual([{ kind: "like", id, liked: true }]);
  await app.host.send("vod.back");
  expect(app.count("label:复制弹幕")).toBe(0);
  expect(app.count("id:player-surface")).toBe(1);
});

test("a timestamp in the tapped text seeks within the current part and releases the overlay", async () => {
  const { app } = await launch(null);
  await app.press("id:player-surface");
  await app.host.send("preview.danmaku-hit", { ...hit, text: "精彩片段 0：37" });
  await app.wait(280);
  await app.press("label:跳转至 0:37");
  expect(app.count("label:复制弹幕")).toBe(0);
});

test("guests can copy tapped text without account actions", async () => {
  const { app, writes } = await launch(null, {}, true);
  await app.press("id:player-surface");
  await app.host.send("preview.danmaku-hit", { ...hit, text: "越界 1:00" });
  await app.wait(280);
  expect(app.count("label:跳转至 1:00")).toBe(0);
  await app.press("label:复制弹幕");
  expect(app.clipboard()).toBe("越界 1:00");
  expect(app.count("label:举报弹幕")).toBe(0);
  expect(app.count("label:读取点赞状态")).toBe(0);
  expect(writes).toEqual([]);
});

test("disabled taps, stale replies and double taps never open a danmaku panel", async () => {
  for (const mode of ["disabled", "stale", "double"]) {
    const { app } = await launch(null, { enableTapDm: mode !== "disabled" });
    await app.press("id:player-surface");
    await app.host.send("preview.danmaku-hit", mode === "stale" ? { ...hit, generation: 2 } : hit);
    if (mode === "double") await app.press("id:player-surface");
    await app.wait(280);
    expect(app.count("label:复制弹幕")).toBe(0);
  }
});

test("a narrow composer keeps the input available while formatting and clears only the text", async () => {
  const { app, writes } = await launch(true);
  await app.setViewport(320, 800);
  await app.type("label:弹幕内容", "编辑中");
  await app.press("label:顶部");
  await app.press("label:弹幕颜色");
  for (const label of ["弹幕内容", "清空弹幕内容", "发送弹幕", "自定义弹幕颜色", "应用颜色", "返回弹幕输入"]) {
    const layout = app.layout("label:" + label);
    if (!layout || layout.clipped) throw new Error(label + JSON.stringify(layout));
  }
  await app.type("label:自定义弹幕颜色", "Ab12Ef");
  await app.press("label:弹幕样式设置");
  expect(app.count("label:自定义弹幕颜色")).toBe(0);
  expect(app.value("label:弹幕内容")).toBe("编辑中");
  await app.press("label:弹幕样式设置");
  await app.press("label:应用颜色");
  await app.press("label:清空弹幕内容");
  expect(app.value("label:弹幕内容")).toBe("");
  expect(app.count("label:清空弹幕内容")).toBe(0);
  expect(app.count("text:#AB12EF")).toBe(1);
  expect(app.accessibility("label:顶部")?.selected).toBe(true);
  expect(writes).toEqual([]);
});

test("portrait player sends at current media time and confirms recall using the receipt id", async () => {
  const { app, writes } = await launch(true);
  await app.type("label:弹幕内容", "你好");
  await app.press("label:发送弹幕");
  await app.waitFor("text:弹幕已发送");
  await app.press("label:撤回弹幕");
  await app.press("label:确认撤回");
  await app.waitFor("text:弹幕已撤回");
  expect(writes).toEqual([{ kind: "send", bvid, ms: 2000, text: "你好", size: 25, color: 16777215, mode: 1 },
    { kind: "recall", id }]);
});

test("portrait composer keeps draft and style on reopen and pins the timestamp before typing", async () => {
  const { app, writes } = await launch(true);
  await app.setViewport(320, 800);
  await app.type("label:弹幕内容", "这里");
  await app.press("label:小字号");
  await app.press("label:底部");
  await app.press("label:弹幕颜色");
  expect(app.layout("label:弹幕颜色灰色")?.clipped).toBe(false);
  await app.press("label:弹幕颜色天蓝");
  await app.press("label:收起弹幕互动");
  await app.press("label:更多播放选项");
  await app.press("label:快捷发弹幕");
  expect(app.accessibility("label:小字号")?.selected).toBe(true);
  expect(app.accessibility("label:底部")?.selected).toBe(true);
  expect(app.layout("text:#89D5FF")?.clipped).toBe(false);
  await app.host.send("preview.player-state", { generation: 1, source: bvid + ":11", ready: true, playing: false,
    failed: false, positionMs: 2345, durationMs: 60000, message: "" });
  await app.press("label:发送弹幕");
  await app.waitFor("text:弹幕已发送");
  expect(writes).toEqual([{ kind: "send", bvid, ms: 2000, text: "这里", size: 18, color: 0x89d5ff, mode: 4 }]);
});

test("custom danmaku ink accepts a six digit RGB value including black", async () => {
  const { app, writes } = await launch(true);
  await app.press("label:弹幕颜色");
  await app.type("label:自定义弹幕颜色", "#000000");
  await app.press("label:应用颜色");
  await app.type("label:弹幕内容", "黑色");
  await app.press("label:发送弹幕");
  await app.waitFor("text:弹幕已发送");
  expect(writes).toEqual([{ kind: "send", bvid, ms: 2000, text: "黑色", size: 25, color: 0, mode: 1 }]);
});

test("list reads likes before voting, confirms reports and closes on a timestamp jump", async () => {
  const { app, writes } = await launch(false);
  await app.waitFor("label:互动 你好");
  await app.press("label:互动 你好");
  await app.waitFor("label:点赞 · 2");
  await app.press("label:点赞 · 2");
  await app.waitFor("label:取消点赞 · 3");
  await app.press("label:举报弹幕");
  await app.press("label:提交举报");
  await app.press("label:确认举报");
  await app.waitFor("text:举报已提交");
  expect(writes).toEqual([{ kind: "like", id, liked: true }, { kind: "report", id, reason: 6, content: "" }]);
  await app.press("label:跳转弹幕 你好");
  expect(app.count("label:收起弹幕互动")).toBe(0);
});

test("the video tab bar reaches the same danmaku draft after player controls hide", async () => {
  const { app, writes } = await launch(null, {}, false, undefined, 60000, undefined, true);
  await app.setViewport(320, 800);
  await app.clock!.runFor(3500);
  expect(app.count("id:player-controls")).toBe(0);
  const send = "label:在播放页发弹幕";
  expect(app.layout(send)?.clipped).toBe(false);
  expect(app.layout("label:在播放页关闭弹幕")?.clipped).toBe(false);
  expect(app.layout(send)!.y).toBe(app.layout("label:评论")!.y);
  await app.press(send);
  await app.type("label:弹幕内容", "切换标签也保留");
  await app.host.send("vod.back");
  expect(app.count("label:弹幕内容")).toBe(0);
  await app.press("label:评论");
  await app.press(send);
  expect(app.value("label:弹幕内容")).toBe("切换标签也保留");
  expect(writes).toEqual([]);
});
