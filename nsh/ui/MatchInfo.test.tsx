import { expect, open, test } from "nsh/test";

const cid = "9007199254740993";
const playback = "https://www.bilibili.com/video/BV1Kb411W75N?p=2";
const contest = {
  id: cid, title: "春季赛", stage: "决赛", room: "63", status: 3, playback, start: null,
  home: { name: "主队", logo: null, score: 2 }, away: { name: "客队", logo: null, score: 0 },
};
const row = { author: "观众", vote: "none", ownUid: null, pinned: false, likes: 0 };

async function launch(info: () => unknown, signedIn = true) {
  const requests: unknown[] = [];
  let revision = 1;
  const app = await open("./App.tsx", {
    width: 340, height: 820, clock: {},
    host: { handlers: {
      "profile.command": () => ({ revision, accounts: ["1"], roles: [signedIn ? "1" : null, null, null, null],
        roleRevisions: [8 + revision, 0, 0, 0], preferences: {} }),
      "vod.query": (data: unknown) => {
        const q = data as { action: string; input: string; root: string | null };
        switch (q.action) {
          case "search": return { items: [], hasMore: false, contest };
          case "matchInfo": requests.push(q); return info();
          case "comments":
            requests.push(q);
            return { items: q.root ? [{ ...row, id: "8", message: "回复观众", replies: 0 }]
              : [{ ...row, id: "7", message: "精彩比赛", replies: 1 }], count: 1, offset: null, hasMore: false };
          case "detail":
            requests.push(q);
            if (q.input === "live63") return { video: { bvid: "live63", title: "赛事直播" },
              live: { id: "63", status: 1 }, parts: [{ cid: "63", number: 1, title: "直播间" }], selected: "63" };
            return { video: { bvid: "BV1Kb411W75N", title: "赛事回放", author: "主办方" },
              parts: [{ cid: "44", number: 2, title: "下半场" }], selected: "44", explicitPart: true };
          case "media": return { ticket: 1, quality: 64, qualities: [64] };
          case "liveMedia": return { ticket: 2, line: 0 };
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  await app.type("id:vod-input", "春季");
  await app.press("id:vod-submit");
  await app.press("label:比赛详情");
  await app.waitFor("text:精彩比赛");
  return { app, requests, replaceCredentials: () => ++revision };
}

test("match details discard a late response and local draft on same-UID credential replacement", async () => {
  let finish!: (data: unknown) => void;
  let reads = 0;
  const { app, requests, replaceCredentials } = await launch(() => {
    if (++reads === 1) return new Promise(resolve => { finish = resolve; });
    if (reads === 3) throw new Error("刷新失败");
    return { ...contest, title: "新赛况", room: null };
  });
  await app.type("label:评论内容", "旧草稿");
  await app.setLifecycle("background");
  replaceCredentials();
  await app.setLifecycle("active");
  await app.waitFor("text:新赛况");
  finish({ ...contest, title: "迟到的赛况" });
  await app.clock!.runFor(30);
  expect(app.count("text:迟到的赛况")).toBe(0);
  expect(app.value("label:评论内容")).toBe("");
  expect(requests[2]).toEqual({ action: "matchInfo", cid, roleRevision: 10 });
  await app.press("label:刷新评论");
  await app.waitFor("text:刷新失败");
  expect(app.count("text:新赛况")).toBe(1);
  expect(app.enabled("label:赛事直播间")).toBe(true);
});

test("match comments and drafts survive threads, replay and live room before returning to search", async () => {
  const { app, requests } = await launch(() => ({ ...contest, title: "春季赛总决赛", playback: null }));
  await app.waitFor("text:春季赛总决赛");
  await app.type("label:评论内容", "草稿");
  await app.press("label:1 条回复");
  await app.waitFor("text:回复观众");
  expect(app.count("text:春季赛总决赛")).toBe(0);
  await app.press("id:vod-back");
  for (const [action, title] of [["回放", "赛事回放"], ["赛事直播间", "直播中"]]) {
    await app.press("label:" + action);
    await app.waitFor("text:" + title);
    await app.press("id:vod-back");
    await app.waitFor("text:春季赛总决赛");
    expect(app.value("label:评论内容")).toBe("草稿");
  }
  await app.press("id:vod-back");
  await app.waitFor("text:春季赛");
  const comments = { action: "comments", subject: { match: cid }, roleRevision: 9, page: 1, offset: "", hot: true };
  expect(requests).toEqual([
    { action: "matchInfo", cid, roleRevision: 9 }, { ...comments, root: null }, { ...comments, root: "7" },
    { action: "detail", input: playback }, { action: "detail", input: "live63" },
  ]);
});

test("guest comments survive a separate match retry and refresh with the match", async () => {
  let calls = 0;
  const { app, requests } = await launch(() => {
    if (++calls === 1) throw new Error("详情暂不可用");
    return { ...contest, status: calls === 2 ? 1 : 2, home: null, away: null };
  }, false);
  expect(app.count("label:评论内容")).toBe(0);
  await app.press("label:重试赛事详情");
  await app.waitFor("label:回放");
  expect(app.count("text:VS")).toBe(0);
  expect(requests.length).toBe(3);
  expect(requests[0]).toEqual({ action: "matchInfo", cid, roleRevision: null });
  await app.press("label:刷新评论");
  await app.waitFor("label:观看直播");
  expect(app.count("label:回放")).toBe(0);
  expect(requests.length).toBe(5);
});
