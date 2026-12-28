import { expect, open, test } from "nsh/test";
import { dateLabel } from "./Controls";
import { createSeasonSession } from "./Seasons";
import { createHistorySession } from "./HistorySession";
import { createFavoritesSession } from "./FavoritesSession";

const video = { bvid: "BV1Kb411W75N", title: "第一条", author: "甲", cover: null };
const next = { ...video, bvid: "BV1Kb411W75A", title: "第二条" };
const folder = { id: "9007199254740993", title: "音乐夹", count: 2, selected: true };
const entry = { key: "archive:33", video, address: video.bvid, cid: "77", positionMs: 60000 };
const episode = { key: "pgc:33", video: next, address: "ep22", cid: null, completed: true, positionMs: 0 };
const detail = {
  aid: "33", authorId: "42", video, selected: "66", description: "视频介绍", coinLimit: 1,
  parts: [{ cid: "66", number: 1, title: "开头" }, { cid: "77", number: 2, title: "结尾" }],
};
type Request = { action: string; collected?: boolean; roleRevision?: number; max: string; viewed: string; keyword: string; page: number;
  id: string; order: string; aid?: string; cid: string; input: string; cinema: boolean };
const page = (...items: unknown[]) => ({ items, hasMore: false });
const launch = (query: (q: Request) => unknown, width = 380) => open("./App.tsx", {
  width, height: 850, clock: {},
  host: { handlers: {
    "profile.command": { revision: 1, accounts: ["1", "2"], roles: ["1", "2", null, null],
      roleRevisions: [1, 2, 0, 0], preferences: {} },
    "vod.query": (data: unknown) => {
      const request = data as Request;
      // The personal dashboard reads the member's folder preview before entering the library.
      if (request.action === "folderDirectory" && request.collected === undefined) return page();
      return query(request) ?? page();
    },
  } },
});

test("the subscription playlist retries a failed page in place and keeps its folder on return", async () => {
  const videos = [video, ...Array.from({ length: 19 }, (_, i) => ({ ...video, bvid: "extra" + i }))];
  const pages: number[] = [];
  const opened: string[] = [];
  const app = await launch((q) => {
    if (q.action === "folderDirectory") return page({ ...folder, kind: "season", count: 21 });
    if (q.action === "subscriptionSeason") {
      pages.push(q.page);
      if (q.page === 1) return { items: videos, hasMore: true };
      if (pages.length === 2) throw new Error("分页中断");
      if (q.page === 2) return { items: [next], hasMore: true };
      return page();
    }
    if (q.action === "detail") {
      opened.push(q.input);
      return { ...detail, video: q.input === next.bvid ? next : video };
    }
    if (q.action === "media") return { ticket: opened.length };
  });
  await app.press("label:我的");
  await app.press("label:我的订阅");
  await app.press("label:音乐夹，21 项");
  await app.press("id:library-" + video.bvid);
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", {
    generation: 1, source: video.bvid + ":66", ready: true, playing: true, failed: false,
    positionMs: 1000, durationMs: 60000, message: "",
  });
  await app.press("label:更多播放选项");
  await app.press("label:播放顺序");
  await app.waitFor("text:播放列表 · 1 / 20+");
  await app.press("label:播放列表");
  expect(pages).toEqual([1]);
  await app.scroll("label:播放第 1 条 第一条", 1500);
  await app.waitFor("label:加载失败，重试");
  expect(pages).toEqual([1, 2]);
  await app.press("label:加载失败，重试");
  await app.scroll("label:播放第 20 条 第一条", 150);
  expect(app.layout("label:播放第 21 条 第二条")?.clipped).toBe(false);
  expect(pages).toEqual([1, 2, 2, 3]);
  await app.press("label:播放第 21 条 第二条");
  await app.waitFor("text:正在缓冲…");
  await app.press("id:vod-back");
  await app.scroll("id:library-" + video.bvid, 2500);
  await app.waitFor("id:library-" + next.bvid);
  expect(opened).toEqual([video.bvid, next.bvid]);
  expect(pages).toEqual([1, 2, 2, 3]);
});

test("subscriptions keep same-id folders and seasons distinct and never offer directory writes", async () => {
  const app = await launch((q) => {
    if (q.action === "creator" && "mid" in q && q.mid === "9007199254740993") return { name: "星河的空间" };
    if (q.action === "detail" && q.input === next.bvid) throw new Error("进入合集视频");
    if (q.roleRevision !== 1) return;
    if (q.action === "folderDirectory" && q.collected) return page(
      { ...folder, kind: "folder" }, { ...folder, kind: "season", title: "音乐合集", author: "星河", authorId: "9007199254740993" },
      { ...folder, id: "9", kind: "season", invalid: true, title: "旧合集" });
    if (q.action === "subscriptionSeason" && q.id === folder.id) {
      return q.page === 1 ? {
        metadata: { title: "音乐精选", count: 3, views: 12000 },
        items: [{ ...video, published: 1700000000, views: 654, danmaku: 0 }], hasMore: true,
      } : page(next);
    }
    if (q.action === "folder" && q.id === folder.id) return page(next);
  });
  await app.press("label:我的");
  await app.press("label:我的订阅");
  await app.waitFor("label:旧合集，2 项，已失效");
  expect(app.layout("text:UP主: 星河")?.clipped).toBe(false);
  expect(app.layout("label:取消订阅 音乐合集")?.clipped).toBe(false);
  expect(app.count("text:已失效 · 2个视频")).toBe(1);
  expect(app.count("label:新建收藏夹")).toBe(0);
  expect(app.count("label:编辑 音乐夹")).toBe(0);
  await app.press("label:音乐合集，2 项");
  await app.waitFor("text:共3条视频");
  expect(app.count("text:音乐精选")).toBe(1);
  expect(app.count("text:1.2万次播放")).toBe(1);
  expect(app.count("text:星河")).toBe(1);
  await app.press("label:查看作者 星河");
  await app.waitFor("text:星河的空间");
  await app.press("id:vod-back");
  await app.waitFor("text:共3条视频");
  await app.waitFor("id:library-" + video.bvid);
  expect(app.layout("text:" + dateLabel(1700000000))?.clipped).toBe(false);
  expect(app.count("text:654")).toBe(1);
  expect(app.count("text:0")).toBe(1);
  expect(app.count("label:搜索当前收藏夹")).toBe(0);
  await app.waitFor("id:library-" + next.bvid);
  await app.press("id:library-" + next.bvid);
  await app.waitFor("text:进入合集视频");
  await app.press("id:vod-back");
  await app.waitFor("id:library-" + next.bvid);
  await app.press("label:订阅列表");
  await app.press("label:音乐夹，2 项");
  await app.waitFor("id:library-" + next.bvid);
  await app.waitFor("label:搜索当前收藏夹");
});

test("a refreshed subscription owns the header even if the old first page finishes later", async () => {
  const reads: Array<(value: unknown) => void> = [];
  const shelf = createFavoritesSession(3, <T,>(q: { action: string }) => {
    if (q.action === "folderDirectory") return Promise.resolve(page() as T);
    return new Promise<T>((resolve) => reads.push(value => resolve(value as T)));
  }, "subscriptions");
  shelf.browse({ ...folder, kind: "season" });
  shelf.reload();
  reads[1]({ ...page(video), metadata: { title: "新标题" } });
  await Promise.resolve();
  reads[0]({ ...page(next), metadata: { title: "旧标题" } });
  await Promise.resolve();
  expect(shelf.folder()?.title).toBe("新标题");
  expect(shelf.items()).toEqual([video]);
  shelf.dispose();
});

test("video collection keeps section order independent and refreshes my subscriptions after leaving the playlist", async () => {
  const requests: Request[] = [];
  let directories = 0;
  const app = await launch((q) => {
    if (q.action === "folderDirectory") return ++directories === 1 ? page({ ...folder, kind: "season" }) : page();
    if (q.action === "subscriptionSeason") return page(video, next);
    if (q.action === "detail") return { ...detail, collection: {
      id: folder.id, title: "笛曲", sections: ["正片", "花絮"].map((title) => ({ title, entries: [
        { title: title + "甲", bvid: video.bvid, address: video.bvid, cid: "66" },
        { title: title + "乙", bvid: next.bvid, address: next.bvid, cid: "88" },
      ] })),
    } };
    if (q.action === "media") return { ticket: 1 };
    if (q.action === "subscriptionState" || q.action === "unsubscribe") {
      requests.push(q);
      return q.action === "subscriptionState" ? true : { state: "saved" };
    }
  });
  await app.press("label:我的");
  await app.press("label:我的订阅");
  await app.press("label:音乐夹，2 项");
  await app.press("id:library-" + video.bvid);
  await app.waitFor("label:查看合集");
  expect(requests).toEqual([]);
  await app.press("label:查看合集");
  await app.scroll("id:vod-intro", 800);
  await app.waitFor("label:取消订阅合集");
  await app.press("label:倒序显示");
  expect(app.layout("label:正片乙")!.y < app.layout("label:正片甲")!.y).toBe(true);
  expect(app.accessibility("label:正片甲")?.selected).toBe(true);
  await app.press("label:花絮");
  expect(app.layout("label:花絮甲")!.y < app.layout("label:花絮乙")!.y).toBe(true);
  await app.press("label:正片");
  expect(app.count("label:顺序显示")).toBe(1);
  await app.press("label:取消订阅合集");
  await app.waitFor("label:订阅合集");
  expect(requests).toEqual([
    { action: "subscriptionState", roleRevision: 1, target: { kind: "season", aid: "33", bvid: video.bvid } },
    { action: "unsubscribe", kind: "season", id: folder.id, roleRevision: 1 },
  ]);
  await app.host.send("vod.back");
  await app.waitFor("label:订阅列表");
  expect(directories).toBe(1);
  await app.press("label:订阅列表");
  await app.waitFor("text:暂无订阅");
  expect(directories).toBe(2);
});

test("a duplicate subscription page waits for the confirmation screen to close before backfilling", async () => {
  const pages: number[] = [];
  const row = { ...folder, kind: "season" };
  let finish!: (value: unknown) => void;
  const app = await launch((q) => {
    if (q.action !== "folderDirectory") return;
    pages.push(q.page);
    if (q.page === 1) return { items: [row], hasMore: true };
    if (q.page === 2) return new Promise((resolve) => { finish = resolve; });
    return page({ ...row, id: "22", title: "摄影" });
  });
  await app.press("label:我的");
  await app.press("label:我的订阅");
  await app.press("label:取消订阅 音乐夹");
  await app.waitFor("label:确认取消订阅");
  finish({ items: [row], hasMore: true });
  await app.clock!.runFor(50);
  expect(pages).toEqual([1, 2]);
  await app.press("label:取消");
  await app.waitFor("label:摄影，2 项");
  expect(pages).toEqual([1, 2, 3]);
});

test("unsubscribe requires confirmation and only refreshes after an uncertain receipt", async () => {
  const writes: Request[] = [];
  let reads = 0;
  const app = await launch((q) => {
    if (q.action === "folderDirectory") {
      reads++;
      return reads === 1 ? page({ ...folder, kind: "season", invalid: true }) : page();
    }
    if (q.action === "unsubscribe") {
      writes.push(q);
      if (writes.length === 1) throw new Error("取消订阅被拒绝");
      return { state: "unknown" };
    }
  });
  await app.press("label:我的");
  await app.press("label:我的订阅");
  await app.press("label:取消订阅 音乐夹");
  await app.press("label:取消");
  expect(writes.length).toBe(0);
  await app.press("label:取消订阅 音乐夹");
  await app.press("label:确认取消订阅");
  await app.waitFor("text:取消订阅被拒绝");
  expect(reads).toBe(1);
  await app.press("label:确认取消订阅");
  await app.waitFor("label:刷新核对");
  expect(app.count("label:确认取消订阅")).toBe(0);
  await app.press("label:刷新核对");
  await app.waitFor("text:暂无订阅");
  const expected = { action: "unsubscribe", kind: "season", id: folder.id, roleRevision: 1 };
  expect(writes).toEqual([expected, expected]);
  expect(reads).toBe(2);
});

test("saved unsubscribe reloads the directory once and cannot be submitted twice while pending", async () => {
  let finish!: (value: unknown) => void;
  let reads = 0;
  let writes = 0;
  const shelf = createFavoritesSession(3, async <T,>(q: { action: string }) => {
    if (q.action === "folderDirectory") {
      reads++;
      return page() as T;
    }
    writes++;
    return new Promise<T>((resolve) => { finish = (value) => resolve(value as T); });
  }, "subscriptions");
  shelf.prepareRemoval({ ...folder, kind: "folder" });
  const pending = shelf.confirmRemoval();
  shelf.back();
  shelf.confirmRemoval();
  expect(writes).toBe(1);
  expect(shelf.removing()?.id).toBe(folder.id);
  finish({ state: "saved" });
  await pending;
  expect(shelf.removing()).toBe(null);
  expect(reads).toBe(2);
  shelf.dispose();
});

test("history groups adjacent dates across pages and preserves rows with missing timestamps", async () => {
  const first = 1700000000;
  const app = await launch((q) => {
    if (q.action === "history") return q.max === "0"
      ? { items: [{ ...entry, viewAt: first, video: { ...video, duration: 120 } }], cursor: { max: "33", viewed: "10" } }
      : { items: [{ ...episode, viewAt: first }, { ...entry, key: "archive:44", viewAt: first - 86400 },
        { ...entry, key: "archive:55", viewAt: null }], cursor: null };
  });
  await app.press("label:我的");
  await app.press("label:历史");
  await app.waitFor("text:02:00");
  await app.waitFor("id:library-archive:55");
  expect(app.count("text:" + dateLabel(first))).toBe(1);
  expect(app.count("text:" + dateLabel(first - 86400))).toBe(1);
});

test("empty library pages center their hints and keep refresh available", async () => {
  const app = await launch((q) => q.action === "downloadJobs" ? [] : page());
  await app.press("label:我的");
  await app.press("label:下载");
  const centered = async (label: string) => {
    await app.waitFor(label);
    const hint = app.layout(label)!;
    expect(hint.clipped).toBe(false);
    expect(hint.y > 350 && hint.y < 650).toBe(true);
  };
  await centered("text:从视频或剧集详情添加下载");
  await app.press("label:刷新下载");
  await app.press("id:vod-back");
  await app.press("label:我的");
  await app.press("label:收藏");
  await centered("text:暂无条目");
  await app.press("label:刷新");
});

test("wide favorite directories show privacy next to each folder and keep both edit controls visible", async () => {
  const app = await launch(q => q.action === "folderDirectory" ? page(
    { ...folder, public: false }, { ...folder, id: "12", title: "摄影", public: true },
    { ...folder, id: "13", title: "其他" },
  ) : page(), 920);
  await app.press("label:我的");
  await app.press("label:收藏");
  await app.waitFor("text:2个内容 · 私密");
  expect(app.layout("text:2个内容 · 公开")?.clipped).toBe(false);
  expect(app.count("text:2个内容")).toBe(1);
  const left = app.layout("label:编辑 音乐夹")!;
  const right = app.layout("label:编辑 摄影")!;
  expect(!left.clipped && !right.clipped && left.y === right.y && left.x < right.x).toBe(true);
});

test("folder directory appends the next page and retains it after browsing", async () => {
  const pages: number[] = [];
  const app = await launch((q) => {
    if (q.action !== "folderDirectory") return page();
    pages.push(q.page);
    return q.page === 1 ? { items: [folder], hasMore: true } : page({ ...folder, id: "12", title: "摄影" });
  });
  await app.press("label:我的");
  await app.press("label:收藏");
  await app.waitFor("label:摄影，2 项");
  await app.press("label:摄影，2 项");
  await app.press("label:收藏夹列表");
  await app.waitFor("label:摄影，2 项");
  expect(pages).toEqual([1, 2]);
});

test("downloads poll only the running transfer, then reconcile once after the worker stops", async () => {
  const mib = 1024 * 1024;
  const row = { id: "nsh-1", job: { title: "点播下载", part: "第一集" }, total: 5 * mib, bytes: mib,
    running: true, stopping: false, completed: false, error: null };
  const paused = { ...row, id: "nsh-2", job: { title: "另一项", part: "第二集" }, running: false };
  let lists = 0;
  let ticks = 0;
  const app = await launch((q) => {
    if (q.action === "downloadJobs") {
      ++lists;
      return [{ ...row }, paused];
    }
    if (q.action === "downloadProgress") {
      expect(q.id).toBe("nsh-1");
      if (++ticks < 3) return { bytes: (ticks + 1) * mib, total: row.total };
      row.running = false;
      row.completed = true;
      return Promise.resolve(null);
    }
  });
  await app.press("label:我的");
  await app.press("label:下载");
  await app.waitFor("text:下载中");
  // The host resolves each poll asynchronously. Let the reply schedule the
  // next timer before advancing the manual clock past another interval.
  await app.clock!.runFor(1000);
  await app.waitFor("text:2.0 MiB / 5.0 MiB");
  expect(app.count("text:40%")).toBe(1);
  await app.clock!.runFor(1000);
  await app.waitFor("text:3.0 MiB / 5.0 MiB");
  expect(app.count("text:1.0 MiB / 5.0 MiB")).toBe(1);
  expect(lists).toBe(1);
  await app.clock!.runFor(1000);
  await app.waitFor("label:离线播放");
  await app.clock!.runFor(5000);
  expect(ticks).toBe(3);
  expect(lists).toBe(2);
});

test("pausing and leaving downloads cancel scheduled progress reads", async () => {
  let running = true;
  const calls: string[] = [];
  const app = await launch((q) => {
    if (q.action === "downloadJobs") {
      calls.push(q.action);
      return [{ id: "nsh-1", job: { title: "下载项", part: "第一集" }, total: 0, bytes: 0, running }];
    }
    if (q.action === "pauseDownload" || q.action === "startDownload" || q.action === "downloadProgress") {
      calls.push(q.action);
      running = q.action === "startDownload";
    }
  });
  await app.press("label:我的");
  await app.press("label:下载");
  await app.press("label:暂停");
  await app.waitFor("text:已暂停");
  await app.clock!.runFor(2000);
  await app.press("label:继续下载");
  await app.waitFor("text:下载中");
  await app.press("id:vod-back");
  await app.clock!.runFor(2000);
  expect(calls).toEqual(["downloadJobs", "pauseDownload", "downloadJobs", "startDownload", "downloadJobs"]);
});

test("offline playback preserves the legacy filter and viewport without another index transfer", async () => {
  let reads = 0;
  let lists = 0;
  const entries = Array.from({ length: 50 }, (_, i) => ({
    id: `av1:${i + 1}`, title: `合集 ${i}`, part: "测试", completed: true,
  }));
  const app = await launch((q) => {
    if (q.action === "downloadJobs") { ++lists; return []; }
    if (q.action === "offlineIndex") {
      ++reads;
      return { entries: [{ title: "另一项", id: "ep33", completed: true }, ...entries], skipped: 0 };
    }
    if (q.action === "detail") return { ...detail, offline: q.input.slice(8) };
    if (q.action === "offlineMedia") return { ticket: 1 };
  });
  await app.press("label:我的");
  await app.press("label:下载");
  await app.press("label:旧版目录");
  await app.type("label:搜索下载", "合集");
  await app.scroll("text:合集 0", 1100);
  const target = "text:合集 17";
  expect(app.layout(target)?.clipped).toBe(false);
  await app.press("id:legacy-play-av1:18");
  await app.waitFor("text:正在缓冲…");
  await app.press("id:vod-back");
  expect(app.value("label:搜索下载")).toBe("合集");
  expect(app.layout(target)?.clipped).toBe(false);
  await app.press("label:我的下载");
  await app.press("label:旧版目录");
  expect(app.layout(target)?.clipped).toBe(false);
  expect(reads).toBe(1);
  expect(lists).toBe(1);
});

test("a legacy startup address restores its directory once and returns directly to that index", async () => {
  const calls: string[] = [];
  const id = "av1:77";
  const app = await open("./App.tsx", {
    width: 380, height: 850, clock: {},
    host: { params: { startVideo: `offline:${id}` }, handlers: {
      "profile.command": { revision: 1, roles: [], roleRevisions: [], preferences: {} },
      "legacy.restore": () => {
        calls.push("restore");
        return { entries: [{ id, title: "旧版视频", completed: true }], skipped: 0 };
      },
      "vod.query": (data: unknown) => {
        const { action } = data as Request;
        calls.push(action);
        if (action === "detail") return { ...detail, offline: id };
        if (action === "offlineMedia") return { ticket: 1 };
        return null;
      },
    } },
  });
  await app.waitFor("text:正在缓冲…");
  await app.press("id:vod-back");
  await app.waitFor("text:旧版视频");
  expect(calls).toEqual(["offlineIndex", "restore", "detail", "offlineMedia"]);
});

test("covered downloads defer progress reads, check the active worker on return and reuse idle rows", async () => {
  const reads: string[] = [];
  let running = true;
  const rows = Array.from({ length: 30 }, (_, i) => ({
    id: `nsh-${i + 1}`, job: { title: `下载项 ${i + 1}`, part: `第 ${i + 1} 集` }, total: 0, bytes: 0,
    running: false, stopping: false, completed: true, error: null,
  }));
  const app = await launch((q) => {
    if (q.action === "downloadJobs") {
      reads.push("list");
      return rows.map((row) => row.id === "nsh-2" ? { ...row, running, completed: false } : row);
    }
    if (q.action === "downloadProgress") {
      reads.push(q.id);
      return running ? { total: 100, bytes: 30 } : Promise.resolve(null);
    }
    if (q.action === "detail") return { ...detail, offline: q.input.slice(8) };
    if (q.action === "offlineMedia") return { ticket: 1 };
  });
  await app.press("label:我的");
  await app.press("label:下载");
  const target = "text:下载项 21";
  await app.scroll("text:下载项 1", 2500);
  expect(app.layout(target)?.clipped).toBe(false);
  let expectedReads = [...reads];
  for (const next of [true, false, false]) {
    await app.press("id:managed-play-nsh-21");
    await app.waitFor("text:正在缓冲…");
    expectedReads = [...reads];
    const wasActive = running;
    running = next;
    await app.clock!.runFor(3200);
    expect(reads).toEqual(expectedReads);
    await app.press("id:vod-back");
    expect(app.layout(target)?.clipped).toBe(false);
    if (wasActive) {
      expectedReads.push("nsh-2");
      if (!running) expectedReads.push("list");
    }
    expect(reads).toEqual(expectedReads);
  }
});

test("cinema index keeps independent category filters and returns to recommendations", async () => {
  const reads: unknown[] = [];
  const app = await launch(q => {
    if (q.action === "seasonConditions") return [{ field: "area", options: [
      { name: "所有地区", value: "-1" }, { name: "中国大陆", value: "1" },
    ] }];
    if (q.action === "seasonIndex") {
      reads.push(q);
      return page({ id: "1", title: "索引结果" });
    }
  });
  await app.press("label:影视");
  expect(app.accessibility("label:影视")?.selected).toBe(true);
  await app.press("label:影视索引");
  await app.waitFor("label:索引结果");
  await app.press("label:中国大陆");
  await app.press("label:电影");
  await app.waitFor("label:索引结果");
  expect(app.accessibility("label:所有地区")?.selected).toBe(true);
  await app.press("label:全部");
  expect(app.accessibility("label:中国大陆")?.selected).toBe(true);
  expect(reads).toEqual([
    { action: "seasonIndex", page: 1, kind: 102, filters: { area: "-1" } },
    { action: "seasonIndex", page: 1, kind: 102, filters: { area: "1" } },
    { action: "seasonIndex", page: 1, kind: 2, filters: { area: "-1" } },
  ]);
  await app.press("id:vod-back");
  await app.waitFor("label:影视索引");
});

test("timeline starts today, retries partial results and opens the selected episode", async () => {
  let reads = 0;
  const opened: string[] = [];
  const row = { id: "42", title: "动画", status: "第六集", time: "10:00", badge: "已追番", episode: "123" };
  const app = await launch((q) => {
    if (q.action === "seasonTimeline") return { partial: ++reads === 1, items: [
      { date: "12-24", weekday: 4, episodes: [] },
      { date: "12-25", today: true, episodes: [row] },
    ] };
    if (q.action === "detail") {
      opened.push(q.input);
      return detail;
    }
  });
  await app.press("label:番剧");
  await app.waitFor("label:动画");
  expect(app.accessibility("label:动画")?.description).toBe("已追番，10:00，第六集");
  await app.press("label:部分时间表加载失败，点击重试");
  await app.waitFor("label:动画");
  await app.press("label:12-24 周四");
  await app.waitFor("text:当天暂无更新");
  await app.press("label:12-25 今天");
  await app.press("label:动画");
  expect(opened).toEqual(["ep123"]);
  expect(reads).toBe(2);
});

test("season intro and discussion follow the active episode and edition", async () => {
  const subjects: unknown[] = [];
  const actions: unknown[] = [];
  const opened: string[] = [];
  const app = await launch(q => {
    if (q.action === "seasons") return page({ id: "11", title: "系列" });
    if (q.action === "detail") {
      opened.push(q.input);
      return { ...detail, aid: null, authorId: null, isSeason: true, selected: "1",
        season: { id: "11", kind: 1, score: 9.5, ratings: 200, styles: ["奇幻"],
          editions: [{ id: "11", title: "第一季" }, { id: "12", title: "第二季" }] },
        parts: [1, 2].map(n => ({ number: n, cid: String(10 + n), episodeId: String(n),
          episodeAid: String(100 + n), episodeBvid: video.bvid, title: "第" + n + "集" })) };
    }
    if (q.action === "episodeMedia") return { ticket: 1 };
    if (q.action === "videoReaction") {
      actions.push(q.aid);
      return { state: "current", snapshot: { like: false, coin: 0, favorite: false } };
    }
    if (q.action === "comments") subjects.push((q as Request & { subject: unknown }).subject);
    if (q.action === "seasonFollow") return false;
  });
  await app.press("label:番剧");
  await app.press("label:系列");
  await app.waitFor("text:9.5");
  await app.press("label:展开剧集简介");
  await app.waitFor("text:奇幻");
  await app.press("label:收起剧集简介");
  await app.press("label:评论");
  await app.press("label:简介");
  await app.press("id:vod-part-2");
  await app.press("label:评论");
  expect(subjects).toEqual([{ video: "101" }, { video: "102" }]);
  expect(actions).toEqual(["101", "102"]);
  await app.press("label:简介");
  await app.press("label:第二季");
  expect(opened).toEqual(["ss11", "ss12"]);
});

test("season catalogs and subscriptions retain independent scroll positions and invalidate only after a write", async () => {
  const reads: string[] = [];
  const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(i + 1), title: `追剧${i}`, status: "更新中", badge: "会员" }));
  let following = true;
  const app = await launch((q) => {
    if (q.action === "seasons" || q.action === "followedSeasons") {
      reads.push(`${q.action}:${q.cinema}:${q.page}`);
      if (q.action === "seasons") return page({ ...rows[0], title: q.cinema ? "影视目录" : "番剧目录" });
      if (!q.cinema) return page({ ...rows[0], title: "追番记录" });
      return following ? page(...rows) : page();
    }
    if (q.action === "detail") {
      expect(q.input).toBe("ss14");
      return { ...detail, aid: null, isSeason: true, selected: "22", season: { id: "14", kind: 2, roleRevision: 1 },
        parts: [{ cid: "66", episodeId: "22", title: "第 1 集" }] };
    }
    if (q.action === "seasonFollow") return following;
    if (q.action === "setSeasonFollow") {
      expect(q).toEqual({ action: "setSeasonFollow", id: "14", selected: false, roleRevision: 1 });
      following = false;
      return false;
    }
  });
  await app.press("label:番剧");
  expect(app.accessibility("label:番剧")?.selected).toBe(true);
  await app.waitFor("label:番剧目录");
  await app.press("label:影视");
  await app.waitFor("label:影视目录");
  await app.press("label:我的追番追剧");
  await app.waitFor("label:追剧0");
  expect(app.accessibility("label:影视")?.selected).toBe(true);
  expect(app.accessibility("label:追剧0")?.description).toBe("会员，更新中");
  const top = app.layout("label:追剧0")!.y;
  expect(app.layout("label:追剧2")!.y).toBe(top);
  const stride = app.layout("label:追剧3")!.y - top;
  expect(stride > 0).toBe(true);
  await app.scroll("label:追剧0", stride * 3 + 4);
  await app.press("label:番剧");
  await app.waitFor("label:追番记录");
  await app.press("label:影视");
  const target = "label:追剧13";
  expect(app.layout(target)?.clipped).toBe(false);
  await app.press(target);
  await app.waitFor("label:取消追剧");
  await app.press("id:vod-back");
  expect(app.layout(target)?.clipped).toBe(false);
  await app.press(target);
  await app.press("label:取消追剧");
  await app.waitFor("label:追剧");
  expect(reads).toEqual(["seasons:false:1", "followedSeasons:false:1", "seasons:true:1", "followedSeasons:true:1"]);
  await app.press("id:vod-back");
  await app.waitFor("text:暂无追更");
  await app.press("label:返回目录");
  await app.waitFor("label:影视目录");
  expect(reads.slice(4)).toEqual(["followedSeasons:true:1"]);
});

test("a covered season list defers duplicate-page backfill and retries only the failed page", async () => {
  const pages: number[] = [];
  const first = { id: "1", title: "番剧甲", status: "已完结", badge: "", cover: null };
  const last = { ...first, id: "2", title: "番剧丙" };
  const session = createSeasonSession(undefined, async (q) => {
    if (q.cinema) return { items: [last], hasMore: false };
    pages.push(q.page);
    if (q.page <= 2) return { items: [first], hasMore: true };
    if (pages.length === 3) throw new Error("第三页中断");
    return { items: [last], hasMore: false };
  });
  session.setVisible(true);
  const { list } = session.active();
  await Promise.resolve();
  const pending = list.load();
  session.select(true, false);
  await Promise.resolve();
  expect(session.active().list.items()).toEqual([last]);
  expect(pages).toEqual([1, 2]);
  session.select(false, false);
  await pending;
  expect(list.error()).toBe("第三页中断");
  await list.load();
  expect(list.items()).toEqual([first, last]);
  expect(pages).toEqual([1, 2, 3, 3]);
  session.dispose();
});

test("main and recommendation changes discard only season pages owned by that role", async () => {
  const reads: string[] = [];
  const row = { id: "1", title: "番剧甲", status: "已完结", badge: "", cover: null };
  const session = createSeasonSession(undefined, async ({ action }) => {
    reads.push(action);
    return { items: [{ ...row, title: String(reads.length) }], hasMore: false };
  });
  session.setVisible(true);
  session.select(false, true);
  const mine = session.active().list;
  session.mainChanged(true);
  await Promise.resolve();
  expect(mine.items().map((item) => item.title)).toEqual(["3"]);
  session.catalogChanged();
  await Promise.resolve();
  expect(reads).toEqual(["seasons", "followedSeasons", "followedSeasons"]);
  session.mainChanged(false);
  await Promise.resolve();
  await Promise.resolve();
  expect(session.following()).toBe(false);
  expect(mine.items()).toEqual([]);
  expect(session.active().list.items().map((item) => item.title)).toEqual(["4"]);
  session.dispose();
  session.subscriptionsChanged();
  expect(reads.length).toBe(4);
});

test("history retries an opaque cursor, stops on a cycle, and keeps the requested part after detail retry", async () => {
  const cursors: string[] = [];
  const play: string[] = [];
  let attempts = 0;
  const app = await launch((q) => {
    if (q.action === "history") {
      cursors.push(`${q.max}:${q.viewed}`);
      const first = { max: "9007199254740993", viewed: "12" };
      if (q.max === "0") return { items: [entry], cursor: first };
      if (cursors.length === 2) throw new Error("中断");
      if (q.viewed === "12") return { items: [entry], cursor: { max: "33", viewed: "10" } };
      return { items: [episode], cursor: first };
    }
    if (q.action === "detail") {
      if (++attempts === 1) throw new Error("详情中断");
      return { ...detail, aid: null };
    }
    if (q.action === "resume") play.push("wrong account");
    if (q.action === "media") { play.push(q.cid); return { ticket: 1 }; }
  });
  await app.press("label:我的");
  await app.press("label:历史");
  await app.waitFor("text:上次看到 1:00");
  await app.waitFor("text:中断");
  await app.press("label:重试");
  await app.waitFor("text:已看完");
  expect(app.count("text:第一条")).toBe(1);
  expect(app.count("label:加载更多")).toBe(0);
  await app.press("id:library-archive:33");
  await app.waitFor("text:详情中断");
  await app.press("label:重试");
  await app.waitFor("text:视频介绍");
  expect(play).toEqual(["77"]);
  await app.press("id:vod-back");
  await app.waitFor("text:已看完");
  expect(cursors).toEqual(["0:0", "9007199254740993:12", "9007199254740993:12", "33:10"]);
});

test("history search has a separate page number, draft, episode route and back step", async () => {
  const searches: Request[] = [];
  const opens: string[] = [];
  const app = await launch((q) => {
    if (q.action === "history") return { items: [entry], cursor: null };
    if (q.action === "searchHistory") {
      searches.push(q);
      if (q.page === 1) return { items: [], hasMore: true };
      if (searches.length === 2) throw new Error("第二页中断");
      return page(episode);
    }
    if (q.action === "detail") {
      opens.push(q.input);
      return { ...detail, aid: null, isSeason: true, explicitPart: true, selected: "22",
        season: { id: "55", kind: 1, roleRevision: 1 }, parts: [{ cid: "66", episodeId: "22", title: "第 1 集" }] };
    }
    if (q.action === "episodeResume" || q.action === "episodeMedia") opens.push(q.action);
  });
  await app.press("label:我的");
  await app.press("label:历史");
  await app.type("label:搜索观看历史", "  测试  ");
  await app.press("label:搜索");
  await app.waitFor("text:第二页中断");
  await app.type("label:搜索观看历史", "新词");
  const draft = app.value("label:搜索观看历史");
  await app.press("label:重试");
  await app.press("id:library-pgc:33");
  await app.waitFor("text:视频介绍");
  expect(opens).toEqual(["ep22", "episodeMedia"]);
  await app.press("id:vod-back");
  await app.waitFor("text:搜索结果 · 测试");
  expect(app.value("label:搜索观看历史")).toBe(draft);
  expect(searches).toEqual([1, 2, 2].map((page) => ({ action: "searchHistory", owner: [2, null], page, keyword: "测试" })));
  await app.press("id:vod-back");
  await app.waitFor("text:第一条");
  expect(app.value("label:搜索观看历史")).toBe("");
  await app.press("id:vod-back");
  expect(app.accessibility("label:我的")?.selected).toBe(true);
  await app.press("label:首页");
  await app.waitFor("label:推荐");
});

test("folder sort and retries freeze the submitted term, and back unwinds search and folder", async () => {
  const requests: Request[] = [];
  let attempts = 0;
  const app = await launch((q) => {
    if (q.action === "folderDirectory") return page(folder);
    if (q.action === "folder") {
      requests.push(q);
      if (!q.keyword || q.order !== "view") return page(video);
      if (q.page === 1) return { items: [video], hasMore: true };
      if (!attempts++) throw new Error("收藏翻页中断");
      return page(video, next);
    }
    if (q.action === "detail") throw new Error("进入收藏视频");
  });
  await app.press("label:我的");
  await app.press("label:收藏");
  await app.press("label:音乐夹，2 项");
  await app.type("label:搜索当前收藏夹", "演奏");
  await app.press("label:搜索");
  await app.type("label:搜索当前收藏夹", "输入中");
  const draft = app.value("label:搜索当前收藏夹");
  await app.press("label:最多播放");
  await app.waitFor("text:收藏翻页中断");
  await app.press("label:重试");
  await app.waitFor("text:第二条");
  await app.press(`id:library-${next.bvid}`);
  await app.waitFor("text:进入收藏视频");
  await app.press("id:vod-back");
  await app.waitFor("text:第二条");
  expect(app.value("label:搜索当前收藏夹")).toBe(draft);
  expect(app.count("text:第一条")).toBe(1);
  expect(requests.slice(2)).toEqual([1, 2, 2].map((page) => ({
    action: "folder", id: folder.id, keyword: "演奏", order: "view", page, roleRevision: 1,
  })));
  await app.press("id:vod-back");
  await app.waitFor("text:第一条");
  expect(requests[5].keyword).toBe("");
  expect(requests[5].order).toBe("view");
  await app.press("id:vod-back");
  await app.waitFor("label:音乐夹，2 项");
  await app.press("id:vod-back");
  expect(app.accessibility("label:我的")?.selected).toBe(true);
  await app.press("label:首页");
  await app.waitFor("label:推荐");
});

test("a confirmed membership change invalidates both the open folder boundary and directory count", async () => {
  let removed = false;
  const pages: number[] = [];
  const app = await launch((q) => {
    if (q.action === "folderDirectory") return page({ ...folder, count: removed ? 1 : 2 });
    if (q.action === "folders") return [{ ...folder, count: removed ? 1 : 2 }];
    if (q.action === "favorite") { removed = true; return [{ ...folder, selected: false }]; }
    if (q.action === "folder") { pages.push(q.page); return removed ? page(next) : page(video, next); }
    if (q.action === "detail") return detail;
    if (q.action === "media") return { ticket: 1 };
    if (q.action === "videoReaction") return { state: "current", snapshot: { favorite: true, like: false, coin: 0 } };
  });
  await app.press("label:我的");
  await app.press("label:收藏");
  await app.press("label:音乐夹，2 项");
  await app.press(`id:library-${video.bvid}`);
  await app.press("label:已收藏");
  await app.press("label:移出 音乐夹");
  await app.waitFor("text:已移出收藏夹");
  await app.press("label:关闭收藏");
  await app.press("id:vod-back");
  await app.waitFor("text:第二条");
  expect(app.count("text:第一条")).toBe(0);
  expect(pages).toEqual([1, 1]);
  await app.press("id:vod-back");
  await app.waitFor("label:音乐夹，1 项");
});

const folderInfo = { id: folder.id, title: folder.title, intro: "原简介", public: true, defaultFolder: false, count: 2 };

test("folder creation retains rejected drafts, then editing reads current metadata and protects default folders", async () => {
  const writes: unknown[] = [];
  let reads = 0;
  const app = await launch((q) => {
    if (q.action === "folderDirectory") {
      ++reads;
      return page(folder, { ...folder, id: "11", title: "默认收藏夹" });
    }
    if (q.action === "folderInfo") return q.id === "11"
      ? { ...folderInfo, id: "11", defaultFolder: true, title: "默认收藏夹" } : folderInfo;
    if (q.action === "manageFolder") {
      writes.push(q);
      if (writes.length === 1) throw new Error("名称重复");
      return { state: "saved" };
    }
  });
  await app.press("label:我的");
  await app.press("label:收藏");
  await app.press("label:新建收藏夹");
  await app.type("label:收藏夹名称", "演奏");
  await app.type("label:收藏夹简介", "钢琴");
  await app.press("label:私密");
  await app.press("label:创建");
  await app.waitFor("text:名称重复");
  expect(app.value("label:收藏夹简介")).toBe("钢琴");
  expect(reads).toBe(1);
  await app.type("label:收藏夹名称", "集");
  const title = app.value("label:收藏夹名称");
  await app.press("label:创建");
  await app.waitFor("text:已创建收藏夹");
  await app.press("label:编辑 音乐夹");
  expect(app.value("label:收藏夹简介")).toBe("原简介");
  await app.press("label:私密");
  await app.press("label:保存修改");
  await app.waitFor("text:已保存修改");
  await app.clock!.runFor(2600);
  await app.waitFor("text:我的收藏夹");
  await app.press("label:编辑 默认收藏夹");
  await app.waitFor("label:保存修改");
  expect(app.count("label:删除收藏夹")).toBe(0);
  expect(app.count("label:收藏夹名称")).toBe(0);
  await app.press("id:vod-back");
  await app.waitFor("label:编辑 默认收藏夹");
  expect(reads).toBe(3);
  expect(writes).toEqual([
    { kind: "create", draft: { title: "演奏", intro: "钢琴", public: false } },
    { kind: "create", draft: { title, intro: "钢琴", public: false } },
    { kind: "edit", original: folderInfo, draft: { title: folder.title, intro: "原简介", public: false } },
  ].map((change) => ({ action: "manageFolder", roleRevision: 1, change })));
});

test("folder deletion confirms the saved name, keeps the draft on back, and re-reads after a lost receipt", async () => {
  const writes: unknown[] = [];
  let attempts = 0;
  const app = await launch((q) => {
    if (q.action === "folderDirectory") return writes.length ? page() : page(folder);
    if (q.action === "folderInfo") {
      if (++attempts === 1) throw new Error("详情读取失败");
      return folderInfo;
    }
    if (q.action === "manageFolder") { writes.push(q); return { state: "unknown" }; }
  });
  await app.press("label:我的");
  await app.press("label:收藏");
  await app.press("label:编辑 音乐夹");
  await app.waitFor("text:详情读取失败");
  await app.press("label:重试");
  await app.type("label:收藏夹名称", "草稿");
  const draft = app.value("label:收藏夹名称");
  await app.press("label:删除收藏夹");
  await app.waitFor("text:删除「音乐夹」？");
  await app.press("id:vod-back");
  expect(app.value("label:收藏夹名称")).toBe(draft);
  await app.press("label:删除收藏夹");
  await app.press("label:确认删除");
  await app.waitFor("label:刷新核对");
  expect(app.count("label:确认删除")).toBe(0);
  await app.press("label:刷新核对");
  await app.waitFor("text:暂无条目");
  expect(app.count("text:已删除收藏夹")).toBe(0);
  expect(writes).toEqual([{ action: "manageFolder", roleRevision: 1, change: { kind: "delete", original: folderInfo } }]);
});

test("folder details cannot overwrite a replacement draft or a released route", async () => {
  const pending: Array<(value: unknown) => void> = [];
  const shelf = createFavoritesSession(3, <T,>() => new Promise<T>((resolve) => pending.push((v) => resolve(v as T))));
  const { editor } = shelf;
  pending[0](page(folder));
  const old = editor.open(folder);
  shelf.back();
  await editor.open("new");
  editor.title.set("新建");
  pending[1](folderInfo);
  await old;
  expect(editor.title()).toBe("新建");
  editor.cancel();
  const late = editor.open(folder);
  shelf.dispose();
  pending[2](folderInfo);
  await late;
  expect(editor.original()).toBe(null);
});

test("discarded history reads cannot refill a replacement search or a released session", async () => {
  const pending: Array<(value: unknown) => void> = [];
  const library = createHistorySession([2, null], <T,>() => new Promise<T>((resolve) => pending.push((v) => resolve(v as T))));
  library.submit("旧词");
  library.submit("新词");
  pending[2](page(episode));
  pending[1]({ items: [entry], hasMore: true });
  pending[0]({ items: [], cursor: { max: "33", viewed: "11" } });
  await Promise.resolve();
  expect(library.items()).toEqual([episode]);
  expect(pending.length).toBe(3);
  library.reload();
  library.dispose();
  pending[3]({ items: [], hasMore: true });
  await Promise.resolve();
  expect(pending.length).toBe(4);
});

test("history removes across search pages and invalidates the covered timeline only after success", async () => {
  const writes: unknown[] = [];
  const reads: string[] = [];
  const app = await launch((q) => {
    if (q.action === "history") {
      reads.push(q.max);
      return { items: writes.length ? [] : [entry], cursor: null };
    }
    if (q.action === "searchHistory") {
      reads.push(q.keyword + q.page);
      if (writes.length === 2) return page();
      return q.page === 1 ? { items: [{ ...entry, removable: true }], hasMore: true }
        : page({ ...episode, removable: true }, { ...entry, key: "archive:av77" });
    }
    if (q.action === "manageHistory") {
      writes.push(q);
      if (writes.length === 1) throw new Error("操作被拒绝");
      return { state: "saved" };
    }
  });
  await app.press("label:我的");
  await app.press("label:历史");
  await app.type("label:搜索观看历史", "视频");
  await app.press("label:搜索");
  await app.press("label:管理");
  expect(app.count("label:清空历史")).toBe(0);
  await app.press("label:选择 第一条");
  await app.waitFor("id:library-pgc:33");
  await app.press("id:library-pgc:33");
  await app.press("id:library-archive:av77");
  await app.waitFor("text:已选 2 条");
  await app.press("label:删除所选");
  await app.press("label:确认删除");
  await app.waitFor("text:操作被拒绝");
  await app.press("id:vod-back");
  await app.waitFor("text:已选 2 条");
  await app.press("label:删除所选");
  await app.press("label:确认删除");
  await app.waitFor("text:没有找到可播放的条目");
  expect(reads).toEqual(["0", "视频1", "视频2", "视频1"]);
  await app.press("id:vod-back");
  await app.waitFor("text:暂无条目");
  expect(reads).toEqual(["0", "视频1", "视频2", "视频1", "0"]);
  expect(writes).toEqual(Array(2).fill({ action: "manageHistory", owner: [2, null],
    change: { kind: "remove", keys: [entry.key, episode.key] } }));
});

test("history reads pause on demand, reconciles unknown results and confirms account-wide clearing", async () => {
  let statusReads = 0;
  const writes: unknown[] = [];
  const app = await launch((q) => {
    if (q.action === "history") return { items: writes.length < 3 ? [entry] : [], cursor: null };
    if (q.action === "historyStatus") return ++statusReads > 1;
    if (q.action === "manageHistory") {
      writes.push(q);
      return { state: writes.length === 1 ? "unknown" : "saved" };
    }
  });
  await app.press("label:我的");
  await app.press("label:历史");
  expect(statusReads).toBe(0);
  await app.press("label:管理");
  await app.press("label:暂停记录");
  await app.press("label:确认暂停");
  await app.waitFor("label:刷新核对");
  expect(app.count("label:确认暂停")).toBe(0);
  await app.press("label:刷新核对");
  await app.press("label:恢复记录");
  await app.press("label:确认恢复");
  await app.waitFor("label:暂停记录");
  expect(statusReads).toBe(2);
  await app.press("label:清空历史");
  await app.press("label:取消");
  expect(writes.length).toBe(2);
  await app.press("label:清空历史");
  await app.press("label:确认清空");
  await app.waitFor("text:暂无条目");
  expect(writes).toEqual([{ kind: "pause", paused: true }, { kind: "pause", paused: false }, { kind: "clear" }]
    .map((change) => ({ action: "manageHistory", owner: [2, null], change })));
});

test("history restores its position and cursor through detail and a separate search", async () => {
  const requests: string[] = [];
  const rows = Array.from({ length: 40 }, (_, i) => ({ ...entry, key: `archive:${i}` }));
  const app = await launch((q) => {
    if (q.action === "history") {
      requests.push(q.max);
      return q.max === "0" ? { items: rows, cursor: { max: "40", viewed: "1" } }
        : { items: [episode], cursor: null };
    }
    if (q.action === "detail") throw new Error("详情中断");
    if (q.action === "searchHistory") return page(episode);
  });
  const visible = (i: number) => app.layout(`id:library-archive:${i}`)?.clipped === false;
  await app.press("label:我的");
  await app.press("label:历史");
  await app.scroll("id:library-archive:0", 1500);
  await app.press("id:library-archive:16");
  await app.waitFor("text:详情中断");
  await app.press("id:vod-back");
  expect(visible(16)).toBe(true);
  await app.type("label:搜索观看历史", "测试");
  await app.press("label:搜索");
  await app.waitFor("text:已看完");
  await app.press("id:vod-back");
  expect(visible(16)).toBe(true);
  await app.scroll("id:library-archive:16", 4000);
  await app.waitFor("text:已看完");
  expect(requests).toEqual(["0", "40"]);
  await app.press("label:刷新");
  expect(visible(0)).toBe(true);
  expect(requests).toEqual(["0", "40", "0"]);
});
