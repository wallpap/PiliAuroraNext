import { Image, signal, Text } from "nsh";
import type { CommentEmote } from "./CommentSession";

export function Emote(props: { item: CommentEmote }) {
  const index = signal(0);
  const source = () => index() === 0 ? props.item.url : props.item.fallback?.[index() - 1];
  return <>{source() ?
    <Image src={source()!} accessibilityLabel={props.item.text} copyText={props.item.text}
      style={{ width: props.item.size, height: props.item.size, verticalAlign: "middle" }}
      onError={() => index.set(index() + 1)} /> : <Text>{props.item.text}</Text>}</>;
}
