import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/http/api.dart';
import 'package:pili_aurora_next/http/init.dart';
import 'package:pili_aurora_next/pages/login/controller.dart';
import 'package:pili_aurora_next/pages/login/geetest/geetest_webview_dialog.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../../support/controlled_http_adapter.dart';
import '../../support/memory_box.dart';

void main() {
  final platform = _WebViewPlatform();

  setUpAll(() => InAppWebViewPlatform.instance = platform);
  tearDown(Get.reset);

  Future<void> open(
    WidgetTester tester,
    void Function(Map<String, dynamic>?) onResult,
  ) async {
    await tester.pumpWidget(
      GetMaterialApp(
        home: TextButton(
          onPressed: () async {
            onResult(await GeetestWebviewDialog.geetest('gt', 'challenge'));
          },
          child: const Text('发送验证码'),
        ),
      ),
    );
    await tester.tap(find.text('发送验证码'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
  }

  testWidgets('验证码组件报错时保留可关闭的错误提示', (tester) async {
    var completed = false;
    await open(tester, (_) => completed = true);

    final handlers = platform.controller.handlers;
    handlers['error']!(['sdk_load']);
    await tester.pumpAndSettle();
    handlers['close']!([]);
    await tester.pumpAndSettle();

    expect(find.text('人机验证加载失败，请关闭后重试。'), findsOneWidget);
    expect(completed, isFalse);
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(completed, isTrue);
  });

  testWidgets('极验站点不可用且没有备用申请时保留错误提示', (tester) async {
    var completed = false;
    await open(tester, (_) => completed = true);

    final handlers = platform.controller.handlers;
    handlers['error']!(['challenge', 'error_34']);
    handlers['close']!([]);
    await tester.pumpAndSettle();

    expect(find.text('当前人机验证不可用，请关闭后重试或使用扫码登录。'), findsOneWidget);
    expect(completed, isFalse);
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(completed, isTrue);
  });

  testWidgets('极验页面在回调注册后加载并传回完整验证结果', (tester) async {
    Map<String, dynamic>? result;
    await open(tester, (data) => result = data);

    final controller = platform.controller;
    expect(controller.handlersOnLoad, {'ready', 'success', 'error', 'close'});
    expect(controller.loadedHtml, contains('/gettype.php'));
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    controller.handlers['ready']!([]);
    await tester.pump();
    expect(find.byType(CircularProgressIndicator), findsNothing);

    final data = {
      'geetest_challenge': 'challenge',
      'geetest_seccode': 'seccode',
      'geetest_validate': 'validate',
    };
    controller.handlers['success']!([data]);
    await tester.pumpAndSettle();
    expect(result, data);
  });

  testWidgets('验证码加载超时时显示反馈', (tester) async {
    var completed = false;
    await open(tester, (_) => completed = true);
    await tester.pump(const Duration(seconds: 45));
    await tester.pumpAndSettle();

    expect(find.text('人机验证超时，请关闭后重试。'), findsOneWidget);
    expect(completed, isFalse);
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(completed, isTrue);
  });

  testWidgets('短信极验返回 error_34 时重新申请并使用同一次申请的令牌发送', (
    tester,
  ) async {
    Future<void> flushRequests() async {
      for (var i = 0; i < 12; i++) {
        await tester.pump(const Duration(milliseconds: 1));
      }
    }

    GStorage.setting = MemoryBox<dynamic>();
    GStorage.localCache = MemoryBox<dynamic>();
    Request();
    final adapter = ControlledHttpAdapter();
    Request.dio.interceptors.clear();
    Request.dio.httpClientAdapter = adapter;
    addTearDown(() => Request.dio.close(force: true));
    final login = LoginPageController()..attach(const TestVSync());
    login.telTextController.text = '10000000000';
    try {
      await tester.pumpWidget(
        GetMaterialApp(
          builder: FlutterSmartDialog.init(),
          home: TextButton(
            onPressed: login.sendSmsCode,
            child: const Text('发送验证码'),
          ),
        ),
      );
      await tester.tap(find.text('发送验证码'));
      await flushRequests();
      expect(adapter.requests.single.uri.toString(), Api.appSmsCode);
      expect(adapter.requests.single.data, isNot(contains('recaptcha_token')));
      adapter.json(0, {
        'code': -105,
        'data': {
          'recaptcha_url':
              'https://passport.bilibili.com/?recaptcha_token=first-token'
              '&gee_gt=first-gt&gee_challenge=first-challenge',
        },
      });
      await flushRequests();
      await tester.pump(const Duration(milliseconds: 300));

      final first = platform.controller;
      expect(first.loadedHtml, contains('"challenge":"first-challenge"'));
      expect(first.loadedHtml, contains('/gettype.php'));
      first.handlers['error']!(['registration', 'error_34']);
      first.handlers['close']!([]);
      await flushRequests();
      expect(adapter.requests, hasLength(2));
      expect(adapter.requests[1].uri.toString(), Api.preCapture);
      expect(login.smsSending.value, isTrue);

      adapter.json(1, {
        'code': 0,
        'data': {
          'gee_gt': 'replacement-gt',
          'gee_challenge': 'replacement-challenge',
          'recaptcha_token': 'replacement-token',
        },
      });
      await flushRequests();
      final replacement = platform.controller;
      expect(replacement.loadedHtml, contains('"gt":"replacement-gt"'));
      expect(
        replacement.loadedHtml,
        contains('"challenge":"replacement-challenge"'),
      );
      first.handlers['close']!([]);
      replacement.handlers['success']!([
        {
          'geetest_challenge': 'verified-challenge',
          'geetest_validate': 'verified-result',
          'geetest_seccode': 'verified-code',
        },
      ]);
      await flushRequests();
      expect(adapter.requests, hasLength(3));
      expect(adapter.requests[2].uri.toString(), Api.appSmsCode);
      expect(
        adapter.requests[2].data,
        containsPair('recaptcha_token', 'replacement-token'),
      );
      expect(
        adapter.requests[2].data,
        containsPair('gee_challenge', 'verified-challenge'),
      );
      adapter.json(2, {
        'code': 0,
        'data': {'recaptcha_url': '', 'captcha_key': 'sms-key'},
      });
      await flushRequests();
      expect(login.captchaKey, 'sms-key');
    } finally {
      login.dispose();
      final dismissal = SmartDialog.dismiss(status: SmartStatus.allToast);
      await tester.pumpAndSettle();
      await dismissal;
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(seconds: 5));
    }
  });
}

class _WebViewPlatform extends InAppWebViewPlatform {
  late _WebViewController controller;

  @override
  PlatformInAppWebViewWidget createPlatformInAppWebViewWidget(
    PlatformInAppWebViewWidgetCreationParams params,
  ) => _WebView(params, controller = _WebViewController());
}

class _WebView extends PlatformInAppWebViewWidget {
  _WebView(super.params, this.controller) : super.implementation();

  final _WebViewController controller;
  bool _created = false;

  @override
  Widget build(BuildContext context) {
    if (!_created) {
      _created = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        params.onWebViewCreated?.call(
          InAppWebViewController.fromPlatform(platform: controller),
        );
      });
    }
    return const SizedBox.expand();
  }

  @override
  T controllerFromPlatform<T>(PlatformInAppWebViewController controller) =>
      InAppWebViewController.fromPlatform(platform: controller) as T;

  @override
  void dispose() {}
}

class _WebViewController extends PlatformInAppWebViewController {
  _WebViewController()
    : super.implementation(
        const PlatformInAppWebViewControllerCreationParams(id: 'captcha'),
      );

  final handlers = <String, JavaScriptHandlerCallback>{};
  String? loadedHtml;
  Set<String>? handlersOnLoad;

  @override
  void addJavaScriptHandler({
    required String handlerName,
    required JavaScriptHandlerCallback callback,
  }) => handlers[handlerName] = callback;

  @override
  Future<void> loadData({
    required String data,
    String mimeType = 'text/html',
    String encoding = 'utf8',
    WebUri? baseUrl,
    Uri? androidHistoryUrl,
    WebUri? historyUrl,
    Uri? iosAllowingReadAccessTo,
    WebUri? allowingReadAccessTo,
  }) async {
    loadedHtml = data;
    handlersOnLoad = handlers.keys.toSet();
  }
}
