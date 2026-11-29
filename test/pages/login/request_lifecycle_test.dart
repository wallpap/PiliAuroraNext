import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:get/get.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/appearance/theme_builder.dart';
import 'package:pili_aurora_next/http/api.dart';
import 'package:pili_aurora_next/http/init.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/pages/login/controller.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/features/account/domain/login/model.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../../support/controlled_http_adapter.dart';
import '../../support/memory_box.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late _Adapter adapter;
  late _Controller controller;
  final savedAccounts = MemoryBox<LoginAccount>();

  setUpAll(() {
    Accounts.account = savedAccounts;
    GStorage.setting = MemoryBox<dynamic>();
    GStorage.localCache = MemoryBox<dynamic>();
    Request();
    Request.dio.interceptors.clear();
  });
  setUp(() {
    savedAccounts.data.clear();
    adapter = _Adapter();
    Request.dio.httpClientAdapter = adapter;
    controller = _Controller()..attach(const TestVSync());
  });
  tearDown(() {
    if (!controller.isClosed) controller.dispose();
    adapter.close();
  });
  tearDownAll(() => Request.dio.close(force: true));

  testWidgets('Cookie 验证期间编辑输入后不保存未验证的凭据', (tester) async {
    await _mount(tester);
    controller.cookieTextController.text = 'DedeUserID=100; bili_jct=fixture';
    final request = controller.loginByCookie();
    await _flush(tester);
    expect(adapter.pending, hasLength(1));
    controller.cookieTextController.text = 'DedeUserID=200; bili_jct=edited';
    adapter.json(0, {'code': 0});
    await _flush(tester);
    await request;
    expect(savedAccounts.values, isEmpty);
  });

  testWidgets('短信登录忽略页面关闭后的成功响应', (tester) async {
    await _mount(tester);
    controller.telTextController.text = '10000000000';
    controller.smsCodeTextController.text = '123456';
    controller
      ..captchaKey = 'synthetic'
      ..smsSendTimestamp = DateTime.now().millisecondsSinceEpoch;
    final request = controller.loginBySmsCode();
    await _flush(tester);
    adapter.webKey(0);
    await _flush(tester);
    expect(adapter.pending, hasLength(2));
    controller.dispose();
    adapter.json(1, {
      'code': 0,
      'data': {
        'token_info': <String, dynamic>{},
        'cookie_info': {'cookies': <Object>[]},
      },
    });
    await _flush(tester);
    await request;
    expect(controller.savedAccounts, 0);
  });

  testWidgets('密码登录从同一接口重新申请，重提时使用新令牌和验证结果', (tester) async {
    await _mount(tester);
    controller
      ..usernameTextController.text = 'fixture'
      ..passwordTextController.text = 'fixture'
      ..unavailableCaptcha = 'first-gt';
    final request = controller.loginByPassword();
    await _flush(tester);
    adapter.webKey(0);
    await _flush(tester);
    adapter.passwordChallenge(1, 'first');
    await _flush(tester);

    expect(adapter.requests[2].uri.toString(), Api.getWebKey);
    adapter.webKey(2);
    await _flush(tester);
    expect(adapter.requests[3].uri.toString(), Api.loginByPwdApi);
    expect(adapter.requests[3].data, isNot(contains('recaptcha_token')));
    adapter.passwordChallenge(3, 'fresh');
    await _flush(tester);
    adapter.webKey(4);
    await _flush(tester);
    expect(
      adapter.requests[5].data,
      containsPair('recaptcha_token', 'fresh-token'),
    );
    expect(
      adapter.requests[5].data,
      containsPair('gee_challenge', 'verified-challenge'),
    );

    adapter.passwordChallenge(5, 'rejected');
    await _flush(tester);
    await request;
    expect(adapter.requests, hasLength(6));
    final dismissal = SmartDialog.dismiss(status: SmartStatus.allToast);
    await tester.pumpAndSettle();
    await dismissal;
  });

  testWidgets('安全中心短信刷新极验后提交新 challenge，发送成功后冷却', (tester) async {
    addTearDown(Get.reset);
    ThemeUtils.themeMode = ThemeMode.light;
    ThemeUtils.lightTheme = ThemeData.light();
    await tester.pumpWidget(
      GetMaterialApp(
        builder: FlutterSmartDialog.init(),
        home: const SizedBox(),
      ),
    );
    controller
      ..usernameTextController.text = 'fixture'
      ..passwordTextController.text = 'fixture'
      ..unavailableCaptcha = 'first-gt';
    final request = controller.loginByPassword();
    await _flush(tester);
    adapter.webKey(0);
    await _flush(tester);
    adapter.json(1, {
      'code': 0,
      'data': {
        'status': 2,
        'message': '需要验证手机号',
        'url': 'https://passport.bilibili.com/?tmp_token=fixture&request_id=fixture&source=fixture',
      },
    });
    await _flush(tester);
    adapter.json(2, {
      'code': 0,
      'data': {
        'account_info': {'tel_verify': true},
      },
    });
    await _flush(tester);
    await request;
    await tester.pump(const Duration(milliseconds: 300));
    final sendButton = find.widgetWithText(TextButton, '发送验证码');
    await tester.tap(sendButton);
    await _flush(tester);
    expect(adapter.requests[3].uri.toString(), Api.preCapture);
    adapter.smsRegistration(3, 'first');
    await _flush(tester);
    expect(adapter.requests[4].uri.toString(), Api.preCapture);
    adapter.smsRegistration(4, 'fresh');
    await _flush(tester);
    expect(adapter.requests[5].uri.toString(), Api.safeCenterSmsCode);
    expect(
      adapter.requests[5].data,
      containsPair('recaptcha_token', 'fresh-token'),
    );
    expect(
      adapter.requests[5].data,
      containsPair('gee_challenge', 'verified-challenge'),
    );
    expect(tester.widget<TextButton>(sendButton).onPressed, isNull);
    adapter.json(5, {
      'code': 0,
      'data': {'captcha_key': 'fixture'},
    });
    await _flush(tester);

    final coolingButton = find.widgetWithText(TextButton, '等待60秒');
    expect(tester.widget<TextButton>(coolingButton).onPressed, isNull);
    await tester.tap(coolingButton);
    await tester.pump(const Duration(seconds: 59));
    expect(find.text('等待1秒'), findsOneWidget);
    expect(adapter.requests, hasLength(6));
    await tester.pump(const Duration(seconds: 1));

    await tester.tap(sendButton);
    await _flush(tester);
    expect(adapter.requests[6].uri.toString(), Api.preCapture);
    adapter.smsRegistration(6, 'retry');
    await _flush(tester);
    expect(adapter.requests[7].uri.toString(), Api.safeCenterSmsCode);
    adapter.json(7, {'code': -1, 'message': '模拟发送失败'});
    await _flush(tester);
    expect(tester.widget<TextButton>(sendButton).onPressed, isNotNull);

    await tester.tap(sendButton);
    await _flush(tester);
    adapter.smsRegistration(8, 'success');
    await _flush(tester);
    adapter.json(9, {
      'code': 0,
      'data': {'captcha_key': 'retry-fixture'},
    });
    await _flush(tester);
    expect(coolingButton, findsOneWidget);
    Get.back<void>();
    final dismissal = SmartDialog.dismiss(status: SmartStatus.allToast);
    await tester.pumpAndSettle();
    await dismissal;
  });

  testWidgets('获取短信验证码后修改号码不会沿用旧验证码', (tester) async {
    await _mount(tester);
    controller.telTextController.text = '10000000000';
    final sending = controller.sendSmsCode();
    await _flush(tester);
    adapter.json(0, {
      'code': 0,
      'data': {'captcha_key': 'original'},
    });
    await _flush(tester);
    await sending;

    controller.telTextController.text = '20000000000';
    controller.smsCodeTextController.text = '123456';
    await controller.loginBySmsCode();
    await _flush(tester);

    expect(adapter.pending, hasLength(1));
    expect(controller.savedAccounts, 0);
    controller.dispose();
    final dismissal = SmartDialog.dismiss(status: SmartStatus.allToast);
    await tester.pumpAndSettle();
    await dismissal;
  });

  testWidgets('二维码申请失败显示错误并允许重新申请', (tester) async {
    final first = controller.refreshQRCode();
    await _flush(tester);
    adapter.json(0, {'code': -1, 'message': '模拟失败'});
    await _flush(tester);
    await first;
    expect(controller.codeInfo.value, isA<Error>());
    final retry = controller.refreshQRCode();
    await _flush(tester);
    adapter.qr(1, 'retry');
    await _flush(tester);
    await retry;
    expect(controller.codeInfo.value.data.authCode, 'retry');
    controller.dispose();
  });

  testWidgets('二维码刷新后旧响应不能覆盖新二维码', (tester) async {
    final first = controller.refreshQRCode();
    await _flush(tester);
    final second = controller.refreshQRCode();
    await _flush(tester);
    adapter.qr(1, 'new');
    await _flush(tester);
    adapter.qr(0, 'old');
    await _flush(tester);
    await Future.wait([first, second]);
    expect(controller.codeInfo.value.data.authCode, 'new');
    controller.dispose();
  });

  testWidgets('离开扫码标签后迟到的成功轮询不会保存账号', (tester) async {
    controller.tabController.index = 2;
    await _flush(tester);
    adapter.qr(0, 'first');
    await _flush(tester);
    await tester.pump(const Duration(seconds: 1));
    await _flush(tester);
    expect(adapter.pending, hasLength(2));
    controller.tabController.index = 0;
    adapter.json(1, {
      'code': 0,
      'data': {
        'cookie_info': {'cookies': <Object>[]},
      },
    });
    await _flush(tester);
    expect(controller.savedAccounts, 0);
    expect(controller.qrCodeTimer!.isActive, isFalse);
    await tester.pump(const Duration(seconds: 5));
    expect(adapter.pending, hasLength(2));
  });

  testWidgets('关闭控制器后二维码申请不创建定时器', (tester) async {
    final request = controller.refreshQRCode();
    await _flush(tester);
    controller.dispose();
    adapter.qr(0, 'late');
    await _flush(tester);
    await request;
    expect(controller.qrCodeTimer, isNull);
  });

  testWidgets('轮询异常停止请求，避免持续重试', (tester) async {
    controller.tabController.index = 2;
    await _flush(tester);
    adapter.qr(0, 'first');
    await _flush(tester);
    await tester.pump(const Duration(seconds: 1));
    await _flush(tester);
    adapter.json(1, {'message': '模拟网络错误'});
    await _flush(tester);
    expect(controller.qrCodeTimer!.isActive, isFalse);
    expect(controller.qrCodeLeftTime.value, 0);
    await tester.pump(const Duration(seconds: 10));
    expect(adapter.pending, hasLength(2));
  });

  testWidgets('短信双击及冷却期调用只发送一次并在倒计时结束释放', (tester) async {
    await _mount(tester);
    controller.telTextController.text = '10000000000';
    final request = controller.sendSmsCode();
    await controller.sendSmsCode();
    await _flush(tester);
    expect(adapter.pending, hasLength(1));
    adapter.json(0, {
      'code': 0,
      'data': {'recaptcha_url': '', 'captcha_key': 'synthetic'},
    });
    await _flush(tester);
    await request;
    expect(controller.smsSending.value, isFalse);
    expect(controller.smsSendCooldown.value, 60);
    await controller.sendSmsCode();
    expect(adapter.pending, hasLength(1));
    await tester.pump(const Duration(seconds: 60));
    expect(controller.smsSendCooldown.value, 0);
    expect(controller.smsSendCooldownTimer!.isActive, isFalse);
  });

  testWidgets('极验等待期间保持短信防重锁，成功后继续发送', (tester) async {
    await _mount(tester);
    controller.telTextController.text = '10000000000';
    controller.captcha = Completer<void>();
    final request = controller.sendSmsCode();
    await _flush(tester);
    adapter.json(0, {
      'code': -105,
      'data': {
        'recaptcha_url': 'https://example.test/?recaptcha_token=fake&gee_gt=fake&gee_challenge=fake',
      },
    });
    await _flush(tester);
    expect(controller.smsSending.value, isTrue);
    await controller.sendSmsCode();
    expect(adapter.pending, hasLength(1));
    controller.captcha!.complete();
    await _flush(tester);
    expect(adapter.pending, hasLength(2));
    adapter.json(1, {
      'code': 0,
      'data': {'recaptcha_url': '', 'captcha_key': 'synthetic'},
    });
    await _flush(tester);
    await request;
    expect(controller.smsSending.value, isFalse);
    expect(controller.smsSendCooldown.value, 60);
    controller.dispose();
    await tester.pump(const Duration(seconds: 4));
  });

  testWidgets('短信响应缺少凭据时不启动冷却并允许重试', (tester) async {
    await _mount(tester);
    controller.telTextController.text = '10000000000';
    final failed = controller.sendSmsCode();
    await _flush(tester);
    adapter.json(0, {
      'code': 0,
      'data': {'recaptcha_url': ''},
    });
    await _flush(tester);
    await failed;
    expect(controller.smsSending.value, isFalse);
    expect(controller.smsSendCooldown.value, 0);
    expect(controller.captchaKey, isEmpty);
    expect(controller.smsSendCooldownTimer, isNull);

    final retry = controller.sendSmsCode();
    await _flush(tester);
    expect(adapter.pending, hasLength(2));
    adapter.json(1, {
      'code': 0,
      'data': {'recaptcha_url': '', 'captcha_key': 'retry'},
    });
    await _flush(tester);
    await retry;
    expect(controller.captchaKey, 'retry');
    expect(controller.smsSendCooldown.value, 60);
    controller.dispose();
    final dismissal = SmartDialog.dismiss(status: SmartStatus.allToast);
    await tester.pumpAndSettle();
    await dismissal;
  });

  testWidgets('关闭控制器后短信迟到响应不启动倒计时', (tester) async {
    controller.telTextController.text = '10000000000';
    final request = controller.sendSmsCode();
    await _flush(tester);
    controller.dispose();
    adapter.json(0, {
      'code': 0,
      'data': {'recaptcha_url': '', 'captcha_key': 'synthetic'},
    });
    await _flush(tester);
    await request;
    expect(controller.smsSendCooldownTimer, isNull);
    expect(controller.smsSendCooldown.value, 0);
  });
}

Future<void> _flush(WidgetTester tester) async {
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 1));
  }
}

Future<void> _mount(WidgetTester tester) => tester.pumpWidget(
  MaterialApp(builder: FlutterSmartDialog.init(), home: const SizedBox()),
);

class _Controller extends LoginPageController {
  int savedAccounts = 0;
  Completer<void>? captcha;
  String? unavailableCaptcha;

  @override
  Future<void> setAccount(Map tokenInfo, List cookieInfo) async {
    savedAccounts++;
  }

  @override
  Future<void> getCaptcha(
    String gt,
    String challenge,
    FutureOr<void> Function() onSuccess, {
    required CaptchaDataModel target,
    required String source,
    VoidCallback? onUnknownSite,
  }) async {
    if (gt == unavailableCaptcha) {
      onUnknownSite?.call();
      return;
    }
    if (captcha case final pending?) await pending.future;
    target
      ..geetest = GeetestData(gt: gt, challenge: 'verified-challenge')
      ..seccode = 'verified-seccode'
      ..validate = 'verified-result';
    await onSuccess();
  }
}

class _Adapter extends ControlledHttpAdapter {
  void webKey(int index) => json(index, {
    'code': 0,
    'data': {
      'hash': 'fixture',
      'key': r'''-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsKp7BlzBqHjItsLoDk3O
oTObb150+8f/ofV2B/ltmsbxIRDBBcq1vQPD9fCvh5+nhXG+v09RMBJHflAlDqxF
6mH3dLYMcxLynahOHijj+LxYfiuymAaiX++UdV88mbFRDd5wkxNkz06525GjhvZt
lWyViYnFj0J/x30OLupfYDZ/dPKL8TVy0ez36hyt/YZMviPtAMiXJYIIeOCsCmqa
4DtX8qJ3JVE6XXfAS+DSYx9TxEylk3O+ctkjP2Pd2Q8uoCyGkeBL+89Aut5wkfB6
NAj0muc73KLXjpD7vYYDsgbMp37hz9TdCn3TxrXB/n9yz8hgJga/t9u9qcSGsqj+
SQIDAQAB
-----END PUBLIC KEY-----
''',
    },
  });

  void passwordChallenge(int index, String name) => json(index, {
    'code': -105,
    'data': {
      'url':
          'https://passport.bilibili.com/?recaptcha_token=$name-token'
          '&gee_gt=$name-gt&gee_challenge=$name-challenge',
    },
  });

  void smsRegistration(int index, String name) => json(index, {
    'code': 0,
    'data': {
      'recaptcha_token': '$name-token',
      'gee_gt': '$name-gt',
      'gee_challenge': '$name-challenge',
    },
  });

  void qr(int index, String code) => json(index, {
    'code': 0,
    'data': {'auth_code': code, 'url': 'https://example.test/$code'},
  });
}
