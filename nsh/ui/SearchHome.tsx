import { Canvas, effect, Image, List, Path2D, Scroll, signal, Text, untracked, View, type ScrollRef } from "nsh";
import { listViewport } from "./FilteredList";
import { Button, Switch } from "nsh/base";
import { Action, color, Loading, showScrollbars } from "./Controls";
import { ConfirmDialog } from "./ConfirmDialog";
import { HomeIcon, LineIcon } from "./HomeIcon";
import { Hint } from "./Hint";
import type { SearchAssist } from "./SearchAssist";
import type { SearchBoards, Word } from "./SearchBoards";
import { HistoryChips, type RecordingProps } from "./SearchHistory";

const headings = { trending: "大家都在搜", discover: "搜索发现", ranking: "bilibili热搜" };
const rankColors = ["#fdad13", "#8aace1", "#dfa777"];
type Submit = { submit: (word: string) => void };

// Compact canvas rendering of assets/images/trending_banner.png below the back bar.
function RankingBanner() {
  return <Canvas accessible={false} style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%", pointerEvents: "none" }}
    draw={(cx, { width, height }) => {
      const shade = cx.createLinearGradient(width * 0.4, height, width, 0);
      shade.addColorStop(0, "#25262c");
      shade.addColorStop(1, "#998e86");
      cx.fillStyle = shade;
      cx.fillRect(0, 0, width, height);
      const scale = Math.min(width * 0.4 / 134, height / 108);
      cx.translate(width - 134 * scale, (height - 108 * scale) / 2);
      cx.scale(scale, scale);
      cx.fillStyle = "#e2d7cc66";
      cx.fill(new Path2D("M-96 108Q80 88 134 24V108Z"));
      const glass = new Path2D("M81 44A35 35 0 1 1 11 44A35 35 0 1 1 81 44");
      const metal = cx.createLinearGradient(17, 80, 68, 9);
      metal.addColorStop(0, "#fff2e4");
      metal.addColorStop(0.5, "#4c3e35");
      metal.addColorStop(1, "#f0dfd0");
      cx.strokeStyle = metal;
      cx.lineCap = "round";
      cx.lineWidth = 10;
      cx.stroke(new Path2D("M76 65L119 94"));
      cx.lineWidth = 4;
      cx.stroke(glass);
      cx.fillStyle = "#ffffff1f";
      cx.fill(glass);
      cx.strokeStyle = "#ffffff55";
      cx.stroke(new Path2D("M59 19Q73 27 73 43"));
    }} />;
}

function Keyword(props: Submit & { word: Word; rank?: number }) {
  const ranked = () => props.rank !== undefined;
  return (
    <Button accessibilityLabel={`搜索：${props.word.title}`} onPress={() => props.submit(props.word.keyword)}
      tooltip={<Hint label={props.word.title} />}
      style={{ width: ranked() ? "100%" : "50%", height: ranked() ? 50 : 31, paddingLeft: 8, paddingRight: 10,
        alignItems: "center", flexDirection: "row", gap: 4, borderRadius: 4 }}
      hoverStyle={{ backgroundColor: color.surface }} activeStyle={{ backgroundColor: color.divider }}
      focusVisibleStyle={{ backgroundColor: color.divider }}>
      {ranked() && <Text style={{ width: 32, fontSize: 17, fontWeight: "700", textAlign: "center",
        color: props.word.pinned ? "#d1403e" : rankColors[props.rank! - 1] ?? color.secondary }}>
        {props.word.pinned ? "↑" : String(props.rank)}
      </Text>}
      <Text style={{ flexShrink: 1, minWidth: 0, numberOfLines: 1, color: color.text, fontSize: ranked() ? 15 : 14 }}>
        {props.word.title}
      </Text>
      {props.word.icon ? <Image src={props.word.icon} style={{ width: 16, height: ranked() ? 16 : 15, objectFit: "contain" }} />
        : props.word.live ? <Text style={{ color: color.accent, fontSize: 12 }}>直播中</Text>
        : !ranked() && !!props.word.reason && <Text style={{ color: color.secondary, maxWidth: "40%", numberOfLines: 1, fontSize: 12 }}>{props.word.reason}</Text>}
      {ranked() && <View style={{ position: "absolute", left: 48, right: 0, bottom: 0, height: 1, backgroundColor: color.divider }} />}
    </Button>
  );
}

function Section(props: Submit & { reader: SearchBoards["ranking"]; expand?: () => void }) {
  const { board, items, loading, failed, load } = props.reader;
  const title = headings[board];
  const full = board === "ranking";
  const actionColor = full ? "#ffffff" : color.secondary;
  return (
    <View style={{ gap: 4, flex: full ? 1 : undefined, paddingLeft: full ? 0 : 10, paddingRight: full ? 0 : 4 }}>
      <View style={{ flexDirection: full ? "column" : "row", alignItems: full ? "flex-start" : "center",
        paddingHorizontal: full ? 24 : 6, justifyContent: "center", height: full ? 108 : 36 }}>
        {full && <RankingBanner />}
        <Text style={{ color: full ? "#ffffff" : color.text, fontWeight: "700", fontSize: full ? 28 : 16 }}>{title}</Text>
        {props.expand && <Button accessibilityLabel="完整榜单" onPress={props.expand}
          style={{ height: 36, flexDirection: "row", alignItems: "center", marginLeft: 14, paddingHorizontal: 10, borderRadius: 18 }}
          hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
          <Text style={{ color: color.secondary, fontSize: 13 }}>完整榜单</Text>
          <LineIcon path="M9 6L15 12L9 18" stroke={color.secondary} size={18} />
        </Button>}
        {!full && <View style={{ flex: 1 }} />}
        <Button accessibilityLabel={`刷新${title}`} disabled={loading()} onPress={() => void load()}
          style={{ height: 36, flexDirection: "row", alignItems: "center", paddingHorizontal: 10, gap: 6, borderRadius: 18 }}
          hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
          <LineIcon path="M20 10a8 8 0 1 0 0 5 M20 4V10H14" stroke={actionColor} size={18} />
          <Text style={{ color: actionColor, fontSize: 14 }}>刷新</Text>
        </Button>
      </View>
      {failed() ? <Text style={{ color: color.secondary }}>{items().length ? "刷新失败，已保留上次结果" : "加载失败，请刷新重试"}</Text>
        : loading() ? <Loading label={`正在加载${title}…`} />
        : full && !items().length && <Text style={{ color: color.secondary }}>暂无搜索词</Text>}
      {full ? <Each of={items().length ? [props.reader.position()] : []}>
        {() => {
          const pinned = items().filter((item) => item.pinned).length;
          return <List {...listViewport(props.reader)} testID="search-ranking" each={items()} keyExtractor={(item) => item.keyword}
            style={{ flex: 1 }} estimatedItemSize={50}>
            {(word, index) => <Keyword word={word()} submit={props.submit} rank={index() + 1 - pinned} />}
          </List>;
        }}
      </Each> : <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <Each of={items()}>{(word) => <Keyword word={word()} submit={props.submit} />}</Each>
      </View>}
    </View>
  );
}

type HomeProps = Submit & RecordingProps & {
  boards: SearchBoards; assist: SearchAssist; wide: boolean; history: () => void;
};

export function SearchHome(props: HomeProps) {
  const { assist, boards } = props;
  boards.start();
  effect(() => {
    if (assist.recording() && !assist.history() && !assist.error()) untracked(assist.load);
  });
  return (
    <>{boards.full() ? <View style={{ flex: 1, width: props.wide ? "60%" : "100%", maxWidth: 640, alignSelf: "center" }}>
      <Section reader={boards.ranking} submit={props.submit} />
    </View> : <Landing {...props} />}</>
  );
}

function Landing(props: HomeProps) {
  const { assist, boards } = props;
  const split = () => props.wide && !!(boards.trending || boards.discover);
  const confirming = signal(false);
  const recordingLabel = () => assist.recording() ? "记录搜索" : "无痕搜索";
  let scroll: ScrollRef | undefined;
  let restore = boards.landing.offset;
  return (
    <Scroll scrollbar={showScrollbars} testID="search-home" style={{ flex: 1 }} ref={(node) => { scroll = node; }}
      contentStyle={{ paddingTop: props.wide ? 25 : 12, paddingBottom: 25, alignItems: "center" }}
      onScroll={({ offset }) => { boards.landing.offset = Math.max(0, offset.y); }}
      onLayout={() => {
        if (restore && scroll) {
          scroll.scrollTo({ y: restore, animated: false });
          restore = 0;
        }
      }}>
      <View style={{ width: "100%", maxWidth: 1120, flexDirection: split() ? "row" : "column", gap: split() ? 0 : 50 }}>
        <View style={{ flex: split() ? 1 : undefined, minWidth: 0, gap: 6, paddingLeft: 10, paddingRight: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 6 }}>
            <Text style={{ color: color.text, fontSize: 16, fontWeight: "700", marginRight: 12 }}>搜索历史</Text>
            <Switch accessibilityLabel="记录本机搜索历史" checked={assist.recording()}
              disabled={props.recordingDisabled || assist.incognito() || confirming()}
              onChange={({ checked }) => props.setRecording(checked)} trackStyle={{ display: "none" }}
              tooltip={<Hint label={recordingLabel()} />}
              style={{ width: 36, height: 36, borderRadius: 18, justifyContent: "center", alignItems: "center" }}
              hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
              <HomeIcon name="history" stroke={color.secondary} />
              {!assist.recording() && <View style={{ position: "absolute" }}>
                <LineIcon path="M2 2L22 22" stroke={color.secondary} size={21} />
              </View>}
            </Switch>
            <Button accessibilityLabel="管理搜索历史" tooltip={<Hint label="管理搜索历史" />} onPress={props.history}
              style={{ width: 36, height: 36, borderRadius: 18, justifyContent: "center", alignItems: "center" }}
              hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.divider }}>
              <HomeIcon name="settings" stroke={color.secondary} />
            </Button>
            <View style={{ flex: 1 }} />
            {assist.recording() && !!assist.history()?.length && <Action quiet label="清空" accessibilityLabel="清空搜索历史"
              disabled={assist.busy() || confirming()} run={() => confirming.set(true)} />}
          </View>
          {!!props.recordingError && <Text style={{ color: color.text }}>{props.recordingError}</Text>}
          {!assist.recording() ? <Text style={{ color: color.secondary }}>{assist.incognito() ? "无痕模式下暂停记录" : "未开启搜索记录"}</Text>
            : <>
              {!!assist.error() && <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Text style={{ color: color.secondary }}>{assist.error()}</Text>
                <Action quiet label="重新读取" disabled={assist.busy()} run={assist.load} />
              </View>}
              <HistoryChips preview assist={assist} submit={props.submit} disabled={confirming()} />
              {confirming() && <ConfirmDialog title="清空搜索历史" message="清空本机所有搜索历史？此操作无法撤销。"
                confirmLabel="确认清空" disabled={assist.busy()} cancel={() => confirming.set(false)}
                confirm={() => { confirming.set(false); assist.clear(); }} />}
            </>}
        </View>
        <View style={{ flex: split() ? 1 : undefined, minWidth: 0, gap: 29 }}>
          {boards.trending && <Section reader={boards.trending} expand={boards.expand} submit={props.submit} />}
          {boards.discover && <Section reader={boards.discover} submit={props.submit} />}
        </View>
      </View>
    </Scroll>
  );
}
