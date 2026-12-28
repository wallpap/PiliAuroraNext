import { expect, open, test } from "nsh/test";

function home(preferences: Record<string, boolean | number>, dynamicColors?: string[]) {
  return open("./App.tsx", {
    platform: "android", width: 360, height: 760, colorScheme: "light",
    host: {
      params: dynamicColors ? { dynamicColors } : {},
      handlers: {
        "profile.command": { revision: 1, accounts: [], roles: [], roleRevisions: [], preferences },
        "vod.query": { items: [], hasMore: false },
      },
    },
  });
}

// Reference colors from Flutter ThemeUtils.getAllTheme() and darkenTheme().
test("system brightness repaints the open home page, including the dark-only black override", async () => {
  const app = await home({ themeMode: 2, isPureBlackTheme: true });
  const background = () => app.viewStyle("id:home-bar")?.backgroundColor;
  const foreground = () => app.spanStyle("id:home-bar >> text:首页")?.color;
  expect(background()).toBe("#edeee9ff");
  expect(foreground()).toBe("#191c19ff");
  await app.setColorScheme("dark");
  expect(background()).toBe("#0f100fff");
  expect(foreground()).toBe("#bfc1bdff");
  await app.setColorScheme("light");
  expect(background()).toBe("#edeee9ff");
});

test("a saved dark preference overrides the host and malformed platform palettes fall back", async () => {
  const app = await home({ themeMode: 1 }, Array(65).fill("invalid"));
  expect(app.viewStyle("id:home-bar")?.backgroundColor).toBe("#1d201dff");
});

// Five TonalPalette.asList arrays from Flutter, with hue 33 and chromas 36/16/24/6/8.
const platformColors = [
  "#000000", "#3a0a01", "#561f10", "#723524", "#8f4b39", "#ad6350", "#cb7c67", "#ea9680", "#ffb4a1", "#ffdbd2", "#ffede9", "#fffbff", "#ffffff",
  "#000000", "#2c150f", "#442a23", "#5d4038", "#77574e", "#926f66", "#ae887f", "#caa298", "#e7bdb3", "#ffdbd2", "#ffede9", "#fffbff", "#ffffff",
  "#000000", "#231b00", "#3b2f04", "#534519", "#6c5d2e", "#867645", "#a18f5c", "#bdaa74", "#dac58d", "#f7e1a6", "#fff0cb", "#fffbff", "#ffffff",
  "#000000", "#231917", "#392e2b", "#504441", "#685c58", "#827471", "#9d8d8a", "#b8a8a4", "#d4c3bf", "#f1dfda", "#ffede9", "#fffbff", "#ffffff",
  "#000000", "#251916", "#3b2d2a", "#53433f", "#6c5b56", "#85736f", "#a08c88", "#bca7a2", "#d8c2bc", "#f5ddd8", "#ffede9", "#fffbff", "#ffffff",
];

test("dynamic surfaces use the supplied neutral ramp and infer missing HCT tones", async () => {
  const app = await home({}, platformColors);
  expect(app.viewStyle("id:home-bar")?.backgroundColor).toBe("#fdeae6ff");
  await app.setColorScheme("dark");
  expect(app.viewStyle("id:home-bar")?.backgroundColor).toBe("#271d1bff");
});

test("explicit pink preset and signed ARGB seeds take priority with dynamic color off", async () => {
  for (const customColor of [1, 0xffff7299 | 0]) {
    const app = await home({ themeMode: 0, dynamicColor: false, customColor }, platformColors);
    await app.setColorScheme("dark");
    expect(app.viewStyle("id:home-bar")?.backgroundColor).toBe("#f7ebecff");
  }
});
