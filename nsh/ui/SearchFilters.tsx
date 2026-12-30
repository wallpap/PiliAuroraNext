import { Canvas, cleanup, computed, Overlay, Path2D, safeArea, Scroll, signal, Text, View, type ViewRef, windowSize } from "nsh";
import { Button, Calendar, Input, type CalendarEntry } from "nsh/base";
import { Action, color } from "./Controls";

import { titleRules } from "./SearchAssist";
import { LineIcon } from "./HomeIcon";
import { Hint } from "./Hint";
import type { createDiscoverySession } from "./DiscoverySession";

const orders = [
  ["totalrank", "默认排序"], ["click", "播放多"], ["pubdate", "新发布"],
  ["dm", "弹幕多"], ["stow", "收藏多"], ["scores", "评论多"],
] as const;
const durations = ["全部时长", "0-10分钟", "10-30分钟", "30-60分钟", "60分钟+"];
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
  picked?: { begin: string; end: string; beginSelected: boolean; endSelected: boolean };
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
  const { days, range, picked, ...params } = filters;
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

type Session = ReturnType<typeof createDiscoverySession>;
const row = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;
const heading = () => ({ color: color.text, fontSize: 16, lineHeight: 23 });
const highlight = () => ({ backgroundColor: color.divider });

function FilterChip(props: { label: string; selected: boolean; run: () => void }) {
  // Some hosts measure fallback CJK glyphs as Latin. Reserve one em per Han character.
  const minWidth = Array.from(props.label).reduce((width, char) => {
    if (char === "-") return width + 4;
    return width + (/[0-9+]/.test(char) ? 8 : 14);
  }, 22);
  return <Button accessibilityLabel={props.label} selected={props.selected} onPress={props.run}
    style={{ minWidth, alignItems: "center", paddingHorizontal: 11, paddingVertical: 5, borderRadius: 10,
      backgroundColor: props.selected ? color.secondaryContainer : color.onInverseSurface }}
    focusVisibleStyle={highlight()} activeStyle={{ opacity: 0.75 }} hoverStyle={highlight()}>
    <Text style={{ color: props.selected ? color.onSecondaryContainer : color.secondary,
      fontSize: 14, lineHeight: 20 }}>{props.label}</Text>
  </Button>;
}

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
        <Text style={heading()}>用户类型</Text>
        <View style={row}>
          {groups.map(([group, label]) => <FilterChip label={label} selected={draft().group === group}
            run={() => draft.set({ ...draft(), group })} />)}
        </View>
        <Text style={heading()}>排序</Text>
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
        <Text style={heading()}>排序</Text>
        <View style={row}>
          {articleOrders.map(([order, label]) => <FilterChip label={label} selected={draft().order === order}
            run={() => draft.set({ ...draft(), order })} />)}
        </View>
        <Text style={heading()}>分区</Text>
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
  session: Session; side: "begin" | "end"; value: string; min: string; max: string;
  change: (value: string) => void;
}) {
  const { picker, videoFilters } = props.session;
  const selected = () => !!videoFilters().range && !!videoFilters().picked?.[props.side === "begin" ? "beginSelected" : "endSelected"];
  const opened = () => picker() === props.side;
  const cancel = () => picker.set(null);
  const availableHeight = () => windowSize().height - safeArea().top - safeArea().bottom - 32;
  return <View style={{ flex: 1, minWidth: 0 }}>
    <Button accessibilityLabel={props.side === "begin" ? "选择开始日期" : "选择结束日期"}
      accessibilityDescription={props.value} hasPopup expanded={opened()} onPress={() => picker.set(props.side)}
      style={{ paddingVertical: 5, borderRadius: 10, backgroundColor: selected() ? color.secondaryContainer : color.outline + "1a" }}
      hoverStyle={highlight()} focusVisibleStyle={highlight()}>
      <Text style={{ textAlign: "center", fontSize: 14, lineHeight: 20,
        color: selected() ? color.onSecondaryContainer : color.outline + "cc" }}>{props.value}</Text>
    </Button>
    {opened() && <Overlay onCancel={cancel} style={{ top: 0, bottom: 0, left: 0, right: 0,
      paddingTop: safeArea().top + 8, paddingBottom: safeArea().bottom + 8,
      paddingLeft: safeArea().left + 8, paddingRight: safeArea().right + 8,
      justifyContent: "center", alignItems: "center", backgroundColor: "#0000008a" }}>
      <Button testID="search-calendar-backdrop" accessible={false} focusable={false} onPress={cancel}
        style={{ position: "absolute", top: 0, left: 0, bottom: 0, right: 0 }} />
      <View testID="search-calendar" style={{ width: "100%", maxWidth: 310, maxHeight: "100%", padding: 8,
        borderRadius: 16, backgroundColor: color.surfaceContainerHigh }}>
        <Scroll style={{ flexShrink: 1, minHeight: 0 }}>
          <Calendar value={props.value} disabledMatcher={{ before: props.min, after: props.max }}
            yearRange={[Number(props.min.slice(0, 4)), Number(props.max.slice(0, 4)) + 1]}
            previousAccessibilityLabel="上一页" nextAccessibilityLabel="下一页"
            headerStyle={{ flexDirection: "row", justifyContent: "space-between" }}
            rowStyle={{ flexDirection: "row" }}
            itemClass={"selected:bg-[" + color.secondaryContainer + "] disabled:opacity-30 focus-visible:bg-[" + color.divider + "]"}
            itemStyle={{ flex: 1, minHeight: Math.max(24, Math.min(40, Math.floor(availableHeight() / 8))),
              alignItems: "center", justifyContent: "center", borderRadius: 20 }}
            renderItem={item => <Text style={{ color: item.today ? color.accent : color.text, fontSize: 14 }}>{calendarLabel(item)}</Text>}
            onChange={({ value }) => {
              if (typeof value === "string" && value >= props.min && value <= props.max) props.change(value);
            }} />
        </Scroll>
      </View>
    </Overlay>}
  </View>;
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
const tool = { height: 48, justifyContent: "center", alignItems: "center", borderRadius: 10 } as const;

export function VideoSearchBar(props: { session: Session }) {
  const { search, videoFilters, editing, quickFilter, sorting: expanded } = props.session;
  const close = () => expanded.set(false);
  const orderLabel = () => orders.find(([key]) => key === videoFilters().order)![1];
  const rules = computed(() => titleRules(search()?.keyword ?? ""));
  let anchor: ViewRef | undefined;
  return <View style={{ paddingBottom: 6 }}>
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", columnGap: 8 }}>
      <Button ref={node => { anchor = node; }} accessibilityLabel="排序" accessibilityDescription={orderLabel()}
        hasPopup expanded={expanded()} tooltip={<Hint label="排序" />} onPress={() => expanded.set(!expanded())}
        style={{ ...tool, flexDirection: "row", gap: 4, paddingHorizontal: 8 }} hoverStyle={highlight()} focusVisibleStyle={highlight()}>
        <Text style={{ fontSize: 14, fontWeight: "500", color: color.accent, minWidth: orderLabel().length * 14 }}>{orderLabel()}</Text>
        <Canvas style={{ width: 20, height: 20 }} draw={cx => {
          cx.fillStyle = color.accent;
          cx.fill(new Path2D("M5.8 8.3H14.2L10 12.5Z"));
        }} />
      </Button>
      {expanded() && <Overlay anchor={anchor} align="start" margin={8} offset={2} onCancel={close} onPressOutside={close}
        style={{ width: 144, maxHeight: "90%", padding: 6, borderRadius: 16, borderWidth: 1,
          borderColor: color.divider + "a3", backgroundColor: color.surfaceContainerHigh }}>
        <Scroll style={{ flexShrink: 1, minHeight: 0 }}>
          {orders.map(([order, label]) => <Button accessibilityLabel={label} selected={videoFilters().order === order}
            style={{ ...tool, height: 37, flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 12,
              backgroundColor: videoFilters().order === order ? color.accent + "1f" : "transparent" }}
            hoverStyle={highlight()} focusVisibleStyle={highlight()} onPress={() => { close(); quickFilter({ order }); }}>
            <Text style={{ fontSize: 12, color: videoFilters().order === order ? color.accent : color.text }}>{label}</Text>
            {videoFilters().order === order && <LineIcon size={18} stroke={color.accent} path="M4 12L9 17L20 6" />}
          </Button>)}
          <Button accessibilityLabel="投稿者 UID" style={{ ...tool, height: 37 }} hoverStyle={highlight()}
            focusVisibleStyle={highlight()} onPress={() => {
              close();
              editing.set(true);
              props.session.picker.set("uid");
            }}>
            <Text style={{ fontSize: 12, color: color.text }}>投稿者 UID</Text>
          </Button>
          {videoFiltered(videoFilters()) && <Button accessibilityLabel="重置筛选" style={{ ...tool, height: 37 }}
            hoverStyle={highlight()} focusVisibleStyle={highlight()} onPress={() => { close(); props.session.resetVideo(); }}>
            <Text style={{ fontSize: 12, color: color.text }}>重置筛选</Text>
          </Button>}
        </Scroll>
      </Overlay>}
      <View style={{ flexDirection: "row", gap: 4 }}>
        {!directQuery(search()!.keyword) && /[\p{L}\p{N}]/u.test(search()!.keyword) && <Button accessibilityLabel="仅匹配标题" selected={videoFilters().titleOnly}
          style={tool} hoverStyle={highlight()} focusVisibleStyle={highlight()}
          onPress={() => quickFilter({ titleOnly: !videoFilters().titleOnly })}>
          <View style={{ minWidth: 104, height: 38, justifyContent: "center", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16,
            borderRadius: 8, borderWidth: 1, borderColor: color.outlineVariant,
            backgroundColor: videoFilters().titleOnly ? color.secondaryContainer : "transparent" }}>
            {videoFilters().titleOnly && <LineIcon size={16} stroke={color.onSecondaryContainer} path="M4 12L9 17L20 6" />}
            <Text style={{ fontSize: 14, fontWeight: "500", color: videoFilters().titleOnly ? color.onSecondaryContainer : color.secondary }}>仅匹配标题</Text>
          </View>
        </Button>}
        <Button accessibilityLabel="筛选" accessibilityDescription={filterSummary(videoFilters())} hasPopup expanded={editing()} tooltip={<Hint label="筛选" />}
          style={{ ...tool, width: 48 }} onPress={() => editing.set(true)} hoverStyle={highlight()} focusVisibleStyle={highlight()}>
          <LineIcon size={20} stroke={color.secondary} path="M3 7H21M6 12H18M10 17H14" />
        </Button>
      </View>
    </View>
    {rules().length > 0 && <Scroll horizontal style={{ height: 28 }} contentStyle={{ flexDirection: "row", gap: 6, paddingVertical: 2 }}>
      {rules().map(label => <Text style={{ color: color.secondary, backgroundColor: color.surfaceContainer, fontSize: 12,
        lineHeight: 16, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 8 }}>{label}</Text>)}
    </Scroll>}
  </View>;
}

function CreatorFilter(props: { session: Session }) {
  const { picker, apply, videoFilters } = props.session;
  const value = signal(videoFilters().creatorUid ?? "");
  const invalid = () => !!value() && !creatorUid(value());
  const cancel = () => { picker.set(null); props.session.editing.set(false); };
  const submit = () => {
    if (invalid()) return;
    picker.set(null);
    apply({ filters: { ...videoFilters(), creatorUid: value() || undefined } });
  };
  return <Overlay onCancel={cancel} style={{ top: 0, left: 0, bottom: 0, right: 0, padding: 16,
    paddingBottom: "env(keyboard-inset-height)", justifyContent: "center", alignItems: "center", backgroundColor: "#0000008a" }}>
    <View style={{ width: "100%", maxWidth: 380, padding: 20, gap: 12, borderRadius: 20, backgroundColor: color.surfaceContainerHigh }}>
      <Text style={heading()}>投稿者 UID</Text>
      <Input autoFocus accessibilityLabel="限定投稿者 UID" placeholder="留空不限，只在搜索结果内匹配"
        value={value()} onChange={event => value.set(event.value.trim())} onSubmit={submit}
        style={{ minHeight: 44, color: color.text, backgroundColor: color.background, placeholderColor: color.secondary,
          paddingHorizontal: 12, borderRadius: 8 }} />
      {invalid() && <Text style={{ color: color.error }}>请输入有效的数字 UID</Text>}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Action label="取消" quiet run={cancel} />
        <Action label="确定" primary disabled={invalid()} run={submit} />
      </View>
    </View>
  </Overlay>;
}

export function SearchFilters(props: { session: Session; cancel: () => void }) {
  const { videoFilters, apply, picker } = props.session;
  const now = new Date();
  const today = localDay(now);
  const monthStart = localDay(new Date(now.getFullYear(), now.getMonth(), 1));
  cleanup(() => picker.set(null));
  const begin = () => videoFilters().picked?.begin ?? videoFilters().range?.begin ?? monthStart;
  const end = () => videoFilters().picked?.end ?? videoFilters().range?.end ?? today;
  const choose = (patch: Partial<VideoFilters>) => apply({ filters: { ...videoFilters(), ...patch } });
  const date = (side: "begin" | "end", value: string) => {
    const current = videoFilters();
    const range = { begin: begin(), end: end(), [side]: value };
    const picked = {
      ...range,
      beginSelected: side === "begin" || !!current.picked?.beginSelected,
      endSelected: side === "end" || !!current.picked?.endSelected,
    };
    picker.set(null);
    apply({ filters: { ...current, days: 0, range, picked }, keepOpen: true });
  };
  const drag = signal(0);
  let start: number | undefined;
  let scrollY = 0;
  const reset = () => { start = undefined; drag.set(0); };
  return picker() === "uid" ? <CreatorFilter session={props.session} /> : <Overlay onCancel={props.cancel} style={{ top: 0, bottom: 0, left: 0, right: 0,
    paddingTop: "env(safe-area-inset-top)", alignItems: "center", justifyContent: "flex-end", backgroundColor: "#0000008a" }}>
    <Button testID="search-filter-backdrop" accessible={false} focusable={false} onPress={props.cancel}
      style={{ position: "absolute", top: 0, left: 0, bottom: 0, right: 0 }} />
    <View testID="search-filter-sheet" style={{ width: "100%", maxWidth: Math.min(640, windowSize().height),
      maxHeight: "100%", minHeight: 0, borderTopLeftRadius: 18, borderTopRightRadius: 18,
      backgroundColor: color.sheet, overflow: "hidden", transform: [{ translateY: drag() }] }}
      onTouchStartCapture={event => { start = scrollY <= 0 && !picker() ? event.pageY : undefined; }}
      onTouchMoveCapture={event => { if (start !== undefined) drag.set(Math.max(0, event.pageY - start)); }}
      onTouchCancelCapture={reset} onTouchEndCapture={() => {
        if (drag() > 64) props.cancel();
        reset();
      }}>
      <View testID="search-filter-drag" style={{ height: 30 }} />
      <Scroll style={{ flexShrink: 1, minHeight: 0 }} onScroll={({ offset }) => { scrollY = offset.y; }}
        contentStyle={{ paddingHorizontal: 16, paddingBottom: "calc(env(safe-area-inset-bottom) + 100px)" }}>
        <Text style={{ ...heading(), marginBottom: 10 }}>发布时间</Text>
        <View style={row}>
          {periods.map(([days, label]) => <FilterChip label={label} selected={!videoFilters().range && videoFilters().days === days}
            run={() => choose({ days, range: undefined })} />)}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 }}>
          <DateField session={props.session} side="begin" value={begin()} min={firstDay} max={end()} change={value => date("begin", value)} />
          <Text style={{ color: color.text, fontSize: 13, minWidth: 13, textAlign: "center" }}>至</Text>
          <DateField session={props.session} side="end" value={end()} min={begin()} max={today} change={value => date("end", value)} />
        </View>
        <Text style={{ ...heading(), marginTop: 20, marginBottom: 10 }}>内容时长</Text>
        <View style={row}>
          {durations.map((label, duration) => <FilterChip label={label} selected={videoFilters().duration === duration}
            run={() => choose({ duration })} />)}
        </View>
        <Text style={{ ...heading(), marginTop: 20, marginBottom: 10 }}>内容分区</Text>
        <View style={row}>
          {zones.map(([tids, label]) => <FilterChip label={label} selected={videoFilters().tids === tids}
            run={() => choose({ tids })} />)}
        </View>
      </Scroll>
    </View>
  </Overlay>;
}
