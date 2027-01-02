import type { TextViewInline, TextViewDocument } from "nsh/base";

export type PostSpan = { text: string; emote?: { url: string; size: 20 | 40 }; mid?: string; address?: string; topicId?: string };
export type PostLinks = {
  openCreator: (mid: string) => void;
  open: (address: string) => void;
  openTopic: (id: string, name: string) => void;
};

export function dynamicText(spans: PostSpan[], links: PostLinks) {
  const targets = new Map<string, PostSpan>();
  const content = spans.map((span, index): TextViewInline => {
    if (span.emote) {
      const { url, size } = span.emote;
      return { type: "image", src: url, alt: span.text, width: size, height: size };
    }
    const text: TextViewInline = { type: "text", text: span.text };
    if (!span.mid && !span.address && !span.topicId) return text;
    const url = "#link-" + index;
    targets.set(url, span);
    return { type: "link", url, content: [text] };
  });
  const document: TextViewDocument = { blocks: [{ type: "paragraph", content }] };
  const onLinkPress = ({ url }: { url: string }) => {
    const span = targets.get(url);
    if (span?.mid) links.openCreator(span.mid);
    else if (span?.topicId) links.openTopic(span.topicId, span.text.replace(/^#|#$/g, ""));
    else if (span?.address) links.open(span.address);
  };
  return { document, onLinkPress };
}
