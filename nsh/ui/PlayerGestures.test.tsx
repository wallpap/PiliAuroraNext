import { expect, open, test } from "nsh/test";

const bvid = "BV1Kb411W75N";
const frame = {
  generation: 1, source: `${bvid}:11`, ready: true, playing: true, failed: false,
  videoWidth: 1920, videoHeight: 1080, positionMs: 15000, durationMs: 60000, brightness: 50, message: "",
};

async function launch(preferences = {}, platform: "android" | "windows" = "android", initial = frame) {
  const plans: string[] = [];
  const directions: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 360, height: 800, clock: {}, platform,
    host: { params: { startVideo: bvid }, handlers: {
      "vod.fullscreen": (direction: unknown) => directions.push(direction),
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; cid: string };
        if (q.action === "detail") return { video: { bvid, title: "播放手势", author: "" },
          parts: [{ cid: "11", number: 1, title: "上" }, { cid: "22", number: 2, title: "下" }], selected: "11" };
        if (q.action === "media") return { ticket: plans.push(q.cid) };
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.waitFor("text:正在缓冲…");
  await app.host.send("preview.player-state", initial);
  const tap = (x: number) => app.press("id:player-surface", { position: { x, y: 82 } });
  const down = (x: number, y: number, id = 1) => app.touch([{ id, actions: [{ type: "down",
    target: app.count("id:fullscreen-surface") ? "id:fullscreen-surface" : "id:player-surface", position: { x, y } }] }]);
  const move = (x: number, y: number) => app.touch([{ id: 1, actions: [{ type: "move", position: { x, y } }] }]);
  const up = (id = 1) => app.touch([{ id, actions: [{ type: "up" }] }]);
  return { app, plans, directions, tap, down, move, up };
}

test("Android auto fullscreen uses the accepted first frame and preserves orientation through PiP", async () => {
  const portrait = { ...frame, videoWidth: 720, videoHeight: 1280 };
  const { app, plans, directions } = await launch({ enableAutoEnter: true, enableVerticalExpand: true }, "android", portrait);
  await app.waitUntil(() => directions.length > 0);
  expect(directions).toEqual(["portrait"]);
  await app.host.send("preview.player-state", { ...frame, generation: 5 });
  await app.host.send("preview.player-state", { ...frame, videoWidth: 0, videoHeight: 0 });
  await app.host.send("vod.pip-state", true);
  await app.setViewport(180, 320);
  expect(app.layout("id:player-viewport")).toMatchObject({ width: 180, height: 320 });
  expect(app.count("id:player-controls")).toBe(0);
  expect(directions).toEqual(["portrait"]);
  await app.setViewport(1280, 800);
  await app.host.send("vod.pip-state", false);
  await app.host.send("vod.back");
  await app.waitUntil(() => directions.length >= 3);
  expect(directions).toEqual(["portrait", "portrait", false]);
  expect(app.layout("id:player-viewport")).toMatchObject({ width: 450, height: 800 });
  await app.host.send("preview.player-state", frame);
  expect(app.layout("id:player-viewport")?.width).toBe(793);
  expect(plans).toEqual(["11"]);
});

test("Android fullscreen follows Flutter mode indices and rechecks the screen ratio after resizing", async () => {
  const modes = ["landscape", "keep", "portrait", "landscape", "landscape", "sensor"];
  for (const [fullScreenMode, direction] of modes.entries()) {
    const { app, directions } = await launch({ fullScreenMode });
    await app.press("label:全屏播放");
    await app.waitFor("id:fullscreen-surface");
    await app.waitUntil(() => directions.length > 0);
    expect(directions).toEqual([direction]);
    await app.setViewport(900, 800);
    await app.setViewport(960, 800);
    await app.host.send("vod.back");
    await app.waitUntil(() => directions.includes(false));
    expect(directions).toEqual(fullScreenMode === 4 ? [direction, "portrait", "landscape", false] : [direction, false]);
  }
});

test("inline player bars float over a full-width picture and never move the detail content", async () => {
  const { app, plans } = await launch();
  const viewport = () => app.layout("id:player-viewport")!;
  const initial = viewport();
  const intro = app.layout("id:vod-intro")!;
  expect(initial.width).toBe(360);
  expect(Math.abs(initial.height - 360 * 9 / 16) <= 1).toBe(true);
  expect(Math.abs(intro.y - initial.y - initial.height) <= 1).toBe(true);
  for (const id of ["id:player-header", "id:player-controls", "label:视频进度", "label:全屏播放"]) {
    const rect = app.layout(id)!;
    expect(rect.y >= initial.y && rect.y + rect.height <= initial.y + initial.height + 1).toBe(true);
    expect(rect.clipped).toBe(false);
  }
  await app.press("label:更多播放选项");
  await app.wait(3200);
  expect(app.count("label:画面比例")).toBe(1);
  expect(viewport()).toEqual(initial);
  expect(app.layout("id:vod-intro")).toEqual(intro);
  await app.press("label:更多播放选项");
  await app.wait(3100);
  expect(app.count("id:player-controls")).toBe(0);
  expect(app.count("id:player-compact-progress")).toBe(1);
  expect(viewport()).toEqual(initial);
  await app.press("label:显示播放控件");
  expect(app.count("id:player-controls")).toBe(1);
  expect(app.layout("id:vod-intro")).toEqual(intro);
  await app.host.send("preview.player-state", { ...frame, videoWidth: 1080, videoHeight: 1920 });
  expect(viewport().height).toBe(520);
  await app.press("label:全屏播放");
  expect(viewport().height).toBe(800);
  await app.setViewport(854, 480);
  expect(viewport()).toMatchObject({ width: 854, height: 480 });
  await app.press("label:显示播放控件");
  expect(viewport()).toMatchObject({ width: 854, height: 480 });
  await app.host.send("vod.back");
  expect(plans).toEqual(["11"]);
});

test("touch quarters accumulate one bounded jump and clear pending taps on a new part", async () => {
  const { app, tap, plans } = await launch({ fastForBackwardDuration: 7 });
  await tap(320);
  await tap(320);
  expect(app.count("text:快进 7 秒")).toBe(1);
  await tap(318);
  expect(app.count("text:快进 14 秒")).toBe(1);
  await app.wait(410);
  expect(app.count("text:快进 14 秒 · 0:29")).toBe(1);
  await tap(26);
  await tap(26);
  await tap(26);
  await tap(26);
  await app.wait(410);
  expect(app.count("text:快退 21 秒 · 0:00")).toBe(1);
  await tap(180);
  await tap(180);
  expect(app.count("text:暂停")).toBe(1);
  await tap(325);
  await tap(325);
  await app.press("id:vod-part-2");
  await app.host.send("preview.player-state", { ...frame, generation: 2, source: `${bvid}:22` });
  await app.wait(500);
  expect(app.count("id:player-feedback")).toBe(0);
  expect(plans).toEqual(["11", "22"]);
});

test("horizontal swipes preview from a stable origin, clamp and cancel in the upper corners", async () => {
  const { app, down, move, up } = await launch();
  await down(100, 80);
  await move(160, 81);
  expect(app.count("text:0:30 / 1:00")).toBe(2);
  await app.host.send("preview.player-state", { ...frame, positionMs: 17000 });
  await move(220, 81);
  expect(app.count("text:0:45 / 1:00")).toBe(2);
  await move(332, 81);
  await up();
  expect(app.count("text:已跳转至 1:00")).toBe(1);
  await down(200, 82);
  await move(120, 80);
  expect(app.count("text:0:00 / 1:00")).toBe(2);
  await move(28, 10);
  expect(app.count("text:松开手指，取消进退")).toBe(1);
  expect(app.count("text:0:17 / 1:00")).toBe(1);
  await up();
  expect(app.count("id:player-feedback")).toBe(0);
});

test("pinches zoom only the current picture, allow restore and honor the shrink preference", async () => {
  for (const allow of [true, false]) {
    const { app, down, move, up } = await launch({ enableShrinkVideoSize: allow });
    await down(140, 82);
    await down(220, 82, 2);
    await move(40, 82);
    expect(app.count("text:画面 200%")).toBe(1);
    await move(180, 82);
    expect(app.count("label:还原画面")).toBe(allow ? 1 : 0);
    expect(app.count(allow ? "text:画面 75%" : "text:画面 100%")).toBe(1);
    await move(100, 82);
    await up(2);
    await up();
    expect(app.count("text:还原 · 150%")).toBe(1);
    if (allow) await app.press("label:还原画面");
    else {
      await app.press("id:vod-part-2");
      await app.host.send("preview.player-state", { ...frame, generation: 2, source: `${bvid}:22` });
    }
    expect(app.count("label:还原画面")).toBe(0);
  }
});

test("relative swipes are retired on cancellation, another finger and media replacement", async () => {
  const { app, down, move, up } = await launch({ sliderOffset: 50, useRelativeSlide: true });
  await app.drag("id:player-surface", { x: 120, y: 0 });
  expect(app.count("text:已跳转至 0:25")).toBe(1);
  await down(110, 82);
  await move(170, 82);
  await app.touch([{ id: 1, actions: [{ type: "cancel" }] }]);
  expect(app.count("id:player-feedback")).toBe(0);
  await down(110, 82);
  await move(170, 82);
  await down(234, 82, 2);
  await up(2);
  await up();
  expect(app.count("id:player-feedback")).toBe(0);
  await down(110, 82);
  await move(170, 82);
  await app.press("id:vod-part-2");
  await app.host.send("preview.player-state", { ...frame, generation: 2, source: `${bvid}:22` });
  await up();
  expect(app.count("id:player-feedback")).toBe(0);
  expect(app.count("text:0:15 / 1:00")).toBe(1);
});

test("vertical swipes lock onto the starting third and reverse only the fullscreen direction", async () => {
  const { app, down, move, up } = await launch({ fullScreenGestureReverse: true });
  await down(70, 100);
  await move(70, 40);
  await up();
  expect(app.count("text:亮度 60%")).toBe(1);
  await down(302, 60);
  await move(301, 110);
  await move(147, 110);
  await up();
  expect(app.count("text:音量 51%")).toBe(1);
  await down(180, 70);
  await move(180, 110);
  await up();
  expect(app.count("id:fullscreen-surface")).toBe(1);
  await down(180, 400);
  await move(180, 280);
  await up();
  expect(app.count("id:player-surface")).toBe(1);
});

test("disabled swipe preferences leave taps available and desktops adjust volume on either side", async () => {
  const mobile = await launch({ sliderOffset: 0, enableSlideVolumeBrightness: false, enableSlideFS: false });
  for (const x of [70, 180, 290]) {
    await mobile.down(x, 82);
    await mobile.move(x, 42);
    await mobile.up();
  }
  await mobile.app.drag("id:player-surface", { x: 90, y: 0 });
  expect(mobile.app.count("id:player-feedback")).toBe(0);
  await mobile.tap(180);
  expect(mobile.app.count("id:player-controls")).toBe(0);
  const windows = await launch({}, "windows");
  const height = windows.app.layout("id:player-viewport")!.height;
  await windows.down(72, 52);
  await windows.move(72, 52 + height / 4);
  await windows.up();
  expect(windows.app.count("text:音量 50%")).toBe(1);
});

test("disabled side jumps, keyboard opt-out and the long display preference apply immediately", async () => {
  const { app, tap, plans } = await launch({ enableQuickDouble: false, keyboardControl: false,
    enableLongShowControl: true, btmProgressBehavior: 2 });
  await tap(30);
  await tap(30);
  expect(app.count("text:暂停")).toBe(1);
  await app.keyboard.press("f");
  await app.wait(3500);
  expect(app.count("label:全屏播放")).toBe(1);
  await app.host.send("preview.player-state", { ...frame, positionMs: 18500 });
  await app.wait(27000);
  expect(plans).toEqual(["11"]);
  expect(app.count("id:player-controls")).toBe(0);
  expect(app.count("id:player-compact-progress")).toBe(0);
});

test("fullscreen lock hides other controls, rejects gestures and handles Back before leaving fullscreen", async () => {
  const { app, plans } = await launch();
  await app.press("label:全屏播放");
  await app.press("label:显示播放控件");
  expect(app.layout("label:锁定")?.clipped).toBe(false);
  await app.press("label:锁定");
  expect(app.count("id:player-controls")).toBe(0);
  await app.drag("id:fullscreen-surface", { x: 120 });
  await app.drag("id:fullscreen-surface", { y: 90 });
  await app.keyboard.press("right");
  await app.keyboard.press("]");
  expect(app.count("id:player-feedback")).toBe(0);
  expect(plans).toEqual(["11"]);
  await app.press("label:显示解锁按钮");
  expect(app.count("label:解锁")).toBe(1);
  expect(app.count("label:暂停视频")).toBe(0);
  await app.wait(3100);
  expect(app.count("label:解锁")).toBe(0);
  await app.host.send("vod.back");
  expect(app.count("label:退出全屏")).toBe(1);
  await app.keyboard.press("l");
  await app.press("label:显示解锁按钮");
  await app.press("label:解锁");
  await app.host.send("vod.back");
  expect(app.count("label:全屏播放")).toBe(1);
});

test("automatic fullscreen enters once and exits only on completion of the playing ticket", async () => {
  const { app } = await launch({ enableAutoEnter: true });
  expect(app.count("id:fullscreen-surface")).toBe(1);
  await app.host.send("vod.back");
  await app.host.send("preview.player-state", { ...frame, positionMs: 18000 });
  expect(app.count("id:player-surface")).toBe(1);
  await app.press("label:全屏播放");
  await app.keyboard.press("l");
  const ended = { ...frame, playing: false, ended: true, positionMs: frame.durationMs };
  await app.host.send("preview.player-state", { ...ended, generation: 94 });
  expect(app.count("label:显示解锁按钮")).toBe(1);
  await app.host.send("preview.player-state", ended);
  expect(app.count("label:全屏播放")).toBe(1);
  await app.press("label:全屏播放");
  await app.host.send("preview.player-state", ended);
  expect(app.count("id:fullscreen-surface")).toBe(1);
});

test("sequential playback keeps the viewport through the next part and honors fullscreen opt-outs", async () => {
  const { app, plans } = await launch({ playRepeat: 1, enableAutoEnter: true, enableAutoExit: false, showFsLockBtn: false });
  await app.press("label:显示播放控件");
  expect(app.count("label:锁定")).toBe(0);
  await app.host.send("preview.player-state", { ...frame, playing: false, ended: true });
  await app.wait(50);
  expect(plans).toEqual(["11", "22"]);
  const next = { ...frame, generation: 2, source: `${bvid}:22` };
  await app.host.send("preview.player-state", next);
  expect(app.count("id:fullscreen-surface")).toBe(1);
  await app.host.send("preview.player-state", { ...next, playing: false, ended: true });
  expect(app.count("label:退出全屏")).toBe(1);
  expect(app.count("label:锁定")).toBe(0);
});

test("desktop clicks, keyboard shortcuts and focused editors share only the active player", async () => {
  const { app, tap, plans } = await launch({ fastForBackwardDuration: 5 }, "windows");
  await tap(150);
  await app.wait(300);
  expect(app.count("text:暂停")).toBe(1);
  await app.keyboard.press("right");
  expect(app.count("text:快进 5 秒 · 0:20")).toBe(1);
  await app.keyboard.press("down");
  expect(app.count("text:音量 90%")).toBe(1);
  await app.keyboard.press("shift+2");
  expect(app.count("text:2×")).toBe(1);
  await app.press("label:跳转到时间");
  await app.keyboard.press("f");
  expect(app.count("id:fullscreen-surface")).toBe(0);
  await app.press("label:取消时间跳转");
  await tap(178);
  await tap(178);
  expect(app.count("label:退出全屏")).toBe(1);
  await app.keyboard.press("escape");
  expect(app.count("label:全屏播放")).toBe(1);
  await app.keyboard.press("]");
  expect(plans).toEqual(["11", "22"]);
});
