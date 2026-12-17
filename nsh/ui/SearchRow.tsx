import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Controls";
import type { SearchEntry } from "./DiscoverySession";

const prefix = { season: "ss", live: "live", article: "cv" } as const;

function detail(item: SearchEntry) {
  if (item.kind === "user") return [
    item.fans !== null && `${item.fans} 粉丝`, item.videos !== null && `${item.videos} 投稿`, item.signature,
  ].filter(Boolean).join(" · ");
  if (item.kind === "live") return [item.author, item.area].filter(Boolean).join(" · ");
  if (item.kind === "article") return [item.category, item.views != null && `${item.views} 阅读`, item.description]
    .filter(Boolean).join(" · ");
  return [item.label, item.areas, item.progress].filter(Boolean).join(" · ");
}

export function SearchRow(props: {
  item: SearchEntry;
  open: (address: string) => void;
  openCreator: (mid: string) => void;
}) {
  const user = () => props.item.kind === "user";
  const wide = () => props.item.kind === "live" || props.item.kind === "article";
  const open = () => {
    const item = props.item;
    if (item.kind === "user") props.openCreator(item.id);
    else props.open(`${prefix[item.kind]}${item.id}`);
  };
  return (
    <Button testID={`search-${props.item.kind}-${props.item.id}`} onPress={open}
      accessibilityLabel={user() ? `${props.item.title}，UID ${props.item.id}` : props.item.title}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}
      style={{ height: 104, flexDirection: "row", alignItems: "center", gap: 12, minWidth: 0,
        borderBottomColor: color.divider, borderBottomWidth: 1 }}>
      <View style={{ width: wide() ? 116 : 66, height: user() ? 66 : wide() ? 65 : 88,
        borderRadius: user() ? 33 : 6, overflow: "hidden", backgroundColor: color.surface }}>
        {props.item.cover && <Image src={props.item.cover} style={{ width: "100%", height: "100%" }} />}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text style={{ numberOfLines: user() ? 1 : 2, color: color.text, fontSize: 16, fontWeight: "600" }}>
          {props.item.title}
        </Text>
        {user() && <Text style={{ numberOfLines: 1, color: color.accent, fontSize: 13 }}>{`UID ${props.item.id}`}</Text>}
        {!!detail(props.item) && <Text style={{ numberOfLines: 2, color: color.secondary, fontSize: 13 }}>
          {detail(props.item)}
        </Text>}
      </View>
    </Button>
  );
}
