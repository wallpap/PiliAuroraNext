import 'package:flutter/rendering.dart' show RenderParagraph;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/app_select_field.dart';

void main() {
  testWidgets('sizes the popup to its options within the menu width limit', (
    tester,
  ) async {
    const shortOption = '播完暂停';
    const longOption = '按照当前列表顺序播放下一个视频';
    const maxWidth = 230.0;

    Future<Rect> openMenu(String option) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Align(
              alignment: Alignment.centerRight,
              child: Padding(
                padding: const EdgeInsets.only(right: 16),
                child: AppSelectField<int>(
                  value: 0,
                  label: '播放顺序',
                  selectedLabel: shortOption,
                  options: [(0, shortOption), (1, option)],
                  menuWidth: maxWidth,
                  onSelected: (_) {},
                ),
              ),
            ),
          ),
        ),
      );
      final trigger = find.byIcon(Icons.expand_more);
      await tester.tap(trigger);
      await tester.pumpAndSettle();
      final bounds = tester.getRect(find.byType(MenuItemButton).last);
      await tester.tap(trigger);
      await tester.pumpAndSettle();
      return bounds;
    }

    final shortMenu = await openMenu('顺序播放');
    final longMenu = await openMenu(longOption);
    expect(shortMenu.width, lessThan(longMenu.width));
    expect(longMenu.width, lessThanOrEqualTo(maxWidth));
    expect(longMenu.right, lessThanOrEqualTo(800));
  });

  testWidgets(
    'wraps popup options without repeating the title or current value',
    (
      tester,
    ) async {
      const title = 'SuperChat (醒目留言) 显示类型';
      const selected = '有效时间内显示并保留完整的当前选择说明';
      const option = '常驻显示并保留完整的选项说明';
      const viewport = Size(220, 600);
      await tester.binding.setSurfaceSize(viewport);
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: const TextScaler.linear(1.6)),
            child: child!,
          ),
          home: Scaffold(
            body: Align(
              alignment: AlignmentDirectional.centerEnd,
              child: AppSelectField<int>(
                value: 0,
                label: title,
                selectedLabel: selected,
                options: const [(0, selected), (1, option)],
                onSelected: (_) {},
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.byType(TextButton));
      await tester.pumpAndSettle();

      expect(find.text(title), findsNothing);
      expect(find.text('当前 $selected'), findsNothing);
      expect(find.byIcon(Icons.check), findsOneWidget);
      for (final label in [selected, option]) {
        final text = find.descendant(
          of: find.byType(MenuItemButton),
          matching: find.text(label),
        );
        final paragraph = tester.renderObject<RenderParagraph>(text);
        final first = paragraph.getBoxesForSelection(
          const TextSelection(baseOffset: 0, extentOffset: 1),
        );
        final last = paragraph.getBoxesForSelection(
          TextSelection(
            baseOffset: label.length - 1,
            extentOffset: label.length,
          ),
        );
        expect(last, isNotEmpty, reason: label);
        expect(last.single.top, greaterThan(first.single.top), reason: label);
        expect(tester.getRect(text).right, lessThanOrEqualTo(viewport.width));
      }
    },
  );

  testWidgets('opens the shared menu and selects from a long list', (
    tester,
  ) async {
    var value = '1080P 高码率';
    const options = [
      ('8K 超清', '8K 超清'),
      ('4K 超清', '4K 超清'),
      ('1080P60', '1080P60'),
      ('1080P 高码率', '1080P 高码率'),
      ('1080P', '1080P'),
      ('720P60', '720P60'),
      ('720P', '720P'),
      ('480P', '480P'),
      ('360P', '360P'),
      ('自动', '自动'),
    ];

    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData(
          useMaterial3: true,
          colorScheme: ColorScheme.fromSeed(seedColor: Colors.green),
        ),
        home: Scaffold(
          body: Center(
            child: StatefulBuilder(
              builder: (context, setState) {
                return AppSelectField<String>(
                  value: value,
                  label: '画质',
                  selectedLabel: value,
                  options: options,
                  onSelected: (next) => setState(() => value = next),
                );
              },
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.byType(TextButton));
    await tester.pumpAndSettle();

    expect(find.text('8K 超清'), findsOneWidget);
    final selectedItem = find.ancestor(
      of: find.text(value).last,
      matching: find.byType(MenuItemButton),
    );
    final nextItem = find.ancestor(
      of: find.text('1080P'),
      matching: find.byType(MenuItemButton),
    );
    expect(
      tester.getRect(nextItem).top - tester.getRect(selectedItem).bottom,
      greaterThan(0),
    );

    await tester.ensureVisible(find.text('360P'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('360P'));
    await tester.pumpAndSettle();

    expect(value, '360P');
    expect(find.text('360P'), findsOneWidget);
  });
}
