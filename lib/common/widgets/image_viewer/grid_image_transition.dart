import 'dart:async';
import 'dart:ui' as ui;

import 'package:flutter/material.dart' show Theme;
import 'package:flutter/widgets.dart';
import 'package:pili_aurora_next/common/widgets/image_viewer/image_flight_frame.dart';

class GridImageTransitionSource {
  const GridImageTransitionSource({
    required this.overlay,
    required this.thumbnailAt,
    this.initialImageSize,
  });

  final RenderBox overlay;
  final RenderImageFlightFrame? Function(int index) thumbnailAt;
  final Size? initialImageSize;
}

/// The gallery's handle to the thumbnail already decoded by the grid.
class GridImagePreview {
  GridImagePreview._(this._pose, this._pixels, Size? sourceSize)
    : sourceSize = _previewSize(_pixels.image, sourceSize);

  final ImageFlightPose _pose;
  final RawImageFlightPixels _pixels;
  final Size sourceSize;
  Completer<void>? _openingFinished;

  /// The opening animation ends before a large native image is uploaded.
  Future<void>? get openingFinished => _openingFinished?.future;

  static Size _previewSize(ui.Image image, Size? source) {
    final pixels = Size(image.width.toDouble(), image.height.toDouble());
    return source != null && _similarAspect(source, pixels) ? source : pixels;
  }

  Size get _paintSize => Size(
    sourceSize.width,
    _pixels.image.height * sourceSize.width / _pixels.image.width,
  );

  Widget buildImage() => RawImage(
    image: _pixels.image,
    scale: _pixels.image.width / sourceSize.width,
    fit: BoxFit.scaleDown,
    color: _pixels.color,
    colorBlendMode: _pixels.colorBlendMode,
    filterQuality: _pixels.filterQuality,
    invertColors: _pixels.invertColors,
  );
}

class GridImageTransition extends StatefulWidget {
  const GridImageTransition({
    super.key,
    required this.animation,
    required this.source,
    required this.currentIndex,
    required this.viewerFrame,
    required this.builder,
  });

  final Animation<double> animation;
  final GridImageTransitionSource source;
  final int Function() currentIndex;
  final RenderImageFlightFrame? Function(int index) viewerFrame;
  final Widget Function(GridImagePreview? preview, bool showImage) builder;

  @override
  State<GridImageTransition> createState() => _GridImageTransitionState();
}

class _GridImageTransitionState extends State<GridImageTransition> {
  late final CurvedAnimation _pageOpacity;
  GridImagePreview? _preview;
  RenderImageFlightFrame? _thumbnailFrame;
  Size? _viewSize;
  bool _canOpen = true;
  bool _opening = false;
  ImageFlightPose? _returnFrom;
  ImageFlightPose? _returnTo;

  @override
  void initState() {
    super.initState();
    _pageOpacity = CurvedAnimation(
      parent: widget.animation,
      curve: Curves.easeOut,
    );
    final thumbnail = _thumbnail();
    final pose = thumbnail?.capture(widget.source.overlay);
    if (pose != null) {
      if (pose.pixels case final RawImageFlightPixels pixels) {
        _thumbnailFrame = thumbnail;
        _preview = GridImagePreview._(
          pose,
          pixels,
          widget.source.initialImageSize,
        );
        if (widget.animation.status == AnimationStatus.forward) _startOpening();
      } else {
        pose.dispose();
      }
    }
    widget.animation.addStatusListener(_onRouteStatus);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final size = MediaQuery.sizeOf(context);
    if (_viewSize != null && size != _viewSize) _finishFlight();
    _viewSize = size;
  }

  RenderImageFlightFrame? _thumbnail() =>
      widget.source.thumbnailAt(widget.currentIndex());

  void _startOpening() {
    _canOpen = false;
    _opening = true;
    _thumbnailFrame?.hidden = true;
  }

  void _onRouteStatus(AnimationStatus status) {
    switch (status) {
      case AnimationStatus.reverse:
        // A quick back during opening rewinds the same painted frame.
        if (_opening || _returnFrom != null) return;
        final thumbnail = _thumbnail();
        final to = thumbnail?.capture(widget.source.overlay);
        if (to == null) return;
        final from = widget
            .viewerFrame(widget.currentIndex())
            ?.capture(widget.source.overlay);
        if (from == null ||
            !_similarAspect(from.imageRect.size, to.imageRect.size)) {
          to.dispose();
          from?.dispose();
          return;
        }
        setState(() {
          _returnFrom = from;
          _returnTo = to;
          _thumbnailFrame = thumbnail!..hidden = true;
        });
      case AnimationStatus.completed:
      case AnimationStatus.dismissed:
        if (_opening || _returnFrom != null) setState(_finishFlight);
      case AnimationStatus.forward:
        if (_canOpen && _preview != null) setState(_startOpening);
    }
  }

  void _finishFlight() {
    _canOpen = false;
    _thumbnailFrame?.hidden = false;
    _thumbnailFrame = null;
    _opening = false;
    final openingFinished = _preview?._openingFinished;
    if (openingFinished != null) {
      _preview!._openingFinished = null;
      unawaited(
        WidgetsBinding.instance.endOfFrame.then(
          (_) => openingFinished.complete(),
        ),
      );
    }
    _returnFrom?.dispose();
    _returnTo?.dispose();
    _returnFrom = _returnTo = null;
  }

  @override
  void dispose() {
    widget.animation.removeStatusListener(_onRouteStatus);
    _pageOpacity.dispose();
    _finishFlight();
    _preview?._pose.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final windows = Theme.of(context).platform == TargetPlatform.windows;
    if (windows && _opening) {
      _preview!._openingFinished ??= Completer<void>();
    }
    final gradualReveal = windows && !MediaQuery.disableAnimationsOf(context);
    _pageOpacity.reverseCurve = gradualReveal
        ? const Cubic(0.20, 0, 0.80, 1)
        : null;
    final from = _opening ? _preview!._pose : _returnFrom;
    return Stack(
      fit: StackFit.expand,
      children: [
        FadeTransition(
          opacity: _pageOpacity,
          child: AbsorbPointer(
            absorbing: from != null,
            child: widget.builder(_preview, from == null),
          ),
        ),
        if (from != null)
          IgnorePointer(
            child: CustomPaint(
              painter: _GridFlightPainter(
                animation: widget.animation,
                from: from,
                to: _returnTo,
                previewSize: _preview?._paintSize,
              ),
            ),
          ),
      ],
    );
  }
}

bool _similarAspect(Size a, Size b) =>
    (a.aspectRatio / b.aspectRatio - 1).abs() < 0.03;

class _GridFlightPainter extends CustomPainter {
  _GridFlightPainter({
    required this.animation,
    required this.from,
    required this.to,
    required this.previewSize,
  }) : super(repaint: animation);

  final Animation<double> animation;
  final ImageFlightPose from;
  final ImageFlightPose? to;
  final Size? previewSize;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final target = to;
    final elapsed = target == null ? animation.value : 1 - animation.value;
    final progress = Curves.easeOutCubic.transform(elapsed);
    final toRect =
        target?.imageRect ??
        Alignment.center.inscribe(
          applyBoxFit(BoxFit.scaleDown, previewSize!, size).destination,
          Offset.zero & size,
        );
    final rect = Rect.lerp(from.imageRect, toRect, progress)!;
    final clip = Rect.lerp(from.clip, target?.clip ?? toRect, progress)!;
    final rounded = RRect.lerp(
      from.rounded,
      target?.rounded ?? RRect.fromRectAndRadius(toRect, Radius.zero),
      progress,
    )!;

    canvas
      ..save()
      ..clipRect(clip, doAntiAlias: false)
      ..clipRRect(rounded);
    final mix = target == null
        ? 0.0
        : const Interval(0.78, 1).transform(progress);
    if (mix == 0) {
      from.paint(canvas, rect, 1, BlendMode.srcOver);
    } else if (mix == 1) {
      target!.paint(canvas, rect, 1, BlendMode.srcOver);
    } else {
      // Blend premultiplied pixels so translucent images don't darken twice.
      canvas.saveLayer(clip, Paint());
      from.paint(canvas, rect, 1 - mix, BlendMode.srcOver);
      target!.paint(canvas, rect, mix, BlendMode.plus);
      canvas.restore();
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_GridFlightPainter oldDelegate) =>
      animation != oldDelegate.animation ||
      from != oldDelegate.from ||
      to != oldDelegate.to ||
      previewSize != oldDelegate.previewSize;
}
