import { cleanup, Image, List, Picker, signal, Text, View, type JSX } from "nsh";
import { messageViewport, openTimeline, type Contact, type Direct } from "./DirectSession";
import { Input } from "nsh/base";
import { ConfirmDialog } from "./ConfirmDialog";
import { Action, color, Loading, showScrollbars } from "./Controls";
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
  const timeline = openTimeline(direct, contact, props.visible);
  cleanup(timeline.dispose);
  const { items, loading, failure, load, state } = timeline;
  const loadOlder = messageViewport(items, timeline, props.visible);
  const recall = (id: string) => {
    if (state.phase() !== "idle" || state.share() || state.prompt() || !state.visible()) return;
    if (items().some(item => item.id === id && item.outgoing && !item.recalled)) state.prompt.set({ kind: "recall", id });
  };
  return (
    <View style={{ flex: 1, flexDirection: "column", minWidth: 0, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1 }} />
        <Action label="刷新记录" disabled={loading()} run={() => void load(true)} />
      </View>
      <List scrollbar={showScrollbars} testID="conversation" each={items()} inverted keyboardDismissMode="on-drag" keyExtractor={(message) => message.id} estimatedItemSize={92}
        style={{ flex: 1 }} onViewableItemsChange={(event) => {
          timeline.rendered(event.viewableItems.map(({ item }) => item));
          loadOlder(event);
        }}>
        {(message) => (
          <View style={{ width: "100%", paddingVertical: 8, gap: 10 }}>
            {!!message().timestamp && <Text style={{ fontSize: 12, color: color.secondary, textAlign: "center" }}>
              {messageTime(message().timestamp)}
            </Text>}
            {message().recalled ? <Text style={{ color: color.secondary, fontSize: 13, textAlign: "center" }}>消息已撤回</Text> :
            <View style={{ flexDirection: "row", gap: 8, justifyContent: message().outgoing ? "flex-end" : "flex-start" }}>
              {!message().outgoing && <Avatar contact={contact} size={34} />}
              <View testID={`bubble-${message().id}`}
                role={message().media || message().image ? "button" : undefined}
                focusable={!!message().media || !!message().image}
                accessibilityLabel={message().media ? mediaLabel(message().media!) : message().image ? "查看私信图片" : undefined}
                accessibilityHint={message().outgoing ? "长按或右键撤回" : undefined}
                onLongPress={message().outgoing ? () => recall(message().id) : undefined}
                onContextMenu={message().outgoing ? () => recall(message().id) : undefined}
                onPress={message().media || message().image ? () => {
                  const item = message();
                  if (state.recalled().has(item.id)) return;
                  if (item.media) props.openVideo(item.media);
                  else if (item.image) props.preview([item.image], 0);
                } : undefined}
                style={{ maxWidth: "80%", borderRadius: 14, padding: 12,
                backgroundColor: message().outgoing ? color.accent : color.surface }}>
                {message().media ? (
                  <View style={{ width: 208, maxWidth: "100%", gap: 6 }}>
                    {message().image && <Image src={message().image!} style={{ width: "100%", aspectRatio: 16 / 9, borderRadius: 6 }} />}
                    <Text style={{ color: message().outgoing ? color.background : color.text, numberOfLines: 2, fontSize: 15 }}>
                      {message().text}
                    </Text>
                    <Text style={{ color: message().outgoing ? color.background : color.accent, fontSize: 13 }}>
                      {mediaLabel(message().media!)}
                    </Text>
                  </View>
                ) : message().image ? (
                  <Image src={message().image!} style={{ width: 172, maxWidth: "100%", height: 144, borderRadius: 8, objectFit: "contain" }} />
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
      <Each of={state.prompt() ? [state.prompt()!] : []}>{item => {
        const prompt = item();
        return <ConfirmDialog title={prompt.kind === "recall" ? "撤回这条私信？" : "发送图片给" + name(contact) + "？"}
          cancel={state.cancelPrompt} confirmLabel={prompt.kind === "recall" ? "撤回" : "发送图片"}
          confirm={() => void direct.confirm(peer)} disabled={!state.visible() || state.phase() !== "idle"}>
          {prompt.kind === "sendImage" && <Image src={prompt.preview} accessibilityLabel="待发送的图片"
            style={{ width: "100%", height: 180, objectFit: "contain" }} />}
        </ConfirmDialog>;
      }}</Each>
    </View>
  );
}

function TextEditor(props: { direct: Direct; peer: string }) {
  const { direct, peer } = props;
  const state = direct.chat(peer);
  const picking = signal(false);
  let alive = true;
  cleanup(() => { alive = false; });
  const pick = async () => {
    const available = () => alive && state.phase() === "idle" && !state.prompt() && direct.selected()?.peer === peer;
    if (picking() || !available()) return;
    picking.set(true);
    state.feedback.set("");
    try {
      const [item] = await Picker.pickImages({ multiple: false, limit: 1, maxDimension: 2560 });
      if (!item || !available()) return;
      if (!item.file.size || item.file.size > 4 * 1024 * 1024) {
        state.feedback.set("请选择不超过 4 MiB 的图片");
        return;
      }
      const bytes = await item.file.arrayBuffer();
      if (!available()) return;
      state.prompt.set({ kind: "sendImage", data: Buffer.from(bytes).toString("base64"), preview: URL.createObjectURL(item.file) });
    } catch {
      if (available()) state.feedback.set("无法读取所选图片，请重新选择");
    } finally {
      if (alive) picking.set(false);
    }
  };
  return (
    <>
      {!!state.feedback() && <Text style={{ color: color.secondary }}>{state.feedback()}</Text>}
      {state.phase() === "review" && <Action label="已核对，继续编辑" run={() => state.review(false)} />}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Action compact quiet label="图片" accessibilityLabel="选择私信图片" disabled={picking() || state.phase() !== "idle"}
          run={() => void pick()} />
        <Input accessibilityLabel="私信正文" placeholder="输入私信" multiline maxLength={500}
          readonly={state.phase() !== "idle"} value={state.draft()} onChange={({ value }) => {
            if (state.phase() === "idle") state.draft.set(value);
          }} style={{ flex: 1, minWidth: 0, minHeight: 44, maxHeight: 120, padding: 12, fontSize: 16,
            backgroundColor: color.surface, color: color.text, borderRadius: 18 }} />
        <Action label={state.sending() ? "发送中…" : "发送"} primary
          disabled={picking() || !state.draft().trim() || state.phase() !== "idle"} run={() => void direct.send(peer)} />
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
  const onViewableItemsChange = messageViewport(list.contacts, list, () => props.visible() && !hidden());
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
        <List scrollbar={showScrollbars} testID="sessions" header={props.header} onRefresh={props.refresh} refreshing={props.refreshing}
          onViewableItemsChange={onViewableItemsChange}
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
            : !list.contacts().length && <Text style={{ color: color.secondary }}>暂无一对一私信</Text>}
      </View>
      {direct.management.contact() && <ContactSettings panel={direct.management} />}
      <Each of={direct.selected() ? [direct.selected()!] : []}>
        {(contact) => <Conversation preview={props.preview} direct={direct} contact={contact()} openVideo={props.openVideo} visible={props.visible} />}
      </Each>
    </View>
  );
}
