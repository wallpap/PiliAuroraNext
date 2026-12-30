import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, dateLabel } from "./Controls";

type Team = { name: string; logo: string | null; score: number | null };
export type Contest = {
  id: string; title: string; stage: string; logo?: string; home: Team | null; away: Team | null;
  room: string | null; playback: string | null; status: number | null; start: number | null;
};

function contestCaption(contest: Contest) {
  const parts = [contest.stage];
  if (contest.status === 3) parts.push(contest.start ? dateLabel(contest.start) : "", "已结束");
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

export function MatchCard(props: { contest: Contest; open: (input: string) => void; openMatch?: (contest: Contest) => void }) {
  const { contest } = props;
  const caption = contestCaption(contest);
  const live = contest.status === 2;
  function Score() {
    return <View style={{ alignItems: "center", gap: 8, width: "100%" }}>
      {!!contest.title && <Text style={{ color: color.text, fontWeight: "700", fontSize: 16, textAlign: "center" }}>{contest.title}</Text>}
      {!!caption && <Text style={{ color: color.secondary, fontSize: 13 }}>{caption}</Text>}
      {contest.home && contest.away ? <View style={{ flexDirection: "row", width: "100%", maxWidth: 360, alignItems: "center", gap: 12 }}>
        <TeamBadge team={contest.home} />
        <Text style={{ color: color.text, fontWeight: "700", fontSize: 25 }}>
          {contest.status === 1 ? "VS" : `${contest.home.score ?? 0} : ${contest.away.score ?? 0}`}
        </Text>
        <TeamBadge team={contest.away} />
      </View> : contest.logo && <Image src={contest.logo} style={{ width: 50, height: 50, objectFit: "contain" }} />}
    </View>;
  }
  return (
    <View style={{ alignItems: "center", gap: 8, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: color.divider }}>
      {props.openMatch ? <Button accessibilityLabel="比赛详情" onPress={() => props.openMatch?.(contest)}
        hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ backgroundColor: color.surface }}
        style={{ width: "100%" }}><Score /></Button> : <Score />}
      <View style={{ flexDirection: "row", gap: 12 }}>
        {!live && !!contest.playback && <Action label="回放" run={() => props.open(contest.playback!)} />}
        <Action label={live ? "观看直播" : "直播间"} accessibilityLabel={live ? "观看直播" : "赛事直播间"} primary={live} disabled={!contest.room}
          run={() => props.open("live" + contest.room)} />
      </View>
    </View>
  );
}
