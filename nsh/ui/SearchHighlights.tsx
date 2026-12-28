import { Image, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, dateLabel } from "./Controls";
import type { SearchEntry } from "./DiscoverySession";
import { SearchRow } from "./SearchRow";
import { rowTitle } from "./VideoRow";

type Team = { name: string; logo: string | null; score: number | null };
type Contest = {
  id: string; title: string; stage: string; home: Team; away: Team;
  room: string | null; playback: string | null; status: number | null; start: number | null;
};
export type SearchHighlights = {
  users?: SearchEntry[];
  media?: SearchEntry[];
  activities?: { id: string; title: string; cover: string | null; description: string; live: boolean }[];
  contest?: Contest;
};

export function hasHighlights(data: SearchHighlights | null): boolean {
  return !!(data?.contest || data?.activities?.length || data?.users?.length || data?.media?.length);
}

function contestCaption(contest: Contest) {
  const parts = [contest.stage];
  if (contest.status === 3) parts.push("已结束");
  if (contest.status === 1 && contest.start && dateLabel(contest.start)) {
    const time = new Date(contest.start * 1000);
    const clock = [time.getHours(), time.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
    parts.push(dateLabel(contest.start), clock);
  }
  return parts.filter(Boolean).join("  ");
}

function TeamBadge(props: { team: Team }) {
  return (
    <View style={{ flex: 1, minWidth: 0, alignItems: "center", gap: 6 }}>
      {props.team.logo && <Image src={props.team.logo} style={{ width: 50, height: 50, objectFit: "contain" }} />}
      <Text style={{ maxWidth: "100%", numberOfLines: 2, textAlign: "center", fontSize: 13, color: color.text }}>{props.team.name}</Text>
    </View>
  );
}

function ContestCard(props: { contest: Contest; open: (input: string) => void }) {
  const { contest } = props;
  const caption = contestCaption(contest);
  const live = contest.status === 2;
  return (
    <View style={{ alignItems: "center", gap: 8, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: color.divider }}>
      {!!contest.title && <Text style={{ color: color.text, fontWeight: "700", fontSize: 16, textAlign: "center" }}>{contest.title}</Text>}
      {!!caption && <Text style={{ color: color.secondary, fontSize: 13 }}>{caption}</Text>}
      <View style={{ flexDirection: "row", width: "100%", maxWidth: 360, alignItems: "center", gap: 12 }}>
        <TeamBadge team={contest.home} />
        <Text style={{ color: color.text, fontWeight: "700", fontSize: 25 }}>
          {contest.status === 1 ? "VS" : `${contest.home.score ?? 0} : ${contest.away.score ?? 0}`}
        </Text>
        <TeamBadge team={contest.away} />
      </View>
      <View style={{ flexDirection: "row", gap: 12 }}>
        {!live && !!contest.playback && <Action label="回放" run={() => props.open(contest.playback!)} />}
        <Action label={live ? "观看直播" : "直播间"} accessibilityLabel={live ? "观看直播" : "赛事直播间"} primary={live} disabled={!contest.room}
          run={() => props.open("live" + contest.room)} />
      </View>
    </View>
  );
}

export function SearchHighlights(props: {
  data: SearchHighlights; open: (input: string) => void; openCreator: (mid: string) => void;
}) {
  const row = (item: SearchEntry) => <SearchRow item={item} open={props.open} openCreator={props.openCreator} />;
  const mediaWidth = signal(340);
  return (
    <View style={{ width: "100%" }}>
      <Each of={props.data.contest ? [props.data.contest] : []}>
        {(contest) => <ContestCard contest={contest()} open={props.open} />}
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
        <Scroll horizontal style={{ height: 168, flexGrow: 0 }} contentStyle={{ flexDirection: "row", gap: 10 }}
          onLayout={({ bounds }) => mediaWidth.set(Math.min(340, bounds.size.width))}>
          <Each of={props.data.media ?? []}>{(media) => <View style={{ width: mediaWidth() }}>{row(media())}</View>}</Each>
        </Scroll>
      ) : <Each of={props.data.media ?? []}>{(media) => row(media())}</Each>}
    </View>
  );
}
