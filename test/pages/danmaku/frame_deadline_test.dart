import 'dart:convert';
import 'dart:io';

import 'package:canvas_danmaku/frame_rate_ticker.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('刷新率未知时仍可跟随外部 vsync', (tester) async {
    var updates = 0;
    final ticker = FrameRateTicker(
      (_) => updates++,
      screenRefreshRate: () => double.nan,
    )..start();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 16));
    expect(updates, 2);
    ticker.dispose();
    await tester.pump();
    expect(tester.binding.hasScheduledFrame, isFalse);
  });

  testWidgets('真实亚毫秒槽位偏差不会使更新截止连续延期', (tester) async {
    tester.view.display.refreshRate = 120;
    addTearDown(tester.view.display.resetRefreshRate);
    final fixture = jsonDecode(
      File(
        'test/pages/danmaku/fixtures/cadence_boundary.json',
      ).readAsStringSync(),
    ) as Map<String, dynamic>;
    final origin = tester.binding.clock.now().microsecondsSinceEpoch;
    int now() => tester.binding.clock.now().microsecondsSinceEpoch - origin;
    final frames = ValueNotifier<List<int>>(const []);
    final updates = <int>[];
    final ticker = _DeadlineTicker(
      (_) => updates.add(
        tester.binding.currentSystemFrameTimeStamp.inMicroseconds,
      ),
      now,
      frames: frames,
    )..start();
    for (final dynamic event in fixture['events'] as List) {
      final row = event as List;
      await tester.binding.delayed(
        Duration(microseconds: (row[0] as int) - now()),
      );
      if (row[1] == 'video') {
        frames.value = List<int>.from(row[2] as List);
      } else {
        tester.binding.handleBeginFrame(Duration(microseconds: row[2] as int));
        tester.binding.handleDrawFrame();
      }
    }
    ticker.dispose();
    frames.dispose();
    await tester.binding.delayed(const Duration(seconds: 2));
    final gaps = [
      for (var i = 1; i < updates.length; i++) updates[i] - updates[i - 1],
    ];
    expect(gaps, everyElement(lessThan(20000)));
    expect(updates.length, inInclusiveRange(70, 74));
    expect(tester.binding.hasScheduledFrame, isFalse);
  });

  const screenPeriodUs = 8333;
  const targetIntervalUs = 16667;

  // 保留屏幕周期之前、恰好到期与刚过期三个边界。
  for (final callbackDelayUs in [8000, 8333, 8500]) {
    testWidgets('回调迟到 ${callbackDelayUs}us 后保留仍可请求的下一更新槽位', (tester) async {
      tester.view.display.refreshRate = 120;
      addTearDown(tester.view.display.resetRefreshRate);
      final binding = tester.binding;
      final origin = binding.clock.now().microsecondsSinceEpoch;
      int now() => binding.clock.now().microsecondsSinceEpoch;
      final updates = <int>[];
      final ticker = _DeadlineTicker(
        (_) => updates.add(
          binding.currentSystemFrameTimeStamp.inMicroseconds - origin,
        ),
        now,
      )..start();
      // 分开模拟引擎接收请求与 Dart 交付，回调可跨过一屏，但仍赶得上两屏后更新。
      final events = <({int at, int slot, bool deliver})>[];
      for (var slot = 1; slot <= 240; slot++) {
        events
          ..add((
            at: slot * screenPeriodUs - 500,
            slot: slot,
            deliver: false,
          ))
          ..add((
            at:
                slot * screenPeriodUs +
                (slot % 12 == 1 ? callbackDelayUs : 1000),
            slot: slot,
            deliver: true,
          ));
      }
      events.sort((a, b) => a.at.compareTo(b.at));
      int? pendingSlot;
      for (final event in events) {
        await binding.delayed(
          Duration(microseconds: origin + event.at - now()),
        );
        if (!event.deliver) {
          if (pendingSlot == null && binding.hasScheduledFrame) {
            pendingSlot = event.slot;
          }
        } else if (pendingSlot == event.slot) {
          pendingSlot = null;
          binding
            ..handleBeginFrame(
              Duration(
                microseconds: origin + (event.slot + 1) * screenPeriodUs,
              ),
            )
            ..handleDrawFrame();
        }
      }
      ticker.dispose();
      await tester.pump();
      await binding.delayed(const Duration(seconds: 2));
      final gaps = [
        for (var i = 1; i < updates.length; i++) updates[i] - updates[i - 1],
      ];
      expect(gaps, everyElement(2 * screenPeriodUs));
      expect(updates.length, 120);
      expect(binding.hasScheduledFrame, isFalse);
    });
  }

  for (final lateUs in [0, 10000, 20000, 31600]) {
    testWidgets('定时唤醒迟到 ${lateUs}us 后只合并错过的槽位', (tester) async {
      tester.view.display.refreshRate = 120;
      addTearDown(tester.view.display.resetRefreshRate);
      final binding = tester.binding as AutomatedTestWidgetsFlutterBinding;
      final origin = binding.clock.now().microsecondsSinceEpoch;
      int now() => binding.clock.now().microsecondsSinceEpoch - screenPeriodUs;
      final updates = <int>[];
      final ticker = _DeadlineTicker(
        (_) => updates.add(
          binding.currentSystemFrameTimeStamp.inMicroseconds - origin,
        ),
        now,
      )..start();
      await tester.pump();

      var slot = 0;
      while (slot < 120 * 2) {
        slot++;
        var target = origin + slot * screenPeriodUs;
        if (lateUs > 0 && slot == 120) {
          // 时钟推进但不交付已经到期的 Timer，模拟主线程暂停后的迟到唤醒。
          binding.elapseBlocking(Duration(microseconds: lateUs));
          while (target <= binding.clock.now().microsecondsSinceEpoch) {
            slot++;
            target += screenPeriodUs;
          }
        }
        final delay = target - binding.clock.now().microsecondsSinceEpoch;
        if (delay > 0) {
          await binding.delayed(Duration(microseconds: delay));
        }
        if (binding.hasScheduledFrame) {
          binding
            ..handleBeginFrame(Duration(microseconds: target))
            ..handleDrawFrame();
        }
      }

      ticker.dispose();
      await tester.pump();
      await binding.delayed(const Duration(seconds: 2));

      final gaps = [
        for (var i = 1; i < updates.length; i++) updates[i] - updates[i - 1],
      ];
      final longGaps = gaps
          .where((gap) => gap > targetIntervalUs + 1000)
          .toList();
      expect(longGaps, hasLength(lateUs == 0 ? 0 : 1));
      if (lateUs > 0) {
        expect(longGaps.single, greaterThanOrEqualTo(lateUs));
        expect(longGaps.single, lessThanOrEqualTo(lateUs + targetIntervalUs));
        final index = gaps.indexOf(longGaps.single);
        expect(
          gaps.skip(index + 1),
          everyElement(lessThanOrEqualTo(targetIntervalUs + 1000)),
        );
      }
      expect(updates.length, inInclusiveRange(115, 122));
      expect(binding.hasScheduledFrame, isFalse);
    });
  }
}

class _DeadlineTicker extends FrameRateTicker {
  _DeadlineTicker(super.onTick, this.now, {ValueListenable<List<int>>? frames})
    : super(frameRate: 60, videoFrameTimings: frames);

  final int Function() now;
  @override
  int get clockMicroseconds => now();
}
