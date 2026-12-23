import { expect, open, test } from "nsh/test";

const frame = {
  generation: 1, source: "primary", ready: true, playing: true, failed: false,
  positionMs: 2000, durationMs: 81000, videoWidth: 1920, videoHeight: 1080,
  message: "private-media-message",
};

test("track info waits for its own request, freezes once, and copies only projected rows", async () => {
  const app = await open("./App.tsx", { width: 320, height: 640, host: {
    params: { fixturePlayer: true }, handlers: { "preview.contract": 1 },
  } });
  await app.host.send("preview.player-state", frame);
  await app.press("label:播放信息");
  expect(app.layout("id:playback-info")?.clipped).toBe(false);
  expect(app.layout("label:复制信息摘要")?.clipped).toBe(false);
  await app.host.send("preview.player-info", { generation: 2, request: 1, videoCodec: "h264" });
  await app.press("label:复制视频编码");
  expect(app.clipboard()).toBe("视频编码：暂无");
  await app.press("label:收起播放信息");
  await app.press("label:播放信息");
  await app.host.send("preview.player-info", { generation: 1, request: 1, videoCodec: "h264" });
  expect(app.count("text:H.264")).toBe(0);
  await app.host.send("preview.player-info", { generation: 1, request: 2, videoCodec: "video/hevc", frameRate: 59.94,
    videoBitrate: 4321000, sampleRate: 48000, audioCodec: "audio/mp4a-latm", channels: 2, audioBitrate: -1,
    videoDecoder: "c2.android.hevc.decoder", audioDecoder: "c2.android.aac.decoder",
    pixelFormat: "https://private.example/media.m4s?token=1", hwdec: "C:/private/video", path: "local-private" });
  expect(app.count("text:H.265")).toBe(1);
  expect(app.count("text:4.32 Mb/s")).toBe(1);
  expect(app.count("text:c2.android.hevc.decoder")).toBe(1);
  await app.host.send("preview.player-info", { generation: 1, request: 2, videoCodec: "h264" });
  await app.host.send("preview.player-state", { ...frame, positionMs: 56000 });
  await app.press("label:音频");
  expect(app.count("text:AAC")).toBe(1);
  expect(app.count("text:双声道")).toBe(1);
  await app.press("label:复制音频码率");
  expect(app.clipboard()).toBe("音频码率：暂无");
  await app.press("label:复制采样率");
  expect(app.clipboard()).toBe("采样率：48 kHz");
  await app.press("label:复制信息摘要");
  const summary = app.clipboard()!;
  expect(summary.includes("视频编码：H.265")).toBe(true);
  expect(summary.includes("音量：0%")).toBe(true);
  expect(summary.includes("播放进度：0:02 / 1:21")).toBe(true);
  expect(summary.includes("private")).toBe(false);
  await app.press("label:来源");
  await app.press("label:原始参数（已脱敏）");
  await app.press("label:复制脱敏参数");
  const details = app.clipboard()!;
  expect(details.includes("videoCodec = video/hevc")).toBe(true);
  expect(details.includes("audioDecoder = c2.android.aac.decoder")).toBe(true);
  expect(details.includes("private")).toBe(false);
  expect(details.includes("audioBitrate")).toBe(false);
  await app.setViewport(680, 260);
  expect(app.layout("label:收起播放信息")?.clipped).toBe(false);
  await app.host.send("preview.player-state", { ...frame, generation: 2, source: "alternate" });
  expect(app.count("id:playback-info")).toBe(0);
});

test("system back closes the live snapshot before leaving fullscreen and omits DVR and speed", async () => {
  const app = await open("./App.tsx", { width: 390, height: 820, host: {
    params: { startVideo: "live11" }, handlers: {
      "profile.command": { revision: 1, preferences: {}, accounts: [], roles: [], roleRevisions: [0, 0, 0, 0] },
      "vod.query": (data: unknown) => {
        const action = (data as { action: string }).action;
        if (action === "detail") return { video: { bvid: "live11", title: "测试直播" }, live: { id: "11", status: 1 },
          parts: [{ cid: "11", number: 1, title: "直播" }], selected: "11" };
        if (action === "liveMedia") return { ticket: 1, line: 0 };
        return { items: [], hasMore: false };
      },
    },
  } });
  await app.waitFor("label:全屏播放");
  await app.host.send("preview.player-state", { ...frame, source: "live11:11", bufferedMs: 64000 });
  await app.press("label:全屏播放");
  await app.press("label:显示播放控件");
  await app.press("label:更多播放选项");
  await app.press("label:播放信息");
  await app.press("label:来源");
  await app.press("label:复制媒体来源");
  expect(app.clipboard()).toBe("媒体来源：直播");
  await app.press("label:复制信息摘要");
  expect(/播放进度|已缓冲至|播放速度/.test(app.clipboard()!)).toBe(false);
  await app.host.send("vod.back");
  expect(app.count("id:playback-info")).toBe(0);
  expect(app.count("label:退出全屏")).toBe(1);
  await app.host.send("vod.back");
  expect(app.count("label:全屏播放")).toBe(1);
});
