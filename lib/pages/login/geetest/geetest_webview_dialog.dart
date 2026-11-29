import 'dart:async';
import 'dart:convert';

import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:get/get.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/webview_ready.dart';
import 'package:pili_aurora_next/services/logger.dart';
import 'package:pili_aurora_next/services/web_user_agent.dart';
import 'package:pili_aurora_next/services/webview_environment.dart';

class GeetestWebviewDialog extends StatefulWidget {
  const GeetestWebviewDialog(
    this.gt,
    this.challenge, {
    this.onUnknownSite,
    this.source,
    super.key,
  });

  final String gt;
  final String challenge;
  final VoidCallback? onUnknownSite;
  final String? source;

  @override
  State<GeetestWebviewDialog> createState() => _GeetestWebviewDialogState();

  static Future<Map<String, dynamic>?> geetest(
    String gt,
    String challenge, {
    VoidCallback? onUnknownSite,
    String? source,
  }) {
    return showDialog<Map<String, dynamic>>(
      context: Get.context!,
      builder: (context) => GeetestWebviewDialog(
        gt,
        challenge,
        onUnknownSite: onUnknownSite,
        source: source,
      ),
    );
  }
}

class _GeetestWebviewDialogState extends State<GeetestWebviewDialog> {
  Timer? _timeout;
  bool _finished = false;
  bool _loading = true;
  String? _failure;

  @override
  void initState() {
    super.initState();
    _timeout = Timer(const Duration(seconds: 45), () {
      _showFailure('timeout', message: '人机验证超时，请关闭后重试。');
    });
  }

  @override
  void dispose() {
    _timeout?.cancel();
    super.dispose();
  }

  void _close() {
    _finish();
  }

  void _finish({Map<String, dynamic>? data, VoidCallback? beforeClose}) {
    if (!mounted || _finished || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    _finished = true;
    _timeout?.cancel();
    beforeClose?.call();
    Navigator.of(context).pop(data);
  }

  void _showFailure(
    String stage, {
    String? code,
    String message = '人机验证加载失败，请关闭后重试。',
  }) {
    if (!mounted || _finished || _failure != null) return;
    _timeout?.cancel();
    final source = widget.source;
    logger
        .scoped('geetest')
        .w(
          '人机验证失败 (${source == null ? '' : '$source/'}'
          '$stage${code == null ? '' : '/$code'})',
        );
    final unknownSite =
        (stage == 'registration' || stage == 'challenge') &&
        (code == 'error_34' || code == '34');
    final retry = widget.onUnknownSite;
    if (unknownSite &&
        retry != null &&
        ModalRoute.of(context)?.isCurrent == true) {
      _finish(beforeClose: retry);
      return;
    }
    setState(() {
      _failure = unknownSite ? '当前人机验证不可用，请关闭后重试或使用扫码登录。' : message;
    });
  }

  String _buildHtml() {
    final captcha = jsonEncode({
      'gt': widget.gt,
      'challenge': widget.challenge,
    }).replaceAll('<', r'\u003c');
    // 读取极验配置的原始状态，避免加载器将无效注册转成通用组件。
    return '''
<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body><script>
const input = $captcha;
const apiHosts = ['api.geetest.com', 'api.geevisit.com'];
const staticHosts = ['static.geetest.com', 'static.geevisit.com'];

function report(name, ...args) {
  const send = () => window.flutter_inappwebview.callHandler(name, ...args);
  if (window.flutter_inappwebview?.callHandler) {
    send();
  } else {
    window.addEventListener('flutterInAppWebViewPlatformReady', send, { once: true });
  }
}

function fail(stage, error) {
  const code = typeof error === 'string' ? error : error?.error_code ?? error?.code;
  report('error', stage, code == null ? null : String(code));
}

function initialize(config, host) {
  try {
    const captcha = Geetest({
      ...config,
      ...input,
      offline: false,
      new_captcha: true,
      product: 'bind',
      width: '100%',
      https: true,
      protocol: 'https://',
      api_server: apiHosts.includes(config.api_server) ? config.api_server : host,
    });
    captcha.onError(error => fail('challenge', error));
    captcha.onSuccess(() => report('success', captcha.getValidate()));
    captcha.onClose(() => report('close'));
    captcha.onReady(() => {
      captcha.verify();
      report('ready');
    });
  } catch (error) {
    fail('sdk_init', error);
  }
}

function scriptFrom(url, onLoad, onError) {
  const script = document.createElement('script');
  script.src = url;
  script.onload = onLoad;
  script.onerror = onError;
  document.head.appendChild(script);
}

function loadComponent(config, host, index = 0) {
  const path = ['fullpage', 'slide'].includes(config.type) && config[config.type];
  if (typeof path !== 'string' || !path.startsWith('/static/js/') ||
      !path.endsWith('.js')) {
    fail('registration');
    return;
  }
  const url = new URL(path, 'https://' + staticHosts[index]);
  if (!url.pathname.startsWith('/static/js/')) {
    fail('registration');
    return;
  }
  function retry() {
    if (index + 1 < staticHosts.length) loadComponent(config, host, index + 1);
    else fail('sdk_load');
  }
  scriptFrom(url.href, () => {
    if (typeof Geetest === 'function') initialize(config, host);
    else retry();
  }, retry);
}

function getRegistration(index = 0, previousError) {
  const host = apiHosts[index];
  const callback = 'geetest_' + (Date.now() + index);
  const url = new URL('https://' + host + '/gettype.php');
  url.searchParams.set('gt', input.gt);
  url.searchParams.set('callback', callback);
  let received = false;
  function retry(error) {
    if (index + 1 < apiHosts.length) getRegistration(index + 1, error);
    else fail('registration', error ?? previousError);
  }
  window[callback] = response => {
    received = true;
    if (response?.status === 'success' && response.data) {
      loadComponent(response.data, host);
    } else if (['error_34', '34'].includes(String(response?.error_code))) {
      retry(response);
    } else {
      fail('registration', response);
    }
  };
  function finished() {
    delete window[callback];
    if (!received) retry();
  }
  scriptFrom(url.href, finished, finished);
}

getRegistration();
</script></body>
</html>
''';
  }

  Future<void> _loadWebView(InAppWebViewController controller) async {
    if (!mounted || _finished || _failure != null) return;
    // 先注册 Dart 回调，避免 WebView 从缓存加载时过早回传事件。
    controller
      ..addJavaScriptHandler(
        handlerName: 'ready',
        callback: (_) {
          if (!mounted || _finished || _failure != null || !_loading) return;
          setState(() => _loading = false);
        },
      )
      ..addJavaScriptHandler(
        handlerName: 'success',
        callback: (args) {
          if (_failure != null) return;
          if (args.firstOrNull
              case {
                'geetest_challenge': final String challenge,
                'geetest_validate': final String validate,
                'geetest_seccode': final String seccode,
              }
              when challenge.isNotEmpty &&
                  validate.isNotEmpty &&
                  seccode.isNotEmpty) {
            _finish(
              data: {
                'geetest_challenge': challenge,
                'geetest_validate': validate,
                'geetest_seccode': seccode,
              },
            );
            return;
          }
          _showFailure('invalid_result');
        },
      )
      ..addJavaScriptHandler(
        handlerName: 'error',
        callback: (args) {
          final stage = switch (args.firstOrNull) {
            'registration' => 'registration',
            'sdk_load' => 'sdk_load',
            'sdk_init' => 'sdk_init',
            _ => 'challenge',
          };
          final code = args.length > 1 ? args[1] : null;
          _showFailure(
            stage,
            code: code is String && RegExp(r'^(error_)?\d{1,6}$').hasMatch(code)
                ? code
                : null,
          );
        },
      )
      ..addJavaScriptHandler(
        handlerName: 'close',
        callback: (_) {
          if (_failure == null) _close();
        },
      );
    try {
      await controller.loadData(data: _buildHtml());
    } catch (_) {
      _showFailure('webview_load');
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_failure case final message?) {
      return AlertDialog(
        title: const Text('人机验证'),
        content: Text(message),
        actions: [TextButton(onPressed: _close, child: const Text('关闭'))],
      );
    }

    return Stack(
      children: [
        WebViewReady(
          builder: (_) => Stack(
            fit: StackFit.expand,
            children: [
              InAppWebView(
                webViewEnvironment: AppWebViewEnvironment.instance,
                initialSettings: InAppWebViewSettings(
                  clearCache: true,
                  javaScriptEnabled: true,
                  forceDark: ForceDark.OFF,
                  useHybridComposition: true,
                  algorithmicDarkeningAllowed: true,
                  useShouldOverrideUrlLoading: true,
                  userAgent: BrowserUa.mob,
                  mixedContentMode: .MIXED_CONTENT_ALWAYS_ALLOW,

                  incognito: true,
                  allowFileAccess: false,
                  allowsLinkPreview: false,
                  allowContentAccess: false,
                  useOnDownloadStart: false,
                  geolocationEnabled: false,
                  thirdPartyCookiesEnabled: false,
                  enterpriseAuthenticationAppLinkPolicyEnabled: false,
                  saveFormData: false,
                  safeBrowsingEnabled: false,
                  isFraudulentWebsiteWarningEnabled: false,
                  domStorageEnabled: false,
                  databaseEnabled: false,
                  cacheEnabled: false,
                  cacheMode: .LOAD_NO_CACHE,

                  horizontalScrollBarEnabled: false,
                  verticalScrollBarEnabled: false,
                  overScrollMode: .NEVER,

                  pageZoom: 1,
                ),
                onWebViewCreated: _loadWebView,
                onReceivedError: (_, request, _) {
                  if (request.isForMainFrame == true) {
                    _showFailure('webview_load');
                  }
                },
              ),
              if (_loading)
                const IgnorePointer(
                  child: Center(child: CircularProgressIndicator()),
                ),
            ],
          ),
        ),
        Positioned(
          left: 8,
          top: 8,
          child: IconButton(
            icon: const Icon(Icons.close),
            onPressed: _close,
            tooltip: '关闭',
          ),
        ),
      ],
    );
  }
}
