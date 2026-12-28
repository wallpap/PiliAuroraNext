import { computed, Overlay, Scroll, signal, Text, View, type ViewRef, windowSize } from "nsh";
import { Button, DatePicker, Input, type CalendarEntry } from "nsh/base";
import { Action, color } from "./Controls";

import { Surface, SwitchArt } from "./Paint";
import { LineIcon } from "./HomeIcon";
import { Hint } from "./Hint";
import type { createDiscoverySession } from "./DiscoverySession";

const orders = [
  ["totalrank", "默认排序"], ["click", "播放多"], ["pubdate", "新发布"],
  ["dm", "弹幕多"], ["stow", "收藏多"], ["scores", "评论多"],
] as const;
const durations = ["全部时长", "0–10 分钟", "10–30 分钟", "30–60 分钟", "60 分钟以上"];
const periods = [[0, "不限"], [1, "最近一天"], [7, "最近一周"], [180, "最近半年"]] as const;
// Search uses the legacy tids, not the ranking category ids.
const zones = [
  [0, "全部"], [1, "动画"], [13, "番剧"], [167, "国创"], [3, "音乐"], [129, "舞蹈"],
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
  range?: { begin: string; end: string };
  tids: number;
  titleOnly: boolean;
  creatorUid?: string;
};
export const defaults: VideoFilters = { order: "totalrank", duration: 0, days: 0, tids: 0, titleOnly: false };

export function videoFiltered(filters: VideoFilters) {
  return filters.order !== defaults.order || filters.titleOnly || !!filters.creatorUid || !!filters.duration
    || !!filters.tids || !!filters.days || !!filters.range;
}

function localDay(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function parseDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return localDay(date) === value ? date : null;
}

const firstDay = "2009-06-26";

function rangeError(range: VideoFilters["range"], now: Date) {
  if (!range) return "";
  if (!parseDay(range.begin) || !parseDay(range.end)) return "请输入有效日期，格式为 YYYY-MM-DD";
  if (range.begin < firstDay || range.end > localDay(now)) return `日期须在 ${firstDay} 至今天之间`;
  return range.begin > range.end ? "开始日期不能晚于结束日期" : "";
}

// Resolve local calendar days once per search, not again on retries or after midnight.
export function searchParameters(filters: VideoFilters, now = new Date()) {
  const { days, range, ...params } = filters;
  if (range) {
    const error = rangeError(range, now);
    if (error) throw new Error(error);
    const pubBegin = parseDay(range.begin)!.getTime() / 1000;
    const pubEnd = parseDay(range.end)!.setHours(23, 59, 59, 0) / 1000;
    return { ...params, pubBegin, pubEnd };
  }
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
    filters.range && [filters.range.begin, filters.range.end].join(" 至 "),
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
      <View style={{ height: 32, justifyContent: "center", paddingHorizontal: 8 }}>
        <Surface kind={props.selected ? "selection" : "field"} />
        <Text style={{ color: props.selected ? color.accent : color.secondary, fontSize: 14,
          fontWeight: props.selected ? "600" : "400" }}>{props.label}</Text>
      </View>
    </Button>
  );
}

const row = { flexDirection: "row", flexWrap: "wrap", columnGap: 4, rowGap: 0 } as const;
const heading = { color: color.text, fontSize: 16, fontWeight: "600" } as const;
const field = { minHeight: 44, paddingHorizontal: 12, borderRadius: 8,
  color: color.text, backgroundColor: color.surface, placeholderColor: color.secondary } as const;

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

const articleOrders = [
  ["totalrank", "综合排序"], ["pubdate", "最新发布"], ["click", "最多点击"],
  ["attention", "最多喜欢"], ["scores", "最多评论"],
] as const;
const articleZones = [
  [0, "全部分区"], [2, "动画"], [1, "游戏"], [28, "影视"], [3, "生活"],
  [29, "兴趣"], [16, "轻小说"], [17, "科技"], [41, "笔记"],
] as const;
export type ArticleFilters = {
  order: (typeof articleOrders)[number][0];
  categoryId: (typeof articleZones)[number][0];
};
export const articleDefaults: ArticleFilters = { order: "totalrank", categoryId: 0 };
export const articleSummary = (filters: ArticleFilters) => [
  articleOrders.find(([order]) => order === filters.order)?.[1],
  articleZones.find(([id]) => id === filters.categoryId)?.[1],
].join(" · ");

export function ArticleSearchFilters(props: {
  keyword: string;
  current: ArticleFilters;
  apply: (filters: ArticleFilters) => void;
}) {
  const draft = signal(props.current);
  return (
    <View style={{ flex: 1, width: "100%", maxWidth: 740, alignSelf: "center" }}>
      <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 12 }}>
        <Text style={{ color: color.accent, fontSize: 16 }}>{`搜索结果 · ${props.keyword}`}</Text>
        <Text style={heading}>排序</Text>
        <View style={row}>
          {articleOrders.map(([order, label]) => <FilterChip label={label} selected={draft().order === order}
            run={() => draft.set({ ...draft(), order })} />)}
        </View>
        <Text style={heading}>分区</Text>
        <View style={row}>
          {articleZones.map(([categoryId, label]) => <FilterChip label={label} selected={draft().categoryId === categoryId}
            run={() => draft.set({ ...draft(), categoryId })} />)}
        </View>
      </Scroll>
      <FilterActions reset={() => draft.set(articleDefaults)} apply={() => props.apply(draft())} />
    </View>
  );
}

function calendarLabel(item: CalendarEntry) {
  switch (item.kind) {
    case "previous": return "‹";
    case "next": return "›";
    case "weekday": return "日一二三四五六"[item.value];
    case "monthToggle": case "month": return item.month + "月";
    case "yearToggle": return item.year + "年";
    default: return String(item.value);
  }
}

function DateField(props: {
  label: string; value: string; min: string; max: string; change: (value: string) => void;
}) {
  return (
    <View style={{ flexGrow: 1, flexBasis: 172, gap: 4 }}>
      <Text style={{ color: color.secondary }}>{props.label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: color.surface, borderRadius: 8 }}>
        <Input accessibilityLabel={props.label} placeholder="YYYY-MM-DD" style={{ ...field, flex: 1 }}
          value={props.value} onChange={({ value }) => props.change(value.trim())} />
        <DatePicker accessibilityLabel={"选择" + props.label} dateFormat="%Y-%m-%d"
          trigger={<View style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 10 }}>
            <Text style={{ color: color.accent }}>日历</Text>
          </View>}
          value={parseDay(props.value) && props.value >= props.min && props.value <= props.max ? props.value : null}
          defaultMonth={props.max}
          disabledMatcher={{ before: props.min, after: props.max }}
          yearRange={[Number(props.min.slice(0, 4)), Number(props.max.slice(0, 4)) + 1]}
          previousAccessibilityLabel="上一页" nextAccessibilityLabel="下一页"
          popupStyle={{ backgroundColor: color.surface, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: color.divider }}
          calendarStyle={{ width: 266 }} headerStyle={{ flexDirection: "row", justifyContent: "space-between" }}
          rowStyle={{ flexDirection: "row" }} itemClass="selected:bg-[#455022] disabled:opacity-30 focus-visible:bg-[#384318]"
          itemStyle={{ flex: 1, minHeight: 38, alignItems: "center", justifyContent: "center", borderRadius: 10 }}
          renderItem={item => <Text style={{ color: item.today ? color.accent : color.text, fontSize: 14 }}>{calendarLabel(item)}</Text>}
          onChange={({ value }) => { if (typeof value === "string") props.change(value); }} />
      </View>
    </View>
  );
}

// Match the native search reader's direct IDs without rounding 64-bit values.
function directQuery(keyword: string) {
  if (/^BV[a-zA-Z0-9]{10}$/.test(keyword)) return true;
  if (keyword.startsWith("av")) return !!creatorUid(keyword.slice(2).replace(/^0+/, ""));
  if (!/^[+-]?[0-9]+$/.test(keyword)) return false;
  const digits = keyword.replace(/^[+-]?0*/, "");
  const limit = keyword.startsWith("-") ? "9223372036854775808" : "9223372036854775807";
  return digits.length < limit.length || (digits.length === limit.length && digits <= limit);
}
const tool = { height: 44, justifyContent: "center", alignItems: "center", borderRadius: 10 } as const;
const highlight = { backgroundColor: color.divider };

export function VideoSearchBar(props: { session: ReturnType<typeof createDiscoverySession> }) {
  const { search, videoFilters, editing, quickFilter, sorting: expanded } = props.session;
  const close = () => expanded.set(false);
  const orderLabel = () => orders.find(([key]) => key === videoFilters().order)![1];
  let anchor: ViewRef | undefined;
  return <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
    <Button ref={node => { anchor = node; }} accessibilityLabel="排序" accessibilityDescription={orderLabel()}
      hasPopup expanded={expanded()} tooltip={<Hint label="排序" />} onPress={() => expanded.set(!expanded())}
      style={{ ...tool, flexDirection: "row", gap: 4, paddingHorizontal: 8 }} hoverStyle={highlight} focusVisibleStyle={highlight}>
      <Text style={{ fontSize: 14, fontWeight: "500", color: color.accent }}>{orderLabel()}</Text>
      <LineIcon size={16} stroke={color.accent} path="M6 9L12 15L18 9" />
    </Button>
    {expanded() && <Overlay anchor={anchor} align="start" margin={8} offset={2} onCancel={close} onPressOutside={close}
      style={{ width: 144, maxHeight: "90%", padding: 6, borderRadius: 12, borderWidth: 1,
        borderColor: color.divider, backgroundColor: color.surface }}>
      <Scroll style={{ flexShrink: 1, minHeight: 0 }}>
        {orders.map(([order, label]) => <Button accessibilityLabel={label} selected={videoFilters().order === order}
          style={{ ...tool, flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 12 }}
          hoverStyle={highlight} focusVisibleStyle={highlight} onPress={() => { close(); quickFilter({ order }); }}>
          <Text style={{ fontSize: 14, color: videoFilters().order === order ? color.accent : color.text }}>{label}</Text>
          {videoFilters().order === order && <LineIcon size={18} stroke={color.accent} path="M4 12L9 17L20 6" />}
        </Button>)}
      </Scroll>
    </Overlay>}
    <View style={{ flexDirection: "row", gap: 4 }}>
      {!directQuery(search()!.keyword) && <Button accessibilityLabel={editing() ? undefined : "仅匹配标题"}
        accessible={!editing()} disabled={editing()} selected={videoFilters().titleOnly}
        style={tool} hoverStyle={highlight} focusVisibleStyle={highlight}
        onPress={() => quickFilter({ titleOnly: !videoFilters().titleOnly })}>
        <View style={{ height: 34, justifyContent: "center", paddingHorizontal: 12, borderRadius: 8, borderWidth: 1,
          borderColor: videoFilters().titleOnly ? color.accent : color.divider }}>
          <Text style={{ fontSize: 14, color: videoFilters().titleOnly ? color.accent : color.text }}>仅匹配标题</Text>
        </View>
      </Button>}
      <Button accessibilityLabel="筛选" hasPopup expanded={editing()} tooltip={<Hint label="筛选" />}
        style={{ ...tool, width: 44 }} onPress={() => editing.set(true)} hoverStyle={highlight} focusVisibleStyle={highlight}>
        <LineIcon size={20} stroke={videoFiltered(videoFilters()) ? color.accent : color.secondary} path="M3 7H21M6 12H18M10 17H14" />
      </Button>
    </View>
  </View>;
}

export function SearchFilters(props: {
  keyword: string;
  cancel: () => void;
  current: VideoFilters;
  apply: (filters: VideoFilters) => void;
}) {
  const draft = signal(props.current);
  const change = (patch: Partial<VideoFilters>) => draft.set({ ...draft(), ...patch });
  const invalidUid = () => !!draft().creatorUid && !creatorUid(draft().creatorUid!);
  const dateError = () => rangeError(draft().range, new Date());
  // Keep both inputs mounted while typing, even when the date is incomplete.
  const editingRange = computed(() => !!draft().range);
  const now = new Date();
  const initialRange = { begin: localDay(new Date(now.getFullYear(), now.getMonth(), 1)), end: localDay(now) };
  const previousRange = signal(initialRange);
  const preset = (days: VideoFilters["days"]) => {
    if (draft().range) previousRange.set(draft().range!);
    change({ days, range: undefined });
  };
  const custom = () => change({ days: 0, range: previousRange() });
  const bound = (day: string, fallback: string) =>
    parseDay(day) && day >= firstDay && day <= localDay(new Date()) ? day : fallback;
  return (
    <Overlay onCancel={props.cancel} style={{ top: 0, bottom: 0, left: 0, right: 0,
      paddingTop: "calc(env(safe-area-inset-top) + 8px)", paddingBottom: "env(keyboard-inset-height)",
      alignItems: "center", justifyContent: "flex-end", backgroundColor: "#05060a99" }}>
      <Button testID="search-filter-backdrop" accessible={false} focusable={false} onPress={props.cancel}
        style={{ position: "absolute", top: 0, left: 0, bottom: 0, right: 0 }} />
      <View testID="search-filter-sheet" style={{ width: "100%", maxWidth: Math.min(640, windowSize().height), maxHeight: "84%", minHeight: 0,
        borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingBottom: "env(safe-area-inset-bottom)",
        backgroundColor: color.surface, borderWidth: 1, borderColor: color.divider }}>
        <Scroll style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ padding: 14, gap: 8 }}>
          <Text style={heading}>发布时间</Text>
          <View style={row}>
            {periods.map(([days, label]) => <FilterChip label={label} selected={!draft().range && draft().days === days}
              run={() => preset(days)} />)}
          </View>
          {editingRange() ? <View style={row}>
            <DateField label="开始日期" value={draft().range!.begin} min={firstDay}
              max={bound(draft().range!.end, localDay(new Date()))}
              change={begin => change({ range: { ...draft().range!, begin } })} />
            <DateField label="结束日期" value={draft().range!.end} max={localDay(new Date())}
              min={bound(draft().range!.begin, firstDay)}
              change={end => change({ range: { ...draft().range!, end } })} />
          </View> : <Button accessibilityLabel="自定义" onPress={custom} style={{ flexDirection: "row", gap: 8,
            minHeight: 44, alignItems: "center" }} focusVisibleStyle={highlight} hoverStyle={highlight}>
            <Text style={{ flex: 1, textAlign: "center", color: color.secondary, paddingVertical: 8,
              backgroundColor: color.divider, borderRadius: 8 }}>{previousRange().begin}</Text>
            <Text style={{ color: color.text, fontSize: 13 }}>至</Text>
            <Text style={{ flex: 1, textAlign: "center", color: color.secondary, paddingVertical: 8,
              backgroundColor: color.divider, borderRadius: 8 }}>{previousRange().end}</Text>
          </Button>}
          {!!dateError() && <Text style={{ color: color.secondary }}>{dateError()}</Text>}
          <Text style={heading}>内容时长</Text>
          <View style={row}>
            {durations.map((label, duration) => <FilterChip label={label} selected={draft().duration === duration}
              run={() => change({ duration })} />)}
          </View>
          <Text style={heading}>内容分区</Text>
          <View style={row}>
            {zones.map(([tids, label]) => <FilterChip label={label} selected={draft().tids === tids}
              run={() => change({ tids })} />)}
          </View>
          <Text style={heading}>投稿者 UID</Text>
          <Input accessibilityLabel="限定投稿者 UID" placeholder="留空不限，只在搜索结果内匹配"
            value={draft().creatorUid ?? ""} onChange={({ value }) => change({ creatorUid: value.trim() || undefined })}
            style={field} />
          {invalidUid() && <Text style={{ color: color.secondary }}>请输入有效的数字 UID</Text>}
          {directQuery(props.keyword) ? (
            <Text style={{ color: color.secondary }}>数字或视频编号搜索沿用服务端顺序，不限制标题。</Text>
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
        </Scroll>
        <View style={{ flexDirection: "row", alignItems: "center", padding: 8, gap: 8,
          borderTopWidth: 1, borderTopColor: color.divider }}>
          <Action label="取消" accessibilityLabel="取消筛选" quiet run={props.cancel} />
          <View style={{ flex: 1 }} />
          <Action label="重置" run={() => { previousRange.set(initialRange); draft.set(defaults); }} />
          <Action label="应用筛选" primary disabled={invalidUid() || !!dateError()} run={() => props.apply(draft())} />
        </View>
      </View>
    </Overlay>
  );
}
