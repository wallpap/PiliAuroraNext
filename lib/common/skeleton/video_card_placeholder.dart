import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/skeleton/skeleton.dart';
import 'package:pili_aurora_next/common/style.dart';

Widget buildVideoCardSkeleton({
  required Axis axis,
  required Widget Function(Color) buildFallback,
}) => LayoutBuilder(
  builder: (context, constraints) {
    final color = ColorScheme.of(context).onInverseSurface;
    final size = constraints.biggest;
    final child = constraints.isTight && size.isFinite && _fitsCard(size, axis)
        ? CustomPaint(
            painter: _VideoCardPlaceholder(
              axis: axis,
              color: color,
              direction: Directionality.of(context),
            ),
          )
        : buildFallback(color);
    return Skeleton(child: child);
  },
);

const _statWidth = 40.0;
const _statSpacing = 8.0;
const _statRowWidth = _statWidth * 2 + _statSpacing;
const _horizontalPadding = Style.safeSpace * 2 + 10 + 6;

// 宽松约束或内容区不足时，交给原有 Flex 布局分配空间。
bool _fitsCard(Size size, Axis axis) => switch (axis) {
  Axis.vertical =>
    size.width >= 4 + _statRowWidth + 6 &&
        size.height - size.width / Style.aspectRatio >= 69,
  Axis.horizontal =>
    size.height >= 80 &&
        size.width - (size.height - 10) * Style.aspectRatio >=
            _horizontalPadding + _statRowWidth,
};

class _VideoCardPlaceholder extends CustomPainter {
  const _VideoCardPlaceholder({
    required this.axis,
    required this.color,
    required this.direction,
  });

  final Axis axis;
  final Color color;
  final TextDirection direction;

  @override
  void paint(Canvas canvas, Size size) {
    final vertical = axis == Axis.vertical;
    final rtl = direction == TextDirection.rtl;

    final coverHeight = vertical
        ? size.width / Style.aspectRatio
        : size.height - 10;
    final coverWidth = vertical ? size.width : coverHeight * Style.aspectRatio;
    final coverLeft = vertical
        ? 0.0
        : rtl
        ? size.width - Style.safeSpace - coverWidth
        : Style.safeSpace;
    final cover = Rect.fromLTWH(
      coverLeft,
      vertical ? 0 : 5,
      coverWidth,
      coverHeight,
    );
    final corners = vertical
        ? const BorderRadius.vertical(top: Style.imgRadius)
        : Style.mdRadius;
    final paint = Paint()..color = color;
    canvas.drawRRect(corners.toRRect(cover), paint);

    final textWidth = vertical
        ? size.width - 10
        : size.width - coverWidth - _horizontalPadding;
    final leading = rtl
        ? (vertical ? size.width - 6 : cover.left - 6)
        : (vertical ? 4.0 : cover.right + 10);
    final top = vertical ? cover.bottom + 5 : 9.0;
    final statTop = size.height - (vertical ? 33 : 22);
    final ownerTop = size.height - (vertical ? 17 : 40);
    final metaHeight = vertical ? 11.0 : 13.0;

    void drawBlock(double width, double top, double height, {double gap = 0}) {
      final blockWidth = math.min(textWidth, width);
      final left = rtl ? leading - gap - blockWidth : leading + gap;
      canvas.drawRect(Rect.fromLTWH(left, top, blockWidth, height), paint);
    }

    drawBlock(200, top, 13);
    drawBlock(vertical ? 140 : 150, top + 18, 13);
    drawBlock(_statWidth, statTop, metaHeight);
    drawBlock(_statWidth, statTop, metaHeight, gap: _statWidth + _statSpacing);
    drawBlock(vertical ? 75 : 100, ownerTop, metaHeight);
  }

  @override
  bool shouldRepaint(_VideoCardPlaceholder oldDelegate) =>
      oldDelegate.axis != axis ||
      oldDelegate.color != color ||
      oldDelegate.direction != direction;
}
