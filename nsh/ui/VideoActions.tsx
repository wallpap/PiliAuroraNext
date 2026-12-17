import { cleanup, host, signal, Text, View } from "nsh";
import { Action, color } from "./Controls";
import type { Contact } from "./DirectSession";
import { FavoriteEditor } from "./Favorites";
import type { Inbox } from "./Messages";
import { complete, createReactions, type Change, type Reactions, type Receipt } from "./VideoReactions";
import type { Video } from "./VideoRow";
import { VideoSharing } from "./VideoSharing";
import { createAddWatchLater } from "./WatchLater";
import { VideoTool } from "./VideoTool";

export type VideoPanel = "favorite" | "share" | "coin" | "triple" | null;

type Props = {
  aid: string; authorId: string | null; video: Video; coinLimit?: number;
  revision: number; inbox: Inbox; favoritesChanged?: () => void; laterChanged?: () => void;
  panel: VideoPanel; setPanel: (panel: VideoPanel) => void;
  openChat: (owner: Inbox, contact: Contact) => void;
};

function ConfirmSpend(props: {
  snapshot: Reactions; limit: number; triple: boolean; submit: (change: Change) => void; close: () => void;
}) {
  const { snapshot: expected, limit } = props;
  const remaining = limit - expected.coin;
  const amount = signal(1);
  const withLike = signal(false);
  return (
    <View style={{ width: "100%", maxWidth: 520, gap: 8, padding: 12, borderWidth: 1,
      borderColor: color.divider, borderRadius: 10 }}>
      <Text style={{ color: color.text, fontWeight: "600" }}>{props.triple ? "确认一键三连" : "选择投币数量"}</Text>
      <Text style={{ color: color.secondary }}>{props.triple
        ? `将点赞、投币并收藏。${remaining > 0 ? `最多再消耗 ${remaining} 枚硬币，投币后无法撤回。` : "投币已达上限。"}`
        : `已投 ${expected.coin} / ${limit} 枚，投币后无法撤回。`}</Text>
      {!props.triple && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Action label="1 枚" primary={amount() === 1} run={() => amount.set(1)} />
        {remaining >= 2 && <Action label="2 枚" primary={amount() === 2} run={() => amount.set(2)} />}
        {!expected.like && <Action label={withLike() ? "✓ 同时点赞" : "同时点赞"} primary={withLike()}
          run={() => withLike.set(!withLike())} />}
      </View>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Action label="取消" run={props.close} />
        <Action label={props.triple ? "确认三连" : `确认投 ${amount()} 枚`} primary run={() => props.submit(props.triple
          ? { kind: "triple", expected, limit }
          : { kind: "coin", expected, limit, amount: amount(), withLike: withLike() })} />
      </View>
    </View>
  );
}

function summary(s: Reactions) {
  return `${s.like ? "已点赞" : "未点赞"} · 已投 ${s.coin} 枚 · ${s.favorite ? "已收藏" : "未收藏"}`;
}

// Mounted per video and main-account revision, independently of part and quality changes.
export function VideoActions(props: Props) {
  const { aid, authorId, video, revision, inbox, coinLimit, favoritesChanged, laterChanged } = props;
  const later = createAddWatchLater({ aid, revision, onAdded: laterChanged });
  const reactions = createReactions(async (request) => {
    const receipt = await host.call<Receipt>("vod.query", {
      action: "videoReaction", aid, roleRevision: revision, request,
    });
    if (request.kind === "triple" && !request.expected.favorite &&
        (receipt.state === "confirmed" || receipt.state === "partial") && receipt.snapshot.favorite) {
      favoritesChanged?.();
    }
    return receipt;
  });
  cleanup(reactions.dispose);
  const { phase, message, snapshot } = reactions;
  const limit = coinLimit === 1 || coinLimit === 2 ? coinLimit : 0;
  const savingFavorite = signal(false);
  const blocked = () => phase() !== "ready" || savingFavorite();
  const toggle = (panel: VideoPanel) => props.setPanel(props.panel === panel ? null : panel);
  const submit = (change: Change) => {
    if (blocked() || (change.kind !== "like" && props.panel !== change.kind)) return;
    props.setPanel(null);
    void reactions.submit(change);
  };
  const checking = () => phase() === "checking" || phase() === "unchecked" || phase() === "review";
  return (
    <View style={{ width: "100%", gap: 8, alignItems: "flex-start" }}>
      <View style={{ width: "100%", flexDirection: "row", flexWrap: "wrap" }}>
        {snapshot() && <>
          <VideoTool icon="like" caption={snapshot()!.like ? "已赞" : "点赞"} label={snapshot()!.like ? "已点赞" : "点赞"}
            selected={snapshot()!.like} disabled={blocked()} run={() => submit({ kind: "like", liked: !snapshot()!.like })} />
          <VideoTool icon="coin" caption={snapshot()!.coin ? `已投${snapshot()!.coin}` : "投币"}
            label={snapshot()!.coin ? `已投 ${snapshot()!.coin} 枚` : "投币"} selected={snapshot()!.coin > 0 || props.panel === "coin"}
            disabled={blocked() || snapshot()!.coin >= limit} run={() => toggle("coin")} />
        </>}
        <VideoTool icon="star" caption={snapshot()?.favorite ? "已收藏" : "收藏"}
          label={props.panel === "favorite" ? "关闭收藏" : snapshot()?.favorite ? "已收藏" : "收藏到…"}
          selected={!!snapshot()?.favorite || props.panel === "favorite"}
          disabled={phase() === "loading" || phase() === "writing" || checking() || savingFavorite()}
          run={() => toggle("favorite")} />
        <VideoTool icon="later" caption={later.added() ? "已加入" : "稍后看"} label={later.added() ? "已加入稍后再看" : "加入稍后再看"}
          selected={later.added()} disabled={later.disabled()} run={() => void later.add()} />
        {authorId && <VideoTool icon="share" caption="分享" label={props.panel === "share" ? "收起分享" : "私信分享"}
          selected={props.panel === "share"} disabled={savingFavorite()} run={() => toggle("share")} />}
        {snapshot() && <VideoTool icon="triple" caption={complete(snapshot()!) ? "已三连" : "三连"}
          label={complete(snapshot()!) ? "已三连" : "一键三连"} selected={complete(snapshot()!) || props.panel === "triple"}
          disabled={blocked() || !limit || complete(snapshot()!)} run={() => toggle("triple")} />}
      </View>
      {!!later.message() && <Text style={{ color: color.text }}>{later.message()}</Text>}
      {phase() === "loading" && <Text style={{ color: color.secondary }}>正在读取互动状态…</Text>}
      {phase() === "writing" && <Text style={{ color: color.secondary }}>正在提交…</Text>}
      {checking() && <Text style={{ color: color.text }}>{phase() === "review"
        ? `回执不明确，请核对最新状态：${summary(snapshot()!)}`
        : phase() === "checking" ? "回执不明确，正在核对互动状态…" : "操作结果待确认，请先刷新核对。"}</Text>}
      {!!message() && <Text style={{ color: color.secondary }}>{message()}</Text>}
      {phase() === "review" && <Action label="已核对，继续操作" run={reactions.review} />}
      {(phase() === "unchecked" || phase() === "failed") && <Action label="刷新互动状态" disabled={savingFavorite()}
        run={() => { if (props.panel === "favorite") props.setPanel(null); reactions.retry(); }} />}
      {snapshot() && !limit && <Text style={{ color: color.secondary }}>暂未取得投币上限，投币和三连不可用。</Text>}
      {props.panel === "coin" && snapshot() && <ConfirmSpend snapshot={snapshot()!} limit={limit}
        triple={false} submit={submit} close={() => props.setPanel(null)} />}
      {props.panel === "triple" && snapshot() && <ConfirmSpend snapshot={snapshot()!} limit={limit}
        triple submit={submit} close={() => props.setPanel(null)} />}
      {props.panel === "share" && authorId && <VideoSharing direct={inbox.direct} card={{
        aid, authorId, title: video.title, author: video.author, cover: video.cover,
      }} openChat={(contact) => props.openChat(inbox, contact)} />}
      {props.panel === "favorite" && <FavoriteEditor aid={aid} revision={revision}
        onMembership={reactions.membership} onSaving={savingFavorite.set} onChanged={favoritesChanged} />}
    </View>
  );
}
