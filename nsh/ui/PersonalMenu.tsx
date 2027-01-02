import { Hint } from "./Hint";
import { cleanup, host, type JSX, Overlay, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, showScrollbars } from "./Controls";
import { HomeIcon, libraryIcons, LineIcon } from "./HomeIcon";
import { UserAvatar } from "./UserAvatar";
import { MemberLevel, vipColor, VipBadge } from "./MemberBadge";
import { themeModes } from "./ThemeSettings";
import { ShellActions, type HomeActions } from "./HomeNavigation";
import { roles, type AccountStatus } from "./Profile";
import { PersonalFolders, type FolderPreview } from "./PersonalFolders";
import type { Folder } from "./FavoritesSession";

type Page = "downloads" | "history" | "following" | "fans" | "later" | "favorites" | "subscriptions" | "searchHistory" | "savedReplies";
type Props = {
  status: AccountStatus | null; tools: HomeActions; open: (page: Page) => void;
  search?: () => void;
  openSpace: (mid: string, posts?: boolean) => void;
  readCard: () => Promise<Card>;
  openFolder: (folder: Folder) => void;
  onChange: (status: AccountStatus) => void;
  registerBack: (handler?: () => void) => void;
};
type Card = {
  name: string; avatar: string | null; fans: number | null; followingCount: number | null;
  vipStatus: number | null; vipType: number | null;
};

const hover = () => ({ backgroundColor: color.onSurface + "14" });
const toolStyle = { width: 40, height: 40, justifyContent: "center", alignItems: "center", borderRadius: 20 } as const;
const themePaths = [
  "M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0 M12 2V4 M12 20V22 M2 12H4 M20 12H22 M5 5L6.4 6.4 M17.6 17.6L19 19 M5 19L6.4 17.6 M17.6 6.4L19 5",
  "M11 3A9 9 0 1 0 21 13Q11 15 11 3Z M17 3V7 M15 5H19",
  "M4 20L20 4 M11 3A8 8 0 0 0 3 11 M7 7L8 8 M12 7V8 M3 3L4 4 M14 17A3 3 0 0 0 18 13 M17 20V21 M20 17H21 M20 20L21 21 M12 20L13 19 M20 12L21 11",
];

export function readIdentity(mid: string, roleRevision: number) {
  return host.call<Card>("vod.query", { action: "creator", mid, roleRevision });
}

function Statistic(props: { title: string; label: string; count?: number | null; run: () => void }) {
  return <Button accessibilityLabel={props.label} accessibilityDescription={props.count == null ? undefined : String(props.count)}
    onPress={props.run} hoverStyle={hover()} focusVisibleStyle={hover()}
    style={{ flex: 1, maxWidth: 80, height: 80, borderRadius: 12, alignItems: "center", justifyContent: "center", gap: 4 }}>
    <Text style={{ color: color.text, fontSize: 16, fontWeight: "700", numberOfLines: 1 }}>{props.count ?? "-"}</Text>
    <Text style={{ color: color.outline, fontSize: 12, fontWeight: "500" }}>{props.title}</Text>
  </Button>;
}

type Dashboard = {
  uname?: string | null; face?: string | null;
  money?: number | null; currentLevel?: number | null; isSeniorMember?: boolean;
  currentExp?: number | null; nextExp?: number | null; dynamicCount?: number | null;
  followingCount?: number | null; fans?: number | null;
};

function Identity(props: Pick<Props, "openSpace" | "open"> & {
  uid?: string | null; guestTitle: string; profile: () => void; card: Card | null; data: Dashboard;
}) {
  const vip = () => (props.card?.vipStatus ?? 0) > 0;
  const progress = () => {
    const next = props.data.nextExp ?? 0;
    return next > 0 ? Math.min(1, Math.max(0, (props.data.currentExp ?? 0) / next)) : 0;
  };
  const space = (posts: boolean) => props.uid ? props.openSpace(props.uid, posts) : props.profile();
  return (
    <View style={{ gap: 10 }}>
      <View role="button" focusable onPress={() => space(false)} onLongPress={props.profile} onContextMenu={props.profile}
        accessibilityLabel={props.uid ? "我的空间 UID " + props.uid : "登录或选择主账号"}
        accessibilityHint={props.uid ? "长按管理账号" : undefined} tooltip={<Hint label={props.uid ? "我的空间" : props.guestTitle} />}
        hoverStyle={hover()} focusVisibleStyle={hover()} activeStyle={{ opacity: 0.75 }}
        style={{ flexDirection: "row", alignItems: "center", gap: 16, marginHorizontal: 12, paddingHorizontal: 8, borderRadius: 14 }}>
        <View>
          <UserAvatar src={props.data.face || props.card?.avatar} size={55} />
          {vip() && <VipBadge />}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ color: vip() && props.card?.vipType === 2 ? vipColor() : color.text, flexShrink: 1,
              fontSize: 16, fontWeight: "500", lineHeight: 16, numberOfLines: 1 }}>{props.uid ? props.data.uname || props.card?.name || "主账号" : props.guestTitle}</Text>
            <MemberLevel level={props.data.currentLevel ?? 0} senior={props.data.isSeniorMember} />
          </View>
          <View style={{ maxWidth: 225, gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Text style={{ color: color.outline, fontSize: 12 }}>硬币 </Text>
              <Text style={{ color: color.secondaryColor, fontSize: 12, fontWeight: "700" }}>{props.data.money ?? "-"}</Text>
              <Text style={{ color: color.outline, fontSize: 12, marginLeft: 20 }}>经验 </Text>
              <Text style={{ color: color.secondaryColor, fontSize: 12, fontWeight: "700" }}>{props.data.currentExp ?? "-"}</Text>
              <Text style={{ color: color.outline, fontSize: 12 }}>{"/" + (props.data.nextExp ?? "-")}</Text>
            </View>
            <View style={{ height: 2.25, backgroundColor: color.outline + "66", borderRadius: 2 }}>
              <View testID="member-progress" style={{ height: "100%", width: `${progress() * 100}%`, backgroundColor: color.secondaryColor }} />
            </View>
          </View>
        </View>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-evenly" }}>
        <Statistic label="我的动态" title="动态" count={props.data.dynamicCount} run={() => space(true)} />
        <Statistic label="关注" title="关注" count={props.data.followingCount ?? props.card?.followingCount} run={() => props.uid ? props.open("following") : props.profile()} />
        <Statistic label="粉丝" title="粉丝" count={props.data.fans ?? props.card?.fans} run={() => props.uid ? props.open("fans") : props.profile()} />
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
      <Scroll scrollbar={showScrollbars} style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ gap: 6 }}>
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

function DashboardBody(props: { menu: Props; revision: number | null; children: JSX.Element }) {
  const menu = props.menu;
  const main = () => menu.status?.roles[0];
  const card = signal<Card | null>(null);
  const data = signal<Dashboard>({});
  const folders = signal<FolderPreview | null>(null);
  const folderError = signal(false);
  const cardError = signal(false);
  const statsError = signal(false);
  const refreshing = signal(false);
  let alive = true;
  cleanup(() => { alive = false; });
  const load = async () => {
    if (!main() || refreshing()) return;
    refreshing.set(true);
    cardError.set(false);
    statsError.set(false);
    folderError.set(false);
    await Promise.all([
      menu.readCard().then(value => { if (alive) card.set(value); }, () => { if (alive) cardError.set(true); }),
      host.call<Dashboard>("vod.query", { action: "accountDashboard", roleRevision: props.revision }).then(
        value => {
          if (!alive) return;
          data.set(value);
          if (value.dynamicCount === null) statsError.set(true);
        }, () => { if (alive) statsError.set(true); }),
      host.call<FolderPreview>("vod.query", {
        action: "folderDirectory", roleRevision: props.revision, page: 1,
      }).then(value => { if (alive) folders.set(value); }, () => { if (alive) folderError.set(true); }),
    ]);
    if (alive) refreshing.set(false);
  };
  const searchHistory = () => menu.open("searchHistory");
  const shortcut = (page: "downloads" | "history" | "subscriptions" | "later", label: string, title = label) => (
    <View role="button" focusable accessibilityLabel={label} accessibilityHint={page === "history" ? "长按查看搜索历史" : undefined}
      tooltip={page === "history" ? <Hint label="长按或右键查看搜索历史" /> : undefined}
      onLongPress={page === "history" ? searchHistory : undefined} onContextMenu={page === "history" ? searchHistory : undefined}
      onPress={() => {
        if (page === "downloads" || main() || (page === "history" && menu.status?.roles[1])) menu.open(page);
        else menu.tools.profile();
      }} hoverStyle={hover()} focusVisibleStyle={hover()}
      style={{ flex: 1, minWidth: 0, maxWidth: 80, height: 80, borderRadius: 14, alignItems: "center", justifyContent: "center", gap: 6 }}>
      <LineIcon size={24} path={libraryIcons[page].path} stroke={color.secondaryColor} />
      <Text style={{ color: color.text, fontSize: 13, numberOfLines: 1 }}>{title}</Text>
    </View>
  );
  void load();
  return <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} contentStyle={{ paddingBottom: 100 }} onRefresh={main() ? load : undefined} refreshing={refreshing()}>
    <Identity uid={main()} openSpace={menu.openSpace} open={menu.open} card={card()} data={data()}
      guestTitle={menu.status?.accounts.length ? "选择主账号" : "点击登录"} profile={menu.tools.profile} />
    {cardError() && <Action label="个人资料读取失败，点击重试" run={load} />}
    {statsError() && <Action label="账号统计读取失败，点击重试" run={load} />}
    <View style={{ flexDirection: "row", justifyContent: "space-evenly" }}>
      {shortcut("downloads", "下载", "离线缓存")}
      {shortcut("history", "历史", "观看记录")}
      {shortcut("subscriptions", "我的订阅")}
      {shortcut("later", "稍后再看")}
    </View>
    {main() && <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, marginTop: 10,
      borderTopWidth: 1, borderColor: color.outlineVariant + "1a", paddingTop: 10 }}>
      <Button accessibilityLabel="收藏" onPress={() => menu.open("favorites")} hoverStyle={hover()} focusVisibleStyle={hover()}
        style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 12 }}>
        <Text style={{ color: color.text, fontSize: 16, fontWeight: "700" }}>我的收藏</Text>
        {folders()?.total != null && <Text style={{ color: color.secondaryColor, fontSize: 14 }}>{String(folders()?.total)}</Text>}
        <LineIcon path="M8 4L16 12L8 20" size={18} stroke={color.secondaryColor} />
      </Button>
      <Button accessibilityLabel="刷新个人资料" tooltip={<Hint label="刷新" />} onPress={load} disabled={refreshing()} style={toolStyle}>
        <HomeIcon name="refresh" />
      </Button>
    </View>}
    {folderError() && <Action label="收藏夹读取失败，点击重试" run={load} />}
    {!!folders()?.items.length && <PersonalFolders page={folders()!} open={menu.openFolder} more={() => menu.open("favorites")} />}
    {props.children}
  </Scroll>;
}

export function PersonalMenu(props: Props) {
  const main = () => props.status?.roles[0];
  const switching = signal<number | null>(null);
  const saving = signal(false);
  const privacyFailed = signal<number | null>(null);
  const notice = signal<number | null>(null);
  let alive = true;
  let hideNotice: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    alive = false;
    clearTimeout(hideNotice);
  });
  const dismiss = () => {
    notice.set(null);
    privacyFailed.set(null);
  };
  const themeMode = () => props.status?.preferences.themeMode ?? 2;
  const nextMode = () => (themeMode() + 1) % themeModes.length;
  const themeLabel = () => "切换至" + themeModes[nextMode()] + "主题";
  const themeFailed = signal<number | null>(null);
  const save = async (mode?: "temporary" | "permanent" | "off") => {
    const current = props.status;
    if (!current || saving()) return;
    saving.set(true);
    if (mode) clearTimeout(hideNotice);
    const failure = mode ? privacyFailed : themeFailed;
    failure.set(null);
    try {
      const command = mode ? { action: "setIncognito", mode } : { action: "setPreferences", preferences: { themeMode: nextMode() } };
      const next = await host.call<AccountStatus>("profile.command", { ...command, revision: current.revision });
      props.onChange(next);
      if (alive && mode) {
        notice.set(next.revision);
        hideNotice = setTimeout(dismiss, mode === "temporary" ? 2000 : 1000);
      }
    } catch {
      failure.set(current.revision);
      if (alive && mode && !current.temporaryIncognito) hideNotice = setTimeout(dismiss, 2000);
    } finally {
      saving.set(false);
    }
  };
  const hasAccounts = () => !!props.status?.accounts.length;
  const togglePrivacy = () => {
    if (!hasAccounts() || (props.status?.incognito && !main())) return props.tools.profile();
    void save(props.status?.incognito ? "off" : "temporary");
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end",
        paddingRight: props.search ? 8 : 21, paddingVertical: 10, gap: props.search ? 2 : 5 }}>
        {props.search && <ShellActions search={props.search} messages={props.tools.messages} />}
        <Button accessibilityLabel="评论记录" tooltip={<Hint label="评论记录" />}
          onPress={() => main() ? props.open("savedReplies") : props.tools.profile()}
          hoverStyle={hover()} focusVisibleStyle={hover()} style={toolStyle}>
          <LineIcon size={22} stroke={color.onSurfaceVariant} path="M3 3H21V17H7L3 21Z M7 7H17 M7 10H17 M7 13H17" />
        </Button>
        <Button accessibilityLabel={props.status?.incognito ? "退出无痕" : "进入无痕模式"} disabled={saving()}
          tooltip={<Hint label={props.status?.incognito ? "退出无痕模式" : "进入无痕模式"} />} onPress={togglePrivacy}
          hoverStyle={hover()} focusVisibleStyle={hover()} style={toolStyle}>
          <HomeIcon name={props.status?.incognito ? "incognito" : "incognitoOff"} stroke={color.onSurfaceVariant} />
        </Button>
        <Button accessibilityLabel="切换账号" tooltip={<Hint label="切换账号" />} disabled={saving()}
          onPress={() => hasAccounts() ? switching.set(props.status!.revision) : props.tools.profile()} hoverStyle={hover()} focusVisibleStyle={hover()} style={toolStyle}>
          <HomeIcon name="switchAccount" stroke={color.onSurfaceVariant} />
        </Button>
        <Button accessibilityLabel={themeLabel()} tooltip={<Hint label={themeLabel()} />} disabled={saving() || !props.status}
          onPress={() => void save()} hoverStyle={hover()} focusVisibleStyle={hover()} style={toolStyle}>
          <LineIcon size={22} stroke={color.onSurfaceVariant} path={themePaths[themeMode()]} />
        </Button>
        <Button accessibilityLabel="设置" tooltip={<Hint label="设置" />} onPress={props.tools.settings}
          hoverStyle={hover()} focusVisibleStyle={hover()} style={toolStyle}><HomeIcon name="settings" stroke={color.onSurfaceVariant} /></Button>
      </View>
      {themeFailed() === props.status?.revision && <Action label="主题保存失败，点击重试" run={() => void save()} />}
      <Each of={[main() ? props.status!.roleRevisions[0] : null]} key={(revision) => revision ?? "guest"}>
        {(revision) => <DashboardBody menu={props} revision={revision()}>
          {hasAccounts() && <View style={{ marginHorizontal: 16, marginTop: 10, borderTopWidth: 1, borderColor: color.divider, paddingTop: 8 }}>
            {switching() === props.status!.revision && <AccountSwitch original={props.status!} close={() => switching.set(null)}
              registerBack={props.registerBack} onChange={props.onChange} />}
            <Button accessibilityLabel="账号与备份" testID="profile-open" onPress={props.tools.profile}
              hoverStyle={hover()} focusVisibleStyle={hover()}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 12 }}>
              <HomeIcon name="mine" />
              <Text style={{ flex: 1, color: color.text, fontSize: 15 }}>账号与备份</Text>
              <Text style={{ color: color.secondary, fontSize: 18 }}>›</Text>
            </Button>
          </View>}
        </DashboardBody>}
      </Each>
      {(notice() === props.status?.revision || privacyFailed() === props.status?.revision) &&
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: color.secondaryContainer,
          paddingVertical: 15, paddingHorizontal: 20, gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <HomeIcon name={props.status?.incognito ? "incognito" : "incognitoOff"} stroke={color.onSecondaryContainer} />
            <Text style={{ color: color.onSecondaryContainer, fontSize: 16, fontWeight: "500" }}>
              {props.status?.incognito ? (props.status.temporaryIncognito ? "临时无痕" : "永久无痕") :
                privacyFailed() === props.status?.revision ? "无痕模式未开启" : "已退出无痕模式"}
            </Text>
          </View>
          {privacyFailed() === props.status?.revision && <Text style={{ color: color.error }}>无痕模式切换失败，请重试</Text>}
          {props.status?.temporaryIncognito && <>
            <Text style={{ color: color.onSecondaryContainer, fontSize: 12, lineHeight: 18 }}>
              {"搜索不携带身份信息\n不产生查询或播放记录\n点赞等其它操作不受影响\n播放进度信息跟随视频取流\n上次观看分p信息跟随主账号"}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-evenly" }}>
              <Action quiet label="保存为永久" disabled={saving()} run={() => void save("permanent")} />
              <Action quiet label="仅本次（默认）" disabled={saving()} run={dismiss} />
            </View>
          </>}
        </View>}
    </View>
  );
}
