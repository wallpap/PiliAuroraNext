import { Image, List, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { Preview } from "./Gallery";
import { Action, color, dateLabel } from "./Controls";

type Block =
  | { kind: "text" | "heading" | "code"; text: string }
  | { kind: "image"; url: string; ratio: number }
  | { kind: "divider" };
export type ArticleData = { id: string; title: string; author: string; avatar?: string | null;
  publishTime?: number | null; blocks: Block[]; truncated: boolean };

// The reader owns a single immutable edition. Cell accessors can be reused for
// another block of a different kind as the user scrolls through a long article.
function Paragraph(props: { block: Block; large: boolean; preview: () => void }) {
  return (
    <View style={{ width: "100%", paddingVertical: 7 }}>
      {props.block.kind === "image" ? (
        <Button accessibilityLabel="查看专栏图片" onPress={props.preview}>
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

export function Article(props: { data: ArticleData; hidden: boolean; preview: Preview }) {
  const { data } = props;
  const images = data.blocks.filter((block) => block.kind === "image");
  const pictures = images.map((image) => image.url);
  const large = signal(false);
  const meta = [data.publishTime && dateLabel(data.publishTime), `cv${data.id}`].filter(Boolean).join(" · ");
  return (
    <View selectable accessibilityElementsHidden={props.hidden} style={{
      flex: 1, minWidth: 0, maxWidth: 820,
    }}>
      <List testID="article-body" each={data.blocks} keyExtractor={(_, index) => String(index)}
        estimatedItemSize={64} style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 20, paddingVertical: 16 }}
        header={<View style={{ gap: 10, paddingBottom: 14 }}>
          <Text style={{ fontWeight: "700", fontSize: 23, lineHeight: 32, color: color.text }}>{data.title}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 12,
            borderBottomWidth: 1, borderBottomColor: color.divider }}>
            {!!data.avatar && <Image src={data.avatar} style={{ width: 40, height: 40, borderRadius: 20 }} />}
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              {!!data.author && <Text style={{ fontSize: 15, color: color.text, numberOfLines: 1 }}>{data.author}</Text>}
              <Text style={{ fontSize: 12, color: color.secondary }}>{meta}</Text>
            </View>
            <Action label={large() ? "标准字号" : "大字号"} selected={large()} compact run={() => large.set(!large())} />
          </View>
        </View>}
        footer={<Text style={{ color: color.secondary, textAlign: "center", fontSize: 13, paddingVertical: 20 }}>
          {data.truncated ? "文章过长，仅显示部分正文。" : "— 全文完 —"}
        </Text>}>
        {(block) => <Paragraph block={block()} large={large()} preview={() => {
          const image = block();
          if (image.kind === "image") props.preview(pictures, images.indexOf(image));
        }} />}
      </List>
    </View>
  );
}
