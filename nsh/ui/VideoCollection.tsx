import { List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color, Tab } from "./Controls";
import { PartArt } from "./VideoIntro";

type Entry = { address: string; cid: string | null; bvid: string | null; title: string };
export type Collection = { title: string; sections: Array<{ title: string; entries: Entry[] }> };

export function VideoCollection(props: {
  collection: Collection;
  bvid: string;
  cid: string;
  open: (entry: Entry) => void;
}) {
  const selected = signal(Math.max(0, props.collection.sections.findIndex((section) =>
    section.entries.some((entry) => entry.bvid === props.bvid && (!entry.cid || entry.cid === props.cid)))));
  return (
    <View style={{ width: "100%", maxWidth: 760, gap: 8 }}>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <Text style={{ flex: 1, minWidth: 0, color: color.text, fontWeight: "600", fontSize: 15, numberOfLines: 2 }}>
          {props.collection.title || "视频合集"}
        </Text>
        <Text style={{ color: color.secondary, fontSize: 12 }}>
          {`共${props.collection.sections[selected()]?.entries.length ?? 0}集`}
        </Text>
      </View>
      {props.collection.sections.length > 1 && (
        <List each={props.collection.sections} horizontal estimatedItemSize={112} style={{ height: 46 }}
          contentStyle={{ gap: 8 }} initialScrollIndex={selected()}>
          {(section, index) => (
            <Tab label={section().title || `第 ${index() + 1} 组`} selected={selected() === index()}
              run={() => selected.set(index())} />
          )}
        </List>
      )}
      <List each={props.collection.sections[selected()]?.entries ?? []} keyExtractor={(entry) => entry.address}
        estimatedItemSize={50} contentStyle={{ gap: 6 }} viewport="parent">
        {(entry, index) => {
          const current = () => entry().bvid === props.bvid && (!entry().cid || entry().cid === props.cid);
          return (
            <Button onPress={() => props.open(entry())} selected={current()} accessibilityLabel={entry().title}
              style={{ minHeight: 50, flexDirection: "row", alignItems: "center", gap: 8, paddingRight: 10,
                borderRadius: 9, borderWidth: 2, borderColor: "transparent" }}
              focusVisibleStyle={{ borderColor: color.accent }} activeStyle={{ opacity: 0.7 }} hoverStyle={{ opacity: 0.85 }}>
              <PartArt current={current()} />
              <Text style={{ width: 30, textAlign: "center", color: color.secondary, fontSize: 12 }}>
                {current() ? "" : String(index() + 1)}
              </Text>
              <Text style={{ flex: 1, minWidth: 0, color: current() ? color.accent : color.text,
                fontSize: 14, lineHeight: 19, numberOfLines: 2 }}>{entry().title}</Text>
            </Button>
          );
        }}
      </List>
    </View>
  );
}
