import { List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color } from "./Controls";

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
      {props.collection.title && <Text style={{ color: color.text, fontWeight: "700", fontSize: 16 }}>
        {props.collection.title}
      </Text>}
      {props.collection.sections.length > 1 && (
        <List each={props.collection.sections} horizontal estimatedItemSize={112} style={{ height: 46 }}
          contentStyle={{ gap: 8 }} initialScrollIndex={selected()}>
          {(section, index) => (
            <Action label={section().title || `第 ${index() + 1} 组`} primary={selected() === index()}
              run={() => selected.set(index())} />
          )}
        </List>
      )}
      <List each={props.collection.sections[selected()]?.entries ?? []} keyExtractor={(entry) => entry.address}
        estimatedItemSize={56} viewport="parent">
        {(entry) => {
          const current = () => entry().bvid === props.bvid && (!entry().cid || entry().cid === props.cid);
          return (
            <Button onPress={() => props.open(entry())} accessibilityState={{ selected: current() }} style={{
              minHeight: 56, alignItems: "flex-start", justifyContent: "center", paddingHorizontal: 10,
              borderBottomWidth: 1, borderBottomColor: color.divider,
            }}>
              <Text style={{ color: current() ? color.accent : color.text, numberOfLines: 2 }}>{entry().title}</Text>
            </Button>
          );
        }}
      </List>
    </View>
  );
}
