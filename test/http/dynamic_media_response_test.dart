import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/http/msg.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../support/memory_box.dart';
import 'response_fixture.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  Account account(int id) => LoginAccount(
    BiliCookieJar.fromJson({'DedeUserID': '$id', 'bili_jct': 'fixture-$id'}),
    null,
    null,
  );
  final original = account(1);
  final replacement = account(2);

  final wire = ResponseFixture();
  late Directory directory;
  late File image;
  setUpAll(() async {
    GStorage.setting = MemoryBox();
    GStorage.localCache = MemoryBox();
    GStorage.video = MemoryBox();
    wire.install();
    directory = await Directory.systemTemp.createTemp('pili-dynamic-media-');
    image = await File('${directory.path}/fixture.png').writeAsBytes([1, 2, 3]);
  });
  setUp(() {
    Accounts.accountMode[AccountType.main.index] = original;
    wire.reset();
  });
  tearDownAll(() async {
    wire.close();
    await image.delete();
    await directory.delete();
  });

  test('动态删除的明确拒绝和待确认结果均通过返回值交付', () async {
    wire.body = {'code': -403, 'message': '拒绝删除'};
    expect(
      (await MsgHttp.removeDynamic(
        account: original,
        dynIdStr: '1',
      ) as Error).code,
      -403,
    );
    wire.body = {'code': '0'};
    expect(
      await MsgHttp.removeDynamic(account: original, dynIdStr: '1'),
      isA<UnknownResult>(),
    );
    wire.fail = true;
    final uncertain = await MsgHttp.removeDynamic(
      account: original,
      dynIdStr: '1',
    ) as UnknownResult;
    expect(uncertain.cause, isA<DioException>());
    wire
      ..fail = false
      ..body = {'code': 0};
    expect(await MsgHttp.removeDynamic(dynIdStr: '1'), isA<Success<void>>());
    for (final request in wire.requests) {
      expect(request.extra['noRetry'], isTrue);
      expect(request.extra['account'], same(original));
      expect(request.queryParameters['csrf'], original.csrf);
    }
  });

  test('图片上传区分本地读取失败、业务拒绝和已发送后的不完整结果', () async {
    final missing =
        await MsgHttp.uploadBfs(path: '${directory.path}/missing.png') as Error;
    expect(missing, isNot(isA<UnknownResult>()));
    expect(missing.cause, isA<FileSystemException>());
    expect(missing.stackTrace, isNotNull);
    expect(wire.requests, isEmpty);
    wire.body = {'code': -403, 'message': '上传被拒绝'};
    expect((await MsgHttp.uploadBfs(path: image.path) as Error).code, -403);
    wire.body = {
      'code': 0,
      'data': {'image_url': 'https://example.invalid/image.png'},
    };
    expect(await MsgHttp.uploadBfs(path: image.path), isA<UnknownResult>());
    wire.fail = true;
    expect(await MsgHttp.uploadBfs(path: image.path), isA<UnknownResult>());
  });

  test('读取图片期间切号仍沿用发起账号，合法上传元数据完整交付', () async {
    wire.body = {
      'code': 0,
      'data': {
        'image_url': 'https://example.invalid/image.png',
        'image_width': 1,
        'image_height': 2,
      },
    };
    final pending = MsgHttp.uploadBfs(path: image.path);
    Accounts.accountMode[AccountType.main.index] = replacement;
    final result = await pending;
    expect(result.data.imageWidth, 1);
    expect(result.data.imageHeight, 2);
    expect(wire.requests.single.extra['account'], same(original));
    expect(wire.requests.single.extra['noRetry'], isTrue);
    final fields = Map.fromEntries(
      (wire.requests.single.data as FormData).fields,
    );
    expect(fields['csrf'], original.csrf);
  });
}
