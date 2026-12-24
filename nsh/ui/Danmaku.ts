import { isAvailable as desktop } from "nsh/desktop";

export const danmakuDefaults = {
  enableShowDanmaku: true,
  pipNoDanmaku: false,
  danmakuShowArea: 0.5,
  danmakuOpacity: 1,
  danmakuFontScale: desktop ? 1.4 : 1,
  danmakuFontScaleFS: desktop ? 1.7 : 1.2,
  danmakuDuration: 7,
  danmakuStaticDuration: 4,
  danmakuLineHeight: 1.6,
  fontWeight: desktop ? 6 : 5,
  strokeWidth: desktop ? 2.5 : 1.5,
  danmakuMassiveMode: false,
  danmakuFixedV: false,
  danmakuStatic2Scroll: false,
  danmakuBlockType: [] as number[],
  danmakuWeight: 0,
  mergeDanmaku: false,
  mergeDanmakuScale: true,
  mergeDanmakuThreshold: 7,
  mergeDanmakuLogBase: 7,
};

export type DanmakuOptions = typeof danmakuDefaults;
type Patch = Partial<DanmakuOptions>;

export function danmakuValues(source?: Patch): DanmakuOptions {
  return Object.fromEntries(Object.entries(danmakuDefaults).map(([key, fallback]) =>
    [key, source?.[key as keyof DanmakuOptions] ?? fallback])) as DanmakuOptions;
}

export function danmakuControl(value: DanmakuOptions, fullScreen: boolean, pip: boolean) {
  const { enableShowDanmaku, pipNoDanmaku, danmakuFontScaleFS, ...options } = value;
  if (fullScreen && !pip) options.danmakuFontScale = danmakuFontScaleFS;
  return { enabled: enableShowDanmaku && !(pip && pipNoDanmaku), options: JSON.stringify(options) };
}
