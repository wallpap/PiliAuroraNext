import { batch, computed, host, signal } from "nsh";
import { danmakuValues, type DanmakuOptions } from "./Danmaku";
import type { AccountStatus } from "./Profile";

type Patch = Partial<DanmakuOptions> & {
  playRepeat?: number; cacheVideoFit?: number; speed?: number; longPressSpeedDefault?: number;
  enableQuickDouble?: boolean; enableSlideVolumeBrightness?: boolean; enableSlideFS?: boolean;
  fullScreenGestureReverse?: boolean; useRelativeSlide?: boolean; keyboardControl?: boolean;
  enableAutoLongPressSpeed?: boolean; enableLongShowControl?: boolean; showFsLockBtn?: boolean;
  enableVerticalExpand?: boolean; enableAutoEnter?: boolean; enableAutoExit?: boolean;
  fastForBackwardDuration?: number; sliderOffset?: number; btmProgressBehavior?: number;
};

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
  const speed = computed(() => draft().speed ?? status()?.preferences.speed ?? 1);
  const longPressSpeed = computed(() => draft().longPressSpeedDefault ?? status()?.preferences.longPressSpeedDefault ?? 3);
  const quickDouble = computed(() => draft().enableQuickDouble ?? status()?.preferences.enableQuickDouble ?? true);
  const autoLongPressSpeed = computed(() => draft().enableAutoLongPressSpeed ?? status()?.preferences.enableAutoLongPressSpeed ?? false);
  const fastSeek = computed(() => draft().fastForBackwardDuration ?? status()?.preferences.fastForBackwardDuration ?? 10);
  const keyboard = computed(() => draft().keyboardControl ?? status()?.preferences.keyboardControl ?? true);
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
        error.set(draft().playRepeat !== undefined || draft().cacheVideoFit !== undefined
          ? "播放设置未保存，请重试" : "弹幕设置未保存，请重试");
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
  return { danmaku, repeat, fit, speed, longPressSpeed, quickDouble, autoLongPressSpeed, fastSeek, keyboard, error, change, dispose };
}

export type PlayerSettings = ReturnType<typeof createPlayerSettings>;
