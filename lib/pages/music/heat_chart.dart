import 'dart:math';

import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/trend_line.dart';
import 'package:pili_aurora_next/core/time/date_format.dart';
import 'package:pili_aurora_next/features/playback/domain/music/bgm_detail.dart';

class MusicHeatChart extends StatefulWidget {
  const MusicHeatChart({super.key, required this.heat});

  final List<SongHeat> heat;

  @override
  State<MusicHeatChart> createState() => _MusicHeatChartState();
}

class _MusicHeatChartState extends State<MusicHeatChart> {
  late List<double> _values;
  late List<String> _dates;
  late int _low;
  late int _high;

  @override
  void initState() {
    super.initState();
    _readSamples();
  }

  @override
  void didUpdateWidget(MusicHeatChart oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.heat, widget.heat)) _readSamples();
  }

  void _readSamples() {
    _values = [for (final sample in widget.heat) sample.heat.toDouble()];
    _dates = [
      for (final sample in widget.heat)
        DateFormatUtils.shortFormat.format(
          DateTime.fromMillisecondsSinceEpoch(sample.date * 1000),
        ),
    ];
    _low = _high = widget.heat.isEmpty ? 0 : widget.heat.first.heat;
    for (final sample in widget.heat) {
      _low = min(_low, sample.heat);
      _high = max(_high, sample.heat);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_values.isEmpty) return const SizedBox.shrink();
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final style = theme.textTheme.labelSmall;
    final intervals = min(4, _high - _low);
    final labelScale = MediaQuery.textScalerOf(
      context,
    ).scale(style?.fontSize ?? 11);
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 4, 16, 0),
      child: Column(
        children: [
          Expanded(
            child: Row(
              children: [
                SizedBox(
                  width: labelScale * 5,
                  child: Stack(
                    children: [
                      for (var index = 0; index <= intervals; index++)
                        Align(
                          alignment: Alignment(
                            0.8,
                            intervals == 0 ? 0 : 1 - index * 2 / intervals,
                          ),
                          child: Text(
                            '${_low + (intervals == 0 ? 0 : ((_high - _low) * index / intervals).round())}',
                            style: style,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                    ],
                  ),
                ),
                Expanded(
                  child: RepaintBoundary(
                    child: CustomPaint(
                      painter: TrendLinePainter(
                        values: _values,
                        minY: _low.toDouble(),
                        maxY: _high.toDouble(),
                        color: colors.primary,
                        gridColor: colors.outlineVariant,
                        gridIntervals: intervals,
                        borderColor: colors.onSurface,
                        gradient: LinearGradient(
                          begin: Alignment.topCenter,
                          end: Alignment.bottomCenter,
                          colors: [
                            colors.primary.withValues(alpha: 0.5),
                            colors.onPrimary.withValues(alpha: 0.5),
                          ],
                        ),
                      ),
                      child: const SizedBox.expand(),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: EdgeInsets.only(left: labelScale * 5),
            child: SizedBox(
              height: labelScale * 3.7,
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final intervals = min(
                    _dates.length - 1,
                    (constraints.maxWidth / (labelScale * 4.4)).floor(),
                  );
                  return Stack(
                    children: [
                      for (var index = 0; index <= intervals; index++)
                        Align(
                          alignment: Alignment(
                            intervals == 0 ? 0 : index * 2 / intervals - 1,
                            0.1,
                          ),
                          child: Transform.rotate(
                            angle: -pi / 4,
                            child: Text(
                              _dates[intervals == 0
                                  ? _dates.length - 1
                                  : ((_dates.length - 1) * index / intervals)
                                        .round()],
                              style: style,
                              maxLines: 1,
                            ),
                          ),
                        ),
                    ],
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}
