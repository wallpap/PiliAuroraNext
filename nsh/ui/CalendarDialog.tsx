import { Overlay, safeArea, Scroll, Text, View, windowSize } from "nsh";
import { Button, Calendar, type CalendarEntry } from "nsh/base";
import { color, showScrollbars } from "./Controls";

function calendarLabel(item: CalendarEntry) {
  switch (item.kind) {
    case "previous": return "‹";
    case "next": return "›";
    case "weekday": return "日一二三四五六"[item.value];
    case "monthToggle": case "month": return item.month + "月";
    case "yearToggle": return item.year + "年";
    default: return String(item.value);
  }
}

export function CalendarDialog(props: {
  testID: string; value: string; min: string; max: string;
  change: (value: string) => void; cancel: () => void;
}) {
  const { cancel } = props;
  const availableHeight = () => windowSize().height - safeArea().top - safeArea().bottom - 32;
  return <Overlay onCancel={cancel} style={{ top: 0, bottom: 0, left: 0, right: 0,
    paddingTop: safeArea().top + 8, paddingBottom: safeArea().bottom + 8,
    paddingLeft: safeArea().left + 8, paddingRight: safeArea().right + 8,
    justifyContent: "center", alignItems: "center", backgroundColor: "#0000008a" }}>
    <Button testID={props.testID + "-backdrop"} accessible={false} focusable={false} onPress={cancel}
      style={{ position: "absolute", top: 0, left: 0, bottom: 0, right: 0 }} />
    <View testID={props.testID} style={{ width: "100%", maxWidth: 310, maxHeight: "100%", padding: 8,
      borderRadius: 16, backgroundColor: color.surfaceContainerHigh }}>
      <Scroll scrollbar={showScrollbars} style={{ flexShrink: 1, minHeight: 0 }}>
        <Calendar value={props.value} disabledMatcher={{ before: props.min, after: props.max }}
          yearRange={[Number(props.min.slice(0, 4)), Number(props.max.slice(0, 4)) + 1]}
          previousAccessibilityLabel="上一页" nextAccessibilityLabel="下一页"
          headerStyle={{ flexDirection: "row", justifyContent: "space-between" }}
          rowStyle={{ flexDirection: "row" }}
          itemClass={"selected:bg-[" + color.secondaryContainer + "] disabled:opacity-30 focus-visible:bg-[" + color.divider + "]"}
          itemStyle={{ flex: 1, minHeight: Math.max(24, Math.min(40, Math.floor(availableHeight() / 8))),
            alignItems: "center", justifyContent: "center", borderRadius: 20 }}
          renderItem={item => <Text style={{ color: item.today ? color.accent : color.text, fontSize: 14 }}>{calendarLabel(item)}</Text>}
          onChange={({ value }) => {
            if (typeof value === "string" && value >= props.min && value <= props.max) props.change(value);
          }} />
      </Scroll>
    </View>
  </Overlay>;
}
