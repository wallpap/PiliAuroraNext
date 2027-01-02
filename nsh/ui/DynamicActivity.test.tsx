import { expect, open, test } from "nsh/test";

const id = "9007199254740993";
const post = {
  id, author: "甲", mid: "42", text: "夜航", pictures: [], like: { liked: false, count: 3 },
  reposts: 2, commentSubject: { dynamic: "9007199254740998" },
};
const person = { mid: "9007199254740994", author: "乙", level: 6, senior: true, sign: "记录飞行", avatar: null };
const src = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const repost = { ...person, id: "9007199254740995", published: "昨天", text: "照片", pictures: [src] };
type Query = {
  action: string; kind: string; page: number; offset: string | null;
  id: string; mid: string; roleRevision: number | null;
};

async function enter(reply: (q: Query) => unknown, guest = false) {
  const app = await open("./App.tsx", {
    width: guest ? 1060 : 320, height: guest ? 960 : 680, platform: guest ? "windows" : "android", clock: {},
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["42"], roles: [guest ? null : "42", null, null, null],
        roleRevisions: [8, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Query;
        if (q.action === "creator") return { name: "空间 " + q.mid };
        if (q.action === "dynamics") return { items: [post], offset: null };
        if (q.action === "dynamicDetail") return reply(q) ?? { ...post, id: q.id, text: "动态 " + q.id };
        return reply(q) ?? { items: [], hasMore: false, offset: null };
      },
    } },
  });
  if (guest) {
    await app.press("label:搜索");
    await app.type("id:vod-input", "42");
    await app.press("id:vod-submit");
    await app.press("label:打开 UID 42 的空间");
  }
  await app.press("label:动态");
  await app.press("label:甲的动态，夜航");
  await app.waitFor("text:动态 " + id);
  return app;
}

test("long originals and attached videos stay inside a narrow dynamic detail", async () => {
  const paragraph = "这是一段在竖屏下需要跨多行才能显示完整的原始动态，点击视频标题可以进入播放器。";
  const title = "测试视频的长标题需要保留两行，较窄的屏幕也要留出封面的位置";
  const video = { bvid: "BV1xx411c7mD", title, author: "乙", cover: null };
  const app = await enter(q => q.action === "dynamicDetail" ? {
    ...post, text: "动态 " + id, original: { ...post, id: "44", author: "乙", text: paragraph, video },
  } : undefined);
  const text = app.layout("text:" + paragraph)!;
  const card = app.layout("id:vod-card-" + video.bvid)!;
  expect(text.x + text.width <= 320 - 16).toBe(true);
  expect(text.height >= 2 * 23).toBe(true);
  expect(card.x + card.width <= 320 - 16).toBe(true);
  expect(app.layout("text:" + title)?.clipped).toBe(false);
});

test("activity tabs load lazily, retry with the same UID and page, and preserve the comment draft", async () => {
  const reads: unknown[] = [];
  const app = await enter(q => {
    if (q.action !== "dynamicActivity") return;
    reads.push([q.id, q.roleRevision, q.kind, q.page, q.offset]);
    if (q.kind === "reposts") return { items: [], total: 0, offset: null };
    if (q.page === 1) return { items: [person], total: 4, offset: person.mid };
    if (reads.length === 2) throw new Error("暂时离线");
    if (q.page === 2) return { items: [person], total: 4, offset: "81" };
    return { items: [{ ...person, mid: "82", author: "丙" }], total: 4, offset: person.mid };
  });
  expect(reads.length).toBe(0);
  await app.press("label:评论");
  await app.press("label:撰写评论");
  await app.type("label:评论内容", "草稿");
  await app.press("label:收起编辑器");
  await app.press("label:查看点赞列表");
  await app.waitFor("text:记录飞行");
  await app.waitFor("text:Lv.6+");
  await app.waitFor("text:4 赞");
  expect(app.layout("label:刷新互动列表")?.clipped).toBe(false);
  await app.waitFor("text:暂时离线");
  expect(reads.length).toBe(2);
  await app.press("label:重试");
  await app.waitFor("label:进入丙的空间");
  expect(app.count("label:进入乙的空间")).toBe(1);
  expect(app.count("label:加载更多")).toBe(0);
  await app.press("label:查看转发列表");
  await app.waitFor("text:暂无转发");
  await app.press("label:评论");
  await app.press("label:撰写评论");
  expect(app.value("label:评论内容")).toBe("草稿");
  await app.press("label:收起编辑器");
  await app.press("label:查看点赞列表");
  await app.waitFor("label:进入丙的空间");
  await app.host.send("vod.back");
  await app.waitFor("text:动态 " + id);
  expect(reads).toEqual([
    [id, 8, "likes", 1, null], [id, 8, "likes", 2, person.mid], [id, 8, "likes", 2, person.mid],
    [id, 8, "likes", 3, "81"], [id, 8, "reposts", 1, null],
  ]);
});

test("guest space reposts open pictures, participants and a nested dynamic while preserving the parent list", async () => {
  const reads: unknown[] = [];
  const app = await enter(q => {
    if (q.action !== "dynamicActivity") return;
    reads.push([q.id, q.roleRevision, q.kind, q.page, q.offset]);
    if (q.id !== id) return { items: [person], total: 1, offset: null };
    return q.page === 1 ? { items: [repost], total: 3, offset: "a/+==" } :
      { items: [repost, { ...repost, id: "45", text: "又转发", pictures: [] },
        { ...repost, id: null, mid: null, text: "旧记录", pictures: [] }], offset: null, total: 3 };
  }, true);
  expect(app.count("label:转发")).toBe(0);
  expect(app.count("label:点赞")).toBe(0);
  await app.press("label:查看转发列表");
  await app.waitFor("text:昨天");
  expect(app.layout("id:repost-" + repost.id + "-image-0")?.clipped).toBe(false);
  await app.press("label:乙的转发第 1 张图片");
  await app.waitFor("label:关闭图片");
  await app.host.send("vod.back");
  await app.press("label:进入乙的空间 >> nth=0");
  await app.waitFor("text:空间 " + person.mid);
  await app.press("id:vod-back");
  expect(app.accessibility("label:查看转发列表")?.selected).toBe(true);
  await app.waitFor("text:旧记录");
  expect(app.count("label:乙的转发，旧记录")).toBe(0);
  await app.press("label:乙的转发，照片");
  await app.waitFor("text:动态 " + repost.id);
  await app.press("label:查看点赞列表");
  expect(app.accessibility("label:查看点赞列表")?.selected).toBe(true);
  await app.waitFor("text:记录飞行");
  await app.host.send("vod.back");
  await app.waitFor("text:动态 " + repost.id);
  await app.host.send("vod.back");
  await app.waitFor("label:乙的转发，又转发");
  expect(app.count("label:乙的转发，照片")).toBe(1);
  await app.host.send("vod.back");
  await app.waitFor("text:动态 " + id);
  await app.press("id:vod-back");
  await app.waitFor("label:甲的动态，夜航");
  expect(reads).toEqual([
    [id, null, "reposts", 1, null], [id, null, "reposts", 2, "a/+=="], [repost.id, null, "likes", 1, null],
  ]);
});

test("late likes cannot overwrite a confirmed change and reposts reload only after publishing to this target", async () => {
  const reads: string[] = [];
  let late!: (page: unknown) => void;
  const app = await enter(q => {
    if (q.action === "setDynamicLike") return { state: "applied", liked: true, count: 4 };
    if (q.action === "publishDynamic") return { state: "published", id: "86" };
    if (q.action !== "dynamicActivity") return;
    reads.push(q.kind);
    if (reads.length === 1) return new Promise((resolve) => { late = resolve; });
    if (q.kind === "likes") return { items: [person], offset: null, total: 4 };
    return { items: [repost], offset: null, total: reads.length === 2 ? 2 : 3 };
  });
  await app.press("label:查看点赞列表");
  await app.press("label:查看转发列表");
  await app.waitFor("text:照片");
  await app.press("id:vod-back");
  await app.press("label:点赞");
  await app.waitFor("text:4 赞");
  late({ items: [{ ...person, author: "迟到" }], offset: "22", total: 9 });
  await app.clock!.runFor(50);
  expect(reads).toEqual(["likes", "reposts"]);
  await app.press("label:查看点赞列表");
  await app.waitFor("label:进入乙的空间");
  expect(app.count("text:迟到")).toBe(0);
  await app.press("id:vod-back");
  await app.press("label:转发");
  await app.press("label:确认转发");
  await app.waitFor("text:3 转发");
  expect(reads).toEqual(["likes", "reposts", "likes"]);
  await app.press("label:查看转发列表");
  await app.waitFor("text:照片");
  await app.press("label:查看点赞列表");
  await app.waitFor("label:进入乙的空间");
  expect(reads).toEqual(["likes", "reposts", "likes", "reposts"]);
});

test("a covered activity list defers further reads and abandons its cursor on refresh or exit", async () => {
  const pages: unknown[] = [];
  let pending!: (value: unknown) => void;
  const app = await enter(q => {
    if (q.action !== "dynamicActivity") return;
    if (q.kind === "likes") return { items: [person], total: 1, offset: null };
    pages.push([q.page, q.offset]);
    if (pages.length === 2) return { items: [repost], total: 8, offset: "C" };
    return new Promise(resolve => { pending = resolve; });
  });
  await app.press("label:查看转发列表");
  await app.press("label:查看点赞列表");
  pending({ items: [], total: 8, offset: "B" });
  await app.clock!.runFor(50);
  expect(pages).toEqual([[1, null]]);
  await app.press("label:查看转发列表");
  await app.waitFor("text:照片");
  const late = pending;
  await app.press("label:刷新互动列表");
  expect(pages).toEqual([[1, null], [2, "B"], [3, "C"], [1, null]]);
  late({ items: [repost], total: 8, offset: "D" });
  await app.clock!.runFor(50);
  expect(app.count("text:照片")).toBe(0);
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  pending({ items: [], total: 9, offset: "D" });
  await app.clock!.runFor(50);
  expect(pages.length).toBe(4);
  expect(app.count("label:甲的动态，夜航")).toBe(1);
});

test("switching activity tabs restores the visible row and a second tap returns to the start", async () => {
  const people = Array.from({ length: 50 }, (_, i) => ({ ...person, mid: String(i + 1), author: "读者 " + i }));
  const app = await enter(q => {
    if (q.action === "dynamicActivity") return q.kind === "likes"
      ? { items: people, total: people.length, offset: null } : { items: [], total: 0, offset: null };
  });
  await app.press("label:查看点赞列表");
  await app.waitFor("text:读者 0");
  await app.scroll("id:dynamic-activity-list", 1400);
  await app.clock!.runFor(400);
  await app.waitFor("text:读者 22");
  await app.press("label:查看转发列表");
  await app.waitFor("text:暂无转发");
  await app.press("label:查看点赞列表");
  await app.clock!.runFor(400);
  expect(app.layout("text:读者 22")?.clipped).toBe(false);
  await app.press("label:查看点赞列表");
  await app.clock!.runFor(800);
  expect(app.layout("text:读者 0")?.clipped).toBe(false);
});
