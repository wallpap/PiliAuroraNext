import { cleanup, host, Scroll, signal, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { Action, BackButton, color, Loading, showScrollbars } from "./Controls";
import { SwitchArt } from "./Paint";

const uploads = [
  ["live_playback", "投稿视频列表中展现直播回放"],
  ["charge_video", "投稿视频列表中展现包月充电专属视频"],
  ["lesson_video", "投稿视频列表中展现课堂视频"],
] as const;
const groups = [
  [
    ["fav_video", "公开我的收藏"],
    ["bangumi", "公开我的追番追剧"],
    ["comic", "公开我的追漫"],
    ["coins_video", "公开最近投币的视频"],
    ["likes_video", "公开最近点赞的视频"],
    ["played_game", "公开最近玩过的游戏"],
    ["dress_up", "公开拥有的粉丝装扮"],
    ["disable_following", "公开我的关注列表"],
    ["disable_show_fans", "公开我的粉丝列表"],
  ], [
    ["close_space_medal", "公开佩戴的粉丝勋章"],
    ["only_show_wearing", "勋章墙公开显示所有粉丝勋章"],
    ["disable_show_school", "公开学校信息"],
  ], uploads,
] as const;
type Key = typeof groups[number][number][0];
type Values = Partial<Record<Key, boolean>>;
type Receipt = { state: "saved" | "unknown" } | { state: "rejected"; message: string };

export function SpacePrivacy(props: {
  mid: string; revision: number; hidden: boolean;
  register: (back?: () => void) => void; close: () => void; changed: (uploads: boolean) => void;
}) {
  const owner = { mid: props.mid, roleRevision: props.revision };
  const confirmed = signal<Values>({});
  const changes = signal<Values>({});
  const loading = signal(false);
  const saving = signal(false);
  const review = signal(false);
  const message = signal("");
  let alive = true;
  const dirty = () => Object.keys(changes()).length > 0;
  const disabled = () => saving() || loading() || review();
  const load = async () => {
    if (!alive || loading() || saving()) return;
    loading.set(true);
    message.set("");
    try {
      const values = await host.call<Values>("vod.query", { action: "spacePrivacy", ...owner });
      if (!alive) return;
      confirmed.set(values);
      changes.set({});
      review.set(false);
    } catch (failure) {
      if (alive) message.set(failure instanceof Error ? failure.message : "无法读取空间设置");
    } finally {
      if (alive) loading.set(false);
    }
  };
  const change = (key: Key, checked: boolean) => {
    if (disabled() || confirmed()[key] === undefined) return;
    const next = { ...changes() };
    if (checked === confirmed()[key]) delete next[key];
    else next[key] = checked;
    changes.set(next);
    message.set("");
  };
  const save = async (leave: boolean) => {
    if (!alive || disabled() || !dirty()) return;
    const values = changes();
    saving.set(true);
    message.set("");
    try {
      const result = await host.call<Receipt>("vod.query", { action: "saveSpacePrivacy", ...owner, values });
      if (!alive) return;
      if (result.state === "rejected") return message.set(result.message);
      if (result.state === "saved") {
        confirmed.set({ ...confirmed(), ...values });
        changes.set({});
      } else review.set(true);
    } catch {
      if (!alive) return;
      review.set(true);
    } finally {
      if (alive) saving.set(false);
    }
    props.changed(uploads.some(([key]) => values[key] !== undefined));
    if (!review() && leave && !props.hidden) props.close();
  };
  const back = () => {
    if (saving()) return;
    if (dirty() && !review()) void save(true);
    else props.close();
  };
  props.register(back);
  cleanup(() => { alive = false; props.register(); });
  void load();

  return <View accessibilityElementsHidden={props.hidden} style={{ display: props.hidden ? "none" : "flex",
    flex: 1, flexDirection: "column", width: "100%", maxWidth: 792, alignSelf: "center" }}>
    <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12, minHeight: 58, gap: 6 }}>
      {!props.hidden && <BackButton run={back} />}
      <Text style={{ flex: 1, minWidth: 0, color: color.text, fontSize: 20, fontWeight: "700" }}>空间设置</Text>
      {dirty() && !disabled() && <Action label="撤销" accessibilityLabel="撤销修改" quiet
        run={() => { changes.set({}); message.set(""); }} />}
      <Action label={saving() ? "保存中" : "保存"} quiet="accent" disabled={disabled() || !dirty()} run={() => void save(false)} />
    </View>
    {review() && <Text accessibilityLiveRegion="polite" style={{ paddingHorizontal: 16, color: color.secondary }}>
      保存结果待确认，请重新查询空间设置
    </Text>}
    {!!message() && <Text accessibilityLiveRegion="polite" style={{ paddingHorizontal: 16, color: color.secondary }}>{message()}</Text>}
    {loading() ? <Loading label="正在读取空间设置…" /> : (review() || !Object.keys(confirmed()).length) &&
      <View style={{ justifyContent: "center", paddingVertical: 8 }}>
        <Action label={review() ? "重新查询" : "重试"} run={() => void load()} />
      </View>}
    <Scroll scrollbar={showScrollbars} testID="space-privacy" style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 12, paddingBottom: 28, gap: 12 }}>
      <Each of={groups}>{group => {
        const items = () => group().filter(([key]) => confirmed()[key] !== undefined);
        return <>{!!items().length && <View style={{ flexDirection: "column", backgroundColor: color.surface, borderRadius: 16 }}>
          <Each of={items()}>{(item, index) => {
            const [key, label] = item();
            const checked = () => changes()[key] ?? confirmed()[key] ?? false;
            return <Switch accessibilityLabel={label} checked={checked()} disabled={disabled()}
              onChange={({ checked }) => change(key, checked)} trackStyle={{ display: "none" }}
              style={{ flexDirection: "row", alignItems: "center", minHeight: 50, paddingHorizontal: 14, paddingVertical: 9,
                borderTopWidth: index() ? 1 : 0, borderTopColor: color.divider, borderRadius: 12 }}
              hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
              <Text style={{ flex: 1, minWidth: 0, paddingRight: 12, color: disabled() ? color.secondary : color.text,
                fontSize: 14, lineHeight: 20 }}>{label}</Text>
              <SwitchArt checked={checked()} disabled={disabled()} />
            </Switch>;
          }}</Each>
        </View>}</>;
      }}</Each>
    </Scroll>
  </View>;
}
