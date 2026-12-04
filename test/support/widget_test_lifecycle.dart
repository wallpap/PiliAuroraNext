import 'package:flutter/widgets.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:flutter_test/flutter_test.dart';

extension WidgetTestLifecycle on WidgetTester {
  Future<void> pumpUntil(bool Function() ready) async {
    final deadline = binding.clock.now().add(const Duration(seconds: 3));
    while (!ready() && binding.clock.now().isBefore(deadline)) {
      await pump(const Duration(milliseconds: 1));
    }
    expect(ready(), isTrue, reason: 'Widget condition did not become ready');
    await pump();
  }

  Future<void> dismissToastsAndUnmount() async {
    var dismissed = false;
    final dismissal = SmartDialog.dismiss(
      status: .allToast,
    ).whenComplete(() => dismissed = true);
    await pumpUntil(() => dismissed);
    await dismissal;
    await pumpWidget(const SizedBox());
    await pumpAndSettle();
  }
}
