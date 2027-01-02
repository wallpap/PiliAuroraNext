import { Canvas, cleanup, Clipboard, host, Path2D, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { SwitchArt } from "./Paint";
import { VideoSheet } from "./VideoSheet";
import { Action, color, Loading } from "./Controls";
import type { Contact } from "./DirectSession";
import { FavoriteEditor } from "./Favorites";
import type { Inbox } from "./Messages";
import { complete, createReactions, type Change, type Reactions, type Receipt } from "./VideoReactions";
import type { Intro } from "./VideoIntro";
import { compactCount, type Video } from "./VideoRow";
import { VideoSharing } from "./VideoSharing";
import { createAddWatchLater } from "./WatchLater";
import { VideoTool } from "./VideoTool";

export type VideoPanel = "favorite" | "share" | "coin" | "triple" | "download" | "signin" | null;

type Owner = {
  intro?: Intro; isSeason: boolean;
  aid: string; authorId: string | null; video: Video; coinLimit?: number;
  revision: number; inbox: Inbox; favoritesChanged?: () => void; laterChanged?: () => void;
  activityChanged?: (change: Change) => void;
  openChat: (owner: Inbox, contact: Contact) => void;
};

function CoinChoice(props: { amount: number; selected: boolean; run: () => void }) {
  return (
    <Button accessibilityLabel={`${props.amount} 枚`} selected={props.selected} onPress={props.run}
      style={{ flex: 1, minWidth: 0, height: 92, alignItems: "center", justifyContent: "center", gap: 4,
        borderRadius: 14, borderWidth: 1, borderColor: props.selected ? color.accent : color.divider,
        backgroundColor: props.selected ? color.primaryContainer : color.background }}
      hoverStyle={{ borderColor: color.secondary }} focusVisibleStyle={{ borderColor: color.text }}>
      <Canvas accessible={false} style={{ width: 72, height: 48, pointerEvents: "none" }} draw={(cx) => {
        const gold = props.selected ? "#ffd481" : color.secondary;
        cx.lineWidth = 2;
        cx.lineJoin = "round";
        for (const x of props.amount === 1 ? [36] : [24, 47]) {
          cx.beginPath();
          cx.roundRect(x - 19, 5, 38, 38, 19);
          cx.fillStyle = props.selected ? "#71462f" : color.divider;
          cx.fill();
          cx.strokeStyle = gold;
          cx.stroke();
          cx.stroke(new Path2D(`M${x-9} 16 H${x+9} M${x} 16 V34 M${x-7} 31 V22 H${x+7} V31`));
        }
      }} />
      <Text style={{ color: props.selected ? color.onPrimaryContainer : color.secondary, fontWeight: "600" }}>{`${props.amount} 枚`}</Text>
    </Button>
  );
}

function ConfirmSpend(props: {
  snapshot: Reactions; limit: number; triple: boolean; submit: (change: Change) => void; close: () => void;
}) {
  const { snapshot: expected, limit } = props;
  const remaining = limit - expected.coin;
  const amount = signal(1);
  const withLike = signal(false);
  return (
    <VideoSheet title={props.triple ? "确认一键三连" : "选择投币数量"} dismiss={props.triple ? "关闭三连面板" : "关闭投币面板"} close={props.close}>
      <View style={{ gap: 12 }}>
        <Text style={{ color: color.secondary }}>{props.triple
          ? `将点赞、投币并收藏。${remaining > 0 ? `最多再消耗 ${remaining} 枚硬币，投币后无法撤回。` : "投币已达上限。"}`
          : `已投 ${expected.coin} / ${limit} 枚，投币后无法撤回。`}</Text>
        {!props.triple && <>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <CoinChoice amount={1} selected={amount() === 1} run={() => amount.set(1)} />
            {remaining >= 2 && <CoinChoice amount={2} selected={amount() === 2} run={() => amount.set(2)} />}
          </View>
          {!expected.like && <Button accessibilityLabel="同时点赞" selected={withLike()} onPress={() => withLike.set(!withLike())}
            style={{ flexDirection: "row", minHeight: 44, alignItems: "center", borderRadius: 10, paddingHorizontal: 8 }}
            focusVisibleStyle={{ backgroundColor: color.divider }} hoverStyle={{ backgroundColor: color.divider }}>
            <Text style={{ flex: 1, color: color.text }}>同时点赞</Text>
            <SwitchArt checked={withLike()} disabled={false} />
          </Button>}
        </>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
          <Action label="取消" run={props.close} />
          <Action label={props.triple ? "确认三连" : `确认投 ${amount()} 枚`} primary run={() => props.submit(props.triple
            ? { kind: "triple", expected, limit }
            : { kind: "coin", expected, limit, amount: amount(), withLike: withLike() })} />
        </View>
      </View>
    </VideoSheet>
  );
}

function summary(s: Reactions) {
  return `${s.like ? "已点赞" : s.dislike ? "已点踩" : "未点赞"} · 已投 ${s.coin} 枚 · ${s.favorite ? "已收藏" : "未收藏"}`;
}

// Mounted per video and main-account revision, independently of part and quality changes.
export function createVideoActions(owner: Owner) {
  const { aid, revision, favoritesChanged, laterChanged } = owner;
  const later = createAddWatchLater({ aid, revision, onAdded: laterChanged });
  const reactions = createReactions(async (request) => {
    let receipt: Receipt;
    try {
      receipt = await host.call<Receipt>("vod.query", {
        action: "videoReaction", aid, roleRevision: revision, request,
      });
    } catch (error) {
      if (request.kind === "read") throw error;
      receipt = { state: "unknown" };
    }
    if (request.kind !== "read" &&
        (receipt.state === "confirmed" || receipt.state === "partial" || receipt.state === "unknown")) {
      owner.activityChanged?.(request);
      if (request.kind === "triple" && !request.expected.favorite &&
          (receipt.state === "unknown" || receipt.snapshot.favorite)) {
        favoritesChanged?.();
      }
    }
    return receipt;
  });
  cleanup(reactions.dispose);
  return { ...owner, reactions, later, savingFavorite: signal(false) };
}

export function GuestVideoActions(props: {
  intro?: Intro; bvid: string; panel: VideoPanel; setPanel: (panel: VideoPanel) => void;
}) {
  const signIn = () => props.setPanel("signin");
  const caption = (count: number | null | undefined, label: string) => count == null ? label : compactCount(count);
  return <>
    <View style={{ flexDirection: "row", flexWrap: "wrap", width: "100%" }}>
      <VideoTool icon="like" label="点赞" caption={caption(props.intro?.likes, "点赞")} run={signIn} />
      <VideoTool icon="dislike" label="点踩" caption="点踩" run={signIn} />
      <VideoTool icon="coin" label="投币" caption={caption(props.intro?.coins, "投币")} run={signIn} />
      <VideoTool icon="star" label="收藏" caption={caption(props.intro?.favorites, "收藏")} run={signIn} />
      <VideoTool icon="later" label="加入稍后再看" caption="再看" run={signIn} />
      <VideoTool icon="share" label="分享" caption={caption(props.intro?.shares, "分享")} run={() => props.setPanel("share")} />
    </View>
    {props.panel === "share" && <VideoSheet title="分享" dismiss="收起分享" close={() => props.setPanel(null)}>
      <CopyVideoLink bvid={props.bvid} />
    </VideoSheet>}
  </>;
}

function CopyVideoLink(props: { bvid: string }) {
  const message = signal("");
  const copy = async () => {
    try {
      await Clipboard.writeText("https://www.bilibili.com/video/" + props.bvid);
      message.set("链接已复制");
    } catch {
      message.set("复制失败，请重试");
    }
  };
  return <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
    <Action label="复制链接" run={() => void copy()} />
    {!!message() && <Text style={{ color: color.secondary }}>{message()}</Text>}
  </View>;
}

export function VideoActions(props: {
  session: ReturnType<typeof createVideoActions>; compact?: boolean;
  panel: VideoPanel; setPanel: (panel: VideoPanel) => void;
}) {
  const { aid, authorId, video, revision, inbox, coinLimit, intro, isSeason, favoritesChanged, openChat,
    reactions, later, savingFavorite } = props.session;
  const { phase, message, snapshot } = reactions;
  const limit = coinLimit === 1 || coinLimit === 2 ? coinLimit : 0;
  const blocked = () => phase() !== "ready" || savingFavorite();
  const toggle = (panel: VideoPanel) => props.setPanel(props.panel === panel ? null : panel);
  const submit = (change: Change) => {
    if (blocked() || ("expected" in change && props.panel !== change.kind)) return;
    props.setPanel(null);
    void reactions.submit(change);
  };
  const showDislike = () => !isSeason && snapshot()?.dislike !== undefined;
  const canTriple = () => !blocked() && !!limit && !!snapshot() && !complete(snapshot()!);
  const openTriple = () => { if (canTriple()) props.setPanel("triple"); };
  const caption = (count: number | null | undefined, fallback: string, field?: "like" | "coin" | "favorite") => {
    if (count == null) return fallback;
    const initial = reactions.initial();
    const current = snapshot();
    const delta = field && initial && current ? Number(current[field]) - Number(initial[field]) : 0;
    return compactCount(Math.max(0, count + delta));
  };
  const checking = () => phase() === "checking" || phase() === "unchecked" || phase() === "review";
  const feedback = () => phase() !== "ready" || !!message() || !!later.message() || (!props.compact && !limit);
  return (
    <View style={{ width: props.compact ? (snapshot() ? (showDislike() ? 264 : 220) : 88) : "100%", gap: 8, alignItems: "flex-start" }}>
      <View style={{ width: "100%", flexDirection: "row", flexWrap: "wrap" }}>
        {snapshot() && <>
          <VideoTool compact={props.compact} icon="like" hold={canTriple() ? openTriple : undefined}
            caption={caption(intro?.likes, snapshot()!.like ? "已赞" : "点赞", "like")} label={snapshot()!.like ? "已点赞" : "点赞"}
            selected={snapshot()!.like} disabled={blocked()} run={() => submit({ kind: "like", liked: !snapshot()!.like })} />
          {showDislike() && <VideoTool compact={props.compact} icon="dislike" caption="点踩"
            label={snapshot()!.dislike ? "已点踩" : "点踩"} selected={snapshot()!.dislike} disabled={blocked()}
            run={() => submit({ kind: "dislike", disliked: !snapshot()!.dislike })} />}
          <VideoTool compact={props.compact} icon="coin"
            caption={caption(intro?.coins, snapshot()!.coin ? `已投${snapshot()!.coin}` : "投币", "coin")}
            label={snapshot()!.coin ? `已投 ${snapshot()!.coin} 枚` : "投币"} selected={snapshot()!.coin > 0 || props.panel === "coin"}
            disabled={blocked() || snapshot()!.coin >= limit} run={() => toggle("coin")} />
        </>}
        <VideoTool compact={props.compact} icon="star" caption={caption(intro?.favorites, snapshot()?.favorite ? "已收藏" : "收藏", "favorite")}
          label={snapshot()?.favorite ? "已收藏" : "收藏到…"}
          selected={!!snapshot()?.favorite || props.panel === "favorite"}
          disabled={phase() === "loading" || phase() === "writing" || checking() || savingFavorite()}
          run={() => toggle("favorite")} />
        <VideoTool compact={props.compact} icon="later" caption={later.added() ? "已加入" : "再看"} label={later.added() ? "已加入稍后再看" : "加入稍后再看"}
          selected={later.added()} disabled={later.disabled()} run={() => void later.add()} />
        {!props.compact && authorId && <VideoTool icon="share" caption={caption(intro?.shares, "分享")} label="私信分享"
          selected={props.panel === "share"} disabled={savingFavorite()} run={() => toggle("share")} />}
        {snapshot() && (props.compact || isSeason) && <VideoTool compact={props.compact} icon="triple" caption={complete(snapshot()!) ? "已三连" : "三连"}
          label={complete(snapshot()!) ? "已三连" : "一键三连"} selected={complete(snapshot()!) || props.panel === "triple"}
          disabled={!canTriple()} run={() => toggle("triple")} />}
      </View>
      {feedback() && <View style={props.compact ? { position: "absolute", top: 46, right: 0, width: 220, gap: 4, padding: 8,
        backgroundColor: color.surfaceContainerHigh + "f2", borderRadius: 10, overflow: "hidden" } : { gap: 8 }}>
        {!!later.message() && <Text style={{ color: color.text }}>{later.message()}</Text>}
        {phase() === "loading" && <Loading label="正在读取互动状态…" />}
        {phase() === "writing" && <Loading label="正在提交…" />}
        {checking() && <Text style={{ color: color.text }}>{phase() === "review"
          ? `回执不明确，请核对最新状态：${summary(snapshot()!)}`
          : phase() === "checking" ? "回执不明确，正在核对互动状态…" : "操作结果待确认，请先刷新核对。"}</Text>}
        {!!message() && <Text style={{ color: color.secondary }}>{message()}</Text>}
        {phase() === "review" && <Action label="已核对，继续操作" run={reactions.review} />}
        {(phase() === "unchecked" || phase() === "failed") && <Action label="刷新互动状态" disabled={savingFavorite()}
          run={() => { if (props.panel === "favorite") props.setPanel(null); reactions.retry(); }} />}
        {!props.compact && snapshot() && !limit && <Text style={{ color: color.secondary }}>暂未取得投币上限，投币和三连不可用。</Text>}
      </View>}
      {props.panel === "coin" && snapshot() && <ConfirmSpend snapshot={snapshot()!} limit={limit}
        triple={false} submit={submit} close={() => props.setPanel(null)} />}
      {props.panel === "triple" && snapshot() && <ConfirmSpend snapshot={snapshot()!} limit={limit}
        triple submit={submit} close={() => props.setPanel(null)} />}
      {props.panel === "share" && authorId && <VideoSheet title="私信分享" dismiss="收起分享" close={() => props.setPanel(null)}>
        {!!video.bvid && <CopyVideoLink bvid={video.bvid} />}
        <VideoSharing direct={inbox.direct} card={{
          aid, authorId, title: video.title, author: video.author, cover: video.cover,
        }} openChat={(contact) => openChat(inbox, contact)} />
      </VideoSheet>}
      {props.panel === "favorite" && <VideoSheet title="收藏到" dismiss="关闭收藏" locked={savingFavorite()} close={() => props.setPanel(null)}>
        <FavoriteEditor aid={aid} revision={revision}
          onMembership={reactions.membership} onSaving={savingFavorite.set} onChanged={favoritesChanged} />
      </VideoSheet>}
    </View>
  );
}
