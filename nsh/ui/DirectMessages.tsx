import { cleanup, Image, List, signal, Text, View, type JSX } from "nsh";
import { openTimeline, type Contact, type Direct } from "./DirectSession";
import { Button, Input } from "nsh/base";
import { Action, color, Loading } from "./Controls";
import { ContactSettings } from "./ContactSettings";
import { ShareEditor } from "./VideoSharing";

export function messageTime(seconds?: number) {
  if (!seconds) return "";
  const date = new Date(seconds * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function badge(label: string, count?: number | null) {
  return count ? `${label} · ${count > 99 ? "99+" : count}` : label;
}

const name = (contact: Contact) => contact.name || `UID ${contact.peer}`;

type DirectProps = { preview: import("./Gallery").Preview; direct: Direct; openVideo: (address: string) => void; visible: () => boolean };
const mediaLabel = (address: string) => address.startsWith("live") ? "进入直播间"
  : address.startsWith("ep") ? "查看剧集" : "查看视频";

function Avatar(props: { contact: Contact; size: number }) {
  return props.contact.avatar ? (
    <Image src={props.contact.avatar} style={{ width: props.size, height: props.size, borderRadius: props.size / 2 }} />
  ) : (
    <View style={{ width: props.size, height: props.size, borderRadius: props.size / 2,
      backgroundColor: color.divider, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: color.accent, fontSize: 16 }}>{Array.from(name(props.contact))[0]}</Text>
    </View>
  );
}

function Conversation(props: DirectProps & { contact: Contact }) {
  const { direct, contact } = props;
  const peer = contact.peer;
  const timeline = openTimeline(direct, contact);
  cleanup(timeline.dispose);
  const { items, loading, failure, cursor, load, state } = timeline;
  return (
    <View style={{ flex: 1, flexDirection: "column", minWidth: 0, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1 }} />
        {cursor() && <Action label="更早记录" disabled={loading()} run={() => void load(false)} />}
        <Action label="刷新记录" disabled={loading()} run={() => void load(true)} />
      </View>
      <List testID="conversation" each={items()} inverted keyboardDismissMode="on-drag" keyExtractor={(message) => message.id} estimatedItemSize={92}
        style={{ flex: 1 }} onViewableItemsChange={({ viewableItems }) => {
          if (props.visible()) timeline.rendered(viewableItems.map(({ item }) => item));
        }}>
        {(message) => (
          <View style={{ width: "100%", paddingVertical: 8, gap: 10 }}>
            {!!message().timestamp && <Text style={{ fontSize: 12, color: color.secondary, textAlign: "center" }}>
              {messageTime(message().timestamp)}
            </Text>}
            {message().recalled ? <Text style={{ color: color.secondary, fontSize: 13, textAlign: "center" }}>消息已撤回</Text> :
            <View style={{ flexDirection: "row", gap: 8, justifyContent: message().outgoing ? "flex-end" : "flex-start" }}>
              {!message().outgoing && <Avatar contact={contact} size={34} />}
              <View testID={`bubble-${message().id}`} style={{ maxWidth: "80%", borderRadius: 14, padding: 12,
                backgroundColor: message().outgoing ? color.accent : color.surface }}>
                {message().media ? (
                  <Button accessibilityLabel={mediaLabel(message().media!)} onPress={() => {
                    const address = message().media;
                    if (address && !state.recalled.has(message().id)) props.openVideo(address);
                  }} style={{ width: 208, maxWidth: "100%", gap: 6 }}>
                    {message().image && <Image src={message().image!} style={{ width: "100%", aspectRatio: 16 / 9, borderRadius: 6 }} />}
                    <Text style={{ color: message().outgoing ? color.background : color.text, numberOfLines: 2, fontSize: 15 }}>
                      {message().text}
                    </Text>
                    <Text style={{ color: message().outgoing ? color.background : color.accent, fontSize: 13 }}>
                      {mediaLabel(message().media!)}
                    </Text>
                  </Button>
                ) : message().image ? (
                  <Button accessibilityLabel="查看私信图片" onPress={() => {
                    const image = message().image;
                    if (image && !state.recalled.has(message().id)) props.preview([image], 0);
                  }} style={{ maxWidth: "100%", borderRadius: 8, overflow: "hidden" }}>
                    <Image src={message().image!} style={{ width: 172, maxWidth: "100%", height: 144, objectFit: "contain" }} />
                  </Button>
                )
                  : <Text style={{ color: message().outgoing ? color.background : color.text, fontSize: 16, lineHeight: 23 }}>{message().text}</Text>}
              </View>
            </View>}
          </View>
        )}
      </List>
      {loading() ? <Loading label="正在读取聊天记录…" />
        : failure() ? <Action label={`${failure()!.message}，重试`} run={() => void load(failure()!.first)} />
          : !items().length && <Text style={{ color: color.secondary }}>暂无聊天记录</Text>}
      {state.ackError() && <Action label="重试已读确认" run={() => void direct.acknowledge(peer, true)} />}
      {state.share() ? <ShareEditor direct={direct} peer={peer} /> : <TextEditor direct={direct} peer={peer} />}
    </View>
  );
}

function TextEditor(props: { direct: Direct; peer: string }) {
  const { direct, peer } = props;
  const state = direct.chat(peer);
  return (
    <>
      {!!state.feedback() && <Text style={{ color: color.secondary }}>{state.feedback()}</Text>}
      {state.phase() === "review" && <Action label="已核对，继续编辑" run={() => state.review(false)} />}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Input accessibilityLabel="私信正文" placeholder="输入私信" multiline maxLength={500}
          readonly={state.phase() !== "idle"} value={state.draft()} onChange={({ value }) => {
            if (state.phase() === "idle") state.draft.set(value);
          }} style={{ flex: 1, minWidth: 0, minHeight: 44, maxHeight: 120, padding: 12, fontSize: 16,
            backgroundColor: color.surface, color: color.text, borderRadius: 18 }} />
        <Action label={state.sending() ? "发送中…" : "发送"} primary
          disabled={!state.draft().trim() || state.phase() !== "idle"} run={() => void direct.send(peer)} />
      </View>
    </>
  );
}

export function DirectMessages(props: DirectProps & { header: JSX.Element; refresh: () => void; refreshing: boolean }) {
  const direct = props.direct;
  cleanup(direct.mount());
  const list = direct.list;
  const wide = signal(false);
  const split = () => wide() && !!direct.selected();
  const hidden = () => (!!direct.selected() && !wide()) || !!direct.management.contact();
  const manage = (contact: Contact) => {
    if (direct.management.pending()) return;
    direct.selected.set(null);
    direct.notice.set("");
    direct.management.open(contact);
  };
  return (
    <View onLayout={({ bounds }) => wide.set(bounds.size.width >= 820)}
      style={{ flex: 1, flexDirection: "row", gap: split() ? 16 : 0 }}>
      <View accessibilityElementsHidden={hidden()} style={{
        ...(split() ? { width: 344, borderRightWidth: 1, borderRightColor: color.divider, paddingRight: 8 } : { flex: 1 }),
        flexDirection: "column", gap: 8, display: hidden() ? "none" : "flex",
      }}>
        <List testID="sessions" header={props.header} onRefresh={props.refresh} refreshing={props.refreshing}
          onLoadMore={() => { if (!list.failure() && !hidden()) void list.load(false); }}
          each={list.contacts()} estimatedItemSize={80} keyExtractor={(item) => item.peer} style={{ flex: 1 }}>
          {(item) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, width: "100%",
              borderBottomWidth: 1, borderBottomColor: color.divider }}>
              <View role="button" accessibilityLabel={`与${name(item())}的私信`}
                accessibilityHint={badge("长按管理", item().unread)} disabled={direct.management.pending() === item().peer}
                accessibilityState={{ selected: direct.selected()?.peer === item().peer }} onLongPress={() => manage(item())}
                onPress={() => { if (direct.selected()?.peer !== item().peer) direct.selected.set(item()); }}
                style={{ flex: 1, minWidth: 0, minHeight: 72, alignItems: "center", flexDirection: "row", padding: 8,
                  borderRadius: 12, backgroundColor: direct.selected()?.peer === item().peer ? color.surface : color.background,
                  gap: 10 }}
                hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}>
                <Avatar contact={item()} size={44} />
                <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                  <Text style={{ color: color.text, fontWeight: "600", numberOfLines: 1 }}>{name(item())}</Text>
                  <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 1 }}>{item().preview || "暂无消息"}</Text>
                </View>
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Text style={{ color: color.secondary, fontSize: 12 }}>{messageTime(item().timestamp).slice(5)}</Text>
                  {!!item().unread && <Text testID={`unread-${item().peer}`} style={{ backgroundColor: item().muted ? color.secondary : color.accent,
                    color: color.background, minWidth: 18, textAlign: "center", paddingHorizontal: 5, borderRadius: 9, fontSize: 12, lineHeight: 18 }}>
                    {item().unread > 99 ? "99+" : item().unread}
                  </Text>}
                  {item().muted && <Text style={{ color: color.secondary, fontSize: 12 }}>免打扰</Text>}
                </View>
              </View>
              <Action quiet compact label="管理" accessibilityLabel={`管理${name(item())}的私信`} disabled={!!direct.management.pending()}
                run={() => manage(item())} />
            </View>
          )}
        </List>
        {!!direct.notice() && <Text style={{ color: color.secondary }}>{direct.notice()}</Text>}
        {list.loading() ? <Loading label="正在读取会话…" />
          : list.failure() ? <Action label={`${list.failure()!.message}，重试`}
              run={() => void list.load(list.failure()!.first)} />
            : list.cursor() ? <Action label="更多会话" run={() => void list.load(false)} />
              : !list.contacts().length && <Text style={{ color: color.secondary }}>暂无一对一私信</Text>}
      </View>
      {direct.management.contact() && <ContactSettings panel={direct.management} />}
      <Each of={direct.selected() ? [direct.selected()!] : []}>
        {(contact) => <Conversation preview={props.preview} direct={direct} contact={contact()} openVideo={props.openVideo} visible={props.visible} />}
      </Each>
    </View>
  );
}
