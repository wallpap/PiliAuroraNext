import { cleanup, effect, host, List, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
import { CommentBody } from "./CommentRow";
import type { Comment, Subject } from "./CommentSession";
import { ConfirmDialog } from "./ConfirmDialog";
import type { Preview } from "./Gallery";

type SavedReply = Comment & { subject: Subject };
type Removal = { remove: string } | { clear: true };

export function SavedReplies(props: {
  revision: number; registerBack: (handler?: () => void) => void;
  preview: Preview; openVideo: (address: string) => void;
}) {
  const rows = signal<SavedReply[]>([]);
  const busy = signal(false);
  const error = signal("");
  const pending = signal<Removal | null>(null);
  const cancel = () => pending.set(null);

  let alive = true;
  effect(() => props.registerBack(pending() ? cancel : undefined));
  cleanup(() => {
    alive = false;
    props.registerBack();
  });
  const load = async (change?: Removal) => {
    if (busy()) return;
    cancel();
    busy.set(true);
    error.set("");
    try {
      const items = await host.call<SavedReply[]>("profile.command", {
        action: "savedReplies", roleRevision: props.revision, ...change,
      });
      if (alive) rows.set(items);
    } catch {
      if (alive) error.set(change ? "更新本机评论记录失败，重新读取" : "评论记录读取失败，点击重试");
    } finally {
      if (alive) busy.set(false);
    }
  };
  void load();
  return <View style={{ flex: 1 }}>
    {!!rows().length && <View style={{ alignSelf: "flex-end", paddingRight: 16 }}>
      <Action quiet label="清空记录" disabled={busy()} run={() => pending.set({ clear: true })} />
    </View>}
    {!!error() && <Action label={error()} run={() => void load()} />}
    {!busy() && !error() && !rows().length && <Text style={{ color: color.outline, alignSelf: "center", marginTop: 40 }}>暂无评论记录</Text>}
    <List each={rows()} keyExtractor={item => item.id} estimatedItemSize={140} style={{ flex: 1 }}
      onRefresh={() => void load()} refreshing={busy()}>
      {(item) => <View style={{ padding: 16, borderBottomWidth: 1, borderColor: color.outlineVariant }}>
        <CommentBody item={item()} preview={props.preview} />
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          {"video" in item().subject && <Action quiet label="查看视频" run={() => {
            const subject = item().subject;
            if ("video" in subject) props.openVideo("av" + subject.video);
          }} />}
          <Action quiet label="移除记录" disabled={busy()} run={() => pending.set({ remove: item().id })} />
        </View>
      </View>}
    </List>
    {pending() && <ConfirmDialog title={"clear" in pending()! ? "清空本机评论记录？" : "移除这条本机记录？"}
      message="仅移除当前账号在本机保存的评论副本。" confirmLabel="确认移除" cancel={cancel}
      confirm={() => void load(pending()!)} />}
  </View>;
}
