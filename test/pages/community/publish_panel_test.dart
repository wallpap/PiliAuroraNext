import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/features/community/presentation/publish_panel_type.dart';
import 'package:pili_aurora_next/pages/common/publish/common_publish_page.dart';
import 'package:pili_aurora_next/pages/common/publish/publish_bottom_panel.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';

import '../../support/memory_box.dart';

class _Composer extends CommonPublishPage<String> {
  const _Composer({super.key}) : super(autofocus: false);

  @override
  State<_Composer> createState() => _ComposerState();
}

class _ComposerState extends CommonPublishPageState<_Composer> {
  @override
  final editController = TextEditingController();

  @override
  void initPubState() {}

  @override
  void onSave() {}

  @override
  Future<void> onPublish() async {}

  @override
  Future<void> onCustomPublish({List? pictures}) async {}

  @override
  Widget get customPanel => const Text('表情面板');

  @override
  Widget buildMorePanel(double height) =>
      SizedBox(height: height, child: const Text('更多面板'));

  @override
  Widget build(BuildContext context) => Align(
    alignment: Alignment.bottomCenter,
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        ValueListenableBuilder(
          valueListenable: readOnly,
          builder: (context, value, _) => TextField(
            controller: editController,
            focusNode: focusNode,
            readOnly: value,
          ),
        ),
        buildPanelContainer(),
      ],
    ),
  );
}

void main() {
  setUpAll(() => GStorage.localCache = MemoryBox<dynamic>());
  setUp(() => GStorage.localCache.clear());

  late GlobalKey<_ComposerState> key;
  setUp(() => key = GlobalKey<_ComposerState>());

  Future<void> show(
    WidgetTester tester, {
    double inset = 0,
    bool landscape = false,
    double scale = 1,
    TargetPlatform platform = TargetPlatform.android,
  }) => tester.pumpWidget(
    MaterialApp(
      theme: ThemeData(platform: platform),
      home: MediaQuery(
        data: MediaQueryData(
          size: landscape ? const Size(760, 390) : const Size(390, 760),
          devicePixelRatio: tester.view.devicePixelRatio * scale,
          viewPadding: const EdgeInsets.only(bottom: 18),
          viewInsets: EdgeInsets.only(bottom: inset),
        ),
        child: Material(child: _Composer(key: key)),
      ),
    ),
  );

  double height(WidgetTester tester) =>
      tester.getSize(find.byType(PublishBottomPanel)).height;

  testWidgets('IME and custom panels share the settled keyboard slot', (
    tester,
  ) async {
    await show(tester);
    final composer = key.currentState!;
    expect(height(tester), 18);
    composer.updatePanelType(.keyboard);
    await tester.pump();
    expect(composer.focusNode.hasFocus, isTrue);
    await show(tester, inset: 240);
    await tester.pump(const Duration(milliseconds: 200));
    expect(height(tester), 240);
    expect(GStorage.localCache.get(LocalCacheKey.publishKeyboardPortrait), 240);

    composer.updatePanelType(.emoji);
    await show(tester);
    await tester.pumpAndSettle();
    expect(find.text('表情面板'), findsOneWidget);
    expect(height(tester), 240);
    expect(composer.focusNode.hasFocus, isFalse);
    expect(composer.readOnly.value, isTrue);

    composer.updatePanelType(.keyboard);
    await tester.pump();
    expect(height(tester), 240);
    await show(tester, inset: 40);
    expect(height(tester), 240);
    await show(tester, inset: 240);
    await tester.pump();
    expect(composer.focusNode.hasFocus, isTrue);
    expect(composer.readOnly.value, isFalse);

    await show(tester);
    await tester.pumpAndSettle();
    expect(composer.panelType.value, PanelType.none);
    expect(height(tester), 18);
    expect(composer.focusNode.hasFocus, isTrue);
  });

  testWidgets('custom panel uses orientation and scale and releases the hold', (
    tester,
  ) async {
    await GStorage.localCache.putAll({
      LocalCacheKey.publishKeyboardPortrait: 500,
      LocalCacheKey.publishKeyboardLandscape: 360,
    });
    await show(tester, scale: 2);
    final composer = key.currentState!;
    composer.updatePanelType(.more);
    await tester.pumpAndSettle();
    expect(find.text('更多面板'), findsOneWidget);
    expect(height(tester), 250);
    await show(tester, landscape: true, scale: 2);
    await tester.pumpAndSettle();
    expect(height(tester), 180);

    composer.updatePanelType(.keyboard);
    await tester.pump();
    expect(height(tester), 180);
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();
    expect(height(tester), 18);
    expect(composer.focusNode.hasFocus, isTrue);
  });
}
