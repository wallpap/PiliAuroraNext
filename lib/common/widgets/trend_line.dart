import 'package:flutter/widgets.dart';

/// Paints evenly spaced samples. Axis labels belong to the enclosing widget.
final class TrendLinePainter extends CustomPainter {
  const TrendLinePainter({
    required this.values,
    required this.minY,
    required this.maxY,
    required this.color,
    this.fill,
    this.gradient,
    this.smooth = false,
    this.gridColor,
    this.gridIntervals = 0,
    this.borderColor,
  });

  final List<double> values;
  final double minY;
  final double maxY;
  final Color color;
  final Color? fill;
  final Gradient? gradient;
  final bool smooth;
  final Color? gridColor;
  final int gridIntervals;
  final Color? borderColor;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty || values.isEmpty) return;
    final bounds = Offset.zero & size;
    if (gridColor case final grid?) {
      final paint = Paint()..color = grid;
      for (var index = 1; index < gridIntervals; index++) {
        final y = size.height * index / gridIntervals;
        canvas.drawLine(Offset(0, y), Offset(size.width, y), paint);
      }
    }

    final range = maxY - minY;
    double yAt(double value) => !value.isFinite || range <= 0
        ? size.height / 2
        : size.height * (1 - ((value - minY) / range).clamp(0.0, 1.0));
    final firstY = yAt(values.first);
    final line = Path()..moveTo(0, firstY);
    if (values.length == 1) {
      line.lineTo(size.width, firstY);
    } else {
      final step = size.width / (values.length - 1);
      var previousY = firstY;
      for (var index = 1; index < values.length; index++) {
        final x = index * step;
        final y = yAt(values[index]);
        if (smooth) {
          final middle = x - step / 2;
          line.cubicTo(middle, previousY, middle, y, x, y);
        } else {
          line.lineTo(x, y);
        }
        previousY = y;
      }
    }

    canvas
      ..save()
      ..clipRect(bounds);
    if (fill != null || gradient != null) {
      final area = Path.from(line)
        ..lineTo(size.width, size.height)
        ..lineTo(0, size.height)
        ..close();
      canvas.drawPath(
        area,
        Paint()
          ..color = fill ?? const Color(0xffffffff)
          ..shader = gradient?.createShader(bounds),
      );
    }
    canvas
      ..drawPath(
        line,
        Paint()
          ..color = color
          ..strokeWidth = 1
          ..style = PaintingStyle.stroke,
      )
      ..restore();
    if (borderColor case final border?) {
      canvas.drawRect(
        bounds.deflate(0.5),
        Paint()
          ..color = border
          ..strokeWidth = 1
          ..style = PaintingStyle.stroke,
      );
    }
  }

  @override
  bool shouldRepaint(TrendLinePainter oldDelegate) =>
      !identical(oldDelegate.values, values) ||
      oldDelegate.minY != minY ||
      oldDelegate.maxY != maxY ||
      oldDelegate.color != color ||
      oldDelegate.fill != fill ||
      oldDelegate.gradient != gradient ||
      oldDelegate.smooth != smooth ||
      oldDelegate.gridColor != gridColor ||
      oldDelegate.gridIntervals != gridIntervals ||
      oldDelegate.borderColor != borderColor;
}
