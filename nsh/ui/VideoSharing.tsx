import { cleanup, Image, List, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { HomeIcon } from "./HomeIcon";
import { Action, color, Loading, showScrollbars } from "./Controls";
import { messageViewport, type Contact, type Direct, type VideoShare } from "./DirectSession";

type Chat = ReturnType<Direct["chat"]>;

// Only the conversation can resolve uncertainty, after a fresh first page was read.
function ReviewShare(props: { state: Chat }) {
  const state = props.state;
  const subject = () => state.share()?.cardSent ? "附言" : "卡片";
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      <Action label={`已核对，${subject()}已发`} run={() => state.review(true)} />
      <Action label={`已核对，${subject()}未发`} run={() => state.review(false)} />
    </View>
  );
}

export function ShareEditor(props: { direct: Direct; peer: string; close?: () => void }) {
  const { direct, peer } = props;
  const state = direct.chat(peer);
  const blocked = () => state.phase() !== "idle";
  const discard = () => {
    if (blocked()) return;
    state.clearShare();
    props.close?.();
  };
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: color.text, fontWeight: "600", numberOfLines: 2 }}>
        {`${state.share()?.cardSent ? "已分享" : "分享视频"} · ${state.share()?.card.title ?? ""}`}
      </Text>
      <Input accessibilityLabel="分享附言" placeholder={state.share()?.cardSent ? "仅补发附言" : "说点什么（可选）"}
        multiline maxLength={500} readonly={blocked()} value={state.note()}
        onChange={({ value }) => { if (!blocked() && state.share()) state.note.set(value); }}
        style={{ minHeight: 44, maxHeight: 100, padding: 10, borderRadius: 8,
          backgroundColor: props.close ? color.background : color.surface, color: color.text, fontSize: 15 }} />
      {!!state.feedback() && <Text style={{ color: color.secondary }}>{state.feedback()}</Text>}
      {!props.close && state.phase() === "review" && <ReviewShare state={state} />}
      {!state.uncertain() && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Action label={state.sending() ? "发送中…" : state.share()?.cardSent ? "仅发送附言" : "发送分享"} primary
            disabled={blocked() || (!!state.share()?.cardSent && !state.note().trim())}
            run={() => { const share = state.share(); if (share) void direct.send(peer, share); }} />
          <Action label={state.share()?.cardSent ? "放弃附言" : "取消分享"} disabled={blocked()} run={discard} />
        </View>
      )}
    </View>
  );
}

function ConfirmRecipient(props: {
  direct: Direct; contact: Contact; card: VideoShare; close: () => void; openChat: () => void;
}) {
  const { direct, contact, card } = props;
  const state = direct.chat(contact.peer);
  cleanup(state.beginShare(card));
  const conflict = () => state.share() ? state.share()!.card.aid !== card.aid : state.phase() !== "idle";
  return (
    <View style={{ gap: 8 }}>
      <Recipient contact={contact} confirmed />
      {conflict() ? <Text style={{ color: color.secondary }}>该会话还有待处理的消息，请先查看私信。</Text>
        : state.share() ? <ShareEditor direct={direct} peer={contact.peer} close={props.close} />
          : <Text style={{ color: color.text }}>{state.feedback()}</Text>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Action label="更换收件人" disabled={state.sending()} run={props.close} />
        <Action label="查看私信" disabled={state.sending()} run={props.openChat} />
      </View>
    </View>
  );
}

function Recipient(props: { contact: Contact; confirmed?: boolean }) {
  return (
    <View style={{ flexDirection: "row", gap: 10, alignItems: "center", width: "100%", minHeight: 54 }}>
      <View style={{ width: 40, height: 40, borderRadius: 20, overflow: "hidden", backgroundColor: color.divider,
        justifyContent: "center", alignItems: "center" }}>
        {props.contact.avatar ? <Image src={props.contact.avatar} style={{ width: 40, height: 40 }} /> : <HomeIcon name="mine" />}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ color: props.confirmed ? color.accent : color.text, numberOfLines: 1, fontWeight: "600" }}>
          {`${props.confirmed ? "收件人：" : ""}${props.contact.name || "用户"}`}
        </Text>
        <Text style={{ color: color.secondary, fontSize: 12 }}>{`UID ${props.contact.peer}`}</Text>
      </View>
    </View>
  );
}

export function VideoSharing(props: { direct: Direct; card: VideoShare; openChat: (row: Contact) => void }) {
  const list = props.direct.recipients();
  cleanup(list.start());
  const selected = signal<Contact | null>(null);
  const onViewableItemsChange = messageViewport(list.contacts, list, () => !selected());
  return (
    <View style={{ width: "100%", maxWidth: 520, gap: 8, paddingVertical: 8 }}>
      {!selected() && <>
        <View style={{ flexDirection: "row", alignItems: "center", padding: 8, gap: 10, borderRadius: 12, backgroundColor: color.background }}>
          {props.card.cover && <Image src={props.card.cover} style={{ width: 80, height: 45, borderRadius: 6 }} />}
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ color: color.text, numberOfLines: 2, fontSize: 14 }}>{props.card.title}</Text>
            <Text style={{ color: color.secondary, numberOfLines: 1, fontSize: 12 }}>{props.card.author}</Text>
          </View>
        </View>
        <Text style={{ color: color.secondary, fontSize: 13 }}>选择最近的私信联系人</Text>
        {!!list.contacts().length && (
          <List scrollbar={showScrollbars} each={list.contacts()} onViewableItemsChange={onViewableItemsChange} keyExtractor={(row) => row.peer} estimatedItemSize={64}
            style={{ height: Math.min(240, list.contacts().length * 64) }}>
            {(row) => (
              <Button accessibilityLabel={`分享给${row().name || row().peer}`} disabled={props.direct.management.pending() === row().peer}
                onPress={() => selected.set(row())}
                style={{ width: "100%", height: 64, justifyContent: "center", paddingHorizontal: 8, borderRadius: 12 }}
                hoverStyle={{ backgroundColor: color.divider }} focusVisibleStyle={{ backgroundColor: color.divider }}>
                <Recipient contact={row()} />
              </Button>
            )}
          </List>
        )}
        {list.loading() ? <Loading label="正在读取联系人…" />
          : list.failure() ? <Action label={`${list.failure()!.message}，重试`} run={() => void list.load(list.failure()!.first)} />
          : !list.contacts().length && <Text style={{ color: color.secondary }}>暂无一对一私信联系人</Text>}
      </>}
      <Each of={selected() ? [selected()!] : []}>
        {(row) => <ConfirmRecipient direct={props.direct} card={props.card} contact={row()}
          close={() => selected.set(null)} openChat={() => props.openChat(row())} />}
      </Each>
    </View>
  );
}
