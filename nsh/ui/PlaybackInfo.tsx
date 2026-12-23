import { cleanup, Clipboard, host, Overlay, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, playbackTime, Tab } from "./Controls";
import { PlayerButton } from "./PlayerControls";
import type { PlayerState } from "./Player";

const tabs = ["视频", "音频", "来源"] as const;
type TabName = typeof tabs[number];
type Format = Record<string, unknown>;
type Frame = Pick<PlayerState, "generation" | "videoWidth" | "videoHeight" | "positionMs" | "durationMs" | "bufferedMs">;
type Snapshot = { frame: Frame; source: string; quality?: string; volume: number; speed?: number };
const missing = "暂无";

function token(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9_.+-]{1,40}$/.test(value) ? value : missing;
}

function codec(value: unknown) {
  const name = token(typeof value === "string" ? value.replace(/^(audio|video)\//, "") : value);
  switch (name) {
    case "avc": case "h264": return "H.264";
    case "hevc": case "h265": return "H.265";
    case "av01": return "AV1";
    case "mp4a-latm": return "AAC";
    default: return name.toUpperCase();
  }
}

function measure(value: unknown, unit: string, divisor = 1) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Number((value / divisor).toFixed(2)) + " " + unit : missing;
}

function parameters(format: Format, keys: string[]) {
  const lines: string[] = [];
  for (const key of keys) {
    const value = format[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      lines.push(key + " = " + value);
    } else if (typeof value === "string" && token(value.replace(/^(audio|video)\//, "")) !== missing) {
      lines.push(key + " = " + value);
    }
  }
  return lines.join("\n");
}

// Construct the display and clipboard from the same allowlist, never a serialized
// player event, URI, local path, track title, or server error.
function sections(snapshot: Snapshot, format: Format) {
  const { frame, source, quality, volume, speed } = snapshot;
  const { videoWidth: w, videoHeight: h, positionMs, durationMs, bufferedMs } = frame;
  const sized = w && h && w > 0 && h > 0 && Number.isFinite(w + h);
  const channels = format.channels;
  const aspect = measure(format.aspect, ": 1");
  const pixels = [format.pixelFormat, format.hardwarePixelFormat].map(token).filter((name) => name !== missing);
  const decoder = token(format.videoDecoder);
  const audioDecoder = token(format.audioDecoder);
  const video = [
    ["画面尺寸", sized ? Math.round(w) + " × " + Math.round(h) : missing],
    ...(quality ? [["所选画质", quality]] : []),
    ["视频编码", codec(format.videoCodec)],
    ["帧率", measure(format.frameRate, "fps")],
    ["视频码率", measure(format.videoBitrate, "Mb/s", 1e6)],
    ["显示比例", aspect === missing && sized ? measure(w / h, ": 1") : aspect],
    decoder === missing ? ["硬件解码", format.hwdec === "no" ? "未启用" : token(format.hwdec)] : ["视频解码器", decoder],
    ["像素格式", pixels.join(" / ") || missing],
    ["色彩空间", token(format.colorSpace)],
    ["色彩范围", format.colorRange === "limited" ? "有限范围" : format.colorRange === "full" ? "完整范围" : missing],
    ["伽马", token(format.gamma)],
  ];
  const audio = [
    ["音频编码", codec(format.audioCodec)],
    ["采样率", measure(format.sampleRate, "kHz", 1000)],
    ["声道", channels === 1 ? "单声道" : channels === 2 ? "双声道" : token(format.channelLayout)],
    ["声道数", typeof channels === "number" && Number.isInteger(channels) && channels > 0 ? String(channels) : missing],
    ["音频码率", measure(format.audioBitrate, "kb/s", 1000)],
    ["采样格式", token(format.sampleFormat)],
    ...(audioDecoder === missing ? [] : [["音频解码器", audioDecoder]]),
    ["音量", volume + "%"],
  ];
  const media = [["媒体来源", source]];
  if (speed !== undefined) {
    media.push(["播放速度", speed + "×"],
      ["播放进度", playbackTime(positionMs) + " / " + (durationMs > 0 ? playbackTime(durationMs) : missing)]);
    if (bufferedMs !== undefined && Number.isFinite(bufferedMs) && bufferedMs >= 0) {
      media.push(["已缓冲至", playbackTime(bufferedMs)]);
    }
  }
  const videoParams = parameters(format, ["videoCodec", "videoDecoder", "frameRate", "videoBitrate", "hwdec",
    "aspect", "pixelFormat", "hardwarePixelFormat", "colorSpace", "colorRange", "gamma"]);
  const audioParams = parameters(format, ["audioCodec", "audioDecoder", "sampleRate", "channels", "channelLayout",
    "audioBitrate", "sampleFormat"]);
  return {
    视频: { rows: video, details: videoParams },
    音频: { rows: audio, details: audioParams },
    来源: { rows: media, details: [videoParams, audioParams].filter(Boolean).join("\n\n") },
  };
}

let nextRequest = 0;
export function PlaybackInfo(props: Snapshot & {
  request: (generation: number, request: number) => void; close: () => void;
  registerBack?: (close: (() => void) | null) => void;
}) {
  const { frame, source, quality, volume, speed } = props;
  const snapshot = { frame, source, quality, volume, speed };
  const request = ++nextRequest;
  const tab = signal<TabName>("视频");
  const expanded = signal(false);
  const groups = signal(sections(snapshot, {}));
  const notice = signal("");
  let alive = true;
  let received = false;
  props.registerBack?.(props.close);
  cleanup(() => { alive = false; props.registerBack?.(null); });
  cleanup(host.on("preview.player-info", (value) => {
    if (received || !value || typeof value !== "object") return;
    const data = value as Format;
    if (data.generation !== frame.generation || data.request !== request) return;
    received = true;
    groups.set(sections(snapshot, data));
  }));
  props.request(frame.generation, request);
  const copy = async (text: string) => {
    try {
      await Clipboard.writeText(text);
      if (alive) notice.set("已复制");
    } catch {
      if (alive) notice.set("复制失败，请重试");
    }
  };
  const summary = () => ["播放信息（打开时快照）", ...tabs.map((key) => [key, ...groups()[key].rows.map((row) => row.join("："))].join("\n"))].join("\n\n");
  return (
    <Overlay onCancel={props.close} style={{ left: 0, right: 0, top: 0, bottom: 0, alignItems: "center",
      justifyContent: "center", paddingHorizontal: 12, paddingTop: "calc(env(safe-area-inset-top) + 10px)",
      paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)", backgroundColor: "#05060aaa" }}>
      <Button testID="info-backdrop" accessible={false} focusable={false} onPress={props.close}
        style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
      <View testID="playback-info" style={{ width: "100%", maxWidth: 440, height: 560, maxHeight: "100%", minHeight: 0,
        paddingHorizontal: 12, paddingVertical: 8, backgroundColor: color.surface, borderRadius: 22 }}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flex: 1, color: color.text, fontSize: 18, fontWeight: "600" }}>播放信息</Text>
          <PlayerButton label="复制信息摘要" icon="copy" run={() => void copy(summary())} />
          <PlayerButton label="收起播放信息" icon="close" run={props.close} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: color.divider }}>
          <Each of={tabs}>{(name) => <Tab label={name()} selected={tab() === name()} run={() => {
            tab.set(name()); expanded.set(false); notice.set("");
          }} />}</Each>
          <Text style={{ flex: 1, minWidth: 0, textAlign: "right", fontSize: 12, color: color.secondary }}>{notice() || "打开时快照"}</Text>
        </View>
        <Each of={[tab()]}>{(key) => <Scroll style={{ flex: 1, minHeight: 0 }}>
          <Each of={groups()[key()].rows}>{(row) => <Button accessibilityLabel={"复制" + row()[0]}
            accessibilityHint={row()[1]} onPress={() => void copy(row().join("："))}
            style={{ minHeight: 44, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 10,
              borderBottomWidth: 1, borderBottomColor: color.divider }}
            hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
            <Text style={{ color: color.secondary, fontSize: 14 }}>{row()[0]}</Text>
            <Text style={{ flex: 1, minWidth: 0, textAlign: "right", color: color.text, fontSize: 14,
              fontVariant: ["tabular-nums"] }}>{row()[1]}</Text>
          </Button>}</Each>
          {!!groups()[key()].details && <View style={{ gap: 8, paddingVertical: 8 }}>
            <Action quiet label={expanded() ? "收起原始参数" : "原始参数（已脱敏）"} run={() => expanded.set(!expanded())} />
            {expanded() && <>
              <View selectable><Text style={{ fontSize: 13, color: color.secondary }}>{groups()[key()].details}</Text></View>
              <Action compact label="复制脱敏参数" run={() => void copy(groups()[key()].details)} />
            </>}
          </View>}
        </Scroll>}</Each>
      </View>
    </Overlay>
  );
}
