import { cleanup, host, Scroll, signal, Text, View } from "nsh";
import { AccountLogin } from "./AccountLogin";
import { Action, color, Loading, showScrollbars } from "./Controls";
import type { DanmakuOptions } from "./Danmaku";
import type { ControlPreferences } from "./PlayerSettings";

export type Preferences = Partial<DanmakuOptions> & ControlPreferences & {
  themeMode?: number | null;
  tabBarSort?: number[] | null;
  navBarSort?: number[] | null;
  defaultHomePage?: number | null;
  followOrderType?: number | null;
  directExitOnBack?: boolean | null;
  useSideBar?: boolean | null;
  optTabletNav?: boolean | null;
  enableMYBar?: boolean | null;
  floatingNavBar?: boolean | null;
  displayMode?: string | null;
  dynamicColor?: boolean | null;
  customColor?: number | null;
  customThemeSlot?: number | null;
  isPureBlackTheme?: boolean | null;
  recommendCardWidth?: number | null;
  smallCardWidth?: number | null;
  showHotRcmd?: boolean | null;
  autoplay: boolean | null;
  resumePart: boolean | null;
  speed: number | null;
  playRepeat: number | null;
  cacheVideoFit: number | null;
  filterBlockedAuthors: boolean | null;
  hideInvalidSubscriptionVideos: boolean | null;
  checkCooperativeAuthors: boolean | null;
  recordSearchHistory: boolean | null;
  saveReply?: boolean | null;
  searchSuggestion: boolean | null;
  enableHotKey?: boolean | null;
  enableSearchRcmd?: boolean | null;
};
export type AccountStatus = {
  revision: number;
  incognito?: boolean;
  temporaryIncognito?: boolean;
  accounts: string[];
  roles: Array<string | null>;
  roleRevisions: number[];
  preferences: Preferences;
};

type Kind = "accounts" | "settings";
type Inspection =
  | { alreadyImported: true }
  | { id: number; summary: { imported: number; skipped: number; assigned: number; searchSuggestion?: boolean; recordSearchHistory?: boolean } };

export const roles = [
  { name: "main", label: "主账号" },
  { name: "heartbeat", label: "记录观看" },
  { name: "recommend", label: "推荐" },
  { name: "video", label: "视频取流" },
];

export const profileStatus = () => host.call<AccountStatus>("profile.command", { action: "status" });

export function Profile(props: {
  onChange: (status: AccountStatus) => void;
  registerBack: (handler?: () => boolean) => void;
}) {
  const status = signal<AccountStatus | null>(null);
  const busy = signal(false);
  const message = signal("");
  const loginStatus = signal("");
  const roleIndex = signal<number | null>(null);
  const remove = signal<string | null>(null);
  const login = signal<{ uid?: string } | null>(null);
  const pending = signal<{ kind: Kind; inspection: Extract<Inspection, { id: number }> } | null>(null);
  let alive = true;

  const discard = (id: number) => {
    void host.call("profile.command", { action: "discard", id }).catch(() => {});
  };
  const cancelImport = () => {
    const draft = pending();
    if (draft) discard(draft.inspection.id);
    pending.set(null);
  };
  let savingLogin = false;
  props.registerBack(() => {
    if (savingLogin) return true;
    if (login()) login.set(null);
    else if (pending() && !busy()) cancelImport();
    else if (remove() && !busy()) remove.set(null);
    else if (roleIndex() !== null && !busy()) roleIndex.set(null);
    else return false;
    return true;
  });
  cleanup(() => {
    props.registerBack();
    alive = false;
    const draft = pending();
    if (draft) discard(draft.inspection.id);
  });

  const update = (next: AccountStatus) => {
    props.onChange(next);
    if (!alive) return;
    if (status()?.roleRevisions[0] !== next.roleRevisions[0]) loginStatus.set("");
    status.set(next);
  };
  const run = async (task: () => Promise<void>) => {
    if (busy()) return;
    busy.set(true);
    message.set("");
    try {
      await task();
    } catch (error) {
      if (alive) message.set(error instanceof Error ? error.message : "操作失败，请重试");
    } finally {
      if (alive) busy.set(false);
    }
  };
  const checkLogin = () => run(async () => {
    const current = status();
    if (!current?.roles[0]) return;
    loginStatus.set("正在核对主账号…");
    try {
      const active = await host.call<boolean>("vod.query", {
        action: "mainLogin", roleRevision: current.roleRevisions[0],
      });
      if (alive) loginStatus.set(active ? "主账号登录有效" : "主账号登录已失效，请在本机账号中更新凭据。");
    } catch (error) {
      if (alive) loginStatus.set(error instanceof Error ? error.message : "未能确认登录状态，请重试");
    }
  });
  const refresh = () => run(async () => update(await profileStatus()));
  const locked = () => busy() || !!pending() || !!remove();
  const startLogin = (target: { uid?: string }) => {
    roleIndex.set(null);
    message.set("");
    login.set(target);
  };
  const pick = (kind: Kind) => run(async () => {
    roleIndex.set(null);
    const result = await host.call<Inspection | null>("profile.import", kind, { timeout: 0 });
    if (!result) return;
    if (!alive) {
      if ("id" in result) discard(result.id);
      return;
    }
    if ("alreadyImported" in result) {
      pending.set(null);
      message.set("这份备份已导入");
    } else {
      pending.set({ kind, inspection: result });
    }
  });
  const save = (kind: Kind) => run(async () => {
    const result = await host.call<{ saved: true } | null>("profile.export", kind, { timeout: 0 });
    if (alive && result?.saved) message.set("备份已保存");
  });
  const commit = () => {
    const draft = pending();
    if (!draft) return;
    void run(async () => {
      update(await host.call<AccountStatus>("profile.command", {
        action: "commit", id: draft.inspection.id,
      }));
      if (!alive) return;
      pending.set(null);
      message.set(draft.kind === "accounts" && !status()?.roles[0]
        ? "账号已导入，请在本机账号中选择主账号。"
        : "备份已导入");
    });
  };
  const assign = (index: number, uid: string | null) => {
    const current = status();
    if (!current) return;
    void run(async () => {
      update(await host.call<AccountStatus>("profile.command", {
        action: "assign", revision: current.revision, role: roles[index].name, uid,
      }));
      if (alive) roleIndex.set(null);
    });
  };
  const removeAccount = () => {
    const current = status();
    const uid = remove();
    if (!current || !uid) return;
    void run(async () => {
      update(await host.call<AccountStatus>("profile.command", {
        action: "remove", revision: current.revision, uid,
      }));
      if (alive) remove.set(null);
    });
  };
  void refresh();

  return (
    <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} contentStyle={{ alignItems: "center", padding: 16 }}>
      <View style={{ width: "100%", maxWidth: 680, gap: 16 }}>
        {!!message() && <Text style={{ color: color.accent, fontSize: 14 }}>{message()}</Text>}
        {login() ? (
          <AccountLogin uid={login()?.uid} onSaving={(value) => { savingLogin = value; }}
            onClose={() => login.set(null)} onSave={(next) => {
            update(next);
            if (!alive) return;
            login.set(null);
            message.set("账号已保存");
          }} />
        ) : status() ? (
          <>
            <View style={{ gap: 10, padding: 14, borderRadius: 20, backgroundColor: color.surface }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <Text style={{ flexGrow: 1, color: color.text, fontSize: 17, fontWeight: "700" }}>本机账号</Text>
                <Action label="扫码登录" primary disabled={locked()} run={() => startLogin({})} />
              </View>
              {!status()?.accounts.length && (
                <Text style={{ color: color.secondary, fontSize: 14, lineHeight: 21 }}>
                  暂无本机账号。扫码登录或导入账号备份后，可在下方分配用途。
                </Text>
              )}
              {!!status()?.accounts.length && !status()?.roles[0] && (
                <Text style={{ color: color.secondary, fontSize: 14, lineHeight: 21 }}>
                  账号已保存，尚未设置主账号。设置后才能查看关注动态、消息和收藏。
                </Text>
              )}
              <Each of={status()?.accounts ?? []}>
                {(uid) => (
                  <View style={{ gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: color.divider }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                      <View style={{ flexGrow: 1, gap: 4 }}>
                        <Text style={{ color: color.text, fontWeight: "600" }}>{`UID ${uid()}`}</Text>
                        <Text style={{ color: color.secondary, fontSize: 12 }}>
                          {roles.filter((_, i) => status()?.roles[i] === uid()).map((role) => role.label).join(" · ") || "未分配用途"}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                        {!status()?.roles[0] && (
                          <Action primary label="设为主账号" accessibilityLabel={`将 UID ${uid()} 设为主账号`}
                            disabled={locked()} run={() => assign(0, uid())} />
                        )}
                        <Action label="更新凭据" disabled={locked()} run={() => startLogin({ uid: uid() })} />
                        <Action label="移除" disabled={locked()} run={() => { roleIndex.set(null); remove.set(uid()); }} />
                      </View>
                    </View>
                    {remove() === uid() && (
                      <View style={{ gap: 8 }}>
                        <Text style={{ color: color.text }}>从本机移除账号 {uid()}？关联用途将改为匿名。</Text>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                          <Action label="确认移除" disabled={busy()} run={removeAccount} />
                          <Action label="取消" disabled={busy()} run={() => remove.set(null)} />
                        </View>
                      </View>
                    )}
                  </View>
                )}
              </Each>
            </View>
            <View style={{ gap: 10, padding: 14, borderRadius: 20, backgroundColor: color.surface }}>
              <Text style={{ color: color.text, fontSize: 17, fontWeight: "700" }}>账号用途</Text>
              <Text style={{ color: color.secondary, fontSize: 13 }}>可为不同用途选择同一账号，也可以单独设为匿名。</Text>
              {!!status()?.roles[0] && (
                <View style={{ gap: 6, alignItems: "flex-start" }}>
                  <Action label="检查主账号登录状态" disabled={locked()} run={() => void checkLogin()} />
                  {!!loginStatus() && <Text style={{ color: color.text }}>{loginStatus()}</Text>}
                </View>
              )}
              <Each of={roles}>
                {(role, index) => (
                  <View style={{ borderBottomWidth: 1, borderBottomColor: color.divider }}>
                    <View style={{ minHeight: 56, flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                      <Text style={{ color: color.text, flexGrow: 1 }}>{role().label}</Text>
                      <Action testID={`profile-role-${role().name}`}
                        label={status()?.roles[index()] ?? "匿名"}
                        accessibilityLabel={`${role().label}，${status()?.roles[index()] ?? "匿名"}`}
                        primary={roleIndex() === index()} disabled={locked()}
                        run={() => roleIndex.set(roleIndex() === index() ? null : index())} />
                    </View>
                    {roleIndex() === index() && (
                      <View style={{ gap: 6, paddingBottom: 8, flexDirection: "row", flexWrap: "wrap" }}>
                        <Action label="使用匿名" primary={!status()?.roles[index()]} disabled={busy()}
                          run={() => assign(index(), null)} />
                        <Each of={status()?.accounts ?? []}>
                          {(uid) => <Action label={`使用 ${uid()}`} primary={status()?.roles[index()] === uid()}
                            disabled={busy()} run={() => assign(index(), uid())} />}
                        </Each>
                      </View>
                    )}
                  </View>
                )}
              </Each>
            </View>
            <View style={{ gap: 10, padding: 14, borderRadius: 20, backgroundColor: color.surface }}>
              <Text style={{ color: color.text, fontSize: 17, fontWeight: "700" }}>备份</Text>
              <Text style={{ color: color.secondary, fontSize: 13, lineHeight: 19 }}>
                账号备份包含登录凭据，请妥善保管，不要分享给他人。
              </Text>
              {!pending() && (["accounts", "settings"] as const).map((kind) => {
                const label = kind === "accounts" ? "账号" : "设置";
                return (
                  <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                    <Action label={`导入${label}`} testID={`profile-import-${kind}`} disabled={locked()} run={() => void pick(kind)} />
                    <Action label={`导出${label}`} testID={`profile-export-${kind}`} disabled={locked()} run={() => void save(kind)} />
                  </View>
                );
              })}
              {pending() && (() => {
                const draft = pending()!;
                const summary = draft.inspection.summary;
                return (
                  <View style={{ padding: 12, gap: 8, borderRadius: 14, backgroundColor: color.background }}>
                    <Text style={{ color: color.text }}>
                      {draft.kind === "accounts"
                        ? `导入 ${summary.imported} 个账号，应用 ${summary.assigned} 项用途`
                        : `导入 ${summary.imported} 项设置，跳过 ${summary.skipped} 项`}
                    </Text>
                    {summary.recordSearchHistory === true && (
                      <Text style={{ color: color.secondary }}>将开启本机搜索记录。</Text>
                    )}
                    {summary.searchSuggestion === true && (
                      <Text style={{ color: color.secondary }}>将开启在线搜索联想，输入时会向哔哩哔哩发送普通关键词。</Text>
                    )}
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      <Action label="确认导入" testID="profile-confirm-import" primary disabled={busy()} run={commit} />
                      <Action label="取消" disabled={busy()} run={cancelImport} />
                    </View>
                  </View>
                );
              })()}
            </View>
          </>
        ) : !busy() && <Action label="重试" run={() => void refresh()} />}
        {busy() && <Loading label="正在处理…" />}
      </View>
    </Scroll>
  );
}
