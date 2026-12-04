import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/trend_line.dart';
import 'package:pili_aurora_next/features/danmaku/application/danmaku_preferences.dart';

class DanmakuTrendChart extends StatefulWidget {
  const DanmakuTrendChart({
    super.key,
    required this.themeColor,
    required this.trend,
    required this.bottom,
  });

  final Color themeColor;
  final List<double> trend;
  final double bottom;

  @override
  State<DanmakuTrendChart> createState() => _DanmakuTrendChartState();
}

class _DanmakuTrendChartState extends State<DanmakuTrendChart> {
  late double _maxY = _findMaxY();

  double _findMaxY() {
    var highest = 0.0;
    for (final value in widget.trend) {
      if (value.isFinite && value > highest) highest = value;
    }
    return highest > 0 ? highest : 1;
  }

  @override
  void didUpdateWidget(DanmakuTrendChart oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.trend, widget.trend)) {
      _maxY = _findMaxY();
    }
  }

  @override
  Widget build(BuildContext context) {
    final color = DanmakuPreferences.chartColor ?? widget.themeColor;
    return IgnorePointer(
      child: Container(
        height: 12,
        margin: EdgeInsets.only(bottom: widget.bottom),
        // 拖动进度条时，保留没有变化的曲线绘制结果。
        child: RepaintBoundary(
          child: CustomPaint(
            child: const SizedBox.expand(),
            painter: TrendLinePainter(
              values: widget.trend,
              minY: 0,
              maxY: _maxY,
              color: color,
              fill: color.withValues(alpha: 0.4),
              smooth: true,
            ),
          ),
        ),
      ),
    );
  }
}
