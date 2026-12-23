import { expect, open, test } from "nsh/test";

const bvid = "BV1Kb411W75N";
const frame = {
  generation: 1, source: `${bvid}:11`, ready: true, playing: true, failed: false,
  videoWidth: 1920, videoHeight: 1080, positionMs: 15000, durationMs: 60000, message: "",
};

async function launch(preferences = {}, platform: "android" | "windows" = "android") {
  const plans: string[] = [];
  const app = await open("./App.tsx", {
    width: 360, height: 800, clock: {}, platform,
    host: { params: { startVideo: bvid }, handlers: {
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
  await app.host.send("preview.player-state", frame);
  const tap = (x: number) => app.press("id:player-surface", { position: { x, y: 82 } });
  return { app, plans, tap };
}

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

test("disabled side jumps, keyboard opt-out and the long display preference apply immediately", async () => {
  const { app, tap } = await launch({ enableQuickDouble: false, keyboardControl: false,
    enableLongShowControl: true, btmProgressBehavior: 2 });
  await tap(30);
  await tap(30);
  expect(app.count("text:暂停")).toBe(1);
  await app.keyboard.press("f");
  await app.wait(3500);
  expect(app.count("label:全屏播放")).toBe(1);
  await app.wait(27000);
  expect(app.count("id:player-controls")).toBe(0);
  expect(app.count("id:player-compact-progress")).toBe(0);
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
