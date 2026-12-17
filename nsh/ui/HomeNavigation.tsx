import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";

export type HomeActions = { settings: () => void; profile: () => void };

export function HomeTools(props: { actions: HomeActions }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Action quiet label="设置" run={props.actions.settings} />
      <Action label="账号与备份" testID="profile-open" run={props.actions.profile} />
    </View>
  );
}

export type Destination = {
  label: string;
  compact?: string;
  unread?: number | null;
  run: () => void;
};

function Link(props: { item: Destination; compact?: boolean }) {
  const count = () => props.item.unread ?? 0;
  return (
    <Button accessibilityLabel={props.item.label} onPress={props.item.run}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
      activeStyle={{ backgroundColor: color.divider }}
      style={{
        flexDirection: "row", alignItems: "center", borderRadius: 10, gap: 8,
        ...(props.compact ? { flex: 1, minWidth: 0, minHeight: 52, justifyContent: "center" as const }
          : { minHeight: 46, paddingHorizontal: 14, justifyContent: "flex-start" as const }),
      }}>
      <Text style={{ color: color.text, fontSize: 15, fontWeight: "500", numberOfLines: 1 }}>
        {props.item.unread != null || props.compact ? props.item.compact ?? props.item.label : props.item.label}
      </Text>
      {count() > 0 && (props.compact
        ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color.accent }} />
        : <Text style={{ backgroundColor: color.accent, color: color.background, fontSize: 12,
            borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 }}>{count() > 99 ? "99+" : String(count())}</Text>)}
    </Button>
  );
}

function Links(props: { items: Destination[]; compact?: boolean }) {
  return <Each of={props.items}>{(item) => <Link item={item()} compact={props.compact} />}</Each>;
}

export function HomeRail(props: { explore: Destination[]; personal: Destination[] }) {
  return (
    <Scroll testID="home-rail" style={{ width: 152, borderRightWidth: 1, borderRightColor: color.divider }}
      contentStyle={{ padding: 12, gap: 2 }}>
      <View style={{ height: 44, paddingHorizontal: 10, justifyContent: "center" }}>
        <Text style={{ color: color.accent, fontSize: 20, fontWeight: "700" }}>PiliAurora</Text>
      </View>
      <Text style={{ color: color.secondary, fontSize: 13, paddingHorizontal: 14, paddingVertical: 6 }}>发现</Text>
      <Links items={props.explore} />
      <View style={{ height: 1, marginVertical: 8, backgroundColor: color.divider }} />
      <Text style={{ color: color.secondary, fontSize: 13, paddingHorizontal: 14, paddingVertical: 6 }}>我的</Text>
      <Links items={props.personal} />
    </Scroll>
  );
}

export function HomeBar(props: { explore: Destination[]; showPersonal: () => void }) {
  return (
    <View testID="home-bar" style={{ flexDirection: "row", alignItems: "center",
      borderTopWidth: 1, borderTopColor: color.divider, paddingHorizontal: 4 }}>
      <Links items={props.explore} compact />
      <Link item={{ label: "我的", run: props.showPersonal }} compact />
    </View>
  );
}

export function PersonalMenu(props: { items: Destination[] }) {
  return (
    <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, alignItems: "center" }}>
      <View style={{ width: "100%", maxWidth: 520, backgroundColor: color.surface, borderRadius: 14, padding: 6 }}>
        <Links items={props.items} />
      </View>
    </Scroll>
  );
}
