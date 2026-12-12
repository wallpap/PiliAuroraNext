import { expect, open, test } from "nsh/test";
import { defaults, searchParameters } from "./SearchFilters";

const video = { bvid: "BV1Kb411W75N", title: "第一项", author: "甲", cover: null };
const profile = {
  revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [8, 0, 0, 0], preferences: {},
};
const empty = { items: [], hasMore: false };
const initial = { order: "totalrank", duration: 0, tids: 0, titleOnly: false };
const keyword = 'AV1 “编码 教程” -"性能 测试"';
type Query = { action: string; keyword?: string; page: number; filters?: typeof initial & { pubBegin?: number; pubEnd?: number } };

test("search applies a draft once, freezes dates and retries against the submitted expression", async () => {
  const requests: Query[] = [];
  let retries = 0;
  const app = await open("./App.tsx", {
    width: 900, height: 900,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "detail") throw new Error("进入搜索视频");
        if (q.action !== "search") return empty;
        requests.push(q);
        if (q.page === 1) return { items: [video], hasMore: true };
        if (++retries === 1) throw new Error("搜索翻页失败");
        return { items: [{ ...video, title: "第二项", bvid: "BV1Kb411W75M" }], hasMore: false };
      },
    } },
  });
  await app.type("id:vod-input", keyword);
  await app.press("id:vod-submit");
  await app.waitFor("text:第一项");
  await app.press("label:筛选");
  await app.press("label:播放多");
  await app.press("id:vod-back");
  await app.waitFor("text:默认排序");
  await app.press("label:筛选");
  for (const label of ["仅匹配标题", "新发布", "最近一周", "10–30 分钟", "科技"]) {
    await app.press(`label:${label}`);
  }
  expect(requests).toEqual([{ action: "search", keyword, page: 1, filters: initial }]);
  await app.press("label:应用筛选");
  await app.waitFor("text:新发布 · 仅匹配标题 · 最近一周 · 10–30 分钟 · 科技");
  const filters = requests[1].filters!;
  expect(filters.pubBegin! < filters.pubEnd!).toBe(true);
  expect(filters).toEqual({ order: "pubdate", titleOnly: true, duration: 2, tids: 188,
    pubBegin: filters.pubBegin, pubEnd: filters.pubEnd });
  await app.type("id:vod-input", "尚未提交");
  await app.press("label:加载更多");
  await app.waitFor("text:搜索翻页失败");
  await app.press("label:重试");
  await app.waitFor("text:第二项");
  await app.press(`id:vod-card-${video.bvid}`);
  await app.waitFor("text:进入搜索视频");
  await app.press("id:vod-back");
  await app.waitFor("text:第二项");
  expect(requests.slice(1)).toEqual([1, 2, 2].map((page) => ({ action: "search", keyword, filters, page })));
  await app.press("label:筛选");
  await app.press("label:重置");
  await app.press("label:应用筛选");
  await app.waitFor("text:默认排序");
  expect(requests[4]).toEqual(requests[0]);
  expect(app.count("text:第二项")).toBe(0);
  await app.press("id:vod-back");
  await app.waitFor("label:推荐");
  expect(app.value("id:vod-input")).toBe("");
});

test("uses complete local calendar days across a year boundary", () => {
  const params = searchParameters({ ...defaults, days: 7 }, new Date(2027, 0, 2, 15, 20));
  expect(params).toEqual({ ...initial,
    pubBegin: new Date(2026, 11, 27).getTime() / 1000,
    pubEnd: new Date(2027, 0, 3).getTime() / 1000 - 1,
  });
});

test("changing the recommendation role replaces a filtered page, not the unsubmitted input", async () => {
  let revision = 1;
  const requests: Query[] = [];
  const app = await open("./App.tsx", {
    width: 390, height: 740,
    host: { handlers: {
      "profile.command": () => ({ ...profile, revision, roleRevisions: [8, 0, revision, 0] }),
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action !== "search") return empty;
        requests.push(q);
        return { items: [{ ...video, title: `账号 ${revision}` }], hasMore: false };
      },
    } },
  });
  await app.type("id:vod-input", "测试");
  await app.press("id:vod-submit");
  await app.press("label:筛选");
  await app.press("label:仅匹配标题");
  await app.press("label:应用筛选");
  await app.waitFor("text:账号 1");
  await app.type("id:vod-input", "修改中");
  const draft = app.value("id:vod-input");
  ++revision;
  await app.press("label:设置");
  await app.press("id:vod-back");
  await app.waitFor("text:账号 2");
  expect(app.count("text:账号 1")).toBe(0);
  expect(requests.length).toBe(3);
  expect(requests[2]).toEqual({ action: "search", keyword: "测试", page: 1, filters: { ...initial, titleOnly: true } });
  expect(app.value("id:vod-input")).toBe(draft);
  await app.press("id:vod-submit");
  expect(requests[3]).toEqual({ action: "search", keyword: draft, page: 1, filters: initial });
});
