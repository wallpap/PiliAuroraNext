import { type JSX, signal, type Signal, View } from "nsh";
import { Action, color } from "./Controls";
import { LineIcon } from "./HomeIcon";

const rowHeight = 56;

export function OrderRows(props: {
  order: Signal<number[]>; busy: boolean; label: (id: number) => string;
  children: (id: number, label: string) => JSX.Element;
}) {
  const { order } = props;
  const drag = signal<{ id: number; target: number } | null>(null);
  const move = (id: number, target: number) => {
    if (props.busy || target < 0 || target >= order().length) return;
    const next = order().filter(value => value !== id);
    next.splice(target, 0, id);
    order.set(next);
  };
  return <Each of={order()} key={String}>{(item, index) => {
    const label = props.label(item());
    let origin = 0;
    const target = (y: number) => Math.max(0, Math.min(order().length - 1, index() + Math.round((y - origin) / rowHeight)));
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
      {props.children(item(), label)}
      <Action quiet label="↑" accessibilityLabel={"上移 " + label} disabled={props.busy || !index()} run={() => move(item(), index() - 1)} />
      <Action quiet label="↓" accessibilityLabel={"下移 " + label} disabled={props.busy || index() === order().length - 1} run={() => move(item(), index() + 1)} />
    </View>;
  }}</Each>;
}
