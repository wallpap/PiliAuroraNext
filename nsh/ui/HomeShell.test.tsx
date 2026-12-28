import { expect, open, test } from "nsh/test";

const guest = {
  revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {},
};
const video = { bvid: "BV1Kb411W75N", title: "测试视频", author: "作者", cover: null };
const rooms = Array.from({ length: 60 }, (_, index) => ({
  id: String(index + 1), title: "房间" + index, author: "主播", cover: null,
}));
const page = (items: unknown[]) => ({ items, hasMore: false });

for (const platform of ["android", "windows"] as const) {
  test(platform + " home keeps channel sessions across search, detail and navigation", async () => {
    const reads: string[] = [];
    const app = await open("./App.tsx", {
      platform, width: platform === "android" ? 360 : 1080, height: 760, clock: {},
      host: { handlers: {
        "vod.system-bars": true,
        "vod.has-back": true,
        "profile.command": { ...guest, preferences: { themeMode: 0 } },
        "vod.query": (data: unknown) => {
          const { action, cinema } = data as { action: string; cinema?: boolean };
          if (action === "detail") throw new Error("详情加载失败");
          if (action === "liveRooms") {
            reads.push("直播");
            return page(rooms);
          }
          if (action === "seasons") {
            const title = cinema ? "影视" : "番剧";
            reads.push(title);
            return page([{ id: "42", title: title + "目录", status: "更新中", badge: "",
              cover: "https://i0.hdslb.com/bfs/test/cover.jpg" }]);
          }
          if (action === "searchBoard") return [];
          if (action === "seasonTimeline") return page([]);
          return page([video]);
        },
      } },
    });
    await app.waitFor("label:测试视频");
    const bars = app.host.posts().filter(event => event.name === "vod.system-bars");
    if (platform === "android") expect(bars.at(-1)?.data).toEqual({ dark: false, player: false });
    else expect(bars.length).toBe(0);
    const assertHome = (tab: string) => {
      expect(app.accessibility("label:首页")?.selected).toBe(true);
      expect(app.count("id:page-heading")).toBe(0);
      expect(app.layout(platform === "android" ? "id:vod-input" : "label:搜索")?.clipped).toBe(false);
      for (const name of ["直播", "推荐", "热门", "分区", "番剧", "影视"]) {
        expect(app.accessibility("label:" + name)?.selected).toBe(name === tab);
      }
    };
    for (const name of ["番剧", "影视"]) {
      await app.press("label:" + name);
      await app.waitFor("label:" + name + "目录");
      assertHome(name);
    }
    const hasBack = () => app.host.posts().filter(event => event.name === "vod.has-back").at(-1)?.data;
    expect(hasBack()).toBe(false);
    await app.longPress("label:影视目录");
    await app.waitFor("label:关闭图片");
    expect(hasBack()).toBe(true);
    await app.host.send("vod.back");
    expect(hasBack()).toBe(false);
    assertHome("影视");
    await app.press("label:直播");
    await app.waitFor("label:房间0");
    assertHome("直播");
    const columns = platform === "android" ? 2 : 4;
    const stride = app.layout("label:房间" + columns)!.y - app.layout("label:房间0")!.y;
    const target = "label:房间" + columns * 6;
    await app.scroll("label:房间0", stride * 5);
    expect(app.layout(target)?.clipped).toBe(false);
    await app.press(platform === "android" ? "id:vod-submit" : "label:搜索");
    await app.type("id:vod-input", "搜索词");
    await app.press("id:vod-submit");
    await app.waitFor("label:测试视频");
    await app.host.send("vod.back");
    await app.host.send("vod.back");
    assertHome("直播");
    await app.press(target);
    await app.waitFor("text:详情加载失败");
    await app.host.send("vod.back");
    for (const destination of ["动态", "我的"]) {
      await app.press("label:" + destination);
      await app.press("label:首页");
      assertHome("直播");
      expect(app.layout(target)?.clipped).toBe(false);
    }
    await app.press("label:影视");
    await app.waitFor("label:影视目录");
    await app.press("label:直播");
    expect(app.layout(target)?.clipped).toBe(false);
    await app.press("label:首页");
    await app.clock!.runFor(600);
    expect(app.layout("label:房间0")?.clipped).toBe(false);
    await app.scroll("label:房间0", stride * 5);
    await app.press("label:直播");
    await app.clock!.runFor(600);
    expect(app.layout("label:房间0")?.clipped).toBe(false);
    expect(reads).toEqual(["番剧", "影视", "直播"]);
    await app.press("label:首页");
    await app.waitFor("label:房间0");
    expect(reads).toEqual(["番剧", "影视", "直播", "直播"]);
  });
}

test("a role change revokes a covered season request before the channel resumes", async () => {
  let revision = 1;
  let finish!: (reply: unknown) => void;
  const reads: number[] = [];
  const app = await open("./App.tsx", {
    platform: "android", width: 360, height: 760, clock: {},
    host: { handlers: {
      "vod.system-bars": true,
      "profile.command": () => ({ ...guest, revision, roleRevisions: [0, 0, revision, 0],
        preferences: { themeMode: revision === 1 ? 0 : 1 } }),
      "vod.query": (data: unknown) => {
        const { action } = data as { action: string };
        if (action === "recommendations") return page([video]);
        if (action !== "seasons") return page([]);
        reads.push(revision);
        if (revision === 1) return new Promise(resolve => { finish = resolve; });
        return page([{ id: "2", title: "新账号影视" }]);
      },
    } },
  });
  await app.waitFor("label:测试视频");
  await app.press("label:影视");
  await app.press("label:我的");
  await app.setLifecycle("background");
  revision++;
  await app.setLifecycle("active");
  await app.clock!.runFor(100);
  expect(app.host.posts().filter(event => event.name === "vod.system-bars").at(-1)?.data)
    .toEqual({ dark: true, player: false });
  finish(page([{ id: "1", title: "旧账号影视" }]));
  await app.clock!.runFor(100);
  expect(reads).toEqual([1]);
  await app.press("label:首页");
  await app.waitFor("label:新账号影视");
  expect(app.count("label:旧账号影视")).toBe(0);
  expect(reads).toEqual([1, 2]);
});
