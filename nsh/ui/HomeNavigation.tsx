import { Hint } from "./Hint";
import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Controls";
import { HomeIcon, NavigationIcon, type libraryIcons } from "./HomeIcon";
import { UserAvatar } from "./UserAvatar";

// A nested horizontal strip sees touch capture after the home pager does.
// Its own gesture takes precedence for the rest of that touch sequence.
let swipeGeneration = 0;
export const channelSwipeGeneration = () => swipeGeneration;
export function cancelChannelSwipe() {
  swipeGeneration++;
}

export type HomeActions = {
  settings: () => void;
  scan?: () => void;
  profile: () => void;
  mine?: () => void;
  avatar?: string | null;
  messages?: Destination;
};

export const toolStyle = { width: 44, height: 44, justifyContent: "center", alignItems: "center", borderRadius: 22 } as const;

export function HomeTools(props: { actions: HomeActions; search?: () => void }) {
  const avatarLabel = () => props.actions.mine ? "个人中心" : "账号与备份";
  return (
    <View style={{ flexDirection: props.search ? "column-reverse" : "row", alignItems: "center" }}>
      {props.actions.scan && <Button accessibilityLabel="扫一扫" tooltip={<Hint label="扫一扫" />} onPress={props.actions.scan} style={toolStyle}>
        <HomeIcon name="scan" />
      </Button>}
      {!props.search && !props.actions.scan && <Button accessibilityLabel="设置" tooltip={<Hint label="设置" />} onPress={props.actions.settings} style={toolStyle}>
        <HomeIcon name="settings" />
      </Button>}
      {props.search && <Button accessibilityLabel="搜索" tooltip={<Hint label="搜索" />} onPress={props.search} style={toolStyle}>
        <HomeIcon name="search" />
      </Button>}
      {props.actions.messages && <Button accessibilityLabel={props.actions.messages.label} tooltip={<Hint label={props.actions.messages.label} />}
        onPress={props.actions.messages.run} style={toolStyle}>
        <HomeIcon name={props.search ? "notifications" : "mail"} />
        {!!props.actions.messages.unread && <Text style={{ position: "absolute", top: 0, right: 0,
          backgroundColor: color.error, color: color.onError, borderRadius: 9, paddingHorizontal: 4, fontSize: 11 }}>
          {props.actions.messages.unread > 99 ? "99+" : props.actions.messages.unread}
        </Text>}
      </Button>}
      <Button accessibilityLabel={avatarLabel()} tooltip={<Hint label={avatarLabel()} />}
        testID={props.actions.mine ? "avatar-open" : "profile-open"} onPress={props.actions.mine ?? props.actions.profile} style={toolStyle}>
        {props.actions.avatar ? <UserAvatar src={props.actions.avatar} size={38} /> :
          <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: color.surface,
            alignItems: "center", justifyContent: "center" }}>
            <NavigationIcon name="mine" selected tint={color.accent} />
          </View>}
      </Button>
    </View>
  );
}

export type Destination = {
  icon?: keyof typeof libraryIcons | "search";
  label: string;
  unread?: number | null;
  run: () => void;
};

function Links(props: { items: Destination[] }) {
  return <Each of={props.items}>{(item) => (
    <Button accessibilityLabel={item().label} onPress={item().run}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
      activeStyle={{ backgroundColor: color.divider }}
      style={{ borderRadius: 10, minHeight: 46, paddingHorizontal: 8, flexDirection: "row", gap: 8, alignItems: "center" }}>
      {item().icon && <HomeIcon name={item().icon!} />}
      <Text style={{ color: color.text, fontSize: 15 }}>{item().label}</Text>
    </Button>
  )}</Each>;
}

type Navigation = {
  selected: "home" | "dynamics" | "mine";
  home: () => void;
  dynamics: () => void;
  mine: () => void;
};

function Destinations(props: { nav: Navigation; rail?: boolean }) {
  const items = () => [
    { icon: "home", label: "首页", run: props.nav.home },
    { icon: "dynamics", label: "动态", run: props.nav.dynamics },
    { icon: "mine", label: "我的", run: props.nav.mine },
  ] as const;
  return <Each of={items()}>{(item) => (
    <Button accessibilityLabel={item().label} selected={item().icon === props.nav.selected} onPress={item().run}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}
      activeStyle={{ backgroundColor: color.divider }}
      style={{ flex: props.rail ? undefined : 1, minHeight: props.rail ? 56 : 80, alignItems: "center", justifyContent: "center",
        backgroundColor: props.rail && item().icon === props.nav.selected ? color.secondaryContainer : "transparent",
        borderRadius: 28, gap: 4, flexDirection: props.rail ? "row" : "column" }}>
      <View style={{ width: props.rail ? 36 : 64, height: 32, alignItems: "center", justifyContent: "center",
        backgroundColor: !props.rail && item().icon === props.nav.selected ? color.secondaryContainer : "transparent", borderRadius: 16 }}>
        <NavigationIcon name={item().icon} selected={item().icon === props.nav.selected} />
      </View>
      <Text style={{ fontSize: props.rail ? 14 : 12, fontWeight: "500", lineHeight: 16,
        color: item().icon === props.nav.selected ? color.text : color.secondary }}>
        {item().label}
      </Text>
    </Button>
  )}</Each>;
}

export function HomeRail(props: { nav: Navigation; personal: Destination[]; tools?: HomeActions; search: () => void }) {
  if (props.tools) return (
    <Scroll testID="home-rail" style={{ width: 130, borderRightWidth: 1, borderRightColor: color.surface }}
      contentStyle={{ flexGrow: 1, paddingHorizontal: 12, paddingTop: 20 }}>
      <HomeTools actions={props.tools} search={props.search} />
      <View style={{ flexGrow: 1, justifyContent: "center", gap: 10 }}>
        <Destinations nav={props.nav} rail />
      </View>
    </Scroll>
  );
  return (
    <Scroll testID="home-rail" style={{ width: 144, borderRightWidth: 1, borderRightColor: color.divider }}
      contentStyle={{ padding: 8, gap: 2 }}>
      <Destinations nav={props.nav} rail />
      <View style={{ height: 1, marginVertical: 8, backgroundColor: color.divider }} />
      <Links items={props.personal} />
    </Scroll>
  );
}

export function HomeBar(props: { nav: Navigation }) {
  return (
    <View testID="home-bar" style={{ flexDirection: "row", alignItems: "center", backgroundColor: color.navBase }}>
      <Destinations nav={props.nav} />
    </View>
  );
}
