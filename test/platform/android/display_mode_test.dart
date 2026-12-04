import 'package:flutter/services.dart';
import 'package:flutter_displaymode/flutter_displaymode.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/platform/android/display_mode.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('flutter_display_mode');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final calls = <MethodCall>[];
  const mode = DisplayMode(id: 4, width: 1080, height: 2400, refreshRate: 120);

  setUp(() {
    calls.clear();
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return switch (call.method) {
        'getSupportedModes' => [
          {
            'id': mode.id,
            'width': mode.width,
            'height': mode.height,
            'refreshRate': mode.refreshRate,
          },
        ],
        'setPreferredMode' => null,
        _ => throw MissingPluginException(call.method),
      };
    });
  });

  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  test('默认及已保存的自动档位直接沿用系统刷新率', () async {
    await applySavedAndroidDisplayMode(null);
    await applySavedAndroidDisplayMode(DisplayMode.auto.toString());
    expect(calls, isEmpty);
  });

  for (final (saved, selected) in [
    ('#4 1080x2400 @ 120Hz', 4),
    ('#4 1080x2400 @ 90Hz', 0),
  ]) {
    test('手动档位 $saved 可用时保留，否则回到自动档位', () async {
      await applySavedAndroidDisplayMode(saved);
      expect(calls.map((call) => call.method), [
        'getSupportedModes',
        'setPreferredMode',
      ]);
      expect(calls.last.arguments, {'mode': selected});
    });
  }
}
