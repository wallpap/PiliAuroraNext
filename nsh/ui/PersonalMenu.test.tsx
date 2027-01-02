import { expect, open, test } from "nsh/test";

const profile = {
  revision: 1, accounts: ["11", "22"], roles: ["11", "22", null, null],
  roleRevisions: [1, 2, 0, 0], preferences: {},
};
const empty = { items: [], hasMore: false };

test("guest shortcuts open login except for local downloads", async () => {
  const guest = { ...profile, accounts: [], roles: [null, null, null, null] };
  const restricted: string[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 640, platform: "android",
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const { action } = data as { action: string };
        if (action === "setIncognito" || action === "assignRoles") restricted.push(action);
        return guest;
      },
      "vod.query": (data: unknown) => {
        const { action } = data as { action: string };
        if (action === "downloadJobs") return [];
        if (["creator", "dynamics", "fans", "following", "history", "folderDirectory", "watchLater"].includes(action)) restricted.push(action);
        return empty;
      },
    } },
  });
  await app.press("label:我的");
  await app.waitFor("text:点击登录");
  const row = app.layout("label:下载")!.y;
  for (const label of ["离线缓存", "观看记录", "我的订阅", "稍后再看"]) {
    expect(app.layout("text:" + label)?.clipped).toBe(false);
  }
  for (const label of ["历史", "我的订阅", "稍后再看"]) expect(app.layout("label:" + label)!.y).toBe(row);
  for (const label of ["登录或选择主账号", "评论记录", "我的动态", "关注", "粉丝", "历史", "我的订阅", "稍后再看", "进入无痕模式", "切换账号"]) {
    await app.press("label:" + label);
    await app.waitFor("label:扫码登录");
    await app.press("id:vod-back");
    await app.waitFor("text:点击登录");
  }
  await app.press("label:下载");
  await app.waitFor("text:从视频或剧集详情添加下载");
  expect(restricted).toEqual([]);
});

test("my space sorts the submitted search and returns to the dashboard", async () => {
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 720, platform: "android",
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (request: unknown) => {
        const q = request as { action: string; mid: string; page: number; keyword: string; order?: string };
        if (q.action === "creator") return { name: "夜航" };
        if (q.action === "creatorVideos") reads.push([q.mid, q.page, q.keyword, q.order ?? "pubdate"].join(":"));
        return empty;
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的空间 UID 11");
  await app.waitFor("id:creator-identity");
  expect(app.count("id:page-heading")).toBe(0);
  expect(app.layout("label:最多收藏")?.clipped).toBe(false);
  await app.type("label:作者投稿关键词", "星河");
  await app.press("label:搜投稿");
  await app.type("label:作者投稿关键词", "待提交");
  await app.press("label:最多播放");
  await app.press("label:最多收藏");
  expect(reads).toEqual(["11:1::pubdate", "11:1:星河:pubdate", "11:1:星河:click", "11:1:星河:stow"]);
  await app.press("id:vod-back");
  await app.waitFor("label:我的空间 UID 11");
  await app.press("label:账号与备份");
  await app.waitFor("text:本机账号");
});

test("space keeps the archive, nested fans and dynamic detail on their own back steps", async () => {
  const reads: unknown[] = [];
  const post = { id: "75", author: "夜航", text: "近况", pictures: [] };
  const app = await open("./App.tsx", {
    width: 360, height: 800, platform: "android",
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (request: unknown) => {
        const q = request as { action: string; mid: string; roleRevision: number; feed: unknown };
        if (q.action === "creator") return { name: q.mid === "11" ? "夜航" : "访客", fans: 1 };
        if (q.action === "fans") {
          reads.push([q.mid, q.roleRevision]);
          return { items: [{ mid: "42", name: "访客", signature: "" }], hasMore: false };
        }
        if (q.action === "dynamics") {
          reads.push([q.feed, q.roleRevision]);
          return { items: [post], offset: null };
        }
        if (q.action === "dynamicDetail") return post;
        return empty;
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:我的空间 UID 11");
  await app.type("label:作者投稿关键词", "待提交");
  await app.press("label:查看粉丝");
  expect(reads).toEqual([["11", 1]]);
  expect(app.layout("label:刷新粉丝列表")?.clipped).toBe(false);
  await app.waitFor("text:访客");
  await app.press("label:查看 访客 的投稿");
  await app.waitFor("text:UID 42");
  await app.press("id:vod-back");
  expect(app.layout("label:刷新粉丝列表")?.clipped).toBe(false);
  await app.waitFor("label:查看 访客 的投稿");
  await app.press("id:vod-back");
  await app.press("label:动态");
  await app.waitFor("label:夜航的动态，近况");
  await app.press("label:夜航的动态，近况");
  await app.waitFor("text:近况");
  expect(app.count("id:page-heading")).toBe(0);
  await app.waitFor("label:转发");
  await app.press("label:转发");
  await app.waitFor("text:动态编辑");
  await app.press("id:vod-back");
  await app.waitFor("text:近况");
  expect(app.count("id:page-heading")).toBe(0);
  await app.press("id:vod-back");
  await app.press("label:投稿");
  expect(app.value("label:作者投稿关键词")).toBe("待提交");
  await app.press("label:动态");
  await app.waitFor("label:夜航的动态，近况");
  expect(reads).toEqual([["11", 1], [{ space: "11" }, 1]]);
});

test("fans keep both pages after visiting a creator and refresh with the main role", async () => {
  const pages: number[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 720, platform: "android",
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (request: unknown) => {
        const q = request as { action: string; page: number; roleRevision: number; mid: string };
        if (q.action === "creator") return { name: q.mid === "42" ? "作者乙" : "我的账号", fans: 2 };
        if (q.action !== "fans" || q.roleRevision !== 1) return empty;
        pages.push(q.page);
        const first = q.page === 1;
        return { items: [{ mid: first ? "41" : "42", name: first ? "甲" : "乙", signature: "" }], hasMore: first };
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:粉丝");
  await app.waitFor("label:查看 甲 的投稿");
  expect(app.count("label:搜索关注的用户")).toBe(0);
  await app.waitFor("label:查看 乙 的投稿");
  await app.press("label:查看 乙 的投稿");
  await app.waitFor("text:作者乙");
  await app.press("id:vod-back");
  await app.waitFor("label:查看 乙 的投稿");
  expect(pages).toEqual([1, 2]);
  await app.press("label:刷新粉丝列表");
  await app.waitFor("label:查看 甲 的投稿");
  await app.waitFor("label:查看 乙 的投稿");
  expect(pages).toEqual([1, 2, 1, 2]);
});

test("desktop toolbar hints follow the hovered button", async () => {
  const app = await open("./App.tsx", {
    platform: "windows", width: 1100, height: 760, clock: {},
    host: { handlers: { "profile.command": profile, "vod.query": empty } },
  });
  await app.press("label:我的");
  await app.waitFor("label:切换账号");
  for (const label of ["我的动态", "关注", "粉丝", "下载", "历史", "我的订阅", "稍后再看"]) {
    expect(app.layout("label:" + label)?.clipped).toBe(false);
    expect(app.layout("label:" + label)!.width <= 80).toBe(true);
  }
  expect(app.count("text:切换账号")).toBe(0);
  await app.hover("label:切换账号");
  await app.clock!.runFor(1000);
  expect(app.count("text:切换账号")).toBe(1);
  await app.hover("label:设置");
  await app.clock!.runFor(1000);
  expect(app.count("text:切换账号")).toBe(0);
  expect(app.count("text:设置")).toBe(1);
});

test("personal retries the main card, keeps zero fans and reloads after settings", async () => {
  const reads: string[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 640,
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (request: unknown) => {
        const { action, mid } = request as { action: string; mid: string };
        if (action !== "creator") return empty;
        reads.push(mid);
        if (reads.length === 1) throw new Error("离线");
        return { name: "夜航笔记", signature: "看星星", followingCount: 42, fans: 0 };
      },
    } },
  });
  await app.press("label:我的");
  await app.waitFor("label:个人资料读取失败，点击重试");
  expect(app.layout("label:稍后再看")?.clipped).toBe(false);
  await app.press("label:个人资料读取失败，点击重试");
  await app.waitFor("text:夜航笔记");
  expect(app.count("text:0")).toBe(1);
  expect(app.count("text:42")).toBe(1);
  expect(app.layout("label:我的订阅")!.y).toBe(app.layout("label:稍后再看")!.y);
  expect(app.layout("label:设置")!.y < app.layout("label:关注")!.y).toBe(true);
  await app.press("label:设置");
  await app.press("label:设置分类 账号与隐私");
  await app.waitFor("label:管理黑名单");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.waitFor("text:夜航笔记");
  expect(reads).toEqual(["11", "11", "11"]);
  await app.press("label:首页");
  await app.waitFor("id:home-bar");
});

test("personal hides the previous card after clearing the main role and keeps the history account", async () => {
  let status: typeof profile = profile;
  const reads: string[] = [];
  const owners: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 400, height: 760,
    host: { handlers: {
      "profile.command": () => status,
      "vod.query": (request: unknown) => {
        const { action, mid } = request as { action: string; mid: string };
        if (action === "history") owners.push((request as { owner: unknown }).owner);
        if (action !== "creator") return empty;
        reads.push(mid);
        return { name: "旧账号", fans: 9 };
      },
    } },
  });
  await app.press("label:我的");
  await app.waitFor("text:旧账号");
  status = { ...profile, revision: 2, roles: [null, "22", null, null], roleRevisions: [3, 2, 0, 0] };
  await app.press("id:profile-open");
  await app.waitFor("label:主账号，匿名");
  await app.press("id:vod-back");
  await app.waitFor("text:选择主账号");
  expect(app.count("text:旧账号")).toBe(0);
  expect(app.count("label:历史")).toBe(1);
  expect(app.count("label:收藏")).toBe(0);
  await app.press("label:我的订阅");
  await app.waitFor("label:主账号，匿名");
  await app.press("id:vod-back");
  await app.press("label:历史");
  expect(owners).toEqual([[2, null]]);
  expect(reads).toEqual(["11"]);
});

test("a resumed anonymous profile discards a stale switch and requires a main account to exit incognito", async () => {
  let status = { ...profile, incognito: false };
  const changes: string[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 640, platform: "android",
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const { action } = data as { action: string };
        if (action === "assignRoles" || action === "setIncognito") changes.push(action);
        return status;
      },
      "vod.query": empty,
    } },
  });
  await app.press("label:我的");
  await app.press("label:切换账号");
  await app.press("label:UID 22");
  await app.setLifecycle("background");
  status = { ...profile, revision: 2, incognito: true, roles: [null, null, null, null], roleRevisions: [3, 4, 0, 0] };
  await app.setLifecycle("active");
  await app.waitFor("text:选择主账号");
  expect(app.count("label:确认切换")).toBe(0);
  await app.press("label:退出无痕");
  await app.waitFor("label:主账号，匿名");
  expect(changes).toEqual([]);
});

test("a late member card cannot replace the active identity after switching accounts", async () => {
  let late!: (value: unknown) => void;
  const reads: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 360, height: 720, platform: "android", clock: {},
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const { action } = data as { action: string };
        if (action === "assignRoles") return { ...profile, revision: 2, roles: ["22", "22", null, null], roleRevisions: [3, 2, 0, 0] };
        return profile;
      },
      "vod.query": (data: unknown) => {
        const q = data as { action: string; mid: string; roleRevision: number };
        if (q.action !== "creator") return empty;
        reads.push([q.mid, q.roleRevision]);
        if (q.mid === "11") return new Promise(resolve => { late = resolve; });
        return { name: "新账号", vipStatus: 0, vipType: 2, fans: 0 };
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:切换账号");
  await app.press("label:UID 22");
  await app.press("label:确认切换");
  await app.waitFor("text:新账号");
  late({ name: "旧账号", vipStatus: 1, vipType: 2, fans: 500 });
  await app.clock!.runFor(50);
  expect(reads).toEqual([["11", 1], ["22", 3]]);
  expect(app.count("text:旧账号")).toBe(0);
  expect(app.count("label:大会员")).toBe(0);
  expect(app.count("text:0")).toBe(1);
  await app.longPress("label:我的空间 UID 22");
  await app.waitFor("text:本机账号");
});

test("guest toolbar cycles through theme modes in place and lets a failed save retry", async () => {
  const guest = { ...profile, accounts: [], roles: [], preferences: { themeMode: 2 } };
  const writes: number[] = [];
  const app = await open("./App.tsx", {
    platform: "android", width: 412, height: 732, colorScheme: "light",
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; preferences: { themeMode: number } };
        if (q.action === "setPreferences") {
          writes.push(q.preferences.themeMode);
          if (writes.length === 2) throw new Error("save failed");
          guest.revision++;
          guest.preferences = q.preferences;
        }
        return { ...guest };
      },
      "vod.query": empty,
    } },
  });
  await app.press("label:我的");
  const actions = ["评论记录", "进入无痕模式", "切换账号", "切换至浅色主题", "设置"];
  const first = app.layout("label:评论记录")!;
  actions.forEach((name, index) => expect(app.layout("label:" + name)!.x).toBe(first.x + index * 45));
  const textColor = () => app.spanStyle("text:点击登录")?.color;
  const light = textColor();
  await app.press("label:切换至浅色主题");
  await app.press("label:切换至深色主题");
  expect(textColor()).toBe(light);
  await app.press("label:主题保存失败，点击重试");
  await app.waitFor("label:切换至跟随系统主题");
  expect(textColor() !== light).toBe(true);
  await app.press("label:切换至跟随系统主题");
  expect(textColor()).toBe(light);
  expect(writes).toEqual([0, 1, 1, 2]);
});

test("the dashboard shows exact owner counts, caps progress, and opens a preview folder", async () => {
  const reads: number[] = [];
  const folder = { id: "99", title: "常看", count: 2, public: true };
  const app = await open("./App.tsx", {
    width: 412, height: 800, platform: "android",
    host: { handlers: {
      "profile.command": profile,
      "vod.query": (data: unknown) => {
        const q = data as { action: string; roleRevision: number };
        if (q.action === "creator") return { name: "夜航", fans: 5 };
        if (q.action === "accountDashboard") {
          reads.push(q.roleRevision);
          if (reads.length === 1) throw new Error("offline");
          return { money: 2.5, currentLevel: 5, currentExp: 17500, nextExp: 17000, dynamicCount: 12, followingCount: 3, fans: 12345 };
        }
        if (q.action === "folderDirectory") return { items: [folder], total: 1, hasMore: false };
        return empty;
      },
    } },
  });
  await app.press("label:我的");
  await app.press("label:账号统计读取失败，点击重试");
  await app.waitFor("text:12345");
  expect(app.count("label:5级")).toBe(1);
  for (const value of ["2.5", "17500", "/17000", "12", "3"]) expect(app.count("text:" + value)).toBe(1);
  expect(app.layout("id:member-progress")?.width).toBe(225);
  expect(reads).toEqual([1, 1]);
  await app.press("label:打开收藏夹 常看");
  await app.waitFor("text:常看");
  expect(app.count("label:我的空间 UID 11")).toBe(0);
});

test("comment history confirms local removal, retries failed reads and returns to mine", async () => {
  const reads: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 360, height: 720, platform: "android",
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; roleRevision: number; remove?: string };
        if (q.action !== "savedReplies") return profile;
        reads.push([q.roleRevision, q.remove ?? null]);
        if (reads.length === 1) throw new Error("read failed");
        return q.remove ? [] : [{ id: "11", message: "昨夜星辰", author: "夜航", subject: { video: "101" } }];
      },
      "vod.query": empty,
    } },
  });
  await app.press("label:我的");
  await app.press("label:评论记录");
  await app.press("label:评论记录读取失败，点击重试");
  await app.waitFor("text:昨夜星辰");
  await app.press("label:清空记录");
  await app.press("label:取消");
  await app.press("label:移除记录");
  await app.press("label:确认移除");
  await app.waitFor("text:暂无评论记录");
  expect(reads).toEqual([[1, null], [1, null], [1, "11"]]);
  await app.press("id:vod-back");
  await app.waitFor("label:我的空间 UID 11");
});
