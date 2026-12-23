import { batch, computed, host, signal } from "nsh";
import { danmakuValues, type DanmakuOptions } from "./Danmaku";
import type { AccountStatus } from "./Profile";

type Patch = Partial<DanmakuOptions> & { playRepeat?: number; cacheVideoFit?: number };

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
  return { danmaku, repeat, fit, error, change, dispose };
}

export type PlayerSettings = ReturnType<typeof createPlayerSettings>;
