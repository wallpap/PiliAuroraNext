import { computed, host, signal } from "nsh";
import type { Preferences } from "./Profile";

type SearchSettings = {
  revision: number;
  incognito?: boolean;
  preferences: Partial<Pick<Preferences, "searchSuggestion" | "recordSearchHistory">>;
};

type HistoryEdit =
  | { operation: "list" | "clear" }
  | { operation: "record"; keyword: string; revision: number }
  | { operation: "remove"; keyword: string };
type Hint = { word: string; source: "历史" | "联想" };
type Draft = { keyword: string; revision: number };

// Mirror Flutter for the tab and labels. Rust parses the original query for matching.
export function titleRules(input: string) {
  const tokens = input.match(/[-－]?(?:"[^"\r\n]+"|“[^”\r\n]+”)(?=\s|$)|\S+/g) ?? [];
  let positive = false;
  const phrases: string[] = [];
  const excluded: string[] = [];
  for (const token of tokens) {
    const negative = /^[-－]/.test(token);
    const value = negative ? token.slice(1) : token;
    const quoted = /^(?:"[^"\r\n]+"|“[^”\r\n]+”)$/.test(value);
    if (!/[\p{L}\p{N}]/u.test(value)) continue;
    const text = quoted ? value.slice(1, -1).trim() : value;
    if (negative && (quoted || /^[\p{L}\p{N}]/u.test(value))) excluded.push("排除「" + text + "」");
    else {
      positive = true;
      if (quoted) phrases.push("包含「" + text + "」");
    }
  }
  return positive ? [...phrases, ...excluded] : [];
}

export function hasTitleRules(input: string) {
  return titleRules(input).length > 0;
}

// This is only a cheap bridge prefilter. Rust owns the privacy rules, including
// partial expressions, and checks consent again after obtaining signing keys.
const ordinary = (term: string) => !/(?:^|\s)[-－]|["“”./\\:@?]|^(?:https?|www|bv)|^(?:(?:av|ss|ep|live|cv|rl)?\d+)$/i.test(term);

function debounce(run: () => void) {
  const timer = setTimeout(run, 200);
  return () => clearTimeout(timer);
}

export function createSearchAssist(
  suggest: (draft: Draft) => Promise<string[]>,
  local: (edit: HistoryEdit) => Promise<string[] | null> =
    (edit) => host.call("profile.command", { action: "searchHistory", ...edit }),
  schedule = debounce,
) {
  const history = signal<string[] | null>(null);
  const busy = signal(false);
  const error = signal("");
  const recording = signal(false);
  const incognito = signal(false);
  const draft = signal<Draft | null>(null);
  const remote = signal<string[]>([]);
  let profile: SearchSettings | null = null;
  let unschedule: (() => void) | undefined;
  let pending: Draft | null = null;
  let running = false;
  let alive = true;
  let editId = 0;

  // Both hosts run profile edits in FIFO order and return the complete committed
  // MRU. A late read must never resurrect a deleted entry.
  const edit = async (operation: HistoryEdit) => {
    const id = ++editId;
    busy.set(true);
    error.set("");
    try {
      const next = await local(operation);
      if (alive && id === editId && Array.isArray(next)) history.set(next);
    } catch {
      if (alive && id === editId) {
        error.set(operation.operation === "list" ? "读取搜索历史失败" : "保存搜索历史失败");
      }
    } finally {
      if (alive && id === editId) busy.set(false);
    }
  };
  const load = () => { if (alive && !busy()) void edit({ operation: "list" }); };

  // One in flight, one replaceable draft. An invalidated request keeps its
  // slot until the host actually finishes; typing never builds a work queue.
  const drain = async () => {
    if (running || !pending) return;
    const owner = pending;
    pending = null;
    running = true;
    try {
      const words = await suggest(owner);
      if (draft() === owner) remote.set(words);
    } catch {
      // Suggestions are optional. Local matches and explicit submit still work.
    } finally {
      running = false;
      if (pending) void drain();
    }
  };
  const cancel = () => {
    unschedule?.();
    unschedule = undefined;
    pending = null;
    draft.set(null);
    if (remote().length) remote.set([]);
  };
  const change = (value: string, immediate = false) => {
    const keyword = value.trim();
    if (!immediate && draft()?.keyword === keyword) return;
    cancel();
    if (!alive || !profile || !keyword || keyword.length > 240 || Array.from(keyword).length > 120) return;
    const owner = { keyword, revision: profile.revision };
    draft.set(owner);
    if (recording() && !history() && !error()) load();
    if (profile.preferences.searchSuggestion && ordinary(keyword)) {
      const request = () => {
        if (draft() !== owner) return;
        pending = owner;
        void drain();
      };
      if (immediate) request();
      else unschedule = schedule(request);
    }
  };

  const hints = computed(() => {
    const keyword = draft()?.keyword.toLowerCase();
    const result: Hint[] = [];
    if (!keyword) return result;
    const seen = new Set([keyword]);
    const add = (term: string, source: Hint["source"]) => {
      const word = term.trim();
      const key = word.toLowerCase();
      if (!word || seen.has(key)) return;
      seen.add(key);
      result.push({ word, source });
    };
    if (recording()) {
      for (const word of history() ?? []) {
        if (word.toLowerCase().includes(keyword)) add(word, "历史");
        if (result.length === 5) break;
      }
    }
    for (const word of remote()) add(word, "联想");
    return result;
  });

  return {
    history, busy, error, recording, incognito, load, change, cancel, hints,
    configure: (next: SearchSettings) => {
      cancel();
      profile = next;
      incognito.set(!!next.incognito);
      recording.set(!next.incognito && next.preferences.recordSearchHistory !== false);
    },
    remember: (keyword: string) => {
      if (recording() && profile) void edit({ operation: "record", keyword, revision: profile.revision });
    },
    remove: (keyword: string) => { if (!busy()) void edit({ operation: "remove", keyword }); },
    clear: () => { if (!busy()) void edit({ operation: "clear" }); },
    dispose: () => { alive = false; profile = null; cancel(); },
  };
}

export type SearchAssist = ReturnType<typeof createSearchAssist>;
