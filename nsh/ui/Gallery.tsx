import { cleanup, Image, keymap, Overlay, Scroll, signal, Text, View,
  type GestureResponderEvent, type PressEvent, type ScrollRef } from "nsh";
import { Button } from "nsh/base";
import { Action, color, Loading } from "./Controls";
import { Hint } from "./Hint";
import { LineIcon } from "./HomeIcon";

type Selection = { pictures: string[]; index: number };
export type Preview = (pictures: string[], index: number) => void;

export function createGallery() {
  const selection = signal<Selection | null>(null);
  const preview: Preview = (pictures, index) => {
    if (pictures[index]) selection.set({ pictures, index });
  };
  return { selection, preview, close: () => selection.set(null) };
}

function GalleryButton(props: { label: string; path: string; run: () => void; disabled?: boolean }) {
  return <Button accessibilityLabel={props.label} tooltip={<Hint label={props.label} />}
    onPress={props.run} disabled={props.disabled} disabledStyle={{ opacity: 0.3 }}
    hoverStyle={{ backgroundColor: "#ffffff25" }} focusVisibleStyle={{ backgroundColor: "#ffffff35" }}
    activeStyle={{ opacity: 0.65 }}
    style={{ width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" }}>
    <LineIcon path={props.path} stroke="#ffffff" size={24} />
  </Button>;
}

function Photo(props: Selection & { close: () => void; preview: Preview }) {
  // The host only projects normalized CDN thumbnails. Upgrade the requested
  // size for the active photo, never download every full-size image in a feed.
  const url = props.pictures[props.index];
  const source = url.replace(/@(144w_144h_1c|320w|360w_480h_1c|480w_270h_1c|640w|720w|1280w)\.webp$/, "@1600w.webp");
  const ready = signal(false);
  const failed = signal(false);
  const attempt = signal(0);
  const size = signal({ width: 0, height: 0 });
  const scale = signal(1);
  let scroll: ScrollRef | undefined;
  const offset = signal({ x: 0, y: 0 });
  let drag: Pick<GestureResponderEvent, "identifier" | "pageX" | "pageY"> | undefined;
  let tap: { position: PressEvent["position"]; timer: ReturnType<typeof setTimeout> } | undefined;
  const clearTap = () => {
    clearTimeout(tap?.timer);
    tap = undefined;
  };
  cleanup(clearTap);
  const zoom = (position?: PressEvent["position"]) => {
    clearTap();
    const target = scale() > 1.05 ? 1 : 2.5;
    scale.set(target);
    scroll?.zoomTo({ scale: target, ...(target > 1 ? position : {}), animated: true });
  };
  const previous = () => props.preview(props.pictures, props.index - 1);
  const next = () => props.preview(props.pictures, props.index + 1);
  cleanup(keymap.bind({ left: previous, right: next }));
  const press = ({ position }: PressEvent) => {
    if (tap && Math.hypot(position.x - tap.position.x, position.y - tap.position.y) <= 40) return zoom(position);
    clearTap();
    tap = { position, timer: setTimeout(props.close, 260) };
  };
  const reset = () => {
    drag = undefined;
    offset.set({ x: 0, y: 0 });
  };
  const start = (event: GestureResponderEvent) => {
    if (event.touches.length !== 1 || scale() > 1.05) {
      if (event.touches.length > 1) clearTap();
      return reset();
    }
    const { identifier, pageX, pageY } = event;
    drag = { identifier, pageX, pageY };
  };
  const move = (event: GestureResponderEvent) => {
    if (!drag) return;
    if (event.touches.length > 1 || event.identifier !== drag.identifier || scale() > 1.05) return reset();
    const x = event.pageX - drag.pageX;
    const y = event.pageY - drag.pageY;
    if (Math.hypot(x, y) > 8) clearTap();
    offset.set(Math.abs(x) > Math.abs(y) ? { x, y: 0 } : { x: 0, y });
  };
  const end = () => {
    const { x, y } = offset();
    reset();
    if (Math.abs(y) > size().height * 0.2) return props.close();
    if (Math.abs(x) > Math.min(100, size().width * 0.2)) {
      if (x > 0) previous();
      else next();
    }
  };
  return (
    <View style={{ flex: 1, minHeight: 0, gap: 6 }}>
      <View style={{ flex: 1, minHeight: 0, overflow: "hidden" }}
        onTouchStartCapture={start} onTouchMoveCapture={move} onTouchCancelCapture={reset} onTouchEndCapture={end}
        onLayout={({ bounds }) => size.set(bounds.size)}>
        {failed() ? (
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 12 }}>
            <Text style={{ color: "#eeeeee" }}>图片加载失败</Text>
            <Action label="重新加载图片" run={() => { attempt.set(attempt() + 1); failed.set(false); }} />
          </View>
        ) : (
          <Scroll ref={(node) => { scroll = node; }} style={{ flex: 1, left: offset().x, top: offset().y }} centerContent
            minimumZoomScale={1} maximumZoomScale={8} scrollbar={false} onScroll={(event) => scale.set(event.zoomScale)}>
            <Image testID="gallery-image" src={attempt() === 0 ? source : url} onPress={press}
              onLoad={() => ready.set(true)} onError={() => failed.set(true)}
              style={{ width: size().width, height: size().height, objectFit: "contain" }} />
          </Scroll>
        )}
        {!failed() && !ready() && <View style={{ position: "absolute", left: 0, right: 0, top: "48%",
          alignItems: "center", pointerEvents: "none" }}>
          <View style={{ backgroundColor: color.surface, borderRadius: 18, paddingHorizontal: 10 }}>
            <Loading label="正在加载图片…" />
          </View>
        </View>}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 24 }}>
        {props.pictures.length > 1 && <GalleryButton label="上一张" path="M15 5L8 12L15 19"
          disabled={props.index === 0} run={previous} />}
        {!failed() && <GalleryButton label={scale() > 1.05 ? "还原图片" : "放大图片"}
          path={"M18 10A8 8 0 1 1 2 10A8 8 0 1 1 18 10M16 16L22 22M6 10H14" + (scale() > 1.05 ? "" : "M10 6V14")} run={() => zoom()} />}
        {props.pictures.length > 1 && <GalleryButton label="下一张" path="M9 5L16 12L9 19"
          disabled={props.index + 1 === props.pictures.length} run={next} />}
      </View>
    </View>
  );
}

export function Gallery(props: { gallery: ReturnType<typeof createGallery> }) {
  const { selection, preview, close } = props.gallery;
  return (
    <Each of={selection() ? [selection()!] : []}>
      {(selected) => (
        <Overlay onCancel={close} style={{ top: 0, bottom: 0, left: 0, right: 0, backgroundColor: "#08080a",
          paddingTop: "calc(env(safe-area-inset-top) + 8px)", paddingBottom: "calc(env(safe-area-inset-bottom) + 8px)", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14 }}>
            <Text style={{ flex: 1, color: "#ffffff", fontSize: 16, fontWeight: "600" }}>
              {`图片 ${selected().index + 1} / ${selected().pictures.length}`}
            </Text>
            <GalleryButton label="关闭图片" path="M5 5L19 19M19 5L5 19" run={close} />
          </View>
          <Each of={[selected().index]} key={(index) => index}>
            {(index) => <Photo pictures={selected().pictures} index={index()} close={close} preview={preview} />}
          </Each>
        </Overlay>
      )}
    </Each>
  );
}

export function PictureGrid(props: { pictures: string[]; id: string; label: string; preview: Preview }) {
  const columns = () => props.pictures.length === 1 ? 1 : [2, 4].includes(props.pictures.length) ? 2 : 3;
  const rows = () => Array.from({ length: Math.ceil(props.pictures.length / columns()) }, (_, i) => i);
  return (
    <View style={{ gap: 4, width: "100%", maxWidth: 460, borderRadius: 10, overflow: "hidden" }}>
      <Each of={rows()}>
        {(row) => (
          <View style={{ flexDirection: "row", gap: 4 }}>
            <Each of={Array.from({ length: columns() }, (_, i) => row() * columns() + i)}>
              {(index) => (
                <View style={{ flex: 1, minWidth: 0, aspectRatio: columns() === 1 ? 4 / 3 : 1 }}>
                  {props.pictures[index()] && <Button accessibilityLabel={`${props.label}第 ${index() + 1} 张图片`}
                    onPress={() => props.preview(props.pictures, index())} style={{ flex: 1 }}>
                    <Image testID={`${props.id}-image-${index()}`} src={props.pictures[index()]}
                      style={{ width: "100%", height: "100%", objectFit: "cover", backgroundColor: color.divider }} />
                  </Button>}
                </View>
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );
}
