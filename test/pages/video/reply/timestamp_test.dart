import 'package:pili_aurora_next/features/community/data/comments/comment_protocol.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:pili_aurora_next/features/community/presentation/comment_video_tools.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/generated/bilibili/main/community/reply/v1.pb.dart'
    show ReplyInfo, Content, Member;
import 'package:pili_aurora_next/pages/video/reply/widgets/reply_item_grpc.dart';
import 'package:pili_aurora_next/services/diagnostics/diagnostics.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../../../support/memory_box.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() async {
    GStorage.setting = MemoryBox<dynamic>();
    GStorage.video = MemoryBox<dynamic>();
    GStorage.localCache = MemoryBox<dynamic>();
    await Diagnostics.instance.configure(
      level: DiagnosticLogLevel.warning,
    );
  });
  tearDownAll(Diagnostics.instance.dispose);

  testWidgets('动态评论的时间戳不查找不存在的视频控制器', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ReplyItemGrpc(
            replyItem: commentFromProtocol(
              ReplyInfo(
                content: Content(message: '时间是 03:12'),
                member: Member(name: '测试用户'),
              ),
            ),
            replyLevel: 0,
          ),
        ),
      ),
    );

    expect(tester.takeException(), isNull);
    expect(
      Diagnostics.instance.recentLogs.where(
        (record) => record['message'].toString().contains('failed to validate'),
      ),
      isEmpty,
    );
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('视频时间戳只跳转当前来源，超范围和失效后不跳转', (tester) async {
    final seeks = <Duration>[];
    int? duration = 200000;
    final CommentVideoTools tools = (
      durationMilliseconds: () => duration,
      seek: (position) {
        seeks.add(position);
        return true;
      },
      position: () => null,
      capture: () => null,
      share: (_) => null,
    );

    Future<void> render(String message) => tester.pumpWidget(
      MaterialApp(
        builder: FlutterSmartDialog.init(),
        home: Scaffold(
          body: ReplyItemGrpc(
            replyItem: commentFromProtocol(
              ReplyInfo(
                content: Content(message: message),
                member: Member(name: '测试'),
              ),
            ),
            replyLevel: 0,
            videoTools: tools,
          ),
        ),
      ),
    );
    Future<void> tap(String timestamp) => tester.tapOnText(
      find.textRange.ofSubstring(
        timestamp,
        descendentOf: find.byType(ReplyItemGrpc),
      ),
    );

    await render('03:12');
    await tap('03:12');
    expect(seeks, [const Duration(seconds: 192)]);
    for (final (available, text) in [
      (200000, '999999999999999999999999:00'),
      (1000, '03:12'),
      (null, '03:12'),
    ]) {
      duration = available;
      await render(text);
      await tap(text);
      expect(seeks, hasLength(1));
    }

    duration = 200000;
    await render('03:12');
    duration = null;
    await tap('03:12');
    expect(seeks, hasLength(1));
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 3));
  });
}
