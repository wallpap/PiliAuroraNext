import { cleanup, effect, host, Image, List, signal, Text, untracked, View } from "nsh";
import { Button } from "nsh/base";
import { SymbolIcon } from "./HomeIcon";
import { icon } from "./IconSource";
import { Action, color, Loading, showScrollbars } from "./Controls";
import { badge, DirectMessages, messageTime } from "./DirectMessages";
import { createDirectMessages, createMessageCursor, messageViewport } from "./DirectSession";
import { paginationActive } from "./FilteredList";
import { LikeDetail, type LikeCard } from "./LikeDetail";
import { createFollowingSession, Following } from "./Following";

const categories = { reply: "回复我的", at: "@我的", like: "收到的赞", system: "系统通知" };
type Category = keyof typeof categories;
const symbols = {
  reply: icon("M3 4H21V17H9L4 21V17H3Z M7 9H17 M7 13H13", "accent"),
  at: icon("M16 12a4 4 0 1 1-8 0a4 4 0 1 1 8 0 M16 8V14Q16 18 20 15Q23 11 19 6A9 9 0 1 0 16 20", "accent"),
  like: icon("M12 21L4 13C-2 6 7 0 12 7C17 0 26 6 20 13Z", "accent"),
  system: icon("M4 17Q6 14 6 10A6 6 0 0 1 18 10Q18 14 20 17Z M10 20Q12 22 14 20 M12 3V2", "accent"),
};
type Counts = Partial<Record<Category, number | null>>;
type Cursor = { id: string; time?: string };
type Notice = {
  id: string; title: string; body: string; avatar?: string; quote?: string; video?: string;
  likeCard?: Pick<LikeCard, "id" | "count"> | null;
  latest?: boolean; timestamp?: number; date?: string;
};
type Page = { items: Notice[]; cursor: Cursor | null; ack: string | null };

export function createInbox(revision: number, followingChanged: () => void) {
  const fans = signal<ReturnType<typeof createFollowingSession<"fans">> | null>(null);
  const closeFans = () => { fans()?.dispose(); fans.set(null); };
  const counts = signal<Counts>({});
  const error = signal("");
  const pending = signal(false);
  const request = <Result,>(data: Record<string, unknown>) =>
    host.call<Result>("vod.query", { action: "messages", roleRevision: revision, request: data },
      data.kind === "sendImage" ? { timeout: 90000 } : undefined);
  const direct = createDirectMessages(request);
  const selected = signal<Category | null>(null);
  const like = signal<LikeCard | null>(null);
  let alive = true;
  const changes: Counts = {};
  let lastCheck = 0;
  const refresh = async () => {
    if (pending() || !alive) return;
    lastCheck = Date.now();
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
    request, counts, pending, error, refresh, direct, selected, like,
    fans, closeFans,
    openFans() {
      if (alive && !fans()) fans.set(createFollowingSession("fans", revision, undefined, { newest: true, changed: followingChanged }));
    },
    nextCheck: () => Math.max(0, lastCheck + 5 * 60_000 - Date.now()),
    title() {
      if (fans()) return "新增粉丝";
      if (like()) return "点赞详情";
      const category = selected();
      if (category) return badge(categories[category], counts()[category]);
      if (direct.management.contact()) return "私信设置";
      const contact = direct.selected();
      return contact ? contact.name || `UID ${contact.peer}` : "消息";
    },
    refreshAll() {
      if (pending() || direct.list.loading()) return;
      void direct.list.load(true);
      void refresh();
    },
    back() {
      if (fans()) {
        if (!fans()!.back()) closeFans();
        return true;
      }
      if (like()) {
        like.set(null);
        return true;
      }
      if (direct.back()) return true;
      if (!selected()) return false;
      selected.set(null);
      return true;
    },
    total: () => Object.values(counts()).reduce<number>((sum, count) => sum + (count ?? 0), direct.unread() ?? 0),
    read(category: Category) {
      if (!alive) return;
      changes[category] = (changes[category] ?? 0) + 1;
      counts.set({ ...counts(), [category]: 0 });
    },
    dispose() { alive = false; closeFans(); direct.dispose(); },
  };
}

export type Inbox = ReturnType<typeof createInbox>;

function NoticeBody(props: { item: Notice; category: Category }) {
  return (
    <View style={{ width: "100%", flexDirection: "row", gap: 10, paddingVertical: 14, paddingHorizontal: 6,
      borderBottomWidth: 1, borderBottomColor: color.divider }}>
      {props.item.avatar ? <Image src={props.item.avatar} style={{ width: 42, height: 42, borderRadius: 21 }} />
        : <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: color.surface,
          alignItems: "center", justifyContent: "center" }}>
          <SymbolIcon source={symbols[props.category]} size={22} />
        </View>}
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <Text style={{ fontSize: 15, fontWeight: "600", color: color.text, lineHeight: 22 }}>
          {`${props.item.latest ? "最新 · " : ""}${props.item.title}`}
        </Text>
        <Text style={{ fontSize: 12, color: color.secondary }}>{props.item.date ?? messageTime(props.item.timestamp)}</Text>
        {!!props.item.body && <Text style={{ color: color.text, fontSize: 15, lineHeight: 23 }}>{props.item.body}</Text>}
        {!!props.item.quote && <View style={{ padding: 10, backgroundColor: color.surface, borderRadius: 8 }}>
          <Text style={{ color: color.secondary, fontSize: 14, lineHeight: 21 }}>{props.item.quote}</Text>
        </View>}
        {(!!props.item.likeCard || !!props.item.video) && <Text style={{ color: color.accent, fontSize: 13 }}>
          {props.item.likeCard ? "查看点赞详情 ›" : "查看视频 ›"}
        </Text>}
      </View>
    </View>
  );
}

function Notifications(props: { inbox: Inbox; category: Category; openVideo: (video: string) => void; visible: () => boolean }) {
  const { inbox, category } = props;
  const items = signal<Notice[]>([]);
  const { cursor, failure, commit } = createMessageCursor<Cursor>(value => `${value.id}:${value.time}`);
  const loading = signal(false);
  const refreshing = signal(false);
  const retryAck = signal<string | null>(null);
  const pendingRead = signal<Page | null>(null);
  const acknowledging = signal(false);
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
  effect(() => {
    const page = pendingRead();
    if (!page || !props.visible() || !paginationActive()) return;
    pendingRead.set(null);
    if (category !== "system") untracked(() => inbox.read(category));
    else if (page.ack) untracked(() => void acknowledge(page.ack!));
  });
  const load = async (first: boolean) => {
    if (!alive || loading() || (first ? acknowledging() : !cursor())) return;
    refreshing.set(first && !!items().length);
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
      commit(first, page.cursor, fresh.length > 0);
      if (first) pendingRead.set(page);
    } catch (error) {
      if (alive) failure.set({ message: error instanceof Error ? error.message : "加载消息失败", first });
    } finally {
      if (alive) {
        loading.set(false);
        refreshing.set(false);
      }
    }
  };
  void load(true);
  const onViewableItemsChange = messageViewport(items, { cursor, loading, failure, load }, props.visible);
  return (
    <View accessibilityElementsHidden={!!inbox.like()}
      style={{ flex: 1, flexDirection: "column", gap: 8, display: inbox.like() ? "none" : "flex" }}>
      <List scrollbar={showScrollbars} testID="notices" each={items()} keyExtractor={(notice) => notice.id} estimatedItemSize={124} style={{ flex: 1 }}
        refreshing={refreshing()} onRefresh={() => void load(true)}
        onViewableItemsChange={onViewableItemsChange}
        header={<View style={{ alignItems: "flex-end" }}>
          <Action quiet compact label="刷新" disabled={loading() || acknowledging()} run={() => void load(true)} />
        </View>}>
        {(notice) => notice().likeCard || notice().video ? (
          <Button accessibilityLabel={notice().likeCard ? "查看点赞详情" : "查看视频"} accessibilityHint={notice().title}
            onPress={() => {
              const { likeCard, body, video } = notice();
              if (likeCard) inbox.like.set({ ...likeCard, body, video });
              else if (video) props.openVideo(video);
            }}
            style={{ width: "100%", borderRadius: 10 }} hoverStyle={{ backgroundColor: color.surface }}
            focusVisibleStyle={{ backgroundColor: color.divider }}>
            <NoticeBody item={notice()} category={category} />
          </Button>
        ) : <NoticeBody item={notice()} category={category} />}
      </List>
      {retryAck() && <Action label="已读确认失败，重试确认" disabled={acknowledging()}
        run={() => void acknowledge(retryAck()!)} />}
      {failure() ? (
        <>
          <Text style={{ color: color.text }}>{failure()!.message}</Text>
          <Action label="重试" run={() => void load(failure()!.first)} />
        </>
      ) : loading() ? <Loading label="正在加载消息…" />
        : !items().length && <Text style={{ color: color.secondary }}>暂无消息</Text>}
    </View>
  );
}

function Shortcuts(props: { inbox: Inbox }) {
  const { inbox } = props;
  return (
    <View style={{ width: "100%", gap: 6, paddingTop: 6 }}>
      <View style={{ flexDirection: "row" }}>
        {(Object.keys(categories) as Category[]).map((category) => (
          <Button accessibilityLabel={categories[category]} accessibilityHint={badge(categories[category], inbox.counts()[category])}
            onPress={() => { inbox.direct.selected.set(null); inbox.selected.set(category); }}
            style={{ flex: 1, minWidth: 0, alignItems: "center", paddingVertical: 8, gap: 7, borderRadius: 12 }}
            hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: color.surface,
              alignItems: "center", justifyContent: "center" }}>
              <SymbolIcon source={symbols[category]} size={24} />
              {!!inbox.counts()[category] && <Text style={{ position: "absolute", right: -9, top: -3,
                backgroundColor: color.accent, color: color.background, fontSize: 11, minWidth: 18,
                lineHeight: 18, paddingHorizontal: 4, textAlign: "center", borderRadius: 9 }}>
                {inbox.counts()[category]! > 99 ? "99+" : inbox.counts()[category]}
              </Text>}
            </View>
            <Text style={{ fontSize: 13, color: color.text }}>{category === "at" ? "@我" : categories[category]}</Text>
          </Button>
        ))}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 6 }}>
        <Text style={{ flex: 1, fontSize: 15, color: color.secondary }}>{badge("私信", inbox.direct.unread())}</Text>
        <Action quiet compact label="新增粉丝" run={inbox.openFans} />
        <Action quiet compact label="刷新会话" disabled={inbox.pending() || inbox.direct.list.loading()}
          run={inbox.refreshAll} />
      </View>
      {!!inbox.error() && <Text style={{ color: color.secondary }}>{inbox.error()}</Text>}
    </View>
  );
}

export function Messages(props: {
  preview: import("./Gallery").Preview; inbox: Inbox; openVideo: (video: string) => void;
  openCreator: (mid: string) => void; visible: () => boolean;
}) {
  const { inbox } = props;
  const selected = inbox.selected;
  cleanup(() => { inbox.closeFans(); inbox.like.set(null); selected.set(null); });
  return (
    <View style={{ flex: 1, flexDirection: "column", alignSelf: "center", width: "100%", maxWidth: inbox.direct.selected() ? 1160 : 752, paddingHorizontal: 12, paddingBottom: 8 }}>
      <Each of={inbox.fans() && props.visible() ? [inbox.fans()!] : []}>{session =>
        <Following session={session()} open={props.openCreator} />}
      </Each>
      <View accessibilityElementsHidden={!!selected() || !!inbox.fans()} style={{ flex: 1, flexDirection: "column", display: selected() || inbox.fans() ? "none" : "flex" }}>
        <DirectMessages preview={props.preview} direct={inbox.direct} refresh={inbox.refreshAll} refreshing={inbox.pending()}
          header={<Shortcuts inbox={inbox} />}
          openVideo={props.openVideo} visible={() => !selected() && !inbox.fans() && props.visible()} />
      </View>
      <Each of={selected() ? [selected()!] : []}>
        {(category) => <Notifications inbox={inbox} category={category()} openVideo={props.openVideo}
          visible={() => !inbox.like() && props.visible()} />}
      </Each>
      {inbox.like() && <LikeDetail card={inbox.like()!} request={inbox.request}
        visible={props.visible} openVideo={props.openVideo} openCreator={props.openCreator} />}
    </View>
  );
}
