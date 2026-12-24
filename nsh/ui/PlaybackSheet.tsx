import { Overlay, Text, View, type JSX } from "nsh";
import { Button } from "nsh/base";
import { color } from "./Controls";
import { PlayerButton } from "./PlayerControls";

export function PlaybackSheet(props: {
  name: string; side: boolean; height: number; title: string; dismiss: string;
  close: () => void; action?: JSX.Element; children: JSX.Element;
}) {
  return <Overlay onCancel={props.close} style={{ left: 0, right: 0, top: 0, bottom: 0,
    alignItems: props.side ? "flex-end" : "center", justifyContent: props.side ? "center" : "flex-end",
    paddingTop: "calc(env(safe-area-inset-top) + 10px)", paddingRight: "env(safe-area-inset-right)",
    paddingLeft: "env(safe-area-inset-left)", backgroundColor: "#05060a77" }}>
    <Button testID={props.name + "-backdrop"} accessible={false} focusable={false} onPress={props.close}
      style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />
    <View testID={props.name + "-panel"} style={{ width: "100%", maxWidth: props.side ? 360 : 480,
      height: Math.min(560, props.height), maxHeight: props.side ? "100%" : "72%",
      minHeight: 0, backgroundColor: color.surface, paddingHorizontal: 10,
      paddingBottom: "calc(env(safe-area-inset-bottom) + 8px)", borderTopLeftRadius: 20,
      borderTopRightRadius: props.side ? 0 : 20, borderBottomLeftRadius: props.side ? 20 : 0 }}>
      <View style={{ flexDirection: "row", height: 54, alignItems: "center", gap: 6, paddingLeft: 6,
        borderBottomWidth: 1, borderBottomColor: color.divider }}>
        <Text style={{ flex: 1, numberOfLines: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>{props.title}</Text>
        {props.action}
        <PlayerButton label={props.dismiss} icon="close" run={props.close} />
      </View>
      {props.children}
    </View>
  </Overlay>;
}
