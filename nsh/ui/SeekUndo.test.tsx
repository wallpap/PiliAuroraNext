import { expect, open, test } from "nsh/test";

async function launch() {
  const bvid = "BV1Kb411W75N";
  const parts = [{ number: 1, title: "上", cid: "11" }, { number: 2, title: "下", cid: "22" }];
  let ticket = 0;
  const app = await open("./App.tsx", {
    width: 320, height: 800, clock: {}, platform: "android",
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [],
        preferences: { sliderOffset: 100, useRelativeSlide: true } },
      "vod.query": (data: unknown) => {
        switch ((data as { action: string }).action) {
          case "detail": return { video: { bvid, title: "跳转测试", author: "" }, parts, selected: "11" };
          case "media": return { ticket: ++ticket };
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  const send = (positionMs: number, extra = {}) => app.host.send("preview.player-state", {
    generation: ticket, source: bvid + ":" + parts[ticket - 1].cid, positionMs, durationMs: 120000,
    ready: true, failed: false, playing: false, message: "", ...extra,
  });
  const jump = async (seconds: number) => {
    await app.press("label:跳转到时间");
    await app.type("label:播放时间", String(seconds));
    await app.press("label:跳转");
  };
  await app.waitFor("text:正在缓冲…");
  await send(0);
  return { app, send, jump };
}

const undo = "label:撤销跳转";

test("a swipe remembers the last native position even when progress changes during preview", async () => {
  const { app, send } = await launch();
  await app.touch([{ id: 1, actions: [{ type: "down", target: "id:player-surface", position: { x: 80, y: 72 } }] }]);
  await app.touch([{ id: 1, actions: [{ type: "move", position: { x: 240, y: 72 } }] }]);
  await send(2000);
  await app.touch([{ id: 1, actions: [{ type: "up" }] }]);
  await send(60000);
  expect(app.count("text:撤销跳转 · 0:02")).toBe(1);
});

test("only confirmed jumps over 30 seconds offer a single return to the original position", async () => {
  const { app, send, jump } = await launch();
  await jump(30);
  await send(30000);
  expect(app.count(undo)).toBe(0);
  await jump(95);
  await send(30001);
  await send(95000, { buffering: true });
  expect(app.count(undo)).toBe(0);
  await send(95200);
  expect(app.layout(undo)?.clipped).toBe(false);
  expect(app.count("text:撤销跳转 · 0:30")).toBe(1);
  await app.press(undo);
  await send(30000);
  expect(app.count(undo)).toBe(0);
  await app.press("label:全屏播放");
  await app.waitFor("id:fullscreen-surface");
  await app.setViewport(800, 320);
  await app.press("label:显示播放控件");
  await send(95000);
  await jump(0);
  await app.clock!.runFor(1000);
  await send(0);
  await app.clock!.runFor(3900);
  await send(500);
  expect(app.layout(undo)?.clipped).toBe(false);
  await app.clock!.runFor(100);
  expect(app.count(undo)).toBe(0);
});

test("new jumps, timeout, part changes and failure invalidate pending or visible returns", async () => {
  const { app, send, jump } = await launch();
  await jump(80);
  await jump(10);
  await send(80000);
  expect(app.count(undo)).toBe(0);
  await jump(10);
  await app.clock!.runFor(5100);
  await send(10000);
  expect(app.count(undo)).toBe(0);
  await jump(80);
  await send(80000);
  expect(app.count(undo)).toBe(1);
  await jump(20);
  expect(app.count(undo)).toBe(0);
  await app.press("id:vod-part-2");
  await app.waitFor("text:正在缓冲…");
  await send(20000);
  expect(app.count(undo)).toBe(0);
  await jump(90);
  await send(90000);
  expect(app.count(undo)).toBe(1);
  await send(90000, { failed: true });
  expect(app.count(undo)).toBe(0);
});

test("marking B and repeating a long A–B loop never offer undo", async () => {
  const { app, send } = await launch();
  await app.press("label:跳转到时间");
  await app.press("label:设为 A 点");
  await send(70000);
  await app.press("label:设为 B 点");
  await app.press("label:取消时间跳转");
  await send(0);
  expect(app.count(undo)).toBe(0);
  await send(70000, { playing: true });
  await send(0);
  expect(app.count(undo)).toBe(0);
});
