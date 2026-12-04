import 'package:pili_aurora_next/services/diagnostics/diagnostics.dart';

final class DiagnosticReport {
  const DiagnosticReport(
    this.error,
    this.stackTrace, {
    this.device = const {},
    this.application = const {},
    this.build = const {},
  });

  final Object error;
  final StackTrace? stackTrace;
  final Map<String, Object?> device;
  final Map<String, Object?> application;
  final Map<String, Object?> build;
}

/// 异常捕获只负责适配报告，过滤、持久化与导出脱敏交给统一日志模块。
class DiagnosticReportHandler {
  DiagnosticReportHandler({Diagnostics? diagnostics})
    : diagnostics = diagnostics ?? Diagnostics.instance;

  final Diagnostics diagnostics;

  Future<bool> handle(DiagnosticReport report) async {
    final record = diagnostics.log(
      DiagnosticLogLevel.error,
      'exception',
      report.error,
      stack: report.stackTrace,
      details: {
        'device': {
          for (final entry in report.device.entries)
            if (const {
              'platform',
              'version',
              'model',
              'manufacturer',
              'brand',
              'isPhysicalDevice',
              'systemName',
              'systemVersion',
            }.contains(entry.key))
              entry.key: entry.value,
        },
        'application': report.application,
        'build': report.build,
      },
    );
    if (record == null || !await record.accepted) return false;
    await diagnostics.flush();
    return diagnostics.storageError == null;
  }
}
