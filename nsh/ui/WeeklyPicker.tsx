import { cleanup, computed, List, type ListRef, Overlay, safeArea, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { color, showScrollbars } from "./Controls";
import type { createDiscoverySession } from "./DiscoverySession";
import { Hint } from "./Hint";
import { LineIcon } from "./HomeIcon";

type Session = ReturnType<typeof createDiscoverySession>;
type Issue = ReturnType<Session["issues"]>[number];

function title(entry: Issue) {
  if (/第\s*\d+\s*期/.test(entry.name)) return entry.name;
  return [`第 ${entry.number} 期`, entry.name].filter(Boolean).join(" · ");
}

function IssueDialog(props: { session: Session; index: number }) {
  const { active, issues, issue, selectIssue, choosingIssue } = props.session;
  const owner = active();
  const close = () => choosingIssue.set(false);
  const side = () => Math.max(1, Math.min(525,
    windowSize().width - safeArea().left - safeArea().right - 80,
    windowSize().height - safeArea().top - safeArea().bottom - 48));
  let list: ListRef | undefined;
  const center = () => {
    if (props.index >= 0) list?.scrollToIndex({ index: props.index, animated: false, viewPosition: 0.5 });
  };
  return <Overlay onCancel={close} style={{ top: 0, left: 0, right: 0, bottom: 0,
    paddingTop: safeArea().top, paddingBottom: safeArea().bottom, paddingLeft: safeArea().left, paddingRight: safeArea().right,
    backgroundColor: "#0000008a", alignItems: "center", justifyContent: "center" }}>
    <Button testID="weekly-backdrop" accessible={false} focusable={false} onPress={close}
      style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
    <View testID="weekly-dialog" style={{ width: side(), height: side(), borderRadius: 28,
      overflow: "hidden", backgroundColor: color.surfaceContainerHigh }}>
      <List scrollbar={showScrollbars} testID="weekly-issues" ref={ref => { list = ref; }} onLayout={center} each={issues()} keyExtractor={entry => String(entry.number)}
        estimatedItemSize={44} initialScrollIndex={Math.max(0, props.index - Math.floor(side() / 88))}
        style={{ flex: 1 }} contentStyle={{ paddingVertical: 12 }}>
        {entry => {
          const current = () => entry().number === issue();
          return <Button accessibilityLabel={title(entry())} selected={current()} disabled={current()}
            onPress={() => {
              const number = entry().number;
              close();
              if (owner === active()) selectIssue(number);
            }}
            style={{ height: 44, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", gap: 8 }}
            focusVisibleStyle={{ backgroundColor: color.divider }} hoverStyle={{ backgroundColor: color.divider }}
            activeStyle={{ backgroundColor: color.onSurface + "1a" }}>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 14, numberOfLines: 1,
              color: current() ? color.primary : color.onSurface }}>{entry().name || title(entry())}</Text>
            {current() && <LineIcon path="M4 12L10 18 20 6" size={20} stroke={color.primary} />}
          </Button>;
        }}
      </List>
    </View>
  </Overlay>;
}

export function WeeklyPicker(props: { session: Session }) {
  const { issue, issues, selectIssue, weeklyInfo, choosingIssue } = props.session;
  const index = computed(() => issues().findIndex(entry => entry.number === issue()));
  const current = () => index() >= 0 ? title(issues()[index()]) : "";
  const caption = () => weeklyInfo().label || current();
  cleanup(() => choosingIssue.set(false));
  const adjacent = (delta: 1 | -1) => {
    const entry = () => issues()[index() + delta];
    const label = delta === 1 ? "上期" : "下期";
    return <Button accessibilityLabel={label} tooltip={<Hint label={label} />} disabled={!entry()}
      onPress={() => selectIssue(entry().number)}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}
      focusVisibleStyle={{ backgroundColor: color.divider }} hoverStyle={{ backgroundColor: color.divider }}>
      <LineIcon path={delta === 1 ? "M15 6L9 12 15 18" : "M9 6L15 12 9 18"} size={18}
        stroke={entry() ? color.onSurfaceVariant : color.onSurface + "60"} />
    </Button>;
  };
  return <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 6, paddingRight: 4 }}>
    <Button accessibilityLabel="选择期数" accessibilityDescription={current()} hasPopup expanded={choosingIssue()}
      onPress={() => choosingIssue.set(true)} hoverStyle={{ backgroundColor: color.surface }}
      focusVisibleStyle={{ backgroundColor: color.divider }}
      style={{ flexShrink: 1, minWidth: 0, height: 44, paddingHorizontal: 8, borderRadius: 12,
        flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 14, color: color.onSurfaceVariant }}>{caption()}</Text>
      <LineIcon path="M6 9L12 15 18 9" size={18} stroke={color.onSurfaceVariant} />
    </Button>
    <View style={{ flex: 1, minWidth: 0, marginLeft: 8 }}>
      {!!weeklyInfo().reminder && <Text style={{ fontSize: 13, color: color.outline, numberOfLines: 1 }}>{weeklyInfo().reminder}</Text>}
    </View>
    {adjacent(1)}
    {adjacent(-1)}
    {choosingIssue() && <IssueDialog session={props.session} index={index()} />}
  </View>;
}
