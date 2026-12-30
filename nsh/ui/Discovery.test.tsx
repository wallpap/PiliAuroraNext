import { expect, open, test } from "nsh/test";
import { createAuthorChecks, createDiscoveryList } from "./DiscoveryList";
import { createNumberedList } from "./FilteredList";
import { createLiveSession } from "./Live";

const video = { bvid: "BV1Kb411W75N", title: "普通视频", author: "作者", cover: null };
const collab = { ...video, bvid: "BV1Kb411W75M", title: "合作视频", checkAuthors: 8 };
const last = { ...video, bvid: "BV1Kb411W75L", title: "最后一条" };
const profile = {
  revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [8, 0, 0, 0], preferences: {},
};

test("phone role picker cancels drafts and commits quick or detailed switches in one revision", async () => {
  const edits: unknown[] = [];
  const other = "9007199254740999";
  const app = await open("./App.tsx", {
    width: 320, height: 640,
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; roles: (string | null)[] };
        if (q.action === "assignRoles") edits.push(q);
        return { ...profile, accounts: ["1", other], roles: q.roles ?? ["1", "1", "1", "1"],
          revision: edits.length + 1, roleRevisions: [edits.length, 1, 1, 1] };
      },
      "vod.query": () => ({ items: [video], hasMore: false }),
    } },
  });
  await app.waitFor("label:普通视频");
  await app.press("label:我的");
  await app.press("label:切换账号");
  await app.press("label:匿名");
  await app.host.send("vod.back");
  expect(app.count("label:确认切换")).toBe(0);
  expect(edits).toEqual([]);
  await app.press("label:切换账号");
  expect(app.layout("label:UID " + other)?.clipped).toBe(false);
  await app.press("label:UID " + other);
  await app.press("label:确认切换");
  await app.waitFor("label:我的空间 UID " + other);
  await app.press("label:切换账号");
  await app.press("label:详细");
  await app.press("label:视频取流");
  await app.press("label:UID 1");
  await app.press("label:确认切换");
  expect(edits).toEqual([
    { action: "assignRoles", revision: 1, roles: [other, other, other, other] },
    { action: "assignRoles", revision: 2, roles: [other, other, other, "1"] },
  ]);
});

test("phone incognito keeps failed promotion temporary and isolates searches until exit", async () => {
  const changes: string[] = [];
  const searches: unknown[] = [];
  const records: string[] = [];
  let revision = 1;
  let mode = "off";
  const app = await open("./App.tsx", {
    width: 320, height: 720,
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; mode: string; revision: number; operation: string; keyword: string };
        if (q.action === "searchHistory") {
          if (q.operation === "record") records.push(q.keyword);
          return records;
        }
        if (q.action === "setIncognito") {
          changes.push(q.mode + ":" + q.revision);
          if (changes.length === 2) throw new Error("disk full");
          mode = q.mode;
          revision++;
        }
        return { ...profile, revision, incognito: mode !== "off", temporaryIncognito: mode === "temporary",
          roles: ["1", mode === "off" ? "1" : null, "1", "1"], roleRevisions: [8, revision, revision, 1] };
      },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; privateRevision?: number; keyword: string };
        if (q.action === "search") searches.push([q.keyword, q.privateRevision ?? null]);
        return { items: [video], hasMore: false };
      },
    } },
  });
  await app.waitFor("label:普通视频");
  await app.press("label:我的");
  await app.press("label:进入无痕模式");
  expect(app.layout("label:保存为永久")?.clipped).toBe(false);
  await app.press("label:保存为永久");
  await app.waitFor("text:无痕模式切换失败，请重试");
  expect(app.count("text:临时无痕")).toBe(1);
  await app.press("label:保存为永久");
  await app.waitFor("text:永久无痕");
  await app.press("label:首页");
  await app.type("id:vod-input", "私人词");
  await app.press("id:vod-submit");
  await app.waitFor("label:普通视频");
  expect(records).toEqual([]);
  await app.press("id:vod-back");
  await app.type("id:vod-input", "私人草稿");
  await app.press("label:我的");
  await app.press("label:退出无痕");
  await app.press("label:首页");
  expect(app.value("id:vod-input")).toBe("");
  await app.type("id:vod-input", "普通词");
  await app.press("id:vod-submit");
  expect(records).toEqual(["普通词"]);
  expect(searches).toEqual([["私人词", 3], ["普通词", null]]);
  expect(changes).toEqual(["temporary:1", "permanent:2", "permanent:2", "off:3"]);
});

test("video card shortcuts use the selected entry and close before home on Android back", async () => {
  const aid = "9007199254740993";
  const writes: unknown[] = [];
  const app = await open("./App.tsx", { width: 320, height: 680, platform: "android", host: { handlers: {
    "profile.command": profile,
    "vod.query": (data: unknown) => {
      const q = data as { action: string };
      if (q.action === "manageWatchLater") { writes.push(data); return { state: "saved" }; }
      return { items: [{ ...video, aid, authorId: "123" }], hasMore: false };
    },
  } } });
  await app.waitFor("label:普通视频");
  expect(app.layout("label:更多操作 · 普通视频")?.clipped).toBe(false);
  await app.longPress("label:普通视频");
  await app.press("label:复制 BV 号");
  expect(app.clipboard()).toBe(video.bvid);
  await app.press("label:复制链接");
  expect(app.clipboard()).toBe(`https://www.bilibili.com/video/${video.bvid}`);
  await app.press("label:加入稍后再看");
  await app.waitFor("label:已加入稍后再看");
  expect(app.enabled("label:已加入稍后再看")).toBe(false);
  expect(writes).toEqual([{ action: "manageWatchLater", roleRevision: 8, change: { kind: "add", aid } }]);
  await app.host.send("vod.back");
  expect(app.count("id:video-sheet")).toBe(0);
  await app.press("label:热门");
  await app.press("label:更多操作 · 普通视频");
  expect(app.count("label:访问 UP 主空间")).toBe(1);
  await app.press("label:关闭视频操作");
  expect(app.count("label:普通视频")).toBe(1);
});

test("home fits six distinct channels and a usable UID field on narrow phones and desktop", async () => {
  const app = await open("./App.tsx", {
    width: 320, height: 480, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": () => ({ items: [video], hasMore: false }),
    } },
  });
  await app.waitFor("label:普通视频");
  for (const width of [320, 360, 390, 759, 760, 1080]) {
    await app.setViewport(width, 480);
    let right = 0;
    for (const label of ["直播", "推荐", "热门", "分区", "番剧", "影视"]) {
      const button = app.layout("label:" + label)!;
      expect(button.clipped).toBe(false);
      expect(button.x >= right).toBe(true);
      right = button.x + button.width;
    }
    expect(app.accessibility("label:推荐")?.selected).toBe(true);
    if (width >= 760) continue;
    await app.type("id:vod-input", "123456789");
    expect(app.layout("id:vod-input")!.width >= 48).toBe(true);
    expect(app.layout("label:打开 UID 123456789 的空间")?.clipped).toBe(false);
    await app.press("label:清除搜索输入");
  }
});

test("swiping channels keeps the home frame and search returns to the embedded feed", async () => {
  let liveReads = 0;
  const app = await open("./App.tsx", {
    width: 390, height: 740,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const { action } = data as { action: string };
        if (action === "liveRooms") {
          liveReads++;
          return { items: [{ id: "42", title: "房间", author: "主播", cover: null }], hasMore: false };
        }
        return { items: action === "followedLiveRooms" ? [] : [video], hasMore: false };
      },
    } },
  });
  await app.waitFor("label:普通视频");
  await app.drag("label:普通视频", { x: 130 });
  await app.waitFor("label:房间");
  expect(app.accessibility("label:直播")?.selected).toBe(true);
  expect(app.count("id:home-bar")).toBe(1);
  await app.type("id:vod-input", "测试");
  await app.press("id:vod-submit");
  await app.waitFor("label:普通视频");
  await app.press("id:vod-back");
  await app.waitFor("label:房间");
  expect(liveReads).toBe(1);
  await app.press("label:推荐");
  await app.waitFor("label:普通视频");
});

test("home search keeps the first character through focus, full ranking and return to the channel", async () => {
  const app = await open("./App.tsx", {
    width: 320, height: 480,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => (data as { action: string }).action === "searchBoard"
        ? [{ title: "榜单词", keyword: "榜单词" }] : { items: [video], hasMore: false },
    } },
  });
  await app.waitFor("label:普通视频");
  await app.press("label:热门");
  await app.type("id:vod-input", "i");
  expect(app.value("id:vod-input")).toBe("i");
  await app.type("id:vod-input", "Phone");
  expect(app.value("id:vod-input")).toBe("iPhone");
  await app.press("label:清除搜索输入");
  await app.press("id:vod-submit");
  await app.waitFor("label:完整榜单");
  await app.press("label:完整榜单");
  expect(app.count("id:vod-input")).toBe(0);
  await app.press("id:vod-back");
  await app.type("id:vod-input", "测试");
  expect(app.value("id:vod-input")).toBe("测试");
  await app.press("id:vod-back");
  expect(app.accessibility("label:热门")?.selected).toBe(true);
});

test("home adapts from the personal menu to a rail without reloading or losing the search draft", async () => {
  let reads = 0;
  const app = await open("./App.tsx", {
    width: 320, height: 640,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        if ((data as { action: string }).action === "recommendations") {
          reads++;
          return { items: [video], hasMore: false };
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.waitFor("label:普通视频");
  await app.type("id:vod-input", "草稿");
  expect(app.layout("label:我的")?.clipped).toBe(false);
  expect(app.layout("id:avatar-open")!.y).toBe(app.layout("id:vod-submit")!.y);
  expect(app.layout("label:消息")!.y).toBe(app.layout("id:vod-submit")!.y);
  expect(app.layout("label:直播")!.height).toBe(42);
  expect(app.layout("id:home-bar")!.height).toBe(80);
  expect(app.layout("label:首页")!.y).toBe(app.layout("label:动态")!.y);
  expect(app.accessibility("label:首页")?.selected).toBe(true);
  await app.press("label:我的");
  await app.waitFor("label:稍后再看");
  expect(app.count("id:page-heading")).toBe(0);
  expect(app.accessibility("label:我的")?.selected).toBe(true);
  await app.press("label:动态");
  expect(app.accessibility("label:动态")?.selected).toBe(true);
  expect(app.count("id:page-heading")).toBe(0);
  await app.press("label:首页");
  await app.setViewport(760, 800);
  await app.waitFor("id:home-rail");
  expect(app.count("id:home-bar")).toBe(0);
  expect(app.count("id:avatar-open")).toBe(1);
  expect(app.layout("id:avatar-open")!.y).toBe(app.layout("id:vod-submit")!.y);
  expect(app.layout("id:vod-input")?.clipped).toBe(false);
  expect(app.layout("label:收藏")?.clipped).toBe(false);
  expect(app.value("id:vod-input")).toBe("草稿");
  expect(reads).toBe(1);
  await app.press("id:vod-submit");
  expect(app.count("id:home-rail")).toBe(0);
  expect(app.count("id:profile-open")).toBe(0);
  expect(app.count("id:avatar-open")).toBe(0);
  expect(app.count("id:page-heading")).toBe(0);
  expect(app.layout("id:vod-back")!.y).toBe(app.layout("id:vod-submit")!.y);
  await app.press("id:vod-back");
  await app.waitFor("label:普通视频");
  expect(reads).toBe(1);
});

test("filters cooperation before opening a card and preserves the server rank", async () => {
  const calls: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 400, height: 850,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const request = data as Record<string, unknown>;
        if (request.action === "ranking") return { items: [collab, { ...video, position: 4 }], hasMore: false };
        if (request.action === "checkAuthors") {
          calls.push(request);
          return true;
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:分区");
  await app.waitFor("label:第 4 名 普通视频");
  expect(app.count("text:4")).toBe(1);
  expect(app.count(`id:vod-card-${collab.bvid}`)).toBe(0);
  expect(app.count("text:正在核对合作作者…")).toBe(0);
  expect(calls).toEqual([{ action: "checkAuthors", bvid: collab.bvid, roleRevision: 8 }]);
});

test("replaces the grid placeholder with an accessible card after a passing check", async () => {
  const app = await open("./App.tsx", {
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const request = data as Record<string, unknown>;
        if (request.action === "checkAuthors") return false;
        return { items: [collab], hasMore: false };
      },
    } },
  });
  await app.waitFor("label:合作视频");
  expect(app.count("text:正在核对合作作者…")).toBe(0);
  await app.type("id:vod-input", "合作");
  await app.press("id:vod-submit");
  await app.waitFor("text:合作视频");
  expect(app.count("text:正在核对合作作者…")).toBe(0);
});

test("popular waits for author verification before continuing a short page and retries the same cursor", async () => {
  const pages: number[] = [];
  let checks = 0;
  const app = await open("./App.tsx", {
    width: 400, height: 850,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const { action, page } = data as { action: string; page: number };
        if (action === "checkAuthors") {
          if (++checks === 1) throw new Error("作者核验中断");
          return true;
        }
        if (action !== "popular") return { items: [], hasMore: false };
        pages.push(page);
        if (page === 1) return { items: [video], hasMore: true };
        if (page === 2) return { items: [video, collab], hasMore: true };
        return { items: [last], hasMore: false };
      },
    } },
  });
  await app.press("label:热门");
  await app.waitFor("text:作者核验中断");
  expect(pages).toEqual([1, 2]);
  expect(app.count("text:合作视频")).toBe(0);
  await app.press("label:重试");
  await app.waitFor("text:最后一条");
  expect(pages).toEqual([1, 2, 2, 3]);
  expect(checks).toBe(2);
  expect(app.count("text:普通视频")).toBe(1);
  expect(app.count("text:合作视频")).toBe(0);
});

test("cards and rows keep real zero plays, omit unknown stats and announce the exact view count", async () => {
  const app = await open("./App.tsx", {
    width: 400, height: 800,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const { action } = data as { action: string };
        if (action === "ranking") return { items: [{ ...video, views: 123456789, danmaku: 99999999, duration: 61 }], hasMore: false };
        if (action === "popular") return { items: [video], hasMore: false };
        return { items: [{ ...video, views: 0, danmaku: 0, duration: 3723 },
          { ...last, badge: "已关注", views: 12001, danmaku: 1234567 }], hasMore: false };
      },
    } },
  });
  await app.waitFor("text:1:02:03");
  expect(app.count("text:0")).toBe(2);
  expect(app.count("text:1.2万")).toBe(1);
  expect(app.count("text:123万")).toBe(1);
  expect(app.count("text:已关注")).toBe(1);
  expect(app.accessibility("label:普通视频")?.description).toBe("作者，0 次播放，0 条弹幕，时长 1:02:03");
  expect(app.accessibility("label:最后一条")?.description).toBe("已关注，作者，12001 次播放，1234567 条弹幕");
  await app.press("label:热门");
  await app.waitFor("text:普通视频");
  expect(app.count("text:0")).toBe(0);
  expect(app.count("text:已关注")).toBe(0);
  expect(app.count("text:1:02:03")).toBe(0);
  await app.press("label:分区");
  await app.waitFor("text:1.2亿");
  expect(app.count("text:9999万")).toBe(1);
  expect(app.count("text:01:01")).toBe(1);
  expect(app.accessibility("label:第 1 名 普通视频")?.description).toBe("作者，123456789 次播放，99999999 条弹幕，时长 1:01");
});

test("ranking restores category readers across resize and reselection", async () => {
  const categories: number[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 680,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const { category } = data as { category?: number };
        if (category !== undefined) categories.push(category);
        return { items: [category === 1005 ? { ...last, position: 100 } : video], hasMore: false };
      },
    } },
  });
  await app.press("label:分区");
  await app.waitFor("label:第 1 名 普通视频");
  expect(app.accessibility("label:全站")?.selected).toBe(true);
  await app.press("label:动画");
  await app.waitFor("label:第 100 名 最后一条");
  expect(app.count("text:100")).toBe(1);
  expect(app.count("text:普通视频")).toBe(0);
  expect(app.accessibility("label:全站")?.selected).toBe(false);
  expect(app.accessibility("label:动画")?.selected).toBe(true);
  const y = (label: string) => app.layout(`label:${label}`)!.y;
  expect(y("全站") < y("动画")).toBe(true);
  await app.setViewport(480, 680);
  expect(y("全站") < y("动画")).toBe(true);
  expect(app.layout("label:动画")!.x < app.layout("label:第 100 名 最后一条")!.x).toBe(true);
  expect(app.accessibility("label:动画")?.selected).toBe(true);
  await app.press("label:全站");
  await app.waitFor("label:第 1 名 普通视频");
  expect(app.count("text:100")).toBe(0);
  await app.press("label:全站");
  expect(categories).toEqual([0, 1005]);
});

test("season rankings use separate cached readers, open the episode and keep the poster preview on its tab", async () => {
  const ranks: number[] = [];
  const details: string[] = [];
  const app = await open("./App.tsx", { width: 320, height: 720, platform: "android", clock: {}, host: { handlers: {
    "profile.command": profile,
    "vod.query": (data: unknown) => {
      const q = data as { action: string; kind: number; input: string };
      if (q.action === "detail") {
        details.push(q.input);
        throw new Error("详情暂不可用");
      }
      if (q.action !== "seasonRanking") return { items: [video], hasMore: false };
      ranks.push(q.kind);
      return { hasMore: false, items: [{ id: "ep" + q.kind, title: "剧集" + q.kind, position: 2,
        cover: "https://i0.hdslb.com/bfs/archive/poster.jpg", status: "更新至第 5 话", views: 123456789, follow: 0 }] };
    },
  } } });
  await app.press("label:分区");
  await app.press("label:番剧榜");
  const first = "label:第 2 名 剧集1";
  await app.waitFor(first);
  expect(app.accessibility(first)?.description).toBe("更新至第 5 话，123456789 次播放，0 人关注");
  expect(app.count("label:更多操作 · 剧集1")).toBe(0);
  expect(app.layout(first)).toMatchObject({ height: 110, clipped: false });
  expect(app.layout("text:1.2亿")?.clipped).toBe(false);
  expect(app.layout("text:0")?.clipped).toBe(false);
  await app.longPress(first);
  await app.waitFor("id:gallery-image");
  await app.host.send("vod.back");
  await app.waitFor(first);
  expect(details).toEqual([]);
  await app.press(first);
  await app.waitFor("text:详情暂不可用");
  expect(details).toEqual(["ep1"]);
  await app.host.send("vod.back");
  await app.waitFor(first);
  expect(app.accessibility("label:番剧榜")?.selected).toBe(true);
  await app.press("label:国创");
  await app.waitFor("label:第 2 名 剧集4");
  await app.press("label:全站");
  await app.waitFor("label:第 1 名 普通视频");
  await app.press("label:番剧榜");
  await app.waitFor(first);
  await app.scroll("id:ranking-tabs", 1000);
  for (const [tab, kind] of [["记录", 3], ["电影", 2], ["剧集", 5], ["综艺", 7]] as const) {
    await app.press("label:" + tab);
    await app.clock!.runFor(400);
    await app.waitFor("label:第 2 名 剧集" + kind);
  }
  await app.setViewport(640, 320);
  expect(app.layout("label:综艺")?.clipped).toBe(false);
  await app.press("label:推荐");
  await app.press("label:分区");
  expect(app.layout("label:综艺")?.clipped).toBe(false);
  expect(ranks).toEqual([1, 4, 3, 2, 5, 7]);
});

test("pauses empty-page backfill in the background and retries only the failed search page", async () => {
  const pages: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 420, height: 760, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const request = data as Record<string, unknown>;
        if (request.action !== "search") return { items: [], hasMore: false };
        pages.push(request.page);
        if (pages.length === 6) throw new Error("补页失败");
        if (request.page === 6) return { items: [last], hasMore: false };
        return { items: [], hasMore: true };
      },
    } },
  });
  await app.type("id:vod-input", "搜索内容");
  await app.press("id:vod-submit");
  await app.waitFor("text:正在加载搜索结果…");
  expect(pages).toEqual([1, 2, 3, 4, 5]);
  await app.setLifecycle("background");
  await app.clock!.runFor(1000);
  expect(pages).toEqual([1, 2, 3, 4, 5]);
  await app.setLifecycle("active");
  await app.waitFor("text:补页失败");
  await app.press("label:重试");
  await app.waitFor("text:最后一条");
  expect(pages).toEqual([1, 2, 3, 4, 5, 6, 6]);
});

test("live rooms skip filtered and duplicate pages, then retry from the failed page", async () => {
  const pages: number[] = [];
  const first = { id: "42", title: "第一间", author: "主播", cover: null };
  const app = await open("./App.tsx", {
    width: 420, height: 850, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const { action, page } = data as { action: string; page: number };
        if (action !== "liveRooms") return { items: [], hasMore: false };
        pages.push(page);
        if (page === 8 && pages.length === 8) throw new Error("直播补页失败");
        if (page === 8) return { items: [{ ...first, id: "43", title: "第二间" }], hasMore: false };
        return { items: page % 2 ? [] : [first, first], hasMore: true };
      },
    } },
  });
  await app.press("label:直播");
  await app.waitFor("label:第一间");
  expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7]);
  await app.clock!.runFor(300);
  await app.waitFor("text:直播补页失败");
  expect(app.count("label:第一间")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("label:第二间");
  expect(pages.slice(-2)).toEqual([8, 8]);
  expect(app.count("label:加载更多")).toBe(0);
  const beforeRefresh = pages.length;
  await app.press("label:刷新推荐");
  await app.waitFor("label:第一间");
  expect(pages.slice(beforeRefresh)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(app.count("label:第二间")).toBe(0);
});

test("bounds empty live pages and resumes from the next unread page on retry", async () => {
  const pages: number[] = [];
  const app = await open("./App.tsx", {
    width: 380, height: 820, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const { action, page } = data as { action: string; page: number };
        if (action !== "liveRooms") return { items: [], hasMore: false };
        pages.push(page);
        if (page === 11) return { items: [{ id: "42", title: "新直播", author: "主播", cover: null }], hasMore: false };
        return { items: [], hasMore: true };
      },
    } },
  });
  await app.press("label:直播");
  expect(pages).toEqual([1, 2, 3, 4, 5]);
  await app.clock!.runFor(300);
  await app.waitFor("text:连续多页没有新增内容，请重试");
  await app.clock!.runFor(2500);
  expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  await app.press("label:重试");
  await app.waitFor("label:新直播");
  expect(pages.slice(10)).toEqual([11]);
});

test("reconciles the main role before resuming a suspended followed-room read", async () => {
  const pages: unknown[] = [];
  let changeAccount = false;
  let first!: (data: unknown) => void;
  let status!: (data: unknown) => void;
  const app = await open("./App.tsx", {
    width: 380, height: 820, clock: {},
    host: { handlers: {
      "profile.command": () => changeAccount ? new Promise(resolve => { status = resolve; }) : profile,
      "vod.query": (data: unknown) => {
        const q = data as Record<string, unknown>;
        if (q.action !== "followedLiveRooms") return { items: [], hasMore: false };
        pages.push([q.roleRevision, q.page]);
        if (pages.length === 1) return new Promise(resolve => { first = resolve; });
        return { items: [{ id: "42", title: "新账号关注的主播", author: "主播", cover: null }], hasMore: false };
      },
    } },
  });
  await app.press("label:直播");
  await app.press("label:关注直播");
  await app.setLifecycle("background");
  first({ items: [], hasMore: true });
  await app.clock!.runFor(500);
  changeAccount = true;
  await app.setLifecycle("active");
  await app.clock!.runFor(500);
  expect(pages).toEqual([[8, 1]]);
  status({ ...profile, revision: 2, accounts: ["1", "2"], roles: ["2", null, null, null], roleRevisions: [9, 0, 0, 0] });
  await app.waitFor("label:新账号关注的主播");
  expect(pages).toEqual([[8, 1], [9, 1]]);
});

test("followed rooms are independent of recommendations and stop at the distinct live count", async () => {
  const pages: number[] = [];
  const first = { id: "42", title: "直播甲", author: "主播甲", cover: null, area: "音乐", watched: "2万人看过" };
  let recommendations = 0;
  const app = await open("./App.tsx", {
    width: 380, height: 820, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; page: number; input: string };
        if (q.action === "liveRooms") {
          ++recommendations;
          throw new Error("推荐暂不可用");
        }
        if (q.action === "detail") throw new Error(q.input);
        if (q.action !== "followedLiveRooms") return { items: [], hasMore: false };
        expect(q).toEqual({ action: "followedLiveRooms", roleRevision: 8, page: q.page });
        pages.push(q.page);
        if (q.page === 1) return { items: [], itemCount: 2, hasMore: true };
        if (q.page === 2) return { items: [first, first], hasMore: true };
        if (pages.length === 3) throw new Error("关注翻页失败");
        return { items: [first, { ...first, id: "9007199254740993", title: "直播乙" }], hasMore: true };
      },
    } },
  });
  await app.press("label:直播");
  await app.waitFor("text:推荐暂不可用");
  expect(pages).toEqual([1, 2]);
  await app.press("label:关注直播");
  await app.waitFor("text:关注翻页失败");
  expect(app.accessibility("label:关注直播")?.selected).toBe(true);
  expect(app.accessibility("label:直播甲")?.description).toBe("主播甲，音乐，2万人看过");
  expect(app.count("text:2万人看过")).toBe(1);
  await app.press("label:重试");
  await app.waitFor("label:直播乙");
  await app.waitFor("text:2 人正在直播");
  expect(app.count("label:直播甲")).toBe(1);
  expect(app.count("label:加载更多")).toBe(0);
  await app.press("label:直播乙");
  await app.waitFor("text:live9007199254740993");
  await app.press("id:vod-back");
  await app.press("label:返回推荐");
  await app.waitFor("text:推荐暂不可用");
  await app.press("label:关注直播");
  await app.waitFor("label:直播乙");
  expect(pages).toEqual([1, 2, 3, 3]);
  expect(recommendations).toBe(1);
});

test("followed live rooms reject old accounts and defer reloads behind details", async () => {
  const revisions: number[] = [];
  const room = { id: "42", title: "房间", author: "主播", cover: null };
  const session = createLiveSession(undefined, async (q) => {
    if (q.action === "liveRooms") return { items: [room], hasMore: false };
    revisions.push(q.roleRevision);
    if (q.roleRevision === 8) return { items: [room], itemCount: 1, hasMore: true };
    return { items: [], itemCount: 0, hasMore: true };
  });
  session.setVisible(true);
  session.select(true);
  expect(session.following()).toBe(false);
  session.mainChanged(8);
  session.select(true);
  const mine = session.active().list;
  session.mainChanged(9);
  await Promise.resolve();
  expect(mine.items()).toEqual([]);
  expect(mine.itemCount()).toBe(0);
  expect(mine.more()).toBe(false);
  session.setVisible(false);
  session.followingChanged();
  await Promise.resolve();
  expect(revisions).toEqual([8, 9]);
  session.setVisible(true);
  await Promise.resolve();
  expect(revisions).toEqual([8, 9, 9]);
  session.mainChanged(undefined);
  expect(session.following()).toBe(false);
  expect(session.active().list.items()).toEqual([room]);
  session.dispose();
  session.followingChanged();
  await Promise.resolve();
  expect(revisions).toEqual([8, 9, 9]);
});

test("live room back restores the input and viewport and continues from the next page", async () => {
  const pages: number[] = [];
  const rooms = Array.from({ length: 40 }, (_, i) => ({ id: `${i + 1}`, title: `房间${i}`, author: "主播", cover: null }));
  const app = await open("./App.tsx", {
    width: 380, height: 820, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const { action, page } = data as { action: string; page: number };
        if (action === "detail") throw new Error("直播间暂不可用");
        if (action !== "liveRooms") return { items: [], hasMore: false };
        pages.push(page);
        return page === 1 ? { items: rooms, hasMore: true } : { items: [{ ...rooms[0], id: "99", title: "最后一间" }], hasMore: false };
      },
    } },
  });
  await app.press("label:直播");
  await app.press("label:直播搜索");
  await app.type("label:直播间链接或房间号", "123");
  const top = app.layout("label:房间0")!.y;
  expect(app.layout("label:房间1")!.y).toBe(top);
  const stride = app.layout("label:房间2")!.y - top;
  expect(stride > 0).toBe(true);
  await app.scroll("label:房间0", stride * 7 + 4);
  await app.press("label:房间16");
  await app.waitFor("text:直播间暂不可用");
  await app.press("id:vod-back");
  expect(app.layout("label:房间16")?.clipped).toBe(false);
  expect(app.value("label:直播间链接或房间号")).toBe("123");
  expect(pages).toEqual([1, 1]);
  await app.scroll("label:房间16", 3600);
  await app.waitFor("label:最后一间");
  expect(pages).toEqual([1, 1, 2]);
});

test("shows ordinary cards immediately, resolves in place and backfills pages with no growth", async () => {
  let reply!: (blocked: boolean) => void;
  const checks = createAuthorChecks(() => new Promise<boolean>((resolve) => { reply = resolve; }));
  const list = createDiscoveryList(checks);
  const pages: number[] = [];
  const loading = list.load(async (page) => {
    pages.push(page);
    if (page === 1) return { items: [collab, video, video], hasMore: true };
    if (page === 2) return { items: [video, { ...collab, bvid: "BV1Kb411W75Q" }], hasMore: true };
    return { items: [last], hasMore: false };
  });
  await Promise.resolve();
  expect(list.items()).toEqual([collab, video]);
  expect(list.loading()).toBe(true);
  reply(false);
  await loading;
  expect(list.items()[0].checkAuthors).toBe(undefined);
  const loadingMore = list.load();
  await Promise.resolve();
  reply(true);
  await loadingMore;
  expect(list.items().map((item) => item.title)).toEqual(["合作视频", "普通视频", "最后一条"]);
  expect(pages).toEqual([1, 2, 3]);
  expect(list.more()).toBe(false);
});

test("shares two slots, joins the same lookup and drops a queued owner on disposal", async () => {
  const running: string[] = [];
  const replies: Array<(blocked: boolean) => void> = [];
  const checks = createAuthorChecks((bvid) => {
    running.push(bvid);
    return new Promise<boolean>((resolve) => replies.push(resolve));
  });
  const feed = createDiscoveryList(checks);
  const related = createDiscoveryList(checks);
  const loading = feed.load(async () => ({ items: [collab, { ...video, checkAuthors: 8 }], hasMore: false }));
  const pending = related.load(async () => ({ items: [collab, { ...last, checkAuthors: 8 }], hasMore: false }));
  await Promise.resolve();
  expect(running).toEqual([collab.bvid, video.bvid]);
  related.dispose();
  replies[0](true);
  replies[1](false);
  await Promise.all([loading, pending]);
  expect(running).toEqual([collab.bvid, video.bvid]);
  expect(feed.items().map((item) => item.bvid)).toEqual([video.bvid]);
});

test("a new generation never uses a late blacklist decision from the previous filter", async () => {
  const replies: Array<(blocked: boolean) => void> = [];
  const checks = createAuthorChecks(() => new Promise<boolean>((resolve) => replies.push(resolve)));
  const list = createDiscoveryList(checks);
  const read = async () => ({ items: [collab], hasMore: false });
  const old = list.load(read);
  await Promise.resolve();
  checks.invalidate();
  const fresh = list.load(read);
  await Promise.resolve();
  expect(replies.length).toBe(2);
  replies[1](true);
  await fresh;
  replies[0](false);
  await old;
  expect(list.items()).toEqual([]);
});

test("a failed author check cannot expose the video or advance the cursor", async () => {
  let attempts = 0;
  const pages: number[] = [];
  const checks = createAuthorChecks(async () => {
    if (++attempts === 1) throw new Error("补查中断");
    return false;
  });
  const list = createDiscoveryList(checks);
  await list.load(async (page) => {
    pages.push(page);
    return { items: [video, collab], hasMore: false };
  });
  expect(list.items()).toEqual([video]);
  expect(list.error()).toBe("补查中断");
  await list.load();
  expect(list.items().map((item) => item.bvid)).toEqual([video.bvid, collab.bvid]);
  expect(pages).toEqual([1, 1]);
});

test("long lists index only new pages, defer hidden backfill and discard failed provisional keys", async () => {
  let keys = 0;
  let fail = true;
  const pages: number[] = [];
  const list = createNumberedList<number>((id) => { ++keys; return String(id); }, {
    pending: (id) => id === 2000,
    resolve: async (id) => {
      if (fail) throw new Error("重试");
      return id + 1;
    },
  });
  const first = Array.from({ length: 1000 }, (_, i) => i);
  await list.load(async (page) => {
    pages.push(page);
    if (page === 1) return { items: first, hasMore: true };
    if (page === 2) return { items: [999], hasMore: true };
    return { items: [0, 1000, 2000], hasMore: false };
  });
  keys = 0;
  const loading = list.load();
  list.setVisible(false);
  await Promise.resolve();
  expect(pages).toEqual([1, 2]);
  list.setVisible(true);
  await loading;
  expect(list.error()).toBe("重试");
  expect(list.items().slice(-2)).toEqual([999, 1000]);
  fail = false;
  await list.load();
  expect(list.items().slice(-3)).toEqual([999, 1000, 2001]);
  expect(pages).toEqual([1, 2, 3, 3]);
  expect(keys < 20).toBe(true);
});
