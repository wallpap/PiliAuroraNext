import { cleanup, host, List, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color } from "./Controls";

type Comment = { id: string; author: string; message: string; likes: number; replies: number; pinned: boolean };
type Page = { items: Comment[]; count: number | null; offset: string | null; hasMore: boolean };
type Published = { state: "published"; item: Comment | null } | { state: "unknown" };
const errorText = (failure: unknown) => failure instanceof Error ? failure.message : "请求失败，请重试";

function CommentRow(props: { item: Comment; openThread?: () => void; disabled?: boolean }) {
  return (
    <View style={{ paddingVertical: 12, gap: 5, borderBottomWidth: 1, borderBottomColor: color.divider }}>
      <Text style={{ color: color.secondary, fontWeight: "600", fontSize: 13 }}>
        {props.item.pinned ? `置顶 · ${props.item.author}` : props.item.author}
      </Text>
      <Text style={{ color: color.text, fontSize: 15 }}>{props.item.message}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        {!!props.item.likes && <Text style={{ color: color.secondary, fontSize: 12 }}>{`${props.item.likes} 赞`}</Text>}
        {props.openThread && (
          <Action label={props.item.replies ? `${props.item.replies} 条回复` : "回复"} run={props.openThread} disabled={props.disabled} />
        )}
      </View>
    </View>
  );
}

export function Comments(props: { aid: string; revision?: number; visible: boolean }) {
  const items = signal<Comment[]>([]);
  const count = signal<number | null>(null);
  const hot = signal(true);
  const root = signal<Comment | null>(null);
  const draft = signal("");
  const loading = signal(false);
  const sending = signal(false);
  const more = signal(false);
  const error = signal("");
  const feedback = signal("");
  const pending = signal(false);
  const drafts = new Map<string, string>();
  const pendingTargets = new Set<string>();
  let page = 1;
  let offset = "";
  let generation = 0;
  const target = () => root()?.id ?? "";
  cleanup(() => { ++generation; });

  const load = async (reset = false, verify = false) => {
    if (sending() || (!reset && loading())) return;
    if (reset) {
      ++generation;
      page = 1;
      offset = "";
      items.set([]);
      count.set(null);
      more.set(false);
    }
    const current = generation;
    const selected = target();
    loading.set(true);
    error.set("");
    try {
      const result = await host.call<Page>("vod.query", {
        action: "comments", aid: props.aid, page, offset, hot: hot(), root: selected || null,
      });
      if (current !== generation) return;
      const merged = new Map(items().map((item) => [item.id, item]));
      for (const item of result.items) merged.set(item.id, item);
      items.set([...merged.values()]);
      count.set(result.count);
      offset = result.offset ?? "";
      more.set(result.hasMore && page < 100);
      ++page;
      if (verify) {
        pendingTargets.delete(selected);
        pending.set(false);
        feedback.set("列表已刷新，请核对是否已发布");
      }
    } catch (failure) {
      if (current === generation) error.set(errorText(failure));
    } finally {
      if (current === generation) loading.set(false);
    }
  };

  const selectThread = (next: Comment | null) => {
    if (sending()) return;
    drafts.set(target(), draft());
    root.set(next);
    draft.set(drafts.get(target()) ?? "");
    pending.set(pendingTargets.has(target()));
    feedback.set("");
    void load(true);
  };
  const sort = (byHeat: boolean) => {
    if (sending() || byHeat === hot()) return;
    hot.set(byHeat);
    void load(true);
  };
  const send = async () => {
    const message = draft().trim();
    const roleRevision = props.revision;
    if (!message || roleRevision === undefined || loading() || sending() || pending()) return;
    const current = generation;
    const selected = target();
    sending.set(true);
    feedback.set("");
    let reload = false;
    try {
      const result = await host.call<Published>("vod.query", {
        action: "sendComment", aid: props.aid, root: selected || null, message, roleRevision,
      });
      if (current !== generation) return;
      if (result.state === "unknown") {
        pendingTargets.add(selected);
        pending.set(true);
        feedback.set("发布结果待确认，刷新列表后请核对");
        return;
      }
      draft.set("");
      drafts.delete(selected);
      feedback.set("已发布");
      if (result.item) {
        const item = result.item;
        const remaining = items().filter((entry) => entry.id !== item.id);
        items.set(selected ? [...remaining, item] : [item, ...remaining]);
      } else {
        reload = true;
      }
    } catch (failure) {
      if (current === generation) {
        feedback.set(errorText(failure));
        pendingTargets.add(selected);
        pending.set(true);
      }
    } finally {
      if (current === generation) {
        sending.set(false);
        if (reload) void load(true);
      }
    }
  };
  void load();

  return (
    <View style={{ width: "100%", maxWidth: 760, gap: 10, display: props.visible ? "flex" : "none" }}>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {root() ? <Action label="返回评论列表" disabled={sending()} run={() => selectThread(null)} /> : (
          <>
            <Action label="最热" primary={hot()} disabled={sending()} run={() => sort(true)} />
            <Action label="最新" primary={!hot()} disabled={sending()} run={() => sort(false)} />
          </>
        )}
        <Action label={pending() ? "刷新并核对" : "刷新"} disabled={sending() || loading()}
          run={() => void load(true, pending())} />
        {count() !== null && <Text style={{ color: color.secondary }}>
          {`${count()} 条${root() ? "回复" : "评论"}`}
        </Text>}
      </View>
      {root() && <CommentRow item={root()!} />}
      {props.revision !== undefined && (
        <View style={{ gap: 8, alignItems: "flex-start" }}>
          <Input
            accessibilityLabel={root() ? "回复评论" : "发表评论"}
            placeholder={root() ? `回复 ${root()?.author}` : "写下你的评论"}
            value={draft()} onChange={({ value }) => draft.set(value)}
            multiline maxLength={1000} readonly={sending()}
            style={{ width: "100%", minHeight: 72, padding: 10, borderRadius: 6, color: color.text, backgroundColor: color.surface }}
          />
          <Action label={sending() ? "正在发布…" : root() ? "发布回复" : "发表评论"} primary
            disabled={loading() || sending() || pending() || !draft().trim()} run={() => void send()} />
          {feedback() && <Text style={{ color: color.text }}>{feedback()}</Text>}
        </View>
      )}
      <List each={items()} keyExtractor={(item) => item.id} estimatedItemSize={120} viewport="parent">
        {(item) => (
          <CommentRow item={item()} openThread={root() ? undefined : () => selectThread(item())} disabled={sending()} />
        )}
      </List>
      {error() && <Text style={{ color: color.text }}>{error()}</Text>}
      {error() ? <Action label="重试" run={() => void load(false, pending())} />
        : loading() ? <Text style={{ color: color.secondary }}>正在加载评论…</Text>
        : more() ? <Action label="加载更多评论" run={() => void load()} />
        : !items().length && <Text style={{ color: color.secondary }}>暂无评论</Text>}
    </View>
  );
}
