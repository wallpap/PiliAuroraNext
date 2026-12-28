import { Hint } from "./Hint";
import { Image, Text, View } from "nsh";
import { Button } from "nsh/base";
import { color, dateLabel, playbackTime } from "./Controls";
import { LineIcon } from "./HomeIcon";

export type Video = {
  bvid: string;
  title: string;
  titleList?: { text: string; isEm: boolean }[];
  published?: number;
  author: string;
  cover: string | null;
  duration?: number;
  views?: number;
  danmaku?: number;
  badge?: string;
};

export function compactCount(count: number) {
  if (count < 10_000) return String(count);
  const large = count >= 100_000_000;
  const unit = large ? 100_000_000 : 10_000;
  // Leave room for both labels on a 140px card. Screen readers get the exact counts.
  const scale = count >= 100 * unit ? 1 : 10;
  return Math.floor(count / (unit / scale)) / scale + (large ? "亿" : "万");
}

export function description(video: Video) {
  return [video.badge, video.author, video.views !== undefined && `${video.views} 次播放`,
    video.danmaku !== undefined && `${video.danmaku} 条弹幕`,
    video.duration && `时长 ${playbackTime(video.duration * 1000)}`].filter(Boolean).join("，");
}

const medals = ["#ffda80", "#d6e2ef", "#f6b791"];

export function Cover(props: {
  video: Pick<Video, "cover" | "duration" | "badge">; grid?: boolean; compact?: boolean; rank?: number; related?: boolean;
  progress?: number; badge?: string; marker?: string; searchWidth?: number;
}) {
  return (
    <View style={{
      // Reserve the count labels, menu and gap before shrinking the 160 × 100 cover.
      width: props.searchWidth ? Math.min(160, Math.max(props.searchWidth * 0.32, props.searchWidth - 172))
        : props.related ? "41%" : props.compact ? 116 : "100%",
      maxWidth: props.related && !props.searchWidth ? 150 : undefined,
      aspectRatio: props.grid || props.compact ? 16 / 10 : 16 / 9,
      borderRadius: props.compact || props.related ? 9 : 0, overflow: "hidden", backgroundColor: color.divider,
      alignItems: "center", justifyContent: "center",
    }}>
      <LineIcon path={playPath} stroke={color.secondary} size={26} />
      {props.video.cover && <Image src={props.video.cover} style={{ position: "absolute", top: 0, left: 0,
        width: "100%", height: "100%", objectFit: "cover" }} />}
      {!!props.searchWidth && !!props.video.badge && <Text style={{ position: "absolute", top: 6, right: 6,
        maxWidth: "90%", numberOfLines: 1, fontSize: 11, paddingHorizontal: 4, paddingVertical: 2,
        color: color.onPrimary, backgroundColor: color.accent, borderRadius: 4 }}>{props.video.badge}</Text>}
      {props.rank !== undefined && (
        <Text style={{
          position: "absolute", top: 4, left: 4, minWidth: 22, textAlign: "center",
          paddingHorizontal: 5, borderRadius: 5, fontSize: 13, lineHeight: 21, fontWeight: "700",
          backgroundColor: medals[props.rank - 1] ?? "#000000bf",
          color: props.rank <= medals.length ? "#191919" : "#ffffff",
        }}>{props.rank}</Text>
      )}
      {!!props.marker && <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
        alignItems: "center", justifyContent: "center", backgroundColor: "#0000008a" }}>
        <Text style={{ color: "#ffffff", fontWeight: "600", fontSize: 14 }}>{props.marker}</Text>
      </View>}
      {!!props.progress && (
        <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 3, backgroundColor: color.secondaryContainer }}>
          <View style={{ height: 3, width: `${props.progress}%`, backgroundColor: color.accent }} />
        </View>
      )}
      {(!!props.badge || !!props.video.duration) && (
        <Text style={{ position: "absolute", bottom: 5, right: 5, paddingHorizontal: 4, paddingVertical: 2,
          borderRadius: 4, backgroundColor: "#000000b3", color: "#ffffff", fontSize: 12 }}>
          {props.badge || playbackTime(props.video.duration! * 1000).padStart(5, "0")}
        </Text>
      )}
    </View>
  );
}

const playPath = "M3 4H21V20H3Z M10 9L15 12 10 15Z";
const danmakuPath = "M3 4H21V20H3Z M7 9H11 M15 9H17 M10 15H17";
export function Stat(props: { path: string; count: number; small?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
      <LineIcon path={props.path} stroke={color.secondary} size={props.small ? 10 : 13} />
      <Text style={{ color: color.secondary, fontSize: props.small ? 10 : 12, lineHeight: 15, numberOfLines: 1 }}>
        {compactCount(props.count)}
      </Text>
    </View>
  );
}

export function VideoStats(props: { views?: number | null; danmaku?: number | null; small?: boolean }) {
  return (
    <View style={{ flexDirection: "row", gap: props.small ? 2 : 5, minHeight: 15 }}>
      {props.views != null && <Stat path={playPath} count={props.views} small={props.small} />}
      {props.danmaku != null && <Stat path={danmakuPath} count={props.danmaku} small={props.small} />}
    </View>
  );
}

function Byline(props: { video: Video; more?: boolean }) {
  return <>{(!!props.video.author || !!props.video.badge) && (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingRight: props.more ? 28 : 0 }}>
      {!!props.video.badge && <Text style={{ maxWidth: props.video.author ? "45%" : "100%",
        color: color.onPrimaryContainer, backgroundColor: color.primaryContainer, paddingHorizontal: 3, borderRadius: 3,
        fontSize: 10, lineHeight: 15, numberOfLines: 1 }}>{props.video.badge}</Text>}
      {!!props.video.author && <Text style={{ flex: 1, minWidth: 0, color: color.secondary, fontSize: 12,
        lineHeight: 15, numberOfLines: 1 }}>{props.video.author}</Text>}
    </View>
  )}</>;
}

// Includes the card border, excluding the responsive 16:10 cover.
export const cardDetailsHeight = 92;

function CardDetails(props: { video: Video }) {
  return (
    <View style={{ minHeight: cardDetailsHeight - 2, paddingHorizontal: 6, paddingVertical: 6, gap: 4 }}>
      <Text style={{ minHeight: 40, numberOfLines: 2, lineHeight: 19, fontSize: 14, fontWeight: "500", color: color.text }}>
        {props.video.title}
      </Text>
      <VideoStats views={props.video.views} danmaku={props.video.danmaku} />
      <Byline video={props.video} more />
    </View>
  );
}

function MoreButton(props: { video: Video; run: () => void }) {
  return <Button accessibilityLabel={`更多操作 · ${props.video.title}`} tooltip={<Hint label="更多操作" />} onPress={props.run}
    style={{ position: "absolute", right: 0, bottom: 0, width: 44, height: 44, borderRadius: 12,
      alignItems: "flex-end", justifyContent: "flex-end", paddingRight: 4, paddingBottom: 3 }}
    hoverStyle={{ backgroundColor: color.onSurface + "14" }} activeStyle={{ backgroundColor: color.divider }}
    focusVisibleStyle={{ backgroundColor: color.divider }}>
    <LineIcon path="M12 5v.5 M12 11.75v.5 M12 18.5v.5" stroke={color.secondary} size={19} />
  </Button>;
}

export function VideoCard(props: { video: Video; open: () => void; more: () => void }) {
  return <View style={{ width: "100%", minWidth: 0 }}>
    <View role="button" focusable testID={`vod-card-${props.video.bvid}`} accessibilityLabel={props.video.title}
      accessibilityDescription={description(props.video)} onPress={props.open}
      onLongPress={props.more} onContextMenu={props.more}
      style={{ width: "100%", minWidth: 0, borderRadius: 8, overflow: "hidden",
        backgroundColor: color.surface, borderWidth: 1, borderColor: "transparent" }}
      hoverStyle={{ borderColor: color.secondary }} activeStyle={{ backgroundColor: color.divider }}
      focusVisibleStyle={{ borderColor: color.accent }}>
      <Cover video={props.video} grid />
      <CardDetails video={props.video} />
    </View>
    <MoreButton video={props.video} run={props.more} />
  </View>;
}

export const rowTitle = () => ({ numberOfLines: 2, color: color.text, fontSize: 15, lineHeight: 20, fontWeight: "500" } as const);
export const searchRowHeight = 110;

function publishedLabel(seconds?: number) {
  if (!seconds) return "";
  const now = new Date();
  const date = new Date(seconds * 1000);
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return minutes + "分钟前";
  if (minutes < 1440) return Math.floor(minutes / 60) + "小时前";
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = (midnight(now) - midnight(date)) / 86_400_000;
  if (days === 1) return "昨天 " + date.toTimeString().slice(0, 5);
  if (days < 4) return days + "天前";
  return now.getFullYear() === date.getFullYear() ? dateLabel(seconds).slice(5) : dateLabel(seconds);
}

export function VideoRow(props: {
  video: Video; open: () => void; more?: () => void; rank?: number; responsive?: boolean; note?: string; testID?: string;
  history?: { progress: number; duration: number }; marker?: string; searchWidth?: number;
}) {
  const watched = () => {
    const history = props.history;
    if (!history) return "";
    if (history.progress === history.duration) return "已看完";
    return playbackTime(history.progress * 1000) + "/" + playbackTime(history.duration * 1000);
  };
  return <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>
    <View role="button" focusable testID={props.testID ?? `vod-card-${props.video.bvid}`}
      accessibilityLabel={[props.rank ? `第 ${props.rank} 名 ${props.video.title}` : props.video.title, props.note].filter(Boolean).join("，")}
      accessibilityDescription={[props.marker, description(props.video), watched()].filter(Boolean).join("，")} onPress={props.open}
      onLongPress={props.more} onContextMenu={props.more}
      hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}
      activeStyle={{ opacity: 0.75 }}
      style={{ minWidth: 0, height: props.searchWidth ? searchRowHeight : 101, flexDirection: "row", alignItems: "center", gap: 10,
        borderBottomColor: props.searchWidth ? "transparent" : color.divider, borderBottomWidth: 1 }}>
      <Cover video={props.video} compact related={props.responsive} searchWidth={props.searchWidth} rank={props.rank} marker={props.marker}
        progress={props.history ? props.history.progress / props.history.duration * 100 : undefined} badge={watched()} />
      <View style={{ flex: 1, minWidth: 0, height: props.searchWidth ? 100 : props.note ? 96 : 78, gap: 3 }}>
        {props.searchWidth ? <>
          <Text style={{ ...rowTitle(), fontWeight: "400", fontSize: 14, letterSpacing: 0.3, flexGrow: 1 }}>
            {props.video.titleList?.length ? props.video.titleList.map(part =>
              <Text style={{ color: part.isEm ? color.accent : color.text }}>{part.text}</Text>) : props.video.title}
          </Text>
          <Text style={{ numberOfLines: 1, color: color.secondary, fontSize: 12, lineHeight: 15, paddingRight: 28 }}>
            {[publishedLabel(props.video.published), props.video.author].filter(Boolean).join("  ")}
          </Text>
        </> : <>
          <Text style={{ ...rowTitle(), flexGrow: 1 }}>{props.video.title}</Text>
          <Byline video={props.video} more={!!props.more} />
        </>}
        {(props.video.views != null || props.video.danmaku != null) && (
          <VideoStats views={props.video.views} danmaku={props.video.danmaku} small={!!props.searchWidth && props.searchWidth < 252} />
        )}
        {!!props.note && <Text style={{ numberOfLines: 1, color: color.accent, fontSize: 12, lineHeight: 15,
          paddingRight: props.more ? 28 : 0 }}>{props.note}</Text>}
      </View>
    </View>
    {props.more && <MoreButton video={props.video} run={props.more} />}
  </View>;
}
