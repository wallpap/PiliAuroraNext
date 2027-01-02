import { expect, open, test } from "nsh/test";

const video = { bvid: "BV1Kb411W75N", title: "很长的视频标题，测试简介未展开时两行文字是否影响其他控件的布局", author: "作者甲", cover: null };
const parts = [{ cid: "11", number: 1, title: "第一节" }, { cid: "22", number: 2, title: "第二节" }];

async function launch(entries = parts, selected = "11", withCollection = false, relatedCount = 1, platform?: "android",
  safeArea?: { top: number; bottom: number; left: number; right: number }) {
  const media: string[] = [];
  const relations: unknown[] = [];
  const downloads: unknown[] = [];
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 840, clock: {}, platform, safeArea,
    host: { params: { startVideo: video.bvid }, handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: ["1", null, null, null], roleRevisions: [9, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; mid: string; cid: string; job: unknown; request: { kind: string } };
        switch (q.action) {
          case "detail": return { aid: "12", authorId: "42", video, parts: entries, selected, explicitPart: true, coinLimit: 2,
            collection: withCollection ? { title: "系列课程", sections: ["基础", "进阶"].map((title, i) => ({
              title, entries: [{ title: title + "课程", cid: parts[i].cid, bvid: video.bvid, address: video.bvid + i }],
            })) } : undefined,
            intro: { views: 123456, danmaku: 0, replies: 15000 }, description: "展开后的正文" };
          case "related": return Array.from({ length: relatedCount }, (_, index) => ({
            ...video, title: index ? "推荐视频" + index : "推荐视频", bvid: index ? "related-" + index : "BV1xx411c7mD",
            duration: 81, views: 300, danmaku: 7,
          }));
          case "creatorOverview": {
            const empty = { items: [], count: 0 };
            return { filters: [], videos: empty, favorites: empty, articles: empty, bangumi: empty, coins: empty, likes: empty };
          }
          case "creator":
            if (q.mid === "1") return { name: "主账号", avatar: null };
            reads.push(q.action);
            return { name: video.author, fans: 0, following: !!relations.length, blocked: false };
          case "setFollowing": relations.push(q); return true;
          case "media": return { ticket: media.push(q.cid), quality: 64, qualities: [32, 64, 80] };
          case "createDownload": downloads.push(q.job); return "job";
          case "startDownload": return true;
          case "resume": return null;
          case "messages": return q.request.kind === "unread" ? {} : 0;
          case "videoReaction": return { state: "current", snapshot: { like: true, dislike: false, coin: 0, favorite: false } };
          case "comments": case "creatorVideos": reads.push(q.action); return { items: [], hasMore: false, count: 0 };
          default: return { items: [], hasMore: false };
        }
      },
    } },
  });
  await app.waitFor("label:已点赞");
  return { app, media, reads, relations, downloads };
}

test("desktop keeps video information below the player while browsing comments", async () => {
  const { app } = await launch();
  await app.setViewport(1706, 890);
  await app.waitFor("label:相关视频");
  const info = app.layout("id:vod-intro")!;
  expect(info.width > 1250 && info.y > 680 && info.height >= 145).toBe(true);
  expect(app.layout("id:vod-related")!.x >= info.width).toBe(true);
  await app.press("label:评论");
  await app.waitFor("id:comment-list");
  expect(app.layout("id:vod-intro")!.y).toBe(info.y);
  expect(app.layout("id:comment-list")!.x >= info.width).toBe(true);
});

test("collection follows the current cid and recommendation cards expose the original video", async () => {
  const { app, media } = await launch(parts, "22", true);
  await app.setViewport(320, 690);
  await app.press("label:查看合集");
  await app.scroll("id:vod-intro", 800);
  expect(app.accessibility("label:进阶")?.selected).toBe(true);
  expect(app.accessibility("label:进阶课程")?.selected).toBe(true);
  expect(app.layout("label:进阶课程")!.y < app.layout("text:相关推荐")!.y).toBe(true);
  await app.press("label:基础");
  expect(app.accessibility("label:基础课程")?.selected).toBe(false);
  await app.press("label:收起合集");
  await app.waitFor("id:vod-card-BV1xx411c7mD");
  expect(app.layout("label:推荐视频")?.clipped).toBe(false);
  expect(app.count("text:300")).toBe(1);
  expect(app.count("text:7")).toBe(1);
  expect(media).toEqual(["22"]);
});

test("the video intro scrolls through all recommendations without an extra action", async () => {
  const { app } = await launch(parts, "11", false, 25);
  await app.waitFor("label:推荐视频");
  await app.scroll("id:vod-intro", 3400);
  await app.waitFor("label:推荐视频24");
  expect(app.layout("label:推荐视频24")?.clipped).toBe(false);
  expect(app.count("label:加载更多")).toBe(0);
  await app.press("label:简介");
  await app.clock!.runFor(500);
  expect(app.layout("label:关注")?.clipped).toBe(false);
  await app.setViewport(1706, 890);
  await app.waitFor("label:相关视频");
  await app.scroll("id:vod-related", 1800);
  expect(app.layout("label:推荐视频")?.clipped).toBe(true);
  await app.press("label:相关视频");
  await app.clock!.runFor(500);
  expect(app.layout("label:推荐视频")?.clipped).toBe(false);
  await app.press("label:评论");
  await app.waitFor("id:comment-list");
  await app.host.send("vod.back");
  await app.waitFor("id:vod-related");
  expect(app.accessibility("label:相关视频")?.selected).toBe(true);
});

test("Android scrolls a paused header into a resume bar, pins playback and expands it without replacing media", async () => {
  const { app, media } = await launch(parts, "11", false, 25, "android");
  const frame = { generation: 1, source: video.bvid + ":11", ready: true, playing: false, failed: false,
    videoWidth: 1920, videoHeight: 1080, positionMs: 13000, durationMs: 60000, message: "" };
  const height = () => app.layout("id:player-viewport")!.height;
  await app.host.send("preview.player-state", frame);
  expect(height()).toBe(180);
  await app.scroll("id:vod-intro", 72);
  expect(height()).toBe(108);
  await app.scroll("id:vod-intro", 180);
  expect(height()).toBe(56);
  expect(app.layout("label:继续播放")?.clipped).toBe(false);
  expect(app.count("id:player-controls")).toBe(0);
  await app.press("label:在播放页发弹幕");
  await app.waitFor("label:弹幕内容");
  await app.host.send("vod.back");
  expect(height()).toBe(56);
  await app.press("label:继续播放");
  await app.host.send("preview.player-state", { ...frame, playing: true });
  expect(height()).toBe(180);
  await app.scroll("id:vod-intro", 160);
  expect(height()).toBe(180);
  await app.host.send("preview.player-state", frame);
  expect(height()).toBe(180);
  await app.host.send("preview.player-state", { ...frame, playing: true, videoWidth: 720, videoHeight: 1280 });
  await app.scroll("id:vod-intro", height() - 180);
  expect(height()).toBe(180);
  await app.press("label:简介");
  await app.clock!.runFor(600);
  expect(height() > 400).toBe(true);
  expect(media).toEqual(["11"]);
});

test("Android portrait height uses the whole screen and short pages can collapse the player", async () => {
  const { app, media } = await launch(parts, "11", false, 0, "android", { top: 24, bottom: 24, left: 0, right: 0 });
  const frame = { generation: 1, source: video.bvid + ":11", ready: true, playing: true, failed: false,
    videoWidth: 720, videoHeight: 1280, positionMs: 13000, durationMs: 60000, message: "" };
  const height = () => app.layout("id:player-viewport")!.height;
  await app.host.send("preview.player-state", frame);
  expect(height()).toBe(546);
  await app.drag("id:vod-intro", { x: -123 });
  await app.waitFor("text:暂无评论");
  await app.clock!.runFor(300);
  expect(height()).toBe(546);
  const gap = () => app.layout("text:暂无评论")!.y - app.layout("label:评论")!.y;
  const initialGap = gap();
  await app.scroll("id:comment-list", 480);
  expect(height()).toBe(180);
  expect(gap()).toBe(initialGap);
  await app.host.send("preview.player-state", { ...frame, playing: false });
  await app.scroll("id:comment-list", 200);
  expect(height()).toBe(56);
  await app.press("label:评论");
  await app.clock!.runFor(600);
  expect(height()).toBe(546);
  await app.press("label:简介");
  await app.clock!.runFor(300);
  await app.scroll("id:vod-intro", 550);
  expect(height()).toBe(56);
  await app.press("label:简介");
  await app.clock!.runFor(600);
  expect(height()).toBe(546);
  expect(media).toEqual(["11"]);
});

test("Android can unfold the shared player from either tab before refreshing a short discussion", async () => {
  const { app, reads, media } = await launch(parts, "11", false, 0, "android");
  await app.host.send("preview.player-state", { generation: 1, source: video.bvid + ":11", ready: true,
    playing: false, failed: false, videoWidth: 720, videoHeight: 1280, positionMs: 3000, durationMs: 60000, message: "" });
  const height = () => app.layout("id:player-viewport")!.height;
  const expanded = height();
  const author = () => app.layout("label:关注")!.y - app.layout("label:简介")!.y;
  const original = author();
  await app.scroll("id:vod-intro", 320);
  await app.drag("id:vod-intro", { x: -115 });
  await app.waitFor("text:暂无评论");
  await app.clock!.runFor(300);
  expect(height()).toBe(expanded - 320);
  const gap = () => app.layout("text:暂无评论")!.y - app.layout("label:评论")!.y;
  const before = gap();
  await app.scroll("id:comment-list", -100);
  expect(height()).toBe(expanded - 220);
  expect(gap()).toBe(before);
  await app.scroll("id:comment-list", -220);
  expect(height()).toBe(expanded);
  expect(reads.filter(x => x === "comments").length).toBe(1);
  await app.scroll("id:comment-list", 560);
  expect(height()).toBe(56);
  await app.host.send("vod.back");
  await app.clock!.runFor(300);
  expect(author()).toBe(original);
  await app.scroll("id:vod-intro", -128);
  expect(height()).toBe(184);
  expect(author()).toBe(original);
  await app.scroll("id:vod-intro", -500);
  expect(height()).toBe(expanded);
  expect(media).toEqual(["11"]);
});

test("resuming a folded portrait video restores its full height without scrolling the recommendations", async () => {
  const { app, media } = await launch(parts, "11", false, 24, "android");
  const frame = { generation: 1, source: video.bvid + ":11", ready: true, playing: false, failed: false,
    videoWidth: 720, videoHeight: 1280, positionMs: 13000, durationMs: 60000, message: "" };
  const height = () => app.layout("id:player-viewport")!.height;
  await app.host.send("preview.player-state", frame);
  const expanded = height();
  await app.scroll("id:vod-intro", 930);
  expect(height()).toBe(56);
  const position = () => app.layout("label:推荐视频")!.y - app.layout("label:简介")!.y;
  const before = position();
  await app.press("label:继续播放");
  await app.host.send("preview.player-state", { ...frame, playing: true });
  await app.clock!.runFor(300);
  expect(height()).toBe(expanded);
  expect(position()).toBe(before);
  await app.scroll("id:vod-intro", 72);
  expect(height()).toBe(expanded - 72);
  expect(position()).toBe(before);
  expect(media).toEqual(["11"]);
});

test("Android tabs share a portrait player's height without padding an empty discussion or resetting the intro", async () => {
  const { app, media } = await launch(parts, "11", false, 24, "android");
  const frame = { generation: 1, source: video.bvid + ":11", ready: true, playing: false, failed: false,
    videoWidth: 720, videoHeight: 1280, positionMs: 13000, durationMs: 60000, message: "" };
  await app.host.send("preview.player-state", frame);
  const height = () => app.layout("id:player-viewport")!.height;
  const expanded = height();
  expect(expanded > 400).toBe(true);
  await app.press("label:评论");
  await app.waitFor("text:暂无评论");
  expect(height()).toBe(expanded);
  const gap = () => app.layout("text:暂无评论")!.y - app.layout("label:评论")!.y;
  const initialGap = gap();
  await app.press("label:简介");
  await app.scroll("id:vod-intro", 750);
  expect(height()).toBe(56);
  const before = app.layout("label:推荐视频4");
  await app.press("label:评论");
  await app.clock!.runFor(260);
  expect(height()).toBe(56);
  expect(gap()).toBe(initialGap);
  await app.host.send("vod.back");
  expect(height()).toBe(56);
  expect(app.layout("label:推荐视频4")).toEqual(before);
  await app.press("label:评论");
  await app.press("label:评论");
  await app.clock!.runFor(600);
  expect(height()).toBe(expanded);
  expect(media).toEqual(["11"]);
});

test("narrow intro keeps owner, statistics and six tools in bounds; comments preserve the expanded title", async () => {
  const { app, reads, media, relations } = await launch();
  expect(reads).toEqual(["creator"]);
  expect(app.count("text:评论 1.5万")).toBe(1);
  expect(app.layout("label:简介")!.width).toBe(96);
  expect(app.layout("label:评论")!.width).toBe(96);
  expect(app.layout("text:评论 1.5万")?.clipped).toBe(false);
  expect(app.count("label:123456 次播放，0 条弹幕")).toBe(1);
  expect(app.count("text:0 粉丝")).toBe(1);
  expect(app.count("text:展开后的正文")).toBe(0);
  expect(app.layout("label:关注")?.clipped).toBe(false);
  expect(app.accessibility("label:已点赞")?.selected).toBe(true);
  expect(app.count("label:一键三连")).toBe(0);
  for (const label of ["已点赞", "点踩", "投币", "收藏到…", "加入稍后再看", "私信分享"]) {
    const bounds = app.layout(`label:${label}`)!;
    expect(bounds.clipped).toBe(false);
    expect(bounds.width >= 44).toBe(true);
    expect(bounds.y).toBe(app.layout("label:已点赞")!.y);
  }
  await app.press("label:关注");
  await app.waitFor("label:取消关注");
  expect(relations).toEqual([{ action: "setFollowing", mid: "42", selected: true, roleRevision: 9 }]);
  await app.press("label:展开视频简介");
  await app.waitFor("text:展开后的正文");
  await app.press("label:评论");
  await app.waitFor("text:评论 0");
  await app.setViewport(854, 480);
  expect(app.layout("label:评论")!.x > app.layout("label:全屏播放")!.x).toBe(true);
  await app.press("label:简介");
  await app.waitFor("text:展开后的正文");
  await app.press("label:作者甲");
  await app.waitFor("text:暂无投稿");
  expect(app.count("label:取消关注")).toBe(1);
  expect(reads).toEqual(["creator", "comments", "creatorVideos"]);
  expect(media).toEqual(["11"]);
});

test("Android opens the full creator space above the video and returns through search without reloading media", async () => {
  const { app, media, relations } = await launch(parts, "11", false, 1, "android");
  await app.press("label:展开视频简介");
  expect(app.count("label:拉黑")).toBe(0);
  await app.press("label:作者甲");
  await app.waitFor("label:搜索空间");
  expect(app.count("id:vod-intro")).toBe(0);
  await app.press("label:关注");
  await app.waitFor("label:取消关注");
  await app.press("label:搜索空间");
  await app.host.send("vod.back");
  await app.waitFor("label:复制 UID");
  await app.host.send("vod.back");
  await app.waitFor("text:展开后的正文");
  expect(app.count("label:取消关注")).toBe(1);
  expect(app.count("label:拉黑")).toBe(0);
  expect(app.count("label:搜索空间")).toBe(0);
  expect(relations.length).toBe(1);
  expect(media).toEqual(["11"]);
});

test("the full part list opens near the selected part and back never restarts playback", async () => {
  const entries = Array.from({ length: 715 }, (_, i) => ({ number: i + 1, cid: String(i + 1), title: "长视频" }));
  const { app, media } = await launch(entries, "403");
  expect(app.layout("id:vod-part-403")?.clipped).toBe(false);
  await app.press("label:查看全部 715 集");
  expect(app.layout("id:vod-part-403")?.clipped).toBe(false);
  expect(app.layout("id:vod-part-403")!.width > 240).toBe(true);
  await app.host.send("vod.back");
  expect(app.count("id:vod-all-parts")).toBe(0);
  await app.press("label:查看全部 715 集");
  await app.press("id:vod-part-405");
  expect(app.count("id:vod-all-parts")).toBe(0);
  expect(app.layout("id:vod-part-405")?.clipped).toBe(false);
  expect(app.accessibility("id:vod-part-405")?.selected).toBe(true);
  expect(media).toEqual(["403", "405"]);
});

test("choosing a download quality neither changes playback nor queues a canceled choice", async () => {
  const { app, media, downloads } = await launch();
  await app.press("label:选择下载画质");
  await app.press("label:下载画质 1080P");
  await app.press("label:取消下载");
  expect(downloads).toEqual([]);
  await app.press("label:选择下载画质");
  expect(app.accessibility("label:下载画质 720P")?.selected).toBe(true);
  await app.setViewport(820, 300);
  expect(app.layout("label:确认下载 720P")?.clipped).toBe(false);
  await app.scroll("id:sheet-content", 300);
  await app.press("label:下载画质 480P");
  expect(app.layout("label:确认下载 480P")?.clipped).toBe(false);
  await app.press("label:确认下载 480P");
  await app.waitFor("text:已加入下载，可在下载页查看");
  expect(media).toEqual(["11"]);
  expect(downloads).toEqual([{ source: video.bvid, cid: "11", quality: 32, title: video.title, part: "P1 第一节" }]);
});

test("part selection and download use the same confirmed source, not the old notice", async () => {
  const { app, media, downloads } = await launch();
  await app.press("id:vod-part-1");
  await app.press("label:选择下载画质");
  await app.press("label:确认下载 720P");
  await app.waitFor("text:已加入下载，可在下载页查看");
  await app.press("id:vod-part-2");
  expect(app.count("text:已加入下载，可在下载页查看")).toBe(0);
  expect(app.accessibility("id:vod-part-1")?.selected).toBe(false);
  expect(app.accessibility("id:vod-part-2")?.selected).toBe(true);
  expect(app.count("text:正在播放：P2 第二节")).toBe(1);
  await app.press("label:选择下载画质");
  await app.press("label:确认下载 720P");
  await app.waitFor("text:已加入下载，可在下载页查看");
  expect(media).toEqual(["11", "22"]);
  expect(downloads).toEqual(parts.map((part) => ({ source: video.bvid, cid: part.cid, quality: 64,
    title: video.title, part: `P${part.number} ${part.title}` })));
});

test("swiping the Android episode strip does not switch detail tabs or reload the video", async () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({ number: i + 1, cid: String(i + 1), title: "分集" + i }));
  const { app, reads, media } = await launch(entries, "1", false, 1, "android");
  await app.drag("id:vod-parts", { x: -120 });
  expect(app.accessibility("label:简介")?.selected).toBe(true);
  expect(reads).toEqual(["creator"]);
  await app.drag("label:展开视频简介", { x: -90 });
  await app.waitFor("id:comment-list");
  expect(media).toEqual(["1"]);
});
