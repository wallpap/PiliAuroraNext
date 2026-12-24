import { expect, open, test } from "nsh/test";
import { parsePlaybackTime } from "./TimeSeek";

test("playback time matches Flutter separators, wide digits, bounds and field lengths", () => {
  for (const [input, expected] of [["0", 0], ["90", 90], ["１：３０", 90], [" 1  2 3 ", 3723],
    ["1.30", 90], ["13 、 5", 785], ["1，59。00", 7140], ["100:00", 6000]] as const) {
    expect(parsePlaybackTime(input)).toBe(expected * 1000);
  }
  for (const input of ["", " ", ":1", "1:60", "2:61:01", "-1", "1:2:3:4", "1.300", "1::3", "1234567890", "1分30秒"]) {
    expect(parsePlaybackTime(input)).toBe(undefined);
  }
});

test("time editor handles stale frames, invalid input and a new part without replacing the media plan", async () => {
  const bvid = "BV1Kb411W75N";
  const parts = [{ number: 1, title: "上", cid: "11" }, { number: 2, title: "下", cid: "22" }];
  let plans = 0;
  const app = await open("./App.tsx", {
    width: 320, height: 840,
    host: { params: { startVideo: bvid }, handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        switch ((data as { action: string }).action) {
          case "detail": return { video: { bvid, title: "时间测试", author: "" }, parts, selected: "11" };
          case "media": return { ticket: ++plans, quality: 64 };
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  const send = (generation: number, durationMs = 90000) => app.host.send("preview.player-state", {
    generation, source: `${bvid}:${generation === 1 ? "11" : "22"}`, positionMs: 2000, durationMs,
    ready: true, failed: false, playing: true, message: "",
  });
  await app.waitFor("label:全屏播放");
  await send(1, 0);
  expect(app.enabled("label:跳转到时间")).toBe(false);
  await send(1);
  await app.press("label:跳转到时间");
  expect(app.layout("label:快进 10 秒")?.clipped).toBe(false);
  await app.press("label:跳转");
  await app.waitFor("text:请输入秒数、分:秒或时:分:秒");
  await app.type("label:播放时间", "１：３１");
  await app.press("label:跳转");
  await app.waitFor("text:请输入 0:00 至 1:30 之间的时间");
  await app.press("label:取消时间跳转");
  await app.press("label:跳转到时间");
  await app.type("label:播放时间", "１，３０");
  await app.press("label:跳转");
  expect(app.count("label:播放时间")).toBe(0);
  expect(plans).toBe(1);
  await app.press("label:跳转到时间");
  await app.type("label:播放时间", "15");
  await app.host.send("vod.back");
  await app.press("id:vod-part-2");
  await send(1);
  expect(app.count("label:播放时间")).toBe(0);
  await send(2);
  await app.press("label:跳转到时间");
  expect(app.value("label:播放时间")).toBe("");
  await app.press("label:快退 10 秒");
  expect(app.count("label:播放时间")).toBe(0);
  expect(plans).toBe(2);
});
