import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/network_recovery.dart';

void main() {
  const empty = (
    buffering: true,
    position: Duration(seconds: 10),
    buffer: Duration(seconds: 10),
  );

  PlaybackNetworkRecovery createRecovery({
    bool Function()? isCurrent,
    RecoveryState Function()? readState,
    bool Function()? videoProgressing,
    required Future<void>? Function(bool tryNextCdn) reload,
  }) => PlaybackNetworkRecovery(
    isCurrent: isCurrent ?? () => true,
    readState: readState ?? () => empty,
    videoProgressing: videoProgressing,
    reload: reload,
    onError: (error) => fail('$error'),
  );

  testWidgets('声音仍前进但画面持续停滞时重连，短暂失帧恢复则取消', (tester) async {
    var progressing = false;
    var retries = 0;
    final recovery =
        createRecovery(
          videoProgressing: () => progressing,
          reload: (_) async => retries++,
        )..schedule(
          requireVideoProgress: true,
          allowNativeRecovery: false,
          throttle: true,
        );
    progressing = true;
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 0);
    progressing = false;
    recovery.schedule(
      requireVideoProgress: true,
      allowNativeRecovery: false,
      throttle: true,
    );
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 1);
    recovery.dispose();
  });

  for (final videoFirst in [true, false]) {
    testWidgets('合并触发后撤销画面仍等待网络缓存（画面先触发：$videoFirst）', (tester) async {
      var state = _cache(10000, 20000);
      var retries = 0;
      var progressing = false;
      final recovery = createRecovery(
        readState: () => state,
        videoProgressing: () => progressing,
        reload: (_) async => retries++,
      );
      addTearDown(recovery.dispose);
      void video() => recovery.schedule(requireVideoProgress: true);
      void network() => recovery.schedule(
        waitForCachedPlayback: true,
        allowNativeRecovery: false,
      );
      if (videoFirst) {
        video();
        network();
      } else {
        network();
        video();
      }
      recovery.cancelVideoRecovery();
      progressing = true;
      await tester.pump(const Duration(seconds: 3));
      expect(retries, 0);
      state = (
        buffering: false,
        position: Duration.zero,
        buffer: Duration.zero,
      );
      await tester.pump(const Duration(seconds: 3));
      expect(retries, 1);
    });
  }

  testWidgets('同步撤销唯一画面触发且未提交重载时不再重试', (tester) async {
    var retries = 0;
    late final PlaybackNetworkRecovery recovery;
    recovery = createRecovery(
      videoProgressing: () => false,
      reload: (_) {
        retries++;
        recovery.cancelVideoRecovery();
        return null;
      },
    )..schedule(requireVideoProgress: true);
    addTearDown(recovery.dispose);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 1);
    await tester.pump(const Duration(seconds: 9));
    expect(retries, 1);
  });

  testWidgets('重载仍在途时合并错误，避免重复提交媒体加载', (tester) async {
    final pending = Completer<void>();
    var retries = 0;
    final recovery = createRecovery(
      reload: (_) {
        retries++;
        return pending.future;
      },
    )..schedule();
    addTearDown(recovery.dispose);
    await tester.pump(const Duration(seconds: 3));
    recovery.schedule();
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 1);
    pending.complete();
    await tester.pump();
  });

  testWidgets('权限错误取消已有定时重连，后续断流日志不重开媒体', (tester) async {
    var retries = 0;
    final recovery = createRecovery(
      reload: (_) async => retries++,
    )..schedule();
    addTearDown(recovery.dispose);
    recovery.stopForPermissionFailure();
    await tester.pump(const Duration(seconds: 3));
    recovery.schedule();
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 0);
  });

  testWidgets('分离流缓存时间仍超前但缓冲和进度持续停滞时恢复', (tester) async {
    var state = _cache(10000, 20000);
    var retries = 0;
    final recovery = createRecovery(
      readState: () => state,
      reload: (_) async => retries++,
    )..schedule(waitForCachedPlayback: true);
    addTearDown(recovery.dispose);
    state = _cache(13000, 20000, buffering: true);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 0);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 1);
  });

  testWidgets('默认缓冲恢复连续两轮停滞后重连，不被超前缓存时间卡住', (tester) async {
    var retries = 0;
    final recovery = createRecovery(
      readState: () => _cache(10000, 20000, buffering: true),
      reload: (_) async => retries++,
    )..schedule(requireEmptyBuffer: true);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 0);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 1);
    recovery.dispose();
  });

  testWidgets('残余 33ms 数据不能取消断流恢复，缓存耗尽后重载', (tester) async {
    var state = _cache(838500, 851067);
    var retries = 0;
    final recovery = createRecovery(
      readState: () => state,
      reload: (_) async => retries++,
    )..schedule(waitForCachedPlayback: true);
    state = _cache(841500, 851100);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 0);
    state = _cache(851480, 851100);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 1);
    recovery.dispose();
  });

  for (final audioOnly in [false, true]) {
    testWidgets('画面缓存正常，独立音轨=$audioOnly 决定是否重连', (tester) async {
      var state = _cache(645478, 651651);
      final retries = <bool>[];
      final recovery =
          createRecovery(
            readState: () => state,
            reload: (cdn) async => retries.add(cdn),
          )..schedule(
            waitForCachedPlayback: !audioOnly,
            allowNativeRecovery: !audioOnly,
            tryNextCdn: audioOnly,
          );
      state = _cache(648478, 654651);
      await tester.pump(const Duration(seconds: 3));
      expect(retries, audioOnly ? [true] : isEmpty);
      recovery.dispose();
    });
  }

  testWidgets('音频解码失败升级缓冲等待，后续网络日志不能取消重载', (tester) async {
    var state = _cache(658858, 664664);
    final retries = <bool>[];
    final recovery = createRecovery(
      readState: () => state,
      reload: (cdn) async => retries.add(cdn),
    )..schedule(requireEmptyBuffer: true);
    await tester.pump(const Duration(seconds: 1));
    recovery
      ..schedule(allowNativeRecovery: false, tryNextCdn: true)
      ..schedule()
      ..schedule(requireEmptyBuffer: true);
    state = _cache(661858, 667664);
    await tester.pump(const Duration(seconds: 2));
    expect(retries, [true]);
    recovery.dispose();
  });

  testWidgets('音轨恢复仍合并错误风暴并遵守重试限频', (tester) async {
    final retries = <bool>[];
    final recovery = createRecovery(
      reload: (cdn) async => retries.add(cdn),
    );
    for (var i = 0; i < 20; i++) {
      recovery.schedule(
        allowNativeRecovery: false,
        tryNextCdn: true,
        throttle: true,
      );
    }
    await tester.pump(const Duration(seconds: 3));
    expect(retries, [true]);
    recovery.schedule(allowNativeRecovery: false, throttle: true);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, [true]);
    recovery.dispose();
  });

  testWidgets('错误风暴合并，终止读取升级已安排的缓冲等待', (tester) async {
    final retries = <bool>[];
    final recovery =
        createRecovery(
            readState: () => _cache(10000, 30000),
            reload: (cdn) async => retries.add(cdn),
          )
          ..schedule(requireEmptyBuffer: true, throttle: true)
          ..schedule(tryNextCdn: true, throttle: true)
          ..schedule(requireEmptyBuffer: true, throttle: true);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, [true]);
    recovery.dispose();
  });

  testWidgets('原生恢复健康后取消重载，下一次缓冲停滞仍可重连', (tester) async {
    var state = _cache(10000, 30000);
    final retries = <bool>[];
    final recovery =
        createRecovery(
            readState: () => state,
            reload: (cdn) async => retries.add(cdn),
          )
          ..schedule(tryNextCdn: true, throttle: true)
          ..schedule(requireEmptyBuffer: true, throttle: true);
    state = _cache(13000, 33000);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, isEmpty);

    recovery.schedule(throttle: true);
    state = _cache(16000, 33000);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, [false]);
    recovery.dispose();
  });

  testWidgets('恢复窗口内再次断流，以最新故障的缓冲位置判断', (tester) async {
    var state = _cache(10000, 30000);
    var retries = 0;
    final recovery = createRecovery(
      readState: () => state,
      reload: (_) async => retries++,
    )..schedule();
    await tester.pump(const Duration(seconds: 1));
    state = _cache(11000, 31000);
    recovery.schedule();
    state = _cache(13000, 31000);
    await tester.pump(const Duration(seconds: 2));
    expect(retries, 1);
    recovery.dispose();
  });

  for (final buffering in [false, true]) {
    testWidgets('初始 buffering=$buffering，保留缓存耗尽后的恢复机会', (tester) async {
      var state = _cache(10000, 30000, buffering: buffering);
      var retries = 0;
      final recovery = createRecovery(
        readState: () => state,
        reload: (_) async => retries++,
      )..schedule(requireEmptyBuffer: true);
      await tester.pump(const Duration(seconds: 3));
      expect(retries, 0);
      state = empty;
      await tester.pump(const Duration(seconds: 3));
      expect(retries, 1);
      recovery.dispose();
    });
  }

  testWidgets('新媒体有独立恢复窗口，CDN 候选有独立预算', (tester) async {
    var retries = 0;
    PlaybackNetworkRecovery create() => createRecovery(
      reload: (_) async => retries++,
    );
    final first = create()..schedule(throttle: true);
    await tester.pump(const Duration(seconds: 3));
    first.schedule(throttle: true);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 1);
    first.schedule(throttle: true, candidate: 1);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 2);
    first.dispose();
    final second = create()..schedule(throttle: true);
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 3);
    second.dispose();
  });

  testWidgets('加载队列繁忙时继续等待，保留本轮恢复机会', (tester) async {
    var ready = false;
    var retries = 0;
    final recovery = createRecovery(
      reload: (_) {
        if (!ready) return null;
        retries++;
        return Future<void>.value();
      },
    )..schedule();
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 0);
    ready = true;
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 1);
    recovery.dispose();
  });

  testWidgets('切源或关闭后计时器不能重开媒体', (tester) async {
    var current = true;
    var retries = 0;
    final recovery = createRecovery(
      isCurrent: () => current,
      reload: (_) async => retries++,
    )..schedule();
    current = false;
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 0);
    current = true;
    recovery
      ..schedule()
      ..dispose();
    await tester.pump(const Duration(seconds: 3));
    expect(retries, 0);
  });
}

RecoveryState _cache(int positionMs, int bufferMs, {bool buffering = false}) =>
    (
      buffering: buffering,
      position: Duration(milliseconds: positionMs),
      buffer: Duration(milliseconds: bufferMs),
    );
