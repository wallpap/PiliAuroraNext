import { cleanup, Image, type InputRef, Picker, Scroll, signal, type Signal, Text, View } from "nsh";
import { editRange, type Mention, type MentionMemory, MentionPicker, type Range, replaceRange } from "./DynamicMentions";
import { createTopicSearch, type Topic, TopicIcon, TopicPicker } from "./DynamicTopics";
import { createVoteEditor, DynamicVote, type VoteEditor, type VoteLink } from "./DynamicVote";
import { Button, Input } from "nsh/base";
import { Action, color, showScrollbars } from "./Controls";
import { ConfirmDialog } from "./ConfirmDialog";
import { LineIcon } from "./HomeIcon";

export type RepostTarget = { id: string; author: string; summary: string };
export type DraftPicker = "mention" | "topic" | VoteEditor | null;
export type UploadedPicture = { img_src: string; img_width: number; img_height: number; img_size?: number };
type Attachment = { file: File; preview: string; uploaded?: UploadedPicture };
export type DynamicDraft = {
  repost: RepostTarget | null;
  text: string;
  mentions?: Mention[];
  vote?: VoteLink;
  topic?: Topic;
  pictures: Attachment[];
  phase: "editing" | "sending" | "unknown";
  checked: boolean;
  message: string;
};
export type PublishResult =
  | { state: "published"; id: string | null }
  | { state: "rejected"; message: string }
  | { state: "unknown" };

export function DynamicComposer(props: {
  draft: () => DynamicDraft;
  revision: number;
  choosing: Signal<DraftPicker>;
  changeTopic: (topic?: Topic) => void;
  changeText: (text: string, mentions: Mention[], vote?: VoteLink) => void;
  changePictures: (pictures: Attachment[]) => void;
  submit: () => void;
  discard: () => void;
  viewOwn: () => void;
  resume: () => void;
}) {
  const draft = props.draft;
  const picking = signal(false);
  const confirming = signal(false);
  const pickError = signal("");
  const choosing = props.choosing;
  const voteEditor = () => {
    const picker = choosing();
    return typeof picker === "object" ? picker : null;
  };
  const memory: MentionMemory = { keyword: "", selected: [], offset: 0 };
  const lookup = createTopicSearch(props.revision);
  const editing = () => draft().phase === "editing" && !picking() && !confirming() && !choosing();
  let field: InputRef | undefined;
  let selection: Range = { start: draft().text.length, end: draft().text.length };
  let insertion = selection;
  const choose = (range: Range) => {
    insertion = range;
    choosing.set("mention");
  };
  const change = (text: string) => {
    if (!editing() || draft().text === text) return;
    const range = editRange(draft().text, text, selection);
    const caret = range.end + text.length - draft().text.length;
    const next = replaceRange(draft(), range, text);
    if (draft().vote && !next.vote) pickError.set("投票标题已修改，已移除投票链接");
    props.changeText(text, next.mentions, next.vote);
    selection = { start: caret, end: caret };
    if (text.slice(range.start, caret) === "@") choose({ start: range.start, end: caret });
  };
  const insert = (users: Pick<Mention, "name" | "mid">[]) => {
    if (!alive || choosing() !== "mention" || !users.length) return;
    const { start, end } = insertion;
    const text = draft().text.slice(0, start) + users.map(user => "@" + user.name + " ").join("") + draft().text.slice(end);
    if (Array.from(text).length > 1000) {
      pickError.set("插入后正文超过 1000 字，请减少选择的用户或缩短正文");
      choosing.set(null);
      return;
    }
    const { mentions, caret, vote } = replaceRange(draft(), insertion, text, users);
    const detached = !!draft().vote && !vote;
    props.changeText(text, mentions, vote);
    selection = { start: caret, end: caret };
    pickError.set(detached ? "投票标题已修改，已移除投票链接" : "");
    choosing.set(null);
    field?.focus();
    field?.setSelection(caret);
  };
  let alive = true;
  cleanup(() => { alive = false; });
  const editVote = (remove = false) => {
    const current = draft();
    if (!editing() || current.repost) return;
    const existing = current.vote;
    const range = existing ? { start: existing.start, end: existing.start + existing.title.length } : selection;
    const before = current.text.slice(0, range.start);
    const after = current.text.slice(range.end);
    const insertVote = (saved?: Pick<VoteLink, "id" | "title">) => {
      const trailing = saved ? (existing ? after : " " + after) : after.replace(/^ /, "");
      const text = before + (saved?.title ?? "") + trailing;
      const { mentions } = replaceRange(current, range, text);
      props.changeText(text, mentions, saved && { ...saved, start: range.start });
      const caret = range.start + (saved?.title.length ?? 0) + Number(!existing && !!saved);
      selection = { start: caret, end: caret };
      pickError.set("");
      if (alive) field?.setSelection(caret);
    };
    if (remove && existing) return insertVote();
    const available = 1000 - Array.from(before + after).length - Number(!existing);
    const picker = createVoteEditor(props.revision, existing?.id, available, saved => {
      if (choosing() !== picker) return;
      choosing.set(null);
      if (saved && draft() === current) insertVote(saved);
    });
    choosing.set(picker);
  };
  const pick = async () => {
    const current = draft();
    if (!editing() || current.repost || current.pictures.length >= 9) return;
    picking.set(true);
    pickError.set("");
    const added: Attachment[] = [];
    try {
      const limit = 9 - current.pictures.length;
      const result = await Picker.pickImages({ multiple: limit > 1, limit, maxDimension: 2560 });
      if (!alive || draft() !== current || !result.length) return;
      if (result.length > limit || result.some(({ file }) => !file.size || file.size > 4 * 1024 * 1024)) {
        pickError.set("最多选择 9 张图片，单张不能超过 4 MiB");
        return;
      }
      for (const { file } of result) added.push({ file, preview: URL.createObjectURL(file) });
      props.changePictures([...current.pictures, ...added]);
    } catch {
      for (const picture of added) URL.revokeObjectURL(picture.preview);
      if (alive) pickError.set("无法读取所选图片，请重新选择");
    } finally {
      if (alive) picking.set(false);
    }
  };
  const remove = (preview: string) => {
    if (!editing()) return;
    props.changePictures(draft().pictures.filter((picture) => picture.preview !== preview));
    URL.revokeObjectURL(preview);
    pickError.set("");
  };
  return (
    <>
      {choosing() === "mention" && <MentionPicker revision={props.revision} memory={memory} insert={insert} cancel={() => choosing.set(null)} />}
      {choosing() === "topic" && <TopicPicker lookup={lookup} cancel={() => choosing.set(null)} select={topic => {
        if (!alive || choosing() !== "topic") return;
        props.changeTopic(topic);
        choosing.set(null);
      }} />}
      {voteEditor() && <DynamicVote editor={voteEditor()!} />}
      <View accessibilityElementsHidden={!!choosing()} style={{ display: voteEditor() ? "none" : "flex", flex: 1, width: "100%", maxWidth: 752,
        alignSelf: "center" }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, padding: 10,
        borderBottomWidth: 1, borderBottomColor: color.divider }}>
        {confirming() ? (
          <ConfirmDialog title="丢弃草稿？" message="丢弃后无法恢复这份草稿。"
            cancelLabel="保留草稿" confirmLabel="确认丢弃" cancel={() => confirming.set(false)} confirm={props.discard} />
        ) : (
          <>
            <Action quiet label="丢弃草稿" disabled={draft().phase === "sending" || picking()}
              run={() => confirming.set(true)} />
            <View style={{ flex: 1 }} />
            {draft().phase === "unknown" ? (
              <>
                <Action label="查看我的动态" primary run={props.viewOwn} />
                {draft().checked && <Action label="已核对，继续编辑" run={props.resume} />}
              </>
            ) : (
              <Action label={draft().phase === "sending" ? "正在提交…" : draft().repost ? "确认转发" : "发布动态"}
                primary disabled={!editing() || (!draft().repost && !draft().text.trim() && !draft().pictures.length)}
                run={props.submit} />
            )}
          </>
        )}
      </View>
      <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} keyboardDismissMode="on-drag" contentStyle={{ padding: 16, gap: 12 }}>
        {!!draft().message && <Text style={{ color: color.accent, fontSize: 14, lineHeight: 21 }}>{draft().message}</Text>}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Button accessibilityLabel={draft().topic ? "更换话题" : "选择话题"} disabled={!editing()} hasPopup
            onPress={() => choosing.set("topic")} hoverStyle={{ backgroundColor: color.divider }}
            focusVisibleStyle={{ backgroundColor: color.divider }}
            style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", minHeight: 44,
              paddingHorizontal: 10, borderRadius: 22, gap: 4, backgroundColor: draft().topic ? color.secondaryContainer : color.surface }}>
            <TopicIcon />
            <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 14, color: draft().topic ? color.onSecondaryContainer : color.text }}>
              {draft().topic?.name ?? "选择话题"}
            </Text>
          </Button>
          {!!draft().topic && <Action quiet compact label="移除话题" disabled={!editing()} run={() => props.changeTopic()} />}
        </View>
        <View style={{ backgroundColor: color.surface, borderRadius: 16, padding: 12, gap: 6 }}>
          <Input accessibilityLabel="动态正文" placeholder="说点什么吧"
            multiline maxLength={1000} readonly={!editing()} value={draft().text}
            ref={node => { field = node; }} onSelectionChange={range => { selection = range; }}
            onChange={({ value }) => change(value)}
            style={{ minHeight: 136, maxHeight: 280, fontSize: 16, color: color.text,
              placeholderColor: color.secondary, backgroundColor: "transparent" }} />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Action label="@ 用户" disabled={!editing()} run={() => choose(selection)} />
            {!draft().repost && <Action label={draft().vote ? "编辑投票" : "发起投票"} disabled={!editing()} run={() => editVote()} />}
            {draft().vote && <Action quiet label="移除投票" disabled={!editing()} run={() => editVote(true)} />}
            <View style={{ flex: 1 }} />
            <Text style={{ color: color.secondary, fontSize: 12 }}>{`${Array.from(draft().text).length}/1000`}</Text>
          </View>
        </View>
        {draft().repost ? (
          <View style={{ padding: 12, gap: 6, borderRadius: 12, backgroundColor: color.surface }}>
            <Text style={{ color: color.accent, fontSize: 14 }}>{`转发 ${draft().repost!.author} 的动态`}</Text>
            <Text style={{ color: color.secondary, numberOfLines: 3 }}>{draft().repost!.summary}</Text>
          </View>
        ) : (
          <>
            <Scroll scrollbar={showScrollbars} horizontal style={{ height: 100 }} contentStyle={{ flexDirection: "row", gap: 10 }}>
              <Each of={draft().pictures}>
                {(picture, index) => (
                  <View style={{ width: 100, height: 100, borderRadius: 12, overflow: "hidden" }}>
                    <Image src={picture().preview} style={{ width: 100, height: 100, objectFit: "cover" }} />
                    <Button accessibilityLabel={`移除第 ${index() + 1} 张图片`} disabled={!editing()}
                      onPress={() => remove(picture().preview)} focusVisibleStyle={{ backgroundColor: color.accent }}
                      style={{ position: "absolute", top: 0, right: 0, width: 44, height: 44,
                        alignItems: "center", justifyContent: "center" }}>
                      <View style={{ backgroundColor: "#000000aa", borderRadius: 14, padding: 5 }}>
                        <LineIcon path="M6 6L18 18 M6 18L18 6" stroke="#ffffff" size={18} />
                      </View>
                    </Button>
                  </View>
                )}
              </Each>
              {draft().pictures.length < 9 && <Button accessibilityLabel="添加图片" disabled={!editing()}
                onPress={() => void pick()} hoverStyle={{ backgroundColor: color.divider }}
                focusVisibleStyle={{ borderColor: color.accent }} disabledStyle={{ opacity: 0.45 }}
                style={{ width: 100, height: 100, borderRadius: 12, backgroundColor: color.surface,
                  borderWidth: 1, borderColor: "transparent", alignItems: "center", justifyContent: "center" }}>
                <LineIcon path="M5 12H19 M12 5V19" stroke={color.secondary} size={35} />
              </Button>}
            </Scroll>
            <Text style={{ color: color.secondary, fontSize: 13 }}>
              {`${draft().pictures.length}/9 · 单张最多 4 MiB`}
            </Text>
          </>
        )}
        {!!pickError() && <Text style={{ color: color.text }}>{pickError()}</Text>}
      </Scroll>
      </View>
    </>
  );
}
