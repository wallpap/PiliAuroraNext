import { cleanup, List, Text, View } from "nsh";
import { Input } from "nsh/base";
import type { Comment, CommentSession } from "./CommentSession";
import { Action, color } from "./Controls";
import { listViewport } from "./FilteredList";

type Reader = ReturnType<CommentSession["active"]>;
type Rows = { session: CommentSession; reader: Reader };

function CommentRow(props: Rows & { item: Comment }) {
  const { session, reader } = props;
  const item = () => reader.current(props.item);
  const disabled = () => !session.canWrite();
  return (
    <View style={{ paddingTop: 12, paddingBottom: 4, gap: 5, borderBottomWidth: 1, borderBottomColor: color.divider }}>
      <Text style={{ color: color.secondary, fontWeight: "600", fontSize: 13 }}>
        {item().pinned ? `置顶 · ${item().author}` : item().author}
      </Text>
      <Text style={{ color: color.text, fontSize: 15, lineHeight: 23 }}>{item().message}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        {session.signedIn ? <>
          <Action quiet label={`${item().vote === "like" ? "已赞" : "赞"}${item().likes ? ` ${item().likes}` : ""}`}
            testID={`comment-like-${item().id}`} primary={item().vote === "like"} disabled={disabled()}
            run={() => void session.vote(item(), "like")} />
          <Action quiet label={item().vote === "dislike" ? "已踩" : "踩"} testID={`comment-dislike-${item().id}`}
            primary={item().vote === "dislike"} disabled={disabled()} run={() => void session.vote(item(), "dislike")} />
        </> : !!item().likes && <Text style={{ color: color.secondary }}>{`${item().likes} 赞`}</Text>}
        {!reader.root ? (
          <Action quiet label={item().replies ? `${item().replies} 条回复` : "回复"} testID={`comment-thread-${item().id}`}
            disabled={session.writing()} run={() => session.openThread(item())} />
        ) : session.signedIn && (
          <Action quiet label="回复" testID={`comment-reply-${item().id}`}
            disabled={session.writing()} run={() => session.replyTo(item())} />
        )}
        {session.signedIn && !!item().ownUid && <Action quiet label="删除" testID={`comment-delete-${item().id}`}
          disabled={disabled()} run={() => session.deleting.set(item())} />}
      </View>
    </View>
  );
}

function CommentRows(props: Rows) {
  const { reader, session } = props;
  const viewport = listViewport({ ...reader, prefetch: () => {
    if (!session.writing() && !session.deleting() && !session.uncertain()) reader.prefetch();
  } });
  const root = session.thread()?.root;
  return (
    <List {...viewport} testID="comment-list" each={reader.items()} keyExtractor={(item) => item.id}
      style={{ flex: 1 }} estimatedItemSize={130}
      header={root && <View style={{ padding: 10, borderRadius: 8, gap: 6, backgroundColor: color.surface }}>
        <Text style={{ color: color.accent }}>{`原评论 · ${root.author}`}</Text>
        <Text style={{ color: color.text }}>{root.message}</Text>
      </View>}
      footer={() => <View style={{ paddingVertical: 10, gap: 8 }}>
        {reader.error() ? <>
          <Text style={{ color: color.text }}>{reader.error()}</Text>
          <Action label="重试" disabled={session.writing()} run={() => void (session.needsReview() || reader.previous()
            ? session.refresh() : reader.load())} />
        </> : reader.loading() ? <Text style={{ color: color.secondary }}>正在加载评论…</Text>
          : reader.more() ? <Action label="加载更多评论" disabled={session.writing() || session.uncertain()}
            run={() => void reader.load()} />
          : !reader.items().length && <Text style={{ color: color.secondary }}>{root ? "暂无回复" : "暂无评论"}</Text>}
      </View>}>
      {(item) => <CommentRow session={session} reader={reader} item={item()} />}
    </List>
  );
}

function Composer(props: { session: CommentSession }) {
  const { session } = props;
  const { thread, parent, draft, writing, deleting } = session;
  const replying = () => !!parent() && parent()!.id !== thread()?.root.id;
  return (
    <View style={{ gap: 6 }}>
      {deleting() ? <>
        <Text style={{ color: color.text, numberOfLines: 2 }}>{`删除自己的评论「${deleting()!.message}」？`}</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Action label="确认删除评论" disabled={session.busy()} run={() => void session.remove()} />
          <Action label="取消删除" run={() => deleting.set(null)} />
        </View>
      </> : <>
        {replying() && <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ flex: 1, color: color.accent, numberOfLines: 1 }}>{`回复 ${parent()!.author}`}</Text>
          <Action label="取消回复" disabled={writing()} run={session.back} />
        </View>}
        {draft().state === "review" && <Action label="已核对，继续编辑" run={session.reviewed} />}
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <Input accessibilityLabel={thread() ? "回复评论" : "评论内容"}
            placeholder={parent() ? `回复 ${parent()!.author}` : "写下你的评论"}
            value={draft().text} onChange={({ value }) => session.edit(value)}
            multiline maxLength={1000} readonly={writing() || draft().state !== "editing"}
            style={{ flex: 1, minWidth: 0, minHeight: 52, maxHeight: 96, padding: 10, borderRadius: 6,
              color: color.text, backgroundColor: color.surface }} />
          <Action label={thread() ? "发布回复" : "发表评论"} primary
            disabled={!session.canWrite() || draft().state !== "editing" || !draft().text.trim()}
            run={() => void session.publish()} />
        </View>
      </>}
    </View>
  );
}

export function Comments(props: { session: CommentSession; close?: () => void }) {
  const { session } = props;
  const { active, hot, thread, writing, notice, needsReview } = session;
  session.setVisible(true);
  cleanup(() => session.setVisible(false));
  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, paddingHorizontal: 14, paddingVertical: 10, gap: 8 }}>
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {thread() ? <Action label="返回评论列表" disabled={writing()} run={session.closeThread} /> : <>
          <Action label="最热" primary={hot()} disabled={writing()} run={() => session.switchSort(true)} />
          <Action label="最新" primary={!hot()} disabled={writing()} run={() => session.switchSort(false)} />
        </>}
        <Action label={needsReview() ? "刷新并核对" : "刷新评论"} disabled={session.busy()}
          run={() => void session.refresh()} />
        {props.close && <Action label="收起评论" run={props.close} />}
      </View>
      {active().count() !== null && <Text style={{ color: color.secondary }}>
        {`${active().count()} 条${thread() ? "回复" : "评论"}`}
      </Text>}
      <Each of={[active().position()]}>{() => <CommentRows session={session} reader={active()} />}</Each>
      {writing() ? <Text style={{ color: color.secondary }}>正在提交…</Text>
        : needsReview() ? <Text style={{ color: color.text }}>操作结果待确认，请刷新并核对</Text>
        : !!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
      {session.signedIn && <Composer session={session} />}
    </View>
  );
}
