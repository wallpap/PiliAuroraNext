import { host, Scroll, signal, Text, View } from "nsh";
import { Action, color, Tab, showScrollbars } from "./Controls";
import { LibraryTool } from "./LibraryRow";
import { TabMark } from "./Paint";

export type Group = { id: number; name: string; count?: number | null; tip?: string };
export const groupName = (group: Group) => group.name || "分组 " + group.id;

export function createFollowGroups(roleRevision: number, change: () => void) {
  const selected = signal<number | null>(null);
  const items = signal<Group[]>([]);
  const error = signal("");
  const loading = signal(false);
  const ready = () => alive && generation !== 0 && !loading() && !error();
  let generation = 0;
  let alive = true;
  const select = (id: number | null) => {
    if (!alive || selected() === id) return;
    selected.set(id);
    change();
  };
  const reload = async () => {
    if (!alive) return;
    const current = ++generation;
    loading.set(true);
    error.set("");
    try {
      const groups = await host.call<Group[]>("vod.query", { action: "followGroups", roleRevision });
      if (current !== generation) return;
      if (!Array.isArray(groups)) throw new Error("关注分组响应无效");
      items.set(groups);
      if (!groups.some(group => group.id === selected())) select(null);
    } catch (failure) {
      if (current === generation) error.set(failure instanceof Error ? failure.message : "读取关注分组失败");
    } finally {
      if (current === generation) loading.set(false);
    }
  };
  return {
    selected, items, error, select, reload, ready,
    start() { if (!generation) void reload(); },
    dispose() { alive = false; ++generation; },
  };
}

export type Groups = ReturnType<typeof createFollowGroups>;

export function FollowGroups(props: { groups: Groups; scrollToTop: () => void; manage: (group?: Group) => void }) {
  const { selected, select, items, error, reload } = props.groups;
  const choose = (id: number | null) => {
    if (id === selected()) props.scrollToTop();
    else select(id);
  };
  return <View style={{ flexDirection: "row", alignItems: "center" }}>
  <Scroll scrollbar={showScrollbars} horizontal style={{ height: 44, flex: 1, minWidth: 0 }}
    contentStyle={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
    <Tab label="全部关注" selected={selected() === null} run={() => choose(null)} />
    {!!error() && <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Action label="重试分组" run={() => void reload()} />
      <Text style={{ color: color.secondary, fontSize: 13 }}>{error()}</Text>
    </View>}
    <Each of={items()} key={group => group.id}>{group => {
      const active = () => selected() === group().id;
      const edit = () => props.manage(group());
      return <View role="button" focusable accessibilityLabel={groupName(group())} accessibilityState={{ selected: active() }}
        accessibilityHint={group().id > 0 ? "长按或右键编辑分组" : group().tip}
        onLongPress={group().id > 0 ? edit : undefined} onContextMenu={group().id > 0 ? edit : undefined}
        onPress={() => choose(group().id)} style={{ minHeight: 44, justifyContent: "center", borderRadius: 12, paddingHorizontal: 10 }}
        hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
        <Text style={{ color: active() ? color.accent : color.secondary, fontSize: 14, fontWeight: active() ? "600" : "400" }}>
          {groupName(group()) + (group().count == null ? "" : " (" + group().count + ")")}
        </Text>
        {active() && <TabMark />}
      </View>;
    }}</Each>
  </Scroll>
  <LibraryTool name="edit" label="管理分组" run={() => props.manage()} disabled={!props.groups.ready()} />
  </View>;
}
