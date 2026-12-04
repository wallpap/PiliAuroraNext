import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';
import 'package:pili_aurora_next/common/widgets/image/src/region_content_session.dart';

/// Marks the real image in a thumbnail or viewer, outside its loading UI.
class ImageFlightFrame extends SingleChildRenderObjectWidget {
  const ImageFlightFrame({
    super.key,
    this.imageId,
    required Widget super.child,
  });

  final Object? imageId;

  @override
  RenderImageFlightFrame createRenderObject(BuildContext context) =>
      RenderImageFlightFrame(imageId);

  @override
  void updateRenderObject(
    BuildContext context,
    RenderImageFlightFrame renderObject,
  ) => renderObject.imageId = imageId;
}

class RenderImageFlightFrame extends RenderProxyBox {
  RenderImageFlightFrame(this._imageId);

  Object? _imageId;
  bool _hidden = false;

  Object? get imageId => _imageId;
  set imageId(Object? value) {
    if (_imageId == value) return;
    _imageId = value;
    hidden = false;
  }

  set hidden(bool value) {
    if (_hidden == value) return;
    _hidden = value;
    if (attached) markNeedsPaint();
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    if (!_hidden) super.paint(context, offset);
  }

  ImageFlightPose? capture(RenderBox overlay) {
    if (!attached || owner != overlay.owner || !overlay.hasSize) return null;

    final raw = _findRender<RenderImage>(
      child,
      (render) => render.image != null,
    );
    final region = raw == null
        ? _findRender<RenderCustomPaint>(
            child,
            RegionImageSurface.isRegionPaint,
          )
        : null;
    final RenderBox? render = raw ?? region;
    if (render == null || !render.hasSize) return null;
    final bounds = Offset.zero & render.size;
    final fullImage = raw == null ? bounds : _rawImageRect(raw, bounds);
    if (fullImage == null) return null;

    Rect transform(RenderObject box, Rect rect) =>
        MatrixUtils.transformRect(box.getTransformTo(overlay), rect);

    final imageRect = transform(render, fullImage);
    var clip = transform(
      render,
      bounds,
    ).intersect(imageRect).intersect(Offset.zero & overlay.size);
    RRect? rounded;
    RenderObject current = render;
    for (var parent = current.parent; parent != null; parent = parent.parent) {
      if (!parent.paintsChild(current) ||
          (parent is RenderOpacity && parent.opacity < 1) ||
          (parent is RenderAnimatedOpacity && parent.opacity.value < 1)) {
        return null;
      }
      if (parent.describeApproximatePaintClip(current) case final localClip?) {
        final rect = transform(parent, localClip);
        clip = clip.intersect(rect);
        if (rounded == null && parent is RenderClipRRect && parent.hasSize) {
          rounded =
              (parent.borderRadius.resolve(parent.textDirection) *
                      (rect.width / parent.size.width))
                  .toRRect(rect);
        }
      }
      current = parent;
    }
    if (!imageRect.isFinite || !clip.isFinite || clip.isEmpty) return null;

    final ImageFlightPixels pixels;
    if (raw != null) {
      pixels = RawImageFlightPixels._(raw);
    } else {
      final frame = RegionImageSurface.captureFrame(region!);
      if (frame == null) return null;
      pixels = _RegionImageFlightPixels(frame);
    }
    return ImageFlightPose(
      pixels: pixels,
      imageRect: imageRect,
      clip: clip,
      rounded: rounded ?? RRect.fromRectAndRadius(clip, Radius.zero),
    );
  }

  Rect? _rawImageRect(RenderImage render, Rect bounds) {
    final image = render.image!;
    final pixels = Size(image.width.toDouble(), image.height.toDouble());
    final logicalSize = pixels / render.scale;
    final fitted = applyBoxFit(
      render.fit ?? BoxFit.scaleDown,
      logicalSize,
      bounds.size,
    );
    if (fitted.source.isEmpty || fitted.destination.isEmpty) return null;
    return render.alignment
        .resolve(render.textDirection)
        .inscribe(
          logicalSize * (fitted.destination.width / fitted.source.width),
          bounds,
        );
  }
}

RenderImageFlightFrame? findImageFlightFrame(
  RenderObject? root, {
  Object? imageId,
}) => _findRender<RenderImageFlightFrame>(
  root,
  (frame) => frame.imageId == imageId,
);

T? _findRender<T extends RenderObject>(
  RenderObject? root,
  bool Function(T) matches,
) {
  if (root is T && matches(root)) return root;
  T? found;
  root?.visitChildren((child) => found ??= _findRender(child, matches));
  return found;
}

/// The layout and retained pixels of a rendered image.
class ImageFlightPose {
  const ImageFlightPose({
    required this.pixels,
    required this.imageRect,
    required this.clip,
    required this.rounded,
  });

  final ImageFlightPixels pixels;
  final Rect imageRect;
  final Rect clip;
  final RRect rounded;

  void paint(Canvas canvas, Rect rect, double opacity, BlendMode blendMode) {
    final destination = Rect.fromCenter(
      center: rect.center,
      width: rect.width,
      height: rect.width / imageRect.size.aspectRatio,
    );
    pixels.paint(canvas, destination, opacity, blendMode);
  }

  void dispose() => pixels.dispose();
}

sealed class ImageFlightPixels {
  const ImageFlightPixels();

  void paint(Canvas canvas, Rect destination, double opacity, BlendMode mode);
  void dispose();
}

class RawImageFlightPixels extends ImageFlightPixels {
  RawImageFlightPixels._(RenderImage render)
    : image = render.image!.clone(),
      color = render.color,
      colorBlendMode = render.colorBlendMode,
      filterQuality = render.filterQuality,
      invertColors = render.invertColors;

  final ui.Image image;
  final Color? color;
  final BlendMode? colorBlendMode;
  final FilterQuality filterQuality;
  final bool invertColors;

  @override
  void paint(Canvas canvas, Rect destination, double opacity, BlendMode mode) {
    final tint = color;
    canvas.drawImageRect(
      image,
      Rect.fromLTWH(0, 0, image.width.toDouble(), image.height.toDouble()),
      destination,
      Paint()
        ..color = Color.from(alpha: opacity, red: 1, green: 1, blue: 1)
        ..filterQuality = filterQuality
        ..colorFilter = tint == null
            ? null
            : ColorFilter.mode(tint, colorBlendMode ?? BlendMode.srcIn)
        ..invertColors = invertColors
        ..blendMode = mode,
    );
  }

  @override
  void dispose() => image.dispose();
}

class _RegionImageFlightPixels extends ImageFlightPixels {
  const _RegionImageFlightPixels(this._frame);

  final RegionImageFrame _frame;

  @override
  void paint(Canvas canvas, Rect destination, double opacity, BlendMode mode) =>
      _frame.paint(canvas, destination, opacity, mode);

  @override
  void dispose() => _frame.dispose();
}
