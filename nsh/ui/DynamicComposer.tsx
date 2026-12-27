import { cleanup, Image, type InputRef, Picker, Scroll, signal, type Signal, Text, View } from "nsh";
import { editRange, type Mention, type MentionMemory, MentionPicker, type Range, replaceRange } from "./DynamicMentions";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";
import { ConfirmDialog } from "./ConfirmDialog";
import { LineIcon } from "./HomeIcon";

export type RepostTarget = { id: string; author: string; summary: string };
export type UploadedPicture = { img_src: string; img_width: number; img_height: number; img_size?: number };
type Attachment = { file: File; preview: string; uploaded?: UploadedPicture };
export type DynamicDraft = {
  repost: RepostTarget | null;
  text: string;
  mentions?: Mention[];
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
  choosing: Signal<boolean>;
  changeText: (text: string, mentions: Mention[]) => void;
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
  const memory: MentionMemory = { keyword: "", selected: [], offset: 0 };
  const editing = () => draft().phase === "editing" && !picking() && !confirming() && !choosing();
  let field: InputRef | undefined;
  let selection: Range = { start: draft().text.length, end: draft().text.length };
  let insertion = selection;
  const choose = (range: Range) => {
    insertion = range;
    choosing.set(true);
  };
  const change = (text: string) => {
    if (!editing() || draft().text === text) return;
    const range = editRange(draft().text, text, selection);
    const caret = range.end + text.length - draft().text.length;
    const next = replaceRange(draft(), range, text);
    props.changeText(text, next.mentions);
    selection = { start: caret, end: caret };
    if (text.slice(range.start, caret) === "@") choose({ start: range.start, end: caret });
  };
  const insert = (users: Pick<Mention, "name" | "mid">[]) => {
    if (!alive || !choosing() || !users.length) return;
    const { start, end } = insertion;
    const text = draft().text.slice(0, start) + users.map(user => "@" + user.name + " ").join("") + draft().text.slice(end);
    if (Array.from(text).length > 1000) {
      pickError.set("插入后正文超过 1000 字，请减少选择的用户或缩短正文");
      choosing.set(false);
      return;
    }
    const { mentions, caret } = replaceRange(draft(), insertion, text, users);
    props.changeText(text, mentions);
    selection = { start: caret, end: caret };
    pickError.set("");
    choosing.set(false);
    field?.focus();
    field?.setSelection(caret);
  };
  let alive = true;
  cleanup(() => { alive = false; });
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
      {choosing() && <MentionPicker revision={props.revision} memory={memory} insert={insert} cancel={() => choosing.set(false)} />}
      <View accessibilityElementsHidden={choosing()} style={{ flex: 1, width: "100%", maxWidth: 752,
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
      <Scroll style={{ flex: 1 }} keyboardDismissMode="on-drag" contentStyle={{ padding: 16, gap: 12 }}>
        {!!draft().message && <Text style={{ color: color.accent, fontSize: 14, lineHeight: 21 }}>{draft().message}</Text>}
        <View style={{ backgroundColor: color.surface, borderRadius: 16, padding: 12, gap: 6 }}>
          <Input accessibilityLabel="动态正文" placeholder="说点什么吧"
            multiline maxLength={1000} readonly={!editing()} value={draft().text}
            ref={node => { field = node; }} onSelectionChange={range => { selection = range; }}
            onChange={({ value }) => change(value)}
            style={{ minHeight: 136, maxHeight: 280, fontSize: 16, color: color.text,
              placeholderColor: color.secondary, backgroundColor: "transparent" }} />
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Action label="@ 用户" disabled={!editing()} run={() => choose(selection)} />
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
            <Scroll horizontal style={{ height: 100 }} contentStyle={{ flexDirection: "row", gap: 10 }}>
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
