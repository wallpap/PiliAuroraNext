import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/http/login.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';

import '../support/memory_box.dart';
import 'response_fixture.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final account = LoginAccount(
    BiliCookieJar.fromJson({'DedeUserID': '1', 'bili_jct': 'fixture-csrf'}),
    'fixture-access',
    null,
  );

  final wire = ResponseFixture(timeout: .connectionError, retry: true);
  setUpAll(() {
    GStorage.setting = MemoryBox();
    GStorage.video = MemoryBox();
    GStorage.localCache = MemoryBox()
      ..data[LocalCacheKey.buvid] = 'fixture-buvid';
    wire.install();
  });
  setUp(() {
    wire
      ..reset()
      ..reset();
  });
  tearDownAll(wire.close);

  test('账号撤销和设备查询保留业务拒绝及错误码', () async {
    wire.body = {'code': -403, 'message': '拒绝请求'};
    for (final result in [
      await LoginHttp.logout(account),
      await LoginHttp.loginDevices(account: account),
    ]) {
      final failure = result as Error;
      expect(failure.code, -403);
      expect(failure.toString(), '拒绝请求');
      expect(failure, isNot(isA<UnknownResult>()));
    }
  });

  test('撤销无需回显即可成功，断连和损坏响应待确认且不重放', () async {
    wire.body = {'code': 0};
    expect(await LoginHttp.logout(account), isA<Success<void>>());
    expect(wire.requests.single.extra['account'], same(account));
    expect(wire.requests.single.extra['noRetry'], isTrue);
    expect(wire.requests.single.data, {'biliCSRF': 'fixture-csrf'});
    wire.body = {'message': 'private response'};
    final malformed = await LoginHttp.logout(account) as UnknownResult;
    expect(malformed.cause, isA<FormatException>());
    expect(malformed.stackTrace, isNotNull);
    expect(malformed.toString(), isNot(contains('private response')));
    wire
      ..requests.clear()
      ..fail = true;
    final failure = await LoginHttp.logout(account) as UnknownResult;
    expect(failure.cause, same(wire.lastFailure));
    expect(failure.stackTrace, isNotNull);
    expect(wire.requests, hasLength(1));
  });

  test('设备查询保留凭据绑定和可空列表，合法设备按字段解析', () async {
    for (final devices in [null, <Object>[]]) {
      wire.body = {
        'code': 0,
        'data': {'devices': devices},
      };
      final result = await LoginHttp.loginDevices(account: account);
      expect(result.isSuccess, isTrue);
      expect(result.data.devices ?? [], isEmpty);
    }
    expect(wire.requests.last.extra['account'], same(account));
    expect(wire.requests.last.extra['noRetry'], isFalse);
    expect(wire.requests.last.queryParameters['csrf'], 'fixture-csrf');
    expect(wire.requests.last.queryParameters['access_key'], 'fixture-access');
    wire.body = {
      'code': 0,
      'data': {
        'devices': [
          {'device_name': '设备', 'is_current_device': true},
        ],
      },
    };
    final devices = (await LoginHttp.loginDevices(account: account))
        .data
        .devices!;
    expect(devices.single.deviceName, '设备');
    expect(devices.single.isCurrentDevice, isTrue);
  });

  test('设备损坏列表或条目以可诊断错误交付，失败仍允许查询重试', () async {
    for (final data in [
      null,
      {'devices': 'private response'},
      {
        'devices': [null],
      },
      {
        'devices': [
          {'is_current_device': 1},
        ],
      },
    ]) {
      wire.body = {'code': 0, 'data': data};
      final failure = await LoginHttp.loginDevices(account: account) as Error;
      expect(failure, isNot(isA<UnknownResult>()));
      expect(failure.cause, isNotNull);
      expect(failure.stackTrace, isNotNull);
      expect(failure.toString(), isNot(contains('private response')));
    }
    wire
      ..requests.clear()
      ..fail = true;
    final failure = await LoginHttp.loginDevices(account: account) as Error;
    expect(failure, isNot(isA<UnknownResult>()));
    expect(failure.cause, same(wire.lastFailure));
    expect(wire.requests, hasLength(3));
  });
}
