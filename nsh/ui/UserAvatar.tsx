import { Image, View } from "nsh";
import { HomeIcon } from "./HomeIcon";
import { color } from "./Paint";

export function UserAvatar(props: { src?: string | null; size: number }) {
  return (
    <View style={{ width: props.size, height: props.size, borderRadius: props.size / 2, overflow: "hidden",
      backgroundColor: color.surface, alignItems: "center", justifyContent: "center" }}>
      {props.src ? <Image src={props.src} style={{ width: props.size, height: props.size }} /> : <HomeIcon name="mine" />}
    </View>
  );
}
