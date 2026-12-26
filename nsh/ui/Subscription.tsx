import { cleanup, host, signal } from "nsh";
import { LibraryTool } from "./LibraryRow";
import type { Receipt } from "./LibraryWrite";

type Target = { kind: "season"; aid: string; bvid: string } | { kind: "folder"; id: string };
export type SubscriptionChanged = (revision: number) => void;

export function Subscription(props: {
  id: string; target: Target; revision: number; changed: SubscriptionChanged;
}) {
  const { id, target, revision, changed } = props;
  const subscribed = signal<boolean | null>(null);
  const busy = signal(false);
  const review = signal(false);
  let alive = true;
  cleanup(() => { alive = false; });

  const refresh = async () => {
    if (!alive || busy()) return;
    busy.set(true);
    try {
      const result = await host.call<boolean>("vod.query", { action: "subscriptionState", target, roleRevision: revision });
      if (alive && typeof result === "boolean") {
        subscribed.set(result);
        review.set(false);
      }
    } catch {
      if (alive) subscribed.set(null);
    } finally {
      if (alive) busy.set(false);
    }
  };
  const toggle = async () => {
    if (!alive || busy()) return;
    const before = subscribed();
    if (before === null) return refresh();
    busy.set(true);
    let saved = false;
    try {
      const result = await host.call<Receipt>("vod.query", {
        action: before ? "unsubscribe" : "subscribe", kind: target.kind, id, roleRevision: revision,
      });
      saved = result?.state === "saved";
    } catch {
      // Re-read the actual state before offering another write.
    }
    // Even a closed panel can have changed the covered directory's offsets.
    changed(revision);
    if (!alive) return;
    subscribed.set(saved ? !before : null);
    review.set(!saved);
    busy.set(false);
  };
  void refresh();
  const noun = target.kind === "season" ? "合集" : "收藏夹";
  const label = () => busy() ? "正在更新订阅状态" : review() ? "订阅结果待确认，刷新核对"
    : subscribed() === null ? "重试订阅状态" : (subscribed() ? "取消订阅" : "订阅") + noun;
  return <LibraryTool name={subscribed() === null ? "refresh" : subscribed() ? "subscribed" : "subscribe"}
    label={label()} disabled={busy()} run={() => void toggle()} />;
}
