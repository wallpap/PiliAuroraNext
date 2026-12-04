import 'package:pili_aurora_next/services/diagnostics/error_capture.dart';

void reportError(Object exception, [StackTrace? stack]) {
  DiagnosticErrorCapture.current?.report(exception, stack);
}
