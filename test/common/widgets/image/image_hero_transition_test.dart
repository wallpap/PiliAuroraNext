import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/common/widgets/image_viewer/hero.dart';
import 'package:pili_aurora_next/common/widgets/image_viewer/hero_dialog_route.dart';

void main() {
  testWidgets('image return flight shrinks from the preview to the thumbnail', (
    tester,
  ) async {
    const tag = 'image';
    const thumbnail = ValueKey('thumbnail');
    const preview = ValueKey('preview');
    const thumbnailSize = Size(80, 60);
    const previewSize = Size(480, 360);
    final navigatorKey = GlobalKey<NavigatorState>();

    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: navigatorKey,
        home: Align(
          alignment: Alignment.topLeft,
          child: SizedBox.fromSize(
            size: thumbnailSize,
            child: fromHero(
              tag: tag,
              child: const ColoredBox(
                key: thumbnail,
                color: Colors.blue,
              ),
            ),
          ),
        ),
      ),
    );
    final thumbnailRect = tester.getRect(find.byKey(thumbnail));

    navigatorKey.currentState!.push<void>(
      HeroDialogRoute(
        pageBuilder: (_, _, _) => Center(
          child: SizedBox.fromSize(
            size: previewSize,
            child: const Hero(
              tag: tag,
              child: ColoredBox(
                key: preview,
                color: Colors.blue,
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final previewRect = tester.getRect(find.byKey(preview));

    navigatorKey.currentState!.pop();
    await tester.pump();
    await tester.pump();
    final flight = find.byKey(thumbnail);
    expect(tester.getRect(flight), previewRect);

    await tester.pump(const Duration(milliseconds: 150));
    final midFlight = tester.getRect(flight);
    expect(midFlight.width, inExclusiveRange(80, 480));
    expect(midFlight.height, inExclusiveRange(60, 360));

    await tester.pumpAndSettle();
    expect(tester.getRect(flight), thumbnailRect);
  });
}
