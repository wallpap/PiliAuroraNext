import { cleanup, host, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, dateLabel } from "./Controls";
import { UserAvatar } from "./UserAvatar";

type Author = { mid: string; name: string; face: string | null; addedAt?: number | null };
type Page = { items: Author[]; total: number | null; hasMore: boolean };
type Receipt = { state: "saved" | "unknown" } | { state: "rejected"; message: string };
export type ChangeBlock = (mid: string, blocked: boolean, revision: number) => Promise<Receipt>;

// The feed outlives the originating page. Even a lost reply may have changed the remote list.
export function blockWriter(changed: (revision: number) => void): ChangeBlock {
  return async (mid, blocked, roleRevision) => {
    let receipt: Receipt;
    try {
      receipt = await host.call<Receipt>("vod.query", { action: "setAuthorBlocked", mid, blocked, roleRevision });
    } catch {
      receipt = { state: "unknown" };
    }
    if (receipt.state !== "rejected") changed(roleRevision);
    return receipt;
  };
}

export function ConfirmBlock(props: {
  mid: string; name: string; blocked: boolean; confirm: () => void; cancel: () => void;
}) {
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 10, backgroundColor: color.surface }}>
      <Text style={{ color: color.text, fontWeight: "600" }}>
        {`${props.name || "未命名用户"} · UID ${props.mid}`}
      </Text>
      <Text style={{ color: color.secondary }}>{props.blocked
        ? "从主账号的黑名单移除？解除拉黑不会自动恢复关注。"
        : "加入主账号的黑名单？这可能会取消你与对方的关注关系。"}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Action label="取消" run={props.cancel} />
        <Action label={props.blocked ? "确认解除拉黑" : "确认拉黑"} primary run={props.confirm} />
      </View>
    </View>
  );
}

export function Blacklist(props: { revision: number; changeBlock: ChangeBlock; open: (mid: string) => void }) {
  const entries = signal<Author[]>([]);
  const total = signal<number | null>(null);
  const selected = signal<Author | null>(null);
  const busy = signal(false);
  const refreshing = signal(false);
  const more = signal(false);
  const error = signal("");
  const notice = signal("");
  const uncertain = signal(false);
  let nextPage = 1;
  let retryReset = false;
  let alive = true;
  cleanup(() => { alive = false; });

  const load = async (page = nextPage, reset = false) => {
    if (busy() || selected() || !alive) return;
    refreshing.set(reset);
    busy.set(true);
    error.set("");
    try {
      const result = await host.call<Page>("vod.query", { action: "blockedAuthors", page, roleRevision: props.revision });
      if (!alive) return;
      const merged = new Map((reset ? [] : entries()).map((item) => [item.mid, item]));
      const previous = merged.size;
      for (const item of result.items) merged.set(item.mid, item);
      entries.set([...merged.values()]);
      total.set(result.total ?? (reset ? null : total()));
      more.set(result.hasMore && merged.size > previous);
      nextPage = page + 1;
      if (reset) {
        uncertain.set(false);
        notice.set("");
      }
    } catch (failure) {
      if (!alive) return;
      error.set(failure instanceof Error ? failure.message : "读取黑名单失败");
      nextPage = page;
      retryReset = reset;
    } finally {
      if (alive) {
        refreshing.set(false);
        busy.set(false);
      }
    }
  };
  const remove = async () => {
    const author = selected();
    if (!author || busy() || uncertain() || error() || !alive) return;
    selected.set(null);
    busy.set(true);
    const result = await props.changeBlock(author.mid, false, props.revision);
    if (!alive) return;
    busy.set(false);
    if (result.state === "rejected") {
      notice.set(result.message);
    } else if (result.state === "saved") {
      entries.set(entries().filter((item) => item.mid !== author.mid));
      if (total() !== null) total.set(Math.max(0, total()! - 1));
      notice.set("已解除拉黑");
      // A deletion shifts the next unseen author onto the last loaded page.
      if (more()) void load(nextPage - 1);
    } else {
      uncertain.set(true);
      notice.set("操作结果待确认，请刷新黑名单核对");
    }
  };
  void load();

  return (
    <View style={{ flex: 1, width: "100%", maxWidth: 760, alignSelf: "center", padding: 16, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ flex: 1, color: color.secondary }}>{total() === null ? "主账号" : `主账号 · ${total()} 人`}</Text>
        <Action label="刷新黑名单" disabled={busy() || !!selected()} run={() => void load(1, true)} />
      </View>
      <List refreshing={refreshing()} onRefresh={() => void load(1, true)} each={entries()} keyExtractor={(item) => item.mid} estimatedItemSize={76} style={{ flex: 1 }}>
        {(item) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 76,
            borderBottomWidth: 1, borderBottomColor: color.divider }}>
            <Button accessibilityLabel={`打开 UID ${item().mid} 的空间`} disabled={busy() || !!selected()}
              onPress={() => props.open(item().mid)} activeStyle={{ opacity: 0.7 }} hoverStyle={{ backgroundColor: color.surface }}
              style={{ flex: 1, minWidth: 0, minHeight: 68, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <UserAvatar src={item().face} size={46} />
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text style={{ color: color.text, fontSize: 16, numberOfLines: 1 }}>{item().name || "未命名用户"}</Text>
                <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>
                  {item().addedAt ? `添加时间：${dateLabel(item().addedAt!)}` : `UID ${item().mid}`}
                </Text>
              </View>
            </Button>
            <Action label="解除拉黑" accessibilityLabel={`解除拉黑 UID ${item().mid}`}
              disabled={busy() || !!selected() || uncertain() || !!error()} run={() => { notice.set(""); selected.set(item()); }} />
          </View>
        )}
      </List>
      {selected() && <ConfirmBlock mid={selected()!.mid} name={selected()!.name} blocked
        cancel={() => selected.set(null)} confirm={() => void remove()} />}
      {!!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
      {error() ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: color.text }}>{error()}</Text>
          <Action label="重试" run={() => void load(nextPage, retryReset)} />
        </View>
      ) : busy() ? <Text style={{ color: color.secondary }}>正在处理…</Text>
        : !entries().length ? <Text style={{ color: color.secondary }}>黑名单为空</Text>
        : more() && !selected() && !uncertain() && <Action label="加载更多" run={() => void load()} />}
    </View>
  );
}
