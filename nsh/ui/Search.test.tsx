import { expect, open, test } from "nsh/test";
import { creatorUid, defaults, searchParameters } from "./SearchFilters";

const video = { bvid: "BV1Kb411W75N", title: "第一项", author: "甲", cover: null };
const profile = {
  revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [8, 0, 0, 0], preferences: {},
};
const empty = { items: [], hasMore: false };
const initial = { order: "totalrank", duration: 0, tids: 0, titleOnly: false };
const keyword = 'AV1 “编码 教程” -"性能 测试"';
type Query = { action: string; mid?: string; keyword?: string; page: number; filters?: typeof initial & { pubBegin?: number; pubEnd?: number } };

test("search applies each change once, freezes dates and retries against the submitted expression", async () => {
  const requests: Query[] = [];
  const matches = Array.from({ length: 24 }, (_, i) => ({ ...video, bvid: `match-${i}`, title: `匹配视频${i}` }));
  let retries = 0;
  const app = await open("./App.tsx", {
    width: 900, height: 900, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "detail") throw new Error("进入搜索视频");
        if (q.action !== "search") return empty;
        requests.push(q);
        if (q.page === 1) return { items: [...matches, video], hasMore: true };
        if (++retries === 1) throw new Error("搜索翻页失败");
        return { items: [{ ...video, title: "第二项", bvid: "BV1Kb411W75M" }], hasMore: false };
      },
    } },
  });
  await app.press("label:搜索");
  await app.type("id:vod-input", keyword);
  await app.press("id:vod-submit");
  await app.waitFor("text:匹配视频0");
  await app.waitFor("text:包含「编码 教程」");
  await app.waitFor("text:排除「性能 测试」");
  await app.press("label:排序");
  await app.host.send("vod.back");
  await app.waitFor("text:匹配视频0");
  expect(app.count("text:播放多")).toBe(0);
  expect(requests).toEqual([{ action: "search", keyword, page: 1, target: { kind: "all" } }]);
  await app.press("label:仅匹配标题");
  await app.press("label:排序");
  expect(app.accessibility("label:默认排序")?.selected).toBe(true);
  await app.press("label:新发布");
  for (const label of ["最近一周", "10-30分钟", "科技"]) {
    await app.press("label:筛选");
    await app.press("label:" + label);
    expect(app.count("id:search-filter-sheet")).toBe(0);
    await app.press("label:筛选");
    expect(app.accessibility("label:" + label)?.selected).toBe(true);
    await app.host.send("vod.back");
  }
  expect(app.accessibility("label:筛选")?.description).toBe("新发布 · 仅匹配标题 · 最近一周 · 10-30分钟 · 科技");
  const filters = requests[5].filters!;
  expect(filters.pubBegin! < filters.pubEnd!).toBe(true);
  expect(filters).toEqual({ order: "pubdate", titleOnly: true, duration: 2, tids: 188,
    pubBegin: filters.pubBegin, pubEnd: filters.pubEnd });
  await app.type("id:vod-input", "尚未提交");
  expect(requests.length).toBe(6);
  await app.scroll("id:vod-card-match-0", 1500);
  await app.waitFor("text:搜索翻页失败");
  await app.press("label:重试");
  await app.waitFor("text:第二项");
  await app.press(`id:vod-card-${video.bvid}`);
  await app.waitFor("text:进入搜索视频");
  await app.press("id:vod-back");
  await app.waitFor("text:第二项");
  expect(requests.slice(5)).toEqual([1, 2, 2].map((page) => ({ action: "search", keyword, filters, page })));
  await app.press("label:排序");
  await app.press("label:重置筛选");
  await app.waitFor("text:匹配视频0");
  expect(app.accessibility("label:筛选")?.description).toBe("默认排序");
  expect(requests[8]).toEqual(requests[0]);
  expect(app.count("text:第二项")).toBe(0);
  await app.press("id:vod-back");
  expect(app.value("id:vod-input")).toBe(keyword);
  await app.press("label:清除搜索输入");
  await app.waitFor("text:搜索历史");
  expect(app.value("id:vod-input")).toBe("");
  await app.press("id:vod-back");
  await app.waitFor("label:推荐");
});

test("only offers exact positive numeric UIDs without rounding", () => {
  expect(creatorUid(" 9007199254740993 ")).toBe("9007199254740993");
  expect(creatorUid("18446744073709551615")).toBe("18446744073709551615");
  for (const invalid of ["18446744073709551616", "01", "0", "1.0", "1e9", "2 4", "-2", "av33", ""]) {
    expect(creatorUid(invalid)).toBe(null);
  }
});

test("numeric search and guest space navigation keep separate, retryable query snapshots", async () => {
  const mid = "9007199254740993";
  const reads: unknown[] = [];
  let attempts = 0;
  let spaceReads = 0;
  let searches = 0;
  const app = await open("./App.tsx", {
    width: 400, height: 900,
    host: { handlers: {
      "profile.command": { ...profile, accounts: [], roles: [null, null, null, null] },
      "vod.query": (data: unknown) => {
        const q = data as Query & { mid?: string };
        if (q.action === "search") {
          ++searches;
          return { items: [video], hasMore: false };
        }
        if (q.action === "creator") {
          ++spaceReads;
          return { name: "作者甲", signature: "独立创作者", fans: 9, followingCount: 0, following: null, blocked: null };
        }
        if (q.action === "creatorVideos") {
          reads.push([q.mid, q.keyword, q.page]);
          if (!q.keyword) return empty;
          if (q.page === 1) return { items: [video], hasMore: true };
          if (++attempts === 1) throw new Error("投稿分页中断");
          if (q.page === 2) return { items: [video], hasMore: true };
          return { items: [{ ...video, title: "另一条投稿", bvid: "BV1Kb411W75M" }], hasMore: false };
        }
        if (q.action === "detail") throw new Error("进入作者视频");
        return empty;
      },
    } },
  });
  await app.type("id:vod-input", mid);
  await app.press("id:vod-submit");
  await app.waitFor("text:第一项");
  await app.press(`label:打开 UID ${mid} 的空间`);
  await app.waitFor("text:作者甲");
  expect(app.layout("id:creator-identity")?.clipped).toBe(false);
  expect(app.count("text:9 粉丝")).toBe(1);
  expect(app.count("text:0 关注")).toBe(1);
  expect(app.count("text:独立创作者")).toBe(1);
  expect(app.count("label:拉黑")).toBe(0);
  expect(app.count("label:关注")).toBe(0);
  await app.type("label:作者投稿关键词", "C++");
  await app.press("label:搜投稿");
  await app.waitFor("text:投稿搜索 · C++");
  await app.type("label:作者投稿关键词", "编辑中");
  const input = app.value("label:作者投稿关键词");
  await app.waitFor("text:投稿分页中断");
  await app.press("label:重试");
  await app.waitFor("text:另一条投稿");
  expect(app.count("text:第一项")).toBe(1);
  await app.press("id:vod-card-BV1Kb411W75M");
  await app.waitFor("text:进入作者视频");
  await app.press("id:vod-back");
  await app.waitFor("text:另一条投稿");
  expect(app.value("label:作者投稿关键词")).toBe(input);
  await app.press("label:全部投稿");
  await app.waitFor("text:暂无投稿");
  expect(app.value("label:作者投稿关键词")).toBe("");
  expect(reads).toEqual([[mid, "", 1], [mid, "C++", 1], [mid, "C++", 2], [mid, "C++", 2], [mid, "C++", 3], [mid, "", 1]]);
  expect(spaceReads).toBe(1);
  await app.press("id:vod-back");
  await app.waitFor("text:第一项");
  expect(app.value("id:vod-input")).toBe(mid);
  expect(searches).toBe(1);
  await app.press("id:vod-back");
  await app.waitFor("label:推荐");
});

test("rechecks the signed-in creator relationship after playback without discarding the archive", async () => {
  let profiles = 0;
  let archives = 0;
  const app = await open("./App.tsx", {
    width: 400, height: 900,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "following") return { items: [{ mid: "42", name: "作者甲", signature: "签名" }], hasMore: false };
        if (q.action === "creator" && q.mid === "42") return { name: "作者甲", following: ++profiles === 1, blocked: false };
        if (q.action === "creatorVideos") { ++archives; return { items: [video], hasMore: false }; }
        if (q.action === "detail") throw new Error("测试播放");
        return empty;
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:关注");
  await app.press("label:查看 作者甲 的投稿");
  await app.waitFor("label:取消关注");
  await app.press(`id:vod-card-${video.bvid}`);
  await app.waitFor("text:测试播放");
  await app.press("id:vod-back");
  await app.waitFor("label:关注");
  expect(profiles).toBe(2);
  expect(archives).toBe(1);
  await app.press("id:vod-back");
  await app.waitFor("label:查看 作者甲 的投稿");
});

test("following searches the submitted name across pages and can restore the full list", async () => {
  const reads: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 600,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action !== "following") return empty;
        reads.push([q.keyword, q.page]);
        return { items: [{ mid: String(q.page), name: q.keyword ? "星河" + q.page : "月亮", signature: "" }],
          hasMore: !!q.keyword && q.page === 1 };
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:关注");
  await app.waitFor("text:月亮");
  await app.type("label:搜索关注的用户", " 星河 ");
  await app.press("label:搜索");
  await app.waitFor("text:关注搜索 · 星河");
  await app.type("label:搜索关注的用户", "编辑中");
  await app.waitFor("text:星河2");
  expect(app.layout("label:查看 星河2 的投稿")?.clipped).toBe(false);
  expect(app.count("text:UID 2")).toBe(1);
  await app.press("label:全部关注");
  await app.waitFor("text:月亮");
  expect(app.value("label:搜索关注的用户")).toBe("");
  expect(reads).toEqual([["", 1], ["星河", 1], ["星河", 2], ["", 1]]);
});

test("following retains the viewport on a visit and re-reads page one only after a relationship write", async () => {
  const reads: number[] = [];
  const authors = Array.from({ length: 32 }, (_, i) => ({ mid: String(i + 1), name: `作者${i}`, signature: "签名" }));
  let followed = true;
  const app = await open("./App.tsx", {
    width: 390, height: 800, clock: {},
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "following") {
          reads.push(q.page);
          return { items: followed ? authors : authors.filter((_, i) => i !== 16), hasMore: false };
        }
        if (q.action === "creator") return { ...authors[16], following: followed, blocked: false };
        if (q.action === "setFollowing") { followed = false; return false; }
        return empty;
      },
    } },
  });
  const target = "label:查看 作者16 的投稿";
  await app.press("label:我的");
  await app.press("label:关注");
  await app.scroll("label:查看 作者0 的投稿", 1080);
  await app.press(target);
  await app.waitFor("label:取消关注");
  await app.press("id:vod-back");
  expect(app.layout(target)?.clipped).toBe(false);
  await app.press(target);
  await app.press("label:取消关注");
  await app.waitFor("label:关注");
  expect(reads).toEqual([1]);
  await app.press("id:vod-back");
  await app.waitFor("label:查看 作者0 的投稿");
  expect(reads).toEqual([1, 1]);
  expect(app.layout("label:查看 作者0 的投稿")?.clipped).toBe(false);
});

test("archive errors never switch roles automatically; public results are visibly scoped", async () => {
  const mid = "9007199254740993";
  const requests: Query[] = [];
  const app = await open("./App.tsx", {
    width: 420, height: 880,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "creator") return { name: "作者甲", following: null, blocked: null };
        if (q.action === "creatorVideos") throw new Error("HTTP 412");
        if (q.action === "search") requests.push(q);
        return empty;
      },
    } },
  });
  await app.type("id:vod-input", mid);
  await app.press(`label:打开 UID ${mid} 的空间`);
  await app.waitFor("text:HTTP 412");
  await app.type("label:作者投稿关键词", "已提交");
  await app.press("label:搜投稿");
  await app.waitFor("label:转到视频搜索");
  await app.type("label:作者投稿关键词", "未提交");
  expect(requests).toEqual([]);
  await app.press("label:转到视频搜索");
  await app.waitFor(`text:UID ${mid} · 默认排序`);
  expect(requests).toEqual([{ action: "search", page: 1, keyword: "已提交", filters: { ...initial, creatorUid: mid } }]);
  await app.press("label:排序");
  await app.press("label:投稿者 UID");
  expect(app.value("label:限定投稿者 UID")).toBe(mid);
  await app.clear("label:限定投稿者 UID");
  await app.type("label:限定投稿者 UID", "0");
  expect(app.enabled("label:确定")).toBe(false);
  await app.clear("label:限定投稿者 UID");
  await app.press("label:确定");
  expect(requests[1]).toEqual({ action: "search", page: 1, keyword: "已提交", filters: initial });
  await app.press("id:vod-back");
  await app.waitFor("label:推荐");
});

test("leaving incognito with a filter sheet open clears the private search and releases system back", async () => {
  let incognito = true;
  const searches: Query[] = [];
  const app = await open("./App.tsx", { width: 390, height: 780, host: { handlers: {
    "vod.has-back": () => null,
    "profile.command": (data: unknown) => (data as Query).action === "searchHistory" ? [] : {
      ...profile, incognito, revision: incognito ? 1 : 2, roleRevisions: [8, 0, incognito ? 4 : 5, 0],
    },
    "vod.query": (data: unknown) => {
      const query = data as Query;
      if (query.action === "search") searches.push(query);
      return empty;
    },
  } } });
  await app.type("id:vod-input", "私人词");
  await app.press("id:vod-submit");
  await app.press("label:筛选");
  await app.press("label:选择开始日期");
  await app.setLifecycle("background");
  incognito = false;
  await app.setLifecycle("active");
  await app.waitFor("label:推荐");
  expect(app.count("id:search-filter-sheet")).toBe(0);
  expect(app.value("id:vod-input")).toBe("");
  expect(app.host.posts().filter((event) => event.name === "vod.has-back").at(-1)?.data).toBe(false);
  await app.type("id:vod-input", "普通词");
  await app.press("id:vod-submit");
  expect(searches).toEqual([
    { action: "search", keyword: "私人词", page: 1, target: { kind: "all" }, privateRevision: 4 },
    { action: "search", keyword: "普通词", page: 1, target: { kind: "all" } },
  ]);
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
  await app.press("label:仅匹配标题");
  await app.waitFor("text:账号 1");
  await app.type("id:vod-input", "修改中");
  const draft = app.value("id:vod-input");
  await app.setLifecycle("background");
  ++revision;
  await app.setLifecycle("active");
  await app.waitFor("text:账号 2");
  expect(app.count("text:账号 1")).toBe(0);
  expect(requests.length).toBe(3);
  expect(requests[2]).toEqual({ action: "search", keyword: "测试", page: 1, filters: { ...initial, titleOnly: true } });
  expect(app.value("id:vod-input")).toBe(draft);
  await app.press("id:vod-submit");
  expect(requests[3]).toEqual({ action: "search", keyword: draft, page: 1, target: { kind: "all" } });
});
