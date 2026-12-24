import { Text, View } from "nsh";
import { Action, color, Loading } from "./Controls";
import type { PlaybackMetadata } from "./PlaybackMetadata";

export function SubtitleMenu(props: { metadata: PlaybackMetadata; close: () => void }) {
  const session = props.metadata;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>字幕</Text>
        <Action quiet label="收起" accessibilityLabel="收起字幕" run={props.close} />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Action label="关闭字幕" run={session.off} selected={!session.active()} primary={!session.active()} />
        <Each of={session.data()?.tracks ?? []} key={(track) => track.token}>
          {(item) => {
            const selected = () => session.active()?.token === item().token;
            return <Action label={item().label + (item().ai ? "（AI）" : "")}
              primary={selected()} selected={selected()} disabled={session.loading() || session.pending() === item().token}
              run={() => void session.choose(item())} />;
          }}
        </Each>
      </View>
      {(session.loading() || session.pending() !== undefined) && <Loading label="正在加载字幕…" />}
      {!!session.error() && <View style={{ gap: 4, alignItems: "flex-start" }}>
        <Text style={{ color: color.secondary }}>{session.error()}</Text>
        <Action label="刷新字幕列表" run={() => void session.refresh()} />
      </View>}
      {session.data() && !session.loading() && !session.error() && !session.data()?.tracks?.length &&
        <Text style={{ color: color.secondary }}>当前视频暂无字幕</Text>}
    </View>
  );
}
