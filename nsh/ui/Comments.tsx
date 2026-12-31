import { cleanup, type JSX, List, type ListRef, reduceMotion, Text, View } from "nsh";
import { Input } from "nsh/base";
import type { Preview } from "./Gallery";
import { createCommentSession, type CommentSession, type Subject } from "./CommentSession";
import { Action, color, Tab, Loading } from "./Controls";
import { ConfirmDialog } from "./ConfirmDialog";
import { CommentBody, CommentRow } from "./CommentRow";
import { listViewport } from "./FilteredList";

type Reader = ReturnType<CommentSession["active"]>;
type CommentsProps = {
  preview: Preview;
  session: CommentSession;
  bindScroll?: (scroll?: () => void) => void;
  header?: () => JSX.Element;
  refreshHeader?: () => void;
};

function CommentRows(props: CommentsProps & { reader: Reader }) {
  const { reader, session } = props;
  const viewport = listViewport({ ...reader, prefetch: () => {
    if (!session.writing() && !session.deleting() && !session.needsReview()) reader.prefetch();
  } });
  const root = session.thread()?.root;
  const bindList = (list: ListRef) => {
    props.bindScroll?.(() => list.scrollToOffset({ offset: 0, animated: !reduceMotion() }));
  };
  cleanup(() => props.bindScroll?.());
  return (
    <List ref={bindList} {...viewport} initialScrollIndex={viewport.initialScrollIndex || undefined} testID="comment-list" each={reader.items()} keyExtractor={(item) => item.id}
      style={{ flex: 1 }} estimatedItemSize={130}
      header={root ? <View style={{ padding: 12, borderRadius: 12, gap: 8, backgroundColor: color.surface }}>
        <CommentBody preview={props.preview} item={root} original />
        <Text style={{ color: color.secondary, fontSize: 12 }}>全部回复</Text>
      </View> : props.header}
      footer={() => <View style={{ paddingVertical: 10, gap: 8 }}>
        {reader.error() ? <>
          <Text style={{ color: color.text }}>{reader.error()}</Text>
          <Action label="重试" disabled={session.writing()} run={() => void (session.needsReview() || reader.previous()
            ? session.refresh() : reader.load())} />
        </> : reader.loading() ? <Loading label="正在加载评论…" />
          : !reader.items().length && <Text style={{ color: color.secondary }}>{root ? "暂无回复" : "暂无评论"}</Text>}
      </View>}>
      {(item) => <CommentRow preview={props.preview} session={session} reader={reader} item={item()} />}
    </List>
  );
}

function Composer(props: { session: CommentSession }) {
  const { session } = props;
  const { thread, parent, draft, writing, deleting } = session;
  const replying = () => !!parent() && parent()!.id !== thread()?.root.id;
  return (
    <View style={{ gap: 6 }}>
      {deleting() ? (
        <ConfirmDialog title="删除评论？" message={`删除自己的评论「${deleting()!.message}」？`}
          confirmLabel="确认删除评论" cancelLabel="取消删除" disabled={session.busy()}
          confirm={() => void session.remove()} cancel={() => deleting.set(null)} />
      ) : <>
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
            style={{ flex: 1, minWidth: 0, minHeight: 46, maxHeight: 96, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18,
              color: color.text, backgroundColor: color.surface }} />
          <Action label={thread() ? "发布回复" : "发表评论"} primary
            disabled={!session.canWrite() || draft().state !== "editing" || !draft().text.trim()}
            run={() => void session.publish()} />
        </View>
      </>}
    </View>
  );
}

export function MainReply(props: {
  subject: Subject; revision?: number; hidden: boolean; preview: Preview;
  register: (session: CommentSession | null) => void;
}) {
  const session = createCommentSession(props.subject, props.revision);
  props.register(session);
  cleanup(() => {
    props.register(null);
    session.dispose();
  });
  return <View style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 792, alignSelf: "center" }}>
    {!props.hidden && <Comments session={session} preview={props.preview} />}
  </View>;
}

export function Comments(props: CommentsProps) {
  const { session } = props;
  const { active, hot, thread, writing, notice, needsReview } = session;
  session.setVisible(true);
  cleanup(() => session.setVisible(false));
  function Toolbar() {
    return <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {thread() ? <Action label="返回评论列表" disabled={writing()} run={session.closeThread} /> : <>
          <Tab label="最热" selected={hot()} disabled={writing()} run={() => session.switchSort(true)} />
          <Tab label="最新" selected={!hot()} disabled={writing()} run={() => session.switchSort(false)} />
        </>}
        <View style={{ flex: 1 }} />
        <Action quiet label={needsReview() ? "刷新并核对" : "刷新评论"}
          disabled={writing() || (active().loading() && (!!active().previous() || !active().items().length))}
          run={() => {
            if (!thread()) props.refreshHeader?.();
            void session.refresh();
          }} />
      </View>
      {active().count() !== null && <Text style={{ color: color.secondary }}>
        {`${active().count()} 条${thread() ? "回复" : "评论"}`}
      </Text>}
    </View>;
  }
  const header = props.header && (() => <View style={{ gap: 8 }}>
    {props.header?.()}
    <Toolbar />
  </View>);
  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, paddingHorizontal: 14, paddingVertical: 10, gap: 8 }}>
      {(!header || thread()) && <Toolbar />}
      <Each of={[active().position()]}>{() => <CommentRows header={header} preview={props.preview} session={session}
        reader={active()} bindScroll={props.bindScroll} />}</Each>
      {writing() ? <Loading label="正在提交…" />
        : needsReview() ? <Text style={{ color: color.text }}>操作结果待确认，请刷新并核对</Text>
        : !!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
      {session.signedIn && <Composer session={session} />}
    </View>
  );
}
