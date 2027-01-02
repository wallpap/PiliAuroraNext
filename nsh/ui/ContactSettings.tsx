import { Scroll, Text, View } from "nsh";
import { Action, color, showScrollbars } from "./Controls";
import type { Direct } from "./DirectSession";

type Management = Direct["management"];

function ContactSwitch(props: { panel: Management; setting: "mute" | "contentPush" }) {
  const { panel, setting } = props;
  const label = setting === "mute" ? "消息免打扰" : "内容推送";
  const value = panel.switches[setting];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56 }}>
      <Text style={{ flex: 1, color: color.text, fontSize: 16 }}>{label}</Text>
      {value() === "failed" ? <Action label="重试" accessibilityLabel={`重试读取${label}`}
        disabled={panel.busy()} run={() => panel.retry(setting)} />
        : typeof value() === "boolean" ? (
          <Action label={value() ? "已开启" : "已关闭"} primary={!!value()} disabled={panel.busy()}
            accessibilityLabel={`${value() ? "关闭" : "开启"}${label}`} run={() => void panel.change(setting)} />
        ) : <Text style={{ color: color.secondary }}>{value() === null ? "暂不支持" : "读取中…"}</Text>}
    </View>
  );
}

export function ContactSettings(props: { panel: Management }) {
  const panel = props.panel;
  const removing = () => panel.confirm() === "remove";
  return (
    <Scroll scrollbar={showScrollbars} style={{ flex: 1 }} contentStyle={{ gap: 12, padding: 8 }}>
      <Text style={{ color: color.text, fontSize: 19, fontWeight: "600" }}>{panel.contact()?.name || "私信联系人"}</Text>
      <Text style={{ color: color.secondary }}>{`UID ${panel.contact()?.peer}`}</Text>
      {panel.confirm() ? (
        <>
          <Text style={{ color: color.text, fontSize: 16 }}>
            {removing() ? "确定从私信列表移除这个会话？此操作会同步到账号。" : "确定关闭这位联系人的内容推送？"}
          </Text>
          <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
            <Action label="取消" run={panel.back} />
            <Action label={removing() ? "确认移除" : "确认关闭推送"} primary
              run={() => { const action = panel.confirm(); if (action) void panel.change(action); }} />
          </View>
        </>
      ) : (
        <>
          <ContactSwitch panel={panel} setting="mute" />
          <ContactSwitch panel={panel} setting="contentPush" />
          {panel.pending() ? <Text style={{ color: color.secondary }}>正在保存…</Text>
            : !!panel.feedback() && <Text style={{ color: color.secondary }}>{panel.feedback()}</Text>}
          <View style={{ borderTopColor: color.divider, borderTopWidth: 1, paddingTop: 16, gap: 8 }}>
            {panel.hasDraft() && <Text style={{ color: color.secondary }}>请先回到聊天处理草稿或待确认的消息。</Text>}
            <Action label="移除会话" disabled={panel.busy() || panel.hasDraft()} run={() => void panel.change("remove")} />
          </View>
        </>
      )}
    </Scroll>
  );
}
