import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/features/community/data/pgc_review_repository.dart';
import 'package:pili_aurora_next/features/community/domain/pgc_review.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/http/pgc.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../support/memory_box.dart';
import 'response_fixture.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final account = LoginAccount(
    BiliCookieJar.fromJson({'DedeUserID': '1', 'bili_jct': 'synthetic-csrf'}),
    null,
    null,
  );
  late Account recommended;

  final wire = ResponseFixture();
  setUpAll(() {
    GStorage.setting = MemoryBox();
    GStorage.video = MemoryBox();
    GStorage.localCache = MemoryBox();
    recommended = AnonymousAccount();
    wire.install();
  });
  setUp(() {
    Accounts.accountMode[AccountType.main.index] = account;
    Accounts.accountMode[AccountType.recommend.index] = recommended;
    wire.reset();
  });
  tearDownAll(wire.close);

  final queries = <Future<LoadingState<dynamic>> Function()>[
    () => PgcHttp.pgcIndexResult(account: account, page: 1, params: {}),
    () => PgcHttp.pgcIndexCondition(account: account, type: 0),
    () => PgcHttp.pgcIndex(page: 1),
    () => PgcHttp.pgcTimeline(before: 6, after: 6),
    () => PgcReviewRepository.list(type: .short, mediaId: 1, account: account),
    () => PgcHttp.seasonStatus(1),
  ];
  final writes = <Future<LoadingState<void>> Function()>[
    for (final action in PgcReviewAction.values)
      () => PgcReviewRepository.act(
        mediaId: 1,
        reviewId: 2,
        account: account,
        action: action,
      ),
    () => PgcReviewRepository.submit(
      mediaId: 1,
      score: 4,
      content: '草稿',
      account: account,
    ),
    () => PgcReviewRepository.submit(
      mediaId: 1,
      score: 4,
      content: '草稿',
      reviewId: 2,
      account: account,
    ),
  ];

  test('番剧接口保留明确业务拒绝与错误码', () async {
    wire.body = {'code': -403, 'message': '拒绝请求'};
    for (final invoke in [...queries, ...writes]) {
      final error = await invoke() as Error;
      expect(error.code, -403);
      expect(error.toString(), '拒绝请求');
      expect(error, isNot(isA<UnknownResult>()));
    }
  });

  test('损坏查询响应和传输失败沿结果返回并保留原始原因', () async {
    wire.body = {
      'code': 0,
      'data': 'private-response',
      'result': 'private-response',
    };
    for (final invoke in queries) {
      final error = await invoke() as Error;
      expect(error.cause, isNotNull);
      expect(error.stackTrace, isNotNull);
      expect(error.toString(), isNot(contains('private-response')));
    }
    wire.fail = true;
    for (final invoke in queries) {
      final error = await invoke() as Error;
      expect(error.cause, isA<DioException>());
      expect(error, isNot(isA<UnknownResult>()));
    }
  });

  test('写入无回显仍成功，无法确认响应或传输时返回待确认且禁重试', () async {
    wire.body = {'code': 0};
    for (final invoke in writes) {
      expect(await invoke(), isA<Success<void>>());
      expect(wire.requests.last.method, 'POST');
      expect(wire.requests.last.extra['noRetry'], isTrue);
      expect(wire.requests.last.extra['account'], same(account));
      expect((wire.requests.last.data as Map)['csrf'], 'synthetic-csrf');
    }
    wire.body = {'message': 'missing-code'};
    for (final invoke in writes) {
      expect(await invoke(), isA<UnknownResult>());
    }
    wire.fail = true;
    for (final invoke in writes) {
      final error = await invoke() as UnknownResult;
      expect(error.cause, isA<DioException>());
      expect(error.stackTrace, isNotNull);
    }
  });

  test('可空列表、评分统计和筛选内容保留空语义', () async {
    wire.body = {'code': 0, 'data': <String, dynamic>{}, 'result': null};
    expect((await PgcHttp.pgcIndex()).data, isNull);
    expect((await PgcHttp.pgcTimeline(before: 0, after: 0)).data, isNull);
    final review = (await PgcReviewRepository.list(
      type: .short,
      mediaId: 1,
      account: account,
    )).data;
    expect(review.items, isEmpty);
    expect(review.count, isNull);
    expect(
      (await PgcHttp.pgcIndexCondition(account: account, type: 0)).data.filter,
      isNull,
    );
    expect(wire.requests.first.extra['account'], same(recommended));
    expect(wire.requests[1].extra['account'], same(account));
  });

  test('追番状态为明确类型，未关注可缺少分组，缺少关注标记返回解析错误', () async {
    wire.body = {
      'code': 0,
      'result': {'follow': 0},
    };
    final status = (await PgcHttp.seasonStatus(1)).data;
    expect(status.followed, isFalse);
    expect(status.status, isNull);
    wire.body = {
      'code': 0,
      'result': {'follow': 1, 'follow_status': 3},
    };
    expect((await PgcHttp.seasonStatus(1)).data.status, 3);
    wire.body = {'code': 0, 'result': <String, dynamic>{}};
    final failure = await PgcHttp.seasonStatus(1) as Error;
    expect(failure.cause, isA<FormatException>());
  });

  test('非法评分或目标在请求分发前明确失败', () async {
    for (final result in [
      await PgcReviewRepository.submit(
        mediaId: 1,
        score: 0,
        content: '',
        account: account,
      ),
      await PgcReviewRepository.submit(
        mediaId: 1,
        score: 7,
        content: '',
        reviewId: 2,
        account: account,
      ),
      await PgcReviewRepository.act(
        mediaId: 1,
        reviewId: 0,
        account: account,
        action: .like,
      ),
      await PgcReviewRepository.list(
        type: .short,
        mediaId: '',
        account: account,
      ),
      await PgcHttp.seasonStatus(0),
      await PgcReviewRepository.list(
        type: .short,
        mediaId: null,
        account: account,
      ),
    ]) {
      expect(result, isA<Error>());
      expect(result, isNot(isA<UnknownResult>()));
    }
    expect(wire.requests, isEmpty);
  });
}
