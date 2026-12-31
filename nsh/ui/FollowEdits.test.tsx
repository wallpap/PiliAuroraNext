import { expect, open, test } from "nsh/test";

type Query = { action: string; roleRevision: number; mid?: string; page?: number; tagId?: number; edit?: { kind: string };
  request?: { kind: string }; attention?: boolean; newest?: boolean };
const empty = { items: [], hasMore: false };
const author = { mid: "42", name: "作者", signature: "" };
const directory = [{ id: 0, name: "默认" }, { id: -10, name: "特别关注" }, { id: 7, name: "音乐" }, { id: 9, name: "旅行" }];

async function launch(query: (q: Query) => unknown, revision = () => 1, mode = "关注") {
  const app = await open("./App.tsx", { width: 360, height: 720, clock: {}, host: { handlers: {
    "profile.command": () => ({ revision: revision(), accounts: ["11"], roles: ["11", null, null, null],
      roleRevisions: [revision(), 0, 0, 0], preferences: {} }),
    "vod.query": (data: unknown) => {
      const q = data as Query;
      if (q.action === "creator") return { name: "我的账号", fans: 2, followingCount: 2 };
      return query(q) ?? empty;
    },
  } } });
  if (mode !== "消息") await app.press("label:我的");
  await app.press("label:" + mode);
  return app;
}

test("group editor protects system groups, validates names and updates the active tag by ID", async () => {
  const writes: unknown[] = [];
  const app = await launch(q => {
    if (q.action === "followGroups") return directory;
    if (q.action === "following") return { items: [author], hasMore: false };
    if (q.action === "editFollow") {
      writes.push(q.edit);
      return { state: "saved", id: 10 };
    }
  });
  await app.press("label:管理分组");
  expect(app.count("label:删除分组 特别关注")).toBe(0);
  await app.press("label:新建分组");
  await app.type("label:分组名称", "  画画  ");
  await app.press("label:确定");
  await app.waitFor("label:画画");
  await app.press("label:管理分组");
  await app.press("label:分组排序");
  expect(app.count("label:上移 默认")).toBe(0);
  await app.drag("label:拖动排序 画画", { y: -112 });
  await app.press("label:完成");
  await app.press("label:音乐");
  await app.longPress("label:音乐");
  await app.type("label:分组名称", "会");
  await app.press("label:确定");
  await app.waitFor("label:音乐会");
  expect(app.accessibility("label:音乐会")?.selected).toBe(true);
  await app.longPress("label:音乐会");
  await app.press("label:删除分组");
  await app.press("label:删除");
  await app.waitFor("text:作者");
  expect(app.accessibility("label:全部关注")?.selected).toBe(true);
  expect(app.count("label:音乐会")).toBe(0);
  expect(writes).toEqual([{ kind: "create", name: "画画" }, { kind: "sort", ids: [10, 7, 9] },
    { kind: "rename", id: 7, name: "音乐会" }, { kind: "delete", id: 7 }]);
});

test("rejected group writes keep the draft and unknown replies require reconciliation without replay", async () => {
  let writes = 0;
  const app = await launch(q => {
    if (q.action === "followGroups") return writes === 2 ? [{ id: 42, name: "画画" }] : [];
    if (q.action === "editFollow") {
      if (++writes === 1) return { state: "rejected", message: "分组创建被拒绝" };
      return { state: "saved" };
    }
  });
  await app.press("label:管理分组");
  await app.press("label:新建分组");
  await app.press("label:确定");
  await app.waitFor("text:分组名称须为 1–16 个字符");
  await app.type("label:分组名称", "画画");
  await app.press("label:确定");
  await app.waitFor("text:分组创建被拒绝");
  await app.press("label:确定");
  await app.press("label:刷新核对");
  await app.waitFor("label:画画");
  expect(writes).toBe(2);
});

test("same UID credential replacement disposes a pending group editor and drops its late receipt", async () => {
  let revision = 1;
  let finish!: (value: unknown) => void;
  let writes = 0;
  const app = await launch(q => {
    if (q.action === "followGroups") return q.roleRevision === 1 ? directory : [{ id: 9, name: "新目录" }];
    if (q.action === "editFollow") {
      ++writes;
      return new Promise(resolve => { finish = resolve; });
    }
  }, () => revision);
  await app.press("label:管理分组");
  await app.press("label:新建分组");
  await app.type("label:分组名称", "旧请求");
  await app.press("label:确定");
  await app.host.send("vod.back");
  await app.setLifecycle("background");
  ++revision;
  await app.setLifecycle("active");
  await app.waitFor("label:新目录");
  finish({ state: "saved", id: 8 });
  await app.clock!.runFor(100);
  expect(app.count("label:旧请求")).toBe(0);
  expect(app.count("label:分组名称")).toBe(0);
  expect(writes).toBe(1);
});

test("follow details can create and assign groups, clear to default and toggle special without losing the current tab", async () => {
  const writes: unknown[] = [];
  let reads = 0;
  const app = await launch(q => {
    if (q.action === "followGroups") return writes.length ? [...directory, { id: 12, name: "绘画" }] : directory;
    if (q.action === "followGroup") {
      reads++;
      return { items: [author], hasMore: false };
    }
    if (q.action === "followDetails") {
      expect(q.mid).toBe("42");
      return { ids: writes.length ? [12] : [7], special: writes.length === 4 };
    }
    if (q.action === "editFollow") {
      writes.push(q.edit);
      return { state: "saved", id: 12 };
    }
  });
  await app.press("label:音乐");
  const assign = async () => {
    await app.press("label:已关注 作者");
    await app.press("label:设置分组");
  };
  await assign();
  expect(app.accessibility("label:分组 音乐")?.checked).toBe("true");
  await app.press("label:分组 音乐");
  await app.press("label:新建分组");
  await app.type("label:分组名称", "绘画");
  await app.press("label:确定");
  expect(app.accessibility("label:分组 绘画")?.checked).toBe("true");
  await app.press("label:保存");
  await assign();
  await app.press("label:分组 绘画");
  await app.press("label:保存至默认分组");
  for (const label of ["加入特别关注", "移除特别关注", "取消关注"]) {
    await app.press("label:已关注 作者");
    await app.press("label:" + label);
  }
  expect(app.accessibility("label:音乐")?.selected).toBe(true);
  expect(reads).toBe(6);
  expect(writes).toEqual([
    { kind: "create", name: "绘画" }, { kind: "assign", mid: "42", ids: [12] }, { kind: "assign", mid: "42", ids: [] },
    { kind: "special", mid: "42", enabled: true }, { kind: "special", mid: "42", enabled: false },
    { kind: "follow", mid: "42", enabled: false },
  ]);
});

test("closing a pending relation read leaves the next user's follow action available", async () => {
  let finish!: (value: unknown) => void;
  const writes: unknown[] = [];
  const app = await launch(q => {
    if (q.action === "followGroups") return directory;
    if (q.action === "following") return { items: [author, { ...author, mid: "43", name: "乙", attribute: -1 }], hasMore: false };
    if (q.action === "followDetails") return new Promise(resolve => { finish = resolve; });
    if (q.action === "editFollow") {
      writes.push(q.edit);
      return { state: "saved" };
    }
  });
  await app.press("label:已关注 作者");
  await app.press("label:关闭");
  await app.press("label:关注 乙");
  finish({ ids: [7], special: true });
  await app.clock!.runFor(100);
  expect(app.count("label:移除特别关注")).toBe(0);
  await app.press("label:关注");
  expect(writes).toEqual([{ kind: "follow", mid: "43", enabled: true }]);
});

test("fan removal requires confirmation and refreshes shifted pagination after an unknown response", async () => {
  const writes: unknown[] = [];
  const pages: number[] = [];
  const app = await launch(q => {
    if (q.action === "fans") {
      pages.push(q.page!);
      if (writes.length === 2) return { items: [author], hasMore: false };
      return { items: q.page === 1 ? [author] : [{ ...author, mid: "77", name: "粉丝乙" }], hasMore: q.page === 1 };
    }
    if (q.action === "editFollow") {
      writes.push(q.edit);
      return writes.length === 1 ? { state: "rejected", message: "移除失败" } : { state: "unknown" };
    }
  }, () => 1, "粉丝");
  await app.waitFor("label:移除粉丝 粉丝乙");
  await app.longPress("label:查看 粉丝乙 的投稿");
  await app.press("label:取消");
  expect(writes.length).toBe(0);
  await app.press("label:移除粉丝 粉丝乙");
  await app.press("label:确认移除");
  await app.waitFor("text:移除失败");
  await app.press("label:确认移除");
  await app.press("label:刷新核对");
  await app.waitFor("label:查看 作者 的投稿");
  expect(app.count("label:移除粉丝 粉丝乙")).toBe(0);
  expect(pages).toEqual([1, 2, 1]);
  expect(writes).toEqual([{ kind: "removeFan", mid: "77" }, { kind: "removeFan", mid: "77" }]);
});

test("only the main user's own space can modify fans, a nested peer cannot", async () => {
  const writes: unknown[] = [];
  const app = await launch(q => {
    if (q.action === "fans") return writes.length ? empty : { items: [author], hasMore: false };
    if (q.action === "editFollow") { writes.push(q.edit); return { state: "saved" }; }
  }, () => 1, "我的空间 UID 11");
  await app.press("label:查看粉丝");
  await app.press("label:查看 作者 的投稿");
  await app.press("label:查看粉丝");
  await app.waitFor("text:作者");
  expect(app.count("label:移除粉丝 作者")).toBe(0);
  await app.host.send("vod.back");
  await app.host.send("vod.back");
  await app.press("label:移除粉丝 作者");
  await app.press("label:确认移除");
  await app.waitFor("text:暂无粉丝");
  expect(writes).toEqual([{ kind: "removeFan", mid: "42" }]);
});

test("new fans in messages request recent entries and can follow back and unfollow", async () => {
  const writes: unknown[] = [];
  const app = await launch(q => {
    if (q.action === "messages") {
      if (q.request?.kind === "unread") return {};
      if (q.request?.kind === "privateUnread") return 0;
      return { items: [], cursor: null };
    }
    if (q.action === "fans" && q.newest) return { items: [{ ...author, time: 1750000000, attribute: writes.length === 1 ? 6 : 0 }], hasMore: false };
    if (q.action === "editFollow") { writes.push(q.edit); return { state: "saved" }; }
  }, () => 1, "消息");
  await app.press("label:新增粉丝");
  expect(app.count("label:移除粉丝 作者")).toBe(0);
  for (const label of ["回关", "取消关注"]) {
    await app.press("label:" + label + " 作者");
    await app.press("label:" + label);
  }
  await app.host.send("vod.back");
  await app.waitFor("label:刷新会话");
  expect(writes).toEqual([{ kind: "followBack", mid: "42", enabled: true }, { kind: "followBack", mid: "42", enabled: false }]);
});

test("follow order changes only after the profile acknowledges it and starts the same group at page one", async () => {
  const status = { revision: 1, accounts: ["11"], roles: ["11"], roleRevisions: [1], preferences: { followOrderType: 1 } };
  const reads: unknown[] = [];
  let attempts = 0;
  const app = await open("./App.tsx", { width: 320, height: 720, host: { handlers: {
    "profile.command": (data: unknown) => {
      const q = data as { action: string; preferences: { followOrderType: number } };
      if (q.action !== "setPreferences") return status;
      if (!attempts++) throw new Error("保存排序失败");
      return { ...status, revision: 2, preferences: q.preferences };
    },
    "vod.query": (data: unknown) => {
      const q = data as Query;
      if (q.action === "followGroups") return directory;
      if (q.action === "following" || q.action === "followGroup") reads.push([q.page, q.tagId ?? null, !!q.attention]);
      return empty;
    },
  } } });
  await app.press("label:我的");
  await app.press("label:关注");
  await app.press("label:音乐");
  await app.press("label:最常访问");
  await app.waitFor("text:保存排序失败");
  await app.press("label:最常访问");
  await app.waitFor("label:最近关注");
  expect(reads).toEqual([[1, null, true], [1, 7, true], [1, 7, false]]);
});
