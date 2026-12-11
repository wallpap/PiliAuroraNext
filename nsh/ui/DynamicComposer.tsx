import { Scroll, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Action, color } from "./Controls";

export type RepostTarget = { id: string; author: string; summary: string };
export type DynamicDraft = {
  repost: RepostTarget | null;
  text: string;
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
  submit: () => void;
  discard: () => void;
  viewOwn: () => void;
  resume: () => void;
}) {
  const draft = props.draft;
  const editing = () => draft().phase === "editing";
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
        {!!draft().message && <Text style={{ color: color.text }}>{draft().message}</Text>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          {draft().phase === "unknown" ? (
            <>
              <Action label="查看我的动态" primary run={props.viewOwn} />
              {draft().checked && <Action label="已核对，继续编辑" run={props.resume} />}
            </>
          ) : (
            <Action label={draft().phase === "sending" ? "正在提交…" : draft().repost ? "确认转发" : "发布动态"}
              primary disabled={!editing() || (!draft().repost && !draft().text.trim())}
              run={props.submit} />
          )}
          <Action label="丢弃草稿" disabled={draft().phase === "sending"} run={props.discard} />
        </View>
      </View>
    </Scroll>
  );
}
