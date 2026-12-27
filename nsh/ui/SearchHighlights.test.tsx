import { expect, open, test } from "nsh/test";
import { hasHighlights, type SearchHighlights } from "./SearchHighlights";

const playback = "https://www.bilibili.com/video/BV1Kb411W75N?p=2";
const contest = {
  id: "9", title: "春季赛", stage: "决赛", room: "63", status: 3, playback, start: null,
  home: { name: "主队", logo: null, score: 2 }, away: { name: "客队", logo: null, score: 0 },
};

async function start(data: SearchHighlights, height = 980) {
  const app = await open("./App.tsx", {
    width: 320, height, clock: {},
    host: { handlers: {
      "profile.command": () => ({ revision: 1, accounts: [], roles: [], roleRevisions: [0, 0, 0, 0], preferences: {} }),
      "vod.query": (request: unknown) => {
        const q = request as { action: string; input: string };
        if (q.action === "detail") throw new Error("详情 " + q.input);
        return { items: [], hasMore: false, ...(q.action === "search" ? data : {}) };
      },
    } },
  });
  await app.type("id:vod-input", "春季");
  await app.press("id:vod-submit");
  await app.waitFor("text:春季赛");
  return app;
}

test("combined search keeps ordered highlights and playback parts without video rows", async () => {
  expect(hasHighlights(null)).toBe(false);
  expect(hasHighlights({ activities: [], users: [], media: [] })).toBe(false);
  const app = await start({
    contest,
    activities: [{ id: "42", title: "活动甲", cover: null, description: "活动简介", live: true }],
    users: [{ kind: "user", id: "90", title: "用户甲", cover: null, signature: "", fans: 1, videos: 2 }],
    media: [{ kind: "season", id: "42", title: "番剧甲", cover: null, label: "动画", progress: "全3集", areas: "中国" }],
  });
  const positions = ["春季赛", "活动甲", "用户甲", "番剧甲"].map((name) => app.layout("text:" + name)!.y);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
  expect(app.layout("text:2 : 0")?.clipped).toBe(false);
  for (const [label, address] of [["回放", playback], ["赛事直播间", "live63"], ["活动甲", "live42"], ["番剧甲", "ss42"]]) {
    await app.press("label:" + label);
    await app.waitFor("text:详情 " + address);
    await app.press("id:vod-back");
    await app.waitFor("text:春季赛");
  }
});

test("a live contest hides replays and disables a missing live room", async () => {
  const app = await start({ contest: { ...contest, status: 2, room: null } }, 480);
  expect(app.layout("label:观看直播")?.clipped).toBe(false);
  expect(app.enabled("label:观看直播")).toBe(false);
  expect(app.count("label:回放")).toBe(0);
});

test("a short screen scrolls through the header to a compact media strip", async () => {
  const app = await start({
    contest: { ...contest, status: 1 },
    activities: [{ id: "42", title: "活动", cover: null, description: "活动详情", live: false }],
    media: ["42", "43"].map((id) => ({ kind: "season", id, title: "番剧" + id, cover: null,
      label: "动画", progress: "全3集", areas: "中国" })),
  }, 480);
  expect(app.layout("text:VS")?.clipped).toBe(false);
  await app.scroll("label:回放", 350);
  expect(app.layout("label:番剧42")?.clipped).toBe(false);
  await app.press("label:番剧42");
  await app.waitFor("text:详情 ss42");
});
