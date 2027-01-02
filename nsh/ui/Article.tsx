import { cleanup, Clipboard, Image, List, openUrl, platform, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { Subject } from "./CommentSession";
import type { Preview } from "./Gallery";
import { Action, color, dateLabel, showScrollbars } from "./Controls";
import { UserAvatar } from "./UserAvatar";
import { LibraryTool } from "./LibraryRow";

export const opusAddress = (id: string) => "https://www.bilibili.com/opus/" + id;

export function ReadingActions(props: { id: string } & (
  | { kind: "专栏" | "图文"; large: boolean; toggle: () => void }
  | { kind: "文集"; busy: boolean; reload: () => void }
)) {
  const path = props.kind === "专栏" ? "cv" : "mobile-readlist/rl";
  const url = props.kind === "图文" ? opusAddress(props.id) : "https://www.bilibili.com/read/" + path + props.id;
  const android = platform.os === "android";
  const openFailed = android ? "无法打开外部应用，请复制链接后用浏览器打开" : "无法打开浏览器";
  const notice = signal("");
  let request = 0;
  cleanup(() => { ++request; });
  const run = async (action: "copy" | "browse") => {
    const current = ++request;
    notice.set("");
    let message = "";
    try {
      if (action === "copy") {
        await Clipboard.writeText(url);
        message = "已复制" + props.kind + "链接";
      } else if (!(await openUrl(url)).opened) message = openFailed;
    } catch {
      message = action === "copy" ? "复制失败，请重试" : openFailed;
    }
    if (current === request) notice.set(message);
  };
  return <>
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <Action label={android ? "外部打开" : "浏览器打开"} quiet run={() => void run("browse")} />
      <Action label="复制链接" quiet run={() => void run("copy")} />
      <View style={{ flexGrow: 1 }} />
      {props.kind !== "文集"
        ? <Action label={props.large ? "标准字号" : "大字号"} selected={props.large} compact run={props.toggle} />
        : <LibraryTool name="refresh" label="刷新文集" disabled={props.busy} run={props.reload} />}
    </View>
    {!!notice() && <Text accessibilityLiveRegion="polite" style={{ color: color.secondary }}>{notice()}</Text>}
  </>;
}

type Block =
  | { kind: "text" | "heading" | "code"; text: string }
  | { kind: "image"; url: string; ratio: number }
  | { kind: "divider" };
export type ArticleData = { id: string; opusSubject?: Subject; title: string; author: string; mid?: string; avatar?: string | null;
  publishTime?: number | null; collection?: { id: string; title: string }; blocks: Block[]; truncated: boolean };

// The reader owns a single immutable edition. Cell accessors can be reused for
// another block of a different kind as the user scrolls through a long article.
function Paragraph(props: { block: Block; kind: string; large: boolean; preview: () => void }) {
  return (
    <View style={{ width: "100%", paddingVertical: 7 }}>
      {props.block.kind === "image" ? (
        <Button accessibilityLabel={"查看" + props.kind + "图片"} onPress={props.preview}>
          <Image src={props.block.url} style={{ width: "100%", aspectRatio: props.block.ratio, objectFit: "contain", borderRadius: 8 }} />
        </Button>
      ) : props.block.kind === "divider" ? (
        <View style={{ height: 1, backgroundColor: color.divider }} />
      ) : props.block.kind === "heading" ? (
        <View style={{ paddingLeft: 10, marginTop: 8, borderLeftWidth: 3, borderLeftColor: color.accent }}>
          <Text style={{ color: color.text, fontSize: props.large ? 23 : 20, fontWeight: "700",
            lineHeight: props.large ? 34 : 30 }}>{props.block.text}</Text>
        </View>
      ) : props.block.kind === "code" ? (
        <Text style={{ color: color.text, fontSize: props.large ? 18 : 15, lineHeight: props.large ? 28 : 23,
          backgroundColor: color.surface, padding: 14, borderRadius: 10 }}>{props.block.text}</Text>
      ) : (
        <Text style={{ color: color.text, fontSize: props.large ? 20 : 17,
          lineHeight: props.large ? 34 : 29 }}>{props.block.text}</Text>
      )}
    </View>
  );
}

export function Article(props: {
  data: ArticleData; hidden: boolean; preview: Preview; open: (address: string) => void; openCreator: (mid: string) => void;
}) {
  const { data } = props;
  const images = data.blocks.filter((block) => block.kind === "image");
  const pictures = images.map((image) => image.url);
  const large = signal(false);
  const kind = data.opusSubject ? "图文" : "专栏";
  const meta = [data.publishTime && dateLabel(data.publishTime), (data.opusSubject ? "图文 " : "cv") + data.id].filter(Boolean).join(" · ");
  return (
    <View selectable accessibilityElementsHidden={props.hidden} style={{
      flex: 1, minWidth: 0, maxWidth: 820,
    }}>
      <List scrollbar={showScrollbars} testID="article-body" each={data.blocks} keyExtractor={(_, index) => String(index)}
        estimatedItemSize={64} style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 20, paddingVertical: 16 }}
        header={<View style={{ gap: 10, paddingBottom: 14 }}>
          <Text style={{ fontWeight: "700", fontSize: 23, lineHeight: 32, color: color.text }}>{data.title}</Text>
          <View role={data.mid ? "button" : undefined} focusable={!!data.mid}
            accessibilityLabel={data.mid ? `进入${data.author || "作者"}的空间` : undefined}
            onPress={data.mid ? () => props.openCreator(data.mid!) : undefined}
            focusVisibleStyle={{ backgroundColor: color.divider }}
            style={{ minHeight: 44, flexDirection: "row", gap: 10, alignItems: "center" }}>
            {!!(data.avatar || data.mid || data.author) && <UserAvatar src={data.avatar} size={40} />}
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              {!!data.author && <Text style={{ fontSize: 15, color: color.text, numberOfLines: 1 }}>{data.author}</Text>}
              <Text style={{ fontSize: 12, color: color.secondary }}>{meta}</Text>
            </View>
          </View>
          <ReadingActions kind={kind} id={data.id} large={large()} toggle={() => large.set(!large())} />
          {data.collection && <Button accessibilityLabel={"查看文集：" + data.collection.title}
            onPress={() => props.open("rl" + data.collection!.id)} activeStyle={{ opacity: 0.75 }}
            focusVisibleStyle={{ backgroundColor: color.divider }}
            style={{ minHeight: 44, paddingHorizontal: 12, backgroundColor: color.surface,
              borderRadius: 10, flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Text style={{ fontSize: 13, color: color.accent }}>文集</Text>
            <Text style={{ fontSize: 14, color: color.text, flex: 1, numberOfLines: 1 }}>{data.collection.title}</Text>
            <Text style={{ fontSize: 18, color: color.secondary }}>›</Text>
          </Button>}
        </View>}
        footer={<Text style={{ color: color.secondary, textAlign: "center", fontSize: 13, paddingVertical: 20 }}>
          {data.truncated ? "文章过长，仅显示部分正文。" : "— 全文完 —"}
        </Text>}>
        {(block) => <Paragraph block={block()} kind={kind} large={large()} preview={() => {
          const image = block();
          if (image.kind === "image") props.preview(pictures, images.indexOf(image));
        }} />}
      </List>
    </View>
  );
}
