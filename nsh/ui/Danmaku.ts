import { batch, computed, host, signal } from "nsh";
import { isAvailable as desktop } from "nsh/desktop";
import type { AccountStatus } from "./Profile";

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
  danmakuFixedV: false,
  danmakuStatic2Scroll: false,
  danmakuBlockType: [] as number[],
  danmakuWeight: 0,
  mergeDanmaku: false,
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

// Both player windows share the same revision and the same optimistic changes.
// A drag only saves on release; edits during a save use its returned revision.
export function createDanmakuSettings(
  status: () => AccountStatus | null,
  publish: (next: AccountStatus) => void,
  save: (revision: number, patch: Patch) => Promise<AccountStatus> = (revision, preferences) =>
    host.call("profile.command", { action: "setPreferences", revision, preferences }),
) {
  const draft = signal<Patch>({});
  const value = computed(() => ({ ...danmakuValues(status()?.preferences), ...draft() }));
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
        draft.set({});
        error.set("弹幕设置未保存，请重试");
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
  return { value, error, change, dispose };
}

export type DanmakuSettings = ReturnType<typeof createDanmakuSettings>;
