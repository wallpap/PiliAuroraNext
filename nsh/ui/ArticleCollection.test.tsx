import { expect, open, test } from "nsh/test";

const mid = "9007199254740993";
const id = "9007199254740995";
const url = "https://www.bilibili.com/read/mobile-readlist/rl" + id;
const guest = { accounts: [], revision: 1, roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} };
function collection(length = 2, title = "江南行记") {
  return { articleCollection: {
    id, title, author: "旅人", mid, cover: "https://i0.hdslb.com/cover.jpg", avatar: null,
    updateTime: 1700000000, articlesCount: length, words: 12345, read: 0, truncated: false,
    articles: Array.from({ length }, (_, index) => ({ id: String(index + 1), title: "游记第" + (index + 1) + "篇",
      summary: "沿河而行", view: 0, like: 23, reply: 4, cover: "https://i0.hdslb.com/river.jpg" })),
  } };
}
const article = (cv: string) => ({ article: {
  id: cv, title: "第" + cv + "篇正文", author: "旅人", mid, collection: { id, title: "江南行记" },
  truncated: false, blocks: [{ kind: "text", text: "岸边停着一艘小船" }],
} });

type Query = { action: string; input: string; mid: string; subject?: unknown };
async function start(options: {
  platform?: "windows" | "android";
  address?: string; detail: (value: string) => unknown; profile?: () => unknown; width?: number;
}) {
  const reads: string[] = [];
  const requests: Query[] = [];
  const app = await open("./App.tsx", {
    platform: options.platform ?? "windows", width: options.width ?? 320, height: 520, clock: {},
    host: { params: options.address ? { startVideo: options.address } : {}, handlers: {
      "profile.command": options.profile ?? (() => guest),
      "vod.query": (data: unknown) => {
        const q = data as Query;
        requests.push(q);
        if (q.action === "detail") {
          reads.push(q.input);
          return options.detail(q.input);
        }
        if (q.action === "creator") return { name: "作者名片", following: null, blocked: null };
        return { items: [], hasMore: false, count: 0, offset: null };
      },
    } },
  });
  return { app, reads, requests };
}

test("a readlist ID opens the collection, preserves the article grid on return and scopes browser links", async () => {
  const { app, reads, requests } = await start({ detail: address => address.startsWith("cv") ? article(address.slice(2)) : collection(40) });
  await app.type("id:vod-input", "RL" + id);
  await app.submit("id:vod-input");
  await app.waitFor("text:江南行记");
  expect(app.count("text:40 篇专栏 · 1.2万 字 · 0 次阅读")).toBe(1);
  expect(app.accessibility("label:游记第1篇")?.description).toBe("沿河而行，0 次阅读，23 次点赞，4 条评论");
  expect(app.layout("label:刷新文集")?.clipped).toBe(false);
  expect(app.layout("label:游记第1篇")!.width).toBeLessThanOrEqual(320);
  await app.press("label:复制链接");
  expect(app.clipboard()).toBe(url);
  await app.failOpenUrls(url);
  await app.press("label:浏览器打开");
  await app.waitFor("text:无法打开浏览器");
  expect(app.openedUrls()).toEqual([url]);
  await app.press("label:查看文集封面");
  await app.press("label:关闭图片");
  await app.scroll("id:article-collection", 1400);
  const position = app.layout("label:游记第13篇")!.y;
  await app.press("label:游记第13篇");
  await app.waitFor("text:第13篇正文");
  await app.press("label:复制链接");
  await app.waitFor("text:已复制专栏链接");
  expect(app.clipboard()).toBe("https://www.bilibili.com/read/cv13");
  await app.press("label:浏览器打开");
  expect(app.openedUrls()).toEqual([url, "https://www.bilibili.com/read/cv13"]);
  await app.press("label:评论");
  await app.press("id:vod-back");
  await app.press("label:查看文集：江南行记");
  await app.waitFor("label:游记第13篇");
  expect(app.layout("label:游记第13篇")!.y).toBe(position);
  expect(requests.some(q => q.action === "search")).toBe(false);
  expect(requests.filter(q => q.subject).map(q => q.subject)).toEqual([{ article: "13" }]);
  expect(reads).toEqual(["RL" + id, "cv13"]);
  await app.press("id:vod-back");
  await app.waitFor("id:vod-input");
});

test("Android cold and warm readlist links use the detail route and external actions use canonical HTTPS URLs", async () => {
  const cold = "https://m.bilibili.com/read/mobile-readlist/rl" + id + "?from=share";
  const warm = "https://bilibili.com/read/readlist/rl42/";
  const { app, reads } = await start({ platform: "android", address: cold, detail: address => {
    if (address === "cv1") return article("1");
    if (address === warm) return { articleCollection: { ...collection().articleCollection, id: "42", title: "北国行记" } };
    return collection();
  } });
  await app.waitFor("text:江南行记");
  await app.failOpenUrls(url);
  await app.press("label:外部打开");
  await app.waitFor("text:无法打开外部应用，请复制链接后用浏览器打开");
  await app.press("label:复制链接");
  expect(app.clipboard()).toBe(url);
  await app.press("label:游记第1篇");
  await app.waitFor("text:第1篇正文");
  await app.press("label:外部打开");
  expect(app.openedUrls()).toEqual([url, "https://www.bilibili.com/read/cv1"]);
  await app.host.send("vod.open", warm);
  await app.waitFor("text:北国行记");
  expect(reads).toEqual([cold, "cv1", warm]);
});

test("a reader restores its font and collection across creator navigation and a failed child request", async () => {
  let fail = true;
  const { app, reads, requests } = await start({ address: "cv1", width: 1050, detail: address => {
    if (address === "cv2" && fail) { fail = false; throw new Error("正文未能载入"); }
    return address.startsWith("cv") ? article(address.slice(2)) : collection();
  } });
  await app.press("label:大字号");
  await app.press("label:查看文集：江南行记");
  await app.waitFor("label:游记第2篇");
  expect(app.layout("label:游记第1篇")!.y).toBe(app.layout("label:游记第2篇")!.y);
  await app.press("label:进入旅人的空间");
  await app.waitFor("text:作者名片");
  expect(requests.filter(q => q.action === "creator").map(q => q.mid)).toEqual([mid]);
  await app.press("id:vod-back");
  await app.press("label:游记第2篇");
  await app.waitFor("text:正文未能载入");
  await app.press("label:重试");
  await app.waitFor("text:第2篇正文");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.waitFor("label:标准字号");
  await app.waitFor("text:第1篇正文");
  expect(reads).toEqual(["cv1", "rl" + id, "cv2", "cv2"]);
});

test("empty collections can be refreshed and an obsolete main account cannot reappear", async () => {
  let calls = 0;
  let revision = 1;
  let finish!: (value: unknown) => void;
  const { app, reads } = await start({ address: url,
    profile: () => ({ ...guest, revision, roles: [String(revision), null, null, null], roleRevisions: [revision, 0, 0, 0] }),
    detail: () => {
      if (++calls === 1) return collection(0);
      if (calls === 2) throw new Error("刷新遇到问题");
      if (calls === 3) return new Promise(resolve => { finish = resolve; });
      return collection(2, "新账号文集");
    },
  });
  await app.waitFor("text:暂无专栏");
  await app.press("label:刷新文集");
  await app.waitFor("text:刷新遇到问题");
  expect(app.count("text:江南行记")).toBe(1);
  await app.press("label:刷新文集");
  expect(app.accessibility("label:刷新文集")?.disabled).toBe(true);
  await app.setLifecycle("background");
  revision++;
  await app.setLifecycle("active");
  await app.waitFor("text:新账号文集");
  finish(collection(1, "旧账号文集"));
  await app.clock!.runFor(100);
  expect(app.count("text:旧账号文集")).toBe(0);
  expect(app.count("text:新账号文集")).toBe(1);
  expect(reads).toEqual([url, "rl" + id, "rl" + id, "rl" + id]);
});
