import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/route_aware_mixin.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/pages/webview/menu_type.dart';
import 'package:pili_aurora_next/pages/webview/view.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import '../../support/memory_box.dart';

class _Controller extends PlatformInAppWebViewController {
  _Controller()
    : super.implementation(
        const PlatformInAppWebViewControllerCreationParams(id: 'fixture'),
      );

  final calls = <String>[];
  final handlers = <String, JavaScriptHandlerCallback>{};
  String? fail;
  String? url = 'https://example.test/page';
  bool back = false;
  Completer<WebUri?>? pendingUrl;
  Completer<bool>? pendingBack;
  Completer<void>? pendingClear;

  void record(String call) {
    calls.add(call);
    if (fail == call) throw PlatformException(code: 'private-token');
  }

  @override
  void addJavaScriptHandler({
    required String handlerName,
    required JavaScriptHandlerCallback callback,
  }) => handlers[handlerName] = callback;

  @override
  Future<void> reload() async => record('reload');

  @override
  Future<WebUri?> getUrl() async {
    record('getUrl');
    return pendingUrl == null
        ? (url == null ? null : WebUri(url!))
        : await pendingUrl!.future;
  }

  @override
  Future<bool> canGoBack() async {
    record('canGoBack');
    return await (pendingBack?.future ?? Future.value(back));
  }

  @override
  Future<void> goBack() async => record('goBack');

  @override
  Future<void> clearAllCache({bool includeDiskFiles = true}) async {
    record('clearAllCache');
    await pendingClear?.future;
  }

  @override
  Future<void> clearHistory() async => record('clearHistory');

  @override
  Future<dynamic> evaluateJavascript({
    required String source,
    ContentWorld? contentWorld,
  }) async => record('evaluateJavascript');
}

class _View extends PlatformInAppWebViewWidget {
  _View(super.params) : super.implementation();

  final native = _Controller();
  late final controller = InAppWebViewController.fromPlatform(platform: native);
  bool created = false;

  @override
  Widget build(BuildContext context) {
    if (!created) {
      created = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        params.onWebViewCreated?.call(controller);
      });
    }
    return const SizedBox();
  }

  @override
  T controllerFromPlatform<T>(PlatformInAppWebViewController controller) =>
      InAppWebViewController.fromPlatform(platform: controller) as T;

  @override
  void dispose() {}
}

class _Cookies extends PlatformCookieManager {
  _Cookies()
    : super.implementation(const PlatformCookieManagerCreationParams());

  final sessions = <String>[];
  bool accepted = true;

  @override
  Future<bool> setCookie({
    required WebUri url,
    required String name,
    required String value,
    String path = '/',
    String? domain,
    int? expiresDate,
    int? maxAge,
    bool? isSecure,
    bool? isHttpOnly,
    HTTPCookieSameSitePolicy? sameSite,
    PlatformInAppWebViewController? iosBelow11WebViewController,
    PlatformInAppWebViewController? webViewController,
  }) async {
    expect(url.toString(), 'https://www.bilibili.com/');
    expect(domain, '.bilibili.com');
    expect(path, '/');
    if (name == 'SESSDATA') {
      expect(isHttpOnly, isTrue);
      expect(isSecure, isTrue);
      sessions.add(value);
    }
    return accepted;
  }
}

class _Platform extends InAppWebViewPlatform {
  final cache = _Controller();
  final cookies = _Cookies();
  late _View view;

  @override
  PlatformCookieManager createPlatformCookieManager(
    PlatformCookieManagerCreationParams params,
  ) => cookies;

  @override
  PlatformInAppWebViewWidget createPlatformInAppWebViewWidget(
    PlatformInAppWebViewWidgetCreationParams params,
  ) => view = _View(params);

  @override
  PlatformInAppWebViewController createPlatformInAppWebViewControllerStatic() =>
      cache;
}

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  final platform = _Platform();
  const launcher = MethodChannel('plugins.flutter.io/url_launcher');
  const lotteryUrl =
      'https://www.bilibili.com/h5/lottery/result?business_id=1270023556023975969&business_type=1';
  final copied = <String>[];
  final launched = <String>[];
  setUpAll(() {
    InAppWebViewPlatform.instance = platform;
    GStorage.localCache = MemoryBox<dynamic>();
  });
  setUp(() {
    platform.cookies
      ..accepted = true
      ..sessions.clear();
    copied.clear();
    launched.clear();
    platform.cache
      ..calls.clear()
      ..fail = null
      ..pendingClear = null;
    binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied.add((call.arguments as Map)['text'] as String);
        }
        return null;
      },
    );
    binding.defaultBinaryMessenger.setMockMethodCallHandler(launcher, (
      call,
    ) async {
      if (call.method != 'launch') return false;
      launched.add((call.arguments as Map)['url'] as String);
      return true;
    });
  });
  tearDown(() {
    binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      null,
    );
    binding.defaultBinaryMessenger.setMockMethodCallHandler(launcher, null);
    Get.reset();
  });

  Future<void> mount(
    WidgetTester tester, {
    String? initialUrl = 'https://example.test/page',
  }) async {
    await tester.pumpWidget(
      GetMaterialApp(
        initialRoute: Uri(
          path: '/webview',
          queryParameters: initialUrl == null ? null : {'url': initialUrl},
        ).toString(),
        navigatorObservers: [routeObserver, FlutterSmartDialog.observer],
        builder: FlutterSmartDialog.init(),
        getPages: [
          GetPage(name: '/webview', page: () => const WebviewPage()),
          GetPage(
            name: '/other',
            page: () => const Scaffold(body: Text('其他页面')),
          ),
        ],
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> choose(WidgetTester tester, WebviewMenuItem item) async {
    tester
        .widget<PopupMenuButton<WebviewMenuItem>>(
          find.byType(PopupMenuButton<WebviewMenuItem>),
        )
        .onSelected!(item);
    await tester.pumpAndSettle();
  }

  Future<void> clearToasts(WidgetTester tester) async {
    final dismissed = SmartDialog.dismiss(status: SmartStatus.allToast);
    await tester.pumpAndSettle();
    await dismissed;
  }

  Future<void> finish(WidgetTester tester) async {
    await clearToasts(tester);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  }

  const toy = 'https://www.bilibili.com/toy/Example/index.html?open_mode=1';
  testWidgets('Toy 同步主账号后再加载，换凭据重建且不劫持 iframe 和页面自身导航', (tester) async {
    final previous = Accounts.main;
    addTearDown(() => Accounts.accountMode[AccountType.main.index] = previous);
    LoginAccount login(String value) => LoginAccount(
      BiliCookieJar.fromJson({'DedeUserID': '42', 'SESSDATA': value}),
      null,
      null,
    );
    Accounts.accountMode[AccountType.main.index] = login('fixture1');
    platform.cookies.accepted = false;
    await mount(tester, initialUrl: toy);
    expect(find.byType(InAppWebView), findsNothing);
    platform.cookies.accepted = true;
    await tester.tap(find.text('网页初始化失败，点击重试'));
    await tester.pumpAndSettle();
    final view = platform.view;
    expect(platform.cookies.sessions, ['fixture1', 'fixture1']);
    expect(view.params.initialUrlRequest!.url.toString(), toy);
    expect(view.params.initialSettings!.cacheEnabled, isTrue);
    expect(platform.cache.calls, isEmpty);
    expect(view.params.initialSettings!.userAgent, isEmpty);
    expect(view.params.initialSettings!.algorithmicDarkeningAllowed, isFalse);
    expect(view.params.initialSettings!.forceDark, ForceDark.OFF);
    expect(view.native.handlers, isEmpty);
    for (final (url, top) in [
      (toy, true),
      ('https://www.bilibilitoy.com/toy/Example/index.html', false),
      ('https://www.bilibili.com/video/av42', false),
    ]) {
      expect(
        await view.params.shouldOverrideUrlLoading!(
          view.controller,
          NavigationAction(
            request: URLRequest(url: WebUri(url)),
            isForMainFrame: top,
          ),
        ),
        NavigationActionPolicy.ALLOW,
      );
    }
    view.native.back = true;
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(view.native.calls, ['canGoBack', 'goBack']);
    Accounts.replaceCredentials(login('fixture2'));
    await tester.pumpAndSettle();
    expect(platform.cookies.sessions.last, 'fixture2');
    expect(platform.view, isNot(same(view)));
    view.params.onTitleChanged!(view.controller, '旧账号');
    await tester.pump();
    expect(find.text('旧账号'), findsNothing);
    await finish(tester);
  });

  testWidgets('reload失败被消费并安全提示，失败后允许重试', (tester) async {
    await mount(tester);
    platform.view.native.fail = 'reload';
    await choose(tester, WebviewMenuItem.refresh);
    expect(find.text('网页操作失败，请重试'), findsOneWidget);
    expect(find.textContaining('private-token'), findsNothing);
    await clearToasts(tester);
    platform.view.native.fail = null;
    await choose(tester, WebviewMenuItem.refresh);
    expect(platform.view.native.calls, ['reload', 'reload']);
    await finish(tester);
  });

  testWidgets('查询链接期间互斥其他菜单，成功复制确认后才提示', (tester) async {
    await mount(tester);
    final controller = platform.view.native..pendingUrl = Completer<WebUri?>();
    await choose(tester, WebviewMenuItem.copy);
    await choose(tester, WebviewMenuItem.goBack);
    expect(controller.calls, ['getUrl']);
    expect(copied, isEmpty);
    controller.pendingUrl!.complete(WebUri('https://example.test/confirmed'));
    await tester.pumpAndSettle();
    expect(copied, ['https://example.test/confirmed']);
    expect(find.text('已复制'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('空链接与getUrl失败不冒充复制成功，也不泄露原生错误', (tester) async {
    await mount(tester);
    platform.view.native.url = null;
    await choose(tester, WebviewMenuItem.copy);
    expect(find.text('暂无可用的网页链接'), findsOneWidget);
    await clearToasts(tester);
    platform.view.native.fail = 'getUrl';
    await choose(tester, WebviewMenuItem.copy);
    expect(find.text('链接复制失败，请重试'), findsOneWidget);
    expect(copied, isEmpty);
    expect(find.textContaining('private-token'), findsNothing);
    await finish(tester);
  });

  testWidgets('同一个原生 WebView 的不同 Dart 包装允许抽奖页首跳', (tester) async {
    await mount(tester, initialUrl: lotteryUrl);
    final view = platform.view;
    final callbackController = InAppWebViewController.fromPlatform(
      platform: view.native,
    );
    expect(identical(callbackController, view.controller), isFalse);
    final action = NavigationAction(
      request: URLRequest(url: WebUri(lotteryUrl)),
      isForMainFrame: true,
    );
    expect(
      await view.params.shouldOverrideUrlLoading!(callbackController, action),
      NavigationActionPolicy.ALLOW,
    );
    view.params.onTitleChanged!(callbackController, '抽奖详情');
    await tester.pump();
    expect(find.text('抽奖详情'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('空白 WebView 的浏览器菜单打开原始抽奖链接', (tester) async {
    await mount(tester, initialUrl: lotteryUrl);
    platform.view.native.url = 'about:blank';
    await choose(tester, WebviewMenuItem.openInBrowser);
    expect(launched, [lotteryUrl]);
    await finish(tester);
  });

  testWidgets('浏览器菜单优先使用当前网页地址', (tester) async {
    await mount(tester, initialUrl: lotteryUrl);
    platform.view.native.url = 'https://example.test/redirected?next=1#details';
    await choose(tester, WebviewMenuItem.openInBrowser);
    expect(launched, ['https://example.test/redirected?next=1#details']);
    await finish(tester);
  });

  testWidgets('没有可用网页地址时不启动外部应用', (tester) async {
    await mount(tester, initialUrl: null);
    platform.view.native.url = 'about:blank';
    await choose(tester, WebviewMenuItem.openInBrowser);
    expect(launched, isEmpty);
    expect(find.text('暂无可用的网页链接'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('缓存和历史均完成才提示清理成功，任一步失败允许重试', (tester) async {
    await mount(tester);
    final controller = platform.view.native;
    platform.cache.fail = 'clearAllCache';
    await choose(tester, WebviewMenuItem.clearCache);
    expect(controller.calls, isEmpty);
    expect(find.text('缓存或浏览历史清理失败，请重试'), findsOneWidget);
    await clearToasts(tester);
    platform.cache.fail = null;
    controller.fail = 'clearHistory';
    await choose(tester, WebviewMenuItem.clearCache);
    expect(find.text('已清理'), findsNothing);
    expect(find.textContaining('private-token'), findsNothing);
    await clearToasts(tester);
    controller.fail = null;
    await choose(tester, WebviewMenuItem.clearCache);
    expect(find.text('已清理'), findsOneWidget);
    await finish(tester);
  });

  for (final action in [
    WebviewMenuItem.copy,
    WebviewMenuItem.openInBrowser,
    WebviewMenuItem.goBack,
  ]) {
    testWidgets('${action.name}查询离页后回包不能触发后续副作用', (tester) async {
      await mount(tester);
      final controller = platform.view.native
        ..pendingUrl = Completer<WebUri?>()
        ..pendingBack = Completer<bool>();
      await choose(tester, action);
      Get.toNamed('/other');
      await tester.pumpAndSettle();
      if (action == WebviewMenuItem.goBack) {
        controller.pendingBack!.complete(false);
      } else {
        controller.pendingUrl!.complete(WebUri('https://example.test/late'));
      }
      await tester.pumpAndSettle();
      expect(find.text('其他页面'), findsOneWidget);
      expect(copied, isEmpty);
      expect(launched, isEmpty);
      expect(controller.calls, [
        action == WebviewMenuItem.goBack ? 'canGoBack' : 'getUrl',
      ]);
      await finish(tester);
    });
  }

  testWidgets('缓存清理离页后不再清历史或显示成功', (tester) async {
    await mount(tester);
    platform.cache.pendingClear = Completer<void>();
    await choose(tester, WebviewMenuItem.clearCache);
    Get.toNamed('/other');
    await tester.pumpAndSettle();
    platform.cache.pendingClear!.complete();
    await tester.pumpAndSettle();
    expect(platform.view.native.calls, isEmpty);
    expect(find.text('已清理'), findsNothing);
    await finish(tester);
  });

  testWidgets('新加载不等待旧链接查询，旧结果不复制也不解除新操作的锁', (tester) async {
    await mount(tester);
    final view = platform.view;
    final oldUrl = Completer<WebUri?>();
    view.native.pendingUrl = oldUrl;
    await choose(tester, WebviewMenuItem.copy);
    view.params.onLoadStart!(
      view.controllerFromPlatform<InAppWebViewController>(view.native),
      WebUri('https://example.test/new'),
    );
    final newUrl = Completer<WebUri?>();
    view.native.pendingUrl = newUrl;
    await choose(tester, WebviewMenuItem.copy);
    oldUrl.complete(WebUri('https://example.test/old'));
    await tester.pumpAndSettle();
    await choose(tester, WebviewMenuItem.goBack);
    expect(view.native.calls, ['getUrl', 'getUrl']);
    expect(copied, isEmpty);
    newUrl.complete(WebUri('https://example.test/new'));
    await tester.pumpAndSettle();
    expect(copied, ['https://example.test/new']);
    await finish(tester);
  });

  testWidgets('原生返回命令失败被消费并允许重试', (tester) async {
    await mount(tester);
    final controller = platform.view.native
      ..back = true
      ..fail = 'goBack';
    await choose(tester, WebviewMenuItem.goBack);
    expect(find.text('网页返回失败，请重试'), findsOneWidget);
    expect(find.textContaining('private-token'), findsNothing);
    await clearToasts(tester);
    controller.fail = null;
    await choose(tester, WebviewMenuItem.goBack);
    expect(controller.calls, ['canGoBack', 'goBack', 'canGoBack', 'goBack']);
    await finish(tester);
  });

  testWidgets('旧WebView关闭事件不能关闭替换实例或新页面', (tester) async {
    await mount(tester);
    final view = platform.view;
    final replacement = InAppWebViewController.fromPlatform(
      platform: _Controller(),
    );
    view.params.onWebViewCreated!(replacement);
    view.params.onCloseWindow!(view.controller);
    await tester.pumpAndSettle();
    expect(find.byType(WebviewPage), findsOneWidget);
    Get.toNamed('/other');
    await tester.pumpAndSettle();
    view.params.onCloseWindow!(replacement);
    await tester.pumpAndSettle();
    expect(find.text('其他页面'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('网页脚本失败和无效oid由页面消费，不触发视频导航', (tester) async {
    await mount(tester);
    final view = platform.view;
    view.native.fail = 'evaluateJavascript';
    view.params.onLoadStop!(
      view.controller,
      WebUri('https://www.bilibili.com/h5/note-app'),
    );
    await tester.pumpAndSettle();
    view.native
      ..fail = null
      ..url = 'https://www.bilibili.com/h5/note-app?oid=invalid';
    await view.native.handlers['infoBarClicked']!([]);
    view.native.fail = 'getUrl';
    await view.native.handlers['infoBarClicked']!([]);
    expect(find.byType(WebviewPage), findsOneWidget);
    expect(find.textContaining('private-token'), findsNothing);
    await finish(tester);
  });
}
