import { cleanup, host, Image, List, signal, Text, View } from "nsh";
import { ReadingActions } from "./Article";
import { color, dateLabel, showScrollbars } from "./Controls";
import { ArticleCard } from "./CreatorListings";
import type { Preview } from "./Gallery";
import { UserAvatar } from "./UserAvatar";
import { compactCount } from "./VideoRow";

type Entry = {
  id: string; title: string; cover: string | null; summary: string;
  view: number | null; like: number | null; reply: number | null;
};
export type ArticleCollectionData = {
  id: string; title: string; cover: string | null; author: string; mid: string | null; avatar: string | null;
  updateTime: number | null; words: number | null; read: number | null; articlesCount: number | null;
  articles: Entry[]; truncated: boolean;
};

function statistics(data: ArticleCollectionData) {
  const count = data.articlesCount ?? (data.truncated ? null : data.articles.length);
  return [count != null && compactCount(count) + " 篇专栏", data.words != null && compactCount(data.words) + " 字",
    data.read != null && compactCount(data.read) + " 次阅读"].filter(Boolean).join(" · ");
}

export function ArticleCollection(props: {
  data: ArticleCollectionData; hidden: boolean; preview: Preview;
  open: (address: string) => void; openCreator: (mid: string) => void;
}) {
  const data = signal(props.data);
  const width = signal(0);
  const busy = signal(false);
  const error = signal("");
  const id = props.data.id;
  let alive = true;
  cleanup(() => { alive = false; });
  const reload = async () => {
    if (props.hidden || busy()) return;
    busy.set(true);
    error.set("");
    try {
      const next = await host.call<{ articleCollection: ArticleCollectionData }>("vod.query", {
        action: "detail", input: "rl" + id,
      });
      if (alive && next.articleCollection.id === id) data.set(next.articleCollection);
    } catch (cause) {
      if (alive) error.set(cause instanceof Error ? cause.message : "文集刷新失败");
    } finally {
      if (alive) busy.set(false);
    }
  };
  const updated = () => data().updateTime ? dateLabel(data().updateTime!) : "";
  const author = () => data().author || "UID " + data().mid;
  const header = <View style={{ paddingBottom: 16, gap: 10 }}>
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
      {data().cover && <View role="button" focusable accessibilityLabel="查看文集封面"
        onPress={() => props.preview([data().cover!], 0)}>
        <Image src={data().cover!} style={{ width: width() < 360 ? 74 : 91, aspectRatio: 91 / 120,
          objectFit: "cover", borderRadius: 6, backgroundColor: color.surface }} />
      </View>}
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text style={{ fontSize: 17, fontWeight: "700", lineHeight: 23, numberOfLines: 2, color: color.text }}>{data().title}</Text>
        {!!(data().author || data().mid) && <View role={data().mid ? "button" : undefined} focusable={!!data().mid}
          accessibilityLabel={data().mid ? "进入" + author() + "的空间" : undefined}
          onPress={data().mid ? () => props.openCreator(data().mid!) : undefined}
          focusVisibleStyle={{ backgroundColor: color.divider }}
          style={{ minHeight: 44, flexDirection: "row", gap: 8, alignItems: "center" }}>
          <UserAvatar size={30} src={data().avatar} />
          <Text style={{ color: color.text, flexShrink: 1, numberOfLines: 1 }}>{author()}</Text>
        </View>}
        {!!statistics(data()) && <Text style={{ color: color.secondary, fontSize: 13 }}>{statistics(data())}</Text>}
        <Text style={{ color: color.secondary, fontSize: 13 }}>{[updated() && updated() + " 更新", "rl" + id].filter(Boolean).join(" · ")}</Text>
      </View>
    </View>
    <ReadingActions kind="文集" id={id} busy={busy()} reload={reload} />
    {!!error() && <Text accessibilityLiveRegion="polite" style={{ color: color.secondary }}>{error()}</Text>}
  </View>;
  return <View style={{ flex: 1, minWidth: 0, alignSelf: "center", width: "100%", maxWidth: 1120 }}
    onLayout={({ bounds }) => { if (bounds.size.width > 0) width.set(bounds.size.width); }}>
    <List scrollbar={showScrollbars} testID="article-collection" header={header} each={data().articles} keyExtractor={item => item.id}
      numColumns={Math.max(1, Math.floor((width() - 16) / 330))} estimatedItemSize={110}
      style={{ flex: 1 }} contentStyle={{ padding: 16, columnGap: 16 }} refreshing={busy()} onRefresh={() => void reload()}
      footer={(!data().articles.length || data().truncated) && <Text style={{ color: color.secondary, paddingVertical: 18, textAlign: "center" }}>
        {data().truncated ? "仅显示前 " + data().articles.length + " 篇专栏" : "暂无专栏"}
      </Text>}>
      {item => <ArticleCard item={item()} caption={item().summary} views={item().view} likes={item().like} replies={item().reply}
        preview={props.preview} run={() => props.open("cv" + item().id)} />}
    </List>
  </View>;
}
