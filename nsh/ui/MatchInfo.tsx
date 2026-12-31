import { cleanup, host, signal, Text, View } from "nsh";
import { Comments } from "./Comments";
import { createCommentSession, type CommentSession } from "./CommentSession";
import { Action, color, Loading } from "./Controls";
import type { Preview } from "./Gallery";
import { MatchCard, type Contest } from "./MatchCard";

export function MatchInfo(props: {
  contest: Pick<Contest, "id"> & Partial<Contest>; revision?: number; hidden: boolean; preview: Preview;
  open: (input: string) => void; register: (session: CommentSession | null) => void;
}) {
  const { contest, revision } = props;
  const session = createCommentSession({ match: contest.id }, revision);
  const detail = signal<Contest>();
  const error = signal("");
  let generation = 0;
  const reload = async () => {
    const owner = ++generation;
    error.set("");
    try {
      const result = await host.call<Contest>("vod.query", {
        action: "matchInfo", cid: contest.id, roleRevision: revision ?? null,
      });
      if (generation !== owner) return;
      if (result.id !== contest.id) throw new Error("未找到比赛详情");
      detail.set({ ...result, title: result.title || contest.title || "",
        room: result.room ?? contest.room ?? null, playback: result.playback ?? contest.playback ?? null });
    } catch (e) {
      if (generation === owner) error.set(e instanceof Error ? e.message : "读取比赛详情失败");
    }
  };
  props.register(session);
  void reload();
  cleanup(() => {
    ++generation;
    props.register(null);
    session.dispose();
  });
  function Header() {
    return <View>
      {!!error() && <View style={{ alignItems: "center", gap: 8, paddingVertical: 12 }}>
        <Text style={{ color: color.text }}>{error()}</Text>
        <Action label="重试赛事详情" run={() => void reload()} />
      </View>}
      {!error() && !detail() && <Loading label="正在加载比赛详情…" />}
      <Each of={detail() ? [detail()!] : []}>{(item) => <MatchCard contest={item()} open={props.open} />}</Each>
    </View>;
  }
  return <View style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 792, alignSelf: "center" }}>
    {!props.hidden && <Comments session={session} preview={props.preview} header={Header} refreshHeader={reload} />}
  </View>;
}
