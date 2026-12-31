import { host, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color } from "./Controls";
import { ConfirmDialog } from "./ConfirmDialog";
import { groupName, type Group, type Groups } from "./FollowGroups";
import { LibraryTool } from "./LibraryRow";
import { OrderRows } from "./OrderRows";

type GroupEdit = { kind: "create"; name: string } | { kind: "rename"; id: number; name: string }
  | { kind: "delete"; id: number } | { kind: "sort"; ids: number[] };
export type Receipt = { state: "saved"; id?: number } | { state: "rejected"; message: string } | { state: "unknown" };
type Panel = "manage" | "create" | "rename" | "delete" | "sort";

export function createFollowEdits(roleRevision: number, groups: Groups, refresh: () => void) {
  const panel = signal<Panel | null>(null);
  const busy = signal(false);
  const failure = signal("");
  const review = signal(false);
  const target = signal<Group | null>(null);
  const name = signal("");
  const order = signal<number[]>([]);
  let source: Group[] = [];
  let onCreated: ((id: number) => void) | undefined;
  let alive = true;
  const stale = () => !groups.ready() || source !== groups.items();
  const show = (page: Panel, group?: Group) => {
    if (!alive || busy() || !groups.ready() || (panel() && stale())) return;
    if (group && (group.id <= 0 || !groups.items().includes(group))) return;
    source = groups.items();
    target.set(group ?? null);
    name.set(group?.name ?? "");
    if (page === "sort") order.set(source.filter(item => item.id > 0).map(item => item.id));
    failure.set("");
    panel.set(page);
  };
  const close = () => {
    if (!panel()) return false;
    if (busy()) return true;
    onCreated = undefined;
    panel.set(null);
    if (review()) {
      review.set(false);
      refresh();
    }
    return true;
  };
  const send = async (edit: GroupEdit) => {
    if (!alive || !panel() || stale() || busy() || review()) return;
    busy.set(true);
    failure.set("");
    try {
      const receipt = await host.call<Receipt>("vod.query", { action: "editFollow", roleRevision, edit });
      if (!alive) return;
      if (receipt.state === "rejected") return failure.set(receipt.message);
      if (receipt.state !== "saved" || stale()) return review.set(true);
      switch (edit.kind) {
        case "create": {
          const id = receipt.id;
          if (!id || id <= 0 || !Number.isSafeInteger(id) || source.some(group => group.id === id)) return review.set(true);
          groups.items.set([...source, { id, name: edit.name, count: 0 }]);
          onCreated?.(id);
          onCreated = undefined;
          break;
        }
        case "rename":
          groups.items.set(source.map(group => group.id === edit.id ? { ...group, name: edit.name } : group));
          break;
        case "delete":
          groups.items.set(source.filter(group => group.id !== edit.id));
          if (groups.selected() === edit.id) groups.select(null);
          else refresh();
          break;
        case "sort":
          groups.items.set([...source.filter(group => group.id <= 0), ...edit.ids.map(id => source.find(group => group.id === id)!)]);
          break;
      }
      panel.set(null);
    } catch {
      if (alive) review.set(true);
    } finally {
      if (alive) busy.set(false);
    }
  };
  const confirm = () => {
    const title = name().trim();
    const group = target();
    if ((panel() === "rename" || panel() === "create") && (!title || [...title].length > 16)) {
      return failure.set("分组名称须为 1–16 个字符");
    }
    switch (panel()) {
      case "manage": return close();
      case "create": return void send({ kind: "create", name: title });
      case "rename": if (group) void send({ kind: "rename", id: group.id, name: title }); break;
      case "delete": if (group) void send({ kind: "delete", id: group.id }); break;
      case "sort": {
        const ids = order();
        const custom = source.filter(group => group.id > 0);
        if (ids.length && ids.length === custom.length && custom.every(group => ids.includes(group.id))) {
          void send({ kind: "sort", ids });
        }
      }
    }
  };
  return { panel, busy, failure, review, target, name, order, stale, show, close, confirm, groups,
    manage: (group?: Group) => show(group ? "rename" : "manage", group),
    createForMember(created: (id: number) => void) {
      show("create");
      if (panel() === "create") onCreated = created;
    },
    dispose() { alive = false; },
  };
}

export type Edits = ReturnType<typeof createFollowEdits>;
const titles = { manage: "管理关注分组", create: "新建分组", rename: "编辑分组名称", delete: "删除分组", sort: "关注分组排序" };

export function GroupLabel(props: { group: Group; delta?: number }) {
  return <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
    <Text style={{ fontSize: 15, color: color.text, numberOfLines: 1 }}>
      {groupName(props.group) + (props.group.count == null ? "" : " (" + Math.max(0, props.group.count + (props.delta ?? 0)) + ")")}
    </Text>
    {!!props.group.tip && <Text style={{ fontSize: 12, color: color.secondary, numberOfLines: 1 }}>{props.group.tip}</Text>}
  </View>;
}

export function FollowEdits(props: { editor: Edits }) {
  const { panel, busy, failure, review, target, name, order, stale, show, close, confirm, groups } = props.editor;
  const items = groups.items;
  const label = () => panel() === "manage" ? "关闭" : panel() === "sort" ? "完成" : panel() === "delete" ? "删除" : "确定";
  return <>
    {panel() && <ConfirmDialog title={titles[panel()!]} confirmLabel={review() ? "刷新核对" : label()}
      disabled={busy() || (!review() && stale())} cancelLabel={panel() === "manage" || review() ? null : "取消"}
      cancel={close} confirm={review() ? close : confirm}>
      {review() ? <Text style={{ color: color.secondary }}>操作结果待确认，请刷新核对。</Text>
        : stale() ? <Text style={{ color: color.secondary }}>分组或账号已更新，请返回后重试</Text> : <>
        {panel() === "manage" && <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Action label="新建分组" run={() => show("create")} />
            <Action label="分组排序" disabled={!items().some(group => group.id > 0)} run={() => show("sort")} />
          </View>
          <Each of={items()}>{group => <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44 }}>
            <GroupLabel group={group()} />
            {group().id > 0 && <>
              <LibraryTool name="edit" label={"重命名 " + groupName(group())} run={() => show("rename", group())} />
              <LibraryTool name="remove" label={"删除分组 " + groupName(group())} run={() => show("delete", group())} />
            </>}
          </View>}</Each>
        </>}
        {(panel() === "create" || panel() === "rename") && <>
          <Input accessibilityLabel="分组名称" placeholder="分组名称" autoFocus value={name()}
            onChange={({ value }) => { if (!busy()) name.set(value); }} onSubmit={confirm}
            style={{ minHeight: 48, paddingHorizontal: 12, borderRadius: 12, color: color.text,
              backgroundColor: color.background, placeholderColor: color.secondary }} />
          {panel() === "rename" && <Action quiet label="删除分组" disabled={busy()} run={() => show("delete", target()!)} />}
        </>}
        {panel() === "delete" && <Text style={{ color: color.text }}>{"删除「" + target()?.name + "」后，该分组下的用户依旧保留。"}</Text>}
        {panel() === "sort" && <>
          <Each of={items().filter(group => group.id <= 0)}>{group => <View style={{ flexDirection: "row", minHeight: 44, alignItems: "center" }}>
            <GroupLabel group={group()} />
            <Text style={{ color: color.secondary, fontSize: 13 }}>系统分组</Text>
          </View>}</Each>
          <OrderRows order={order} busy={busy()} label={id => groupName(items().find(group => group.id === id)!)}>
            {id => <GroupLabel group={items().find(group => group.id === id)!} />}
          </OrderRows>
        </>}
        {!!failure() && <Text style={{ color: color.error }}>{failure()}</Text>}
      </>}
    </ConfirmDialog>}
  </>;
}
