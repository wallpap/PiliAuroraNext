import { signal } from "nsh";
import type { Folder } from "./FavoritesSession";
import type { Receipt } from "./LibraryWrite";

type Kind = "season" | "folder";
type Key = { id: string; kind: Kind };
type Subscription = Folder & Key;
type Page<T> = { items: T[]; hasMore: boolean; total: number | null };
type Media = { id: string; valid: boolean | null };
export type SubscriptionQuery =
  | { action: "folderDirectory"; page: number; collected: true }
  | ({ action: "subscriptionContents"; page: number } & Key)
  | { action: "subscriptionAvailability"; aid: string }
  | ({ action: "hideSubscriptionMedia"; aids: string[] } & Key)
  | ({ action: "unsubscribe" } & Key);
type Read = <T>(query: SubscriptionQuery) => Promise<T>;
type Plan = { row: Subscription; aids: string[] | null };
type Phase = "closed" | "scanning" | "error" | "preview" | "applying" | "result";

const incomplete = "分页信息不完整，已保留原订阅";
const key = (row: Key) => ({ kind: row.kind, id: row.id });

// Remote writes can shift subsequent pages. Finish the directory snapshot and
// every eligibility check before exposing any destructive action.
async function snapshot(read: Read, current: () => boolean, progress: (message: string) => void) {
  const rows = new Map<string, Subscription>();
  let total = 0;
  for (let page = 1; current() && page <= 100; page++) {
    progress(`正在读取订阅列表 · 第 ${page} 页`);
    const data = await read<Page<Subscription> & { complete: boolean }>({ action: "folderDirectory", page, collected: true });
    if (!data.complete) throw new Error(incomplete);
    total = Math.max(total, data.total ?? 0);
    const before = rows.size;
    for (const row of data.items) {
      if (!row.id || !row.kind) throw new Error(incomplete);
      rows.set(`${row.kind}:${row.id}`, row);
    }
    if (!data.hasMore) {
      if (rows.size < total) throw new Error(incomplete);
      return Array.from(rows.values());
    }
    if (rows.size === before) break;
  }
  throw new Error(incomplete);
}

async function inspect(row: Subscription, read: Read, current: () => boolean, hide: boolean,
  checked: Map<string, Promise<boolean>>): Promise<Plan | null> {
  if (row.invalid) return { row, aids: null };
  const invalid = new Set<string>();
  const seen = new Set<string>();
  const availableIds = new Set<string>();
  let hasHidden = false;
  let total = row.count;
  for (let page = 1; current() && page <= 100; page++) {
    const data = await read<Page<Media> & { hasHidden: boolean }>({ action: "subscriptionContents", ...key(row), page });
    if (page === 1) hasHidden = data.hasHidden;
    total = Math.max(total, data.total ?? 0);
    const before = seen.size;
    for (const item of data.items) {
      if (!current()) return null;
      if (!item.id) throw new Error(incomplete);
      seen.add(item.id);
      let available = item.valid;
      if (available === null) {
        let response = checked.get(item.id);
        if (!response) {
          response = read<boolean>({ action: "subscriptionAvailability", aid: item.id });
          checked.set(item.id, response);
        }
        available = await response;
      }
      if (available === false) {
        if (!availableIds.has(item.id)) invalid.add(item.id);
      } else if (available === true) {
        availableIds.add(item.id);
        if (!hide) return null;
        invalid.delete(item.id);
      } else throw new Error(incomplete);
    }
    if (!data.hasMore) {
      if (seen.size < total) throw new Error(incomplete);
      if (!availableIds.size && invalid.size > 0) return { row, aids: null };
      if (availableIds.size && hide && (invalid.size || hasHidden)) return { row, aids: Array.from(invalid) };
      return null;
    }
    if (seen.size === before) break;
  }
  throw new Error(incomplete);
}

export function createSubscriptionCleanup(read: Read, hide: boolean, reload: () => void) {
  const phase = signal<Phase>("closed");
  const progress = signal("");
  const plans = signal<Plan[]>([]);
  const skipped = signal(0);
  let generation = 0;
  let alive = true;
  const scan = async () => {
    if (!alive || (phase() !== "closed" && phase() !== "error")) return;
    const token = ++generation;
    const current = () => token === generation;
    phase.set("scanning");
    plans.set([]);
    skipped.set(0);
    const checked = new Map<string, Promise<boolean>>();
    const next: Plan[] = [];
    try {
      const rows = await snapshot(read, current, progress.set);
      for (let i = 0; i < rows.length && current(); i++) {
        const row = rows[i];
        progress.set(`正在检查 ${i + 1}/${rows.length} · ${row.title}`);
        try {
          const plan = await inspect(row, read, current, hide, checked);
          if (plan) next.push(plan);
        } catch {
          if (current()) skipped.set(skipped() + 1);
        }
      }
      if (!current()) return;
      plans.set(next);
      phase.set("preview");
    } catch (error) {
      if (!current()) return;
      progress.set(error instanceof Error ? error.message : "读取订阅列表失败");
      phase.set("error");
    }
  };
  const apply = async () => {
    if (!alive || phase() !== "preview" || !plans().length) return;
    phase.set("applying");
    let removed = 0, hidden = 0, failed = 0, pending = 0;
    for (const plan of plans()) {
      if (!alive) return;
      progress.set(`正在清理 · ${plan.row.title}`);
      try {
        if (plan.aids === null) {
          const receipt = await read<Receipt>({ action: "unsubscribe", ...key(plan.row) });
          if (receipt?.state === "saved") removed++;
          else pending++;
        } else {
          hidden += await read<number>({ action: "hideSubscriptionMedia", ...key(plan.row), aids: plan.aids });
        }
      } catch {
        failed++;
      }
    }
    if (!alive) return;
    progress.set(`已取消订阅 ${removed} 项，新增隐藏 ${hidden} 个视频，失败 ${failed} 项` +
      (pending ? `。另有 ${pending} 项结果待确认，请刷新核对。` : "。"));
    phase.set("result");
  };
  const close = () => {
    if (phase() === "applying") return;
    const refresh = phase() === "result";
    ++generation;
    plans.set([]);
    phase.set("closed");
    if (refresh) reload();
  };
  return { phase, progress, plans, skipped, hide, scan, apply, close, dispose() { alive = false; ++generation; } };
}
export type SubscriptionCleanup = ReturnType<typeof createSubscriptionCleanup>;
