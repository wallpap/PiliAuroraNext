import { expect, open, test } from "nsh/test";

const current = { aid: "2", address: "BV1xx411c7mD", title: "夜航", cover: null };
const next = { aid: "7", address: "BV1Kb411W75N", title: "天明", cover: null };
const resume = { aid: current.aid, order: "click" };
const rows = (count: number, from = 100) => Array.from({ length: count }, (_, i) => ({
  aid: String(from + i), address: "av" + (from + i), title: "投稿 " + (from + i), cover: null,
}));
const page = (...items: unknown[]) => ({ items, cursor: null, hasMore: false });
type Request = {
  action: string; input: string; mid: string; roleRevision: number; page: number; keyword: string;
  order?: string; cursor?: string | { before: string } | { anchor: string };
};
const frame = {
  generation: 1, source: current.address + ":11", ready: true, playing: true, failed: false,
  positionMs: 1000, durationMs: 60000, message: "",
};

async function launch(read: (q: Request) => unknown, inline = false, platform: "windows" | "android" = "android") {
  const opened: string[] = [];
  const requests: unknown[] = [];
  const app = await open("./App.tsx", {
    platform, width: 360, height: 800, clock: {},
    host: { params: inline ? { startVideo: current.address } : {}, handlers: {
      "profile.command": { revision: 1, accounts: ["42"], roles: ["42", null, null, null],
        roleRevisions: [7, 0, 0, 0], preferences: { playRepeat: 0 } },
      "vod.query": (data: unknown) => {
        const q = data as Request;
        if (q.action === "creator") return { name: "旅人" };
        if (q.action === "creatorVideos") {
          requests.push([q.mid, q.roleRevision, q.order ?? "pubdate", q.keyword, q.page, q.cursor]);
          return read(q);
        }
        if (q.action === "creatorOverview") return { filters: [] };
        if (q.action === "detail") {
          opened.push(q.input);
          const item = q.input === next.address ? next : current;
          return { aid: item.aid, authorId: "42", video: { ...item, author: "旅人", bvid: item.address },
            selected: "11", isSeason: false, parts: [{ cid: "11", number: 1, title: "正片" }] };
        }
        if (q.action === "media") return { ticket: opened.length };
        if (q.action === "resume") return null;
        if (q.action === "videoReaction") return { state: "current", snapshot: { like: false, coin: 0, favorite: false } };
        return page();
      },
    } },
  });
  if (inline) {
    await app.press("label:旅人");
  } else {
    await app.press("label:我的");
    await app.press("label:我的空间 UID 42");
  }
  await app.waitFor("label:作者投稿关键词");
  return { app, opened, requests };
}

test("inline author opens on the current upload and prepends without moving its forward cursor", async () => {
  let attempts = 0;
  const { app, opened, requests } = await launch((q) => {
    if (q.page === 1) return {
      items: [{ ...current, history: { progress: 15, duration: 60 } }, ...rows(10)],
      hasMore: true, cursor: "109:123", previous: "2",
    };
    if (typeof q.cursor === "object") {
      if (++attempts === 1) throw new Error("上一页失败");
      return { ...page(...rows(3, 200), current), previous: null };
    }
    return page({ ...next, history: { progress: 60, duration: 60 } });
  }, true);
  await app.waitFor("text:正在播放");
  expect(app.count("text:0:15/1:00")).toBe(1);
  await app.press("id:vod-card-" + current.address);
  expect(opened).toEqual([current.address]);
  await app.press("label:加载上一页");
  await app.waitFor("text:上一页失败");
  await app.press("label:加载上一页");
  await app.waitFor("text:投稿 200");
  expect(app.count("label:加载上一页")).toBe(0);
  expect(app.count("id:vod-card-" + current.address)).toBe(1);
  expect(app.layout("text:投稿 202")!.y < app.layout("id:vod-card-" + current.address)!.y).toBe(true);
  expect(requests.length).toBe(3);
  await app.scroll("id:vod-card-" + current.address, 1600);
  await app.waitFor("text:已看完");
  expect(requests).toEqual([
    ["42", 7, "pubdate", "", 1, { anchor: "2" }],
    ["42", 7, "pubdate", "", 2, { before: "2" }],
    ["42", 7, "pubdate", "", 2, { before: "2" }],
    ["42", 7, "pubdate", "", 2, "109:123"],
  ]);
});

test("continue uses the target order, deduplicates the seek and advances an AV-only upload across pages", async () => {
  let finish!: (value: unknown) => void;
  const { app, opened, requests } = await launch((q) => {
    if (!q.order) return { ...page(next), resume };
    if (q.page === 1) return new Promise((resolve) => { finish = resolve; });
    return page(next);
  });
  await app.press("label:继续播放");
  expect(app.enabled("label:继续播放")).toBe(false);
  expect(opened).toEqual([]);
  finish({ items: [{ ...current, address: "av2" }], cursor: "2:100", hasMore: true, previous: "2" });
  await app.waitFor("text:正在缓冲…");
  expect(opened).toEqual(["av2"]);
  await app.host.send("preview.player-state", frame);
  await app.host.send("preview.player-state", { ...frame, playing: false, ended: true, positionMs: 60000 });
  await app.waitFor("text:正在缓冲…");
  expect(opened).toEqual(["av2", next.address]);
  await app.press("id:vod-back");
  await app.waitFor("label:定位至上次观看");
  expect(app.accessibility("label:最多播放")?.selected).toBe(true);
  expect(app.count("text:上次观看")).toBe(1);
  expect(requests).toEqual([
    ["42", 7, "pubdate", "", 1, ""], ["42", 7, "click", "", 1, { anchor: "2" }],
    ["42", 7, "click", "", 2, "2:100"],
  ]);
});

test("a failed or missing continue target leaves the original archive intact and a hidden seek cannot navigate", async () => {
  let attempts = 0;
  let complete!: (value: unknown) => void;
  const { app, opened } = await launch((q) => {
    if (!q.order) return { ...page(next), resume };
    if (++attempts === 1) throw new Error("定位中断");
    if (attempts === 2) return page(next);
    return new Promise((resolve) => { complete = resolve; });
  });
  await app.press("label:继续播放");
  await app.waitFor("text:定位中断");
  await app.press("label:继续播放");
  await app.waitFor("text:未找到上次观看的投稿，请刷新后重试");
  expect(app.count("text:天明")).toBe(1);
  expect(app.accessibility("label:最新发布")?.selected).toBe(true);
  await app.press("label:继续播放");
  await app.press("label:主页");
  complete(page(current));
  await app.clock!.runFor(60);
  await app.press("label:投稿");
  await app.waitFor("label:继续播放");
  expect(app.count("text:夜航")).toBe(0);
  expect(app.enabled("label:继续播放")).toBe(true);
  expect(opened).toEqual([]);
});

test("only played uploads get a marker and already loaded targets are located without another read", async () => {
  const { app, requests } = await launch(() => ({ ...page(...rows(10), current, ...rows(12, 200)),
    resume: { aid: current.aid, order: null } }));
  await app.press("label:继续播放");
  await app.waitFor("text:正在缓冲…");
  await app.press("id:vod-back");
  expect(app.count("label:定位至上次观看")).toBe(0);
  await app.press("label:继续播放");
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", { ...frame, generation: 2 });
  await app.press("id:vod-back");
  await app.press("label:定位至上次观看");
  await app.clock!.runFor(100);
  expect(app.layout("id:vod-card-" + current.address)?.clipped).toBe(false);
  expect(app.count("text:上次观看")).toBe(1);
  expect(requests).toEqual([["42", 7, "pubdate", "", 1, ""]]);
});

test("a previous page arriving after a sort change cannot overwrite the new anchor or its rows", async () => {
  let finish!: (value: unknown) => void;
  const { app } = await launch((q) => {
    if (q.page === 2) return new Promise((resolve) => { finish = resolve; });
    if (q.order === "click") return page(current, next);
    return { ...page(current), previous: "2" };
  }, true, "windows");
  await app.press("label:加载上一页");
  await app.press("label:最多播放");
  await app.waitFor("text:天明");
  finish({ ...page(...rows(5)), previous: "100" });
  await app.clock!.runFor(50);
  expect(app.count("text:投稿 100")).toBe(0);
  expect(app.count("label:加载上一页")).toBe(0);
  expect(app.count("text:正在播放")).toBe(1);
});

test("locating after a sort change seeks once, retains the draft and can page towards newer uploads", async () => {
  const { app, requests } = await launch((q) => {
    if (!q.order) return page(current);
    if (q.cursor === "") return page(next);
    if (q.page === 1) return { ...page(current, ...rows(14)), previous: current.aid };
    return { ...page(...rows(12, 200), current), previous: null };
  }, false, "windows");
  await app.setViewport(1100, 650);
  await app.press("id:vod-card-" + current.address);
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", frame);
  await app.press("id:vod-back");
  await app.type("label:作者投稿关键词", "待提交");
  await app.press("label:最多播放");
  await app.press("label:定位至上次观看");
  await app.waitFor("label:加载上一页");
  expect(app.value("label:作者投稿关键词")).toBe("待提交");
  await app.press("label:加载上一页");
  await app.clock!.runFor(50);
  expect(app.layout("id:vod-card-" + current.address)?.clipped).toBe(false);
  expect(app.count("text:上次观看")).toBe(1);
  await app.scroll("id:creator-scroll", -2400);
  expect(app.count("text:投稿 200")).toBe(1);
  expect(app.count("label:加载上一页")).toBe(0);
  expect(requests).toEqual([
    ["42", 7, "pubdate", "", 1, ""], ["42", 7, "click", "", 1, ""],
    ["42", 7, "click", "", 1, { anchor: "2" }], ["42", 7, "click", "", 2, { before: "2" }],
  ]);
});
