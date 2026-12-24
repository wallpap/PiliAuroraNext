import { expect, open, test } from "nsh/test";

const id = "9007199254740993";
const bvid = "BV1Kb411W75N";
type Query = { action: string; cid: string; roleRevision: number; operation: { kind: string; id: string } };
async function launch(compose: boolean) {
  const writes: Query["operation"][] = [];
  const app = await open("./App.tsx", {
    width: 360, height: 900,
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: ["1", null, null, null],
        roleRevisions: [8, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Query;
        switch (q.action) {
          case "detail": return { video: { bvid, title: "测试", author: "" },
            parts: [{ cid: "11", number: 1, title: "上" }], selected: "11" };
          case "media": return { ticket: 1 };
          case "danmakuPage": return { items: [{ id, text: "你好", ms: 5000, mine: false }], hasMore: false };
          case "danmakuAction":
            if (q.cid !== "11" || q.roleRevision !== 8) throw new Error("错误归属");
            if (q.operation.kind === "stats") return { likes: 2, liked: false };
            writes.push(q.operation);
            return { state: "saved", id };
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  await app.waitFor("label:全屏播放");
  await app.host.send("preview.player-state", { generation: 1, source: bvid + ":11", ready: true, playing: true,
    failed: false, positionMs: 2000, durationMs: 60000, message: "" });
  await app.press("label:更多播放选项");
  await app.press("label:弹幕设置");
  await app.press(compose ? "label:发弹幕" : "label:弹幕列表");
  return { app, writes };
}

test("portrait player sends at current media time and confirms recall using the receipt id", async () => {
  const { app, writes } = await launch(true);
  await app.type("label:弹幕内容", "你好");
  await app.press("label:发送弹幕");
  await app.waitFor("text:弹幕已发送");
  await app.press("label:撤回弹幕");
  await app.press("label:确认撤回");
  await app.waitFor("text:弹幕已撤回");
  expect(writes).toEqual([{ kind: "send", bvid, ms: 2000, text: "你好", size: 25, color: 16777215, mode: 1 },
    { kind: "recall", id }]);
});

test("portrait composer keeps draft and style on reopen and pins the timestamp before typing", async () => {
  const { app, writes } = await launch(true);
  await app.setViewport(320, 800);
  await app.type("label:弹幕内容", "这里");
  await app.press("label:小字号");
  await app.press("label:底部");
  await app.press("label:弹幕颜色");
  expect(app.layout("label:弹幕颜色灰色")?.clipped).toBe(false);
  await app.press("label:弹幕颜色天蓝");
  await app.press("label:收起弹幕互动");
  await app.press("label:更多播放选项");
  await app.press("label:快捷发弹幕");
  expect(app.accessibility("label:小字号")?.selected).toBe(true);
  expect(app.accessibility("label:底部")?.selected).toBe(true);
  expect(app.layout("text:#89D5FF")?.clipped).toBe(false);
  await app.host.send("preview.player-state", { generation: 1, source: bvid + ":11", ready: true, playing: false,
    failed: false, positionMs: 2345, durationMs: 60000, message: "" });
  await app.press("label:发送弹幕");
  await app.waitFor("text:弹幕已发送");
  expect(writes).toEqual([{ kind: "send", bvid, ms: 2000, text: "这里", size: 18, color: 0x89d5ff, mode: 4 }]);
});

test("custom danmaku ink accepts a six digit RGB value including black", async () => {
  const { app, writes } = await launch(true);
  await app.press("label:弹幕颜色");
  await app.type("label:自定义弹幕颜色", "#000000");
  await app.press("label:应用颜色");
  await app.type("label:弹幕内容", "黑色");
  await app.press("label:发送弹幕");
  await app.waitFor("text:弹幕已发送");
  expect(writes).toEqual([{ kind: "send", bvid, ms: 2000, text: "黑色", size: 25, color: 0, mode: 1 }]);
});

test("list reads likes before voting, confirms reports and closes on a timestamp jump", async () => {
  const { app, writes } = await launch(false);
  await app.waitFor("label:互动 你好");
  await app.press("label:互动 你好");
  await app.waitFor("label:点赞 · 2");
  await app.press("label:点赞 · 2");
  await app.waitFor("label:取消点赞 · 3");
  await app.press("label:举报弹幕");
  await app.press("label:提交举报");
  await app.press("label:确认举报");
  await app.waitFor("text:举报已提交");
  expect(writes).toEqual([{ kind: "like", id, liked: true }, { kind: "report", id, reason: 6, content: "" }]);
  await app.press("label:跳转弹幕 你好");
  expect(app.count("label:收起弹幕互动")).toBe(0);
});
