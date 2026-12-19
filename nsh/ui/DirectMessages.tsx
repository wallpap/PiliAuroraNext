import { cleanup, Image, List, Text, View, type JSX } from "nsh";
import { openTimeline, type Contact, type Direct } from "./DirectSession";
import { Button, Input } from "nsh/base";
import { Action, color } from "./Controls";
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

type DirectProps = { direct: Direct; openVideo: (address: string) => void; visible: () => boolean };
const mediaLabel = (address: string) => address.startsWith("live") ? "进入直播间"
  : address.startsWith("ep") ? "查看剧集" : "查看视频";

function Conversation(props: DirectProps & { contact: Contact }) {
  const { direct, contact } = props;
  const peer = contact.peer;
  const timeline = openTimeline(direct, contact);
  cleanup(timeline.dispose);
  const { items, loading, failure, cursor, load, state } = timeline;
  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, minWidth: 0, color: color.text, fontSize: 17, numberOfLines: 1 }}>{name(contact)}</Text>
        {cursor() && <Action label="更早记录" disabled={loading()} run={() => void load(false)} />}
        <Action label="刷新记录" disabled={loading()} run={() => void load(true)} />
      </View>
      <List each={items()} inverted keyExtractor={(message) => message.id} estimatedItemSize={84}
        style={{ flex: 1 }} onViewableItemsChange={({ viewableItems }) => {
          if (props.visible()) timeline.rendered(viewableItems.map(({ item }) => item));
        }}>
        {(message) => (
          <View style={{ width: "100%", paddingVertical: 7, gap: 4, alignItems: message().outgoing ? "flex-end" : "flex-start" }}>
            <Text style={{ fontSize: 12, color: color.secondary }}>{messageTime(message().timestamp)}</Text>
            <View style={{ maxWidth: "85%", borderRadius: 10, padding: 10,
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
              ) : message().image ? <Image src={message().image!} style={{ width: 172, height: 144, objectFit: "contain" }} />
                : <Text style={{ color: message().outgoing ? color.background : color.text, fontSize: 15 }}>{message().text}</Text>}
            </View>
          </View>
        )}
      </List>
      {loading() ? <Text style={{ color: color.secondary }}>正在读取聊天记录…</Text>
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
          }} style={{ flex: 1, minWidth: 0, minHeight: 44, maxHeight: 120, padding: 10, fontSize: 15,
            backgroundColor: color.surface, color: color.text, borderRadius: 8 }} />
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
  const hidden = () => !!direct.selected() || !!direct.management.contact();
  return (
    <>
      <View accessibilityElementsHidden={hidden()} style={{
        flex: 1, flexDirection: "column", gap: 8, display: hidden() ? "none" : "flex",
      }}>
        <List header={props.header} onRefresh={props.refresh} refreshing={props.refreshing}
          onLoadMore={() => { if (!list.failure() && !hidden()) void list.load(false); }}
          each={list.contacts()} estimatedItemSize={80} keyExtractor={(item) => item.peer} style={{ flex: 1 }}>
          {(item) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, width: "100%",
              borderBottomWidth: 1, borderBottomColor: color.divider }}>
              <Button accessibilityLabel={`与${name(item())}的私信`} disabled={direct.management.pending() === item().peer}
                onPress={() => direct.selected.set(item())}
                style={{ flex: 1, minWidth: 0, minHeight: 72, alignItems: "center", flexDirection: "row", padding: 8,
                  gap: 10 }}
                hoverStyle={{ backgroundColor: color.surface }} focusVisibleStyle={{ borderBottomColor: color.accent }}>
                {item().avatar && <Image src={item().avatar!} style={{ width: 42, height: 42, borderRadius: 21 }} />}
                <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                  <Text style={{ color: color.text, fontWeight: "600", numberOfLines: 1 }}>{badge(name(item()), item().unread)}</Text>
                  <Text style={{ color: color.secondary, fontSize: 13, numberOfLines: 2 }}>{item().preview || "暂无消息"}</Text>
                </View>
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Text style={{ color: color.secondary, fontSize: 12 }}>{messageTime(item().timestamp).slice(5)}</Text>
                  {item().muted && <Text style={{ color: color.secondary, fontSize: 12 }}>免打扰</Text>}
                </View>
              </Button>
              <Action label="管理" accessibilityLabel={`管理${name(item())}的私信`} disabled={!!direct.management.pending()}
                run={() => { direct.notice.set(""); direct.management.open(item()); }} />
            </View>
          )}
        </List>
        {!!direct.notice() && <Text style={{ color: color.secondary }}>{direct.notice()}</Text>}
        {list.loading() ? <Text style={{ color: color.secondary }}>正在读取会话…</Text>
          : list.failure() ? <Action label={`${list.failure()!.message}，重试`}
              run={() => void list.load(list.failure()!.first)} />
            : list.cursor() ? <Action label="更多会话" run={() => void list.load(false)} />
              : !list.contacts().length && <Text style={{ color: color.secondary }}>暂无一对一私信</Text>}
      </View>
      {direct.management.contact() && <ContactSettings panel={direct.management} />}
      <Each of={direct.selected() ? [direct.selected()!] : []}>
        {(contact) => <Conversation direct={direct} contact={contact()} openVideo={props.openVideo} visible={props.visible} />}
      </Each>
    </>
  );
}
