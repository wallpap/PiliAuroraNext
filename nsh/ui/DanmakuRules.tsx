import { cleanup, host, List, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color, Loading } from "./Controls";
import { ConfirmDialog } from "./ConfirmDialog";

type Rule = { id: string; kind: number; filter: string };
type Receipt = { state: "saved" | "unknown" } | { state: "rejected"; message: string };
const labels = ["关键词", "正则表达式", "用户"];
const hints = ["输入屏蔽词", "输入正则表达式", "输入用户 UID"];

export function DanmakuRules(props: { revision: number }) {
  const roleRevision = props.revision;
  const items = signal<Rule[]>([]);
  const kind = signal(0);
  const draft = signal("");
  const selected = signal<Rule | null>(null);
  const busy = signal(false);
  const ready = signal(false);
  const notice = signal("");
  const rows = () => items().filter((item) => item.kind === kind());
  const locked = () => busy() || !ready() || !!selected();
  let alive = true;
  cleanup(() => { alive = false; });

  async function refresh(message = "") {
    if (busy() || !alive) return;
    busy.set(true);
    ready.set(false);
    notice.set(message);
    try {
      const result = await host.call<{ items: Rule[] }>("vod.query", { action: "danmakuRules", roleRevision });
      if (!alive) return;
      items.set(result.items);
      ready.set(true);
    } catch {
      if (alive) notice.set(message + "读取失败，请刷新核对");
    } finally {
      if (alive) busy.set(false);
    }
  }

  async function save() {
    if (!ready() || busy() || !alive) return;
    const rule = selected();
    selected.set(null);
    busy.set(true);
    notice.set("");
    let receipt: Receipt;
    try {
      receipt = await host.call<Receipt>("vod.query", rule ?
        { action: "deleteDanmakuRule", roleRevision, id: rule.id } :
        { action: "addDanmakuRule", roleRevision, kind: kind(), filter: draft() });
    } catch {
      receipt = { state: "unknown" };
    }
    if (!alive) return;
    busy.set(false);
    if (receipt.state === "rejected") {
      notice.set(receipt.message);
      return;
    }
    if (receipt.state === "saved" && !rule) draft.set("");
    await refresh(receipt.state === "saved" ? "规则已更新。" : "操作结果不明，请核对列表。");
  }
  void refresh();
  return <View style={{ flex: 1, width: "100%", maxWidth: 680, alignSelf: "center", padding: 14, gap: 10 }}>
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flex: 1, color: color.secondary }}>主账号 · {rows().length} 条</Text>
      <Action label="刷新规则" disabled={busy() || !!selected()} run={() => void refresh()} />
    </View>
    <View style={{ flexDirection: "row", justifyContent: "space-evenly" }}>
      <Each of={labels}>{(label, i) => <Action label={label()} selected={kind() === i()} primary={kind() === i()}
        disabled={busy() || !!selected()} run={() => {
          if (kind() !== i()) { kind.set(i()); draft.set(""); }
        }} />}</Each>
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Input accessibilityLabel="屏蔽内容" placeholder={hints[kind()]} value={draft()} maxLength={200}
        onChange={({ value }) => { if (!locked()) draft.set(value); }}
        style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 12, borderRadius: 18,
          color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary }} />
      <Action label="添加规则" primary disabled={locked() || !draft().trim()} run={() => void save()} />
    </View>
    {kind() === 2 && <Text style={{ color: color.secondary }}>已屏蔽的用户以哈希标识显示</Text>}
    {!!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
    {busy() ? <Loading label="正在同步规则…" /> :
      ready() && !rows().length && <Text style={{ color: color.secondary }}>暂无屏蔽规则</Text>}
    <List each={rows()} keyExtractor={(row) => row.id} estimatedItemSize={56} style={{ flex: 1 }}>
      {(row) => <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, gap: 8,
        borderBottomWidth: 1, borderBottomColor: color.divider }}>
        <Text style={{ flex: 1, minWidth: 0, color: color.text, numberOfLines: 2 }}>{row().filter}</Text>
        <Action label="删除" accessibilityLabel={`删除规则 ${row().filter}`} disabled={locked()} run={() => selected.set(row())} />
      </View>}
    </List>
    {selected() && <ConfirmDialog title="删除弹幕规则" message={`从主账号删除「${selected()!.filter}」？`}
      confirmLabel="确认删除规则" cancel={() => selected.set(null)} confirm={() => void save()} />}
  </View>;
}
