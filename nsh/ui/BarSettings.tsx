import { Scroll, signal, Text, View } from "nsh";
import { Action, color, showScrollbars } from "./Controls";
import { LineIcon } from "./HomeIcon";
import { OrderRows } from "./OrderRows";
import { barOrder, channels, destinations, type BarKey } from "./Navigation";

export function BarSettings(props: {
  bar: BarKey; saved?: number[] | null; busy: boolean;
  save: (order: number[]) => void; reset: () => void;
}) {
  const items = props.bar === "tabBarSort" ? channels : destinations;
  const all = barOrder(items.length);
  const initial = barOrder(items.length, props.saved);
  const checked = signal(initial);
  const order = signal([...initial, ...all.filter(id => !initial.includes(id))]);
  const toggle = (id: number) => {
    if (props.busy) return;
    checked.set(checked().includes(id) ? checked().filter(item => item !== id) : [...checked(), id]);
  };
  return <View style={{ flex: 1, minWidth: 0, width: "100%", maxWidth: 680, alignSelf: "center" }}>
    <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 12, gap: 8 }}>
      <Action quiet="accent" label="重置" disabled={props.busy} run={props.reset} />
      <Action quiet="accent" label="保存" disabled={props.busy} run={() => props.save(order().filter(id => checked().includes(id)))} />
    </View>
    <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 12 }}>
      <OrderRows order={order} busy={props.busy} label={id => items[id].label}>{(id, label) => {
        const selected = () => checked().includes(id);
        return <View role="checkbox" focusable={!props.busy} accessibilityLabel={label} accessibilityState={{ checked: selected(), disabled: props.busy }}
          onPress={() => toggle(id)} hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
          style={{ flex: 1, height: "100%", flexDirection: "row", alignItems: "center", paddingHorizontal: 12, borderRadius: 12 }}>
          <Text style={{ flex: 1, fontSize: 16, color: color.text }}>{label}</Text>
          <View style={{ width: 20, height: 20, borderRadius: 4, borderWidth: 2,
            borderColor: selected() ? color.primary : color.secondary, backgroundColor: selected() ? color.primary : "transparent" }}>
            {selected() && <LineIcon size={16} stroke={color.onPrimary} path="M4 12L10 18L21 6" />}
          </View>
        </View>;
      }}</OrderRows>
      <Text style={{ color: color.secondary, fontSize: 13, padding: 14, textAlign: "right" }}>长按左侧手柄拖动排序</Text>
    </Scroll>
  </View>;
}
