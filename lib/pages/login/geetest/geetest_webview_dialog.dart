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
  const GeetestWebviewDialog(this.gt, this.challenge, {super.key});

  final String gt;
  final String challenge;

  @override
  State<GeetestWebviewDialog> createState() => _GeetestWebviewDialogState();

  static Future<Map<String, dynamic>?> geetest(String gt, String challenge) {
    return showDialog<Map<String, dynamic>>(
      context: Get.context!,
      builder: (context) => GeetestWebviewDialog(gt, challenge),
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

  void _finish([Map<String, dynamic>? data]) {
    if (!mounted || _finished || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    _finished = true;
    _timeout?.cancel();
    Navigator.of(context).pop(data);
  }

  void _showFailure(
    String stage, {
    String? code,
    String message = '人机验证加载失败，请关闭后重试。',
  }) {
    if (!mounted || _finished || _failure != null) return;
    _timeout?.cancel();
    logger
        .scoped('geetest')
        .w('人机验证失败 ($stage${code == null ? '' : '/$code'})');
    setState(() => _failure = message);
  }

  String _buildHtml() {
    final captcha = jsonEncode({
      'gt': widget.gt,
      'challenge': widget.challenge,
    }).replaceAll('<', r'\u003c');
    // 由极验加载器按服务端配置选择验证组件与资源版本。
    return '''
<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body><script>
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

function initialize() {
  try {
    initGeetest({
      ...$captcha,
      offline: false,
      new_captcha: true,
      product: 'bind',
      width: '100%',
      https: true,
      api_server_v3: ['api.geetest.com', 'api.geevisit.com'],
      onError: error => fail('sdk_init', error),
    }, captcha => {
      captcha.onError(error => fail('challenge', error));
      captcha.onSuccess(() => report('success', captcha.getValidate()));
      captcha.onClose(() => report('close'));
      captcha.onReady(() => {
        captcha.verify();
        report('ready');
      });
    });
  } catch (error) {
    fail('sdk_init', error);
  }
}

function loadSdk(host, onError) {
  const script = document.createElement('script');
  script.src = 'https://' + host + '/static/js/gt.0.5.0.js';
  script.onload = initialize;
  script.onerror = onError;
  document.head.appendChild(script);
}

loadSdk('static.geetest.com', () =>
  loadSdk('static.geevisit.com', () => fail('sdk_load')));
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
            _finish({
              'geetest_challenge': challenge,
              'geetest_validate': validate,
              'geetest_seccode': seccode,
            });
            return;
          }
          _showFailure('invalid_result');
        },
      )
      ..addJavaScriptHandler(
        handlerName: 'error',
        callback: (args) {
          final stage = switch (args.firstOrNull) {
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
