import { expect, open, test } from "nsh/test";

const base = {
  mid: "42", name: "旅人", birthday: "2000-02-29", sex: 0, coins: 6.5, sign: "夜航",
  face: "https://i0.hdslb.com/bfs/face/old.jpg", canEdit: true, canUpload: true,
};
type Request = { action: string; mid: string; roleRevision: number; edit?: unknown };
async function profile(query: (request: Request) => unknown, revision = () => 7, platform: "android" | "windows" = "android") {
  const app = await open("./App.tsx", {
    platform, width: 320, height: 640,
    host: { handlers: {
      "profile.command": () => ({
        revision: revision(), accounts: ["42"], roles: ["42"], roleRevisions: [revision()], preferences: {},
      }),
      "vod.query": (data: unknown) => {
        const q = data as Request;
        if (q.action === "creator") return { name: "旅人" };
        if (q.action === "profileDetails" || q.action === "editProfile") return query(q);
        return { items: [], hasMore: false };
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的空间 UID 42");
  await app.waitFor("label:编辑资料");
  expect(app.layout("label:编辑资料")?.clipped).toBe(false);
  await app.press("label:编辑资料");
  return app;
}

test("profile rename requires confirmation and enough coins, checks an unknown receipt before more edits", async () => {
  let reads = 0;
  let finish!: (receipt: unknown) => void;
  const writes: unknown[] = [];
  const app = await profile(q => {
    if (q.action === "profileDetails") {
      if (++reads === 1) throw new Error("未读取到资料");
      if (reads === 3) return { ...base, name: null };
      if (reads === 4) return { ...base, name: "山河", coins: 0.5 };
      return base;
    }
    writes.push([q.mid, q.roleRevision, q.edit]);
    return new Promise(resolve => { finish = resolve; });
  });
  await app.waitFor("text:未读取到资料");
  await app.press("label:重试");
  await app.press("label:昵称");
  const rename = "label:花费 6 枚硬币改名";
  expect(app.enabled(rename)).toBe(false);
  await app.clear("label:新昵称");
  await app.type("label:新昵称", "  山河 ");
  expect(writes).toEqual([]);
  expect(app.layout(rename)?.clipped).toBe(false);
  await app.press(rename);
  await app.waitFor("label:提交中");
  await app.host.send("vod.back");
  expect(app.count("label:提交中")).toBe(1);
  finish({ state: "unknown" });
  await app.waitFor("label:刷新核对");
  expect(app.enabled("label:昵称")).toBe(false);
  await app.press("label:刷新核对");
  await app.waitFor("text:资料尚不完整，请稍后刷新核对");
  expect(app.enabled("label:头像")).toBe(false);
  await app.press("label:刷新核对");
  await app.waitFor("text:山河");
  await app.press("label:昵称");
  await app.waitFor("text:修改昵称需要 6 枚硬币，余额不足");
  expect(writes).toEqual([["42", 7, { kind: "rename", from: "旅人", value: "山河" }]]);
});

test("profile editor retains rejected text, changes sex and birthday, and cancels without a write", async () => {
  const writes: unknown[] = [];
  const app = await profile(q => {
    if (q.action === "profileDetails") return base;
    writes.push(q.edit);
    return writes.length === 1 ? { state: "rejected", message: "签名被拒绝" } : { state: "saved" };
  }, undefined, "windows");
  await app.press("label:个性签名");
  await app.clear("label:新个性签名");
  await app.type("label:新个性签名", "归航");
  await app.press("label:确认修改");
  await app.waitFor("text:签名被拒绝");
  await app.press("label:确认修改");
  await app.waitFor("text:归航");
  await app.press("label:性别");
  await app.press("label:女");
  await app.press("label:确认修改");
  await app.waitFor("text:女");
  await app.press("label:出生年月");
  await app.waitFor("id:birthday-calendar");
  await app.press("label:2000-02-28");
  await app.press("label:确认修改");
  await app.waitFor("text:2000-02-28");
  await app.press("label:昵称");
  await app.clear("label:新昵称");
  await app.type("label:新昵称", "未提交");
  await app.host.send("vod.back");
  await app.waitFor("label:昵称");
  expect(writes.length).toBe(4);
  await app.press("label:昵称");
  await app.clear("label:新昵称");
  await app.type("label:新昵称", "远山");
  await app.press("label:花费 6 枚硬币改名");
  await app.waitFor("text:远山");
  await app.press("label:昵称");
  await app.waitFor("text:修改昵称需要 6 枚硬币，余额不足");
  await app.press("id:vod-back");
  await app.waitFor("label:作者投稿关键词");
  expect(writes).toEqual([
    { kind: "sign", value: "归航" }, { kind: "sign", value: "归航" },
    { kind: "sex", value: 2 }, { kind: "birthday", value: "2000-02-28" },
    { kind: "rename", from: "旅人", value: "远山" },
  ]);
});

test("profile avatar rejects GIF, previews before upload, cancels and refreshes only after confirmation", async () => {
  let reads = 0;
  const writes: unknown[] = [];
  const app = await profile(q => {
    if (q.action === "profileDetails") return { ...base, face: ++reads === 1 ? base.face : "https://i0.hdslb.com/bfs/face/new.jpg" };
    writes.push(q.edit);
    return { state: "saved" };
  });
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  let gif = true;
  app.onPick(() => [gif ? { type: "image/gif", name: "a.gif", data: new Uint8Array([71,73,70,56,57,97]) }
    : { type: "image/png", name: "a.png", data: Uint8Array.from(atob(png), byte => byte.charCodeAt(0)) }]);
  await app.press("label:头像");
  await app.waitFor("text:头像不能使用 GIF");
  gif = false;
  await app.press("label:头像");
  await app.waitFor("label:待上传的头像");
  await app.press("label:取消");
  expect(writes).toEqual([]);
  await app.press("label:头像");
  await app.waitFor("label:待上传的头像");
  await app.press("label:更换头像");
  await app.waitFor("label:头像");
  expect(writes).toEqual([{ kind: "avatar", data: png }]);
  expect(reads).toBe(2);
});

test("profile editor discards a late rename when credentials change for the same UID", async () => {
  let revision = 7;
  let finish!: (receipt: unknown) => void;
  const writes: unknown[] = [];
  const app = await profile(q => {
    if (q.action === "profileDetails") return q.roleRevision === 7 ? base : { ...base, name: "新资料", canEdit: false };
    writes.push(q.roleRevision);
    return new Promise(resolve => { finish = resolve; });
  }, () => revision);
  await app.press("label:昵称");
  await app.clear("label:新昵称");
  await app.type("label:新昵称", "旧请求");
  await app.press("label:花费 6 枚硬币改名");
  await app.waitFor("label:提交中");
  await app.setLifecycle("background");
  revision = 8;
  await app.setLifecycle("active");
  await app.waitFor("label:编辑资料");
  await app.press("label:编辑资料");
  await app.waitFor("text:新资料");
  finish({ state: "saved" });
  await app.press("label:昵称");
  await app.waitFor("text:修改资料需要重新登录主账号");
  expect(app.count("text:旧请求")).toBe(0);
  expect(writes).toEqual([7]);
});
