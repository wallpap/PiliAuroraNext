import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:pili_aurora_next/features/community/data/comments/comments_repository.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/pages/video/reply_reply/view.dart';
import 'package:pili_aurora_next/router/app_scheme.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../support/comment_fixture.dart';
import '../support/memory_box.dart';

void main() {
  setUpAll(() {
    GStorage.setting = MemoryBox();
    GStorage.localCache = MemoryBox();
  });
  tearDown(Get.reset);

  test('扫码接受站内内容、官方短链和无协议链接', () {
    for (final (input, expected) in [
      (
        ' https://www.bilibili.com/video/BV1K8sN6sEXW/?p=2 ',
        'https://www.bilibili.com/video/BV1K8sN6sEXW/?p=2',
      ),
      ('b23.tv/short', 'https://b23.tv/short'),
      ('bili2233.cn/s3d3z4S', 'https://bili2233.cn/s3d3z4S'),
      ('//space.bilibili.com/42', 'https://space.bilibili.com/42'),
      ('bilibili://live/42', 'bilibili://live/42'),
    ]) {
      expect(PiliScheme.parseScannedLink(input), Uri.parse(expected));
    }
  });

  test('扫码拒绝非网址、非站内链接和伪造域名', () {
    for (final input in [
      null,
      '  ',
      '普通文本',
      'https://www.bilibili.com/video/av42 更多内容',
      'https://bilibili.com.example.org/video/av42',
      'https://example-bilibili.com/video/av42',
      'https://example.org/?url=https://b23.tv/short',
      'https://b23.tv.example.org/short',
      'https://bili2233.cn.example.org/short',
      'https://sub.bili2233.cn/short',
      'https://example.org@www.bilibili.com/video/av42',
      'ftp://bilibili.com/video/av42',
      'bilibili:///video/42',
    ]) {
      expect(PiliScheme.parseScannedLink(input), isNull, reason: input);
    }
  });

  test('分享文案提取站内链接，保留分 P 和时间', () {
    const link = 'https://www.bilibili.com/video/BV1kuCMznEbB?p=2&t=2.5';
    for (final text in [
      '【视频标题】$link。',
      '视频标题 ($link)',
      '分享 https://example.org/video/av42 $link',
      '链接：${link.substring('https://'.length)}。',
      '[视频](${link.substring('https:'.length)})',
    ]) {
      expect(PiliScheme.parseSharedLink(text), Uri.parse(link), reason: text);
    }
    for (final input in [
      '站外分享 https://b23.tv.example.org/lFeMzNd',
      '站外分享 b23.tv.example.org/lFeMzNd',
      '站外分享 https://example.org/?next=https://b23.tv/lFeMzNd',
      '站外分享 example.org/?next=b23.tv/lFeMzNd',
    ]) {
      expect(PiliScheme.parseSharedLink(input), isNull, reason: input);
    }
  });

  for (final (type, source) in [
    (1, 'bilibili://video/170001'),
    (17, 'bilibili://following/detail/170001'),
    (47, null),
  ]) {
    testWidgets('H5 评论链接按内容类型定位来源 $type', (tester) async {
      final comments = CommentFixture()..responses.add(const Error('测试评论响应'));
      await tester.pumpWidget(
        ProviderScope(
          overrides: [commentsRepositoryProvider.overrideWithValue(comments)],
          child: GetMaterialApp(
            builder: FlutterSmartDialog.init(),
            home: const Scaffold(),
          ),
        ),
      );
      final handled = await PiliScheme.routePushFromUrl(
        'https://www.bilibili.com/h5/comment/sub?oid=170001&pageType=$type&root=42',
        selfHandle: true,
      );
      await tester.pumpAndSettle();
      expect(handled, isTrue);
      final panel = tester.widget<VideoReplyReplyPanel>(
        find.byType(VideoReplyReplyPanel),
      );
      expect(panel.oid, 170001);
      expect(panel.rpid, 42);
      expect(panel.replyType, type);
      expect((Get.arguments as Map)['enterUri'], source);
      await tester.pumpWidget(const SizedBox());
    });
  }

  for (final (query, expected) in <(String, int?)>[
    ('dm_progress=123000', 120000),
    ('dm_progress=2000', 0),
    ('start_progress=12000&dm_progress=30000', 12000),
    ('t=2.5', 2500),
    ('t=NaN', null),
    ('t=Infinity', null),
    ('dm_progress=invalid&t=2', null),
  ]) {
    testWidgets('视频链接进度 $query', (tester) async {
      Map? arguments;
      await tester.pumpWidget(
        GetMaterialApp(
          home: const Scaffold(),
          getPages: [
            GetPage(
              name: '/videoV',
              page: () {
                arguments = Get.arguments as Map;
                return const Scaffold();
              },
            ),
          ],
        ),
      );
      final handled = await PiliScheme.routePush(
        Uri.parse('bilibili://video/12345678?cid=42&$query'),
      );
      await tester.pumpAndSettle();
      expect(handled, isTrue);
      expect(arguments, isNotNull);
      expect(arguments!['cid'], 42);
      expect(arguments!['progress'], expected);
    });
  }
  for (final (url, direct) in [
    ('bilibili://video/12345678?cid=invalid&secret=private-value', true),
    ('bilibili://comment/detail/17?token=private-value', false),
    (
      'https://space.bilibili.com/1/lists?sid=invalid&token=private-value',
      false,
    ),
  ]) {
    testWidgets('畸形链接返回失败且不泄露查询内容 $url', (tester) async {
      await tester.pumpWidget(
        GetMaterialApp(
          builder: FlutterSmartDialog.init(),
          home: const Scaffold(),
        ),
      );
      final handled = await (direct
          ? PiliScheme.routePush(Uri.parse(url))
          : PiliScheme.routePushFromUrl(url));
      await tester.pumpAndSettle();
      expect(handled, isFalse);
      expect(find.text('链接无效或暂时无法打开'), findsOneWidget);
      expect(find.textContaining('private-value'), findsNothing);
      expect(tester.takeException(), isNull);
      final dismiss = SmartDialog.dismiss(status: .allToast);
      await tester.pumpAndSettle();
      await dismiss;
      await tester.pumpWidget(const SizedBox());
    });
  }
  testWidgets('探测链接静默失败，未知链接提示不包含URL', (tester) async {
    await tester.pumpWidget(
      GetMaterialApp(
        builder: FlutterSmartDialog.init(),
        home: const Scaffold(),
      ),
    );
    expect(
      await PiliScheme.routePushFromUrl(
        'bilibili://video/1?cid=bad',
        selfHandle: true,
      ),
      isFalse,
    );
    await tester.pumpAndSettle();
    expect(find.text('链接无效或暂时无法打开'), findsNothing);
    expect(
      await PiliScheme.routePushFromUrl(
        'bilibili://unsupported?token=private-value',
      ),
      isFalse,
    );
    await tester.pumpAndSettle();
    expect(find.text('暂不支持此链接'), findsOneWidget);
    expect(find.textContaining('private-value'), findsNothing);
    final dismiss = SmartDialog.dismiss(status: .allToast);
    await tester.pumpAndSettle();
    await dismiss;
    await tester.pumpWidget(const SizedBox());
  });
}
