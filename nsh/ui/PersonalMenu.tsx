import { Hint } from "./Hint";
import { cleanup, host, Overlay, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";
import { HomeIcon, LineIcon } from "./HomeIcon";
import { UserAvatar } from "./UserAvatar";
import { compactCount } from "./VideoRow";
import { toolStyle, type HomeActions } from "./HomeNavigation";
import { roles, type AccountStatus } from "./Profile";

type Page = "downloads" | "history" | "following" | "fans" | "later" | "favorites" | "subscriptions" | "searchHistory";
type Props = {
  status: AccountStatus | null; tools: HomeActions; open: (page: Page) => void;
  openSpace: (mid: string, posts?: boolean) => void;
  readCard: () => Promise<Card>;
  onChange: (status: AccountStatus) => void;
  registerBack: (handler?: () => void) => void;
};
type Card = {
  name: string; avatar: string | null; signature: string; fans: number | null; followingCount: number | null;
  vipStatus: number | null; vipType: number | null;
};

const hover = { backgroundColor: color.divider };

export function readIdentity(mid: string, roleRevision: number) {
  return host.call<Card>("vod.query", { action: "creator", mid, roleRevision });
}

function Statistic(props: { title: string; label: string; count?: number | null; run: () => void }) {
  return <Button accessibilityLabel={props.label} accessibilityDescription={props.count == null ? undefined : String(props.count)}
    onPress={props.run} hoverStyle={hover} focusVisibleStyle={hover}
    style={{ flex: 1, maxWidth: 80, height: 80, borderRadius: 12, alignItems: "center", justifyContent: "center", gap: 5 }}>
    <Text style={{ color: color.text, fontSize: 16, fontWeight: "600" }}>{props.count == null ? "-" : compactCount(props.count)}</Text>
    <Text style={{ color: color.secondary, fontSize: 12 }}>{props.title}</Text>
  </Button>;
}

function Identity(props: Pick<Props, "openSpace" | "readCard" | "open"> & {
  uid?: string | null; guestTitle: string; profile: () => void;
}) {
  const card = signal<Card | null>(null);
  const vip = () => (card()?.vipStatus ?? 0) > 0;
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
  if (props.uid) void load();
  const space = (posts: boolean) => props.uid ? props.openSpace(props.uid, posts) : props.profile();
  return (
    <View style={{ gap: 10 }}>
      <View role="button" focusable onPress={() => space(false)} onLongPress={props.profile} onContextMenu={props.profile}
        accessibilityLabel={props.uid ? "我的空间 UID " + props.uid : "登录或选择主账号"}
        accessibilityHint={props.uid ? "长按管理账号" : undefined} tooltip={<Hint label={props.uid ? "我的空间" : props.guestTitle} />}
        hoverStyle={hover} focusVisibleStyle={hover} activeStyle={{ opacity: 0.75 }}
        style={{ flexDirection: "row", alignItems: "center", gap: 16, marginHorizontal: 12, paddingHorizontal: 8, borderRadius: 14 }}>
        <View>
          <UserAvatar src={card()?.avatar} size={55} />
          {vip() && <View accessibilityLabel="大会员" style={{ position: "absolute", right: -1, bottom: -2,
            borderRadius: 10, borderWidth: 1.5, borderColor: "#ccd4dc", backgroundColor: "#d44e7d" }}>
            <LineIcon path="M6 10H18 M12 6Q12 14 6 18 M14 14L18 18" stroke="#ccd4dc" size={16} />
          </View>}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <Text style={{ color: vip() && card()?.vipType === 2 ? "#fb7299" : color.text,
            fontSize: 16, fontWeight: "600", numberOfLines: 1 }}>{props.uid ? card()?.name || "主账号" : props.guestTitle}</Text>
          {props.uid ? <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 1 }}>
            {"UID " + props.uid + (card()?.signature ? "    " + card()!.signature : "")}
          </Text> : <View style={{ maxWidth: 225, gap: 4 }}>
            <Text style={{ color: color.secondary, fontSize: 12 }}>硬币 -　　经验 -/-</Text>
            <View style={{ height: 2, backgroundColor: color.divider }} />
          </View>}
        </View>
      </View>
      {failed() && <Action label="个人资料读取失败，点击重试" run={load} />}
      <View style={{ flexDirection: "row", justifyContent: "space-evenly" }}>
        <Statistic label="我的动态" title="动态" run={() => space(true)} />
        <Statistic label="关注" title="关注" count={card()?.followingCount} run={() => props.uid ? props.open("following") : props.profile()} />
        <Statistic label="粉丝" title="粉丝" count={card()?.fans} run={() => props.uid ? props.open("fans") : props.profile()} />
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
  const switching = signal<number | null>(null);
  const saving = signal(false);
  const privacyFailed = signal<number | null>(null);
  const setPrivacy = async (mode: "temporary" | "permanent" | "off") => {
    const current = props.status;
    if (!current || saving()) return;
    saving.set(true);
    privacyFailed.set(null);
    try {
      const next = await host.call<AccountStatus>("profile.command", {
        action: "setIncognito", revision: current.revision, mode,
      });
      props.onChange(next);
    } catch {
      privacyFailed.set(current.revision);
    } finally {
      saving.set(false);
    }
  };
  const hasAccounts = () => !!props.status?.accounts.length;
  const togglePrivacy = () => {
    if (!hasAccounts() || (props.status?.incognito && !main())) return props.tools.profile();
    void setPrivacy(props.status?.incognito ? "off" : "temporary");
  };
  const shortcut = (page: "downloads" | "history" | "subscriptions" | "later", label: string, title = label) => (
    <Button accessibilityLabel={label} onPress={() => {
      if (page === "downloads" || main() || (page === "history" && props.status?.roles[1])) props.open(page);
      else props.tools.profile();
    }} hoverStyle={hover} focusVisibleStyle={hover}
      style={{ flex: 1, minWidth: 0, maxWidth: 80, height: 80, borderRadius: 14, alignItems: "center", justifyContent: "center", gap: 6 }}>
      <HomeIcon name={page} stroke={color.secondary} />
      <Text style={{ color: color.text, fontSize: 13, numberOfLines: 1 }}>{title}</Text>
    </Button>
  );
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", paddingHorizontal: 12, paddingVertical: 8 }}>
        <Button accessibilityLabel="搜索历史" tooltip={<Hint label="搜索历史" />} onPress={() => props.open("searchHistory")}
          hoverStyle={hover} focusVisibleStyle={hover} style={toolStyle}><HomeIcon name="search" stroke={color.text} /></Button>
        <Button accessibilityLabel={props.status?.incognito ? "退出无痕" : "进入无痕模式"} disabled={saving()}
          tooltip={<Hint label={props.status?.incognito ? "退出无痕模式" : "进入无痕模式"} />} onPress={togglePrivacy}
          hoverStyle={hover} focusVisibleStyle={hover} style={toolStyle}>
          <HomeIcon name={props.status?.incognito ? "incognito" : "incognitoOff"} stroke={props.status?.incognito ? color.accent : color.text} />
        </Button>
        <Button accessibilityLabel="切换账号" tooltip={<Hint label="切换账号" />} disabled={saving()}
          onPress={() => hasAccounts() ? switching.set(props.status!.revision) : props.tools.profile()} hoverStyle={hover} focusVisibleStyle={hover} style={toolStyle}>
          <HomeIcon name="switchAccount" />
        </Button>
        <Button accessibilityLabel="设置" tooltip={<Hint label="设置" />} onPress={props.tools.settings}
          hoverStyle={hover} focusVisibleStyle={hover} style={toolStyle}><HomeIcon name="settings" /></Button>
      </View>
      <Scroll style={{ flex: 1 }} contentStyle={{ paddingBottom: 100, alignItems: "center" }}>
        <View style={{ width: "100%", maxWidth: 620 }}>
          <Each of={[main() ? props.status!.roleRevisions[0] : null]} key={(revision) => revision ?? "guest"}>
            {() => <Identity uid={main()} openSpace={props.openSpace} open={props.open} readCard={props.readCard}
              guestTitle={hasAccounts() ? "选择主账号" : "点击登录"} profile={props.tools.profile} />}
          </Each>
          <View style={{ flexDirection: "row", justifyContent: "space-evenly" }}>
            {shortcut("downloads", "下载", "离线缓存")}
            {shortcut("history", "历史", "观看记录")}
            {shortcut("subscriptions", "我的订阅")}
            {shortcut("later", "稍后再看")}
          </View>
          {hasAccounts() && <View style={{ marginHorizontal: 16, marginTop: 10, borderTopWidth: 1, borderColor: color.divider, paddingTop: 8 }}>
            {switching() === props.status!.revision && <AccountSwitch original={props.status!} close={() => switching.set(null)}
              registerBack={props.registerBack} onChange={props.onChange} />}
            {props.status?.incognito && <View style={{ backgroundColor: color.surface, borderRadius: 16, padding: 12, gap: 6 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>
                  {props.status?.temporaryIncognito ? "临时无痕" : "永久无痕"}
                </Text>
                {props.status?.temporaryIncognito &&
                  <Action label="保存为永久" disabled={saving()} run={() => void setPrivacy("permanent")} />}
              </View>
              <Text style={{ color: color.secondary, fontSize: 13 }}>
                开启后匿名搜索，暂停记录搜索和观看进度。点赞等互动仍使用主账号。
              </Text>
            </View>}
            {privacyFailed() === props.status!.revision && <Text style={{ color: color.text }}>无痕模式切换失败，请重试</Text>}
            {!!main() && <Button accessibilityLabel="收藏" onPress={() => props.open("favorites")}
              hoverStyle={hover} focusVisibleStyle={hover}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 12 }}>
              <HomeIcon name="favorites" />
              <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>我的收藏</Text>
              <Text style={{ color: color.secondary, fontSize: 18 }}>›</Text>
            </Button>}
            <Button accessibilityLabel="账号与备份" testID="profile-open" onPress={props.tools.profile}
              hoverStyle={hover} focusVisibleStyle={hover}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 12 }}>
              <HomeIcon name="mine" />
              <Text style={{ flex: 1, color: color.text, fontSize: 15 }}>账号与备份</Text>
              <Text style={{ color: color.secondary, fontSize: 18 }}>›</Text>
            </Button>
          </View>}
        </View>
      </Scroll>
    </View>
  );
}
