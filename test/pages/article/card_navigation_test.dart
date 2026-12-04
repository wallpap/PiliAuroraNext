import 'dart:io';

import 'package:cached_network_image_ce/cached_network_image.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/image/cached_image.dart';
import 'package:pili_aurora_next/features/community/domain/article/article_view/ops.dart';
import 'package:pili_aurora_next/pages/article/widgets/article_ops.dart';
import 'package:pili_aurora_next/pages/whisper_detail/widget/chat_item.dart';
import 'package:pili_aurora_next/services/messaging/message_models.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../../support/memory_box.dart';
import '../../support/widget_test_lifecycle.dart';

class _CardImageCache implements DefaultCacheManager {
  @override
  Stream<FileResponse> getFileStream(
    String url, {
    String? key,
    Map<String, String>? headers,
    bool? withProgress,
  }) async* {
    yield FileInfo(
      File('assets/images/play.png'),
      FileSource.Cache,
      DateTime(2100),
      url,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  setUpAll(() => GStorage.setting = MemoryBox<dynamic>());
  Future<void> mount(
    WidgetTester tester,
    Widget child, {
    bool images = false,
  }) => tester.pumpWidget(
    MaterialApp(
      builder: FlutterSmartDialog.init(),
      home: ImageLoadingScope(
        enabled: images,
        child: Scaffold(body: child),
      ),
    ),
  );
  for (final (clazz, id, message) in [
    ('article-card card', 'cv', '专栏卡片信息无效'),
    ('article-card card', 'cv0', '专栏卡片信息无效'),
    ('vote-card card', 'invalid', '投票卡片信息无效'),
    ('vote-card card', '-1', '投票卡片信息无效'),
  ]) {
    testWidgets('$clazz 点击损坏 ID：$id', (tester) async {
      final previousCache = DefaultCacheManager.instance;
      DefaultCacheManager.instance = _CardImageCache();
      addTearDown(() => DefaultCacheManager.instance = previousCache);
      await mount(
        tester,
        CustomScrollView(
          slivers: [
            ArticleOpus(
              ops: [
                ArticleOps(
                  attributes: Attributes(clazz: clazz),
                  insert: Insert(
                    card: InsertCard(
                      id: id,
                      url: 'https://example.invalid/card.png',
                      width: 200,
                      height: 100,
                    ),
                  ),
                ),
              ],
              maxWidth: 200,
            ),
          ],
        ),
        images: true,
      );
      final card = find.byType(RawImage).hitTestable();
      for (
        var attempt = 0;
        attempt < 100 && card.evaluate().isEmpty;
        attempt++
      ) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 10)),
        );
        await tester.pump(const Duration(milliseconds: 16));
      }
      await tester.tap(card);
      await tester.pump();
      expect(
        find.text(message),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
      await tester.dismissToastsAndUnmount();
    });
  }
  for (final id in <Object?>[null, 'invalid', 0, 1.5]) {
    testWidgets('私信直播卡片拒绝无效房间号：$id', (tester) async {
      await mount(
        tester,
        ChatItem(
          item: Message(
            id: 'fixture',
            messageKey: 1,
            sequence: 1,
            senderId: 2,
            timestamp: 0,
            type: 14,
            source: 0,
            content: StructuredMessageContent(
              MessageContentKind.commonShareCard,
              {
                'source': '直播',
                'sourceID': id,
                'title': '直播卡片',
              },
            ),
          ),
          eInfos: null,
          onLongPress: () {},
          onSecondaryTapUp: null,
          isOwner: true,
        ),
      );
      await tester.tap(find.text('直播卡片'));
      await tester.pump();
      expect(find.text('直播卡片信息无效'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.dismissToastsAndUnmount();
    });
  }
}
