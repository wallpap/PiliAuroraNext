import { Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";

import { Surface, SwitchArt } from "./Paint";

const orders = [
  ["totalrank", "默认排序"], ["click", "播放多"], ["pubdate", "新发布"],
  ["dm", "弹幕多"], ["stow", "收藏多"], ["scores", "评论多"],
] as const;
const durations = ["全部时长", "0–10 分钟", "10–30 分钟", "30–60 分钟", "60 分钟以上"];
const periods = [[0, "不限时间"], [1, "最近一天"], [7, "最近一周"], [180, "最近半年"]] as const;
// Search uses the legacy tids, not the ranking category ids.
const zones = [
  [0, "全部分区"], [1, "动画"], [13, "番剧"], [167, "国创"], [3, "音乐"], [129, "舞蹈"],
  [4, "游戏"], [36, "知识"], [188, "科技"], [234, "运动"], [223, "汽车"], [160, "生活"],
  [221, "美食"], [217, "动物"], [119, "鬼畜"], [115, "时尚"], [202, "资讯"], [5, "娱乐"],
  [181, "影视"], [177, "记录"], [23, "电影"], [11, "电视"],
] as const;

// Keep identifiers as strings, including those outside JavaScript's safe integer range.
export function creatorUid(value: string) {
  const id = value.trim();
  return /^[1-9][0-9]{0,19}$/.test(id) && (id.length < 20 || id <= "18446744073709551615") ? id : null;
}

export type VideoFilters = {
  order: (typeof orders)[number][0];
  duration: number;
  days: (typeof periods)[number][0];
  tids: number;
  titleOnly: boolean;
  creatorUid?: string;
};
export const defaults: VideoFilters = { order: "totalrank", duration: 0, days: 0, tids: 0, titleOnly: false };

// Resolve local calendar days once per search, not again on retries or after midnight.
export function searchParameters(filters: VideoFilters, now = new Date()) {
  const { days, ...params } = filters;
  if (!days) return params;
  const midnight = (offset: number) => Math.floor(new Date(
    now.getFullYear(), now.getMonth(), now.getDate() + offset,
  ).getTime() / 1000);
  return { ...params, pubBegin: midnight(1 - days), pubEnd: midnight(1) - 1 };
}

export function filterSummary(filters: VideoFilters) {
  return [
    filters.creatorUid && `UID ${filters.creatorUid}`,
    orders.find(([key]) => key === filters.order)?.[1],
    filters.titleOnly && "仅匹配标题",
    !!filters.days && periods.find(([value]) => value === filters.days)?.[1],
    !!filters.duration && durations[filters.duration],
    !!filters.tids && zones.find(([id]) => id === filters.tids)?.[1],
  ].filter(Boolean).join(" · ");
}

const groups = [["all", "全部用户"], ["up", "UP主"], ["common", "普通用户"], ["verified", "认证用户"]] as const;
const userOrders = [
  ["default", "默认排序"], ["fansDesc", "粉丝从多到少"], ["fansAsc", "粉丝从少到多"],
  ["levelDesc", "等级从高到低"], ["levelAsc", "等级从低到高"],
] as const;
export type UserFilters = { group: (typeof groups)[number][0]; order: (typeof userOrders)[number][0] };
export const userDefaults: UserFilters = { group: "all", order: "default" };
export const userSummary = (filters: UserFilters) => [
  groups.find(([key]) => key === filters.group)?.[1], userOrders.find(([key]) => key === filters.order)?.[1],
].join(" · ");

function FilterChip(props: { label: string; selected: boolean; run: () => void }) {
  return (
    <Button accessibilityLabel={props.label} selected={props.selected} onPress={props.run}
      style={{ height: 44, justifyContent: "center", borderRadius: 18, borderWidth: 2, borderColor: "transparent" }}
      focusVisibleStyle={{ borderColor: color.accent }} activeStyle={{ opacity: 0.75 }}
      hoverStyle={{ backgroundColor: color.divider }}>
      <View style={{ height: 34, justifyContent: "center", paddingHorizontal: 13 }}>
        <Surface kind={props.selected ? "selection" : "field"} />
        <Text style={{ color: props.selected ? color.accent : color.secondary, fontSize: 14,
          fontWeight: props.selected ? "600" : "400" }}>{props.label}</Text>
      </View>
    </Button>
  );
}

const row = { flexDirection: "row", flexWrap: "wrap", gap: 4 } as const;
const heading = { color: color.text, fontSize: 16, fontWeight: "600" } as const;

function FilterActions(props: { reset: () => void; apply: () => void; invalid?: boolean }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10, padding: 12,
      borderTopWidth: 1, borderTopColor: color.divider }}>
      <Action label="重置" run={props.reset} />
      <Action label="应用筛选" primary disabled={props.invalid} run={props.apply} />
    </View>
  );
}

export function UserSearchFilters(props: {
  keyword: string;
  current: UserFilters;
  apply: (filters: UserFilters) => void;
}) {
  const draft = signal(props.current);
  return (
    <View style={{ flex: 1, width: "100%", maxWidth: 740, alignSelf: "center" }}>
      <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 12 }}>
        <Text style={{ color: color.accent, fontSize: 16 }}>{`搜索结果 · ${props.keyword}`}</Text>
        <Text style={heading}>用户类型</Text>
        <View style={row}>
          {groups.map(([group, label]) => <FilterChip label={label} selected={draft().group === group}
            run={() => draft.set({ ...draft(), group })} />)}
        </View>
        <Text style={heading}>排序</Text>
        <View style={row}>
          {userOrders.map(([order, label]) => <FilterChip label={label} selected={draft().order === order}
            run={() => draft.set({ ...draft(), order })} />)}
        </View>
      </Scroll>
      <FilterActions reset={() => draft.set(userDefaults)} apply={() => props.apply(draft())} />
    </View>
  );
}

export function SearchFilters(props: {
  keyword: string;
  current: VideoFilters;
  apply: (filters: VideoFilters) => void;
}) {
  const draft = signal(props.current);
  const change = (patch: Partial<VideoFilters>) => draft.set({ ...draft(), ...patch });
  const invalidUid = () => !!draft().creatorUid && !creatorUid(draft().creatorUid!);
  return (
    <View style={{ flex: 1, width: "100%", maxWidth: 740, alignSelf: "center" }}>
      <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 12 }}>
        <Text style={{ color: color.accent, fontSize: 16 }}>{`搜索结果 · ${props.keyword}`}</Text>
        {/^[+-]?[0-9]+$/.test(props.keyword) ? (
          <Text style={{ color: color.secondary }}>数字搜索沿用服务端顺序，不限制标题。</Text>
        ) : (
          <>
            <Button accessibilityLabel="仅匹配标题" selected={draft().titleOnly}
              onPress={() => change({ titleOnly: !draft().titleOnly })}
              style={{ minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between",
                paddingHorizontal: 10, borderRadius: 12, backgroundColor: color.surface }}
              focusVisibleStyle={{ backgroundColor: color.divider }} hoverStyle={{ backgroundColor: color.divider }}>
              <Text style={heading}>仅匹配标题</Text>
              <SwitchArt checked={draft().titleOnly} disabled={false} />
            </Button>
            <Text style={{ color: color.secondary, fontSize: 14 }}>
              开启后，标题须包含所有检索词。无论是否开启，都可用“引号短语”要求连续匹配，用 -词语 排除标题。
            </Text>
          </>
        )}
        <Text style={heading}>排序</Text>
        <View style={row}>
          {orders.map(([order, label]) => <FilterChip label={label} selected={draft().order === order}
            run={() => change({ order })} />)}
        </View>
        <Text style={heading}>发布时间</Text>
        <View style={row}>
          {periods.map(([days, label]) => <FilterChip label={label} selected={draft().days === days}
            run={() => change({ days })} />)}
        </View>
        <Text style={heading}>视频时长</Text>
        <View style={row}>
          {durations.map((label, duration) => <FilterChip label={label} selected={draft().duration === duration}
            run={() => change({ duration })} />)}
        </View>
        <Text style={heading}>投稿者 UID</Text>
        <Input accessibilityLabel="限定投稿者 UID" placeholder="留空不限，只在搜索结果内匹配"
          value={draft().creatorUid ?? ""} onChange={({ value }) => change({ creatorUid: value.trim() || undefined })}
          style={{ minHeight: 44, paddingHorizontal: 12, borderRadius: 8,
            color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary }} />
        {invalidUid() && <Text style={{ color: color.secondary }}>请输入有效的数字 UID</Text>}
        <Text style={heading}>分区</Text>
        <View style={row}>
          {zones.map(([tids, label]) => <FilterChip label={label} selected={draft().tids === tids}
            run={() => change({ tids })} />)}
        </View>
      </Scroll>
      <FilterActions reset={() => draft.set(defaults)} apply={() => props.apply(draft())} invalid={invalidUid()} />
    </View>
  );
}
