import { cleanup, effect, type JSX, List, type ListRef, platform, reduceMotion, signal, Text, untracked, View } from "nsh";
import { Button, Input } from "nsh/base";
import type { Preview } from "./Gallery";
import { createCommentSession, type CommentSession, type Subject } from "./CommentSession";
import { VideoSheet } from "./VideoSheet";
import { cancelTabSwipe } from "./TabSwipe";
import { HomeIcon, LineIcon } from "./HomeIcon";
import { Action, color, enterStyle, Loading } from "./Controls";
import { ConfirmDialog } from "./ConfirmDialog";
import { CommentBody, CommentRow } from "./CommentRow";
import { listViewport } from "./FilteredList";
import { createHeaderScroll, type VideoHeader } from "./VideoHeader";

type Reader = ReturnType<CommentSession["active"]>;
type CommentsProps = {
  preview: Preview;
  session: CommentSession;
  bindScroll?: (scroll?: () => void) => void;
  visible?: boolean;
  signIn?: () => void;
  videoHeader?: VideoHeader;
  header?: () => JSX.Element;
  refreshHeader?: () => void;
};

function CommentRows(props: CommentsProps & { reader: Reader; floating?: (hidden: boolean) => void }) {
  const { reader, session } = props;
  const viewport = listViewport({ ...reader, prefetch: () => {
    if (!session.writing() && !session.deleting() && !session.needsReview()) reader.prefetch();
  } });
  const root = reader.root ? session.thread()?.root : undefined;
  const motion = enterStyle(root ? (props.videoHeader ? "sheet" : "page") : "fade");
  // A short list still needs enough scroll range to fold the player. Count
  // only its own content, excluding space already consumed by the header.
  const header = createHeaderScroll(props.videoHeader, () => props.visible !== false);
  const content = signal<number>();
  const extra = () => Math.max(0, header.height() - (content() ?? Infinity));
  let lastOffset = 0;
  if (props.visible !== false) props.floating?.(false);
  const scroll = ({ offset }: { offset: { y: number } }) => {
    header.scroll(offset.y);
    if (props.visible === false) return;
    const y = Math.max(0, offset.y - header.inset());
    if (y > 0 && Math.abs(y - lastOffset) < 4) return;
    props.floating?.(y > 44 && y > lastOffset);
    lastOffset = y;
  };
  const bindList = (list: ListRef) => {
    header.bind(list);
    props.bindScroll?.(() => list.scrollToOffset({ offset: 0, animated: !reduceMotion() }));
  };
  cleanup(() => props.bindScroll?.());
  return (
    <List ref={bindList} {...viewport} initialScrollIndex={viewport.initialScrollIndex || undefined} testID="comment-list" each={reader.items()} keyExtractor={(item) => item.id}
      style={{ flex: 1, marginTop: header.margin(), ...motion }} estimatedItemSize={130}
      onLayout={props.videoHeader ? ({ bounds }) => header.height.set(bounds.size.height) : undefined}
      onContentSizeChange={props.videoHeader ? ({ size }) => content.set(size.height - extra() - header.padding()) : undefined}
      refreshing={reader.loading() && !!reader.previous()} onRefresh={props.refreshHeader}
      onScroll={props.floating || props.videoHeader ? scroll : undefined}
      contentStyle={{ paddingTop: (props.floating ? 44 : 0) + header.padding(),
        paddingBottom: extra() + (platform.os === "android" && (session.signedIn || props.signIn) ? 76 : 0) }}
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
    <View style={{ gap: 6 }} onTouchStartCapture={cancelTabSwipe}>
      {deleting() ? (
        <ConfirmDialog title="删除评论？" message={`删除自己的评论「${deleting()!.message}」？`}
          confirmLabel="确认删除评论" cancelLabel="取消删除" disabled={session.busy()}
          confirm={() => void session.remove()} cancel={() => deleting.set(null)} />
      ) : <>
        {replying() && <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ flex: 1, color: color.accent, numberOfLines: 1 }}>{`回复 ${parent()!.author}`}</Text>
          <Action label="取消回复" disabled={writing()} run={() => session.replyTo(thread()!.root)} />
        </View>}
        {draft().state === "review" && <Action label="已核对，继续编辑" run={session.reviewed} />}
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <Input accessibilityLabel={thread() ? "回复评论" : "评论内容"}
            placeholder={parent() ? `回复 ${parent()!.author}` : "写下你的评论"}
            value={draft().text} onChange={({ value }) => session.edit(value)}
            autoFocus={session.composing()} multiline maxLength={1000} readonly={writing() || draft().state !== "editing"}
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
  effect(() => {
    const visible = props.visible !== false;
    untracked(() => session.setVisible(visible));
  });
  cleanup(() => session.setVisible(false));
  const mobile = platform.os === "android";
  const stacked = mobile && !!props.videoHeader;
  const scrolls = new Map<Reader, () => void>();
  if (props.bindScroll) {
    props.bindScroll(() => scrolls.get(active())?.());
    cleanup(() => props.bindScroll?.());
  }
  const floating = () => mobile && !!props.bindScroll && !thread() && !needsReview();
  const scrolledDown = signal(false);
  const hidden = () => floating() && scrolledDown();
  const blocked = () => writing() || !!session.deleting() || (active().loading() && (!!active().previous() || !active().items().length));
  const refresh = () => {
    if (blocked()) return;
    if (!thread()) props.refreshHeader?.();
    void session.refresh();
  };
  function Toolbar() {
    return <View style={{ flexDirection: "row", minHeight: 44, alignItems: "center" }}>
      {thread() ? <Button accessibilityLabel="返回评论列表" disabled={writing()} onPress={session.closeThread}
        style={{ flex: 1, minHeight: 44, gap: 8, alignItems: "center", flexDirection: "row" }}
        activeStyle={{ opacity: 0.65 }}>
        <LineIcon path="M14 5L7 12 14 19" stroke={color.text} size={22} />
        <Text style={{ color: color.text, fontSize: 15, fontWeight: "500" }}>评论详情</Text>
      </Button> : <>
        <Text style={{ flex: 1, fontSize: 13, color: color.text }}>{hot() ? "最热评论" : "最新评论"}</Text>
        <Button accessibilityLabel={hot() ? "切换到最新" : "切换到最热"} disabled={writing()}
          onPress={() => session.switchSort(!hot())}
          style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, borderRadius: 22 }}
          hoverStyle={{ backgroundColor: color.surface }} activeStyle={{ backgroundColor: color.divider }}>
          <LineIcon path="M3 6H21 M3 12H15 M3 18H9" stroke={color.secondary} size={16} />
          <Text style={{ fontSize: 13, color: color.secondary }}>{hot() ? "最热" : "最新"}</Text>
        </Button>
      </>}
      {needsReview() ? <Action quiet label="刷新并核对" disabled={blocked()} run={refresh} /> : !floating() &&
        <Button accessibilityLabel="刷新评论" disabled={blocked()} onPress={refresh}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22 }}
          hoverStyle={{ backgroundColor: color.surface }} activeStyle={{ backgroundColor: color.divider }}>
          <HomeIcon name="refresh" />
        </Button>}
    </View>;
  }
  const header = props.header && (() => <View style={{ gap: 8 }}>
    {props.header?.()}
    <Toolbar />
  </View>);
  // Keep each visited order underneath its reply panel. The session still
  // suspends the covered readers, including any pending pagination.
  function Rows({ reader }: { reader: Reader }) {
    const front = () => reader === active();
    const bind = (scroll?: () => void) => {
      if (scroll) scrolls.set(reader, scroll);
      else scrolls.delete(reader);
    };
    return <View accessibilityElementsHidden={!front()} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0,
      pointerEvents: front() ? "auto" : "none", translate: front() ? "0 0" : "100% 0" }}>
      <Each of={[reader.position()]}>{() => <CommentRows header={header} preview={props.preview} session={session}
        reader={reader} refreshHeader={refresh} bindScroll={bind} signIn={props.signIn} visible={front() && props.visible !== false}
        videoHeader={props.videoHeader}
        floating={stacked && !reader.root && (!front() || !needsReview()) ? scrolledDown.set : undefined} />}</Each>
    </View>;
  }
  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, paddingHorizontal: 12, paddingBottom: 8, gap: 4, overflow: "hidden" }}>
      {!floating() && (!header || thread()) && <Toolbar />}
      <View style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
        <Each of={stacked ? session.readers() : [active()]}>{reader => <Rows reader={reader()} />}</Each>
      </View>
      {floating() && <View accessibilityElementsHidden={hidden()} style={{
        position: "absolute", top: 0, left: 0, right: 0, paddingLeft: 12, paddingRight: 6,
        backgroundColor: color.background, pointerEvents: hidden() ? "none" : "auto",
        translate: [0, hidden() ? -44 : 0], transitionProperty: "translate", transitionDuration: reduceMotion() ? 0 : 100,
      }}><Toolbar /></View>}
      {writing() ? <Loading label="正在提交…" />
        : needsReview() ? <Text style={{ color: color.text }}>操作结果待确认，请刷新并核对</Text>
        : !!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
      {props.visible !== false && (session.signedIn || (mobile && props.signIn)) && (!mobile || session.deleting() ? <Composer session={session} /> :
        session.composing() ? <VideoSheet title={thread() ? "回复评论" : "发表评论"} dismiss="收起编辑器"
          locked={writing()} close={session.back}>
          {!!notice() && <Text style={{ color: color.text }}>{notice()}</Text>}
          <Composer session={session} />
        </VideoSheet> :
        <Button accessibilityLabel={thread() ? "撰写回复" : "撰写评论"} disabled={hidden() || writing() || needsReview()}
          accessibilityElementsHidden={hidden()} onPress={() => session.signedIn ? session.composing.set(true) : props.signIn?.()}
          style={{ position: "absolute", bottom: 16, right: 16, width: 56, height: 56, alignItems: "center",
            translate: [0, hidden() ? 76 : 0], transitionProperty: "translate", transitionDuration: reduceMotion() ? 0 : 100,
            pointerEvents: hidden() ? "none" : "auto",
            justifyContent: "center", borderRadius: 16, backgroundColor: color.primaryContainer }}
          activeStyle={{ opacity: 0.7 }}>
          <LineIcon path="M10 5L3 12 10 19V15Q18 14 21 19Q21 9 10 9Z" stroke={color.onPrimaryContainer} size={24} />
        </Button>)}
    </View>
  );
}
