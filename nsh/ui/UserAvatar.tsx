import { Canvas, Image, Path2D, signal, View } from "nsh";
import { color } from "./Paint";

export function UserAvatar(props: { src?: string | null; size: number }) {
  const failed = signal<string | null>(null);
  return (
    <View style={{ width: props.size, height: props.size, borderRadius: props.size / 2, overflow: "hidden",
      backgroundColor: color.isDark ? "#2a3342" : "#e5e2dd" }}>
      {props.src && failed() !== props.src ?
        <Each of={[props.src]}>{(src) => <Image src={src()!} style={{ width: props.size, height: props.size, objectFit: "cover" }}
          onError={() => failed.set(src()!)} />}</Each> :
        <Canvas accessibilityLabel="默认头像" style={{ width: props.size, height: props.size }} draw={(cx, { width, height }) => {
          cx.scale(width / 55, height / 55);
          cx.fillStyle = color.isDark ? "#86929e" : "#aaa7a0";
          cx.fill(new Path2D("M19 22.5a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0 M12 50Q12 34 27.5 34T43 50Z"));
        }} />}
    </View>
  );
}
