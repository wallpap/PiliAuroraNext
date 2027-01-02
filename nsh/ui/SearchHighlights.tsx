import { Image, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { MatchCard, type Contest } from "./MatchCard";
import { color, showScrollbars } from "./Controls";
import type { SearchEntry } from "./DiscoverySession";
import { SearchRow } from "./SearchRow";
import { rowTitle } from "./VideoRow";

export type SearchHighlights = {
  users?: SearchEntry[];
  media?: SearchEntry[];
  activities?: { id: string; title: string; cover: string | null; description: string; live: boolean }[];
  contest?: Contest;
};

export function hasHighlights(data: SearchHighlights | null): boolean {
  return !!(data?.contest || data?.activities?.length || data?.users?.length || data?.media?.length);
}

export function SearchHighlights(props: {
  openMatch: (contest: Contest) => void;
  data: SearchHighlights; open: (input: string) => void; openCreator: (mid: string) => void;
}) {
  const row = (item: SearchEntry) => <SearchRow item={item} open={props.open} openCreator={props.openCreator} />;
  const mediaWidth = signal(340);
  return (
    <View style={{ width: "100%" }}>
      <Each of={props.data.contest ? [props.data.contest] : []}>
        {(contest) => <MatchCard openMatch={props.openMatch} contest={contest()} open={props.open} />}
      </Each>
      <Each of={props.data.activities ?? []}>
        {(activity) => (
          <Button accessibilityLabel={activity().title} onPress={() => props.open("live" + activity().id)}
            hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}
            style={{ flexDirection: "row", paddingVertical: 10, gap: 10, borderBottomWidth: 1, borderBottomColor: color.divider }}>
            <View style={{ width: "40%", maxWidth: 160, aspectRatio: 1.6, borderRadius: 9, overflow: "hidden", backgroundColor: color.surface }}>
              {activity().cover && <Image src={activity().cover!} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
              {activity().live && <Text style={{ position: "absolute", top: 6, right: 6, color: color.background,
                backgroundColor: color.accent, fontSize: 12, lineHeight: 18, paddingHorizontal: 5, borderRadius: 5 }}>直播</Text>}
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={rowTitle()}>{activity().title}</Text>
              {!!activity().description && <Text style={{ color: color.secondary, fontSize: 12, numberOfLines: 3 }}>{activity().description}</Text>}
            </View>
          </Button>
        )}
      </Each>
      <Each of={props.data.users ?? []}>{(user) => row(user())}</Each>
      {(props.data.media?.length ?? 0) > 1 ? (
        <Scroll scrollbar={showScrollbars} horizontal style={{ height: 168, flexGrow: 0 }} contentStyle={{ flexDirection: "row", gap: 10 }}
          onLayout={({ bounds }) => mediaWidth.set(Math.min(340, bounds.size.width))}>
          <Each of={props.data.media ?? []}>{(media) => <View style={{ width: mediaWidth() }}>{row(media())}</View>}</Each>
        </Scroll>
      ) : <Each of={props.data.media ?? []}>{(media) => row(media())}</Each>}
    </View>
  );
}
