import { Hint } from "./Hint";
import { Canvas, Image, Path2D, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { PictureGrid, type Preview } from "./Gallery";
import type { Comment, CommentEmote, CommentSession } from "./CommentSession";
import { color, dateLabel } from "./Controls";
import { HomeIcon } from "./HomeIcon";
import { likePath } from "./Paint";
import { compactCount } from "./VideoRow";

const paths = {
  like: likePath,
  dislike: "M3 14 H7 V3 H3 Z M7 13 Q11 16 12 21 Q16 22 15 15 H20 Q22 15 21 11 L19 5 Q18 3 16 3 H7",
  reply: "M5 4 H19 Q22 4 22 7 V15 Q22 18 19 18 H11 L6 22 V18 H5 Q2 18 2 15 V7 Q2 4 5 4 Z M7 9 H17 M7 13 H13",
  delete: "M3 6 H21 M9 6 V3 H15 V6 M5 6 L6 21 H18 L19 6 M10 10 V17 M14 10 V17",
};

function Tool(props: {
  icon: keyof typeof paths; label: string; caption?: string; selected?: boolean;
  testID?: string; disabled?: boolean; run?: () => void;
}) {
  const ink = () => props.selected ? color.accent : color.secondary;
  const content = () => <>
    <Canvas accessible={false} style={{ width: 18, height: 18, pointerEvents: "none" }} draw={(cx) => {
      cx.scale(0.75, 0.75);
      const path = new Path2D(paths[props.icon]);
      if (props.selected) {
        cx.fillStyle = ink();
        cx.fill(path);
      }
      cx.strokeStyle = ink();
      cx.lineWidth = 1.8;
      cx.lineJoin = "round";
      cx.lineCap = "round";
      cx.stroke(path);
    }} />
    {!!props.caption && <Text style={{ color: ink(), fontSize: 12 }}>{props.caption}</Text>}
  </>;
  const style = { flexDirection: "row", gap: 4, paddingHorizontal: 6, minWidth: 44, minHeight: 44,
    alignItems: "center", justifyContent: "center", borderRadius: 12 } as const;
  return props.run ? (
    <Button testID={props.testID} accessibilityLabel={props.label} tooltip={<Hint label={props.label} />} selected={props.selected}
      disabled={props.disabled} onPress={props.run} style={style} hoverStyle={{ backgroundColor: color.surface }}
      activeStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
      {content()}
    </Button>
  ) : <View accessible accessibilityLabel={props.label} style={style}>{content()}</View>;
}

function Emote(props: { item: CommentEmote }) {
  const failed = signal(false);
  return <>{failed() ? <Text>{props.item.text}</Text> :
    <Image src={props.item.url} accessibilityLabel={props.item.text} copyText={props.item.text}
      style={{ width: props.item.size, height: props.item.size, verticalAlign: "middle" }}
      onError={() => failed.set(true)} />}</>;
}

function messageParts({ message, emotes }: Comment) {
  if (!emotes?.length) return message;
  const tokens = emotes.slice().sort((a, b) => b.text.length - a.text.length);
  const parts = [];
  let start = 0;
  // Bound the number of native images even for a single repeatedly used token.
  let images = 0;
  for (let i = 0; i < message.length && images < 128;) {
    const match = tokens.find(({ text }) => text && message.startsWith(text, i));
    if (!match) {
      i++;
      continue;
    }
    if (start < i) parts.push(message.slice(start, i));
    parts.push(<Emote item={match} />);
    images++;
    i += match.text.length;
    start = i;
  }
  if (start < message.length) parts.push(message.slice(start));
  return parts;
}

export function CommentBody(props: { preview: Preview; item: Comment; original?: boolean; nested?: boolean }) {
  const size = props.nested ? 30 : 36;
  return (
    <View style={{ flexDirection: "row", gap: 10 }}>
      <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden",
        alignItems: "center", justifyContent: "center", backgroundColor: color.divider }}>
        {props.item.avatar ? <Image src={props.item.avatar} style={{ width: size, height: size }} /> : <HomeIcon name="mine" />}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
          <Text style={{ flexShrink: 1, minWidth: 0, numberOfLines: 1, fontSize: 13, fontWeight: "600",
            color: props.item.ownUid ? color.accent : color.secondary }}>{props.item.author}</Text>
          {(props.original || props.item.pinned) && <Text style={{ color: color.onPrimaryContainer, fontSize: 11,
            lineHeight: 16, paddingHorizontal: 4, borderRadius: 4, backgroundColor: color.primaryContainer }}>
            {props.original ? "原评论" : "置顶"}
          </Text>}
        </View>
        {!!props.item.created && <Text style={{ color: color.outline, fontSize: 11 }}>{dateLabel(props.item.created)}</Text>}
        {!!props.item.message && <View selectable>
          <Text style={{ color: color.text, fontSize: 15, lineHeight: 23 }}>{messageParts(props.item)}</Text>
        </View>}
        {!!props.item.pictures?.length && <PictureGrid pictures={props.item.pictures!} id={`reply-${props.item.id}`}
          label={`${props.item.author}的评论`} preview={props.preview} />}
      </View>
    </View>
  );
}

export function CommentRow(props: { preview: Preview; session: CommentSession; reader: ReturnType<CommentSession["active"]>; item: Comment }) {
  const { session, reader } = props;
  const item = () => reader.current(props.item);
  const disabled = () => !session.canWrite();
  const nested = !!reader.root;
  return (
    <View style={{ paddingTop: 12, paddingLeft: nested ? 6 : 0, borderBottomWidth: 1, borderBottomColor: color.divider }}>
      <CommentBody preview={props.preview} item={item()} nested={nested} />
      <View style={{ paddingLeft: nested ? 34 : 40, flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
        {session.signedIn ? <>
          <Tool icon="like" label={`${item().vote === "like" ? "已赞" : "赞"}${item().likes ? ` ${item().likes}` : ""}`}
            caption={item().likes ? compactCount(item().likes) : ""} testID={`comment-like-${item().id}`}
            selected={item().vote === "like"} disabled={disabled()} run={() => void session.vote(item(), "like")} />
          <Tool icon="dislike" label={item().vote === "dislike" ? "已踩" : "踩"} testID={`comment-dislike-${item().id}`}
            selected={item().vote === "dislike"} disabled={disabled()} run={() => void session.vote(item(), "dislike")} />
        </> : !!item().likes && <Tool icon="like" label={`${item().likes} 赞`} caption={compactCount(item().likes)} />}
        {!nested ? <Tool icon="reply" label={item().replies ? `${item().replies} 条回复` : "回复"}
          caption={item().replies ? compactCount(item().replies) : "回复"} testID={`comment-thread-${item().id}`}
          disabled={session.writing()} run={() => session.openThread(item())} />
          : session.signedIn && <Tool icon="reply" label="回复" caption="回复" testID={`comment-reply-${item().id}`}
            disabled={session.writing()} run={() => session.replyTo(item())} />}
        {session.signedIn && !!item().ownUid && <Tool icon="delete" label="删除" testID={`comment-delete-${item().id}`}
          disabled={disabled()} run={() => session.deleting.set(item())} />}
      </View>
    </View>
  );
}
