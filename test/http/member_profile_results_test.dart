import 'dart:io';

import 'package:dio/dio.dart';

import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/features/account/data/profile_editor_repository.dart';
import 'package:pili_aurora_next/features/account/domain/profile_type.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../support/memory_box.dart';
import 'response_fixture.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final account = LoginAccount(
    BiliCookieJar.fromJson({'DedeUserID': '1', 'bili_jct': 'synthetic-csrf'}),
    'synthetic-access',
    null,
  );

  final wire = ResponseFixture(timeout: .connectionError, retry: true);
  setUpAll(() {
    GStorage.setting = MemoryBox();
    GStorage.video = MemoryBox();
    GStorage.localCache = MemoryBox();
    wire.install();
  });
  setUp(wire.reset);
  tearDownAll(wire.close);

  test('资料查询绑定账号，缺失或错误账号资料不冒充成功', () async {
    for (final data in [
      null,
      {},
      {'mid': 2},
      {'mid': 1, 'coins': 'bad'},
    ]) {
      wire.body = {'code': 0, 'data': data};
      final result = await ProfileEditorRepository.info(account);
      expect(result, isA<Error>());
      expect((result as Error).cause, isNotNull);
    }
    wire.body = {
      'code': 0,
      'data': {'mid': 1, 'name': '测试', 'coins': 10},
    };
    expect((await ProfileEditorRepository.info(account)).data.name, '测试');
    expect(wire.requests.last.extra['account'], same(account));
    expect(
      wire.requests.last.queryParameters['access_key'],
      'synthetic-access',
    );
  });

  test('资料写入保留业务拒绝；成功无回显有效，签名账号固定且禁重试', () async {
    wire.body = {'code': -403, 'message': '修改被拒绝'};
    expect(
      (await ProfileEditorRepository.update(
        account: account,
        type: ProfileType.sign,
        value: '草稿',
      )).toString(),
      '修改被拒绝',
    );
    wire.body = {'code': 0};
    for (final type in ProfileType.values) {
      expect(
        (await ProfileEditorRepository.update(
          account: account,
          type: type,
          value: 'value',
        )).isSuccess,
        true,
      );
      final request = wire.requests.last;
      expect(request.extra['account'], same(account));
      expect(request.extra['noRetry'], true);
      expect((request.data as Map)['access_key'], 'synthetic-access');
      expect((request.data as Map)['sign'], isNotEmpty);
    }
  });

  test('写入损坏响应与断连均待确认，不自动重放', () async {
    wire.body = {'private-response': 'secret'};
    final malformed = await ProfileEditorRepository.update(
      account: account,
      type: ProfileType.uname,
      value: '昵称',
    ) as UnknownResult;
    expect(malformed.cause, isA<FormatException>());
    expect(malformed.stackTrace, isNotNull);
    expect(malformed.toString(), isNot(contains('secret')));
    wire
      ..fail = true
      ..requests.clear();
    final disconnected = await ProfileEditorRepository.update(
      account: account,
      type: ProfileType.uname,
      value: '昵称',
    );
    expect(disconnected, isA<UnknownResult>());
    expect(wire.requests, hasLength(1));
  });

  test('头像准备失败属于本地错误，上传结果沿写入契约交付', () async {
    final directory = await Directory.systemTemp.createTemp('pili-profile-');
    addTearDown(() => directory.delete(recursive: true));
    final image = File('${directory.path}/avatar.png');
    final missing = await ProfileEditorRepository.avatar(
      account: account,
      filePath: image.path,
    );
    expect(missing, isA<Error>());
    expect(missing, isNot(isA<UnknownResult>()));
    expect(wire.requests, isEmpty);
    await image.writeAsBytes([1, 2, 3]);
    wire.body = {'code': 0};
    expect(
      (await ProfileEditorRepository.avatar(
        account: account,
        filePath: image.path,
      )).isSuccess,
      true,
    );
    expect(wire.requests.single.extra['account'], same(account));
    expect(wire.requests.single.extra['noRetry'], true);
    expect(wire.requests.single.queryParameters['csrf'], 'synthetic-csrf');
    expect((wire.requests.single.data as FormData).files.single.key, 'face');
  });
}
