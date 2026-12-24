import { Image, List, Scroll, Text, View } from "nsh";
import { listViewport } from "./FilteredList";
import { Button } from "nsh/base";
import { Action, color, Loading } from "./Controls";
import { LibraryTool } from "./LibraryRow";
import type { SearchAssist } from "./SearchAssist";
import type { SearchBoards, Word } from "./SearchBoards";
import { HistoryChips } from "./SearchHistory";

const headings = { trending: "大家都在搜", discover: "搜索发现", ranking: "bilibili热搜" };
const rankColors = ["#ff6767", "#ff934e", "#eab344"];
type Submit = { submit: (word: string) => void };

function Keyword(props: Submit & { word: Word; rank?: number }) {
  const ranked = () => props.rank !== undefined;
  return (
    <Button accessibilityLabel={`搜索：${props.word.title}`} onPress={() => props.submit(props.word.keyword)}
      style={{ width: ranked() ? "100%" : "50%", height: ranked() ? 50 : 44, paddingHorizontal: 6,
        alignItems: "center", flexDirection: "row", gap: 5, borderRadius: 12 }}
      hoverStyle={{ backgroundColor: color.surface }} activeStyle={{ backgroundColor: color.divider }}
      focusVisibleStyle={{ backgroundColor: color.divider }}>
      {ranked() && <Text style={{ width: 32, fontSize: 17, fontWeight: "700", textAlign: "center",
        color: props.word.pinned ? rankColors[0] : rankColors[props.rank! - 1] ?? color.secondary }}>
        {props.word.pinned ? "↑" : String(props.rank)}
      </Text>}
      <Text style={{ flexShrink: 1, minWidth: 0, numberOfLines: 1, color: color.text, fontSize: ranked() ? 15 : 14 }}>
        {props.word.title}
      </Text>
      {props.word.icon ? <Image src={props.word.icon} style={{ width: 17, height: 16, objectFit: "contain" }} />
        : props.word.live ? <Text style={{ color: color.accent, fontSize: 12 }}>直播中</Text>
        : !ranked() && !!props.word.reason && <Text style={{ color: color.secondary, maxWidth: "40%", numberOfLines: 1, fontSize: 12 }}>{props.word.reason}</Text>}
    </Button>
  );
}

function Section(props: Submit & { reader: SearchBoards["ranking"]; expand?: () => void }) {
  const { board, items, loading, failed, load } = props.reader;
  const title = headings[board];
  const full = board === "ranking";
  return (
    <View style={{ gap: 4, flex: full ? 1 : undefined }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ color: color.text, fontWeight: "700", fontSize: full ? 22 : 16 }}>{title}</Text>
        {props.expand && <Action quiet compact label="完整榜单  ›" accessibilityLabel="完整榜单" run={props.expand} />}
        <View style={{ flex: 1 }} />
        <LibraryTool name="refresh" label={`刷新${title}`} disabled={loading()} run={() => void load()} />
      </View>
      {failed() ? <Text style={{ color: color.secondary }}>{items().length ? "刷新失败，已保留上次结果" : "加载失败，请刷新重试"}</Text>
        : loading() ? <Loading label={`正在加载${title}…`} />
        : !items().length && <Text style={{ color: color.secondary }}>暂无搜索词</Text>}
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

export function SearchHome(props: Submit & {
  boards: SearchBoards; assist: SearchAssist; wide: boolean; history: () => void;
}) {
  const { assist, boards } = props;
  boards.start();
  if (assist.recording() && !assist.history() && !assist.error()) assist.load();
  const split = () => props.wide && !!(boards.trending || boards.discover);
  return (
    <>{boards.full() ? <View style={{ flex: 1, width: "100%", maxWidth: 720, alignSelf: "center", padding: 16 }}>
      <Section reader={boards.ranking} submit={props.submit} />
    </View> : <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, alignItems: "center" }}>
      <View style={{ width: "100%", maxWidth: 1120, flexDirection: split() ? "row" : "column", gap: 16 }}>
        <View style={{ flex: split() ? 1 : undefined, minWidth: 0, gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={{ color: color.text, flex: 1, fontSize: 16, fontWeight: "700" }}>搜索历史</Text>
            <Action quiet label="管理" accessibilityLabel="管理搜索历史" run={props.history} />
          </View>
          {!assist.recording() ? <Text style={{ color: color.secondary }}>{assist.incognito() ? "无痕模式下暂停记录" : "未开启搜索记录"}</Text>
            : <>
              {!!assist.error() && <Text style={{ color: color.secondary }}>{assist.error()}</Text>}
              {!assist.busy() && !assist.error() && !assist.history()?.length && <Text style={{ color: color.secondary }}>暂无搜索历史</Text>}
              <HistoryChips preview assist={assist} submit={props.submit} />
            </>}
        </View>
        <View style={{ flex: split() ? 1 : undefined, minWidth: 0, gap: 12 }}>
          {boards.trending && <Section reader={boards.trending} expand={boards.expand} submit={props.submit} />}
          {boards.discover && <Section reader={boards.discover} submit={props.submit} />}
        </View>
      </View>
    </Scroll>}</>
  );
}
