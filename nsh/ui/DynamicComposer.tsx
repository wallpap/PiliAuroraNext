import { cleanup, Image, List, Picker, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";

export type RepostTarget = { id: string; author: string; summary: string };
export type UploadedPicture = { img_src: string; img_width: number; img_height: number; img_size?: number };
type Attachment = { file: File; preview: string; uploaded?: UploadedPicture };
export type DynamicDraft = {
  repost: RepostTarget | null;
  text: string;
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
  changeText: (text: string) => void;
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
  const editing = () => draft().phase === "editing" && !picking() && !confirming();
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
    <View style={{ flex: 1, width: "100%", maxWidth: 752, alignSelf: "center" }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, padding: 10,
        borderBottomWidth: 1, borderBottomColor: color.divider }}>
        {confirming() ? (
          <>
            <Text style={{ width: "100%", color: color.text }}>丢弃后无法恢复这份草稿。</Text>
            <Action label="保留草稿" run={() => confirming.set(false)} />
            <Action label="确认丢弃" run={props.discard} />
          </>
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
          <Input accessibilityLabel="动态正文" placeholder={draft().repost ? "写下转发感想（可留空）" : "写下动态"}
            multiline maxLength={1000} readonly={!editing()} value={draft().text}
            onChange={({ value }) => props.changeText(value)}
            style={{ minHeight: 136, maxHeight: 280, fontSize: 16, color: color.text,
              placeholderColor: color.secondary, backgroundColor: "transparent" }} />
          <Text style={{ color: color.secondary, fontSize: 12, textAlign: "right" }}>
            {`${Array.from(draft().text).length}/1000`}
          </Text>
        </View>
        {draft().repost ? (
          <View style={{ padding: 12, gap: 6, borderRadius: 12, backgroundColor: color.surface }}>
            <Text style={{ color: color.accent, fontSize: 14 }}>{`转发 ${draft().repost!.author} 的动态`}</Text>
            <Text style={{ color: color.secondary, numberOfLines: 3 }}>{draft().repost!.summary}</Text>
          </View>
        ) : (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Action label="添加图片" disabled={!editing() || draft().pictures.length >= 9} run={() => void pick()} />
              <Text style={{ flex: 1, color: color.secondary, fontSize: 13 }}>
                {`${draft().pictures.length}/9 · 单张最多 4 MiB`}
              </Text>
            </View>
            {!!draft().pictures.length && (
              <List horizontal each={draft().pictures} keyExtractor={(picture) => picture.preview}
                estimatedItemSize={100} style={{ height: 100 }} contentStyle={{ gap: 8 }}>
                {(picture, index) => (
                  <View style={{ width: 100, height: 100, borderRadius: 12, overflow: "hidden" }}>
                    <Image src={picture().preview} style={{ width: 100, height: 100, objectFit: "cover" }} />
                    <Button accessibilityLabel={`移除第 ${index() + 1} 张图片`} disabled={!editing()}
                      onPress={() => remove(picture().preview)} focusVisibleStyle={{ backgroundColor: color.accent }}
                      style={{ position: "absolute", top: 0, right: 0, width: 44, height: 44,
                        alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ color: "#ffffff", backgroundColor: "#000000aa", borderRadius: 14,
                        width: 28, lineHeight: 28, textAlign: "center", fontSize: 19 }}>×</Text>
                    </Button>
                  </View>
                )}
              </List>
            )}
            {!!pickError() && <Text style={{ color: color.text }}>{pickError()}</Text>}
          </>
        )}
      </Scroll>
    </View>
  );
}
