import { expect, open, test } from "nsh/test";
import { createPlaybackSession } from "./PlaybackSession";

const id = "9007199254740999";
const lessons = [
  { id: "22", title: "先导片", subtitle: "视频课", label: "全集试看", playable: true },
  { id: "23", title: "后期调色", subtitle: "视频课", label: "", playable: false },
  { id: "24", title: "结语", subtitle: "视频课", label: "", playable: true },
];
const parts = [
  { number: 1, episodeId: "22", cid: "97", title: lessons[0].title },
  { number: 3, episodeId: "24", cid: "98", title: lessons[2].title },
];
const detail = {
  video: { bvid: "", title: "光影课堂", cover: null, author: "讲师" },
  parts, isSeason: true, selected: "22", explicitPart: false, description: "布光和拍摄",
  course: { id, status: "共 3 课时", lessons },
};
type Query = { action: string; kind: string; mid: string; id: string; input: string; seasonId: string;
  page: number; cid: string; roleRevision: number | null; subject: unknown };

test("creator courses keep lesson permissions and comments separate from bangumi and video actions", async () => {
  const requests: unknown[] = [];
  const app = await open("./App.tsx", { width: 1060, height: 850, platform: "windows", clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["42"], roles: ["42", null, null, null],
        roleRevisions: [7, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "creator") return { name: "讲师" };
        if (q.action === "creatorListing") {
          requests.push([q.kind, q.mid, q.page, q.roleRevision]);
          return { items: [{ id, title: "光影课堂", status: "共 3 课时", cover: null, badge: "试看" }], hasMore: false };
        }
        if (q.action === "detail") { requests.push(q.input); return detail; }
        if (q.action === "courseMedia") {
          requests.push([q.seasonId, q.id, q.cid]);
          return { ticket: requests.length, quality: 64 };
        }
        if (q.action === "comments") {
          requests.push([q.subject, q.roleRevision]);
          return { items: [], count: 0, offset: null, hasMore: false };
        }
        if (["episodeMedia", "episodeResume", "seasonFollow", "media", "report"].includes(q.action)) requests.push(q.action);
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的空间 UID 42");
  await app.press("label:课堂");
  await app.press("id:vod-card-pugvss" + id);
  await app.waitFor("text:课程目录");
  expect(app.accessibility("label:先导片")?.selected).toBe(true);
  expect(app.enabled("label:后期调色")).toBe(false);
  expect(app.count("label:选择下载画质")).toBe(0);
  await app.press("label:评论");
  await app.waitFor("text:暂无评论");
  await app.press("label:简介");
  await app.press("label:结语");
  await app.press("label:评论");
  await app.waitFor("text:暂无评论");
  await app.host.send("vod.back");
  await app.host.send("vod.back");
  await app.waitFor("id:vod-card-pugvss" + id);
  expect(requests).toEqual([
    ["course", "42", 1, 7], "pugvss" + id, [id, "22", "97"], [{ course: "22" }, 7],
    [id, "24", "98"], [{ course: "24" }, 7],
  ]);
});

test("a locked deep link opens the syllabus and only an explicit playable selection loads media", async () => {
  const reads: string[] = [];
  const app = await open("./App.tsx", { width: 360, height: 810, clock: {}, host: {
    params: { startVideo: "https://www.bilibili.com/cheese/play/ep23" },
    handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "detail") return { ...detail, selected: "", explicitPart: true };
        if (q.action === "courseMedia") return { ticket: reads.push(q.id) };
        return { items: [], hasMore: false };
      },
    },
  } });
  await app.waitFor("text:所选课时暂不可播放");
  expect(app.count("id:vod-player-column")).toBe(0);
  expect(reads).toEqual([]);
  await app.press("label:先导片");
  await app.waitFor("id:vod-player-column");
  expect(reads).toEqual(["22"]);
});

test("course quality changes and native frames use the course episode key", async () => {
  const reads: unknown[] = [];
  const playback = createPlaybackSession(() => null, async query => {
    reads.push(query);
    return { ticket: reads.length, quality: reads.length === 1 ? 64 : 80, qualities: [64,80] };
  });
  await playback.select(detail, parts[0]);
  const frame = { generation: 1, source: "ep22:97", ready: true, playing: true, failed: false,
    positionMs: 5000, durationMs: 90000, message: "" };
  expect(playback.observe(frame)).toBe(false);
  expect(playback.observe({ ...frame, source: "pugvep22:97" })).toBe(true);
  await playback.changeQuality(80);
  expect(playback.plan()?.positionMs).toBe(5000);
  expect(reads[1]).toEqual({ action: "courseMedia", seasonId: id, id: "22", cid: "97", quality: 80, line: 0 });
  playback.close();
});
