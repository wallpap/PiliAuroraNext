import { computed, List, Overlay, signal, Text, View, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import type { createDiscoverySession } from "./DiscoverySession";

import { Surface } from "./Paint";
import { SymbolIcon } from "./HomeIcon";
import { icon } from "./IconSource";

const chevron = icon("M5 9L12 16 19 9", color.accent);

type Session = ReturnType<typeof createDiscoverySession>;

function title(entry: { number: number; name: string }) {
  if (/第\s*\d+\s*期/.test(entry.name)) return entry.name;
  return [`第 ${entry.number} 期`, entry.name].filter(Boolean).join(" · ");
}

export function WeeklyPicker(props: { session: Session }) {
  const { issue, issues, selectIssue, weeklyInfo } = props.session;
  const index = computed(() => issues().findIndex((entry) => entry.number === issue()));
  const current = () => index() >= 0 ? title(issues()[index()]) : "";
  const caption = () => [weeklyInfo().label, weeklyInfo().reminder]
    .filter((text) => text && text !== current()).join(" · ");
  const expanded = signal(false);
  const close = () => expanded.set(false);
  let anchor: ViewRef | undefined;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Action quiet label="上期" disabled={!issues()[index() + 1]} run={() => selectIssue(issues()[index() + 1].number)} />
      <Button ref={(node) => { anchor = node; }} accessibilityLabel="选择期数" accessibilityDescription={current()} hasPopup expanded={expanded()}
        onPress={() => expanded.set(!expanded())} hoverStyle={{ borderColor: color.divider }}
        focusVisibleStyle={{ borderColor: color.accent }}
        style={{ flex: 1, minWidth: 0, height: 56, borderRadius: 16, alignItems: "center",
          paddingHorizontal: 12, flexDirection: "row", gap: 6, borderWidth: 2, borderColor: "transparent" }}>
        <Surface kind="tonal" />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ numberOfLines: 1, color: color.text, fontWeight: "600" }}>{current()}</Text>
          {!!caption() && <Text style={{ numberOfLines: 1, fontSize: 12, color: color.secondary }}>{caption()}</Text>}
        </View>
        <SymbolIcon source={chevron} size={18} />
      </Button>
      <Action quiet label="下期" disabled={index() <= 0} run={() => selectIssue(issues()[index() - 1].number)} />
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
                style={{ height: 46, paddingHorizontal: 12, justifyContent: "center",
                  borderWidth: 1, borderColor: "transparent", borderRadius: 8 }}>
                {entry().number === issue() && <Surface kind="selection" />}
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
