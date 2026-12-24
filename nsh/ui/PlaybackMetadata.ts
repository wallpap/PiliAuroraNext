import { batch, host, signal } from "nsh";

export type MetadataTarget = {
  bvid: string; cid: string; episode?: string; roleRevision?: number;
};
export type Chapter = { startMs: number; endMs: number; title: string; cover?: string | null };
export type Track = { token: number; label: string; language: string; ai: boolean };
type Cue = { startMs: number; endMs: number; text: string };
type TimedCue = Cue & { maxEndMs: number };
type Metadata = { tracks: Track[]; chapters: Chapter[] };

// Native chapters are sorted, disjoint and half-open. Gaps do not belong
// to the preceding chapter, including when the last one ends before EOF.
export function chapterAt(chapters: Chapter[], ms: number) {
  let start = 0;
  let end = chapters.length;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    if (chapters[mid].endMs <= ms) start = mid + 1;
    else end = mid;
  }
  return chapters[start]?.startMs <= ms ? start : -1;
}

// The page owns the timeline. Replacing a native ticket for quality, line
// recovery or a window handoff must not reset the active track or refetch it.
export function createPlaybackMetadata(
  fetchMetadata: (target: MetadataTarget) => Promise<Metadata> = (target) =>
    host.call("vod.query", { action: "playbackMetadata", ...target }),
  fetchCues: (token: number) => Promise<Cue[]> = (token) =>
    host.call("vod.query", { action: "subtitleCues", token }),
) {
  const target = signal<MetadataTarget>();
  const data = signal<Metadata>();
  const active = signal<Track>();
  const cues = signal<TimedCue[]>([]);
  const loading = signal(false);
  const pending = signal<number>();
  const error = signal("");
  const markers = signal(true);
  let request = 0;

  const refresh = async () => {
    const source = target();
    if (!source || loading()) return;
    const revision = ++request;
    loading.set(true);
    pending.set(undefined);
    error.set("");
    try {
      const result = await fetchMetadata(source);
      if (revision !== request) return;
      data.set(result);
      const previous = active();
      if (previous) {
        const renewed = result.tracks.find((item) => item.language === previous.language &&
          item.label === previous.label && item.ai === previous.ai);
        if (renewed) active.set(renewed);
      }
    } catch (failure) {
      if (revision === request) error.set(failure instanceof Error ? failure.message : "分段和字幕读取失败");
    } finally {
      if (revision === request) loading.set(false);
    }
  };

  const choose = async (track: Track) => {
    if (loading() || !data()?.tracks.includes(track) || pending() === track.token) return;
    const revision = ++request;
    pending.set(track.token);
    error.set("");
    try {
      const rows = await fetchCues(track.token);
      if (revision !== request) return;
      if (!rows.length) throw new Error("这条字幕没有可显示的内容");
      let maxEndMs = 0;
      cues.set(rows.map((row) => ({ ...row, maxEndMs: maxEndMs = Math.max(maxEndMs, row.endMs) })));
      active.set(track);
    } catch (failure) {
      if (revision === request) error.set(failure instanceof Error ? failure.message : "字幕读取失败");
    } finally {
      if (revision === request) pending.set(undefined);
    }
  };

  const off = () => {
    if (pending() !== undefined) ++request;
    pending.set(undefined);
    active.set(undefined);
    cues.set([]);
    error.set("");
  };

  const select = (next: MetadataTarget | undefined, showChapters: boolean) => {
    const previous = target();
    if (previous?.bvid === next?.bvid && previous?.cid === next?.cid &&
      previous?.episode === next?.episode && previous?.roleRevision === next?.roleRevision) return;
    ++request;
    batch(() => {
      target.set(next);
      data.set(undefined);
      loading.set(false);
      off();
      markers.set(true);
    });
    if (next && showChapters) return refresh();
  };

  const textAt = (position: number) => {
    const rows = cues();
    if (!rows.length) return "";
    let start = 0;
    let end = rows.length;
    while (start < end) {
      const mid = Math.floor((start + end) / 2);
      if (rows[mid].maxEndMs <= position) start = mid + 1;
      else end = mid;
    }
    const lines: string[] = [];
    for (let index = start; index < rows.length; index++) {
      const cue = rows[index];
      if (cue.startMs > position || lines.length >= 3) break;
      if (cue.endMs > position) lines.push(cue.text);
    }
    return lines.join("\n");
  };
  return { select, target, data, active, markers, loading, pending, error, refresh, choose, off, textAt };
}

export type PlaybackMetadata = ReturnType<typeof createPlaybackMetadata>;
