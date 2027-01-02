import { expect, open, test } from "nsh/test";

const id = "MA1a2B3";
const url = "https://music.bilibili.com/h5/music-detail?music_id=" + id;
const oid = "9007199254740993";
const bvid = "BV1Kb411W75N";
const song = { id, title: "晨光", artists: [], badges: [], trend: [], liked: false, likes: 8, oid: null };
const row = { author: "观众", vote: "none", ownUid: null, pinned: false, likes: 0 };
const video = { title: "相关视频", bvid, author: "创作者", cover: null, cid: "22" };
type Query = { action: string; id: string; input: string; roleRevision: number | null; root: string | null; cid: string };
async function start(options: {
  guest?: boolean; video?: boolean; wide?: boolean; input?: "search" | "scan"; search?: (item: unknown) => boolean;
  info?: (q: Query) => unknown; wish?: () => unknown; videos?: (q: Query) => unknown; tags?: (q: Query) => unknown;
} = {}) {
  const requests: Query[] = [];
  let revision = 9, recommend = 5, ticket = 0;
  const app = await open("./App.tsx", {
    platform: options.wide ? "windows" : "android", width: options.wide ? 1140 : 320, height: 820, clock: {},
    host: { params: options.input ? {} : { startVideo: options.video ? bvid : url }, handlers: {
      "qr.scan": () => url,
      "music.search": (data: unknown) => options.search?.(data) ?? false,
      "profile.command": () => ({ revision: revision + recommend, accounts: options.guest ? [] : ["1", "2"],
        roles: options.guest ? [null, null, null, null] : ["1", null, "2", null],
        roleRevisions: [revision, 0, recommend, 0], preferences: {} }),
      "vod.query": (data: unknown) => {
        const q = data as Query;
        requests.push(q);
        switch (q.action) {
          case "detail": return q.input === url ? { music: id } : { video, aid: "63", selected: "11", explicitPart: true,
            parts: [{ cid: "11", number: 1, title: "第一节" }, { cid: "22", number: 2, title: "第二节" }] };
          case "musicTags": return options.tags?.(q) ?? [{ id, name: "发现晨光" }];
          case "musicDetail": return options.info?.(q) ?? song;
          case "musicWish": return options.wish?.() ?? { state: "applied" };
          case "musicVideos": return options.videos?.(q) ?? [video];
          case "comments": return { items: q.root ? [{ ...row, id: "8", message: "回复观众", replies: 0 }]
            : [{ ...row, id: "7", message: "讨论内容", replies: 1 }], count: 1, offset: null, hasMore: false };
          case "creator": return { name: "创作者", fans: 0, following: false, blocked: false };
          case "media": return { ticket: ++ticket, quality: 64, qualities: [64] };
          case "related": return [];
          case "videoReaction": return { state: "current", snapshot: { like: false, coin: 0, favorite: false } };
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  if (options.input === "scan") {
    await app.waitFor("label:扫一扫");
    await app.press("label:扫一扫");
  } else if (options.input === "search") {
    await app.type("id:vod-input", url);
    await app.submit("id:vod-input");
  }
  const change = async (role: "main" | "recommend") => {
    await app.setLifecycle("background");
    if (role === "main") revision++;
    else recommend++;
    await app.setLifecycle("active");
  };
  return { app, change, calls: (action: string) => requests.filter(q => q.action === action) };
}

test("music links from search retry a sparse guest card and keep dates and sharing usable at 320px", async () => {
  let reads = 0;
  const { app, calls } = await start({ input: "search", guest: true, info: () => {
    if (!reads++) throw new Error("暂时离线");
    return { ...song, artists: [{}], trend: [1, 2, 9].map((day, i) =>
      ({ date: new Date(2026, 3, day, 12).getTime() / 1000, heat: [10, 40, 20][i] })) };
  } });
  await app.waitFor("text:暂时离线");
  await app.press("label:重试音乐详情");
  await app.waitFor("text:晨光");
  expect(app.count("text:未知创作者")).toBe(1);
  expect(calls("musicDetail")[1]).toEqual({ action: "musicDetail", id, roleRevision: null });
  expect(calls("comments")).toEqual([]);
  expect(app.count("label:评论内容")).toBe(0);
  expect(app.count("text:近3日热度趋势")).toBe(1);
  expect(app.layout("text:04-01")!.x < app.layout("text:04-02")!.x).toBe(true);
  expect(app.layout("text:04-02")!.x < app.layout("text:04-09")!.x).toBe(true);
  expect(app.layout("label:查看使用稿件")!.clipped).toBe(false);
  await app.press("label:复制链接");
  expect(app.clipboard()).toBe(url);
  await app.press("label:搜索歌曲");
  expect(app.clipboard()).toBe("晨光");
  await app.press("label:音乐点赞");
  expect(app.count("text:请先登录")).toBe(1);
  expect(calls("musicWish")).toEqual([]);
});

test("a scanned music link opens the song directly and returns to the Android home page", async () => {
  const { app, calls } = await start({ input: "scan", guest: true });
  await app.waitFor("text:晨光");
  expect(calls("detail")).toEqual([{ action: "detail", input: url }]);
  expect(calls("musicDetail")).toEqual([{ action: "musicDetail", id, roleRevision: null }]);
  expect(calls("media")).toEqual([]);
  await app.host.send("vod.back");
  await app.waitFor("label:扫一扫");
  expect(app.count("text:晨光")).toBe(0);
});

test("an incoming music link replaces a video and Android search shares only title, original artist and album", async () => {
  const searches: unknown[] = [];
  const { app } = await start({ video: true, search: item => !!searches.push(item),
    info: () => ({ ...song, album: "专辑甲", original: "作者甲" }) });
  await app.waitFor("label:展开视频简介");
  await app.host.send("vod.open", url);
  await app.waitFor("text:晨光");
  await app.press("label:搜索歌曲");
  expect(searches).toEqual([{ title: "晨光", artist: "作者甲", album: "专辑甲" }]);
  expect(app.count("text:已复制歌名")).toBe(0);
  await app.longPress("label:搜索歌曲");
  expect(app.clipboard()).toBe("晨光");
});

test("music wish waits for confirmation, handles rejection and requires a fresh read after an unknown result", async () => {
  let finish!: (value: unknown) => void;
  let writes = 0, reads = 0;
  const { app, calls } = await start({ wish: () => {
    if (++writes === 1) return new Promise(resolve => { finish = resolve; });
    if (writes === 2) return { state: "rejected", message: "未能取消" };
    return { state: "unknown" };
  }, info: () => {
    if (++reads === 2) throw new Error("刷新失败");
    return song;
  } });
  await app.waitFor("text:晨光");
  await app.press("label:音乐点赞");
  expect(app.enabled("label:音乐点赞")).toBe(false);
  expect(app.enabled("label:刷新音乐详情")).toBe(false);
  finish({ state: "applied" });
  await app.waitFor("text:已点赞 9");
  await app.press("label:取消音乐点赞");
  await app.waitFor("text:未能取消");
  expect(app.count("text:已点赞 9")).toBe(1);
  await app.press("label:取消音乐点赞");
  await app.waitFor("text:点赞结果待确认，请刷新音乐详情后核对");
  expect(app.enabled("label:取消音乐点赞")).toBe(false);
  await app.press("label:刷新音乐详情");
  await app.waitFor("text:刷新失败");
  expect(app.enabled("label:取消音乐点赞")).toBe(false);
  await app.press("label:重试音乐详情");
  await app.waitFor("text:点赞 8");
  expect(app.enabled("label:音乐点赞")).toBe(true);
  expect(calls("musicWish")).toEqual([true, false, false].map(active => ({ action: "musicWish", id, active, roleRevision: 9 })));
});

test("music discussion keeps drafts through an MV, a thread and a refresh but resets on a different oid", async () => {
  let target = oid;
  const { app, calls } = await start({ info: () => ({ ...song, oid: target, mv: { address: bvid, cid: "22" } }) });
  await app.waitFor("text:讨论内容");
  expect(calls("comments")[0]).toMatchObject({ subject: { music: oid }, roleRevision: 9 });
  await app.press("label:撰写评论");
  await app.type("label:评论内容", "草稿");
  await app.press("label:收起编辑器");
  await app.press("label:1 条回复");
  await app.waitFor("text:回复观众");
  expect(app.count("text:晨光")).toBe(0);
  await app.press("id:vod-back");
  await app.press("label:看MV");
  await app.waitFor("text:相关视频");
  expect(calls("media")[0].cid).toBe("22");
  await app.press("id:vod-back");
  await app.waitFor("text:晨光");
  await app.press("label:撰写评论");
  expect(app.value("label:评论内容")).toBe("草稿");
  await app.press("label:收起编辑器");
  await app.press("label:刷新音乐详情");
  await app.press("label:撰写评论");
  expect(app.value("label:评论内容")).toBe("草稿");
  await app.press("label:收起编辑器");
  target = "37";
  await app.press("label:刷新音乐详情");
  await app.waitFor("text:讨论内容");
  expect(calls("comments").at(-1)).toMatchObject({ subject: { music: target } });
  await app.press("label:撰写评论");
  expect(app.value("label:评论内容")).toBe("");
});

test("music discussion and wish receipts are isolated across same-UID credential changes", async () => {
  let finish!: (value: unknown) => void;
  const { app, change } = await start({ wide: true, info: q => ({ ...song, oid, title: "曲目" + q.roleRevision }),
    wish: () => new Promise(resolve => { finish = resolve; }) });
  await app.waitFor("text:讨论内容");
  expect(app.layout("id:comment-list")!.x > app.layout("text:曲目9")!.x).toBe(true);
  await app.type("label:评论内容", "旧草稿");
  await app.press("label:音乐点赞");
  await change("main");
  await app.waitFor("text:曲目10");
  finish({ state: "applied" });
  await app.clock!.runFor(20);
  expect(app.count("text:已点赞 9")).toBe(0);
  expect(app.value("label:评论内容")).toBe("");
  expect(app.enabled("label:音乐点赞")).toBe(true);
});

test("music recommendations discard late rows on their own account change and return to the same list", async () => {
  let finish!: (value: unknown) => void;
  let reads = 0;
  const { app, calls, change } = await start({ videos: () => {
    if (++reads === 1) return new Promise(resolve => { finish = resolve; });
    if (reads === 2) throw new Error("稿件加载失败");
    return [video];
  } });
  await app.waitFor("text:晨光");
  await app.press("label:查看使用稿件");
  await change("recommend");
  await app.waitFor("text:稿件加载失败");
  await app.press("label:重试关联稿件");
  await app.waitFor("label:相关视频");
  finish([{ ...video, title: "旧推荐" }]);
  await app.clock!.runFor(20);
  expect(app.count("text:旧推荐")).toBe(0);
  expect(calls("musicVideos")).toEqual([5, 6, 6].map(recommendRevision => ({ action: "musicVideos", id, recommendRevision })));
  await app.press("label:相关视频");
  await app.waitFor("label:展开视频简介");
  expect(calls("media")[0].cid).toBe("22");
  await app.press("id:vod-back");
  await app.waitFor("label:相关视频");
  expect(calls("musicVideos").length).toBe(3);
  await app.press("id:vod-back");
  await app.waitFor("text:晨光");
  expect(calls("musicDetail").length).toBe(1);
});

test("reopening the same BGM from a related video returns to the song and keeps its draft", async () => {
  const { app, calls } = await start({ info: () => ({ ...song, oid }) });
  await app.waitFor("text:讨论内容");
  await app.press("label:撰写评论");
  await app.type("label:评论内容", "未发评论");
  await app.press("label:收起编辑器");
  await app.press("label:查看使用稿件");
  await app.waitFor("label:相关视频");
  await app.press("label:相关视频");
  await app.waitFor("label:展开视频简介");
  await app.press("label:展开视频简介");
  await app.waitFor("label:查看音乐 发现晨光");
  await app.press("label:查看音乐 发现晨光");
  expect(app.count("text:晨光")).toBe(1);
  await app.press("label:撰写评论");
  expect(app.value("label:评论内容")).toBe("未发评论");
  await app.press("label:收起编辑器");
  expect(calls("musicDetail").length).toBe(1);
  await app.press("id:vod-back");
  expect(app.count("label:展开视频简介")).toBe(0);
  expect(app.count("text:晨光")).toBe(0);
});

test("a late music detail after same-UID sign-in cannot open a stale comment target", async () => {
  let finish!: (value: unknown) => void;
  const { app, calls, change } = await start({ info: q => q.roleRevision === 9
    ? new Promise(resolve => { finish = resolve; }) : song });
  await app.waitFor("text:正在加载音乐详情…");
  await change("main");
  await app.waitFor("text:晨光");
  finish({ ...song, title: "旧资料", oid });
  await app.clock!.runFor(20);
  expect(calls("comments")).toEqual([]);
  expect(app.count("text:旧资料")).toBe(0);
});

test("BGM tags follow the active part, ignore a late response and return to that part", async () => {
  let finish!: (value: unknown) => void;
  const { app, calls } = await start({ video: true, tags: q => q.cid === "11"
    ? new Promise(resolve => { finish = resolve; }) : [{ id, name: "发现晨光" }] });
  await app.waitFor("label:展开视频简介");
  expect(calls("musicTags")).toEqual([]);
  await app.press("label:展开视频简介");
  expect(calls("musicTags")).toEqual([{ action: "musicTags", bvid, cid: "11", roleRevision: 9 }]);
  await app.press("id:vod-part-2");
  await app.waitFor("label:查看音乐 发现晨光");
  finish([{ id: "MA2", name: "过期标签" }]);
  await app.clock!.runFor(20);
  expect(app.count("label:查看音乐 过期标签")).toBe(0);
  expect(calls("musicTags")[1].cid).toBe("22");
  await app.press("label:查看音乐 发现晨光");
  await app.waitFor("text:晨光");
  await app.press("id:vod-back");
  await app.waitFor("label:展开视频简介");
  expect(calls("media").map(q => q.cid)).toEqual(["11", "22", "22"]);
  await app.press("id:vod-back");
  expect(app.count("text:晨光")).toBe(0);
});

test("leaving a BGM after a main account change does not reopen the previous account's video", async () => {
  const { app, change, calls } = await start({ video: true, info: q => ({ ...song, title: "曲目" + q.roleRevision }) });
  await app.waitFor("label:展开视频简介");
  await app.press("label:展开视频简介");
  await app.waitFor("label:查看音乐 发现晨光");
  await app.press("label:查看音乐 发现晨光");
  await app.waitFor("text:曲目9");
  await change("main");
  await app.waitFor("text:曲目10");
  await app.press("id:vod-back");
  expect(app.count("text:曲目10")).toBe(0);
  expect(calls("detail").length).toBe(1);
  expect(calls("media").length).toBe(1);
});
