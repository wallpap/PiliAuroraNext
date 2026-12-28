import { expect, open, test } from "nsh/test";

test("a short narrow dialog keeps wrapped actions visible and cancel leaves history intact", async () => {
  const edits: string[] = [];
  const app = await open("./App.tsx", {
    width: 360, height: 640, clock: {},
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const request = data as { action: string; operation?: string };
        if (request.action !== "searchHistory") return { revision: 1, preferences: {}, accounts: [],
          roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0] };
        if (request.operation === "clear") edits.push(request.operation);
        return ["保留词"];
      },
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
  await app.press("label:我的");
  await app.longPress("label:历史");
  await app.press("label:清空搜索历史");
  await app.setViewport(174, 206);
  const cancel = app.layout("label:取消")!;
  const confirm = app.layout("label:确认清空")!;
  expect(cancel.clipped).toBe(false);
  expect(confirm.clipped).toBe(false);
  expect(confirm.y >= cancel.y + cancel.height).toBe(true);
  await app.press("label:取消");
  expect(app.count("id:confirm-dialog")).toBe(0);
  expect(edits).toEqual([]);
});
