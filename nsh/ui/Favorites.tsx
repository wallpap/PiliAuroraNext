import { cleanup, host, Image, List, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LibraryFooter, LibrarySearch, WriteActions } from "./LibraryControls";
import { SymbolIcon } from "./HomeIcon";
import { icon } from "./IconSource";
import { Action, color, dateLabel, Tab, Loading, showScrollbars } from "./Controls";
import { listViewport } from "./FilteredList";
import { SubscriptionReview } from "./SubscriptionReview";
import { folderKey, orders, type Folder, type FolderEditor, type FavoritesSession } from "./FavoritesSession";
import { SheetChoice } from "./VideoSheet";
import { LibraryTool, LibraryVideo } from "./LibraryRow";
import { compactCount, VideoRow } from "./VideoRow";

const errorText = (error: unknown) => error instanceof Error ? error.message : "读取失败，请重试";

function EditFolder(props: { editor: FolderEditor }) {
  const { target, loading, original, title, intro, isPublic, error, deleting, remove, open, cancel, confirm, mutation } = props.editor;
  const blocked = () => mutation.saving() || mutation.review();
  const field = () => ({ minHeight: 44, borderRadius: 8, paddingHorizontal: 10, color: color.text,
    placeholderColor: color.secondary, backgroundColor: color.surface });
  return (
    <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} contentStyle={{ gap: 12 }}>
      <Text style={{ fontWeight: "600", fontSize: 17, color: color.text }}>
        {deleting() ? `删除「${original()?.title}」？` : target() === "new" ? "新建收藏夹" : "编辑收藏夹"}
      </Text>
      {loading() || error() ? (
        <>
          {error() ? <Text style={{ color: color.secondary }}>{error()}</Text> : <Loading label="正在读取收藏夹…" />}
          {!!error() && <Action label="重试" run={() => void open(target()!)} />}
          <Action label="取消" run={cancel} />
        </>
      ) : (
        <>
          {deleting() ? (
            <Text style={{ color: color.text }}>{`将删除这个收藏夹和其中的 ${original()?.count} 项收藏。`}</Text>
          ) : (
            <>
              {original()?.defaultFolder ? <Text style={{ color: color.text }}>{original()?.title}</Text> : (
                <>
                  <Input accessibilityLabel="收藏夹名称" placeholder="收藏夹名称" value={title()} maxLength={20}
                    readonly={blocked()} style={field()} onChange={({ value }) => title.set(value)} />
                  <Input accessibilityLabel="收藏夹简介" placeholder="简介（选填）" value={intro()} multiline maxLength={200}
                    readonly={blocked()} style={{ ...field(), minHeight: 90, paddingVertical: 10 }} onChange={({ value }) => intro.set(value)} />
                </>
              )}
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Action label="公开" selected={isPublic()} primary={isPublic()} disabled={blocked()} run={() => isPublic.set(true)} />
                <Action label="私密" selected={!isPublic()} primary={!isPublic()} disabled={blocked()} run={() => isPublic.set(false)} />
              </View>
            </>
          )}
          <WriteActions saving={mutation.saving()} review={mutation.review()} failure={mutation.failure()}
            label={deleting() ? "确认删除" : target() === "new" ? "创建" : "保存修改"}
            disabled={!deleting() && !title().trim()} confirm={confirm} cancel={cancel} refresh={cancel} />
          {original() && !original()?.defaultFolder && !deleting() && !blocked() && (
            <Action label="删除收藏夹" run={remove} />
          )}
        </>
      )}
    </Scroll>
  );
}

type Props = {
  session: FavoritesSession;
  open: (address: string) => void;
  openCreator: (mid: string) => void;
};

function ConfirmUnsubscribe(props: { session: FavoritesSession }) {
  const { removing, removal, cancelRemoval, confirmRemoval } = props.session;
  const row = removing()!;
  return (
    <View style={{ gap: 12 }}>
      <Text style={{ color: color.text, fontSize: 17, fontWeight: "600", numberOfLines: 3 }}>
        {`取消订阅${row.kind === "season" ? "合集" : "收藏夹"}「${row.title}」？`}
      </Text>
      <Text style={{ color: color.secondary }}>仅从主账号的订阅列表中移除，不会删除原内容。</Text>
      <WriteActions saving={removal.saving()} review={removal.review()} failure={removal.failure()}
        label="确认取消订阅" cancel={cancelRemoval} confirm={confirmRemoval} refresh={cancelRemoval} />
    </View>
  );
}

export function Favorites(props: Props) {
  const { editor } = props.session;
  return (
    <View style={{ flex: 1, padding: 12, gap: 10, width: "100%", maxWidth: 940, alignSelf: "center" }}>
      {props.session.cleanup.phase() !== "closed" ? <SubscriptionReview cleanup={props.session.cleanup} />
        : props.session.removing() ? <ConfirmUnsubscribe session={props.session} />
        : editor.target() ? <EditFolder editor={editor} /> : <BrowseFavorites {...props} />}
    </View>
  );
}

function BrowseFavorites(props: Props) {
  const { setVisible } = props.session;
  setVisible(true);
  cleanup(() => setVisible(false));
  const subscribed = props.session.mode === "subscriptions";
  const { directory, folder, browse, input, keyword, submit, order, sort, reload, active, editor } = props.session;
  return (
    <>
      {subscribed && (directory() || folder()?.kind === "season") ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {folder() && <Action label="订阅列表" run={() => browse(null)} />}
          <View style={{ flex: 1, minWidth: 0 }} />
          {directory() && <Action label="清理失效" disabled={active().loading()} run={() => void props.session.cleanup.scan()} />}
          <LibraryTool name="refresh" label="刷新" disabled={active().loading()} run={reload} />
        </View>
      ) : directory() ? (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <Text style={{ flex: 1, color: editor.notice() ? color.accent : color.text, fontWeight: "600" }}>
            {editor.notice() || "我的收藏夹"}
          </Text>
          <Action label="新建收藏夹" primary disabled={active().loading() || !!active().error()} run={() => void editor.open("new")} />
          <LibraryTool name="refresh" label="刷新" disabled={active().loading()} run={reload} />
        </View>
      ) : <LibrarySearch label="搜索当前收藏夹" input={input} submit={submit} loading={active().loading()} reload={reload} />}
      {folder()?.kind === "season" && <FolderSummary row={folder()!} detail openCreator={props.openCreator} />}
      {folder() && folder()?.kind !== "season" && (
        <>
          <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
            <Action label={subscribed ? "订阅列表" : "收藏夹列表"} run={() => browse(null)} />
            <Text style={{ flex: 1, minWidth: 0, numberOfLines: 2, color: color.text, fontWeight: "600" }}>{folder()?.title}</Text>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {orders.map(([value, label]) => <Tab label={label} selected={order() === value} run={() => sort(value)} />)}
          </View>
        </>
      )}
      {!!keyword() && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, color: color.secondary }}>{`搜索结果 · ${keyword()}`}</Text>
          <Action label="清除搜索" run={() => submit("")} />
        </View>
      )}
      <Each of={active().items().length ? [active().position()] : []}>{() => <LibraryRows {...props} />}</Each>
      <LibraryFooter centerEmpty refreshEmpty={reload} list={active()}
        empty={keyword() ? "没有找到可播放的条目" : subscribed && directory() ? "暂无订阅" : "暂无条目"} />
    </>
  );
}

const folderIcon = icon("M2 6H10L12 8H22V20H2Z M2 10H22", "accent");

export function FolderSummary(props: {
  row: Folder; detail?: boolean; subscribed?: boolean; space?: boolean; openCreator?: Props["openCreator"];
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, width: "100%" }}>
      <View style={{ width: 108, height: 72, borderRadius: 8, overflow: "hidden", backgroundColor: color.surface,
        alignItems: "center", justifyContent: "center" }}>
        {props.row.cover ? <Image src={props.row.cover} style={{ width: 108, height: 72 }} />
          : <SymbolIcon source={folderIcon} size={30} />}
        {!props.detail && props.subscribed && <Text style={{ position: "absolute", top: 6, right: 6, paddingHorizontal: 5, borderRadius: 4,
          backgroundColor: "#000000aa", color: "#ffffff", fontSize: 12 }}>
          {props.row.kind === "season" ? "合集" : "收藏夹"}
        </Text>}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ color: color.text, fontWeight: "600", numberOfLines: 2 }}>{props.row.title}</Text>
        {!props.detail && (props.space || !props.subscribed) ? <>
          {!!props.row.author && <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 1 }}>{props.row.author}</Text>}
          <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 1 }}>
            {[props.row.invalid && "已失效", props.row.count + (props.row.kind === "season" ? "个视频" : "个内容"),
              !props.subscribed && props.row.public != null && (props.row.public ? "公开" : "私密"),
              props.row.kind === "season" && props.row.views != null && compactCount(props.row.views) + "播放"].filter(Boolean).join(" · ")}
          </Text>
        </> : <>
          {props.openCreator && props.row.authorId && props.row.author ?
            <Button accessibilityLabel={`查看作者 ${props.row.author}`} onPress={() => props.openCreator!(props.row.authorId!)}
              style={{ minHeight: 36, justifyContent: "center" }} hoverStyle={{ backgroundColor: color.surface }}>
              <Text style={{ color: color.accent, fontSize: 13, numberOfLines: 1 }}>{props.row.author}</Text>
            </Button> : !!props.row.author && <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>
            {props.detail ? props.row.author : `UP主: ${props.row.author}`}
          </Text>}
          <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>
            {props.detail ? `共${props.row.count}条视频` : `${props.row.invalid ? "已失效 · " : ""}${props.row.count}个视频`}
          </Text>
          {props.detail && props.row.kind === "season" && props.row.views != null && (
            <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>{compactCount(props.row.views!) + "次播放"}</Text>
          )}
        </>}
      </View>
    </View>
  );
}

function LibraryRows(props: Props) {
  const { active, directory, folders, browse, items, editor } = props.session;
  const columns = signal(1);
  const viewport = listViewport(active(), columns);
  const refresh = () => { if (!active().loading()) props.session.reload(); };
  if (directory()) return (
    <List {...viewport} each={folders()} estimatedItemSize={88} keyExtractor={folderKey} onRefresh={refresh}
      onLayout={({ bounds }) => columns.set(bounds.size.width >= 680 ? 2 : 1)} numColumns={columns()}
      style={{ flex: 1 }} contentStyle={{ gap: 8, columnGap: 16 }}>
      {(row) => (
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Button disabled={!!row().invalid} accessibilityLabel={`${row().title}，${row().count} 项${row().invalid ? "，已失效" : ""}`} onPress={() => browse(row())}
            style={{ flex: 1, minWidth: 0, minHeight: 80, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 10 }}
            hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
            <FolderSummary row={row()} subscribed={props.session.mode === "subscriptions"} />
          </Button>
          {props.session.mode === "subscriptions"
            ? <LibraryTool name="unsubscribe" label={`取消订阅 ${row().title}`} run={() => props.session.prepareRemoval(row())} />
            : <LibraryTool name="edit" label={`编辑 ${row().title}`} run={() => void editor.open(row())} />}
        </View>
      )}
    </List>
  );
  return (
    <List {...viewport} each={items()} onRefresh={refresh} estimatedItemSize={101} keyExtractor={(row) => row.bvid} style={{ flex: 1 }}>
      {(row) => <View style={{ flexDirection: "row" }}>
        {props.session.folder()?.kind === "season"
          ? <VideoRow video={row()} responsive note={row().published ? dateLabel(row().published!) : undefined}
              testID={`library-${row().bvid}`} open={() => props.open(row().bvid)} />
          : <LibraryVideo video={row()} testID={`library-${row().bvid}`} open={() => props.open(row().bvid)} />}
      </View>}
    </List>
  );
}

export function FavoriteEditor(props: {
  aid: string; revision: number; onMembership: (favorite: boolean) => void; onSaving: (busy: boolean) => void;
  onChanged?: () => void;
}) {
  const folders = signal<Folder[]>([]);
  const busy = signal(false);
  const message = signal("");
  const refreshRequired = signal(false);
  let alive = true;
  cleanup(() => { alive = false; props.onSaving(false); });

  const load = async (folder?: Folder) => {
    if (!alive || busy()) return;
    const changed = folder ? props.onChanged : undefined;
    if (folder) props.onSaving(true);
    busy.set(true);
    message.set("");
    try {
      const request = folder ? {
        action: "favorite", aid: props.aid, folder: folder.id, selected: !folder.selected, roleRevision: props.revision,
      } : { action: "folders", aid: props.aid, roleRevision: props.revision };
      const result = await host.call<Folder[]>("vod.query", request);
      changed?.();
      if (!alive) return;
      folders.set(result);
      props.onMembership(result.some((item) => item.selected));
      refreshRequired.set(false);
      if (folder) message.set(folder.selected ? "已移出收藏夹" : "已添加到收藏夹");
    } catch (error) {
      if (!alive) return;
      message.set(errorText(error));
      refreshRequired.set(true);
    } finally {
      if (alive) {
        busy.set(false);
        if (folder) props.onSaving(false);
      }
    }
  };
  void load();
  return (
    <View style={{ width: "100%", gap: 8 }}>
      {!!message() && <Text style={{ color: color.text }}>{message()}</Text>}
      {refreshRequired() && <Action label="刷新收藏状态" disabled={busy()} run={() => void load()} />}
      {busy() && <Loading label="正在处理…" />}
      {!busy() && !refreshRequired() && !folders().length && <Text style={{ color: color.secondary }}>没有收藏夹</Text>}
      {!!folders().length && (
        <Each of={folders()} key={(item) => item.id}>
          {(item) => <SheetChoice folder title={item().title} selected={item().selected}
            hint={`${item().count} 项 · ${item().selected ? "点击移出" : "点击添加"}`}
            label={`${item().selected ? "移出" : "添加到"} ${item().title}`}
            disabled={busy() || refreshRequired()} run={() => void load(item())} />}
        </Each>
      )}
    </View>
  );
}
