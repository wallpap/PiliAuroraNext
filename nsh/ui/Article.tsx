import { Image, List, Text, View } from "nsh";
import { color } from "./Controls";

type Block =
  | { kind: "text" | "heading" | "code"; text: string }
  | { kind: "image"; url: string; ratio: number }
  | { kind: "divider" };
export type ArticleData = { id: string; title: string; author: string; blocks: Block[]; truncated: boolean };

// The reader owns a single immutable edition. Cell accessors can be reused for
// another block of a different kind as the user scrolls through a long article.
function Paragraph(props: { block: Block }) {
  return (
    <View style={{ width: "100%", paddingVertical: 7 }}>
      {props.block.kind === "image" ? (
        <Image src={props.block.url} style={{ width: "100%", aspectRatio: props.block.ratio, objectFit: "contain" }} />
      ) : props.block.kind === "divider" ? (
        <View style={{ height: 1, backgroundColor: color.divider }} />
      ) : (
        <Text style={{
          color: color.text, fontSize: props.block.kind === "heading" ? 20 : props.block.kind === "code" ? 15 : 17,
          fontWeight: props.block.kind === "heading" ? "700" : "400", lineHeight: 28,
          ...(props.block.kind === "code" ? { backgroundColor: color.surface, padding: 12, borderRadius: 8 } : {}),
        }}>{props.block.text}</Text>
      )}
    </View>
  );
}

export function Article(props: { data: ArticleData; hidden: boolean }) {
  const { data } = props;
  return (
    <View selectable accessibilityElementsHidden={props.hidden} style={{
      flex: 1, width: "100%", alignSelf: "center", maxWidth: 820, display: props.hidden ? "none" : "flex",
    }}>
      <List testID="article-body" each={data.blocks} keyExtractor={(_, index) => String(index)}
        estimatedItemSize={96} style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 20, paddingVertical: 16 }}
        header={<View style={{ gap: 10, paddingBottom: 14 }}>
          <Text style={{ fontWeight: "700", fontSize: 23, lineHeight: 32, color: color.text }}>{data.title}</Text>
          <Text style={{ fontSize: 14, color: color.secondary }}>
            {`${data.author ? `${data.author} · ` : ""}cv${data.id}`}
          </Text>
        </View>}
        footer={data.truncated && <Text style={{ color: color.secondary }}>文章过长，仅显示部分正文。</Text>}>
        {(block) => <Paragraph block={block()} />}
      </List>
    </View>
  );
}
