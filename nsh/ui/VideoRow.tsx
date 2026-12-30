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

export function RankBadge(props: { rank: number }) {
  return <Text style={{
    position: "absolute", top: 4, left: 4, minWidth: 22, textAlign: "center",
    paddingHorizontal: 5, borderRadius: 5, fontSize: 13, lineHeight: 21, fontWeight: "700",
    backgroundColor: medals[props.rank - 1] ?? "#000000bf",
    color: props.rank <= medals.length ? "#191919" : "#ffffff",
  }}>{props.rank}</Text>;
}

// Leave space for the title and the menu when the category rail narrows a row.
export const rowCoverWidth = (width: number) => Math.min(160, Math.max(80, width * 0.35, width - 172));

export function Cover(props: {
  video: Pick<Video, "cover" | "duration" | "badge">; grid?: boolean; compact?: boolean; rank?: number; related?: boolean;
  progress?: number; badge?: string; marker?: string; rowWidth?: number;
}) {
  return (
    <View style={{
      width: props.rowWidth ? rowCoverWidth(props.rowWidth)
        : props.related ? "41%" : props.compact ? 116 : "100%",
      maxWidth: props.related && !props.rowWidth ? 150 : undefined,
      aspectRatio: props.grid || props.compact ? 16 / 10 : 16 / 9,
      borderRadius: props.compact || props.related ? 9 : 0, overflow: "hidden", backgroundColor: color.divider,
      alignItems: "center", justifyContent: "center",
    }}>
      <LineIcon path={playPath} stroke={color.secondary} size={26} />
      {props.video.cover && <Image src={props.video.cover} style={{ position: "absolute", top: 0, left: 0,
        width: "100%", height: "100%", objectFit: "cover" }} />}
      {!!props.rowWidth && !!props.video.badge && (!props.rank || rowCoverWidth(props.rowWidth) >= 120) &&
        <Text style={{ position: "absolute", top: 6, right: 6, maxWidth: props.rank ? "58%" : "90%", numberOfLines: 1,
          fontSize: 11, fontWeight: "700", lineHeight: 13, paddingHorizontal: 4, paddingVertical: 2,
          color: color.onPrimary, backgroundColor: color.accent, borderRadius: 4 }}>{props.video.badge}</Text>}
      {props.rank !== undefined && <RankBadge rank={props.rank} />}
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
        <Text style={{ position: "absolute", bottom: 6, right: 7, paddingHorizontal: 4, paddingVertical: 2,
          borderRadius: 3, backgroundColor: "#00000073", color: "#ffffff", fontSize: 11, lineHeight: 13, fontWeight: "700" }}>
          {props.badge || playbackTime(props.video.duration! * 1000).padStart(5, "0")}
        </Text>
      )}
    </View>
  );
}

const playPath = "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20 M10 8L16 12 10 16Z";
const danmakuPath = "M4 4H20Q22 4 22 6V18Q22 20 20 20H4Q2 20 2 18V6Q2 4 4 4Z M6 11H8 M12 11H18 M6 15H12 M16 15H18";
const followPath = "M12 21L4 13C-2 7 5 0 10 5L12 7 14 5C19 0 26 7 20 13Z";
export function Stat(props: { path: string; count: number; small?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 1, minWidth: 0 }}>
      <LineIcon path={props.path} stroke={color.outline} size={props.small ? 10 : 13} />
      <Text style={{ color: color.outline, fontSize: props.small ? 10 : 12, lineHeight: 15, numberOfLines: 1, flexShrink: 1 }}>
        {compactCount(props.count)}
      </Text>
    </View>
  );
}

export function VideoStats(props: { views?: number | null; danmaku?: number | null; follow?: number | null; small?: boolean }) {
  return (
    <View style={{ flexDirection: "row", gap: props.small ? 3 : 5, minHeight: 15, flexShrink: 1, minWidth: 0 }}>
      {props.views != null && <Stat path={playPath} count={props.views} small={props.small} />}
      {props.danmaku != null && <Stat path={danmakuPath} count={props.danmaku} small={props.small} />}
      {props.follow != null && <Stat path={followPath} count={props.follow} small={props.small} />}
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

function CardDetails(props: { video: Video; width: number }) {
  const date = () => publishedLabel(props.video.published, true);
  return (
    <View style={{ height: cardDetailsHeight - 2, paddingHorizontal: 6, paddingVertical: 5, gap: 3 }}>
      <Text style={{ flex: 1, numberOfLines: 2, lineHeight: 19.3, fontSize: 14, color: color.text }}>
        {props.video.title}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 2 }}>
        <VideoStats views={props.video.views} danmaku={props.video.danmaku} small={!!date() && props.width < 182} />
        {!!date() && <Text style={{ fontSize: props.width < 165 ? 10 : 11, color: color.outline,
          lineHeight: 15, numberOfLines: 1 }}>{props.width < 165 ? date().split(" ")[0] : date()}</Text>}
      </View>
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

export function VideoCard(props: { video: Video; width: number; open: () => void; more: () => void }) {
  return <View style={{ width: "100%", minWidth: 0 }}>
    <View role="button" focusable testID={`vod-card-${props.video.bvid}`} accessibilityLabel={props.video.title}
      accessibilityDescription={description(props.video)} onPress={props.open}
      onLongPress={props.more} onContextMenu={props.more}
      style={{ width: "100%", minWidth: 0, borderRadius: 12, overflow: "hidden",
        backgroundColor: color.surface, borderWidth: 1, borderColor: "transparent" }}
      hoverStyle={{ borderColor: color.secondary }} activeStyle={{ backgroundColor: color.divider }}
      focusVisibleStyle={{ borderColor: color.accent }}>
      <Cover video={props.video} grid />
      <CardDetails video={props.video} width={props.width} />
    </View>
    <MoreButton video={props.video} run={props.more} />
  </View>;
}

export const rowTitle = () => ({ numberOfLines: 2, color: color.text, fontSize: 15, lineHeight: 20, fontWeight: "500" } as const);
export const videoRowHeight = 110;

function publishedLabel(seconds?: number, compact = false) {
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
  if (compact) {
    const monthDay = (date.getMonth() + 1) + "-" + date.getDate();
    return now.getFullYear() === date.getFullYear() ? monthDay : String(date.getFullYear()).slice(-2) + "-" + monthDay;
  }
  return now.getFullYear() === date.getFullYear() ? dateLabel(seconds).slice(5) : dateLabel(seconds);
}

export function VideoRow(props: {
  video: Video; open: () => void; more?: () => void; rank?: number; responsive?: boolean; note?: string; testID?: string;
  history?: { progress: number; duration: number }; marker?: string; rowWidth?: number;
}) {
  const narrow = () => !!props.rowWidth && props.rowWidth < 266;
  const date = () => publishedLabel(props.video.published, narrow());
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
      style={{ minWidth: 0, height: props.rowWidth ? videoRowHeight : 101, flexDirection: "row", alignItems: "center", gap: 10,
        borderBottomColor: props.rowWidth ? "transparent" : color.divider, borderBottomWidth: 1 }}>
      <Cover video={props.video} compact related={props.responsive} rowWidth={props.rowWidth} rank={props.rank} marker={props.marker}
        progress={props.history ? props.history.progress / props.history.duration * 100 : undefined} badge={watched()} />
      <View style={{ flex: 1, minWidth: 0, height: props.rowWidth ? 100 : props.note ? 96 : 78, gap: 3 }}>
        {props.rowWidth ? <>
          <Text style={{ ...rowTitle(), fontWeight: "400", fontSize: 14, letterSpacing: 0.3, flexGrow: 1 }}>
            {props.video.titleList?.length ? props.video.titleList.map(part =>
              <Text style={{ color: part.isEm ? color.accent : color.text }}>{part.text}</Text>) : props.video.title}
          </Text>
          {narrow() && !!date() && <Text style={{ numberOfLines: 1, color: color.outline, fontSize: 12, lineHeight: 15 }}>{date()}</Text>}
          <Text style={{ numberOfLines: 1, color: color.outline, fontSize: 12, lineHeight: 15, paddingRight: 28 }}>
            {narrow() ? props.video.author : [date(), props.video.author].filter(Boolean).join("  ")}
          </Text>
        </> : <>
          <Text style={{ ...rowTitle(), flexGrow: 1 }}>{props.video.title}</Text>
          <Byline video={props.video} more={!!props.more} />
        </>}
        {(props.video.views != null || props.video.danmaku != null) && (
          <View style={{ paddingRight: props.more ? 26 : 0 }}>
            <VideoStats views={props.video.views} danmaku={props.video.danmaku} small={narrow()} />
          </View>
        )}
        {!!props.note && <Text style={{ numberOfLines: 1, color: color.accent, fontSize: 12, lineHeight: 15,
          paddingRight: props.more ? 28 : 0 }}>{props.note}</Text>}
      </View>
    </View>
    {props.more && <MoreButton video={props.video} run={props.more} />}
  </View>;
}
