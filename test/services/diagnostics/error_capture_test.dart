import 'dart:ui';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/services/diagnostics/error_capture.dart';
import 'package:pili_aurora_next/services/diagnostics/report_error.dart';
import 'package:pili_aurora_next/services/diagnostics/report_handler.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('framework, platform and explicit errors share capture and dedup', () {
    final dispatcher = PlatformDispatcher.instance;
    final previousFlutter = FlutterError.onError;
    final previousPlatform = dispatcher.onError;
    final records = <DiagnosticReport>[];
    final capture = DiagnosticErrorCapture(
      build: const {'id': 'fixture'},
      handle: (report) async {
        records.add(report);
        return true;
      },
    )..install();
    addTearDown(capture.dispose);
    final stack = StackTrace.fromString('fixture stack');
    FlutterError.onError!(
      FlutterErrorDetails(exception: 'framework', stack: stack, silent: true),
    );
    expect(dispatcher.onError!('platform', stack), isTrue);
    reportError('checked', stack);
    reportError('framework', stack);
    expect(records.map((report) => report.error), [
      'framework',
      'platform',
      'checked',
    ]);
    expect(records.first.stackTrace, same(stack));
    expect(records.first.build, {'id': 'fixture'});
    capture.dispose();
    expect(FlutterError.onError, same(previousFlutter));
    expect(dispatcher.onError, same(previousPlatform));
    reportError('after disposal', stack);
    expect(records, hasLength(3));
  });

  test('replacing capture restores only the hooks it owns', () {
    final previous = FlutterError.onError;
    final first = DiagnosticErrorCapture(handle: (_) async => true)..install();
    final second = DiagnosticErrorCapture(handle: (_) async => true)..install();
    addTearDown(first.dispose);
    addTearDown(second.dispose);
    final secondHook = FlutterError.onError;
    first.dispose();
    expect(DiagnosticErrorCapture.current, same(second));
    expect(FlutterError.onError, same(secondHook));
    second.dispose();
    expect(FlutterError.onError, same(previous));
  });
}
