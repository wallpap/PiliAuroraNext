import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:get/get.dart' hide Transition;
import 'package:pili_aurora_next/pages/search/view.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:hive_ce/hive.dart';
import 'package:material_ui/material_ui.dart' as material_ui show IconButton;
import 'package:pili_aurora_next/http/init.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/features/search/application/search_trending.dart';
import 'package:pili_aurora_next/pages/search_trending/view.dart';
import 'package:pili_aurora_next/common/widgets/sliver/trending_header.dart';
import 'package:pili_aurora_next/features/search/domain/suggestions/search_trending/data.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/features/search/application/search_home.dart';
import 'package:pili_aurora_next/features/search/application/search_hint.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';

import '../../support/controlled_interceptor.dart';
import '../../support/memory_box.dart';

class _WatchingBox<T> extends MemoryBox<T> {
  final changes = StreamController<BoxEvent>.broadcast();
  @override
  Stream<BoxEvent> watch({dynamic key}) =>
      changes.stream.where((event) => key == null || key == event.key);
}

class _TrendingNotifier extends SearchTrendingNotifier {
  @override
  LoadingState<SearchTrendingData> build() => const Error('fixture failure');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final interceptor = ControlledInterceptor();
  final requests = interceptor.requests;
  final dispatched = interceptor.waitForRequests;
  final settings = _WatchingBox<dynamic>();
  late ProviderContainer container;
  late ProviderSubscription<SearchState> subscription;
  final provider = searchProvider('fixture');
  LoginAccount login(String csrf) => LoginAccount(
    BiliCookieJar.fromJson({'DedeUserID': '1', 'bili_jct': csrf}),
    null,
    null,
  )..activated = true;
  final account = login('old');
  SearchNotifier getController() => container.read(provider.notifier);
  Map<String, dynamic> suggestions(List<String> terms) => {
    'code': 0,
    'data': {
      'result': {
        'tag': [
          for (final term in terms) {'term': term, 'name': term},
        ],
      },
    },
  };
  void query(String text) => getController().input(text, immediate: true);
  Future<void> flush() => Future<void>.delayed(Duration.zero);

  setUpAll(() {
    Accounts.account = MemoryBox<LoginAccount>();
    GStorage.setting = settings
      ..data.addAll({
        SettingBoxKey.enableHotKey: false,
        SettingBoxKey.enableSearchRcmd: false,
      });
    GStorage.historyWord = _WatchingBox<dynamic>();
    GStorage.localCache = _WatchingBox<dynamic>()
      ..data.addAll({
        LocalCacheKey.timeStamp: DateTime.now().millisecondsSinceEpoch,
        LocalCacheKey.mixinKey: 'fixture-mixin-key',
      });
    AnonymousAccount().activated = true;
    Request();
    Request.dio.interceptors.clear();
    Request.dio.interceptors.add(
      interceptor,
    );
  });
  setUp(() {
    requests.clear();
    Accounts.accountMode[AccountType.main.index] = account;
    Accounts.accountMode[AccountType.recommend.index] = account;
    settings.data[SettingBoxKey.enableHotKey] = false;
    settings.data[SettingBoxKey.enableSearchRcmd] = false;
    settings.data[SettingBoxKey.searchSuggestion] = true;
    container = ProviderContainer();
    subscription = container.listen(provider, (_, _) {});
  });
  tearDown(() {
    subscription.close();
    container.dispose();
  });
  tearDownAll(() async {
    Request.dio.close(force: true);
    await interceptor.close();
    await settings.changes.close();
    await (GStorage.historyWord as _WatchingBox).changes.close();
    await (GStorage.localCache as _WatchingBox).changes.close();
  });

  test('联想请求乱序返回时保留最新输入的结果，空结果清除旧建议', () async {
    query('old');
    await dispatched(1);
    query('latest');
    await dispatched(2);
    requests[1].reply.complete(suggestions(['latest-result']));
    await flush();
    requests[0].reply.complete(suggestions(['old-result']));
    await flush();
    expect(container.read(provider).suggestions.single.term, 'latest-result');
    query('none');
    await dispatched(3);
    requests[2].reply.complete(suggestions([]));
    await flush();
    expect(container.read(provider).suggestions, isEmpty);
  });

  test('清空后重新输入相同词时，防抖开始前旧结果仍应失效', () async {
    query('same');
    await dispatched(1);
    getController().input('');
    getController().input('same');
    requests.single.reply.complete(suggestions(['old-result']));
    await flush();
    expect(container.read(provider).suggestions, isEmpty);
  });

  test('编辑后立刻清除旧联想，过滤重复候选并跳过搜索语法联想', () async {
    query('av1');
    await dispatched(1);
    requests.single.reply.complete(
      suggestions(['AV1', '', ' AV1教程 ', 'av1教程', 'AV1编码']),
    );
    await flush();
    expect(
      container.read(provider).suggestions.map((item) => item.term),
      [' AV1教程 ', 'AV1编码'],
    );
    getController().input('av1 “编码教程” -测评', immediate: true);
    expect(container.read(provider).suggestions, isEmpty);
    await flush();
    expect(requests, hasLength(1));
  });

  test('禁用搜索建议时不发起查询，也不访问未初始化的列表', () async {
    subscription.close();
    container.dispose();
    settings.data[SettingBoxKey.searchSuggestion] = false;
    container = ProviderContainer();
    subscription = container.listen(provider, (_, _) {});
    query('disabled');
    await flush();
    expect(requests, isEmpty);
  });

  test('关闭默认词后不展示迟到的搜索提示', () async {
    const key = SettingBoxKey.enableSearchWord;
    settings.data[key] = true;
    final hint = SearchHint();
    addTearDown(() {
      hint.dispose();
      settings.data.remove(key);
    });
    await dispatched(1);

    settings.data[key] = false;
    settings.changes.add(const BoxEvent(key, false, false));
    await flush();
    requests.single.reply.complete({
      'code': 0,
      'data': {'name': '迟到的提示'},
    });
    await flush();
    expect(hint.text.value, isEmpty);
    expect(hint.enabled, isFalse);
  });

  test('关闭页面后忽略迟到的建议，不再发起新请求', () async {
    query('old');
    await dispatched(1);
    subscription.close();
    container.dispose();
    requests.single.reply.complete(suggestions(['late-result']));
    await flush();

    expect(requests, hasLength(1));
  });
  test('历史在不同搜索页面之间共享', () {
    final second = container.listen(searchProvider('second'), (_, _) {});
    final history = container.read(searchHistoryProvider.notifier)
      ..replace([])
      ..add('first')
      ..add('second')
      ..add('first');
    expect(container.read(searchHistoryProvider), ['first', 'second']);
    history.remove('first');
    expect(container.read(searchHistoryProvider), ['second']);
    second.close();
  });

  test('热搜和推荐刷新丢弃先前请求', () async {
    final search = getController();
    final oldTrending = search.refreshTrending();
    final oldRecommend = search.refreshRecommend();
    await dispatched(2);
    final newTrending = search.refreshTrending();
    final newRecommend = search.refreshRecommend();
    await dispatched(4);
    requests[2].reply.complete({'code': -1, 'message': 'new trending'});
    requests[3].reply.complete({'code': -1, 'message': 'new recommend'});
    await Future.wait([newTrending, newRecommend]);
    requests[0].reply.complete({'code': -1, 'message': 'old trending'});
    requests[1].reply.complete({'code': -1, 'message': 'old recommend'});
    await Future.wait([oldTrending, oldRecommend]);
    expect((container.read(provider).trending as Error).errMsg, 'new trending');
    expect(
      (container.read(provider).recommend as Error).errMsg,
      'new recommend',
    );
  });

  test('完整热搜刷新丢弃先前请求', () async {
    final sub = container.listen(searchTrendingProvider, (_, _) {});
    await dispatched(1);
    final refresh = container.read(searchTrendingProvider.notifier).refresh();
    await dispatched(2);
    requests[1].reply.complete({'code': -1, 'message': 'new'});
    await refresh;
    requests[0].reply.complete({'code': -1, 'message': 'old'});
    await flush();
    expect((container.read(searchTrendingProvider) as Error).errMsg, 'new');
    sub.close();
  });
  test('外部设置变更同步到共享历史开关', () async {
    final sub = container.listen(recordSearchHistoryProvider, (_, _) {});
    settings.data[SettingBoxKey.recordSearchHistory] = false;
    settings.changes.add(
      const BoxEvent(SettingBoxKey.recordSearchHistory, false, false),
    );
    await flush();
    expect(container.read(recordSearchHistoryProvider), false);
    sub.close();
  });

  test('失效重建后旧页面请求不能覆盖新页面结果', () async {
    query('old');
    await dispatched(1);
    container.invalidate(provider);
    query('new');
    await dispatched(2);
    requests[1].reply.complete(suggestions(['new-result']));
    await flush();
    requests[0].reply.complete(suggestions(['old']));
    await flush();
    expect(container.read(provider).suggestions.single.term, 'new-result');
  });

  test('一个搜索页面释放不影响另一个页面', () async {
    final otherProvider = searchProvider('other');
    final other = container.listen(otherProvider, (_, _) {});
    query('old');
    container.read(otherProvider.notifier).input('other', immediate: true);
    await dispatched(2);
    subscription.close();
    await container.pump();
    requests[0].reply.complete(suggestions(['old']));
    requests[1].reply.complete(suggestions(['other-result']));
    await flush();
    expect(
      container.read(otherProvider).suggestions.single.term,
      'other-result',
    );
    other.close();
  });

  test('同 UID 新凭据使旧联想失效，新账号建议保留到最新输入', () async {
    query('old');
    await dispatched(1);
    final replacement = login('new');
    Accounts.accountMode[AccountType.recommend.index] = replacement;
    await Accounts.refresh();
    await container.pump();
    expect(container.read(provider).suggestions, isEmpty);
    query('new');
    await dispatched(2);
    expect(requests[1].options.extra['account'], same(replacement));
    requests[1].reply.complete(suggestions(['new-result']));
    await flush();
    requests[0].reply.complete(suggestions(['old-result']));
    await flush();
    expect(container.read(provider).suggestions.single.term, 'new-result');
  });

  test('推荐账号切换刷新热搜和推荐，旧账号结果不能写回', () async {
    subscription.close();
    container.dispose();
    settings.data[SettingBoxKey.enableHotKey] = true;
    settings.data[SettingBoxKey.enableSearchRcmd] = true;
    container = ProviderContainer();
    subscription = container.listen(provider, (_, _) {});
    await dispatched(2);
    final replacement = login('new');
    Accounts.accountMode[AccountType.recommend.index] = replacement;
    await Accounts.refresh();
    await container.pump();
    await dispatched(4);
    expect(container.read(provider).trending, isA<Loading>());
    expect(container.read(provider).recommend, isA<Loading>());
    expect(requests[2].options.extra['account'], same(replacement));
    expect(requests[3].options.extra['account'], same(replacement));
    requests[2].reply.complete({'code': -403, 'message': 'new trending'});
    requests[3].reply.complete({'code': -403, 'message': 'new recommend'});
    await flush();
    requests[0].reply.complete({'code': -1, 'message': 'old trending'});
    requests[1].reply.complete({'code': -1, 'message': 'old recommend'});
    await flush();
    expect(
      container.read(provider).trending,
      const Error('new trending', code: -403),
    );
    expect(
      container.read(provider).recommend,
      const Error('new recommend', code: -403),
    );
  });

  test('完整热搜在推荐账号切换后刷新并拒绝旧结果', () async {
    final sub = container.listen(searchTrendingProvider, (_, _) {});
    await dispatched(1);
    final replacement = login('new');
    Accounts.accountMode[AccountType.recommend.index] = replacement;
    await Accounts.refresh();
    await container.pump();
    await dispatched(2);
    expect(requests[1].options.extra['account'], same(replacement));
    requests[1].reply.complete({'code': -403, 'message': 'new'});
    await flush();
    requests[0].reply.complete({'code': -1, 'message': 'old'});
    await flush();
    expect(
      container.read(searchTrendingProvider),
      const Error('new', code: -403),
    );
    sub.close();
  });

  test('解析失败时热搜进入失败状态并可重试', () async {
    final sub = container.listen(searchTrendingProvider, (_, _) {});
    await dispatched(1);
    requests[0].reply.complete({'code': 0, 'data': null});
    await flush();
    expect(container.read(searchTrendingProvider), isA<Error>());
    final retry = container.read(searchTrendingProvider.notifier).refresh();
    await dispatched(2);
    requests[1].reply.complete({'code': -1, 'message': 'retry'});
    await retry;
    expect((container.read(searchTrendingProvider) as Error).errMsg, 'retry');
    sub.close();
  });

  testWidgets('完整热搜退出后忽略迟到的滚动回调', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [searchTrendingProvider.overrideWith(_TrendingNotifier.new)],
        child: const GetMaterialApp(home: SearchTrendingPage()),
      ),
    );
    final changed = tester
        .widget<TrendingHeader>(find.byType(TrendingHeader))
        .onScrollRatioChanged;
    await tester.pumpWidget(const SizedBox());
    expect(() => changed(1), returnsNormally);
    Get.reset();
  });

  testWidgets('UID 搜索入口随输入和清空更新', (tester) async {
    settings.data[SettingBoxKey.searchSuggestion] = false;
    await tester.pumpWidget(
      const ProviderScope(child: GetMaterialApp(home: SearchPage())),
    );
    await tester.pumpAndSettle();
    final editor = find.byType(EditableText);
    Finder action(String tooltip) => find.byWidgetPredicate(
      (widget) => widget is material_ui.IconButton && widget.tooltip == tooltip,
    );
    final uidAction = action('UID搜索用户');

    await tester.enterText(editor, 'test');
    await tester.pump();
    expect(uidAction, findsNothing);
    await tester.enterText(editor, '12345');
    await tester.pump();
    expect(uidAction, findsOneWidget);
    await tester.tap(action('清空'));
    await tester.pumpAndSettle();
    expect(uidAction, findsNothing);
    expect(tester.widget<EditableText>(editor).controller.text, isEmpty);
    await tester.pumpWidget(const SizedBox());
    Get.reset();
  });

  testWidgets('搜索框提交分享文案打开对应视频', (tester) async {
    settings.data[SettingBoxKey.searchSuggestion] = false;
    settings.data[SettingBoxKey.recordSearchHistory] = false;
    await tester.pumpWidget(
      ProviderScope(
        child: GetMaterialApp(
          builder: FlutterSmartDialog.init(),
          navigatorObservers: [FlutterSmartDialog.observer],
          initialRoute: '/search',
          getPages: [
            GetPage(name: '/search', page: () => const SearchPage()),
            GetPage(
              name: '/videoV',
              page: () => const Scaffold(body: Text('视频详情')),
            ),
            GetPage(
              name: '/searchResult',
              page: () => const Scaffold(body: Text('搜索结果')),
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byType(EditableText),
      '【视频分享】 https://m.bilibili.com/video/BV1kuCMznEbB?p=1',
    );
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pump(const Duration(milliseconds: 500));
    expect(requests.single.options.queryParameters['bvid'], 'BV1kuCMznEbB');
    requests.single.reply.complete({
      'code': 0,
      'data': [
        {'cid': 44213207675},
      ],
    });
    await tester.pumpAndSettle();
    expect(find.text('视频详情'), findsOneWidget);
    expect(find.text('搜索结果'), findsNothing);
    await tester.pumpWidget(const SizedBox());
    Get.reset();
  });

  testWidgets('输入后只展示匹配历史，点击当前词打开综合结果', (tester) async {
    settings.data[SettingBoxKey.searchSuggestion] = false;
    settings.data[SettingBoxKey.recordSearchHistory] = false;
    final localHistory = GStorage.historyWord as _WatchingBox<dynamic>;
    final previous = localHistory.data['cacheList'];
    localHistory.data['cacheList'] = ['AV1 编码', '周末听歌'];
    addTearDown(() => localHistory.data['cacheList'] = previous);
    final results = <(String?, int)>[];
    await tester.pumpWidget(
      ProviderScope(
        child: GetMaterialApp(
          initialRoute: '/search',
          getPages: [
            GetPage(name: '/search', page: () => const SearchPage()),
            GetPage(
              name: '/searchResult',
              page: () => Scaffold(
                body: TextButton(
                  onPressed: () {
                    final args = Get.arguments as Map;
                    results.add((
                      Get.parameters['keyword'],
                      args['initIndex'] as int,
                    ));
                    Get.back<void>();
                  },
                  child: const Text('获取搜索条件'),
                ),
              ),
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('周末听歌'), findsOneWidget);
    expect(find.byTooltip('视频搜索语法'), findsOneWidget);
    await tester.enterText(find.byType(EditableText), ' av1 ');
    await tester.pump();
    expect(find.text('AV1 编码'), findsOneWidget);
    expect(find.text('周末听歌'), findsNothing);
    expect(find.text('视频'), findsNothing);
    expect(find.text('用户'), findsNothing);
    expect(find.text('直播间'), findsNothing);
    await tester.tap(find.text('av1'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('获取搜索条件'));
    await tester.pumpAndSettle();
    expect(results, [('av1', 0)]);
    expect(find.byType(EditableText), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    Get.reset();
  });

  testWidgets('搜索结果返回后保留输入与分类', (tester) async {
    settings.data[SettingBoxKey.searchSuggestion] = false;
    settings.data[SettingBoxKey.recordSearchHistory] = false;
    final indexes = <int>[];
    await tester.pumpWidget(
      ProviderScope(
        child: GetMaterialApp(
          initialRoute: '/search',
          getPages: [
            GetPage(name: '/search', page: () => const SearchPage()),
            GetPage(
              name: '/searchResult',
              page: () {
                final args = Get.arguments as Map;
                indexes.add(args['initIndex'] as int);
                return Scaffold(
                  body: TextButton(
                    onPressed: () {
                      (args['onIndexChanged'] as void Function(int))(2);
                      Get.back(result: true);
                    },
                    child: const Text('返回'),
                  ),
                );
              },
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(EditableText), 'hello');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    expect(indexes, [0]);
    await tester.tap(find.text('返回'));
    await tester.pumpAndSettle();
    expect(
      tester.widget<EditableText>(find.byType(EditableText)).controller.text,
      'hello',
    );
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    expect(indexes, [0, 2]);
    await tester.pumpWidget(const SizedBox());
    Get.reset();
  });
}
