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

test("video sheet keeps the footer visible and discards uncommitted edits on dismissal", async () => {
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
  expect(app.layout("label:应用筛选")?.clipped).toBe(false);
  expect(app.layout("label:取消筛选")?.clipped).toBe(false);
  await app.press("label:自定义");
  await app.press("label:选择开始日期");
  expect(app.layout("label:上一页")?.clipped).toBe(false);
  await app.keyboard.press("escape");
  expect(app.count("id:search-filter-sheet")).toBe(1);
  await app.host.send("vod.back");
  expect(app.count("id:search-filter-sheet")).toBe(0);
  await app.setViewport(1280, 800);
  await app.press("label:筛选");
  expect(app.accessibility("label:不限")?.selected).toBe(true);
  expect(app.layout("id:search-filter-sheet")!.width).toBe(640);
  await app.press("label:科技");
  await app.keyboard.press("escape");
  expect(app.count("id:search-filter-sheet")).toBe(0);
  await app.press("label:筛选");
  expect(app.accessibility("label:科技")?.selected).toBe(false);
  await app.press("label:取消筛选");
  await app.press("label:筛选");
  await app.press("id:search-filter-backdrop", { position: { x: 20, y: 24 } });
  expect(app.count("id:search-filter-sheet")).toBe(0);
  expect(app.accessibility("label:综合")?.selected).toBe(true);
  expect(loads).toBe(1);
});

test("phone date pickers constrain each other and preserve the filter draft across presets", async () => {
  const requests: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 740,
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
  await app.press("label:筛选");
  await app.press("label:新发布");
  await app.press("label:自定义");
  const initialBegin = app.value("label:开始日期");
  await app.clear("label:开始日期");
  await app.type("label:开始日期", "2023-02-29");
  expect(app.accessibility("label:应用筛选")?.disabled).toBe(true);
  await app.clear("label:开始日期");
  await app.type("label:开始日期", "2024-02-28");
  await app.clear("label:结束日期");
  await app.type("label:结束日期", "2024-02-29");
  expect(app.layout("label:选择开始日期")!.x + app.layout("label:选择开始日期")!.width).toBeLessThanOrEqual(320);
  await app.press("label:选择开始日期");
  expect(app.layout("label:2024-02-29")?.clipped).toBe(false);
  expect(app.accessibility("label:2024-03-01")?.disabled).toBe(true);
  await app.press("label:2024-02-29");
  expect(app.value("label:开始日期")).toBe("2024-02-29");
  await app.press("label:选择结束日期");
  expect(app.accessibility("label:2024-02-28")?.disabled).toBe(true);
  await app.press("label:2024-02-29");
  await app.press("label:最近一周");
  await app.press("label:自定义");
  expect(app.value("label:结束日期")).toBe("2024-02-29");
  expect(requests.length).toBe(1);
  await app.press("label:应用筛选");
  await app.waitFor("text:新发布 · 2024-02-29 至 2024-02-29");
  expect(requests[1]).toEqual({ order: "pubdate", titleOnly: false, duration: 0, tids: 0,
    pubBegin: new Date(2024, 1, 29).getTime() / 1000, pubEnd: new Date(2024, 2, 1).getTime() / 1000 - 1 });
  await app.press("label:筛选");
  expect(app.value("label:开始日期")).toBe("2024-02-29");
  await app.press("label:重置");
  expect(app.count("label:开始日期")).toBe(0);
  await app.press("label:自定义");
  expect(app.value("label:开始日期")).toBe(initialBegin);
  await app.press("label:重置");
  await app.press("label:应用筛选");
  expect(requests.length).toBe(3);
  expect(requests[2]).toBe(undefined);
});
