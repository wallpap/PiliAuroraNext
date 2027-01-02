import { expect, open, test } from "nsh/test";

test("settings keep the selected category across search, nested pages and resize", async () => {
  const app = await open("./App.tsx", {
    platform: "windows", width: 1280, height: 800,
    host: { handlers: {
      "profile.command": { revision: 1, accounts: ["11"], roles: ["11", null, null, null], roleRevisions: [1, 0, 0, 0], preferences: {} },
      "vod.query": { items: [], hasMore: false },
    } },
  });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:设置分类 账号与隐私");
  expect(app.count("label:打开视频时自动播放")).toBe(0);
  expect(app.layout("label:设置分类 账号与隐私")!.x < app.layout("label:管理黑名单")!.x).toBe(true);
  await app.press("label:管理黑名单");
  await app.waitFor("label:刷新黑名单");
  await app.press("id:vod-back");
  expect(app.accessibility("label:设置分类 账号与隐私")?.selected).toBe(true);
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "自动播放");
  await app.waitFor("label:打开视频时自动播放");
  await app.press("id:vod-back");
  await app.setViewport(320, 720);
  await app.waitFor("label:管理黑名单");
  expect(app.count("id:settings-index")).toBe(0);
  expect(app.count("text:账号与隐私")).toBe(1);
  expect(app.count("label:打开视频时自动播放")).toBe(0);
  await app.press("id:vod-back");
  await app.waitFor("id:settings-index");
  expect(app.count("id:settings-detail")).toBe(0);
  await app.press("label:设置分类 播放器设置");
  await app.waitFor("label:打开视频时自动播放");
  expect(app.count("id:settings-index")).toBe(0);
});

test("discovery settings apply confirmed grid widths and popular entrances to the current readers", async () => {
  const writes: object[] = [];
  const reads: string[] = [];
  const status = { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} };
  const app = await open("./App.tsx", { width: 360, height: 700, platform: "windows", host: { handlers: {
    "profile.command": (request: unknown) => {
      const q = request as { action: string; preferences: object };
      if (q.action === "setPreferences") {
        writes.push(q.preferences);
        if (writes.length === 1) throw new Error("宽度暂时无法保存");
        Object.assign(status.preferences, q.preferences);
        status.revision++;
      }
      return status;
    },
    "vod.query": (request: unknown) => {
      const { action } = request as { action: string };
      reads.push(action);
      return { items: [0, 1, 2, 3].map(i => ({ title: "视频" + i, bvid: "BV" + i, author: "UP", cover: null })), hasMore: false };
    },
  } } });
  await app.waitFor("label:视频0");
  const row = (index: number) => app.layout("label:视频" + index)!.y;
  expect(row(0)).toBe(row(1));
  await app.press("label:热门");
  expect(app.count("label:打开每周必看")).toBe(0);
  expect(row(1) > row(0)).toBe(true);
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "列表宽度");
  const widths = "label:列表宽度（dp）限制";
  await app.press(widths);
  expect(app.count("text:240dp")).toBe(2);
  await app.drag("label:主页推荐流", { x: 360 });
  await app.host.send("vod.back");
  await app.waitFor(widths);
  expect(writes).toEqual([]);
  await app.press(widths);
  expect(app.count("text:240dp")).toBe(2);
  await app.drag("label:主页推荐流", { x: 360 });
  await app.drag("label:其他", { x: -360 });
  await app.press("label:确定");
  await app.waitFor("text:宽度暂时无法保存");
  expect(app.count("text:500dp")).toBe(1);
  expect(app.count("text:150dp")).toBe(1);
  await app.press("label:确定");
  await app.waitFor(widths);
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "显示热门推荐");
  expect(app.accessibility("label:显示热门推荐")?.checked).toBe("false");
  await app.press("label:显示热门推荐");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.waitFor("label:打开每周必看");
  expect(row(1) > row(0)).toBe(true);
  await app.setViewport(480, 700);
  expect(row(1)).toBe(row(0));
  await app.press("label:推荐");
  expect(row(1) > row(0)).toBe(true);
  const patch = { recommendCardWidth: 500, smallCardWidth: 150 };
  expect(writes).toEqual([patch, patch, { showHotRcmd: true }]);
  expect(reads).toEqual(["recommendations", "popular"]);
});

test("subtitle settings preview both sizes and persist only the changed slider", async () => {
  const writes: unknown[] = [];
  const status = { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0],
    preferences: { subtitleBgOpacity: 0 } };
  const app = await open("./App.tsx", {
    width: 320, height: 760, platform: "android",
    host: { handlers: {
      "profile.command": (request: unknown) => {
        const q = request as { action: string; preferences: object };
        if (q.action === "setPreferences") {
          writes.push(q.preferences);
          if (writes.length === 1) throw new Error("字幕设置保存失败");
          Object.assign(status.preferences, q.preferences);
          status.revision++;
        }
        return status;
      },
      "vod.query": { items: [], hasMore: false },
    } },
  });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "描边宽度");
  await app.waitFor("label:描边宽度");
  const height = app.layout("id:subtitle-preview")!.height;
  await app.press("label:全屏字幕预览");
  expect(app.layout("id:subtitle-preview")!.height > height).toBe(true);
  await app.press("label:普通字幕预览");
  expect(app.layout("label:字幕大小")?.clipped).toBe(false);
  await app.drag("label:字幕大小", { x: 150 });
  await app.waitFor("text:字幕设置保存失败");
  expect(app.layout("id:subtitle-preview")!.height).toBe(height);
  expect(app.layout("label:刷新设置")?.clipped).toBe(false);
  await app.press("label:刷新设置");
  await app.drag("label:字幕大小", { x: 150 });
  expect(writes).toEqual([{ subtitleFontScale: 2.5 }, { subtitleFontScale: 2.5 }]);
  expect(app.layout("id:subtitle-preview")!.height > height).toBe(true);
  await app.press("label:恢复默认字幕样式");
  await app.waitFor("text:100%");
  expect(app.count("label:描边宽度")).toBe(0);
});

test("settings search applies sparse Flutter defaults and preserves explicit zero values", async () => {
  const edits: unknown[] = [];
  let preferences = { subtitlePreferenceV2: 3 };
  const app = await open("./App.tsx", { width: 320, height: 640, platform: "android", host: { handlers: {
    "profile.command": (data: unknown) => {
      const q = data as { preferences?: object };
      if (q.preferences) {
        preferences = { ...preferences, ...q.preferences };
        edits.push(q.preferences);
      }
      return { revision: 1 + edits.length, accounts: [], roles: [], roleRevisions: [], preferences };
    },
    "vod.query": () => ({ items: [], hasMore: false }),
  } } });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "字幕");
  expect(app.accessibility("label:静音时允许 AI 字幕")?.selected).toBe(true);
  expect(app.layout("label:静音时允许 AI 字幕")?.clipped).toBe(false);
  expect(app.accessibility("label:分 P 继承字幕状态")?.checked).toBe("false");
  await app.press("label:默认关闭");
  await app.press("label:分 P 继承字幕状态");
  expect(app.accessibility("label:默认关闭")?.selected).toBe(true);
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "章节");
  expect(app.accessibility("label:显示视频分段信息")?.checked).toBe("true");
  await app.press("label:显示视频分段信息");
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "记录评论");
  expect(app.accessibility("label:记录评论")?.checked).toBe("true");
  await app.press("label:记录评论");
  expect(app.accessibility("label:记录评论")?.checked).toBe("false");
  expect(edits).toEqual([{ subtitlePreferenceV2: 0 }, { inheritSubtitleState: true }, { showViewPoints: false }, { saveReply: false }]);
});

test("settings search narrows individual controls and survives a round trip to accounts", async () => {
  const app = await open("./App.tsx", {
    width: 320, height: 600,
    host: { handlers: {
      "profile.command": { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences: {} },
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "倍速");
  expect(app.count("label:打开视频时自动播放")).toBe(0);
  expect(app.layout("label:1.25×")?.clipped).toBe(false);
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "备份");
  await app.press("label:管理账号与备份");
  await app.waitFor("label:扫码登录");
  await app.press("id:vod-back");
  expect(app.value("label:搜索设置")).toBe("备份");
  await app.press("id:vod-back");
  await app.waitFor("id:settings-index");
  await app.press("label:搜索设置");
  expect(app.value("label:搜索设置")).toBe("");
  expect(app.count("id:settings-index")).toBe(0);
  expect(app.count("id:settings-detail")).toBe(0);
  expect(app.layout("label:搜索设置")!.y < 56).toBe(true);
  await app.type("label:搜索设置", "不存在的设置");
  await app.waitFor("text:没有匹配的设置");
  await app.press("label:清除设置搜索");
  expect(app.value("label:搜索设置")).toBe("");
  expect(app.count("text:没有匹配的设置")).toBe(0);
  await app.press("label:关闭设置搜索");
  await app.waitFor("id:settings-index");
});

for (const platform of ["windows", "android"] as const)
test(platform + " appearance saves Flutter modes and dynamic colors, then refreshes after settings import", async () => {
  let preferences = {};
  const edits: unknown[] = [];
  let revision = 3;
  const app = await open("./App.tsx", { width: 320, height: 680, platform, host: { handlers: {
    "profile.command": (data: unknown) => {
      const q = data as { action: string; revision: number; preferences: object };
      if (q.action === "setPreferences") {
        edits.push([q.revision, q.preferences]);
        preferences = { ...preferences, ...q.preferences };
        revision++;
      } else if (q.action === "commit") {
        preferences = { themeMode: 1, isPureBlackTheme: true };
        revision++;
      }
      return { revision, accounts: [], roles: [], roleRevisions: [], preferences };
    },
    "profile.import": { id: 1, summary: { imported: 2, skipped: 0 } },
    "vod.query": () => ({ items: [], hasMore: false }),
  } } });
  if (platform === "android") await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "跟随系统");
  expect(app.count("label:纯黑主题")).toBe(0);
  await app.press("label:主题模式");
  expect(app.accessibility("label:跟随系统")?.selected).toBe(true);
  expect(app.layout("label:浅色")?.clipped).toBe(false);
  await app.press("label:跟随系统");
  await app.press("label:主题模式");
  await app.press("label:浅色");
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "动态取色");
  await app.press("label:应用主题");
  await app.waitFor("text:选择应用主题");
  expect(app.accessibility("label:动态取色")?.checked).toBe("true");
  expect(app.count("label:默认绿")).toBe(0);
  await app.press("label:动态取色");
  expect(app.accessibility("label:默认绿")?.selected).toBe(true);
  expect(app.layout("label:粉红色")?.clipped).toBe(false);
  await app.press("label:动态取色");
  await app.waitFor("text:暂时无法获取系统颜色，请稍后重试");
  expect(app.accessibility("label:动态取色")?.checked).toBe("false");
  await app.press("label:粉红色");
  expect(app.accessibility("label:粉红色")?.selected).toBe(true);
  expect(edits).toEqual([[3, { themeMode: 0 }], [4, { dynamicColor: false }], [5, { customColor: 1 }]]);
  await app.press("id:vod-back");
  expect(app.value("label:搜索设置")).toBe("动态取色");
  await app.waitFor("text:当前主题：指定颜色");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.press("label:设置");
  await app.press("label:设置分类 外观设置");
  await app.waitFor("text:浅色");
  await app.press("label:应用主题");
  expect(app.accessibility("label:粉红色")?.selected).toBe(true);
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.press("label:设置分类 账号与隐私");
  await app.press("label:管理账号与备份");
  await app.press("id:profile-import-settings");
  await app.press("id:profile-confirm-import");
  await app.waitFor("text:备份已导入");
  await app.press("id:vod-back");
  await app.press("id:vod-back");
  await app.press("label:设置分类 外观设置");
  await app.waitFor("text:深色");
  expect(app.accessibility("label:纯黑主题")?.checked).toBe("true");
  await app.waitFor("text:当前主题：动态取色");
  await app.press("label:主题模式");
  await app.press("label:跟随系统");
  expect(edits[3]).toEqual([7, { themeMode: 2 }]);
});

test("custom theme validates hex, previews both modes, and remembers the saved seed across presets", async () => {
  const preferences = { themeMode: 0, dynamicColor: false, customColor: 0, customThemeSlot: 0 };
  let failOnce = true;
  const edits: unknown[] = [];
  const app = await open("./App.tsx", { width: 320, height: 640, platform: "android", host: { handlers: {
    "profile.command": (data: unknown) => {
      const q = data as { preferences?: { customColor?: number } };
      if (q.preferences) {
        if (q.preferences.customColor && failOnce) {
          failOnce = false;
          throw new Error("保存主题色失败");
        }
        edits.push(q.preferences);
        Object.assign(preferences, q.preferences);
        if (preferences.customColor > 18) preferences.customThemeSlot = preferences.customColor;
      }
      return { revision: edits.length, accounts: [], roles: [], roleRevisions: [], preferences };
    },
    "vod.query": () => ({ items: [], hasMore: false }),
  } } });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "自定义主题色");
  await app.press("label:应用主题");
  await app.press("label:自定义");
  expect(app.value("label:色值")).toBe("#5CB67B");
  await app.press("label:饱和度与明度调色盘");
  expect(app.value("label:色值") === "#5CB67B").toBe(false);
  const before = app.value("label:色值");
  await app.drag("label:色相", { x: 80 });
  expect(app.value("label:色值") === before).toBe(false);
  expect(app.accessibility("label:浅色")?.selected).toBe(true);
  await app.press("label:深色");
  expect(app.accessibility("label:深色")?.selected).toBe(true);
  await app.clear("label:色值");
  await app.type("label:色值", "#12345G");
  expect(app.enabled("label:应用")).toBe(false);
  await app.setKeyboardHeight(276);
  expect(app.layout("label:取消")?.clipped).toBe(false);
  expect(app.layout("label:应用")!.y + app.layout("label:应用")!.height <= 640 - 276).toBe(true);
  await app.press("label:取消");
  await app.setKeyboardHeight(0);
  await app.press("label:自定义");
  await app.host.send("vod.back");
  expect(app.count("label:色值")).toBe(0);
  expect(edits).toEqual([]);
  await app.press("label:主题模式");
  await app.press("label:深色");
  await app.press("label:自定义");
  expect(app.accessibility("label:深色")?.selected).toBe(true);
  await app.clear("label:色值");
  await app.type("label:色值", "abcdef");
  await app.press("label:应用");
  await app.waitFor("text:保存主题色失败");
  expect(app.value("label:色值")).toBe("abcdef");
  await app.press("label:应用");
  expect(app.accessibility("label:自定义")?.selected).toBe(true);
  await app.press("label:默认绿");
  await app.press("id:vod-back");
  await app.press("label:应用主题");
  await app.press("label:自定义");
  expect(app.value("label:色值")).toBe("#ABCDEF");
  expect(edits).toEqual([{ themeMode: 1 }, { customColor: 0xffabcdef }, { customColor: 0 }]);
});

test("order search exposes the imported Flutter index and writes just the selected mode", async () => {
  let playRepeat = 4;
  const edits: unknown[] = [];
  const app = await open("./App.tsx", {
    width: 320, height: 600, host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; preferences: { playRepeat: number } };
        if (q.action === "setPreferences") {
          edits.push(q.preferences);
          playRepeat = q.preferences.playRepeat;
        }
        return { revision: 3 + edits.length, accounts: [], roles: [], roleRevisions: [], preferences: { playRepeat } };
      },
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "循环");
  expect(app.accessibility("label:自动连播")?.selected).toBe(true);
  expect(app.count("label:打开视频时自动播放")).toBe(0);
  expect(app.count("label:1.25×")).toBe(0);
  await app.press("label:单个循环");
  expect(app.accessibility("label:单个循环")?.selected).toBe(true);
  expect(edits).toEqual([{ playRepeat: 2 }]);
});

test("painted controls expose confirmed switch and speed states at phone width", async () => {
  let preferences = {};
  const app = await open("./App.tsx", {
    width: 320, height: 900,
    host: { handlers: {
      "profile.command": (data: unknown) => {
        const q = data as { action: string; preferences: object };
        if (q.action === "setPreferences") preferences = { ...preferences, ...q.preferences };
        return { revision: 1, accounts: [], roles: [null, null, null, null], roleRevisions: [0, 0, 0, 0], preferences };
      },
      "vod.query": () => ({ items: [], hasMore: false }),
    } },
  });
  await app.press("label:设置");
  await app.press("label:设置分类 推荐与过滤");
  const filter = "label:按主账号黑名单过滤作者";
  await app.waitFor(filter);
  expect(app.accessibility(filter)?.checked).toBe("true");
  await app.press(filter);
  expect(app.accessibility(filter)?.checked).toBe("false");
  expect(app.enabled("label:检查合作视频作者")).toBe(false);
  await app.press("id:vod-back");
  await app.press("label:设置分类 播放器设置");
  expect(app.layout("label:1.25×")?.clipped).toBe(false);
  expect(app.layout("label:1.25×")?.height).toBe(app.layout("label:1×")?.height);
  await app.press("id:vod-back");
  await app.press("label:设置分类 外观设置");
  const theme = "label:纯黑主题";
  expect(app.accessibility(theme)?.checked).toBe("false");
  await app.press(theme);
  expect(app.accessibility(theme)?.checked).toBe("true");
  expect(preferences).toEqual({ filterBlockedAuthors: false, isPureBlackTheme: true });
  await app.press("id:vod-back");
  await app.press("label:设置分类 推荐与过滤");
  const hide = "label:隐藏订阅中的失效视频";
  expect(app.accessibility(hide)?.checked).toBe("false");
  await app.press(hide);
  expect(app.accessibility(hide)?.checked).toBe("true");
  await app.press("id:vod-back");
  await app.press("label:设置分类 播放器设置");
  await app.press("label:1.25×");
  expect(app.accessibility("label:1.25×")?.selected).toBe(true);
  expect(app.accessibility("label:1×")?.selected).toBe(false);
  await app.press("id:vod-back");
  await app.press("label:返回");
  await app.waitFor("id:home-bar");
});

test("default quality choices are searchable, fit narrow screens and preserve separate preferences", async () => {
  const edits: unknown[] = [];
  let preferences = { defaultVideoQa: 127 };
  const app = await open("./App.tsx", { width: 320, height: 680, platform: "android", host: { handlers: {
    "profile.command": (data: unknown) => {
      const q = data as { preferences?: object };
      if (q.preferences) {
        preferences = { ...preferences, ...q.preferences };
        edits.push(q.preferences);
      }
      return { revision: 1 + edits.length, accounts: [], roles: [], roleRevisions: [], preferences };
    },
    "vod.query": () => ({ items: [], hasMore: false }),
  } } });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "画质");
  expect(app.accessibility("label:默认画质 8K")?.selected).toBe(true);
  expect(app.layout("label:默认画质 1080P 高码率")?.clipped).toBe(false);
  await app.press("label:默认画质 1080P");
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "音质");
  await app.press("label:默认音质 132K");
  expect(edits).toEqual([{ defaultVideoQa: 80 }, { defaultAudioQa: 30232 }]);
});

test("gesture settings preserve imported custom values and only replace confirmed fields", async () => {
  let preferences = { speedsList: [1, 2, 3, 4], longPressSpeedDefault: 2.75, fastForBackwardDuration: 7, enableQuickDouble: false, sliderOffset: 85 };
  const edits: unknown[] = [];
  const app = await open("./App.tsx", { width: 320, height: 800, platform: "android", host: { handlers: {
    "profile.command": (data: unknown) => {
      const q = data as { action: string; revision: number; preferences: object };
      if (q.action === "setPreferences") {
        edits.push([q.revision, q.preferences]);
        preferences = { ...preferences, ...q.preferences };
      }
      return { revision: 12 + edits.length, accounts: [], roles: [], roleRevisions: [], preferences };
    },
    "vod.query": () => ({ items: [], hasMore: false }),
  } } });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:搜索设置");
  await app.type("label:搜索设置", "手势");
  expect(app.accessibility("label:双击快退/快进")?.checked).toBe("false");
  expect(app.accessibility("label:启用键盘控制")?.checked).toBe("true");
  expect(app.accessibility("label:双击快进/快退时长 7 秒")?.selected).toBe(true);
  expect(app.accessibility("label:默认长按倍速 2.75×")?.selected).toBe(true);
  expect(app.layout("label:默认长按倍速 2.75×")?.clipped).toBe(false);
  await app.press("label:双击快进/快退时长 15 秒");
  await app.press("label:动态长按倍速");
  expect(app.count("label:默认长按倍速 2.75×")).toBe(0);
  await app.press("label:动态长按倍速");
  expect(app.accessibility("label:默认长按倍速 2.75×")?.selected).toBe(true);
  await app.press("label:默认长按倍速 4×");
  await app.press("label:启用键盘控制");
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "滑动");
  expect(app.accessibility("label:滑动快进/快退时长 85 秒")?.selected).toBe(true);
  await app.press("label:滑动快进/快退使用相对时长");
  expect(app.accessibility("label:滑动快进/快退时长 85%")?.selected).toBe(true);
  await app.press("label:滑动快进/快退时长 50%");
  await app.press("label:中间滑动进入/退出全屏");
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "全屏与播放控件");
  expect(app.accessibility("label:全屏显示锁定按钮")?.checked).toBe("true");
  expect(app.accessibility("label:自动全屏")?.checked).toBe("false");
  expect(app.accessibility("label:自动退出全屏")?.checked).toBe("true");
  await app.press("label:延长播放控件显示时间");
  await app.press("label:仅全屏时隐藏");
  expect(app.accessibility("label:仅全屏时隐藏")?.selected).toBe(true);
  await app.press("label:清除设置搜索");
  await app.type("label:搜索设置", "按重力转屏");
  expect(app.accessibility("label:按视频方向")?.selected).toBe(true);
  await app.press("label:按重力转屏");
  expect(app.accessibility("label:按重力转屏")?.selected).toBe(true);
  await app.press("label:按视频方向");
  expect(edits).toEqual([[12, { fastForBackwardDuration: 15 }], [13, { enableAutoLongPressSpeed: true }],
    [14, { enableAutoLongPressSpeed: false }], [15, { longPressSpeedDefault: 4 }], [16, { keyboardControl: false }],
    [17, { useRelativeSlide: true }], [18, { sliderOffset: 50 }], [19, { enableSlideFS: false }],
    [20, { enableLongShowControl: true }], [21, { btmProgressBehavior: 3 }],
    [22, { fullScreenMode: 5 }], [23, { fullScreenMode: 0 }]]);
});

test("content settings change video and season replies independently of recommendations", async () => {
  const preferences = { showVideoReply: false };
  const edits: object[] = [];
  const app = await open("./App.tsx", { platform: "android", width: 390, height: 844, host: { handlers: {
    "profile.command": (request: unknown) => {
      const patch = (request as { preferences?: object }).preferences;
      if (patch) {
        Object.assign(preferences, patch);
        edits.push(patch);
      }
      return { revision: 1 + edits.length, accounts: [], roles: [], roleRevisions: [], preferences: { ...preferences } };
    },
    "vod.query": { items: [], hasMore: false },
  } } });
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:设置分类 内容与互动");
  expect(app.accessibility("label:显示视频评论")?.checked).toBe("false");
  expect(app.accessibility("label:显示番剧评论")?.checked).toBe("true");
  await app.press("label:显示视频评论");
  await app.press("label:显示番剧评论");
  await app.press("label:视频页显示相关视频");
  expect(edits).toEqual([{ showVideoReply: true }, { showBangumiReply: false }, { showRelatedVideo: false }]);
});

test("Android restores the saved non-fullscreen orientation independently of player direction", async () => {
  const preferences = { horizontalScreen: true, fullScreenMode: 3 };
  let revision = 1;
  const app = await open("./App.tsx", { platform: "android", width: 390, height: 844, host: { handlers: {
    "profile.command": (request: unknown) => {
      const patch = (request as { preferences?: object }).preferences;
      if (patch) {
        Object.assign(preferences, patch);
        revision++;
      }
      return { revision, accounts: [], roles: [], roleRevisions: [], preferences: { ...preferences } };
    },
    "vod.query": { items: [], hasMore: false },
    "vod.system-bars": true,
  } } });
  const bars = () => app.host.posts().filter(event => event.name === "vod.system-bars").at(-1)?.data;
  await app.press("label:我的");
  await app.press("label:设置");
  await app.press("label:设置分类 外观设置");
  expect(app.accessibility("label:横屏适配")?.checked).toBe("true");
  expect(bars()).toEqual({ dark: false, player: false, horizontalScreen: true });
  await app.press("label:横屏适配");
  expect(bars()).toEqual({ dark: false, player: false, horizontalScreen: false });
  expect(preferences.fullScreenMode).toBe(3);
});
