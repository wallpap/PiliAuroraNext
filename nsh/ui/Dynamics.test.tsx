import { expect, open, test } from "nsh/test";

test("keeps the dynamic feed and detail when returning from a video", async () => {
  const post = {
    id: "903455619683459751", author: "动态作者", avatar: null, published: "",
    topic: null, title: null, text: "动态摘要", pictures: [], video: null, like: null, original: null,
  };
  const queries: Array<Record<string, unknown>> = [];
  let pageRequests = 0;
  const app = await open("./App.tsx", {
    width: 420,
    height: 760,
    host: {
      handlers: {
        "profile.command": {
          revision: 1, accounts: ["1"], roles: ["1", null, null, null],
          roleRevisions: [8, 0, 0, 0], preferences: {},
        },
        "vod.query": (data: unknown) => {
          const query = data as Record<string, unknown>;
          queries.push(query);
          if (query.action === "dynamics") {
            if (query.offset) {
              if (++pageRequests === 1) throw new Error("请重试动态分页");
              return { items: [post, { ...post, id: "903455619683459752", text: "第二条动态" }], offset: null };
            }
            return { items: [post], offset: "next_20" };
          }
          if (query.action === "dynamicDetail") {
            return {
              ...post, text: "动态全文",
              video: { bvid: "BV1Kb411W75N", title: "动态中的视频", author: "动态作者", cover: null },
            };
          }
          if (query.action === "detail") throw new Error("测试视频入口");
          return { items: [], hasMore: false };
        },
      },
    },
  });

  await app.press("label:动态");
  await app.waitFor("text:动态摘要");
  await app.press("label:加载更多");
  await app.waitFor("text:请重试动态分页");
  await app.press("label:重试");
  await app.waitFor("text:第二条动态");
  expect(app.count("text:动态摘要")).toBe(1);
  expect(queries.filter((query) => query.action === "dynamics").map((query) => query.offset))
    .toEqual([null, "next_20", "next_20"]);

  await app.press("label:动态作者的动态，动态摘要");
  await app.waitFor("text:动态全文");
  await app.press("id:vod-card-BV1Kb411W75N");
  await app.waitFor("text:测试视频入口");
  expect(queries.find((query) => query.action === "detail")?.input).toBe("BV1Kb411W75N");
  await app.press("id:vod-back");
  await app.waitFor("text:动态全文");
  await app.press("id:vod-back");
  await app.waitFor("text:第二条动态");
  expect(queries.filter((query) => query.action === "dynamicDetail")).toEqual([
    { action: "dynamicDetail", id: post.id, roleRevision: 8 },
  ]);
});

test("refreshes an uncertain like before accepting another write", async () => {
  const id = "903455619683459751";
  const writes: unknown[] = [];
  let liked = false;
  const app = await open("./App.tsx", {
    host: {
      handlers: {
        "profile.command": {
          revision: 1, accounts: ["1"], roles: ["1", null, null, null],
          roleRevisions: [8, 0, 0, 0], preferences: {},
        },
        "vod.query": (data: unknown) => {
          const query = data as Record<string, unknown>;
          const post = {
            id, author: "动态作者", avatar: null, published: "", topic: null,
            title: null, text: "待核对点赞", pictures: [], video: null, original: null,
            like: { liked, count: liked ? 4 : 3 },
          };
          if (query.action === "dynamics") return { items: [post], offset: null };
          if (query.action === "dynamicDetail") return post;
          if (query.action === "setDynamicLike") {
            writes.push(query);
            liked = query.liked === true;
            return liked ? { state: "unknown" } : { state: "applied", liked, count: null };
          }
          return { items: [], hasMore: false };
        },
      },
    },
  });
  await app.press("label:动态");
  await app.press("label:动态作者的动态，待核对点赞");
  await app.press("label:点赞");
  await app.waitFor("label:刷新点赞状态");
  expect(app.enabled("label:点赞")).toBe(false);
  await app.press("label:刷新点赞状态");
  await app.waitFor("text:4 赞");
  await app.press("label:取消点赞");
  await app.waitFor("text:3 赞");
  expect(writes).toEqual([
    { action: "setDynamicLike", id, liked: true, roleRevision: 8 },
    { action: "setDynamicLike", id, liked: false, roleRevision: 8 },
  ]);
});
