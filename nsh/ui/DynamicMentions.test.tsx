import { expect, open, test } from "nsh/test";
import { editRange, replaceRange } from "./DynamicMentions";

const first = { name: "月", mid: "9007199254740993" };
const second = { name: "月", mid: "3" };
const empty = { items: [], hasMore: false, offset: null };
const post = { id: "77", author: "原作者", text: "原文", pictures: [] };

async function launch(delayRead = 0, candidates?: (keyword: string) => unknown) {
  const writes: unknown[] = [];
  const queries: string[] = [];
  let reads = 0;
  let revision = 8;
  let finish!: (page: unknown) => void;
  const app = await open("./App.tsx", {
    width: 360, height: 680,
    host: { handlers: {
      "profile.command": () => ({ revision, accounts: [String(revision)], roles: [String(revision), null, null, null],
        roleRevisions: [revision, 0, 0, 0], preferences: {} }),
      "vod.query": (data: unknown) => {
        const q = data as { action: string; keyword?: string; roleRevision: number };
        if (q.action === "dynamics") return { ...empty, items: [post] };
        if (q.action === "dynamicDetail") return post;
        if (q.action === "following") return { ...empty, items: [second] };
        if (q.action === "dynamicMentions") {
          queries.push(q.keyword!);
          if (q.roleRevision !== revision) throw new Error("账号不匹配");
          if (++reads === delayRead) return new Promise(resolve => { finish = resolve; });
          if (candidates) return candidates(q.keyword!);
          if (!q.keyword) return { groups: [{ name: "最近联系", items: [{ name: "常用", mid: "2", fans: 12345 }] }] };
          return { groups: [{ name: "关注", items: [first] }, { name: "更多用户", items: [second] }] };
        }
        if (q.action === "publishDynamic") {
          writes.push(data);
          return { state: "published", id: "99" };
        }
        return empty;
      },
    } },
  });
  await app.press("label:动态");
  return { app, writes, queries, changeAccount: () => ++revision,
    late: () => finish({ groups: [{ name: "旧分组", items: [{ name: "旧结果", mid: "5" }] }] }) };
}

test("mention edits retain the selected occurrence of repeated names and drop modified tokens", () => {
  const body = { text: "@月 @月 ", mentions: [{ ...first, start: 0 }, { ...second, start: 3 }] };
  const deleted = editRange(body.text, "@月 ", { start: 0, end: 3 });
  expect(replaceRange(body, deleted, "@月 ").mentions).toEqual([{ ...second, start: 0 }]);
  expect(replaceRange(body, { start: 1, end: 2 }, "@🌙 @月 ").mentions).toEqual([{ ...second, start: 4 }]);
  expect(replaceRange({ text: "@月" }, { start: 2, end: 2 }, "@月！").mentions).toEqual([]);
});

test("mention search ignores late pages and publishes selected identities after emoji", async () => {
  const { app, writes, late } = await launch(1);
  await app.press("label:写动态");
  await app.type("label:动态正文", "🌙");
  await app.press("label:@ 用户");
  await app.type("label:搜索提及用户", "月");
  await app.press("label:搜索");
  await app.waitFor("text:UID 3");
  late();
  await app.press("label:选择 月，UID 9007199254740993");
  expect(app.count("text:旧结果")).toBe(0);
  await app.press("label:选择 月，UID 3");
  await app.press("label:确定 (2)");
  expect(app.value("label:动态正文")).toBe("🌙@月 @月 ");
  await app.press("label:发布动态");
  expect(writes).toEqual([{ action: "publishDynamic", message: "🌙@月 @月 ", roleRevision: 8, repostId: null,
    mentions: [{ ...first, start: 2 }, { ...second, start: 5 }] }]);
});

test("mention sheet restores a cancelled selection and direct taps insert only the tapped identity", async () => {
  const { app, writes } = await launch();
  await app.press("label:写动态");
  await app.press("label:@ 用户");
  const initial = app.layout("id:mention-sheet")!;
  expect(initial.y > 0).toBe(true);
  await app.touch([{ id: 1, actions: [{ type: "down", target: "id:mention-handle", position: { x: 120, y: 16 } }] }]);
  await app.touch([{ id: 1, actions: [{ type: "move", position: { x: 120, y: -64 } }] }]);
  await app.touch([{ id: 1, actions: [{ type: "up" }] }]);
  expect(app.layout("id:mention-sheet")!.height > initial.height).toBe(true);
  await app.type("label:搜索提及用户", "月");
  await app.waitFor("text:UID 3");
  await app.press("label:选择 月，UID 9007199254740993");
  await app.press("label:取消");
  await app.press("label:@ 用户");
  expect(app.value("label:搜索提及用户")).toBe("月");
  await app.waitFor("label:确定 (1)");
  await app.press("label:提及 月，UID 3");
  expect(app.value("label:动态正文")).toBe("@月 ");
  await app.press("label:@ 用户");
  expect(app.count("label:确定 (1)")).toBe(0);
  await app.press("label:取消");
  await app.press("label:发布动态");
  expect(writes).toEqual([{ action: "publishDynamic", message: "@月 ", roleRevision: 8, repostId: null,
    mentions: [{ ...second, start: 0 }] }]);
});

test("grouped mention search clears the previous selection and keeps confirmation above the keyboard", async () => {
  const { app, queries } = await launch();
  await app.press("label:写动态");
  await app.press("label:@ 用户");
  await app.waitFor("text:最近联系");
  await app.waitFor("text:1.2万粉丝");
  await app.press("label:选择 常用，UID 2");
  await app.type("label:搜索提及用户", "月");
  expect(app.count("label:确定 (1)")).toBe(0);
  expect(app.count("text:常用")).toBe(0);
  await app.waitFor("text:更多用户");
  await app.press("label:选择 月，UID 9007199254740993");
  await app.setViewport(320, 480);
  await app.setKeyboardHeight(276);
  const confirm = app.layout("label:确定 (1)")!;
  expect(confirm.clipped).toBe(false);
  expect(confirm.y + confirm.height <= 204).toBe(true);
  expect(app.layout("label:搜索提及用户")!.clipped).toBe(false);
  await app.press("label:清空搜索");
  expect(app.count("label:确定 (1)")).toBe(0);
  await app.waitFor("text:最近联系");
  expect(queries).toEqual(["", "月", ""]);
});

test("mention picker retries its query and offers the following list on failure", async () => {
  const { app, queries } = await launch(0, () => { throw new Error("提及服务不可用"); });
  await app.press("label:写动态");
  await app.press("label:@ 用户");
  await app.waitFor("text:提及服务不可用");
  await app.press("label:重试");
  await app.press("label:从关注中选择");
  await app.press("label:提及 月，UID 3");
  expect(app.value("label:动态正文")).toBe("@月 ");
  expect(queries).toEqual(["", ""]);
});

test("mention picker restores a scrolled group after cancellation", async () => {
  const items = Array.from({ length: 60 }, (_, index) => ({ name: "用户" + index, mid: String(index + 1) }));
  const { app } = await launch(0, () => ({ groups: [{ name: "常用", items }] }));
  await app.press("label:写动态");
  await app.press("label:@ 用户");
  await app.scroll("id:mention-results", 1400);
  await app.waitFor("text:用户23");
  expect(app.layout("text:用户23")?.clipped).toBe(false);
  await app.press("label:取消");
  await app.press("label:@ 用户");
  await app.waitFor("text:用户23");
  expect(app.layout("text:用户23")?.clipped).toBe(false);
});

test("typing @ opens the picker on repost and replaces the trigger", async () => {
  const { app, writes } = await launch();
  await app.press("label:原作者的动态，原文");
  await app.press("label:转发");
  await app.type("label:动态正文", "@");
  await app.type("label:搜索提及用户", "月");
  await app.press("label:搜索");
  await app.press("label:选择 月，UID 3");
  await app.press("label:确定 (1)");
  await app.press("label:确认转发");
  expect(writes).toEqual([{ action: "publishDynamic", message: "@月 ", roleRevision: 8, repostId: "77",
    mentions: [{ ...second, start: 0 }] }]);
});

test("back closes the picker and account replacement clears the draft before late results", async () => {
  const { app, late, changeAccount } = await launch(2);
  await app.press("label:写动态");
  await app.type("label:动态正文", "旧账号");
  await app.press("label:@ 用户");
  await app.host.send("vod.back");
  expect(app.value("label:动态正文")).toBe("旧账号");
  await app.press("label:@ 用户");
  await app.setLifecycle("background");
  changeAccount();
  await app.setLifecycle("active");
  late();
  await app.press("label:写动态");
  expect(app.value("label:动态正文")).toBe("");
  expect(app.count("text:旧结果")).toBe(0);
});
