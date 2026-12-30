import { expect, open, test } from "nsh/test";

test("combined and video searches resize their grids and keep highlights above the first row", async () => {
  const items = Array.from({ length: 30 }, (_, index) => ({
    bvid: "item-" + index, title: "搜索视频" + index, cover: null, author: "作者" + index,
    views: index === 0 ? 99_990_000 : index, danmaku: index === 0 ? 88_880_000 : index,
  }));
  const app = await open("./App.tsx", {
    width: 1080, height: 760, clock: {}, reducedMotion: true,
    host: { handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [0, 0, 0, 0], preferences: {} },
      "vod.query": (request: unknown) => {
        const q = request as { action: string; target?: { kind: string } };
        if (q.action !== "search") return { items: [], hasMore: false };
        return { items, hasMore: false, activities: q.target?.kind === "all"
          ? [{ id: "1", title: "搜索活动", description: "", cover: null, live: true }] : [] };
      },
    } },
  });
  await app.press("label:搜索");
  await app.type("id:vod-input", "搜索词");
  await app.press("id:vod-submit");
  await app.waitFor("label:搜索活动");
  const card = (index: number) => app.layout("id:vod-card-item-" + index)!;
  const header = app.layout("label:搜索活动")!;
  expect(header.width > card(0).width * 2).toBe(true);
  expect(header.y + header.height <= card(0).y).toBe(true);
  expect(card(2).y).toBe(card(0).y);
  expect(card(3).y - card(0).y).toBe(112);
  await app.drag("label:搜索视频0", { x: -120 });
  expect(app.accessibility("label:视频")?.selected).toBe(true);
  await app.waitFor("label:搜索视频0");
  expect(app.count("label:搜索活动")).toBe(0);
  expect(card(2).y).toBe(card(0).y);
  await app.setViewport(800, 760);
  expect(card(1).y).toBe(card(0).y);
  expect(card(2).y - card(0).y).toBe(112);
  await app.setViewport(481, 700);
  expect(card(1).y).toBe(card(0).y);
  const lastStat = app.layout("text:8888万")!;
  expect(lastStat.x + lastStat.width <= app.layout("label:更多操作 · 搜索视频0")!.x).toBe(true);
  await app.setViewport(480, 700);
  expect(card(1).y - card(0).y).toBe(112);
  await app.setViewport(320, 700);
  expect(card(1).y - card(0).y).toBe(112);
  expect(app.layout("text:作者0")!.y < app.layout("text:9999万")!.y).toBe(true);
  const count = app.layout("text:8888万")!;
  const menu = app.layout("label:更多操作 · 搜索视频0")!;
  expect(menu).toMatchObject({ width: 44, height: 44, clipped: false });
  expect(count.x + count.width <= menu.x).toBe(true);
  await app.press("label:更多操作 · 搜索视频0");
  await app.press("label:关闭视频操作");
  const top = card(0).y;
  await app.scroll("id:vod-card-item-0", 12 * 112);
  expect(card(12).y).toBe(top);
  await app.setViewport(1080, 700);
  expect(card(12).y).toBe(top);
  await app.setViewport(320, 700);
  expect(card(12).y).toBe(top);
  await app.press("label:综合");
  expect(app.layout("label:搜索活动")?.clipped).toBe(false);
  await app.press("label:视频");
  expect(Math.abs(card(12).y - top) <= 2).toBe(true);
  await app.press("label:视频");
  expect(card(0).y).toBe(top);
});

test("search retry and empty state span the grid, then a collaboration resolves in its own cell", async () => {
  let attempts = 0;
  let resolveCheck!: (blocked: boolean) => void;
  const app = await open("./App.tsx", {
    width: 1080, height: 700, clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [0, 0, 0, 0], preferences: {} },
      "vod.query": (request: unknown) => {
        const q = request as { action: string; target?: { kind: string } };
        if (q.action === "checkAuthors") return new Promise<boolean>(resolve => { resolveCheck = resolve; });
        if (q.action === "search") {
          if (++attempts === 1) throw new Error("首屏失败");
          if (!q.target) return { hasMore: false, items: [
            { bvid: "collab", title: "合作视频", author: "甲", cover: null, checkAuthors: 8,
              published: Math.floor(Date.now() / 1000) - 90 * 60, badge: "联合投稿",
              titleList: [{ text: "合作", isEm: true }, { text: "视频", isEm: false }] },
            { bvid: "ordinary", title: "普通视频", author: "乙", cover: null },
          ] };
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:搜索");
  await app.type("id:vod-input", "合作");
  await app.press("id:vod-submit");
  await app.waitFor("text:首屏失败");
  const retry = app.layout("label:重试")!;
  expect(retry.x + retry.width / 2).toBe(540);
  await app.press("label:重试");
  await app.waitFor("text:没有找到搜索结果");
  const empty = app.layout("text:没有找到搜索结果")!;
  expect(Math.abs(empty.x + empty.width / 2 - 540) <= 0.5).toBe(true);
  await app.press("label:视频");
  await app.waitFor("text:正在核对合作作者…");
  expect(app.count("label:合作视频")).toBe(0);
  const ordinary = app.layout("label:普通视频")!;
  resolveCheck(false);
  await app.waitFor("label:合作视频");
  expect(app.count("text:合作视频")).toBe(1);
  expect(app.layout("text:联合投稿")!.x < app.layout("text:1小时前  甲")!.x).toBe(true);
  expect(app.layout("label:合作视频")?.y).toBe(ordinary.y);
  expect(app.layout("label:普通视频")).toEqual(ordinary);
  await app.setViewport(412, 732);
  const tabs = app.layout("id:search-tabs")!;
  expect(tabs).toMatchObject({ x: 12, height: 46 });
  expect(app.layout("label:排序")).toMatchObject({ x: 12, y: tabs.y + 46, width: 96, height: 48 });
  expect(app.layout("label:筛选")).toMatchObject({ x: 352, y: tabs.y + 46, width: 48, height: 48 });
  expect(app.layout("label:仅匹配标题")).toMatchObject({ x: 244, y: tabs.y + 46, width: 104 });
  await app.press("id:search-edit-query");
  expect(app.count("id:search-tabs")).toBe(0);
  expect(app.value("id:vod-input")).toBe("合作");
  await app.type("id:vod-input", "视频");
  expect(app.value("id:vod-input")).toBe("合作视频");
});
