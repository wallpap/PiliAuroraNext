import { cleanup, Image, Picker, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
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
  const pickError = signal("");
  const editing = () => draft().phase === "editing" && !picking();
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
    <Scroll style={{ flex: 1 }} keyboardDismissMode="on-drag" contentStyle={{ alignItems: "center", padding: 16 }}>
      <View style={{ width: "100%", maxWidth: 720, gap: 12 }}>
        {draft().repost && (
          <View style={{ paddingLeft: 12, gap: 6, borderLeftWidth: 2, borderLeftColor: color.divider }}>
            <Text style={{ color: color.accent, fontSize: 14 }}>{`转发 ${draft().repost!.author} 的动态`}</Text>
            <Text style={{ color: color.secondary, numberOfLines: 3 }}>{draft().repost!.summary}</Text>
          </View>
        )}
        <Input accessibilityLabel="动态正文" placeholder={draft().repost ? "写下转发感想（可留空）" : "写下动态"}
          multiline maxLength={1000} readonly={!editing()} value={draft().text}
          onChange={({ value }) => props.changeText(value)}
          style={{
            minHeight: 136, maxHeight: 280, padding: 12, borderRadius: 8,
            fontSize: 16, color: color.text, backgroundColor: color.surface,
          }}
        />
        {!draft().repost && (
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Each of={draft().pictures}>
                {(picture, index) => (
                  <View style={{ gap: 4 }}>
                    <Image src={picture().preview} style={{ width: 92, height: 92, borderRadius: 8, objectFit: "cover" }} />
                    <Action label="移除" accessibilityLabel={`移除第 ${index() + 1} 张图片`} disabled={!editing()}
                      run={() => remove(picture().preview)} />
                  </View>
                )}
              </Each>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Action label="添加图片" disabled={!editing() || draft().pictures.length >= 9} run={() => void pick()} />
              <Text style={{ flex: 1, color: color.secondary, fontSize: 13 }}>
                {`${draft().pictures.length}/9 · 单张最多 4 MiB`}
              </Text>
            </View>
            {!!pickError() && <Text style={{ color: color.text }}>{pickError()}</Text>}
          </View>
        )}
        {!!draft().message && <Text style={{ color: color.text }}>{draft().message}</Text>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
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
          <Action label="丢弃草稿" disabled={draft().phase === "sending" || picking()} run={props.discard} />
        </View>
      </View>
    </Scroll>
  );
}
