import { cleanup, host, Image, List, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
import { badge, DirectMessages, messageTime } from "./DirectMessages";
import { createDirectMessages } from "./DirectSession";

const categories = { reply: "回复我的", at: "@我的", like: "收到的赞", system: "系统通知" };
type Category = keyof typeof categories;
type Counts = Partial<Record<Category, number | null>>;
type Cursor = { id: string; time?: string };
type Notice = {
  id: string; title: string; body: string; avatar?: string; quote?: string; video?: string;
  latest?: boolean; timestamp?: number; date?: string;
};
type Page = { items: Notice[]; cursor: Cursor | null; ack: string | null };

export function createInbox(revision: number) {
  const counts = signal<Counts>({});
  const error = signal("");
  const pending = signal(false);
  const request = <Result,>(data: Record<string, unknown>) =>
    host.call<Result>("vod.query", { action: "messages", roleRevision: revision, request: data });
  const direct = createDirectMessages(request);
  const selected = signal<Category | "direct" | null>(null);
  let alive = true;
  const changes: Counts = {};
  const refresh = async () => {
    if (pending() || !alive) return;
    const before = { ...changes };
    pending.set(true);
    try {
      const result = await request<Counts>({ kind: "unread" });
      if (!alive) return;
      const next = { ...counts() };
      for (const category of Object.keys(categories) as Category[]) {
        if (before[category] === changes[category]) next[category] = result[category];
      }
      counts.set(next);
      error.set("");
    } catch {
      if (alive) error.set("未读数更新失败");
    } finally {
      if (alive) {
        await direct.refreshUnread();
        if (alive) pending.set(false);
      }
    }
  };
  void refresh();
  return {
    request, counts, pending, error, refresh, direct, selected,
    total: () => Object.values(counts()).reduce<number>((sum, count) => sum + (count ?? 0), direct.unread() ?? 0),
    read(category: Category) {
      if (!alive) return;
      changes[category] = (changes[category] ?? 0) + 1;
      counts.set({ ...counts(), [category]: 0 });
    },
    dispose() { alive = false; direct.dispose(); },
  };
}

export type Inbox = ReturnType<typeof createInbox>;

function Notifications(props: { inbox: Inbox; category: Category; openVideo: (video: string) => void }) {
  const { inbox, category } = props;
  const items = signal<Notice[]>([]);
  const cursor = signal<Cursor | null>(null);
  const loading = signal(false);
  const failure = signal<{ message: string; first: boolean } | null>(null);
  const retryAck = signal<string | null>(null);
  const acknowledging = signal(false);
  const seen = new Set<string>();
  let alive = true;
  cleanup(() => { alive = false; });
  const acknowledge = async (position: string) => {
    if (acknowledging()) return;
    acknowledging.set(true);
    try {
      await inbox.request({ kind: "readSystem", cursor: position });
      inbox.read("system");
      if (alive) retryAck.set(null);
    } catch {
      if (alive) retryAck.set(position);
    } finally {
      if (alive) acknowledging.set(false);
    }
  };
  const load = async (first: boolean) => {
    if (loading() || (!first && !cursor())) return;
    loading.set(true);
    failure.set(null);
    try {
      const page = await inbox.request<Page>({ kind: "notifications", category, cursor: first ? null : cursor() });
      if (!alive) return;
      const previous = first ? [] : items();
      const ids = new Set(previous.map((item) => item.id));
      const fresh = page.items.filter((item) => {
        if (ids.has(item.id)) return false;
        ids.add(item.id);
        return true;
      });
      items.set([...previous, ...fresh]);
      if (first) seen.clear();
      const key = `${page.cursor?.id}:${page.cursor?.time}`;
      cursor.set(seen.has(key) ? null : page.cursor);
      seen.add(key);
      if (first && category !== "system") inbox.read(category);
      if (first && category === "system" && page.ack) void acknowledge(page.ack);
    } catch (error) {
      if (alive) failure.set({ message: error instanceof Error ? error.message : "加载消息失败", first });
    } finally {
      if (alive) loading.set(false);
    }
  };
  void load(true);
  return (
    <View style={{ flex: 1, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, color: color.text, fontSize: 17 }}>{categories[category]}</Text>
        <Action label="刷新" disabled={loading() || acknowledging()} run={() => void load(true)} />
      </View>
      <List testID="notices" each={items()} keyExtractor={(notice) => notice.id} estimatedItemSize={112} style={{ flex: 1 }}>
        {(notice) => (
          <View style={{ width: "100%", paddingVertical: 12, gap: 6, borderBottomWidth: 1, borderBottomColor: color.divider }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {notice().avatar && <Image src={notice().avatar!} style={{ width: 32, height: 32, borderRadius: 16 }} />}
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text style={{ color: color.accent, fontSize: 15 }}>{`${notice().latest ? "最新 · " : ""}${notice().title}`}</Text>
                <Text style={{ color: color.secondary, fontSize: 12 }}>{notice().date ?? messageTime(notice().timestamp)}</Text>
              </View>
            </View>
            {!!notice().body && <Text style={{ color: color.text, fontSize: 15 }}>{notice().body}</Text>}
            {!!notice().quote && <Text style={{ color: color.secondary }}>{`「${notice().quote}」`}</Text>}
            {notice().video && <Action label="查看视频" run={() => props.openVideo(notice().video!)} />}
          </View>
        )}
      </List>
      {retryAck() && <Action label="已读确认失败，重试确认" disabled={acknowledging()}
        run={() => void acknowledge(retryAck()!)} />}
      {failure() ? (
        <>
          <Text style={{ color: color.text }}>{failure()!.message}</Text>
          <Action label="重试" run={() => void load(failure()!.first)} />
        </>
      ) : loading() ? <Text style={{ color: color.secondary }}>正在加载消息…</Text>
        : cursor() ? <Action label="加载更多" run={() => void load(false)} />
        : !items().length && <Text style={{ color: color.secondary }}>暂无消息</Text>}
    </View>
  );
}

export function Messages(props: { inbox: Inbox; openVideo: (video: string) => void; visible: () => boolean }) {
  const inbox = props.inbox;
  const selected = inbox.selected;
  cleanup(() => selected.set(null));
  return (
    <View style={{ flex: 1, alignSelf: "center", width: "100%", maxWidth: 752, padding: 16, gap: 10 }}>
      {!inbox.direct.selected() && !inbox.direct.management.contact() && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Action label={badge("私信", inbox.direct.unread())} accessibilityLabel="私信"
          primary={selected() === "direct"} run={() => selected.set("direct")} />
        {(Object.keys(categories) as Category[]).map((category) => (
          <Action label={badge(categories[category], inbox.counts()[category])} accessibilityLabel={categories[category]}
            primary={selected() === category} run={() => selected.set(category)} />
        ))}
      </View>}
      {selected() === "direct" && <DirectMessages direct={inbox.direct} openVideo={props.openVideo} visible={props.visible} />}
      <Each of={selected() && selected() !== "direct" ? [selected() as Category] : []}>
        {(category) => <Notifications inbox={inbox} category={category()} openVideo={props.openVideo} />}
      </Each>
      {!selected() && (
        <>
          <Text style={{ color: color.secondary }}>{inbox.error() || "选择分类查看消息"}</Text>
          <Action label="刷新未读数" disabled={inbox.pending()} run={() => void inbox.refresh()} />
        </>
      )}
    </View>
  );
}
