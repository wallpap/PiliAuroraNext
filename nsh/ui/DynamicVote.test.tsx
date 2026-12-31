import { expect, open, test } from "nsh/test";
import { replaceRange } from "./DynamicMentions";
import { createSchedule } from "./DynamicSchedule";

const id = "9007199254740999";
const photo = "https://i0.hdslb.com/bfs/vote/test.png";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const empty = { items: [], hasMore: false, offset: null };
const saved = { state: "saved", id };
const options = [{ text: "白天", image: "" }, { text: "夜晚", image: "" }];
type Request = { action: string; id?: string; roleRevision: number; draft: { deadline: number; title: string; options: typeof options } };

async function launch(handler: (q: Request) => unknown) {
  let revision = 1;
  const writes: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 380, height: 1000, clock: {}, host: { handlers: {
      "profile.command": () => ({ revision, accounts: ["1"], roles: ["1", null, null, null],
        roleRevisions: [revision + 7, 0, 0, 0], preferences: {} }),
      "vod.query": (data: unknown) => {
        const q = data as Request;
        if (q.action === "dynamicMentions") return { groups: [{ name: "常用", items: [{ name: "月", mid: "123" }] }] };
        if (["saveDynamicVote", "dynamicVoteDraft", "uploadDynamicPicture"].includes(q.action)) return handler(q);
        if (q.action === "publishDynamic") { writes.push(q); return { state: "published", id: "7" }; }
        return empty;
      },
    } },
  });
  await app.press("label:动态");
  await app.press("label:写动态");
  const fill = async () => {
    await app.press("label:发起投票");
    await app.type("label:投票标题", "出发时间");
    await app.type("label:选项 1", "白天");
    await app.type("label:选项 2", "夜晚");
  };
  return { app, fill, writes, replaceCredentials: () => ++revision };
}

test("inline vote ranges track UTF-16 edits and leave unrelated mentions intact", () => {
  const body = { text: "🌙投票 @甲", mentions: [{ mid: "42", name: "甲", start: 5 }], vote: { id, title: "投票", start: 2 } };
  const next = replaceRange(body, { start: 0, end: 2 }, "投票 @甲");
  expect(next.vote).toEqual({ id, title: "投票", start: 0 });
  expect(next.mentions[0].start).toBe(3);
  expect(replaceRange(next, { start: 2, end: 2 }, "投票！ @甲").vote).toEqual(next.vote);
  const edited = replaceRange(next, { start: 0, end: 1 }, "选票 @甲");
  expect(edited.vote).toBe(undefined);
  expect(edited.mentions).toEqual(next.mentions);
});

test("vote drafts create, reload and update an inline link before publishing with mentions", async () => {
  const requests: Request[] = [];
  const { app, fill, writes } = await launch(q => {
    requests.push(q);
    if (q.action === "dynamicVoteDraft") {
      if (requests.length === 2) throw new Error("暂时无法读取");
      return requests[0].draft;
    }
    return saved;
  });
  await app.type("label:动态正文", "🌙");
  await fill();
  expect(app.layout("label:投票标题")!.height >= 40).toBe(true);
  await app.type("label:投票说明", "可多选");
  await app.press("label:增加可选项数");
  await app.press("label:添加选项");
  await app.press("label:增加可选项数");
  await app.press("label:删除选项 3");
  expect(app.count("text:最多选 2 项")).toBe(1);
  await app.press("label:保存投票");
  await app.waitFor("label:编辑投票");
  expect(app.value("label:动态正文")).toBe("🌙出发时间 ");
  expect(requests[0]).toEqual({ action: "saveDynamicVote", id: null, roleRevision: 8,
    draft: { title: "出发时间", description: "可多选", picture: false, choices: 2, deadline: requests[0].draft.deadline, options } });
  await app.press("label:@ 用户");
  await app.press("label:提及 月，UID 123");
  await app.host.send("vod.back");
  await app.press("label:继续草稿");
  await app.press("label:编辑投票");
  await app.waitFor("text:暂时无法读取");
  await app.press("label:重试");
  await app.waitFor("label:投票标题");
  expect(app.value("label:投票标题")).toBe("出发时间");
  await app.clear("label:投票标题");
  await app.type("label:投票标题", "选择");
  await app.press("label:保存投票");
  await app.waitFor("label:编辑投票");
  expect(requests[1]).toEqual({ action: "dynamicVoteDraft", id, roleRevision: 8 });
  expect(requests[3].id).toBe(id);
  await app.press("label:发布动态");
  expect(writes).toEqual([{ action: "publishDynamic", roleRevision: 8, message: "🌙选择 @月 ", repostId: null,
    vote: { id, title: "选择", start: 2 }, mentions: [{ name: "月", mid: "123", start: 5 }] }]);
});

test("vote picker validates time and fits a small screen, back closes only the calendar and editor", async () => {
  const { app, fill, writes } = await launch(() => saved);
  await app.type("label:动态正文", "随笔");
  await fill();
  await app.clear("label:时间");
  await app.type("label:时间", "27:00");
  await app.press("label:保存投票");
  await app.waitFor("text:请填写有效的时间，例如 18:30");
  await app.setViewport(320, 520);
  await app.scroll("id:vote-form", 650);
  await app.press("label:选择日期");
  expect(app.layout("id:dynamic-calendar")!.clipped).toBe(false);
  await app.setViewport(620, 280);
  expect(app.layout("id:dynamic-calendar")!.clipped).toBe(false);
  await app.host.send("vod.back");
  expect(app.count("id:dynamic-calendar")).toBe(0);
  expect(app.value("label:投票标题")).toBe("出发时间");
  await app.host.send("vod.back");
  expect(app.value("label:动态正文")).toBe("随笔");
  expect(writes).toEqual([]);
});

test("a removed picture option drops its late upload, retries target the remaining keyed options", async () => {
  let finish!: (data: unknown) => void;
  const uploads: Request[] = [];
  const saves: Request[] = [];
  const { app, fill, writes } = await launch(q => {
    if (q.action === "uploadDynamicPicture") {
      uploads.push(q);
      if (uploads.length === 1) return new Promise(resolve => { finish = resolve; });
      if (uploads.length === 2) throw new Error("中断");
      return { img_src: photo + uploads.length };
    }
    saves.push(q);
    return saved;
  });
  await app.type("label:动态正文", "行程");
  await fill();
  await app.press("label:图片投票");
  await app.press("label:添加选项");
  app.onPick(() => [{ name: "vote.png", type: "image/png", data: Uint8Array.from(atob(png), byte => byte.charCodeAt(0)) }]);
  await app.press("label:选择选项 3 图片");
  await app.waitFor("text:上传中");
  expect(app.enabled("label:保存投票")).toBe(false);
  await app.press("label:删除选项 3");
  finish({ img_src: photo });
  await app.clock!.runFor(50);
  await app.press("label:保存投票");
  await app.waitFor("text:请为选项 1 添加图片");
  await app.press("label:选择选项 1 图片");
  await app.waitFor("text:选项图片上传失败，请重新选择");
  await app.press("label:选择选项 1 图片");
  await app.press("label:选择选项 2 图片");
  await app.press("label:保存投票");
  await app.waitFor("label:移除投票");
  expect(uploads[0]).toEqual({ action: "uploadDynamicPicture", purpose: "vote", data: png, roleRevision: 8 });
  expect(saves[0].draft.options).toEqual([{ text: "白天", image: photo + 3 }, { text: "夜晚", image: photo + 4 }]);
  await app.press("label:移除投票");
  await app.press("label:发布动态");
  expect(writes).toEqual([{ action: "publishDynamic", message: "行程", roleRevision: 8, repostId: null }]);
});

test("uncertain vote creation is never retried automatically and a late receipt belongs to the original credentials", async () => {
  let finish!: (data: unknown) => void;
  let attempts = 0;
  const { app, fill, replaceCredentials } = await launch(() => {
    if (++attempts === 1) return { state: "rejected", message: "投票内容无效" };
    if (attempts === 2) return { state: "unknown" };
    return new Promise(resolve => { finish = resolve; });
  });
  await fill();
  await app.press("label:保存投票");
  await app.waitFor("text:投票内容无效");
  expect(app.value("label:选项 1")).toBe("白天");
  await app.press("label:保存投票");
  await app.waitFor("label:继续编辑");
  expect(app.enabled("label:保存投票")).toBe(false);
  await app.press("label:继续编辑");
  await app.press("label:保存投票");
  await app.host.send("vod.back");
  expect(app.count("label:保存中…")).toBe(1);
  await app.setLifecycle("background");
  replaceCredentials();
  await app.setLifecycle("active");
  await app.waitFor("label:写动态");
  finish(saved);
  await app.clock!.runFor(50);
  await app.press("label:写动态");
  expect(app.value("label:动态正文")).toBe("");
  expect(app.count("label:编辑投票")).toBe(0);
  expect(attempts).toBe(3);
});

test("local voting time preserves minutes and validates out-of-range hours", () => {
  const next = new Date(2030, 11, 31, 23, 59);
  const schedule = createSchedule(next);
  expect(schedule.seconds()).toBe(next.getTime() / 1000);
  schedule.clock.set("24:00");
  expect(schedule.seconds()).toBe(undefined);
  schedule.clock.set("8：07");
  expect(schedule.seconds()).toBe(new Date(2030, 11, 31, 8, 7).getTime() / 1000);
});
