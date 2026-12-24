import { cleanup, host, Image, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import { ProfileBackdrop } from "./Paint";
import { HomeIcon } from "./HomeIcon";
import type { HomeActions } from "./HomeNavigation";
import { icon } from "./IconSource";
import type { AccountStatus } from "./Profile";

type Page = "downloads" | "history" | "following" | "later" | "favorites" | "subscriptions" | "searchHistory";
type Props = {
  status: AccountStatus | null; tools: HomeActions; open: (page: Page) => void;
  onChange: (status: AccountStatus) => void;
};
type Card = { name: string; avatar: string | null; signature: string; fans: number | null; followingCount: number | null };

const icons = {
  downloads: icon("M3 19H21V14 M3 19V14 M12 3V15 M7 10L12 15 17 10", color.accent),
  history: icon("M3 10a9 9 0 1 1 1 7 M3 4V10H9 M12 7V12L16 15", color.accent),
  later: icon("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M12 6V12L16 15", color.accent),
  subscriptions: icon("M5 3H19V21L12 16L5 21Z M9 8H15 M12 5V11", color.accent),
  favorites: icon("M12 3L15 9 22 10 17 15 18 22 12 18 6 22 7 15 2 10 9 9Z", color.accent),
  following: icon("M3 8H21V21H3Z M6 4H18 M10 12L15 15 10 18Z", color.accent),
};
const banner = { borderRadius: 20, overflow: "hidden", padding: 8, backgroundColor: color.surface } as const;
const hover = { backgroundColor: color.divider };

function Identity(props: { uid: string; profile: () => void }) {
  const card = signal<Card | null>(null);
  const failed = signal(false);
  let alive = true;
  cleanup(() => { alive = false; });
  const load = async () => {
    failed.set(false);
    try {
      const data = await host.call<Card>("vod.query", { action: "creator", mid: props.uid });
      if (alive) card.set(data);
    } catch {
      if (alive) failed.set(true);
    }
  };
  void load();
  return (
    <View style={banner}>
      <ProfileBackdrop />
      <Button onPress={props.profile} accessibilityLabel={`管理主账号 UID ${props.uid}`}
        hoverStyle={hover} focusVisibleStyle={hover}
        style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 8, borderRadius: 14 }}>
        <View style={{ width: 68, height: 68, borderRadius: 34, borderWidth: 2, borderColor: "#ffdae7", overflow: "hidden", backgroundColor: color.divider,
          alignItems: "center", justifyContent: "center" }}>
          {card()?.avatar ? <Image src={card()!.avatar!} style={{ width: 64, height: 64 }} /> : <HomeIcon name="mine" />}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ color: color.text, fontSize: 19, fontWeight: "600", numberOfLines: 1 }}>{card()?.name || "主账号"}</Text>
          <Text style={{ color: color.secondary, fontSize: 13 }}>{`UID ${props.uid}`}</Text>
          {!!card()?.signature && <Text style={{ color: color.secondary, numberOfLines: 1, fontSize: 13 }}>{card()!.signature}</Text>}
        </View>
        <Text style={{ color: color.secondary, fontSize: 22 }}>›</Text>
      </Button>
      {failed() ? <Action label="个人资料读取失败，点击重试" run={load} /> : card() && (
        <View style={{ flexDirection: "row", justifyContent: "space-around", alignItems: "center", marginTop: 4, paddingVertical: 10, borderRadius: 14, backgroundColor: "#10111655" }}>
          <Text style={{ color: color.text }}>{`${card()!.followingCount ?? "—"}  关注`}</Text>
          <View style={{ height: 16, width: 1, backgroundColor: "#ffffff33" }} />
          <Text style={{ color: color.text }}>{`${card()!.fans ?? "—"}  粉丝`}</Text>
        </View>
      )}
    </View>
  );
}

export function PersonalMenu(props: Props) {
  const main = () => props.status?.roles[0];
  const saving = signal(false);
  const failure = signal("");
  const setPrivacy = async (mode: "temporary" | "permanent" | "off") => {
    const current = props.status;
    if (!current || saving()) return;
    saving.set(true);
    failure.set("");
    try {
      const next = await host.call<AccountStatus>("profile.command", {
        action: "setIncognito", revision: current.revision, mode,
      });
      props.onChange(next);
    } catch {
      if (props.status === current) failure.set("无痕模式切换失败，请重试");
    } finally {
      saving.set(false);
    }
  };
  const shortcut = (page: Exclude<keyof typeof icons, "favorites" | "subscriptions">, label: string, title = label) => (
    <Button accessibilityLabel={label} onPress={() => props.open(page)} hoverStyle={hover} focusVisibleStyle={hover}
      style={{ flex: 1, minWidth: 0, minHeight: 90, borderRadius: 14, alignItems: "center", justifyContent: "center", gap: 7 }}>
      <View style={{ padding: 8, borderRadius: 15, backgroundColor: "#ff99b818" }}>
        <Image src={icons[page]} style={{ width: 24, height: 24 }} />
      </View>
      <Text style={{ color: color.text, fontSize: 13, numberOfLines: 1 }}>{title}</Text>
    </Button>
  );
  const row = (label: string, name: "search" | "mine" | "settings", run: () => void) => (
    <Button accessibilityLabel={label} testID={name === "mine" ? "profile-open" : undefined} onPress={run}
      hoverStyle={hover} focusVisibleStyle={hover}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 12 }}>
      <HomeIcon name={name} />
      <Text style={{ flex: 1, color: color.text, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: color.secondary, fontSize: 18 }}>›</Text>
    </Button>
  );
  return (
    <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, alignItems: "center" }}>
      <View style={{ width: "100%", maxWidth: 620, gap: 16 }}>
        <Each of={main() ? [props.status!.roleRevisions[0]] : []}>
          {() => <Identity uid={main()!} profile={props.tools.profile} />}
        </Each>
        {!main() && <View style={banner}>
          <ProfileBackdrop />
          <Button accessibilityLabel="登录或选择主账号" onPress={props.tools.profile}
            hoverStyle={hover} focusVisibleStyle={hover}
            style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 8, borderRadius: 14 }}>
            <View style={{ padding: 20, borderRadius: 32, backgroundColor: color.divider }}><HomeIcon name="mine" /></View>
            <Text style={{ fontSize: 19, color: color.text, fontWeight: "600" }}>
              {props.status?.accounts.length ? "选择主账号" : "点击登录"}
            </Text>
          </Button>
        </View>}
        <View style={{ flexDirection: "row", borderRadius: 16, backgroundColor: color.surface }}>
          {shortcut("downloads", "下载", "离线缓存")}
          {(main() || props.status?.roles[1]) && shortcut("history", "历史", "观看记录")}
          {!!main() && shortcut("following", "关注", "我的关注")}
          {!!main() && shortcut("later", "稍后再看")}
        </View>
        {!!props.status?.accounts.length && <View style={{ backgroundColor: color.surface, borderRadius: 16, padding: 12, gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>
              {props.status?.temporaryIncognito ? "临时无痕" : props.status?.incognito ? "永久无痕" : "无痕模式"}
            </Text>
            {props.status?.incognito
              ? <Action label={main() ? "退出无痕" : "选择主账号"} disabled={saving()}
                  run={() => main() ? void setPrivacy("off") : props.tools.profile()} />
              : <Action label="仅本次开启" accessibilityLabel="进入无痕模式" disabled={saving()} run={() => void setPrivacy("temporary")} />}
          </View>
          <Text style={{ color: color.secondary, fontSize: 13 }}>
            开启后匿名搜索，暂停记录搜索和观看进度。点赞等互动仍使用主账号。
          </Text>
          {props.status?.temporaryIncognito &&
            <Action label="保存为永久" disabled={saving()} run={() => void setPrivacy("permanent")} />}
          {!!failure() && <Text style={{ color: color.text }}>{failure()}</Text>}
        </View>}
        <View style={{ backgroundColor: color.surface, borderRadius: 16, padding: 6 }}>
          {!!main() && (["favorites", "subscriptions"] as const).map((page) => (
            <Button accessibilityLabel={page === "favorites" ? "收藏" : "我的订阅"} onPress={() => props.open(page)}
            hoverStyle={hover} focusVisibleStyle={hover}
            style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 12 }}>
            <Image src={icons[page]} style={{ width: 24, height: 24 }} />
            <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>{page === "favorites" ? "我的收藏" : "我的订阅"}</Text>
            <Text style={{ color: color.secondary, fontSize: 18 }}>›</Text>
          </Button>))}
          {row("搜索历史", "search", () => props.open("searchHistory"))}
          {row("账号与备份", "mine", props.tools.profile)}
          {row("设置", "settings", props.tools.settings)}
        </View>
      </View>
    </Scroll>
  );
}
