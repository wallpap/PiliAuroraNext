import { computed, List, Overlay, signal, Text, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import type { createDiscoverySession } from "./DiscoverySession";

type Session = ReturnType<typeof createDiscoverySession>;

function title(entry: { number: number; name: string }) {
  if (/第\s*\d+\s*期/.test(entry.name)) return entry.name;
  return [`第 ${entry.number} 期`, entry.name].filter(Boolean).join(" · ");
}

export function WeeklyPicker(props: { session: Session }) {
  const { issue, issues, selectIssue } = props.session;
  const index = computed(() => issues().findIndex((entry) => entry.number === issue()));
  const expanded = signal(false);
  const close = () => expanded.set(false);
  let anchor: ViewRef | undefined;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Action label="上期" disabled={!issues()[index() + 1]} run={() => selectIssue(issues()[index() + 1].number)} />
      <Button ref={(node) => { anchor = node; }} accessibilityLabel="选择期数" hasPopup expanded={expanded()}
        onPress={() => expanded.set(!expanded())} hoverStyle={{ backgroundColor: color.surface }}
        focusVisibleStyle={{ backgroundColor: color.divider }}
        style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 8, alignItems: "center",
          justifyContent: "center", flexDirection: "row", gap: 8 }}>
        <Text style={{ flexShrink: 1, numberOfLines: 1, color: color.text, fontWeight: "600" }}>
          {index() >= 0 ? title(issues()[index()]) : ""}
        </Text>
        <Text style={{ color: color.accent, fontSize: 13 }}>选期</Text>
      </Button>
      <Action label="下期" disabled={index() <= 0} run={() => selectIssue(issues()[index() - 1].number)} />
      {expanded() && (
        <Overlay anchor={anchor} margin={12} offset={4} onCancel={close} onPressOutside={close}
          style={{ width: 276, height: Math.min(6, issues().length) * 46 + 12, padding: 6,
            borderWidth: 1, borderColor: color.divider, backgroundColor: color.surface, borderRadius: 12 }}>
          <List each={issues()} keyExtractor={(item) => String(item.number)} estimatedItemSize={46}
            initialScrollIndex={Math.max(0, index() - 2)} style={{ flex: 1 }}>
            {(entry) => (
              <Button accessibilityLabel={title(entry())} selected={entry().number === issue()}
                onPress={() => { const number = entry().number; close(); selectIssue(number); }}
                hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ borderColor: color.accent }}
                selectedStyle={{ backgroundColor: color.background }}
                style={{ height: 46, paddingHorizontal: 12, justifyContent: "center",
                  borderWidth: 1, borderColor: "transparent", borderRadius: 8 }}>
                <Text style={{ numberOfLines: 1, color: entry().number === issue() ? color.accent : color.text }}>
                  {title(entry())}
                </Text>
              </Button>
            )}
          </List>
        </Overlay>
      )}
    </View>
  );
}
