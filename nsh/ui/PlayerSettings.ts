import { batch, computed, host, platform, signal } from "nsh";
import { danmakuValues, type DanmakuOptions } from "./Danmaku";
import type { AccountStatus } from "./Profile";

const qualityLabels: Record<number, string> = {
  6: "240P", 16: "360P", 32: "480P", 64: "720P", 74: "720P60", 80: "1080P", 112: "1080P 高码率",
  116: "1080P60", 120: "4K", 125: "HDR", 126: "杜比视界", 127: "8K", 129: "HDR Vivid",
};
export const qualityLabel = (quality: number) => qualityLabels[quality] ?? `画质 ${quality}`;

export const subtitleDefaults = {
  subtitleFontScale: 1,
  subtitleFontScaleFS: 1.5,
  subtitleFontWeight: 5,
  subtitlePaddingH: 24,
  subtitlePaddingB: 24,
  subtitleBgOpacity: 0.67,
  subtitleStrokeWidth: 2,
};
export type SubtitleStyle = typeof subtitleDefaults;

export const controlDefaults = {
  ...subtitleDefaults,
  longPressSpeedDefault: 3,
  speedsList: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3],
  defaultVideoQa: 64,
  defaultAudioQa: 30280,
  enableQuickDouble: true,
  enableTapDm: true,
  enableSlideVolumeBrightness: true,
  enableSlideFS: true,
  enableShrinkVideoSize: true,
  fullScreenGestureReverse: false,
  showRelatedVideo: true,
  showVideoReply: true,
  showBangumiReply: true,
  horizontalScreen: platform.idiom === "pad",
  fullScreenMode: platform.idiom === "pad" ? 1 : 0,
  useRelativeSlide: false,
  keyboardControl: true,
  enableAutoLongPressSpeed: false,
  enableLongShowControl: false,
  showFsLockBtn: true,
  showFSActionItem: true,
  enableOnlineTotal: false,
  enableVerticalExpand: false,
  enableAutoEnter: false,
  enableAutoExit: true,
  fastForBackwardDuration: 10,
  sliderOffset: 90,
  btmProgressBehavior: 0,
  showViewPoints: true,
  subtitlePreferenceV2: 0,
  inheritSubtitleState: false,
  enableDragSubtitle: false,
};
type Controls = typeof controlDefaults;
export type ControlPreferences = { [K in keyof Controls]?: Controls[K] | null };

export function controlValues(source?: ControlPreferences): Controls {
  return Object.fromEntries(Object.entries(controlDefaults).map(([key, fallback]) =>
    [key, source?.[key as keyof Controls] ?? fallback])) as Controls;
}

type Patch = Partial<DanmakuOptions & SubtitleStyle> & { playRepeat?: number; cacheVideoFit?: number };

// Both player windows share the same revision and the same optimistic changes.
// A drag only saves on release; edits during a save use its returned revision.
export function createPlayerSettings(
  status: () => AccountStatus | null,
  publish: (next: AccountStatus) => void,
  save: (revision: number, patch: Patch) => Promise<AccountStatus> = (revision, preferences) =>
    host.call("profile.command", { action: "setPreferences", revision, preferences }),
) {
  const draft = signal<Patch>({});
  const danmaku = computed(() => danmakuValues({ ...status()?.preferences, ...draft() }));
  const repeat = computed(() => draft().playRepeat ?? status()?.preferences.playRepeat ?? 0);
  const fit = computed(() => draft().cacheVideoFit ?? status()?.preferences.cacheVideoFit ?? 1);
  const controls = computed(() => controlValues({ ...status()?.preferences, ...draft() }));
  const error = signal("");
  let waiting: Patch | undefined;
  let saving = false;
  let alive = true;
  const dispose = () => { alive = false; waiting = undefined; };
  const flush = async () => {
    saving = true;
    try {
      while (alive && waiting) {
        const revision = status()?.revision;
        if (revision === undefined) throw new Error();
        const preferences = waiting;
        waiting = undefined;
        const next = await save(revision, preferences);
        if (!alive) return;
        batch(() => {
          publish(next);
          draft.set(waiting ?? {});
        });
      }
    } catch {
      waiting = undefined;
      if (alive) {
        const playback = Object.keys(draft()).some((key) =>
          key === "playRepeat" || key === "cacheVideoFit" || key in subtitleDefaults);
        error.set(playback ? "播放设置未保存，请重试" : "弹幕设置未保存，请重试");
        draft.set({});
      }
    } finally {
      saving = false;
    }
  };
  const change = (patch: Patch) => {
    if (!alive) return;
    error.set("");
    draft.set({ ...draft(), ...patch });
    waiting = { ...waiting, ...patch };
    if (!saving) return flush();
  };
  return { danmaku, repeat, fit, controls, error, change, dispose };
}

export type PlayerSettings = ReturnType<typeof createPlayerSettings>;
