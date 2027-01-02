import { List, Text, View } from "nsh";
import { Action, color, Loading, showScrollbars } from "./Controls";
import type { SubscriptionCleanup } from "./SubscriptionCleanup";

export function SubscriptionReview(props: { cleanup: SubscriptionCleanup }) {
  const { phase, progress, plans, skipped, scan, apply, close, hide } = props.cleanup;
  const busy = () => phase() === "scanning" || phase() === "applying";
  const removals = () => plans().filter((plan) => plan.aids === null).length;
  return (
    <View style={{ flex: 1, gap: 12 }}>
      <Text style={{ color: color.text, fontSize: 17, fontWeight: "600" }}>清理失效订阅</Text>
      {phase() === "preview" ? (
        <>
          <Text style={{ color: color.text }}>
            {plans().length ? `将从主账号取消 ${removals()} 项订阅` + (hide ? `，并在本机更新 ${plans().length - removals()} 项隐藏记录` : "") : "没有可清理的失效订阅"}
          </Text>
          <Text style={{ color: color.secondary, fontSize: 13 }}>
            {hide ? "仅取消已失效或全部视频均已失效的订阅。其余失效视频仅在本机隐藏。" : "仅取消已失效或全部视频均已失效的订阅，保留空订阅。"}
          </Text>
          {plans().length > 0 && (
            <List scrollbar={showScrollbars} each={plans()} keyExtractor={(plan) => `${plan.row.kind}:${plan.row.id}`} estimatedItemSize={70} style={{ flex: 1 }}>
              {(plan) => (
                <View style={{ gap: 4, paddingVertical: 8 }}>
                  <Text style={{ color: color.text, numberOfLines: 2 }}>{plan().row.title}</Text>
                  <Text style={{ color: color.secondary, fontSize: 13 }}>
                    {plan().aids === null ? (plan().row.kind === "folder" ? "取消订阅收藏夹" : "取消订阅合集") : plan().aids!.length ? `本机隐藏 ${plan().aids!.length} 个视频` : "恢复显示已可用的视频"}
                  </Text>
                </View>
              )}
            </List>
          )}
        </>
      ) : busy() ? <Loading label={progress()} /> : <Text style={{ color: color.text }}>{progress()}</Text>}
      {skipped() > 0 && <Text style={{ color: color.secondary }}>{`${skipped()} 项无法完整核实，已保留。`}</Text>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {phase() !== "applying" && <Action label={phase() === "result" ? "刷新核对" : phase() === "scanning" ? "停止检查" : "返回订阅"} run={close} />}
        {phase() === "error" && <Action label="重新检查" run={() => void scan()} />}
        {phase() === "preview" && plans().length > 0 && <Action label="确认清理" primary run={() => void apply()} />}
      </View>
    </View>
  );
}
