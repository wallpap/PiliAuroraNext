import 'package:fixnum/fixnum.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/image/cached_image.dart';
import 'package:pili_aurora_next/common/widgets/text_more/text_more.dart';
import 'package:pili_aurora_next/features/community/data/comments/comment_protocol.dart';
import 'package:pili_aurora_next/generated/bilibili/main/community/reply/v1.pb.dart'
    as wire;
import 'package:pili_aurora_next/pages/video/reply/widgets/reply_item_grpc.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../../../support/memory_box.dart';

void main() {
  setUpAll(() {
    GStorage.setting = MemoryBox<dynamic>();
    GStorage.video = MemoryBox<dynamic>();
    GStorage.localCache = MemoryBox<dynamic>();
  });

  testWidgets('评论保留富文本顺序、重复链接原文和翻译切换', (tester) async {
    final reply = commentFromProtocol(
      wire.ReplyInfo(
        member: wire.Member(name: '作者'),
        content: wire.Content(
          message: '@用户#话题#[表情] 01：20 BV.1 BV.1 https://example.com/link',
          atNameToMid: [const MapEntry('用户', Int64.ONE)],
          topics: [MapEntry('话题', wire.Topic())],
          emotes: [MapEntry('[表情]', wire.Emote(size: Int64.ONE))],
          urls: [MapEntry('BV.1', wire.Url(title: '视频卡片'))],
        ),
        translatedContent: wire.Content(message: '普通译文\nEnglish 20261204。'),
      ),
    );
    Future<InlineSpan> render() async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ImageLoadingScope(
              enabled: false,
              child: ReplyItemGrpc(replyItem: reply, replyLevel: 1),
            ),
          ),
        ),
      );
      return tester.widget<TextMore>(find.byType(TextMore)).textSpan!;
    }

    final original = await render();
    expect(
      original.toPlainText(),
      '@用户#话题#\uFFFC 01:20 视频卡片 BV.1 https://example.com/link',
    );
    final links = <String?>[];
    original.visitChildren((span) {
      if (span is TextSpan && span.recognizer is TapGestureRecognizer) {
        links.add(span.text);
      }
      return true;
    });
    expect(links, ['@用户', '#话题#', '视频卡片', 'https://example.com/link']);

    reply.replyControl.showTranslation = true;
    expect((await render()).toPlainText(), '普通译文\nEnglish 20261204。');
    expect(tester.takeException(), isNull);
  });
}
