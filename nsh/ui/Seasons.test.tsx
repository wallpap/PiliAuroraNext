import { expect, open, test } from "nsh/test";

test("embedded cinema pages recent follows separately and preserves the partially scrolled header", async () => {
  const reads: string[] = [];
  const cover = "https://i0.hdslb.com/bfs/archive/a.jpg@360w_480h_1c.webp";
  const app = await open("./App.tsx", {
    width: 380, height: 850, clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: ["1", null, null, null],
        roleRevisions: [1, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const { action, page, cinema } = data as { action: string; page: number; cinema: boolean };
        if (cinema && action === "seasons") {
          reads.push(action);
          const items = Array.from({ length: 18 }, (_, i) => ({ id: String(i + 1), title: "电影" + i }));
          return { items, hasMore: false };
        }
        if (cinema && action === "followedSeasons") {
          reads.push("follow" + page);
          return { items: [{ id: String(page), title: "已追" + page, cover }], hasMore: page === 1, itemCount: 2 };
        }
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:影视");
  await app.waitFor("label:已追2");
  expect(app.count("label:影视")).toBe(1);
  expect(app.count("text:最近追剧 2")).toBe(1);
  expect(app.layout("label:已追1")?.width).toBe(120);
  await app.longPress("label:已追1");
  await app.waitFor("id:gallery-image");
  await app.press("label:关闭图片");
  await app.press("label:刷新最近追剧");
  await app.waitFor("label:已追2");
  const top = app.layout("label:电影0")!.y;
  await app.scroll("label:电影0", 100);
  const scrolled = app.layout("label:电影0")!.y;
  expect(scrolled < top).toBe(true);
  await app.press("label:番剧");
  await app.press("label:影视");
  await app.waitFor("label:电影0");
  expect(app.layout("label:电影0")!.y).toBe(scrolled);
  expect(reads).toEqual(["seasons", "follow1", "follow2", "follow1", "follow2"]);
});
