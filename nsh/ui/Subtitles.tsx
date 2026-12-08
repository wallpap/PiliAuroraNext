import { cleanup, host, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";

export type SubtitleTarget = {
  bvid: string; cid: string; episode?: string; roleRevision?: number;
};
type Track = { token: number; label: string };
type Cue = { startMs: number; endMs: number; text: string };
type TimedCue = Cue & { maxEndMs: number };

export function useSubtitles(target: () => SubtitleTarget | undefined) {
  const state = signal({
    owner: "", tracks: [] as Track[], cues: [] as TimedCue[], track: 0,
    busy: false, loaded: false, error: "",
  });
  const owner = () => {
    const source = target();
    return source ? `${source.bvid}:${source.cid}:${source.episode ?? ""}:${source.roleRevision ?? ""}` : "";
  };
  const current = () => state().owner === owner() ? state() : null;
  let request = 0;
  cleanup(() => { ++request; });

  const load = async (token?: number) => {
    const source = target();
    if (!source) return;
    const key = owner();
    const previous = current();
    const revision = ++request;
    const owns = () => revision === request && key === owner();
    const pending = {
      owner: key, tracks: previous?.tracks ?? [], cues: previous?.cues ?? [], track: previous?.track ?? 0,
      busy: true, loaded: previous?.loaded ?? false, error: "",
    };
    state.set(pending);
    try {
      if (token === undefined) {
        const tracks = await host.call<Track[]>("vod.query", {
          action: "subtitleTracks", bvid: source.bvid, cid: source.cid, episode: source.episode,
        });
        if (owns()) state.set({ ...pending, tracks, busy: false, loaded: true });
      } else {
        const cues = await host.call<Cue[]>("vod.query", { action: "subtitleCues", token });
        if (owns()) {
          let maxEndMs = 0;
          const timed = cues.map((cue) => ({ ...cue, maxEndMs: maxEndMs = Math.max(maxEndMs, cue.endMs) }));
          state.set({ ...pending, cues: timed, track: token, busy: false });
        }
      }
    } catch (error) {
      if (owns()) state.set({
        ...pending, busy: false, error: error instanceof Error ? error.message : "字幕读取失败",
      });
    }
  };

  const textAt = (position: number) => {
    const cues = current()?.cues;
    if (!cues) return "";
    let start = 0;
    let end = cues.length;
    while (start < end) {
      const mid = Math.floor((start + end) / 2);
      if (cues[mid].maxEndMs <= position) start = mid + 1;
      else end = mid;
    }
    const active: string[] = [];
    for (let index = start; index < cues.length; index++) {
      const cue = cues[index];
      if (cue.startMs > position || active.length >= 3) break;
      if (cue.endMs > position) active.push(cue.text);
    }
    return active.join("\n");
  };
  return {
    load, textAt, current,
    off: () => {
      const before = current();
      ++request;
      if (before) state.set({ ...before, cues: [], track: 0, busy: false, error: "" });
    },
  };
}

export function SubtitleMenu(props: { subtitles: ReturnType<typeof useSubtitles> }) {
  const current = () => props.subtitles.current();
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {!current() && <Action label="加载字幕" run={() => void props.subtitles.load()} />}
        <Action label="关闭字幕" run={props.subtitles.off} primary={current()?.track === 0} />
        <Each of={current()?.tracks ?? []}>
          {(item) => <Action label={item().label} primary={current()?.track === item().token}
            disabled={current()?.busy === true} run={() => void props.subtitles.load(item().token)} />}
        </Each>
        {current()?.error && <>
          <Action label="刷新字幕列表" run={() => void props.subtitles.load()} />
          <Text style={{ color: color.secondary }}>{current()?.error}</Text>
        </>}
      </View>
      {current()?.busy && <Text style={{ color: color.secondary }}>正在加载字幕…</Text>}
      {current()?.loaded && !current()?.busy && !current()?.error && !current()?.tracks.length &&
        <Text style={{ color: color.secondary }}>当前视频暂无字幕</Text>}
    </View>
  );
}
