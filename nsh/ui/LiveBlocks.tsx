import { cleanup, host, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color, Tab } from "./Controls";
import { LibraryTool } from "./LibraryRow";

type User = { uid: string; name: string };
type Rules = { keywords: string[]; users: User[] };
type Receipt = { state: "saved"; user?: User } | { state: "unknown" } | { state: "rejected"; message: string };

export function createLiveBlocks(room: string, roleRevision?: number) {
  const rules = signal<Rules>({ keywords: [], users: [] });
  const ready = signal(roleRevision === undefined);
  const busy = signal(false);
  const notice = signal("");
  const users = signal(false);
  const draft = signal("");
  const selected = signal("");
  let alive = true;
  cleanup(() => { alive = false; });

  async function refresh(message = "") {
    if (!alive || busy() || roleRevision === undefined) return;
    selected.set("");
    busy.set(true);
    ready.set(false);
    notice.set(message);
    try {
      const result = await host.call<Rules>("vod.query", { action: "liveBlockRules", room, roleRevision });
      if (!alive) return;
      rules.set(result);
      ready.set(true);
    } catch {
      if (alive) notice.set(message + "屏蔽规则读取失败，请刷新规则");
    } finally {
      if (alive) busy.set(false);
    }
  }

  async function save() {
    if (!alive || !ready() || busy() || roleRevision === undefined) return;
    const remove = !!selected();
    const user = users();
    const input = draft().trim();
    const value = selected() || (user ? input.replace(/^0+/, "") : input);
    const before = rules();
    if (!value || (user && !/^[1-9][0-9]*$/.test(value))) {
      notice.set("请输入有效的屏蔽内容");
      return;
    }
    const exists = user ? before.users.some(item => item.uid === value) : before.keywords.includes(value);
    if (exists !== remove) {
      notice.set("该规则已存在");
      return;
    }
    busy.set(true);
    notice.set("");
    selected.set("");
    let result: Receipt;
    try {
      const rule = user ? { user: value } : { keyword: value };
      result = await host.call<Receipt>("vod.query", { action: "changeLiveBlock", room, roleRevision, rule, remove });
    } catch {
      result = { state: "unknown" };
    }
    if (!alive) return;
    busy.set(false);
    if (result.state === "rejected") {
      notice.set(result.message);
      return;
    }
    if (result.state === "unknown" || (user && !remove && result.user?.uid !== value)) {
      await refresh("操作结果不明，请核对列表。");
      return;
    }
    if (user) {
      rules.set({ ...before, users: remove ? before.users.filter(item => item.uid !== value) : [result.user!, ...before.users] });
    } else {
      rules.set({ ...before, keywords: remove ? before.keywords.filter(item => item !== value) : [value, ...before.keywords] });
    }
    if (!remove) draft.set("");
  }

  void refresh();
  return { busy, ready, notice, users, draft, selected, save, refresh,
    rows: () => users() ? rules().users.map(item => ({ value: item.uid, label: item.name + " · " + item.uid }))
      : rules().keywords.map(value => ({ value, label: value })),
    blocked: (message: string, uid?: string | null) => !ready() || rules().users.some(item => item.uid === uid)
      || rules().keywords.some(keyword => message.includes(keyword)),
  };
}

export function LiveBlocks(props: { session: ReturnType<typeof createLiveBlocks> }) {
  const { busy, ready, notice, users, draft, selected, save, refresh, rows } = props.session;
  const expanded = signal(false);
  const locked = () => busy() || !!selected();
  function choose(value: boolean) {
    if (value === users()) return;
    users.set(value);
    draft.set("");
    notice.set("");
  }
  return <View style={{ gap: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Action label="弹幕屏蔽" selected={expanded()} run={() => {
        selected.set("");
        expanded.set(!expanded());
      }} />
      {busy() && <Text style={{ flex: 1, color: color.secondary }}>正在同步规则…</Text>}
      {(expanded() || !ready()) && <LibraryTool name="refresh" label="刷新屏蔽规则" disabled={locked()} run={() => void refresh()} />}
    </View>
    {!!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
    {expanded() && ready() && <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Tab label="关键词" selected={!users()} disabled={locked()} run={() => choose(false)} />
        <Tab label="用户" selected={users()} disabled={locked()} run={() => choose(true)} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Input accessibilityLabel="直播屏蔽内容" placeholder={users() ? "用户 UID" : "屏蔽关键词"} value={draft()}
          onChange={({ value }) => { if (!locked()) draft.set(value); }}
          style={{ flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 12, borderRadius: 18,
            color: color.text, backgroundColor: color.divider, placeholderColor: color.secondary }} />
        <Action label="添加规则" primary disabled={locked() || !draft().trim()} run={() => void save()} />
      </View>
      {!rows().length && <Text style={{ color: color.secondary }}>暂无屏蔽规则</Text>}
      <Each of={rows()}>{row => <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ flex: 1, minWidth: 0, color: color.text, numberOfLines: 2 }}>{row().label}</Text>
        {selected() === row().value ? <View style={{ flexDirection: "row", gap: 4 }}>
          <Action label="取消" run={() => selected.set("")} />
          <Action label="确认删除" run={() => void save()} />
        </View> : <Action label="删除" accessibilityLabel={"删除规则 " + row().value} disabled={locked()}
          run={() => selected.set(row().value)} />}
      </View>}</Each>
    </View>}
  </View>;
}
