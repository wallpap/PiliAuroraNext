import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/loading_widget/loading_widget.dart';
import 'package:pili_aurora_next/http/init.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/pages/music/heat_chart.dart';
import 'package:pili_aurora_next/pages/music/view.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/features/playback/domain/music/bgm_detail.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';

import '../../support/controlled_interceptor.dart';
import '../../support/memory_box.dart';
import '../../support/widget_test_lifecycle.dart';

void main() {
  int aprilDay(int day) =>
      DateTime(2026, 4, day, 12).millisecondsSinceEpoch ~/ 1000;

  TestWidgetsFlutterBinding.ensureInitialized();
  final interceptor = ControlledInterceptor();
  final requests = interceptor.requests;
  final account = LoginAccount(
    BiliCookieJar.fromJson({'DedeUserID': '1', 'bili_jct': 'synthetic-csrf'}),
    null,
    null,
  );
  setUpAll(() {
    GStorage.setting = MemoryBox();
    GStorage.video = MemoryBox();
    GStorage.localCache = MemoryBox({
      LocalCacheKey.mixinKey: 'synthetic',
      LocalCacheKey.timeStamp: DateTime.now().millisecondsSinceEpoch,
    });
    Request();
    Request.dio.interceptors
      ..clear()
      ..add(interceptor);
  });
  setUp(() {
    Accounts.accountMode[AccountType.main.index] = account;
    requests.clear();
  });
  tearDown(Get.reset);
  tearDownAll(() async {
    Request.dio.close(force: true);
    await interceptor.close();
  });

  Future<void> mount(
    WidgetTester tester, [
    String route = '/music?musicId=track',
  ]) async {
    await tester.pumpWidget(
      GetMaterialApp(
        builder: FlutterSmartDialog.init(),
        home: const Scaffold(),
        getPages: [
          GetPage(name: '/music', page: () => const MusicDetailPage()),
        ],
      ),
    );
    SmartDialog.config.toast = SmartConfigToast(displayType: .onlyRefresh);
    Get.toNamed(route);
    await tester.pump();
  }

  Future<void> finish(WidgetTester tester) async {
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    await tester.pumpWidget(const SizedBox());
  }

  testWidgets('等待音乐请求时显示加载，失败显示提示并能重新请求', (tester) async {
    await mount(tester);
    await tester.pumpUntil(() => requests.length == 1);
    expect(find.byWidget(m3eLoading), findsOneWidget);
    requests[0].reply.complete({'code': -403, 'message': '音乐暂不可用'});
    await tester.pumpUntil(() => find.text('音乐暂不可用').evaluate().isNotEmpty);
    expect(find.text('音乐暂不可用'), findsOneWidget);
    final retry = find.text('点击重试');
    await tester.ensureVisible(retry);
    await tester.tap(retry);
    await tester.pumpUntil(() => requests.length == 2);
    expect(find.byWidget(m3eLoading), findsOneWidget);
    requests[1].reply.complete({
      'code': 0,
      'data': {'music_title': 'sample'},
    });
    await tester.pumpUntil(() => find.text('sample').evaluate().isNotEmpty);
    await finish(tester);
  });

  testWidgets('缺少封面、评论与创作者字段仍能显示音乐卡片', (tester) async {
    await mount(tester);
    await tester.pumpUntil(() => requests.length == 1);
    requests[0].reply.complete({
      'code': 0,
      'data': {
        'music_title': 'sample',
        'artists_list': [<String, dynamic>{}],
      },
    });
    await tester.pumpUntil(() => find.text('sample').evaluate().isNotEmpty);
    await tester.pumpAndSettle();
    expect(find.text('sample'), findsWidgets);
    expect(find.text('未知创作者'), findsOneWidget);
    expect(find.byTooltip('评论'), findsNothing);
    expect(tester.takeException(), isNull);
    await finish(tester);
  });

  testWidgets('窄屏音乐详情按时间顺序显示热度日期和数值', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 720);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await mount(tester);
    await tester.pumpUntil(() => requests.length == 1);
    requests[0].reply.complete({
      'code': 0,
      'data': {
        'music_title': 'sample',
        'hot_song_heat': {
          'song_heat': [
            {'date': aprilDay(9), 'heat': 20},
            {'date': aprilDay(2), 'heat': 40},
            {'date': aprilDay(1), 'heat': 10},
          ],
        },
      },
    });
    final title = find.text('近3日热度趋势');
    await tester.pumpUntil(() => title.evaluate().isNotEmpty);
    await tester.ensureVisible(title);
    await tester.pump();
    final first = tester.getCenter(find.text('04-01')).dx;
    final middle = tester.getCenter(find.text('04-02')).dx;
    final last = tester.getCenter(find.text('04-09')).dx;
    expect(first, lessThan(middle));
    expect(middle, lessThan(last));
    expect(find.text('10'), findsOneWidget);
    expect(find.text('40'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await finish(tester);
  });

  testWidgets('放大文字时单点和等值热度保留可见日期与单一刻度', (tester) async {
    Future<void> showHeat(List<SongHeat> heat) => tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.5)),
          child: Center(
            child: SizedBox(
              width: 240,
              height: 120,
              child: MusicHeatChart(heat: heat),
            ),
          ),
        ),
      ),
    );

    await showHeat([SongHeat(date: aprilDay(1), heat: 32)]);
    expect(find.text('04-01'), findsOneWidget);
    expect(find.text('32'), findsOneWidget);

    await showHeat([
      SongHeat(date: aprilDay(1), heat: 20),
      SongHeat(date: aprilDay(2), heat: 20),
    ]);
    expect(find.text('04-01'), findsOneWidget);
    expect(find.text('04-02'), findsOneWidget);
    expect(find.text('20'), findsOneWidget);
    expect(find.text('32'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('点赞在途显示处理中并禁用按钮，待确认结果不伪造点赞状态', (tester) async {
    await mount(tester);
    await tester.pumpUntil(() => requests.length == 1);
    requests[0].reply.complete({
      'code': 0,
      'data': {
        'music_title': 'sample',
        'wish_listen': false,
      },
    });
    await tester.pumpUntil(() => find.text('点赞').evaluate().isNotEmpty);
    await tester.pumpAndSettle();
    await tester.tap(find.text('点赞'));
    await tester.pumpUntil(() => requests.length == 2);
    expect(find.text('处理中'), findsOneWidget);
    expect(
      tester
          .widget<TextButton>(find.widgetWithText(TextButton, '处理中'))
          .onPressed,
      isNull,
    );
    requests[1].reply.complete({'message': 'missing status'});
    await tester.pumpUntil(() => find.text('点赞').evaluate().isNotEmpty);
    expect(find.text('处理中'), findsNothing);
    expect(find.textContaining('操作结果待确认'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('缺少路由音乐标识显示可读失败，避免空断言和网络请求', (tester) async {
    await mount(tester, '/music');
    await tester.pumpUntil(
      () => find.textContaining('音乐标识无效').evaluate().isNotEmpty,
    );
    expect(find.textContaining('音乐标识无效'), findsOneWidget);
    expect(requests, isEmpty);
    expect(tester.takeException(), isNull);
    await finish(tester);
  });
}
