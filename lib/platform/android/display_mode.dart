import 'package:collection/collection.dart';
import 'package:flutter_displaymode/flutter_displaymode.dart';

/// A new window already uses the system display mode. Resolve the saved
/// description against the current display only for an explicit preference.
Future<void> applySavedAndroidDisplayMode(String? savedMode) async {
  if (savedMode == null || savedMode == DisplayMode.auto.toString()) return;

  final modes = await FlutterDisplayMode.supported;
  final preferred = modes.firstWhereOrNull(
    (mode) => mode.toString() == savedMode,
  );
  await FlutterDisplayMode.setPreferredMode(preferred ?? DisplayMode.auto);
}
