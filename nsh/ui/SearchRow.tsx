import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Controls";
import { rowTitle } from "./VideoRow";
import type { SearchEntry } from "./DiscoverySession";

const prefix = { season: "ss", live: "live", article: "cv" } as const;

function badge(item: SearchEntry) {
  if (item.kind === "season") return item.label;
  if (item.kind === "live") return item.area;
  return "";
}

function subtitle(item: SearchEntry) {
  if (item.kind === "user") return `UID ${item.id}`;
  if (item.kind === "season") return item.progress;
  if (item.kind === "article") return item.description;
  return "";
}

function detail(item: SearchEntry) {
  if (item.kind === "user") return [
    item.fans !== null && `${item.fans} 粉丝`, item.videos !== null && `${item.videos} 投稿`, item.signature,
  ].filter(Boolean).join(" · ");
  if (item.kind === "live") return item.author;
  if (item.kind === "article") return [item.category, item.views != null && `${item.views} 阅读`]
    .filter(Boolean).join(" · ");
  return item.areas;
}

export function SearchRow(props: {
  item: SearchEntry;
  open: (address: string) => void;
  openCreator: (mid: string) => void;
}) {
  const user = () => props.item.kind === "user";
  const poster = () => props.item.kind === "season";
  const open = () => {
    const item = props.item;
    if (item.kind === "user") props.openCreator(item.id);
    else props.open(`${prefix[item.kind]}${item.id}`);
  };
  return (
    <Button testID={`search-${props.item.kind}-${props.item.id}`} onPress={open}
      accessibilityLabel={user() ? `${props.item.title}，UID ${props.item.id}` : props.item.title}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}
      style={{ height: poster() ? 168 : 104, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0,
        borderBottomColor: color.divider, borderBottomWidth: 1 }}>
      <View style={{ width: user() ? 60 : poster() ? 111 : 116, height: user() ? 60 : poster() ? 148 : 65,
        borderRadius: user() ? 30 : 9, overflow: "hidden", backgroundColor: color.surface }}>
        {props.item.cover && <Image src={props.item.cover} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
        {!!badge(props.item) && <Text style={{ position: "absolute", top: 5, left: 5, maxWidth: "90%",
          numberOfLines: 1, fontSize: 11, lineHeight: 18, paddingHorizontal: 5, borderRadius: 5,
          color: "#ffffff", backgroundColor: "#000000b3" }}>{badge(props.item)}</Text>}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text style={{ ...rowTitle(), numberOfLines: user() ? 1 : 2 }}>
          {props.item.title}
        </Text>
        {!!subtitle(props.item) && <Text style={{ numberOfLines: 1, fontSize: 13,
          color: user() || poster() ? color.accent : color.secondary }}>{subtitle(props.item)}</Text>}
        {!!detail(props.item) && <Text style={{ numberOfLines: user() || poster() ? 2 : 1, color: color.secondary, fontSize: 13 }}>
          {detail(props.item)}
        </Text>}
      </View>
    </Button>
  );
}
