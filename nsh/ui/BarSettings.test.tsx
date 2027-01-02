import { expect, open, test } from "nsh/test";
import { navigationLayout } from "./Navigation";

function shell(preferences: Record<string, unknown>, width = 360, failFirst = false) {
  const reads: string[] = [];
  const writes: unknown[] = [];
  const status = { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences };
  const launch = () => open("./App.tsx", {
    platform: "android", width, height: 740,
    host: { handlers: {
      "vod.has-back": true,
      "profile.command": (data: unknown) => {
        const q = data as { action: string; key: string; revision: number; preferences: object };
        if (q.action === "setPreferences" || q.action === "resetBarOrder") {
          writes.push(data);
          if (failFirst && writes.length === 1) throw new Error("导航暂时无法保存");
          if (q.revision !== status.revision) throw new Error("设置已更新");
          if (q.action === "resetBarOrder") delete preferences[q.key];
          else Object.assign(preferences, q.preferences);
          status.revision++;
        }
        return status;
      },
      "vod.query": (data: unknown) => {
        const { action } = data as { action: string };
        reads.push(action);
        if (action === "liveRooms") return { items: [{ id: "42", title: "直播间", author: "主播", cover: null }], hasMore: false };
        return { items: [{ bvid: "BV1Kb411W75N", title: "测试视频", author: "作者", cover: null }], hasMore: false };
      },
    } },
  });
  return { launch, reads, writes };
}

test("navigation order ignores stale indices, defaults empty bars and selects the configured start when visible", () => {
  const layout = navigationLayout({ tabBarSort: [5, 5, -1, 1, 4], navBarSort: [2, 1, 1, 9] });
  expect(layout.home.map(item => item.id)).toEqual(["cinema", "recommendations", "bangumi"]);
  expect(layout.channel).toBe("recommendations");
  expect(layout.tabs.map(item => item.id)).toEqual(["mine", "dynamics"]);
  expect(layout.initial).toBe("mine");
  expect(navigationLayout({ tabBarSort: [], navBarSort: [] })).toEqual(navigationLayout());
});

test("search edits both bars with drag and keyboard alternatives, retries and keeps the live shell until restart", async () => {
  const { launch, writes } = shell({}, 360, true);
  const app = await launch();
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "排序");
  await app.press("label:首页标签页");
  await app.waitFor("text:首页标签页编辑");
  await app.press("label:推荐");
  await app.drag("label:拖动排序 热门", { y: -112 });
  expect(app.layout("label:热门")!.y < app.layout("label:直播")!.y).toBe(true);
  await app.press("label:保存");
  await app.waitFor("text:导航暂时无法保存");
  expect(app.accessibility("label:推荐")?.checked).toBe("false");
  await app.press("label:保存");
  await app.waitFor("text:保存成功，下次启动时生效");
  await app.host.send("vod.back");
  await app.press("label:Navbar编辑");
  await app.press("label:上移 我的");
  await app.press("label:动态");
  await app.press("label:保存");
  await app.host.send("vod.back");
  await app.host.send("vod.back");
  await app.host.send("vod.back");
  await app.press("label:首页");
  expect(app.accessibility("label:推荐")?.selected).toBe(true);
  expect(app.count("label:动态")).toBe(1);
  const save = { action: "setPreferences", revision: 1, preferences: { tabBarSort: [2, 0, 3, 4, 5] } };
  expect(writes).toEqual([save, save, { action: "setPreferences", revision: 2, preferences: { navBarSort: [0, 2] } }]);
  const restart = await launch();
  await restart.waitFor("label:测试视频");
  expect(restart.count("label:推荐")).toBe(0);
  expect(restart.count("label:动态")).toBe(0);
  expect(restart.accessibility("label:热门")?.selected).toBe(true);
  await restart.drag("label:测试视频", { x: -120 });
  await restart.waitFor("label:直播间");
});

test("navigation uses first visible destination for back, and honors direct exit without skipping nested settings", async () => {
  const { launch, reads } = shell({ navBarSort: [2, 0, 1], defaultHomePage: 1, tabBarSort: [0, 4], enableMYBar: false });
  const app = await launch();
  const back = () => app.host.posts().filter(event => event.name === "vod.has-back").at(-1)?.data;
  expect(app.layout("id:home-bar")!.height).toBe(56);
  expect(app.accessibility("label:动态")?.selected).toBe(true);
  expect(back()).toBe(true);
  await app.host.send("vod.back");
  expect(app.accessibility("label:我的")?.selected).toBe(true);
  expect(back()).toBe(false);
  await app.press("label:首页");
  await app.waitFor("label:直播间");
  expect(reads.includes("recommendations")).toBe(false);
  await app.host.send("vod.back");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "返回时直接退出");
  await app.press("label:返回时直接退出");
  expect(back()).toBe(true);
  await app.host.send("vod.back");
  await app.host.send("vod.back");
  await app.press("label:首页");
  expect(back()).toBe(false);
});

test("a single destination keeps an escape to the editor and reset clears only the selected order", async () => {
  const { launch, writes } = shell({ navBarSort: [1], tabBarSort: [0] });
  const app = await launch();
  expect(app.count("id:home-bar")).toBe(0);
  await app.press("label:搜索");
  await app.waitFor("id:vod-input");
  await app.host.send("vod.back");
  expect(app.count("id:vod-input")).toBe(0);
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "Navbar编辑");
  await app.press("label:Navbar编辑");
  expect(app.accessibility("label:动态")?.checked).toBe("true");
  expect(app.accessibility("label:我的")?.checked).toBe("false");
  await app.press("label:重置");
  await app.waitFor("text:重置成功，下次启动时生效");
  expect(writes).toEqual([{ action: "resetBarOrder", revision: 1, key: "navBarSort" }]);
  const restart = await launch();
  await restart.waitFor("label:直播间");
  expect(restart.count("id:home-bar")).toBe(1);
  expect(restart.count("label:推荐")).toBe(0);
});

test("the side rail and floating bar share the saved order and preserve the selected destination across resize", async () => {
  const { launch, writes } = shell({ navBarSort: [1, 0], floatingNavBar: true, enableMYBar: false, optTabletNav: false });
  const app = await launch();
  await app.waitFor("label:测试视频");
  expect(app.layout("id:home-bar")!.height).toBe(64);
  expect(app.layout("id:home-bar")!.width).toBe(172);
  expect(app.layout("label:动态")!.x < app.layout("label:首页")!.x).toBe(true);
  await app.setViewport(1080, 740);
  expect(app.layout("id:home-rail")!.width).toBe(80);
  expect(app.layout("label:动态")!.y < app.layout("label:首页")!.y).toBe(true);
  expect(app.accessibility("label:首页")?.selected).toBe(true);
  await app.press("label:设置");
  await app.press("label:设置分类 外观设置");
  await app.press("label:改用侧边栏");
  await app.press("label:动态");
  expect(writes).toEqual([
    { action: "setPreferences", revision: 1, preferences: { useSideBar: true } },
    { action: "setPreferences", revision: 2, preferences: { defaultHomePage: 1 } },
  ]);
  const restart = await launch();
  expect(restart.layout("id:home-rail")!.width).toBe(80);
  expect(restart.accessibility("label:动态")?.selected).toBe(true);
  await restart.press("label:设置");
  await restart.waitFor("label:搜索设置");
});
