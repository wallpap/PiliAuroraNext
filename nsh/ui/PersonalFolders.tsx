import { Image, Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color, showScrollbars } from "./Controls";
import type { Folder } from "./FavoritesSession";
import { LineIcon } from "./HomeIcon";

export type FolderPreview = { items: Folder[]; hasMore: boolean; total?: number | null };

function FolderTile(props: { item: Folder; open: (item: Folder) => void }) {
  const visibility = () => props.item.public == null ? "" : props.item.public ? " · 公开" : " · 私密";
  return <Button accessibilityLabel={"打开收藏夹 " + props.item.title} onPress={() => props.open(props.item)}
    disabled={props.item.invalid} disabledStyle={{ opacity: 0.55 }} style={{ width: 180, height: 190 }} hoverStyle={{ opacity: 0.8 }}>
    <View style={{ position: "absolute", left: 6, top: -8, width: 180, height: 110,
      backgroundColor: color.onInverseSurface + "66", borderRadius: 12 }} />
    <View style={{ width: 180, height: 110, backgroundColor: color.surfaceContainerHigh, borderRadius: 12, overflow: "hidden" }}>
      {props.item.cover && <Image src={props.item.cover} style={{ width: 180, height: 110, objectFit: "cover" }} />}
    </View>
    <Text style={{ marginTop: 8, marginLeft: 4, color: color.text, fontSize: 14, numberOfLines: 1 }}>{props.item.title}</Text>
    <Text style={{ marginLeft: 4, color: color.outline, fontSize: 11 }}>{"共" + props.item.count + "条视频" + visibility()}</Text>
  </Button>;
}

export function PersonalFolders(props: { page: FolderPreview; open: (item: Folder) => void; more: () => void }) {
  const more = () => props.page.hasMore || (props.page.total ?? 0) > props.page.items.length;
  const count = () => props.page.items.length + (more() ? 1 : 0);
  const columns = () => Array.from({ length: Math.ceil(count() / 2) }, (_, index) => index * 2);
  const tile = (index: number) => <>
    {index < props.page.items.length ? <FolderTile item={props.page.items[index]} open={props.open} /> :
      index < count() && <Button accessibilityLabel="查看更多收藏夹" onPress={props.more}
        style={{ width: 42, height: 42, marginTop: 56, alignSelf: "center", borderRadius: 21,
          backgroundColor: color.secondaryContainer + "80", justifyContent: "center", alignItems: "center" }}>
        <LineIcon size={18} stroke={color.secondaryColor} path="M8 4L16 12L8 20" />
      </Button>}
  </>;
  return <Scroll scrollbar={showScrollbars} horizontal style={{ height: count() > 1 ? 390 : 200 }}
    contentStyle={{ flexDirection: "row", gap: 14, paddingHorizontal: 20, paddingTop: 10 }}>
    <Each of={columns()}>{(index) => <View>{tile(index())}{tile(index() + 1)}</View>}</Each>
  </Scroll>;
}
