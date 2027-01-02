import { cleanup, Clipboard, effect, host, List, signal, Text, View } from "nsh";
import { Action, color, showScrollbars } from "./Controls";
import { CommentBody } from "./CommentRow";
import type { Comment, Subject } from "./CommentSession";
import { ConfirmDialog } from "./ConfirmDialog";
import type { Preview } from "./Gallery";

type SavedReply = Comment & { subject: Subject };
type Inspection = { id: number; summary: { imported: number; skipped: number } };
type Removal = { remove: string } | { clear: true };

export function SavedReplies(props: {
  revision: number; registerBack: (handler?: () => void) => void;
  preview: Preview; open: (address: string) => void; openDiscussion: (subject: Subject) => void;
  openMatch: (id: string) => void; openPost: (id: string) => void;
}) {
  const rows = signal<SavedReply[]>([]);
  const busy = signal(false);
  const error = signal("");
  const pending = signal<Removal | null>(null);
  const notice = signal("");
  const transfer = signal<"导入" | "导出" | null>(null);
  const preview = signal<Inspection | null>(null);
  const discard = (id: number) => void host.call("profile.command", { action: "discard", id }).catch(() => {});
  const cancel = () => {
    if (preview()) discard(preview()!.id);
    preview.set(null);
    pending.set(null);
    transfer.set(null);
  };
  let alive = true;
  effect(() => props.registerBack(pending() || transfer() || preview() ? cancel : undefined));
  cleanup(() => {
    alive = false;
    if (preview()) discard(preview()!.id);
    props.registerBack();
  });
  const run = async (task: () => Promise<void>) => {
    if (busy()) return;
    busy.set(true);
    notice.set("");
    try {
      await task();
    } catch (e) {
      if (alive) notice.set(e instanceof Error ? e.message : "操作失败，请重试");
    } finally {
      if (alive) busy.set(false);
    }
  };
  const exchange = (file: boolean) => run(async () => {
    const exporting = transfer() === "导出";
    transfer.set(null);
    const roleRevision = props.revision;
    if (exporting) {
      if (file) {
        const result = await host.call<{ saved: boolean } | null>("profile.export", { replies: roleRevision }, { timeout: 0 });
        if (alive && result?.saved) notice.set("评论记录已导出");
      } else {
        const text = await host.call<string>("profile.command", { action: "exportReplies", roleRevision });
        if (!alive) return;
        await Clipboard.writeText(text);
        if (alive) notice.set("评论记录已复制");
      }
      return;
    }
    let result: Inspection | null;
    if (file) {
      result = await host.call<Inspection | null>("profile.import", { replies: roleRevision }, { timeout: 0 });
    } else {
      const text = await Clipboard.readText();
      if (!alive) return;
      if (!text?.trim()) throw new Error("剪贴板没有评论记录");
      result = await host.call<Inspection>("profile.command", { action: "inspectReplies", roleRevision, text });
    }
    if (!result) return;
    if (alive) preview.set(result);
    else discard(result.id);
  });
  const commit = () => run(async () => {
    const draft = preview();
    if (!draft) return;
    preview.set(null);
    try {
      const items = await host.call<SavedReply[]>("profile.command", { action: "commit", id: draft.id });
      if (!alive) return;
      rows.set(items);
      error.set("");
      notice.set("已导入 " + draft.summary.imported + " 条评论");
    } catch (e) {
      discard(draft.id);
      throw e;
    }
  });
  const load = (change?: Removal) => run(async () => {
    cancel();
    error.set("");
    try {
      const items = await host.call<SavedReply[]>("profile.command", {
        action: "savedReplies", roleRevision: props.revision, ...change,
      });
      if (alive) rows.set(items);
    } catch {
      if (alive) error.set(change ? "更新本机评论记录失败，重新读取" : "评论记录读取失败，点击重试");
    }
  });
  const resolvePost = (subject: Subject) => run(async () => {
    const id = await host.call<string>("vod.query", {
      action: "commentDynamicId", subject, roleRevision: props.revision,
    });
    if (alive) props.openPost(id);
  });
  function source(subject: Subject) {
    if ("video" in subject) return <Action quiet label="查看视频" disabled={busy()} run={() => props.open("av" + subject.video)} />;
    if ("article" in subject) return <Action quiet label="查看专栏" disabled={busy()} run={() => props.open("cv" + subject.article)} />;
    if ("course" in subject) return <Action quiet label="查看课堂" disabled={busy()} run={() => props.open("pugvep" + subject.course)} />;
    if ("match" in subject) return <Action quiet label="查看比赛" disabled={busy()} run={() => props.openMatch(subject.match)} />;
    if ("audio" in subject || "music" in subject) return null;
    return <Action quiet label="查看动态" disabled={busy()} run={() => void resolvePost(subject)} />;
  }
  void load();
  return <View style={{ flex: 1 }}>
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", paddingHorizontal: 12 }}>
      <Action quiet label="导出" disabled={busy() || !rows().length} run={() => transfer.set("导出")} />
      <Action quiet label="导入" disabled={busy()} run={() => transfer.set("导入")} />
      {!!rows().length && <Action quiet label="清空记录" disabled={busy()} run={() => pending.set({ clear: true })} />}
    </View>
    {!!error() && <Action label={error()} run={() => void load()} />}
    {!!notice() && <Text style={{ paddingHorizontal: 16, color: color.text }}>{notice()}</Text>}
    {!busy() && !error() && !rows().length && <Text style={{ color: color.outline, alignSelf: "center", marginTop: 40 }}>暂无评论记录</Text>}
    <List scrollbar={showScrollbars} each={rows()} keyExtractor={item => item.id} estimatedItemSize={140} style={{ flex: 1 }}
      onRefresh={() => void load()} refreshing={busy()}>
      {(item) => <View style={{ padding: 16, borderBottomWidth: 1, borderColor: color.outlineVariant }}>
        <CommentBody item={item()} preview={props.preview} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
          {source(item().subject)}
          <Action quiet label="查看评论" disabled={busy()} run={() => props.openDiscussion(item().subject)} />
          <Action quiet label="移除记录" disabled={busy()} run={() => pending.set({ remove: item().id })} />
        </View>
      </View>}
    </List>
    {transfer() && <ConfirmDialog title={transfer() + "评论记录"} cancel={cancel}
      confirmLabel={transfer() === "导入" ? "从本地文件导入" : "导出文件至本地"} confirm={() => void exchange(true)}>
      <Action quiet label={transfer() === "导入" ? "从剪贴板导入" : "导出至剪贴板"} run={() => void exchange(false)} />
    </ConfirmDialog>}
    {preview() && <ConfirmDialog title="导入评论记录？" cancel={cancel} confirmLabel="确认导入" confirm={() => void commit()}
      message={"当前主账号导入 " + preview()!.summary.imported + " 条，跳过 " + preview()!.summary.skipped + " 条。同一条评论将更新本机副本。"} />}
    {pending() && <ConfirmDialog title={"clear" in pending()! ? "清空本机评论记录？" : "移除这条本机记录？"}
      message="仅移除当前账号在本机保存的评论副本。" confirmLabel="确认移除" cancel={cancel}
      confirm={() => void load(pending()!)} />}
  </View>;
}
