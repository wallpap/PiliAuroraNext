import { host, Image, Picker, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color, Loading, showScrollbars } from "./Controls";
import { createSchedule, ScheduleField } from "./DynamicSchedule";
import { LineIcon } from "./HomeIcon";

export type VoteLink = { start: number; title: string; id: string };
type Option = { text: string; image: string };
type VoteDraft = { title: string; description: string; picture: boolean; choices: number; deadline: number; options: Option[] };
type SaveResult = { state: "saved"; id: string } | { state: "rejected"; message: string } | { state: "unknown" };
type Phase = "loading" | "failed" | "editing" | "saving" | "unknown";

function validate(draft: VoteDraft, available: number) {
  if (!draft.title.trim() || draft.title.length > 32) return "请填写 1 至 32 字的投票标题";
  if (Array.from(draft.title).length > available) return "插入投票后正文超过 1000 字，请缩短标题或正文";
  if (draft.description.length > 100) return "投票说明最多 100 字";
  for (const [index, option] of draft.options.entries()) {
    if (!option.text.trim() || option.text.length > 20) return `请为选项 ${index + 1} 填写 1 至 20 字的内容`;
    if (draft.picture && !option.image) return `请为选项 ${index + 1} 添加图片`;
  }
  if (!draft.deadline) return "请填写有效的时间，例如 18:30";
  if (draft.deadline * 1000 - Date.now() < 300000) return "截止时间至少需要五分钟";
  return "";
}

export function createVoteEditor(revision: number, id: string | undefined, available: number,
  close: (saved?: Pick<VoteLink, "id" | "title">) => void) {
  const phase = signal<Phase>(id ? "loading" : "editing");
  const error = signal("");
  const title = signal("");
  const description = signal("");
  const picture = signal(false);
  const choices = signal(1);
  const now = new Date();
  const schedule = createSchedule(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, now.getHours(), now.getMinutes()));
  let nextKey = 0;
  const option = (item: Option = { text: "", image: "" }) => ({ ...item, key: ++nextKey });
  const options = signal([option(), option()]);
  const uploading = signal<number | null>(null);
  let alive = true;
  const editing = () => alive && phase() === "editing";
  const changed = () => error.set("");
  const load = async () => {
    if (!alive || !id) return;
    phase.set("loading");
    changed();
    try {
      const draft = await host.call<VoteDraft>("vod.query", { action: "dynamicVoteDraft", id, roleRevision: revision });
      if (!alive) return;
      title.set(draft.title);
      description.set(draft.description);
      picture.set(draft.picture);
      choices.set(draft.choices);
      schedule.reset(draft.deadline);
      options.set(draft.options.map(option));
      phase.set("editing");
    } catch (cause) {
      if (!alive) return;
      error.set(cause instanceof Error ? cause.message : "读取投票失败");
      phase.set("failed");
    }
  };
  if (id) void load();
  const changeOption = (key: number, patch: Partial<Option>) => {
    if (!editing()) return;
    options.set(options().map(item => item.key === key ? { ...item, ...patch } : item));
    changed();
  };
  const pick = async (key: number) => {
    if (!editing() || uploading() !== null || !picture()) return;
    uploading.set(key);
    changed();
    const current = () => editing() && picture() && options().some(item => item.key === key);
    try {
      const [picked] = await Picker.pickImages({ multiple: false, limit: 1, maxDimension: 2560 });
      if (!current() || !picked) return;
      if (!picked.file.size || picked.file.size > 4 * 1024 * 1024) {
        error.set("请选择不超过 4 MiB 的图片");
        return;
      }
      const bytes = await picked.file.arrayBuffer();
      if (!current()) return;
      const result = await host.call<{ img_src: string }>("vod.query", {
        action: "uploadDynamicPicture", purpose: "vote", data: Buffer.from(bytes).toString("base64"), roleRevision: revision,
      });
      if (current()) changeOption(key, { image: result.img_src.replace(/^http:/, "https:") });
    } catch {
      if (current()) error.set("选项图片上传失败，请重新选择");
    } finally {
      if (alive) uploading.set(null);
    }
  };
  const save = async () => {
    if (!editing() || uploading() !== null || schedule.calendar()) return;
    const draft = { title: title(), description: description(), picture: picture(), choices: choices(),
      deadline: schedule.seconds() ?? 0, options: options().map(item => ({ text: item.text, image: picture() ? item.image : "" })) };
    const message = validate(draft, available);
    if (message) return error.set(message);
    changed();
    phase.set("saving");
    let result: SaveResult;
    try {
      result = await host.call<SaveResult>("vod.query", { action: "saveDynamicVote", id: id ?? null, draft, roleRevision: revision });
    } catch {
      result = { state: "unknown" };
    }
    if (!alive) return;
    if (result.state === "saved" && result.id && (!id || result.id === id)) {
      alive = false;
      close({ id: result.id, title: draft.title });
    } else if (result.state === "rejected") {
      error.set(result.message);
      phase.set("editing");
    } else {
      error.set(id ? "保存结果待确认，请重新读取投票核对" : "创建结果待确认，再次保存可能会重复创建投票");
      phase.set("unknown");
    }
  };
  return {
    id, title, description, picture, choices, options, schedule, error, phase, editing, uploading, changed, changeOption, pick, save,
    retry() {
      if (id) void load();
      else { changed(); phase.set("editing"); }
    },
    add() {
      if (!editing() || options().length >= 20) return;
      options.set([...options(), option()]);
      changed();
    },
    remove(key: number) {
      if (!editing() || options().length <= 2) return;
      options.set(options().filter(item => item.key !== key));
      choices.set(Math.min(choices(), options().length));
      changed();
    },
    back() {
      if (schedule.calendar()) return schedule.calendar.set(false);
      if (!alive || phase() === "saving") return;
      alive = false;
      close();
    },
    dispose() { alive = false; },
  };
}

export type VoteEditor = ReturnType<typeof createVoteEditor>;

function VoteInput(props: {
  label: string; placeholder: string; limit: number; value: string; change: (text: string) => void; readonly: boolean;
}) {
  return <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
    <Text style={{ fontSize: 13, color: color.secondary }}>{props.label}</Text>
    <Input accessibilityLabel={props.label} placeholder={props.placeholder} readonly={props.readonly}
      value={props.value} maxLength={props.limit} onChange={({ value }) => props.change(value)}
      style={{ height: 44, fontSize: 15, backgroundColor: "transparent", placeholderColor: color.secondary, color: color.text }} />
  </View>;
}

export function DynamicVote(props: { editor: VoteEditor }) {
  const editor = props.editor;
  const { id, phase, title, description, picture, options, choices, error, uploading, editing, changed } = editor;
  const form = () => phase() !== "failed" && phase() !== "loading";
  return <View style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 752, alignSelf: "center" }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 6,
      borderBottomWidth: 1, borderBottomColor: color.divider }}>
      <Action quiet label="取消" disabled={phase() === "saving"} run={editor.back} />
      <Text style={{ flex: 1, fontWeight: "600", fontSize: 17, color: color.text }}>{id ? "编辑投票" : "发起投票"}</Text>
      {form() && <Action primary label={phase() === "saving" ? "保存中…" : "保存投票"}
        disabled={!editing() || uploading() !== null} run={() => void editor.save()} />}
    </View>
    {!!error() && <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 6, gap: 8 }}>
      <Text style={{ flex: 1, color: color.error, fontSize: 14 }}>{error()}</Text>
      {phase() === "failed" && <Action quiet label="重试" run={editor.retry} />}
      {phase() === "unknown" && <Action quiet label={id ? "重新读取" : "继续编辑"} run={editor.retry} />}
    </View>}
    {phase() === "loading" && <Loading label="正在读取投票…" />}
    {form() && <Scroll scrollbar={showScrollbars} testID="vote-form" style={{ flex: 1 }} keyboardDismissMode="on-drag"
      contentStyle={{ padding: 16, paddingBottom: 64, gap: 18 }}>
      <View style={{ gap: 10 }}>
        <Text style={{ fontSize: 14, color: color.secondary }}>投票类型</Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {[false, true].map(type => <Action label={type ? "图片投票" : "文字投票"} selected={picture() === type}
            disabled={!editing() || uploading() !== null} run={() => { picture.set(type); changed(); }} />)}
        </View>
      </View>
      <View style={{ backgroundColor: color.surface, padding: 12, gap: 10, borderRadius: 16 }}>
        <VoteInput label="投票标题" placeholder="请填写标题，最多 32 字" limit={32} readonly={!editing()}
          value={title()} change={value => { title.set(value); changed(); }} />
        <View style={{ height: 1, backgroundColor: color.divider }} />
        <VoteInput label="投票说明" placeholder="选填，最多 100 字" limit={100} readonly={!editing()}
          value={description()} change={value => { description.set(value); changed(); }} />
      </View>
      <View style={{ backgroundColor: color.surface, paddingHorizontal: 12, borderRadius: 16 }}>
        <Each of={options()} key={option => option.key}>{(option, index) =>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8,
            borderTopWidth: index() === 0 ? 0 : 1, borderTopColor: color.divider }}>
            {picture() && <Button accessibilityLabel={`选择选项 ${index() + 1} 图片`} disabled={!editing() || uploading() !== null}
              onPress={() => void editor.pick(option().key)} style={{ width: 56, height: 56, borderRadius: 10,
                backgroundColor: color.secondaryContainer, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
              {uploading() === option().key ? <Text style={{ color: color.onSecondaryContainer, fontSize: 13 }}>上传中</Text>
                : option().image ? <Image src={option().image} style={{ width: 56, height: 56, objectFit: "cover" }} />
                : <LineIcon stroke={color.onSecondaryContainer} size={24} path="M5 12H19 M12 5V19" />}
            </Button>}
            <VoteInput label={`选项 ${index() + 1}`} placeholder="最多 20 字" limit={20} value={option().text}
              readonly={!editing()} change={text => editor.changeOption(option().key, { text })} />
            {options().length > 2 && <Action quiet label="删除" accessibilityLabel={`删除选项 ${index() + 1}`}
              disabled={!editing()} run={() => editor.remove(option().key)} />}
          </View>}
        </Each>
        {options().length < 20 && <Action quiet="accent" label="添加选项" disabled={!editing()} run={editor.add} />}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <Text style={{ color: color.secondary, fontSize: 14, flex: 1 }}>单选/多选</Text>
        <Action quiet label="−" accessibilityLabel="减少可选项数" disabled={!editing() || choices() === 1}
          run={() => { choices.set(choices() - 1); changed(); }} />
        <Text style={{ color: color.text, fontSize: 14 }}>{choices() === 1 ? "单选" : `最多选 ${choices()} 项`}</Text>
        <Action quiet label="+" accessibilityLabel="增加可选项数" disabled={!editing() || choices() >= options().length}
          run={() => { choices.set(choices() + 1); changed(); }} />
      </View>
      <ScheduleField label="投票截止时间" schedule={editor.schedule} disabled={!editing()} changed={changed} />
    </Scroll>}
  </View>;
}
