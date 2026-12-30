import { expect, open, test } from "nsh/test";

const profile = {
  revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [8, 0, 0, 0], preferences: { showHotRcmd: true },
};
const handlers = {
  "profile.command": profile,
  "vod.query": () => ({ items: [
    { bvid: "BV1Kb411W75N", title: "短标题", author: "作者甲", cover: null, views: 99_990_000, danmaku: 88_880_000 },
    { bvid: "BV1Kb411W75M", title: "标题足够长以便在手机上折成两行并验证作者信息的对齐", author: "作者乙",
      cover: null, views: 2345, danmaku: 6789 },
  ], hasMore: false }),
};

test("recommendations and popular rows keep their respective metadata order and menu targets", async () => {
  const app = await open("./App.tsx", { width: 320, height: 700, host: { handlers } });
  await app.waitFor("label:短标题");
  const author = () => app.layout("text:作者甲")!;
  const views = () => app.layout("text:9999万")!;
  expect(views().y < author().y).toBe(true);
  await app.press("label:热门");
  await app.waitFor("label:打开排行榜");
  expect(author().y < views().y).toBe(true);
  expect(app.layout("text:作者乙")!.y - author().y).toBe(112);
  const menu = app.layout("label:更多操作 · 短标题")!;
  expect(menu).toMatchObject({ width: 44, height: 44, clipped: false });
  const comments = app.layout("text:8888万")!;
  expect(comments.x + comments.width <= menu.x).toBe(true);
});

test("a short desktop window can scroll to the final home destination", async () => {
  const app = await open("./App.tsx", { width: 920, height: 800, host: { handlers } });
  await app.waitFor("id:home-rail");
  expect(app.layout("label:首页")!.y > 250).toBe(true);
  await app.setViewport(920, 240);
  await app.scroll("id:home-rail", 200);
  expect(app.layout("label:我的")?.clipped).toBe(false);
  await app.press("label:我的");
  await app.waitFor("text:观看记录");
});
