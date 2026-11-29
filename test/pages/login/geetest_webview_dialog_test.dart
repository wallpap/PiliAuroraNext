import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/pages/login/geetest/geetest_webview_dialog.dart';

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

  testWidgets('极验页面在回调注册后加载并传回完整验证结果', (tester) async {
    Map<String, dynamic>? result;
    await open(tester, (data) => result = data);

    final controller = platform.controller;
    expect(controller.handlersOnLoad, {'ready', 'success', 'error', 'close'});
    expect(controller.loadedHtml, contains('initGeetest('));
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
