import { Scroll, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
import { LineIcon } from "./HomeIcon";
import { barOrder, channels, destinations, type BarKey } from "./Navigation";

const rowHeight = 56;

export function BarSettings(props: {
  bar: BarKey; saved?: number[] | null; busy: boolean;
  save: (order: number[]) => void; reset: () => void;
}) {
  const items = props.bar === "tabBarSort" ? channels : destinations;
  const all = barOrder(items.length);
  const initial = barOrder(items.length, props.saved);
  const checked = signal(initial);
  const order = signal([...initial, ...all.filter(id => !initial.includes(id))]);
  const drag = signal<{ id: number; target: number } | null>(null);
  const move = (id: number, target: number) => {
    if (props.busy || target < 0 || target >= items.length) return;
    const next = order().filter(value => value !== id);
    next.splice(target, 0, id);
    order.set(next);
  };
  const toggle = (id: number) => {
    if (props.busy) return;
    checked.set(checked().includes(id) ? checked().filter(item => item !== id) : [...checked(), id]);
  };
  return <View style={{ flex: 1, minWidth: 0, width: "100%", maxWidth: 680, alignSelf: "center" }}>
    <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 12, gap: 8 }}>
      <Action quiet="accent" label="重置" disabled={props.busy} run={props.reset} />
      <Action quiet="accent" label="保存" disabled={props.busy} run={() => props.save(order().filter(id => checked().includes(id)))} />
    </View>
    <Scroll style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 12 }}>
      <Each of={order()} key={String}>{(item, index) => {
        const label = items[item()].label;
        const selected = () => checked().includes(item());
        let origin = 0;
        const target = (y: number) => Math.max(0, Math.min(items.length - 1, index() + Math.round((y - origin) / rowHeight)));
        return <View style={{ height: rowHeight, flexDirection: "row", alignItems: "center", borderRadius: 12,
          backgroundColor: drag()?.target === index() ? color.secondaryContainer : "transparent" }}>
          <View accessibilityLabel={"拖动排序 " + label} style={{ width: 44, height: rowHeight, alignItems: "center", justifyContent: "center" }}
            onStartShouldSetResponder={() => !props.busy} onResponderTerminationRequest={() => false}
            onResponderGrant={event => { origin = event.pageY; drag.set({ id: item(), target: index() }); return true; }}
            onResponderMove={event => drag.set({ id: item(), target: target(event.pageY) })}
            onResponderRelease={event => { drag.set(null); move(item(), target(event.pageY)); }}
            onResponderTerminate={() => drag.set(null)}>
            <LineIcon size={22} stroke={drag()?.id === item() ? color.primary : color.secondary}
              path="M8 6h1 M15 6h1 M8 12h1 M15 12h1 M8 18h1 M15 18h1" />
          </View>
          <View role="checkbox" focusable={!props.busy} accessibilityLabel={label} accessibilityState={{ checked: selected(), disabled: props.busy }}
            onPress={() => toggle(item())} hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
            style={{ flex: 1, height: rowHeight, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, borderRadius: 12 }}>
            <Text style={{ flex: 1, fontSize: 16, color: color.text }}>{label}</Text>
            <View style={{ width: 20, height: 20, borderRadius: 4, borderWidth: 2,
              borderColor: selected() ? color.primary : color.secondary, backgroundColor: selected() ? color.primary : "transparent" }}>
              {selected() && <LineIcon size={16} stroke={color.onPrimary} path="M4 12L10 18L21 6" />}
            </View>
          </View>
          <Action quiet label="↑" accessibilityLabel={"上移 " + label} disabled={props.busy || !index()} run={() => move(item(), index() - 1)} />
          <Action quiet label="↓" accessibilityLabel={"下移 " + label} disabled={props.busy || index() === items.length - 1} run={() => move(item(), index() + 1)} />
        </View>;
      }}</Each>
      <Text style={{ color: color.secondary, fontSize: 13, padding: 14, textAlign: "right" }}>长按左侧手柄拖动排序</Text>
    </Scroll>
  </View>;
}
