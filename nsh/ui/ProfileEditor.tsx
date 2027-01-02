import { cleanup, Clipboard, host, Image, openUrl, Picker, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { CalendarDialog } from "./CalendarDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { Action, BackButton, color, Loading, showScrollbars } from "./Controls";
import { LineIcon } from "./HomeIcon";
import { LibraryTool } from "./LibraryRow";
import { UserAvatar } from "./UserAvatar";

type Details = {
  mid: string; name: string | null; coins: number | null; sign: string | null;
  sex: number | null; birthday: string | null; face: string | null; canEdit: boolean; canUpload: boolean;
};
type Receipt = { state: "saved" | "unknown" } | { state: "rejected"; message: string };
const labels = { name: "昵称", sign: "个性签名", sex: "性别", birthday: "出生年月", face: "头像" };
type Field = keyof typeof labels;
const sexes = ["保密", "男", "女"];
const links = {
  头像挂件: "https://www.bilibili.com/h5/mall/pendant/home",
  哔哩哔哩认证: "https://account.bilibili.com/official/mobile/home",
};

function today() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("-");
}

export function ProfileEditor(props: {
  mid: string; revision: number; hidden: boolean;
  register: (back?: () => void) => void; close: () => void; updateAvatar: (src: string) => void;
}) {
  const owner = { mid: props.mid, roleRevision: props.revision };
  const details = signal<Details | null>(null);
  const loading = signal(false);
  const saving = signal(false);
  const picking = signal(false);
  const message = signal("");
  const review = signal<Field | null>(null);
  const editing = signal<Field | null>(null);
  const calendar = signal(false);
  const input = signal("");
  let photo: { data: string; preview: string } | undefined;
  let alive = true;
  const busy = () => loading() || saving() || picking();
  const clearPhoto = () => {
    if (photo) URL.revokeObjectURL(photo.preview);
    photo = undefined;
  };
  const close = () => {
    editing.set(null);
    calendar.set(false);
    clearPhoto();
    message.set("");
  };
  const back = () => {
    if (saving()) return;
    if (editing()) close();
    else props.close();
  };
  props.register(back);
  cleanup(() => { alive = false; props.register(); clearPhoto(); });

  const load = async () => {
    if (!alive || busy() || editing()) return;
    loading.set(true);
    message.set("");
    try {
      const next = await host.call<Details>("vod.query", { action: "profileDetails", ...owner });
      if (!alive) return;
      if (next.mid !== owner.mid) throw new Error("账号资料与主账号不符");
      const field = review();
      if (field && next[field] == null) throw new Error("资料尚不完整，请稍后刷新核对");
      details.set(next);
      review.set(null);
      if (next.face) props.updateAvatar(next.face);
    } catch (failure) {
      if (alive) message.set(failure instanceof Error ? failure.message : "无法读取账号资料");
    } finally {
      if (alive) loading.set(false);
    }
  };
  void load();

  const pick = async (source: Details) => {
    const current = () => alive && !props.hidden && details() === source;
    picking.set(true);
    try {
      const [item] = await Picker.pickImages({ multiple: false, limit: 1, maxDimension: 2560 });
      if (!current() || !item) return;
      if (!item.file.size || item.file.size > 4 * 1024 * 1024) return message.set("请选择不超过 4 MiB 的图片");
      const bytes = await item.file.arrayBuffer();
      if (!current()) return;
      const data = Buffer.from(bytes).toString("base64");
      if (item.file.type === "image/gif" || data.startsWith("R0lGOD")) return message.set("头像不能使用 GIF");
      photo = { data, preview: URL.createObjectURL(item.file) };
      editing.set("face");
    } catch {
      if (current()) message.set("无法读取所选图片，请重新选择");
    } finally {
      if (alive) picking.set(false);
    }
  };
  const start = (field: Field) => {
    const source = details();
    if (!source || busy() || editing() || review()) return;
    message.set("");
    if (field === "face") {
      if (!source.canUpload) return message.set("更换头像需要重新登录主账号");
      return void pick(source);
    }
    if (!source.canEdit) return message.set("修改资料需要重新登录主账号");
    if (field === "name") {
      if (!source.name || source.coins == null) return message.set("请先刷新昵称与硬币余额");
      if (source.coins < 6) return message.set("修改昵称需要 6 枚硬币，余额不足");
    }
    input.set(String(source[field] ?? ""));
    editing.set(field);
    calendar.set(field === "birthday");
  };
  const value = () => editing() === "name" ? input().trim() : input();
  const unchanged = (field: Field) => field === "face" ? !photo :
    (field === "name" && !value()) || String(details()?.[field] ?? "") === value();
  const save = async () => {
    const field = editing();
    const source = details();
    if (!alive || !source || !field || busy() || review() || unchanged(field) || calendar()) return;
    const text = value();
    const edit = field === "name" ? { kind: "rename", value: text, from: source.name }
      : field === "face" ? { kind: "avatar", data: photo!.data }
      : { kind: field, value: field === "sex" ? Number(text) : text };
    saving.set(true);
    message.set("");
    let receipt: Receipt;
    let failure = "";
    try {
      receipt = await host.call<Receipt>("vod.query", { action: "editProfile", ...owner, edit });
    } catch (error) {
      if (error instanceof Error) failure = error.message;
      receipt = { state: "unknown" };
    }
    if (!alive) return;
    saving.set(false);
    if (receipt.state === "rejected") return message.set(receipt.message);
    close();
    if (receipt.state !== "saved") {
      message.set(failure);
      review.set(field);
      return;
    }
    if (field === "face") {
      review.set(field);
      return void load();
    }
    const next = { ...source };
    if (field === "name") {
      next.name = text;
      next.coins = Math.max(0, (source.coins ?? 0) - 6);
    } else if (field === "sex") next.sex = Number(text);
    else next[field] = text;
    details.set(next);
    message.set("修改成功");
  };
  const copy = async () => {
    try {
      await Clipboard.writeText(owner.mid);
      if (alive) message.set("已复制 UID");
    } catch {
      if (alive) message.set("复制失败，请重试");
    }
  };
  const visit = async (key: keyof typeof links) => {
    try {
      if ((await openUrl(links[key])).opened) return;
    } catch {}
    if (alive) message.set("无法打开网页，请稍后重试");
  };

  function Row(row: { label: string; field?: Field; text?: string; run?: () => void }) {
    const disabled = () => busy() || (!!row.field && !!review());
    return <Button accessibilityLabel={row.label} accessibilityDescription={row.text} disabled={disabled()}
      onPress={() => row.field ? start(row.field) : row.run?.()} disabledStyle={{ opacity: 0.55 }}
      style={{ flexDirection: "row", gap: 12, alignItems: "center", paddingHorizontal: 14, paddingVertical: 8,
        minHeight: 52, borderRadius: 12 }} hoverStyle={{ backgroundColor: color.divider }}
      focusVisibleStyle={{ backgroundColor: color.divider }}>
      <Text style={{ color: color.text, fontSize: 14 }}>{row.label}</Text>
      <View style={{ flex: 1, minWidth: 0, justifyContent: "flex-end" }}>
        {row.field === "face" ? <UserAvatar src={details()?.face} size={55} /> :
          <Text style={{ color: color.secondary, fontSize: 14, numberOfLines: 1 }}>{row.text ?? ""}</Text>}
      </View>
      {row.label !== "UID" && <LineIcon path="M9 5L16 12 9 19" stroke={color.secondary} size={16} />}
    </Button>;
  }
  const group = () => ({ flexDirection: "column" as const, borderRadius: 16, backgroundColor: color.surface });
  const feedback = () => <Text accessibilityLiveRegion="polite" style={{ color: color.secondary, fontSize: 14 }}>{message()}</Text>;
  return <View accessibilityElementsHidden={props.hidden} style={{ display: props.hidden ? "none" : "flex",
    flex: 1, flexDirection: "column", width: "100%", maxWidth: 792, alignSelf: "center" }}>
    <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12, minHeight: 58, gap: 6 }}>
      {!props.hidden && <BackButton run={back} />}
      <Text style={{ flex: 1, color: color.text, fontSize: 20, fontWeight: "700" }}>编辑资料</Text>
      <LibraryTool name="refresh" label="刷新资料" disabled={busy() || !!editing()} run={() => void load()} />
    </View>
    <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 12, paddingBottom: 28, gap: 12 }}>
      {loading() && <Loading label="正在读取账号资料…" />}
      {!editing() && !!message() && feedback()}
      {!loading() && review() && <Text style={{ color: color.secondary }}>{"请先刷新核对" + labels[review()!] + "修改结果"}</Text>}
      {!loading() && (!details() || review()) && <Action label={review() ? "刷新核对" : "重试"} run={() => void load()} />}
      {details() && <>
        <View style={group()}>
          <Row label="头像" field="face" />
          <Row label="昵称" field="name" text={details()!.name ?? "未设置"} />
          <Row label="性别" field="sex" text={sexes[details()!.sex ?? -1] ?? "未设置"} />
          <Row label="出生年月" field="birthday" text={details()!.birthday || "未设置"} />
          <Row label="个性签名" field="sign" text={details()!.sign || "未设置"} />
        </View>
        <View style={group()}>
          <Row label="头像挂件" text="打开网页" run={() => void visit("头像挂件")} />
          <Row label="UID" text={owner.mid} run={() => void copy()} />
          <Row label="哔哩哔哩认证" text="打开网页" run={() => void visit("哔哩哔哩认证")} />
        </View>
      </>}
    </Scroll>
    {!props.hidden && calendar() && <CalendarDialog testID="birthday-calendar" min="0001-01-01" max={today()}
      value={input() && input() <= today() && input() >= "0001-01-01" ? input() : today()}
      change={day => { input.set(day); calendar.set(false); }} cancel={close} />}
    <Each of={!props.hidden && editing() && !calendar() ? [editing()!] : []}>{item => {
      const field = item();
      return <ConfirmDialog title={"修改" + labels[field]} cancel={back} confirm={() => void save()}
        confirmLabel={saving() ? "提交中" : field === "name" ? "花费 6 枚硬币改名" : field === "face" ? "更换头像" : "确认修改"}
        message={field === "name" ? "当前余额 " + details()!.coins + " 枚硬币" : undefined}
        disabled={saving() || unchanged(field)} cancelLabel={saving() ? null : "取消"}>
        {field === "face" ? <Image src={photo!.preview} accessibilityLabel="待上传的头像"
          style={{ width: 124, height: 124, alignSelf: "center", borderRadius: 62, objectFit: "cover" }} />
          : field === "sex" ? <Each of={[1, 0, 2]}>{sex => <Action label={sexes[sex()]} selected={String(sex()) === input()}
              disabled={saving()} run={() => input.set(String(sex()))} />}</Each>
          : field === "birthday" ? <Action label={input()} disabled={saving()} run={() => calendar.set(true)} />
          : <Input autoFocus accessibilityLabel={"新" + labels[field]} value={input()} readonly={saving()}
              multiline={field === "sign"} maxLength={field === "name" ? 16 : 70}
              onChange={({ value }) => { if (!saving()) input.set(value); }}
              style={{ minHeight: field === "name" ? 46 : 100, padding: 12, fontSize: 15,
                backgroundColor: color.background, color: color.text, borderRadius: 12 }} />}
        {!!message() && feedback()}
      </ConfirmDialog>;
    }}</Each>
  </View>;
}
