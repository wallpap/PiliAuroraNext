import { Image, Overlay, Scroll, type ScrollRef, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Action, color, Loading } from "./Controls";

type Selection = { pictures: string[]; index: number };
export type Preview = (pictures: string[], index: number) => void;

export function createGallery() {
  const selection = signal<Selection | null>(null);
  const preview: Preview = (pictures, index) => {
    if (pictures[index]) selection.set({ pictures, index });
  };
  return { selection, preview, close: () => selection.set(null) };
}

function Photo(props: { url: string }) {
  // The host only projects normalized CDN thumbnails. Upgrade the requested
  // size for the active photo, never download every full-size image in a feed.
  const source = props.url.replace(/@(320w|480w_270h_1c|640w|720w|1280w)\.webp$/, "@1600w.webp");
  const ready = signal(false);
  const failed = signal(false);
  const attempt = signal(0);
  const size = signal({ width: 0, height: 0 });
  const scale = signal(1);
  let scroll: ScrollRef | undefined;
  const zoom = () => scroll?.zoomTo({ scale: scale() > 1.05 ? 1 : 2.5, animated: true });
  return (
    <View style={{ flex: 1, minHeight: 0, gap: 6 }}>
      <View style={{ flex: 1, minHeight: 0, overflow: "hidden" }}
        onLayout={({ bounds }) => size.set(bounds.size)}>
        {failed() ? (
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 12 }}>
            <Text style={{ color: color.secondary }}>图片加载失败</Text>
            <Action label="重新加载图片" run={() => { attempt.set(attempt() + 1); failed.set(false); }} />
          </View>
        ) : (
          <Scroll ref={(node) => { scroll = node; }} style={{ flex: 1 }} centerContent
            minimumZoomScale={1} maximumZoomScale={5} scrollbar={false} onScroll={(event) => scale.set(event.zoomScale)}>
            <Image testID="gallery-image" src={attempt() === 0 ? source : props.url} onPress={zoom}
              onLoad={() => ready.set(true)} onError={() => failed.set(true)}
              style={{ width: size().width, height: size().height, objectFit: "contain" }} />
          </Scroll>
        )}
        {!failed() && !ready() && <View style={{ position: "absolute", left: 0, right: 0, top: "48%",
          alignItems: "center", pointerEvents: "none" }}><Loading label="正在加载图片…" /></View>}
      </View>
      {!failed() && <View style={{ alignItems: "center" }}>
        <Action label={scale() > 1.05 ? "还原图片" : "放大图片"} compact run={zoom} />
      </View>}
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
            <Text style={{ flex: 1, color: color.text, fontSize: 16, fontWeight: "600" }}>
              {`图片 ${selected().index + 1} / ${selected().pictures.length}`}
            </Text>
            <Action label="关闭图片" run={close} />
          </View>
          <Photo url={selected().pictures[selected().index]} />
          {selected().pictures.length > 1 && <View style={{ flexDirection: "row", justifyContent: "center", gap: 16 }}>
            <Action label="上一张" disabled={selected().index === 0} run={() => preview(selected().pictures, selected().index - 1)} />
            <Action label="下一张" disabled={selected().index + 1 === selected().pictures.length} run={() => preview(selected().pictures, selected().index + 1)} />
          </View>}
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
