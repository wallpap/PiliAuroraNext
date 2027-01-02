import { expect, open, test } from "nsh/test";

type Query = Record<string, unknown>;
async function launch(query: (q: Query) => unknown) {
  const app = await open("./App.tsx", {
    width: 360, height: 740,
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: ["1", null, null, null],
        roleRevisions: [8, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => query(data as Query) ?? { items: [], hasMore: false },
    } },
  });
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "弹幕屏蔽");
  await app.press("label:管理弹幕屏蔽");
  await app.waitFor("text:暂无屏蔽规则");
  return app;
}

test("portrait settings add and confirm deletion with the original rule id", async () => {
  const id = "9007199254740993";
  const writes: Query[] = [];
  const app = await launch((q) => {
    if (q.action === "danmakuRules") return { items: writes.length === 1 ? [{ id, filter: "广告", kind: 0 }] : [] };
    if (q.action === "addDanmakuRule" || q.action === "deleteDanmakuRule") {
      writes.push(q);
      return { state: "saved" };
    }
  });
  expect(app.layout("label:添加规则")?.clipped).toBe(false);
  await app.type("label:屏蔽内容", "广告");
  await app.press("label:添加规则");
  await app.waitFor("label:删除规则 广告");
  await app.press("label:删除规则 广告");
  expect(writes.length).toBe(1);
  await app.press("label:确认删除规则");
  await app.waitFor("text:暂无屏蔽规则");
  expect(writes).toEqual([
    { action: "addDanmakuRule", roleRevision: 8, kind: 0, filter: "广告" },
    { action: "deleteDanmakuRule", roleRevision: 8, id },
  ]);
  await app.press("id:vod-back");
  await app.waitFor("label:管理弹幕屏蔽");
});

test("editing keeps the old rule on rejection and exposes a partial replacement", async () => {
  const writes: Query[] = [];
  const app = await launch((q) => {
    if (q.action === "danmakuRules") return { items: [{ id: "19", kind: 1, filter: "old" }] };
    if (q.action === "addDanmakuRule" || q.action === "deleteDanmakuRule") {
      writes.push(q);
      return writes.length === 2 ? { state: "saved" } : { state: "rejected", message: "保存失败" };
    }
  });
  await app.press("label:正则表达式");
  await app.press("label:编辑规则 old");
  await app.type("label:屏蔽内容", "new");
  await app.press("label:保存修改");
  await app.waitFor("text:保存失败");
  expect(writes.length).toBe(1);
  await app.press("label:保存修改");
  await app.waitFor("text:新规则已保存，旧规则删除未确认，请核对列表。");
  expect(writes[2]).toEqual({ action: "deleteDanmakuRule", roleRevision: 8, id: "19" });
});

test("an uncertain write and failed readback permit manual refresh without replay", async () => {
  let reads = 0;
  const writes: Query[] = [];
  const app = await launch((q) => {
    if (q.action === "danmakuRules" && ++reads === 2) throw new Error("offline");
    if (q.action === "addDanmakuRule") {
      writes.push(q);
      throw new Error("lost");
    }
  });
  await app.press("label:正则表达式");
  await app.type("label:屏蔽内容", "^ad");
  await app.press("label:添加规则");
  await app.waitFor("text:操作结果不明，请核对列表。读取失败，请刷新核对");
  expect(app.accessibility("label:添加规则")?.disabled).toBe(true);
  await app.press("label:刷新规则");
  await app.waitFor("text:暂无屏蔽规则");
  expect(reads).toBe(3);
  expect(writes).toEqual([{ action: "addDanmakuRule", roleRevision: 8, kind: 1, filter: "^ad" }]);
});
