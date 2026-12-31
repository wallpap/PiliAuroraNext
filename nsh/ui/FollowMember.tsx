import { host, signal, Text, View } from "nsh";
import { ConfirmDialog } from "./ConfirmDialog";
import { Action, color, Loading } from "./Controls";
import { GroupLabel, type Edits, type Receipt } from "./FollowEdits";
import { groupName, type Group } from "./FollowGroups";
import { LineIcon } from "./HomeIcon";

export type Followed = {
  mid: string; name: string; avatar?: string | null; signature: string; attribute?: number | null; time?: number | null;
};
type Details = { ids: number[]; special: boolean };
type Edit = { kind: "assign"; ids: number[] } | { kind: "removeFan" }
  | { kind: "special" | "follow" | "followBack"; enabled: boolean };
export const follows = (item: Followed) => item.attribute === 2 || item.attribute === 6;

export function createMemberEditor(roleRevision: number, edits: Edits | undefined, newest: boolean,
  current: (item: Followed) => boolean, refresh: (changedFollowing: boolean) => void) {
  const member = signal<Followed | null>(null);
  const loading = signal(false);
  const busy = signal(false);
  const failure = signal("");
  const review = signal(false);
  const details = signal<Details | null>(null);
  const assigning = signal(false);
  const selected = signal<number[]>([]);
  let directory: Group[] | undefined;
  let alive = true;
  let generation = 0;
  const stale = () => !member() || !current(member()!) || (assigning() && directory !== edits?.groups.items());
  const close = () => {
    if (!member()) return false;
    if (busy()) return true;
    ++generation;
    loading.set(false);
    member.set(null);
    if (review()) {
      review.set(false);
      refresh(true);
    }
    return true;
  };
  const open = async (item: Followed) => {
    if (!alive || busy() || !current(item)) return;
    const request = ++generation;
    failure.set("");
    assigning.set(false);
    details.set(null);
    member.set(item);
    if (!edits || item.attribute === -1) return;
    loading.set(true);
    try {
      const data = await host.call<Details>("vod.query", { action: "followDetails", roleRevision, mid: item.mid });
      if (request !== generation) return;
      if (!Array.isArray(data?.ids) || typeof data.special !== "boolean") throw new Error("关注关系响应无效");
      details.set(data);
      selected.set(data.ids);
    } catch (error) {
      if (request === generation) failure.set(error instanceof Error ? error.message : "读取关注关系失败");
    } finally {
      if (request === generation) loading.set(false);
    }
  };
  const send = async (edit: Edit) => {
    const item = member();
    if (!alive || !item || busy() || review() || stale()) return;
    busy.set(true);
    failure.set("");
    try {
      const result = await host.call<Receipt>("vod.query", { action: "editFollow", roleRevision, edit: { ...edit, mid: item.mid } });
      if (!alive) return;
      if (result.state === "rejected") return failure.set(result.message);
      if (result.state !== "saved") return review.set(true);
      member.set(null);
      refresh(edit.kind === "follow" || edit.kind === "followBack");
    } catch {
      if (alive) review.set(true);
    } finally {
      if (alive) busy.set(false);
    }
  };
  const validSelection = () => edits?.groups.ready() && selected().every(id => edits.groups.items().some(group => group.id === id));
  const confirm = () => {
    const item = member();
    if (review() || stale() || !item) return close();
    if (newest) return void send({ kind: "followBack", enabled: !follows(item) });
    if (!edits) return void send({ kind: "removeFan" });
    if (item.attribute === -1) return void send({ kind: "follow", enabled: true });
    if (!details()) return void open(item);
    if (assigning()) {
      if (!validSelection()) return failure.set("分组已更新，请刷新列表后重试");
      return void send({ kind: "assign", ids: selected() });
    }
    return close();
  };
  return { member, loading, busy, failure, review, assigning, details, selected, newest, edits, stale, open, close, confirm,
    assign() { directory = edits?.groups.items(); failure.set(""); assigning.set(true); },
    create() {
      edits?.createForMember(id => {
        directory = edits.groups.items();
        selected.set([...selected(), id]);
      });
    },
    toggle(id: number) {
      if (busy()) return;
      selected.set(selected().includes(id) ? selected().filter(value => value !== id) : [...selected(), id]);
    },
    special: () => void send({ kind: "special", enabled: !details()?.special }),
    unfollow: () => void send({ kind: "follow", enabled: false }),
    dispose() { alive = false; ++generation; },
  };
}

export function FollowMember(props: { editor: ReturnType<typeof createMemberEditor> }) {
  const { member, busy, failure, loading, review, edits, newest, details, assigning, selected, stale, close, confirm } = props.editor;
  const label = () => {
    if (review()) return "刷新核对";
    if (stale() || loading()) return "关闭";
    if (newest) return follows(member()!) ? "取消关注" : "回关";
    if (!edits) return "确认移除";
    if (member()?.attribute === -1) return "关注";
    if (!details()) return "重试";
    if (assigning()) return selected().length ? "保存" : "保存至默认分组";
    return "关闭";
  };
  return <>
    {member() && !edits?.panel() && <ConfirmDialog title={assigning() ? "设置关注分组" : member()!.name + " · UID " + member()!.mid}
      confirmLabel={label()} cancelLabel={label() === "关闭" || review() ? null : "取消"} disabled={busy()} cancel={close}
      confirm={loading() ? close : confirm}>
      {review() ? <Text style={{ color: color.secondary }}>操作结果待确认，请刷新核对。</Text> :
        stale() ? <Text style={{ color: color.secondary }}>列表已更新，请重新打开</Text> : <>
        {loading() && <Loading label="正在读取关注关系…" />}
        {!edits && !newest && <Text style={{ color: color.text }}>确定移除这位粉丝？</Text>}
        {edits && details() && !assigning() && <>
          <Action label={details()!.special ? "移除特别关注" : "加入特别关注"} disabled={busy()} run={props.editor.special} />
          <Action label="设置分组" disabled={busy() || !edits.groups.ready()} run={props.editor.assign} />
          <Action label="取消关注" disabled={busy()} run={props.editor.unfollow} />
        </>}
        {edits && assigning() && <>
          <Action label="新建分组" quiet="accent" disabled={busy()} run={props.editor.create} />
          <Each of={edits.groups.items().filter(group => group.id !== 0)} key={group => group.id}>{group => {
            const checked = () => selected().includes(group().id);
            const delta = () => Number(checked()) - Number(details()!.ids.includes(group().id));
            return <View role="checkbox" focusable accessibilityLabel={"分组 " + groupName(group())} accessibilityState={{ checked: checked(), disabled: busy() }}
              onPress={() => props.editor.toggle(group().id)} style={{ flexDirection: "row", minHeight: 48, gap: 8, alignItems: "center", paddingHorizontal: 8, borderRadius: 12 }}
              hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
              <GroupLabel group={group()} delta={delta()} />
              <LineIcon size={22} stroke={checked() ? color.accent : color.secondary}
                path={checked() ? "M3 3H21V21H3Z M7 12L11 16L18 8" : "M3 3H21V21H3Z"} />
            </View>;
          }}</Each>
        </>}
        {!!failure() && <Text style={{ color: color.error }}>{failure()}</Text>}
      </>}
    </ConfirmDialog>}
  </>;
}
