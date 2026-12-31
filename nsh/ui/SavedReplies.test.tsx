import { expect, open, test } from "nsh/test";
import type { Subject } from "./CommentSession";

const profile = { revision: 1, accounts: ["11"], roles: ["11", null, null, null], roleRevisions: [3, 0, 0, 0], preferences: {} };
const id = "9007199254740993";
const row = { id: "10", author: "昵称", message: "本机评论", ownUid: "11", vote: "none", pinned: false, replies: 0, likes: 0 };
const empty = { items: [], hasMore: false };

test("archive file and clipboard transfers preview, discard and preserve prior rows on failure", async () => {
  const input = JSON.stringify([{ id, type: "14", mid: "11", oid: "3", content: { message: "新记录" } }]);
  const preview = { id: 4, summary: { imported: 1, skipped: 0 } };
  const original = { ...row, subject: { audio: "3" } };
  const files: unknown[] = [];
  const commands: unknown[] = [];
  let fail = true;
  const app = await open("./App.tsx", {
    width: 320, height: 640, clock: {}, host: { handlers: {
      "vod.query": empty,
      "profile.export": (data: unknown) => { files.push(data); return { saved: true }; },
      "profile.import": (data: unknown) => { files.push(data); return files.length === 2 ? null : preview; },
      "profile.command": (data: unknown) => {
        const action = (data as { action: string }).action;
        if (action === "savedReplies") return [original];
        if (!["commit", "discard", "inspectReplies", "exportReplies"].includes(action)) return profile;
        commands.push(data);
        if (action === "exportReplies") return input;
        if (action === "inspectReplies") return preview;
        if (action === "discard") return null;
        if (fail) throw new Error("磁盘空间不足");
        return [{ ...original, message: "新记录", subject: { article: "12" } }];
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:评论记录");
  await app.press("label:导出");
  await app.press("label:导出至剪贴板");
  await app.waitFor("text:评论记录已复制");
  expect(app.clipboard()).toBe(input);
  await app.press("label:导入");
  await app.press("label:从剪贴板导入");
  await app.waitFor("label:确认导入");
  await app.press("label:取消");
  expect(commands).toEqual([{ action: "exportReplies", roleRevision: 3 },
    { action: "inspectReplies", roleRevision: 3, text: input }, { action: "discard", id: 4 }]);
  await app.press("label:导出");
  await app.press("label:导出文件至本地");
  await app.waitFor("text:评论记录已导出");
  const pick = async () => {
    await app.press("label:导入");
    await app.press("label:从本地文件导入");
  };
  await pick();
  expect(app.count("label:确认导入")).toBe(0);
  await pick();
  await app.press("label:确认导入");
  await app.waitFor("text:磁盘空间不足");
  expect(app.count("text:本机评论")).toBe(1);
  fail = false;
  await pick();
  await app.press("label:确认导入");
  await app.waitFor("text:新记录");
  expect(app.count("label:查看专栏")).toBe(1);
  expect(files).toEqual(Array(4).fill({ replies: 3 }));
});

test("a late file preview is discarded when the same user's credentials change", async () => {
  let revision = 3;
  let finish!: (value: unknown) => void;
  const discarded: number[] = [];
  const app = await open("./App.tsx", { width: 340, height: 720, clock: {}, host: { handlers: {
    "vod.query": empty,
    "profile.import": () => new Promise(reply => { finish = reply; }),
    "profile.command": (data: unknown) => {
      const q = data as { action: string; roleRevision: number; id: number };
      if (q.action === "savedReplies") return [{ ...row, subject: { video: "9" }, message: "记录 " + q.roleRevision }];
      if (q.action === "discard") { discarded.push(q.id); return null; }
      return { ...profile, revision, roleRevisions: [revision, 0, 0, 0] };
    },
  } } });
  await app.press("label:我的");
  await app.press("label:评论记录");
  await app.waitFor("text:记录 3");
  await app.press("label:导入");
  await app.press("label:从本地文件导入");
  await app.setLifecycle("background");
  ++revision;
  await app.setLifecycle("active");
  await app.waitFor("text:记录 4");
  finish({ id: 17, summary: { imported: 1, skipped: 0 } });
  await app.clock!.runFor(100);
  expect(discarded).toEqual([17]);
  expect(app.count("label:确认导入")).toBe(0);
});

async function archive(subject: Subject) {
  const queries: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 340, height: 760, clock: {}, host: { handlers: {
      "profile.command": (data: unknown) => (data as { action: string }).action === "savedReplies" ? [{ ...row, subject }] : profile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; root?: string; input: string };
        switch (q.action) {
          case "comments":
            queries.push(q);
            return { ...empty, count: 1, offset: null, items: [q.root ? { ...row, id: "12", message: "楼中楼" }
              : { ...row, message: "在线评论", replies: 1 }] };
          case "commentDynamicId": queries.push(q); return "88";
          case "dynamicDetail":
            queries.push(q);
            return { id: "88", author: "作者", text: "动态原文", pictures: [], published: "今天", commentSubject: subject };
          case "matchInfo": queries.push(q); return { id, title: "比赛原文", status: 1 };
          case "detail": throw new Error("打开 " + q.input);
          default: return empty;
        }
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:评论记录");
  await app.waitFor("text:本机评论");
  return { app, queries };
}

test("saved audio opens the exact discussion, nested replies and the archive on back", async () => {
  const subject = { audio: id };
  const { app, queries } = await archive(subject);
  await app.press("label:查看评论");
  await app.waitFor("text:在线评论");
  await app.type("label:评论内容", "草稿");
  await app.press("label:1 条回复");
  await app.waitFor("text:楼中楼");
  await app.press("id:vod-back");
  expect(app.value("label:评论内容")).toBe("草稿");
  await app.press("id:vod-back");
  await app.waitFor("text:本机评论");
  const read = { action: "comments", subject, roleRevision: 3, page: 1, hot: true, offset: "" };
  expect(queries).toEqual([{ ...read, root: null }, { ...read, root: "10" }]);
});

test("archive sources keep their distinct identifiers and return to the current account", async () => {
  const cases: [Subject, string, string][] = [
    [{ article: "12" }, "查看专栏", "打开 cv12"], [{ video: "8" }, "查看视频", "打开 av8"],
    [{ course: "33" }, "查看课堂", "打开 pugvep33"], [{ match: id }, "查看比赛", "比赛原文"],
    [{ draw: id }, "查看动态", "动态原文"],
  ];
  for (const [subject, label, title] of cases) {
    const { app, queries } = await archive(subject);
    await app.press("label:" + label);
    await app.waitFor("text:" + title);
    if ("draw" in subject) expect(queries).toEqual([
      { action: "commentDynamicId", subject, roleRevision: 3 }, { action: "dynamicDetail", id: "88", roleRevision: 3 },
    ]);
    await app.press("id:vod-back");
    await app.waitFor("text:本机评论");
  }
});
