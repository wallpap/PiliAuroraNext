import { host, Scroll, signal, Text, View } from "nsh";
import { Action, color, Tab } from "./Controls";

type Group = { id: number; name: string; count?: number | null };

export function createFollowGroups(roleRevision: number, change: () => void) {
  const selected = signal<number | null>(null);
  const items = signal<Group[]>([]);
  const error = signal("");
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
    error.set("");
    try {
      const groups = await host.call<Group[]>("vod.query", { action: "followGroups", roleRevision });
      if (current !== generation) return;
      if (!Array.isArray(groups)) throw new Error("关注分组响应无效");
      items.set(groups);
      if (!groups.some(group => group.id === selected())) select(null);
    } catch (failure) {
      if (current === generation) error.set(failure instanceof Error ? failure.message : "读取关注分组失败");
    }
  };
  return {
    selected, items, error, select, reload,
    start() { if (!generation) void reload(); },
    dispose() { alive = false; ++generation; },
  };
}

export function FollowGroups(props: { groups: ReturnType<typeof createFollowGroups>; scrollToTop: () => void }) {
  const { selected, select, items, error, reload } = props.groups;
  const choose = (id: number | null) => {
    if (id === selected()) props.scrollToTop();
    else select(id);
  };
  return <Scroll horizontal style={{ height: 44, flexGrow: 0 }}
    contentStyle={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
    <Tab label="全部关注" selected={selected() === null} run={() => choose(null)} />
    {!!error() && <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Action label="重试分组" run={() => void reload()} />
      <Text style={{ color: color.secondary, fontSize: 13 }}>{error()}</Text>
    </View>}
    <Each of={items()} key={group => group.id}>{group => {
      const name = () => group().name || `分组 ${group().id}`;
      return <Tab label={name()} caption={name() + (group().count == null ? "" : " (" + group().count + ")")}
        selected={selected() === group().id} run={() => choose(group().id)} />;
    }}</Each>
  </Scroll>;
}
