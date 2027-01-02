import { expect, open, test, type Platform } from "nsh/test";
import { createCommentSession, type Comment, type CommentQuery as Query } from "./CommentSession";

const aid = "9007199254740993";
const root = "9007199254740995";
const child = "9007199254740997";
const row = (id: string, message: string, options: Partial<Comment> = {}): Comment => ({
  id, message, author: `用户${id}`, vote: "none", ownUid: null, pinned: false, replies: 0, likes: 0, ...options,
});
const top = row(root, "主评论", { replies: 1, author: "楼主", likes: 5 });
const reply = row(child, "楼中楼回复", { author: "访客" });
const page = (items: Comment[], hasMore = false, offset: string | null = null) => ({
  items, hasMore, offset, count: items.length,
});

async function launch(handler: (q: Query) => unknown, signedIn = true, width = 390, height = 860, platform?: Platform) {
  const app = await open("./App.tsx", {
    width, height, platform, clock: {},
    host: { params: { startVideo: "av1234" }, handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: [signedIn ? "1" : null, null, null, null],
        roleRevisions: [9, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as Record<string, unknown>;
        switch (q.action) {
          case "detail": return { aid, description: "", selected: "44",
            video: { bvid: "BV1Kb411W75N", title: "评论测试", author: "作者", cover: null },
            parts: [{ cid: "44", number: 1, title: "开头" }] };
          case "media": return { ticket: 1, quality: 64, qualities: [64] };
          case "messages": return (q.request as { kind: string }).kind === "unread" ? {} : 0;
          case "resume": return null;
          case "related": return [];
          case "videoReaction": return { state: "current", snapshot: { like: false, coin: 0, favorite: false } };
          case "commentWrite": case "comments":
            if ((q.subject as { video?: string })?.video !== aid || q.roleRevision !== (signedIn ? 9 : null)) throw new Error("评论归属错误");
            return handler(data as Query);
          default: return page([]);
        }
      },
    } },
  });
  await app.waitFor("label:评论");
  return app;
}

const picture = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

test("comment emotes stay inline in threads and copy as their original text", async () => {
  const small = { text: "[笑+]", size: 20, url: picture } as const;
  const large = { text: "[大]", size: 40, url: picture } as const;
  const app = await launch((q) => q.action === "comments" && q.root
    ? page([{ ...reply, message: "回复[大]结束", emotes: [large] }])
    : page([{ ...top, message: "🙂[笑+][笑+]内容[未知]", emotes: [small] }]), true, 320, 900, "windows");
  await app.press("label:评论");
  expect(app.count("label:[笑+]")).toBe(2);
  expect(app.count("text:🙂\uFFFC\uFFFC内容[未知]")).toBe(1);
  await app.drag("text:🙂\uFFFC\uFFFC内容[未知]", { x: -160 });
  await app.keyboard.press("mod+a");
  await app.keyboard.press("mod+c");
  expect(app.clipboard()).toBe("🙂[笑+][笑+]内容[未知]");
  await app.press("label:1 条回复");
  await app.waitFor("label:[大]");
  expect(app.layout("label:[大]")!.height).toBe(40);
  expect(app.count("label:[笑+]")).toBe(2);
});

test("a failed comment emote falls back to the original token", async () => {
  const url = "https://i0.hdslb.com/emote.png";
  const app = await launch(() => page([{ ...top, message: "前[坏]后",
    emotes: [{ text: "[坏]", size: 20, url }] }]));
  await app.failImages(url);
  await app.press("label:评论");
  await app.waitFor("text:前[坏]后");
});

test("Android retries inline emotes independently and restores text after the last image fails", async () => {
  const url = "https://i0.hdslb.com/missing.webp";
  const gif = "https://i0.hdslb.com/missing.gif";
  const app = await launch(() => page([{ ...top, message: "前[大]中[坏]后", emotes: [
    { text: "[大]", size: 40, url, fallback: [gif, picture] },
    { text: "[坏]", size: 20, url, fallback: [gif] },
  ] }]), true, 360, 840, "android");
  await app.failImages("https://i0.hdslb.com/missing.*");
  await app.press("label:评论");
  await app.waitFor("text:前\uFFFC中[坏]后");
  expect(app.layout("label:[大]")?.height).toBe(40);
  expect(app.count("label:[坏]")).toBe(0);
});

test("picture comments open at the tapped index and preserve the original in a reply thread", async () => {
  const app = await launch((q) => q.action === "comments" && q.root ? page([reply])
    : page([{ ...top, pictures: [picture, picture] }]), true, 360, 900);
  await app.press("label:评论");
  await app.press("label:楼主的评论第 2 张图片");
  await app.waitFor("text:图片 2 / 2");
  await app.press("label:关闭图片");
  await app.press("label:1 条回复");
  await app.waitFor("text:楼中楼回复");
  await app.press("label:楼主的评论第 1 张图片");
  await app.waitFor("text:图片 1 / 2");
  await app.press("label:关闭图片");
  await app.waitFor("label:返回评论列表");
});

test("narrow comments keep long authors and compact counts clear of vote and delete targets", async () => {
  const mine = row(root, "主评论", { author: "长昵称".repeat(20), ownUid: "1", pinned: true,
    created: 1700049600, likes: 123456, replies: 234567 });
  const app = await launch(() => page([mine]), true, 320, 800);
  await app.press("label:评论");
  expect(app.count("text:置顶")).toBe(1);
  expect(app.count("text:12.3万")).toBe(1);
  expect(app.count("label:赞 123456")).toBe(1);
  expect(app.count("label:234567 条回复")).toBe(1);
  const y = app.layout(`id:comment-like-${root}`)!.y;
  for (const tool of ["like", "dislike", "thread", "delete"]) {
    const bounds = app.layout(`id:comment-${tool}-${root}`)!;
    expect(bounds.clipped).toBe(false);
    expect(bounds.y).toBe(y);
    expect(bounds.width >= 44 && bounds.height >= 44).toBe(true);
  }
});

test("article comments retain their draft and thread without starting playback", async () => {
  const requests: Query[] = [];
  const other: string[] = [];
  const app = await open("./App.tsx", {
    width: 390, height: 800,
    host: { params: { startVideo: `cv${aid}` }, handlers: {
      "profile.command": { revision: 1, accounts: ["1"], roles: ["1", null, null, null],
        roleRevisions: [9, 0, 0, 0], preferences: {} },
      "vod.query": (data: unknown) => {
        const q = data as { action: string };
        if (q.action === "detail") return { article: { id: aid, title: "专栏", author: "作者",
          blocks: [{ kind: "text", text: "文章正文" },
              ...Array.from({ length: 60 }, (_, i) => ({ kind: "text", text: `第 ${i + 1} 段` }))],
            truncated: false } };
        if (q.action === "comments" || q.action === "commentWrite") {
          const query = data as Query;
          requests.push(query);
          if (query.action === "comments") return page(query.root ? [reply] : [top]);
          return { state: "confirmed", item: row("77", "专栏回复", { ownUid: "1" }) };
        }
        if (q.action === "media" || q.action === "resume") other.push(q.action);
        return page([]);
      },
    } },
  });
  await app.waitFor("text:文章正文");
  expect(requests.length).toBe(0);
  await app.press("label:评论");
  await app.press(`id:comment-thread-${root}`);
  await app.type("label:回复评论", "专栏回复");
  await app.press("label:收起评论");
  await app.waitFor("text:文章正文");
  await app.press("label:评论");
  expect(app.value("label:回复评论")).toBe("专栏回复");
  await app.setViewport(1160, 750);
  await app.waitFor("text:文章正文");
  expect(app.layout("id:article-body")!.width > 600).toBe(true);
  expect(app.layout("id:comment-list")!.width < 460).toBe(true);
  await app.setViewport(320, 600);
  expect(app.layout("label:收起评论")?.clipped).toBe(false);
  expect(app.layout("label:发布回复")?.clipped).toBe(false);
  expect(app.value("label:回复评论")).toBe("专栏回复");
  await app.press("label:发布回复");
  await app.press("id:vod-back");
  await app.waitFor("text:主评论");
  await app.press("id:vod-back");
  await app.waitFor("text:文章正文");
  await app.waitFor("text:第 6 段");
  await app.scroll("id:article-body", 1200);
  const marker = Array.from({ length: 60 }, (_, i) => `text:第 ${i + 1} 段`)
    .find((selector) => app.layout(selector)?.clipped === false);
  expect(!!marker && marker !== "text:第 1 段").toBe(true);
  await app.press("label:评论");
  await app.press("label:收起评论");
  expect(app.layout(marker!)?.clipped).toBe(false);
  expect(other).toEqual([]);
  expect(requests.map((q) => q.subject)).toEqual(Array(3).fill({ article: aid }));
  expect(requests[2]).toEqual({ action: "commentWrite", subject: { article: aid }, roleRevision: 9,
    request: { kind: "publish", root, parent: root, message: "专栏回复" } });
});

test("reselecting the video comments tab returns to the first row without fetching again", async () => {
  const items = Array.from({ length: 45 }, (_, i) => row(String(i + 1), String(i + 1)));
  let requests = 0;
  const app = await launch(() => {
    requests++;
    return page(items);
  }, false);
  await app.press("label:评论");
  await app.scroll("id:comment-list", 1450);
  expect(app.layout("id:comment-thread-1")?.clipped === false).toBe(false);
  await app.press("label:评论");
  await app.clock!.runFor(500);
  expect(app.layout("id:comment-thread-1")?.clipped).toBe(false);
  await app.press("label:简介");
  expect(app.accessibility("label:简介")?.selected).toBe(true);
  await app.press("label:评论");
  expect(app.layout("id:comment-thread-1")?.clipped).toBe(false);
  expect(requests).toBe(1);
});

test("comments open lazily and keep the main viewport across replies, ordering and closing", async () => {
  const reads: string[] = [];
  const items = Array.from({ length: 45 }, (_, i) => row(String(i + 1), `评论 ${i + 1}`));
  const app = await launch((q) => {
    if (q.action !== "comments") throw new Error("unexpected write");
    reads.push(q.root ?? (q.hot ? "hot" : "new"));
    return page(q.root ? [reply] : q.hot ? items : [row("55", "最新评论")]);
  }, false);
  expect(reads).toEqual([]);
  await app.press("label:评论");
  expect(app.count("label:发表评论")).toBe(0);
  expect(app.count("id:comment-like-1")).toBe(0);
  await app.scroll("id:comment-list", 1450);
  const selected = items.find((item) => app.layout(`id:comment-thread-${item.id}`)?.clipped === false);
  expect(Number(selected?.id) > 6).toBe(true);
  const button = `id:comment-thread-${selected!.id}`;
  await app.press(button);
  await app.waitFor("text:楼中楼回复");
  await app.press("id:vod-back");
  expect(app.layout(button)?.clipped).toBe(false);
  await app.press("label:切换到最新");
  await app.waitFor("text:最新评论");
  await app.press("label:切换到最热");
  expect(app.layout(button)?.clipped).toBe(false);
  expect(app.accessibility("label:评论")?.selected).toBe(true);
  await app.press("label:简介");
  expect(app.accessibility("label:简介")?.selected).toBe(true);
  await app.press("label:评论");
  expect(app.layout(button)?.clipped).toBe(false);
  await app.press("id:vod-back");
  expect(app.count("label:评论")).toBe(1);
  expect(reads).toEqual(["hot", selected!.id, "new"]);
});

test("refreshing a short reply thread replaces a pending next page without losing its draft", async () => {
  const reads: number[] = [];
  let late!: (result: unknown) => void;
  const app = await launch(q => {
    if (q.action !== "comments") throw new Error("unexpected write");
    if (!q.root) return page([top]);
    reads.push(q.page);
    if (q.page === 2) return new Promise(resolve => { late = resolve; });
    return reads.length === 1 ? page([reply], true) : page([row("42", "刷新后回复")]);
  });
  await app.press("label:评论");
  await app.press(`id:comment-thread-${root}`);
  await app.type("label:回复评论", "保留草稿");
  await app.press("label:刷新评论");
  await app.waitFor("text:刷新后回复");
  late(page([reply], true));
  await app.clock!.runFor(50);
  expect(reads).toEqual([1, 2, 1]);
  expect(app.count("text:楼中楼回复")).toBe(0);
  expect(app.value("label:回复评论")).toBe("保留草稿");
});

test("nested replies submit the selected parent and keep independent drafts and the main count", async () => {
  const requests: Query[] = [];
  const app = await launch((q) => {
    requests.push(q);
    if (q.action === "comments") return page(q.root ? [reply] : [top]);
    return { state: "confirmed", item: row("99", "我的回复", { ownUid: "1" }) };
  });
  await app.press("label:评论");
  await app.type("label:评论内容", "主草稿");
  await app.press(`id:comment-thread-${root}`);
  expect(app.layout("text:原评论")?.clipped).toBe(false);
  expect(app.layout("text:主评论")?.clipped).toBe(false);
  await app.type("label:回复评论", "回复楼主");
  await app.press(`id:comment-reply-${child}`);
  await app.type("label:回复评论", "我的回复");
  await app.press("id:vod-back");
  expect(app.value("label:回复评论")).toBe("回复楼主");
  await app.press(`id:comment-reply-${child}`);
  expect(app.value("label:回复评论")).toBe("我的回复");
  await app.press("label:发布回复");
  expect(app.value("label:回复评论")).toBe("");
  expect(app.count("text:我的回复")).toBe(1);
  await app.press("label:返回评论列表");
  expect(app.value("label:评论内容")).toBe("主草稿");
  expect(app.count("label:2 条回复")).toBe(1);
  expect(requests.length).toBe(3);
  expect(requests[2]).toEqual({ action: "commentWrite", subject: { video: aid }, roleRevision: 9,
    request: { kind: "publish", root, parent: child, message: "我的回复" } });
});

test("archive failures preserve the confirmed post and deletion refresh without resubmitting", async () => {
  const operations: string[] = [];
  const item = row("99", "已发送的评论", { ownUid: "1" });
  const app = await launch((q) => {
    if (q.action === "comments") {
      operations.push("read");
      return page([]);
    }
    operations.push(q.request.kind);
    return { state: "confirmed", item: q.request.kind === "publish" ? item : null, archiveError: "本机评论记录更新失败" };
  }, true, 320);
  await app.press("label:评论");
  await app.type("label:评论内容", item.message);
  await app.press("label:发表评论");
  expect(app.layout("text:已发布，本机记录保存失败")?.clipped).toBe(false);
  expect(app.value("label:评论内容")).toBe("");
  expect(app.count("text:已发送的评论")).toBe(1);
  expect(app.count("label:刷新并核对")).toBe(0);
  await app.press("id:comment-delete-99");
  await app.press("label:确认删除评论");
  await app.waitFor("text:暂无评论");
  expect(app.layout("text:已删除评论，本机记录清理失败")?.clipped).toBe(false);
  expect(operations).toEqual(["read", "publish", "delete", "read"]);
});

test("votes synchronize both orders and deletion is confirmed before invalidating their numbered pages", async () => {
  const requests: unknown[] = [];
  let removed = false;
  const app = await launch((q) => {
    if (q.action === "comments") {
      requests.push(q.hot ? "hot" : "new");
      return page(removed ? [] : [{ ...top, ownUid: "1" }]);
    }
    requests.push(q.request);
    if (q.request.kind === "delete") removed = true;
    return { state: "confirmed" };
  }, true, 1150, 800);
  await app.press("label:评论");
  await app.press("label:切换到最新");
  await app.press(`id:comment-like-${root}`);
  await app.press("label:切换到最热");
  expect(app.count("label:已赞 6")).toBe(1);
  await app.press(`id:comment-dislike-${root}`);
  expect(app.count("label:赞 5")).toBe(1);
  await app.press(`id:comment-dislike-${root}`);
  await app.press(`id:comment-delete-${root}`);
  await app.host.send("vod.back");
  expect(removed).toBe(false);
  await app.press(`id:comment-delete-${root}`);
  await app.press("label:确认删除评论");
  await app.waitFor("text:暂无评论");
  expect(requests).toEqual(["hot", "new", { kind: "like", id: root, enabled: true },
    { kind: "dislike", id: root, enabled: true }, { kind: "dislike", id: root, enabled: false },
    { kind: "delete", id: root, author: "1" }, "hot"]);
  await app.press("label:切换到最新");
  expect(requests[7]).toBe("new");
  expect(app.count("text:主评论")).toBe(0);
});

test("a rejected post remains editable and a lost receipt requires a successful read and manual review", async () => {
  let attempts = 0;
  let reads = 0;
  const app = await launch((q) => {
    if (q.action === "comments") {
      if (++reads === 2) throw new Error("刷新失败");
      return page([]);
    }
    if (++attempts === 1) return { state: "rejected", message: "未通过审核" };
    if (attempts === 2) throw new Error("响应丢失");
    return { state: "confirmed", item: null };
  });
  await app.press("label:评论");
  await app.type("label:评论内容", "保留");
  await app.press("label:发表评论");
  expect(app.count("text:未通过审核")).toBe(1);
  await app.type("label:评论内容", "草稿");
  await app.press("label:发表评论");
  await app.press("label:刷新并核对");
  expect(app.count("text:刷新失败")).toBe(1);
  expect(app.count("label:已核对，继续编辑")).toBe(0);
  await app.press("label:重试");
  expect(app.value("label:评论内容")).toBe("保留草稿");
  expect(attempts).toBe(2);
  await app.press("label:已核对，继续编辑");
  await app.press("label:发表评论");
  expect(app.value("label:评论内容")).toBe("");
  expect(attempts).toBe(3);
  expect(reads).toBe(4);
});

test("a refresh keeps confirmed rows until a successful replacement and never unlocks an unknown vote on failure", async () => {
  let writes = 0;
  let reads = 0;
  const app = await launch((q) => {
    if (q.action === "commentWrite") {
      ++writes;
      return { state: "unknown" };
    }
    if (++reads === 2) throw new Error("读取失败");
    return page([reads > 2 ? { ...top, likes: 6, vote: "like" } : top]);
  });
  await app.press("label:评论");
  await app.press(`id:comment-like-${root}`);
  await app.press("label:刷新并核对");
  expect(app.count("text:主评论")).toBe(1);
  expect(app.count("text:读取失败")).toBe(1);
  await app.press("label:简介");
  await app.press("label:评论");
  await app.press("label:切换到最新");
  expect(app.count("label:已赞 6")).toBe(1);
  await app.press("label:切换到最热");
  await app.press("label:刷新并核对");
  expect(app.count("label:已赞 6")).toBe(1);
  expect(writes).toBe(1);
});

test("comment drafts survive full screen, picture in picture and resizing but not a new detail", async () => {
  let reads = 0;
  const app = await launch(() => { ++reads; return page([top]); });
  await app.press("label:评论");
  await app.type("label:评论内容", "草稿");
  await app.press("label:全屏播放");
  expect(app.count("id:comment-list")).toBe(0);
  await app.host.send("vod.back");
  await app.setViewport(1060, 710);
  await app.host.send("vod.pip-state", true);
  expect(app.count("id:comment-list")).toBe(0);
  await app.host.send("vod.pip-state", false);
  await app.setViewport(740, 360);
  expect(app.layout("id:comment-list")!.height > 90).toBe(true);
  await app.setViewport(360, 720);
  expect(app.value("label:评论内容")).toBe("草稿");
  expect(app.layout("label:发表评论")?.clipped).toBe(false);
  expect(reads).toBe(1);
  await app.host.send("vod.open", "av9999");
  await app.press("label:评论");
  expect(app.value("label:评论内容")).toBe("");
  expect(reads).toBe(2);
});

test("guest pagination retries the exact offset, preserves pinned rows and stops on a cursor cycle", async () => {
  const reads: [number, string][] = [];
  const app = await launch((q) => {
    if (q.action !== "comments") throw new Error("unexpected write");
    reads.push([q.page, q.offset]);
    if (q.page === 1) return page([{ ...top, pinned: true }], true, "token-a");
    if (reads.length === 2) throw new Error("翻页失败");
    if (q.page === 2) return page([top], true, "token-b");
    return page([reply], true, "token-a");
  }, false);
  await app.press("label:评论");
  await app.waitFor("text:翻页失败");
  expect(reads).toEqual([[1, ""], [2, "token-a"]]);
  await app.press("label:重试");
  expect(reads).toEqual([[1, ""], [2, "token-a"], [2, "token-a"], [3, "token-b"]]);
  expect(app.count("text:主评论")).toBe(1);
  expect(app.count("text:楼主")).toBe(1);
  expect(app.count("text:置顶")).toBe(1);
  expect(app.count("text:楼中楼回复")).toBe(1);
  expect(app.count("label:加载更多评论")).toBe(0);
});

test("scrolling to the comment tail continues automatically through five empty pages", async () => {
  const reads: number[] = [];
  const app = await launch((q) => {
    if (q.action !== "comments") throw new Error("unexpected write");
    reads.push(q.page);
    if (q.page === 1) return page(Array.from({ length: 20 }, (_, i) => row(String(i + 1), "行" + i)), true);
    return q.page < 7 ? page([], true) : page([top]);
  });
  await app.press("label:评论");
  expect(reads).toEqual([1]);
  await app.scroll("id:comment-list", 4200);
  await app.waitFor("text:主评论");
  expect(reads).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

function controlled() {
  const requests: Query[] = [];
  const pending: ((value: unknown) => void)[] = [];
  const session = createCommentSession({ video: aid }, 9, <T,>(request: Query) => {
    requests.push(request);
    return new Promise<T>((resolve) => pending.push((value) => resolve(value as T)));
  });
  const reply = async (index: number, value: unknown) => {
    pending[index](value);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { session, requests, reply };
}

test("covered lists suspend backfill and disposed threads cannot request more or publish late pages", async () => {
  const { session, requests, reply: resolve } = controlled();
  session.setVisible(true);
  session.setVisible(false);
  await resolve(0, page([], true));
  expect(requests.length).toBe(1);
  session.setVisible(true);
  await Promise.resolve();
  await resolve(1, page([top]));
  session.openThread(top);
  const thread = session.active();
  session.closeThread();
  await resolve(2, page([reply], true));
  expect(thread.items()).toEqual([]);
  expect(session.active().items()).toEqual([top]);
  expect(requests.length).toBe(3);
  session.dispose();
});

test("confirmed votes and new comments survive a covered read without duplicating its echo", async () => {
  const { session, reply: resolve } = controlled();
  session.setVisible(true);
  session.switchSort(false);
  await resolve(1, page([top]));
  const vote = session.vote(top, "like");
  await resolve(2, { state: "confirmed" });
  await vote;
  session.edit("新增");
  const item = row("87", "新增", { ownUid: "1" });
  const publication = session.publish();
  await resolve(3, { state: "confirmed", item });
  await publication;
  await resolve(0, page([top, item]));
  session.switchSort(true);
  const reader = session.active();
  expect(reader.items()).toEqual([item, top]);
  expect(reader.current(top).likes).toBe(6);
  expect(reader.current(top).vote).toBe("like");
  session.dispose();
});

test("a stale role cannot publish a late receipt or trigger a follow-up read", async () => {
  const { session, requests, reply: resolve } = controlled();
  session.setVisible(true);
  await resolve(0, page([top]));
  session.edit("待发布");
  const send = session.publish();
  await session.publish();
  session.edit("忽略迟到输入");
  expect(requests.length).toBe(2);
  session.dispose();
  await resolve(1, { state: "confirmed", item: null, archiveError: "本机评论记录更新失败" });
  await send;
  session.setVisible(true);
  expect(session.notice()).toBe("");
  expect(requests.length).toBe(2);
});

test("filter changes invalidate both orders without losing the draft or accepting a stale page", async () => {
  const { session, requests, reply: resolve } = controlled();
  session.setVisible(true);
  session.edit("主草稿");
  session.switchSort(false);
  await resolve(1, page([top]));
  session.setVisible(false);
  session.invalidate();
  await resolve(0, page([top]));
  expect(session.active().items()).toEqual([]);
  expect(requests.length).toBe(2);
  session.setVisible(true);
  await Promise.resolve();
  await resolve(2, page([]));
  session.switchSort(true);
  await Promise.resolve();
  await resolve(3, page([]));
  expect(session.active().items()).toEqual([]);
  expect(session.draft().text).toBe("主草稿");
  session.dispose();
});

test("disabled video and season replies have no hidden swipe target or background requests", async () => {
  for (const isSeason of [false, true]) {
    const reads: unknown[] = [];
    const app = await open("./App.tsx", { platform: "android", width: 390, height: 844, clock: {},
      host: { params: { startVideo: isSeason ? "ss11" : "av1234" }, handlers: {
        "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences: {
          showVideoReply: isSeason, showBangumiReply: !isSeason, showRelatedVideo: false, playRepeat: 4,
        } },
        "vod.query": (query: unknown) => {
          const { action } = query as { action: string };
          if (action === "detail") return { aid, isSeason, selected: isSeason ? "1" : "44",
            video: { bvid: "BV1Kb411W75N", title: "评论测试", author: "作者" },
            parts: [{ cid: "44", number: 1, title: "开头", ...(isSeason ? { episodeId: "1", episodeAid: aid } : {}) }] };
          if (action === "media" || action === "episodeMedia") return { ticket: 1 };
          if (action === "related" || action === "comments") reads.push(query);
          return null;
        },
      } },
    });
    await app.waitFor("label:简介");
    expect(app.count("label:评论")).toBe(0);
    expect(app.count("text:相关推荐")).toBe(0);
    await app.drag("id:vod-intro", { x: -108 });
    await app.clock!.runFor(300);
    expect(app.accessibility("label:简介")?.selected).toBe(true);
    expect(app.count("id:comment-list")).toBe(0);
    expect(reads).toEqual([]);
  }
});

test("Android previews a drag without reading comments and cancels interrupted or vertical gestures", async () => {
  let reads = 0;
  const app = await launch(() => { reads++; return page([top]); }, false, 390, 844, "android");
  const start = { type: "down", target: "id:vod-intro", position: { x: 260, y: 120 } } as const;
  const move = { type: "move", position: { x: 151, y: 120 } } as const;
  await app.touch([{ id: 1, actions: [start, move] }]);
  expect(app.accessibility("label:简介")?.selected).toBe(true);
  expect(app.count("text:正在加载评论…")).toBe(1);
  await app.touch([{ id: 1, actions: [{ type: "cancel" }] }]);
  await app.clock!.runFor(260);
  expect(app.count("text:正在加载评论…")).toBe(0);
  await app.touch([{ id: 1, actions: [start, { type: "move", position: { x: 258, y: 91 } }, move, { type: "up" }] }]);
  await app.drag("id:vod-intro", { x: -36 });
  await app.touch([{ id: 1, actions: [start, move, { type: "move", position: { x: 250, y: 120 } }, { type: "up" }] }]);
  await app.touch([{ id: 1, actions: [start, move] }]);
  await app.setViewport(820, 430);
  await app.touch([{ id: 1, actions: [{ type: "up" }] }]);
  await app.clock!.runFor(260);
  expect(app.accessibility("label:简介")?.selected).toBe(true);
  expect(app.count("id:comment-list")).toBe(0);
  expect(reads).toBe(0);
});

test("Android keeps the exact comment scroll position across rapid tab changes and back", async () => {
  const items = Array.from({ length: 48 }, (_, i) => row(String(i + 1), "正文".repeat(i % 5 * 9 + 1)));
  let reads = 0;
  const app = await launch(() => { reads++; return page(items); }, false, 390, 844, "android");
  await app.press("label:评论");
  await app.clock!.runFor(300);
  await app.scroll("id:comment-list", 1473);
  await app.clock!.runFor(300);
  const marker = items.map(item => "id:comment-thread-" + item.id).find(id => app.layout(id)?.clipped === false)!;
  const before = app.layout(marker)!;
  expect(before.clipped).toBe(false);
  await app.host.send("vod.back");
  expect(app.count("id:comment-list")).toBe(0);
  await app.press("label:评论");
  await app.press("label:简介");
  await app.press("label:评论");
  await app.clock!.runFor(300);
  expect(app.layout(marker)).toEqual(before);
  expect(app.count("label:撰写评论")).toBe(0);
  await app.press("label:评论");
  await app.clock!.runFor(600);
  expect(app.layout("id:comment-thread-1")?.clipped).toBe(false);
  expect(app.count("label:撰写评论")).toBe(1);
  expect(reads).toBe(1);
});

test("Android keeps the exact parent row under a reply panel and across sort changes with a folded player", async () => {
  const items = Array.from({ length: 48 }, (_, i) => row(String(i + 1), "评论".repeat(i % 6 * 9 + 1), { replies: 1 }));
  const reads: string[] = [];
  const app = await launch(q => {
    if (q.action !== "comments") throw new Error("unexpected write");
    reads.push(q.root ?? (q.hot ? "hot" : "new"));
    return page(q.root ? [reply] : q.hot ? items : [row("55", "时间排序")]);
  }, false, 390, 844, "android");
  await app.host.send("preview.player-state", { generation: 1, source: "BV1Kb411W75N:44", ready: true,
    playing: false, failed: false, videoWidth: 720, videoHeight: 1280, positionMs: 3100, durationMs: 60000, message: "" });
  await app.press("label:评论");
  await app.clock!.runFor(300);
  await app.scroll("id:comment-list", 1845);
  await app.scroll("id:comment-list", -90);
  await app.clock!.runFor(300);
  const selected = items.find(item => {
    const layout = app.layout("id:comment-thread-" + item.id);
    return layout && !layout.clipped && layout.y > 200;
  })!;
  expect(Number(selected.id) > 5).toBe(true);
  const target = "id:comment-thread-" + selected.id;
  const before = app.layout(target);
  await app.press(target);
  await app.waitFor("text:楼中楼回复");
  await app.clock!.runFor(300);
  expect(app.count("label:切换到最新")).toBe(0);
  expect(app.count(target)).toBe(0);
  expect(app.layout("label:返回评论列表")!.y).toBe(app.layout("id:player-viewport")!.height);
  await app.drag("id:comment-list", { x: 110 });
  await app.press("label:返回评论列表");
  await app.clock!.runFor(300);
  expect(app.layout(target)).toEqual(before);
  await app.press("label:切换到最新");
  await app.waitFor("text:时间排序");
  await app.press("label:切换到最热");
  await app.clock!.runFor(300);
  expect(app.layout(target)).toEqual(before);
  await app.press(target);
  await app.host.send("vod.back");
  await app.clock!.runFor(300);
  expect(app.layout(target)).toEqual(before);
  await app.press("label:评论");
  await app.clock!.runFor(600);
  expect(app.layout("id:comment-thread-1")?.clipped).toBe(false);
  expect(reads).toEqual(["hot", selected.id, "new", selected.id]);
});

test("Android swiping across a comment photo changes tabs without opening the gallery", async () => {
  const app = await launch(() => page([{ ...top, pictures: [picture] }]), false, 390, 844, "android");
  const photo = "label:楼主的评论第 1 张图片";
  await app.press("label:评论");
  await app.clock!.runFor(300);
  await app.drag(photo, { x: 105 });
  await app.clock!.runFor(300);
  expect(app.accessibility("label:简介")?.selected).toBe(true);
  expect(app.count("label:关闭图片")).toBe(0);
  await app.press("label:评论");
  await app.clock!.runFor(300);
  await app.press(photo);
  expect(app.count("label:关闭图片")).toBe(1);
});

test("Android swipes between detail tabs, pulls to refresh, and returns from the editor before the list", async () => {
  let reads = 0;
  const app = await launch(q => {
    if (q.action !== "comments") throw new Error("unexpected write");
    reads++;
    return page([top]);
  }, true, 390, 844, "android");
  await app.drag("id:vod-intro", { x: -16, y: -96 });
  expect(reads).toBe(0);
  await app.drag("id:vod-intro", { x: -108, y: 5 });
  await app.waitFor("id:comment-list");
  expect(app.count("label:评论内容")).toBe(0);
  expect(reads).toBe(1);
  await app.drag("id:comment-list", { y: 168 });
  await app.clock!.runFor(500);
  expect(reads).toBe(2);
  await app.press("label:撰写评论");
  await app.type("label:评论内容", "草稿");
  await app.host.send("vod.back");
  await app.waitFor("label:撰写评论");
  await app.drag("id:comment-list", { x: 110 });
  expect(app.accessibility("label:简介")?.selected).toBe(true);
  await app.press("label:评论");
  await app.press("label:撰写评论");
  expect(app.value("label:评论内容")).toBe("草稿");
  expect(reads).toBe(2);
});

test("Android floating comment tools follow scroll direction and guests return from login to the same list", async () => {
  const requests: string[] = [];
  const app = await launch(q => {
    requests.push(q.action);
    return page(Array.from({ length: 40 }, (_, i) => row(String(i + 1), "评论" + i)));
  }, false, 390, 844, "android");
  await app.press("label:评论");
  await app.waitFor("label:撰写评论");
  expect(app.count("label:刷新评论")).toBe(0);
  expect(app.layout("label:切换到最新")!.y < app.layout("text:评论0")!.y).toBe(true);
  await app.scroll("id:comment-list", 640);
  await app.clock!.runFor(200);
  expect(app.count("label:撰写评论")).toBe(0);
  expect(app.count("label:切换到最新")).toBe(0);
  await app.scroll("id:comment-list", -130);
  await app.clock!.runFor(200);
  expect(app.enabled("label:撰写评论")).toBe(true);
  expect(app.layout("label:切换到最新")?.clipped).toBe(false);
  await app.press("label:撰写评论");
  await app.waitFor("label:扫码登录");
  await app.host.send("vod.back");
  await app.waitFor("id:comment-list");
  expect(app.count("label:评论内容")).toBe(0);
  expect(requests).toEqual(["comments"]);
});

test("Android reply sheet keeps the selected parent when dismissed and never resends on back", async () => {
  const posted: unknown[] = [];
  const app = await launch(q => {
    if (q.action === "comments") return page(q.root ? [reply] : [top]);
    posted.push(q.request);
    return { state: "confirmed", item: row("51", "已回复") };
  }, true, 390, 844, "android");
  await app.press("label:评论");
  await app.press("label:1 条回复");
  await app.drag("id:comment-list", { x: 96 });
  await app.press("id:comment-reply-" + child);
  await app.type("label:回复评论", "已回复");
  await app.press("label:收起编辑器");
  await app.press("label:撰写回复");
  expect(app.value("label:回复评论")).toBe("已回复");
  await app.press("label:发布回复");
  await app.waitFor("label:撰写回复");
  await app.host.send("vod.back");
  expect(posted).toEqual([{ kind: "publish", message: "已回复", root, parent: child }]);
});
