import { Hint } from "./Hint";
import { cleanup, host, Overlay, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import { HomeIcon, libraryIcons as icons } from "./HomeIcon";
import { UserAvatar } from "./UserAvatar";
import { toolStyle, type HomeActions } from "./HomeNavigation";
import { roles, type AccountStatus } from "./Profile";

type Page = "downloads" | "history" | "following" | "fans" | "later" | "favorites" | "subscriptions" | "searchHistory";
type Props = {
  status: AccountStatus | null; tools: HomeActions; open: (page: Page) => void;
  openSpace: (mid: string) => void;
  readCard: () => Promise<Card>;
  onChange: (status: AccountStatus) => void;
  registerBack: (handler?: () => void) => void;
};
type Card = { name: string; avatar: string | null; signature: string; fans: number | null; followingCount: number | null };

const hover = { backgroundColor: color.divider };

export function readIdentity(mid: string, roleRevision: number) {
  return host.call<Card>("vod.query", { action: "creator", mid, roleRevision });
}

function Identity(props: { uid: string; following: () => void; fans: () => void; openSpace: (mid: string) => void; readCard: () => Promise<Card> }) {
  const card = signal<Card | null>(null);
  const failed = signal(false);
  let alive = true;
  cleanup(() => { alive = false; });
  const load = async () => {
    failed.set(false);
    try {
      const data = await props.readCard();
      if (alive) card.set(data);
    } catch {
      if (alive) failed.set(true);
    }
  };
  void load();
  return (
    <View>
      <Button onPress={() => props.openSpace(props.uid)} accessibilityLabel={`我的空间 UID ${props.uid}`} tooltip={<Hint label="我的空间" />}
        hoverStyle={hover} focusVisibleStyle={hover}
        style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 8, borderRadius: 14 }}>
        <UserAvatar src={card()?.avatar} size={55} />
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ color: color.text, fontSize: 19, fontWeight: "600", numberOfLines: 1 }}>{card()?.name || "主账号"}</Text>
          <Text style={{ color: color.secondary, fontSize: 13 }}>{`UID ${props.uid}`}</Text>
          {!!card()?.signature && <Text style={{ color: color.secondary, numberOfLines: 1, fontSize: 13 }}>{card()!.signature}</Text>}
        </View>
        <Text style={{ color: color.secondary, fontSize: 22 }}>›</Text>
      </Button>
      {failed() && <Action label="个人资料读取失败，点击重试" run={load} />}
      <View style={{ flexDirection: "row", justifyContent: "space-evenly", alignItems: "center" }}>
        <Button accessibilityLabel="关注" onPress={props.following} hoverStyle={hover} focusVisibleStyle={hover}
          style={{ width: 80, height: 68, borderRadius: 12, alignItems: "center", justifyContent: "center", gap: 4 }}>
          <Text style={{ color: color.text, fontSize: 17, fontWeight: "600" }}>{card()?.followingCount ?? "—"}</Text>
          <Text style={{ color: color.secondary, fontSize: 13 }}>关注</Text>
        </Button>
        <Button accessibilityLabel="粉丝" onPress={props.fans} hoverStyle={hover} focusVisibleStyle={hover}
          style={{ width: 80, height: 68, borderRadius: 12, alignItems: "center", justifyContent: "center", gap: 4 }}>
          <Text style={{ color: color.text, fontSize: 17, fontWeight: "600" }}>{card()?.fans ?? "—"}</Text>
          <Text style={{ color: color.secondary, fontSize: 13 }}>粉丝</Text>
        </Button>
      </View>
    </View>
  );
}

function AccountSwitch(props: Pick<Props, "onChange" | "registerBack"> & { original: AccountStatus; close: () => void }) {
  const original = props.original;
  const draft = signal(original.roles.slice());
  const detailed = signal(original.roles.some((uid) => uid !== original.roles[0]));
  const selected = signal(0);
  const saving = signal(false);
  const failure = signal("");
  const current = () => detailed() ? selected() : 0;
  const selection = () => detailed() ? draft() : roles.map(() => draft()[0]);
  const cancel = () => { if (!saving()) props.close(); };
  props.registerBack(cancel);
  cleanup(() => props.registerBack());
  const apply = async () => {
    if (saving()) return;
    const next = selection();
    if (next.every((uid, index) => uid === original.roles[index])) return props.close();
    saving.set(true);
    failure.set("");
    try {
      const saved = await host.call<AccountStatus>("profile.command", {
        action: "assignRoles", revision: original.revision, roles: next,
      });
      props.onChange(saved);
      props.close();
    } catch {
      failure.set("账号切换失败，请重试或重新打开");
    } finally {
      saving.set(false);
    }
  };
  return <Overlay onCancel={cancel} style={{ left: 0, right: 0, top: 0, bottom: 0, padding: 16,
    justifyContent: "center", alignItems: "center", backgroundColor: "#05060aaa" }}>
    <View style={{ width: "100%", maxWidth: 460, maxHeight: "100%", minHeight: 0,
      padding: 14, gap: 8, borderRadius: 20, backgroundColor: color.surface }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, color: color.text, fontSize: 18, fontWeight: "600" }}>切换账号</Text>
        <Action quiet label={detailed() ? "快速" : "详细"} disabled={saving()} run={() => detailed.set(!detailed())} />
      </View>
      <Scroll style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ gap: 6 }}>
        {detailed() ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {roles.map((role, index) => <Action compact label={role.label} selected={selected() === index}
            primary={selected() === index} disabled={saving()} run={() => selected.set(index)} />)}
        </View> : <Text style={{ color: color.secondary }}>主账号、记录观看、推荐和视频取流将一起切换。</Text>}
        {[null, ...original.accounts].map((uid) => <Action label={uid ? "UID " + uid : "匿名"}
          disabled={saving()} primary={draft()[current()] === uid} selected={draft()[current()] === uid}
          run={() => draft.set(draft().map((owner, index) => !detailed() || index === current() ? uid : owner))} />)}
      </Scroll>
      {original.incognito && !!selection()[1] &&
        <Text style={{ color: color.accent }}>确认后将退出无痕模式。</Text>}
      {!!failure() && <Text style={{ color: color.text }}>{failure()}</Text>}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Action label="取消" disabled={saving()} run={cancel} />
        <Action primary label="确认切换" disabled={saving()} run={() => void apply()} />
      </View>
    </View>
  </Overlay>;
}

export function PersonalMenu(props: Props) {
  const main = () => props.status?.roles[0];
  const switching = signal(false);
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
  const shortcut = (page: keyof typeof icons, label: string, title = label) => (
    <Button accessibilityLabel={label} onPress={() => props.open(page)} hoverStyle={hover} focusVisibleStyle={hover}
      style={{ flex: 1, minWidth: 0, maxWidth: 80, height: 80, borderRadius: 14, alignItems: "center", justifyContent: "center", gap: 7 }}>
      <HomeIcon name={page} />
      <Text style={{ color: color.text, fontSize: 13, numberOfLines: 1 }}>{title}</Text>
    </Button>
  );
  const row = (label: string, name: "search" | "mine", run: () => void) => (
    <Button accessibilityLabel={label} testID={name === "mine" ? "profile-open" : undefined} onPress={run}
      hoverStyle={hover} focusVisibleStyle={hover}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 12 }}>
      <HomeIcon name={name} />
      <Text style={{ flex: 1, color: color.text, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: color.secondary, fontSize: 18 }}>›</Text>
    </Button>
  );
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", paddingHorizontal: 16, paddingVertical: 10 }}>
        {!!props.status?.accounts.length && <Button accessibilityLabel="切换账号" tooltip={<Hint label="切换账号" />} disabled={saving()}
          onPress={() => switching.set(true)} hoverStyle={hover} focusVisibleStyle={hover} style={toolStyle}>
          <HomeIcon name="switchAccount" />
        </Button>}
        <Button accessibilityLabel="设置" tooltip={<Hint label="设置" />} onPress={props.tools.settings}
          hoverStyle={hover} focusVisibleStyle={hover} style={toolStyle}><HomeIcon name="settings" /></Button>
      </View>
      <Scroll style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 12, paddingBottom: 100, alignItems: "center" }}>
        <View style={{ width: "100%", maxWidth: 620, gap: 10 }}>
          <Each of={main() ? [props.status!.roleRevisions[0]] : []}>
            {() => <Identity uid={main()!} openSpace={props.openSpace} following={() => props.open("following")}
              fans={() => props.open("fans")} readCard={props.readCard} />}
          </Each>
          {!main() && <View>
            <Button accessibilityLabel="登录或选择主账号" onPress={props.tools.profile}
              hoverStyle={hover} focusVisibleStyle={hover}
              style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: 8, borderRadius: 14 }}>
              <View style={{ padding: 20, borderRadius: 32, backgroundColor: color.divider }}><HomeIcon name="mine" /></View>
              <Text style={{ fontSize: 19, color: color.text, fontWeight: "600" }}>
                {props.status?.accounts.length ? "选择主账号" : "点击登录"}
              </Text>
            </Button>
          </View>}
          <View style={{ flexDirection: "row", justifyContent: "space-evenly" }}>
            {shortcut("downloads", "下载", "离线缓存")}
            {(main() || props.status?.roles[1]) && shortcut("history", "历史", "观看记录")}
            {!!main() && shortcut("subscriptions", "我的订阅")}
            {!!main() && shortcut("later", "稍后再看")}
          </View>
          {!!props.status?.accounts.length && <View style={{ backgroundColor: color.surface, borderRadius: 16, padding: 12, gap: 6 }}>
            {switching() && <AccountSwitch original={props.status!} close={() => switching.set(false)}
              registerBack={props.registerBack} onChange={props.onChange} />}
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
            {!!main() && <Button accessibilityLabel="收藏" onPress={() => props.open("favorites")}
              hoverStyle={hover} focusVisibleStyle={hover}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 12 }}>
              <HomeIcon name="favorites" />
              <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>我的收藏</Text>
              <Text style={{ color: color.secondary, fontSize: 18 }}>›</Text>
            </Button>}
            {row("搜索历史", "search", () => props.open("searchHistory"))}
            {row("账号与备份", "mine", props.tools.profile)}
          </View>
        </View>
      </Scroll>
    </View>
  );
}
