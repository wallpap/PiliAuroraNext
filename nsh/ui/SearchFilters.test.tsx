import { expect, open, test } from "nsh/test";
import { defaults, searchParameters } from "./SearchFilters";

test("custom publication bounds include the full local day and reject invalid calendar dates", () => {
  const now = new Date(2024, 1, 29, 10);
  const query = (begin: string, end: string) => searchParameters({ ...defaults, range: { begin, end } }, now);
  expect(query("2009-06-26", "2024-02-29")).toEqual({
    order: "totalrank", titleOnly: false, duration: 0, tids: 0,
    pubBegin: new Date(2009, 5, 26).getTime() / 1000,
    pubEnd: new Date(2024, 2, 1).getTime() / 1000 - 1,
  });
  expect(query("2024-02-29", "2024-02-29")).toEqual(searchParameters({ ...defaults, days: 1 }, now));
  expect(() => query("2023-02-29", "2024-02-29")).toThrow("有效日期");
  expect(() => query("2009-06-25", "2024-02-29")).toThrow("日期须在");
  expect(() => query("2024-02-29", "2024-03-01")).toThrow("日期须在");
  expect(() => query("2024-02-29", "2024-02-28")).toThrow("不能晚于");
});

test("video sheet applies chips immediately and closes the calendar before dismissing", async () => {
  let loads = 0;
  const app = await open("./App.tsx", {
    width: 320, height: 360,
    host: { handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        if ((data as { action: string }).action === "search") loads++;
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.type("id:vod-input", "草稿");
  await app.press("id:vod-submit");
  await app.press("label:筛选");
  await app.press("label:最近半年");
  expect(app.count("id:search-filter-sheet")).toBe(0);
  expect(loads).toBe(2);
  await app.press("label:筛选");
  expect(app.count("label:应用筛选")).toBe(0);
  expect(app.count("label:取消筛选")).toBe(0);
  expect(app.accessibility("label:最近半年")?.selected).toBe(true);
  await app.press("label:选择开始日期");
  expect(app.layout("label:上一页")?.clipped).toBe(false);
  await app.keyboard.press("escape");
  expect(app.count("label:上一页")).toBe(0);
  expect(app.count("id:search-filter-sheet")).toBe(1);
  await app.press("label:选择结束日期");
  await app.host.send("vod.back");
  expect(app.count("label:上一页")).toBe(0);
  expect(app.count("id:search-filter-sheet")).toBe(1);
  await app.host.send("vod.back");
  expect(app.count("id:search-filter-sheet")).toBe(0);
  await app.setViewport(412, 732);
  await app.press("label:筛选");
  const sheet = app.layout("id:search-filter-sheet")!;
  const period = app.layout("label:不限")!;
  expect(period).toMatchObject({ x: 16, width: 50, height: 30, y: sheet.y + 63 });
  expect(app.layout("label:最近一天")).toMatchObject({ x: 74, width: 78, height: 30, y: period.y });
  expect(app.layout("label:选择开始日期")?.y).toBe(period.y + 38);
  expect(app.layout("label:60分钟+")?.y).toBe(app.layout("label:30-60分钟")!.y + 38);
  const zone = app.layout("label:全部")!;
  expect(app.layout("label:舞蹈")?.y).toBe(zone.y);
  expect(app.layout("label:游戏")).toMatchObject({ x: 16, y: zone.y + 38 });
  expect(app.layout("label:电视")!.y + 30).toBe(sheet.y + sheet.height - 100);
  await app.host.send("vod.back");
  await app.setViewport(1280, 800);
  await app.press("label:筛选");
  expect(app.accessibility("label:不限")?.selected).toBe(false);
  expect(app.layout("id:search-filter-sheet")!.width).toBe(640);
  await app.press("label:科技");
  expect(app.count("id:search-filter-sheet")).toBe(0);
  await app.press("label:筛选");
  expect(app.accessibility("label:科技")?.selected).toBe(true);
  await app.keyboard.press("escape");
  expect(app.count("id:search-filter-sheet")).toBe(0);
  await app.press("label:筛选");
  await app.press("id:search-filter-backdrop", { position: { x: 20, y: 24 } });
  expect(app.count("id:search-filter-sheet")).toBe(0);
  await app.press("label:筛选");
  await app.drag("id:search-filter-drag", { y: 96 });
  expect(app.count("id:search-filter-sheet")).toBe(0);
  expect(app.accessibility("label:综合")?.selected).toBe(true);
  expect(loads).toBe(3);
});

test("phone date pickers constrain each other and preserve the filter draft across presets", async () => {
  const requests: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 740, clock: { time: new Date(2024, 1, 29, 12) },
    host: { handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; filters?: unknown };
        if (q.action === "search") requests.push(q.filters);
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.type("id:vod-input", "日期测试");
  await app.press("id:vod-submit");
  await app.press("label:排序");
  await app.press("label:新发布");
  await app.press("label:筛选");
  expect(app.count("label:自定义")).toBe(0);
  expect(app.count("text:2024-02-01")).toBe(1);
  const first = app.layout("label:选择开始日期")!;
  const last = app.layout("label:选择结束日期")!;
  expect(Math.abs(first.width - last.width)).toBeLessThanOrEqual(1);
  expect(first.x).toBe(16);
  expect(last.x + last.width).toBe(304);
  await app.press("label:选择开始日期");
  expect(app.layout("label:2024-02-29")?.clipped).toBe(false);
  expect(app.accessibility("label:2024-03-01")?.disabled).toBe(true);
  await app.press("label:2024-02-28");
  expect(app.count("label:上一页")).toBe(0);
  expect(app.count("id:search-filter-sheet")).toBe(1);
  expect(requests[2]).toEqual({ order: "pubdate", titleOnly: false, duration: 0, tids: 0,
    pubBegin: new Date(2024, 1, 28).getTime() / 1000, pubEnd: new Date(2024, 2, 1).getTime() / 1000 - 1 });
  await app.press("label:选择结束日期");
  expect(app.accessibility("label:2024-02-27")?.disabled).toBe(true);
  await app.press("label:2024-02-28");
  expect(requests[3]).toEqual({ order: "pubdate", titleOnly: false, duration: 0, tids: 0,
    pubBegin: new Date(2024, 1, 28).getTime() / 1000, pubEnd: new Date(2024, 1, 29).getTime() / 1000 - 1 });
  await app.press("label:选择开始日期");
  expect(app.accessibility("label:2024-02-29")?.disabled).toBe(true);
  await app.keyboard.press("escape");
  await app.press("label:最近一周");
  await app.press("label:筛选");
  expect(app.count("text:2024-02-28")).toBe(2);
  expect(app.accessibility("label:最近一周")?.selected).toBe(true);
  await app.host.send("vod.back");
  await app.press("label:排序");
  await app.press("label:重置筛选");
  expect(requests.length).toBe(6);
  expect(requests[5]).toBe(undefined);
  await app.press("label:筛选");
  expect(app.count("text:2024-02-01")).toBe(1);
});

test("both calendar dialogs fit narrow and short viewports and dismiss without changing dates", async () => {
  const app = await open("./App.tsx", {
    width: 320, height: 480, clock: { time: new Date(2024, 2, 31, 12) },
    host: { handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} },
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
  await app.type("id:vod-input", "iPhone");
  await app.press("id:vod-submit");
  await app.press("label:视频");
  await app.press("label:筛选");
  for (const [width, height] of [[320, 480], [360, 640], [412, 732], [640, 320]]) {
    await app.setViewport(width, height);
    for (const side of ["选择开始日期", "选择结束日期"]) {
      await app.press("label:" + side);
      const dialog = app.layout("id:search-calendar")!;
      expect(Math.abs(dialog.x * 2 + dialog.width - width)).toBeLessThanOrEqual(1);
      expect(Math.abs(dialog.y * 2 + dialog.height - height)).toBeLessThanOrEqual(1);
      for (const label of ["上一页", "下一页", "2024-03-02", "2024-03-31"]) {
        const cell = app.layout("label:" + label)!;
        expect(cell.clipped).toBe(false);
        expect(cell.x >= 0 && cell.x + cell.width <= width).toBe(true);
        expect(cell.y >= 0 && cell.y + cell.height <= height).toBe(true);
      }
      await app.press("id:search-calendar-backdrop", { position: { x: 2, y: 2 } });
      expect(app.count("id:search-calendar")).toBe(0);
      expect(app.accessibility("label:不限")?.selected).toBe(true);
    }
  }
});
