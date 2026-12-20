import { cleanup, host, Scroll, signal, Text, View } from "nsh";
import { AccountLogin } from "./AccountLogin";
import { Action, color } from "./Controls";

export type Preferences = {
  autoplay: boolean | null;
  resumePart: boolean | null;
  speed: number | null;
  filterBlockedAuthors: boolean | null;
  checkCooperativeAuthors: boolean | null;
  recordSearchHistory: boolean | null;
  searchSuggestion: boolean | null;
};
export type AccountStatus = {
  revision: number;
  accounts: string[];
  roles: Array<string | null>;
  roleRevisions: number[];
  preferences: Preferences;
};

type Kind = "accounts" | "settings";
type Inspection =
  | { alreadyImported: true }
  | { id: number; summary: { imported: number; skipped: number; assigned: number; searchSuggestion?: boolean; recordSearchHistory?: boolean } };

const roles = [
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
  const refresh = () => run(async () => update(await profileStatus()));
  const pick = (kind: Kind) => run(async () => {
    let result: Inspection | null;
    try {
      result = await host.call<Inspection | null>("profile.import", kind, { timeout: 0 });
    } catch (error) {
      if (alive) {
        const draft = pending();
        if (draft) discard(draft.inspection.id);
        pending.set(null);
      }
      throw error;
    }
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
      message.set("备份已导入");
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
    <Scroll style={{ flex: 1 }} contentStyle={{ alignItems: "center", padding: 16 }}>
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
            <View style={{ gap: 8 }}>
              <Text style={{ color: color.text, fontSize: 18, fontWeight: "700" }}>账号用途</Text>
              <Each of={roles}>
                {(role, index) => (
                  <View style={{ borderBottomWidth: 1, borderBottomColor: color.divider }}>
                    <View style={{ minHeight: 56, flexDirection: "row", gap: 8, alignItems: "center" }}>
                      <Text style={{ color: color.text, flex: 1, minWidth: 0 }}>{role().label}</Text>
                      <Action testID={`profile-role-${role().name}`}
                        label={status()?.roles[index()] ?? "匿名"}
                        accessibilityLabel={`${role().label}，${status()?.roles[index()] ?? "匿名"}`}
                        primary={roleIndex() === index()} disabled={busy()}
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
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <Text style={{ color: color.text, fontSize: 18, fontWeight: "700" }}>本机账号</Text>
                <Action label="扫码登录" primary disabled={busy()} run={() => login.set({})} />
              </View>
              <Each of={status()?.accounts ?? []}>
                {(uid) => (
                  <View style={{ gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: color.divider }}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                      <Text style={{ color: color.text, flexGrow: 1 }}>{`UID ${uid()}`}</Text>
                      <View style={{ flexDirection: "row", gap: 8 }}>
                        <Action label="更新凭据" disabled={busy()} run={() => login.set({ uid: uid() })} />
                        <Action label="移除" disabled={busy()} run={() => remove.set(uid())} />
                      </View>
                    </View>
                    {remove() === uid() && (
                      <View style={{ gap: 8 }}>
                        <Text style={{ color: color.text }}>从本机移除账号 {uid()}？</Text>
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
            <View style={{ gap: 10 }}>
              <Text style={{ color: color.text, fontSize: 18, fontWeight: "700" }}>备份</Text>
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <Action label="导入账号" testID="profile-import-accounts" disabled={busy()} run={() => void pick("accounts")} />
                <Action label="导出账号" testID="profile-export-accounts" disabled={busy()} run={() => void save("accounts")} />
                <Action label="导入设置" testID="profile-import-settings" disabled={busy()} run={() => void pick("settings")} />
                <Action label="导出设置" testID="profile-export-settings" disabled={busy()} run={() => void save("settings")} />
              </View>
              {pending() && (() => {
                const draft = pending()!;
                const summary = draft.inspection.summary;
                return (
                  <View style={{ padding: 12, gap: 8, backgroundColor: color.surface }}>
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
        {busy() && <Text style={{ color: color.secondary }}>正在处理…</Text>}
      </View>
    </Scroll>
  );
}
