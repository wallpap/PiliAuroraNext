import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/features/content_discovery/application/rank_feed.dart';
import 'package:pili_aurora_next/features/content_discovery/application/curated_feed.dart';
import 'package:pili_aurora_next/features/content_discovery/application/discovery_listing.dart';
import 'package:pili_aurora_next/features/content_discovery/application/hot_feed.dart';
import 'package:pili_aurora_next/http/api.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';

import '../../support/controlled_interceptor.dart';
import '../../support/controlled_request.dart';
import '../../support/memory_box.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final interceptor = ControlledInterceptor();
  final requests = interceptor.requests;
  LoginAccount account() => LoginAccount(
    BiliCookieJar.fromJson({'DedeUserID': '3', 'bili_jct': 'fixture'}),
    null,
    null,
  );
  useControlledRequest(
    interceptor,
    setting: MemoryBox({SettingBoxKey.filterBlockedAuthors: false}),
    localCache: MemoryBox({
      LocalCacheKey.timeStamp: DateTime.now().millisecondsSinceEpoch,
      LocalCacheKey.mixinKey: 'fixture',
    }),
  );
  setUp(() {
    requests.clear();
    Accounts.accountMode[AccountType.main.index] = AnonymousAccount();
    Accounts.accountMode[AccountType.recommend.index] = account();
  });
  final feedEntries =
      <
        String,
        NotifierProvider<
          DiscoveryListing<Object, void>,
          DiscoveryListingState<Object, void>
        >
        Function()
      >{
        Api.hotList: () => hotFeedProvider(Object()),
        Api.popularPrecious: () => preciousFeedProvider(Object()),
        Api.getRankApi: () =>
            rankFeedProvider((owner: Object(), rid: 1, seasonType: null)),
        Api.pgcRank: () =>
            rankFeedProvider((owner: Object(), rid: null, seasonType: 1)),
        Api.pgcSeasonRank: () =>
            rankFeedProvider((owner: Object(), rid: null, seasonType: 2)),
      };
  const emptyFeed = {
    'code': 0,
    'data': {'list': []},
    'result': {'list': []},
  };
  for (final entry in feedEntries.entries) {
    test('${entry.key} 固定推荐账号，换凭据后只发布当前账号的快照', () async {
      final container = ProviderContainer();
      addTearDown(container.dispose);
      final provider = entry.value();
      final settled = Completer<LoadingState<List<Object>>>();
      container.listen(provider, (_, current) {
        if (current.loading is! Loading && !settled.isCompleted) {
          settled.complete(current.loading);
        }
      });
      final before = Accounts.get(AccountType.recommend);
      await interceptor.waitForRequests(1);

      final replacement = account();
      Accounts.replaceCredentials(replacement);
      await interceptor.waitForRequests(2);
      expect(requests.map((request) => request.options.path), [
        entry.key,
        entry.key,
      ]);
      expect(requests.map((request) => request.options.extra['account']), [
        same(before),
        same(replacement),
      ]);
      requests.first.reply.complete({'code': -403, 'message': '旧账号'});
      await Future<void>.delayed(Duration.zero);
      expect(container.read(provider).loading, isA<Loading>());
      requests.last.reply.complete(emptyFeed);
      final loading = await settled.future.timeout(const Duration(seconds: 5));
      expect(loading.data, isEmpty);
    });
  }

  test('同分类榜单独立刷新，快照不追加分页', () async {
    final container = ProviderContainer();
    addTearDown(container.dispose);
    final first = rankFeedProvider((owner: Object(), rid: 1, seasonType: null));
    final second = rankFeedProvider((
      owner: Object(),
      rid: 1,
      seasonType: null,
    ));
    container
      ..listen(first, (_, _) {})
      ..listen(second, (_, _) {})
      ..read(first)
      ..read(second);
    await interceptor.waitForRequests(2);
    final refresh = container.read(first.notifier).onRefresh();
    await interceptor.waitForRequests(3);
    requests[1].reply.complete(emptyFeed);
    requests[2].reply.complete(emptyFeed);
    await refresh;
    requests[0].reply.complete(emptyFeed);
    await Future<void>.delayed(Duration.zero);
    expect(container.read(first).loading, isA<Success>());
    expect(container.read(second).loading, isA<Success>());
    await container.read(first.notifier).onLoadMore();
    expect(requests, hasLength(3));
  });
}
