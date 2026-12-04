import 'dart:async';
import 'dart:ffi' show Abi;
import 'dart:io' show Platform;
import 'dart:isolate';
import 'dart:ui' show PlatformDispatcher;

import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:pili_aurora_next/services/diagnostics/report_handler.dart';
import 'package:pili_aurora_next/services/logger.dart';

/// Owns the error hooks of this application isolate.
final class DiagnosticErrorCapture {
  DiagnosticErrorCapture({
    required Future<bool> Function(DiagnosticReport) handle,
    Map<String, Object?> build = const {},
    Duration duplicateWindow = const Duration(seconds: 3),
  }) : _handle = handle,
       _build = Map.unmodifiable(build),
       _duplicateUs = duplicateWindow.inMicroseconds;

  static DiagnosticErrorCapture? _current;
  static DiagnosticErrorCapture? get current => _current;

  final Future<bool> Function(DiagnosticReport) _handle;
  final Map<String, Object?> _build;
  final int _duplicateUs;
  final _clock = Stopwatch()..start();
  final _seen = <String, int>{};
  Map<String, Object?> _device = const {};
  Map<String, Object?> _application = {
    'environment': kReleaseMode
        ? 'Release'
        : kProfileMode
        ? 'Profile'
        : 'Debug',
    'abi': Abi.current().toString(),
  };

  final _dispatcher = PlatformDispatcher.instance;
  late final FlutterExceptionHandler _flutterHook = (details) =>
      report(details.exception, details.stack);
  late final bool Function(Object, StackTrace) _platformHook = (error, stack) {
    report(error, stack);
    return true;
  };
  FlutterExceptionHandler? _previousFlutter;
  bool Function(Object, StackTrace)? _previousPlatform;
  RawReceivePort? _isolateErrors;

  void install() {
    if (identical(current, this)) return;
    current?.dispose();
    _previousFlutter = FlutterError.onError;
    _previousPlatform = _dispatcher.onError;
    FlutterError.onError = _flutterHook;
    _dispatcher.onError = _platformHook;
    final port = _isolateErrors = RawReceivePort((Object? message) {
      if (message case [final String error, final String? stack]) {
        report(error, stack == null ? null : StackTrace.fromString(stack));
      }
    });
    Isolate.current.addErrorListener(port.sendPort);
    _current = this;
  }

  void dispose() {
    if (!identical(current, this)) return;
    _current = null;
    if (identical(FlutterError.onError, _flutterHook)) {
      FlutterError.onError = _previousFlutter;
    }
    if (identical(_dispatcher.onError, _platformHook)) {
      _dispatcher.onError = _previousPlatform;
    }
    final port = _isolateErrors!;
    Isolate.current.removeErrorListener(port.sendPort);
    port.close();
    _isolateErrors = null;
    _seen.clear();
  }

  void report(Object error, StackTrace? stack) {
    if (_duplicateUs > 0) {
      final now = _clock.elapsedMicroseconds;
      while (_seen.isNotEmpty && _seen.values.first + _duplicateUs <= now) {
        _seen.remove(_seen.keys.first);
      }
      final key = _messageOf(error);
      if (_seen.containsKey(key)) return;
      if (_seen.length >= 256) _seen.remove(_seen.keys.first);
      _seen[key] = now;
    }
    unawaited(
      _write(
        DiagnosticReport(
          error,
          stack,
          device: _device,
          application: _application,
          build: _build,
        ),
      ),
    );
  }

  String _messageOf(Object error) {
    try {
      return error.toString();
    } catch (_) {
      return Error.safeToString(error);
    }
  }

  Future<void> _write(DiagnosticReport report) async {
    try {
      await _handle(report);
    } catch (error, stack) {
      logger.w('写入异常诊断失败', error: error.runtimeType, stackTrace: stack);
    }
  }

  Future<void> loadMetadata() => Future.wait([
    _loadDevice(),
    _loadApplication(),
  ]);

  Future<void> _loadDevice() async {
    try {
      final info = DeviceInfoPlugin();
      if (Platform.isAndroid) {
        final android = await info.androidInfo;
        _device = {
          'brand': android.brand,
          'manufacturer': android.manufacturer,
          'model': android.model,
          'isPhysicalDevice': android.isPhysicalDevice,
        };
      } else if (Platform.isWindows) {
        // Use the system version string without collecting hardware identifiers.
        _device = {
          'platform': 'windows',
          'version': Platform.operatingSystemVersion,
        };
      }
    } catch (error, stack) {
      logger.w('读取诊断设备信息失败', error: error.runtimeType, stackTrace: stack);
    }
  }

  Future<void> _loadApplication() async {
    try {
      final info = await PackageInfo.fromPlatform();
      _application = {
        ..._application,
        'version': info.version,
        'appName': info.appName,
        'buildNumber': info.buildNumber,
        'packageName': info.packageName,
      };
    } catch (error, stack) {
      logger.w('读取诊断应用信息失败', error: error.runtimeType, stackTrace: stack);
    }
  }
}
