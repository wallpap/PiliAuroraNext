import 'dart:io' show Platform;

import 'package:flutter_inappwebview/flutter_inappwebview.dart' as web;
import 'package:pili_aurora_next/features/account/application/account_scope.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/services/webview_environment.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';

abstract final class WebAccountCookies {
  static Future<void> _webCookieTail = Future.value();
  static AccountScope? _syncedOwner;

  // 不同账号的原生写入串行交接，避免迟到的旧 Cookie 覆盖新登录。
  static Future<T> _queueWebCookies<T>(Future<T> Function() action) {
    final result = _webCookieTail.then((_) => action());
    // 队列可以继续；调用方仍从 result 收到原始失败。
    _webCookieTail = result.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return result;
  }

  /// 返回 false 表示切号后失效；原生拒绝或异常通过 Future 返回。
  static Future<bool> sync([Account? account]) => _sync(account: account);

  /// Android 网页首次打开时准备 Cookie，并在同一账号修订内复用成功结果。
  static Future<bool> ensureAndroidSynced() => _sync(reuse: true);

  static Future<bool> _sync({Account? account, bool reuse = false}) {
    final owner = AccountScope.capture();
    if (account != null && !identical(account, owner.account)) {
      return Future.value(false);
    }
    return _queueWebCookies(
      () => AppWebViewEnvironment.using(() async {
        if (!owner.isCurrent) return false;
        final alreadySynced = _syncedOwner?.isCurrent ?? false;
        if (reuse && alreadySynced) return true;
        _syncedOwner = null;
        final android = reuse || Platform.isAndroid;
        final webManager = web.CookieManager.instance(
          webViewEnvironment: AppWebViewEnvironment.instance,
        );
        if (android && !alreadySynced) {
          // Android 返回 false 时也可能只是 Cookie 存储为空。
          await Future.wait([
            webManager.deleteAllCookies(),
            web.WebStorageManager.instance().deleteAllData(),
          ]);
          if (!owner.isCurrent) return false;
        }
        // CookieJar 仅导出 bilibili.com 根路径。WebView2 需要有效的请求主机，
        // 带前导点的 Cookie Domain 不能直接拼成 URL。
        final origin = web.WebUri('https://www.bilibili.com/');
        final cookies = owner.account.cookieJar.toList();
        if (AppWebViewEnvironment.isConfigured && !alreadySynced) {
          // Windows 的网页目录会跨启动保留。移除旧账号独有的站内 Cookie，
          // 避免游客或缺少某些字段的新凭据沿用上个账号的登录态。
          final existing = await webManager.getCookies(url: origin);
          if (!owner.isCurrent) return false;
          final names = cookies.map((cookie) => cookie.name).toSet();
          final removed = await Future.wait([
            for (final cookie in existing)
              if (cookie.path == '/' &&
                  (cookie.domain == '.bilibili.com' ||
                      cookie.domain == 'www.bilibili.com') &&
                  (cookie.domain != '.bilibili.com' ||
                      !names.contains(cookie.name)))
                webManager.deleteCookie(
                  url: origin,
                  name: cookie.name,
                  domain: cookie.domain,
                ),
          ]);
          if (removed.contains(false)) {
            throw const Error('网页 Cookie 清理失败，请重试');
          }
          if (!owner.isCurrent) return false;
        }
        final results = await Future.wait(
          cookies.map(
            (cookie) => webManager.setCookie(
              url: origin,
              name: cookie.name,
              value: cookie.value,
              domain: '.bilibili.com',
              isSecure: cookie.secure || cookie.name == 'SESSDATA',
              isHttpOnly: cookie.httpOnly || cookie.name == 'SESSDATA',
            ),
          ),
        );
        if (results.any((success) => !success)) {
          throw const Error('网页 Cookie 同步失败，请重试');
        }
        if (!owner.isCurrent) return false;
        _syncedOwner = owner;
        return true;
      }),
    );
  }

  static Future<void> clear() {
    final owner = AccountScope.capture();
    return _queueWebCookies(
      () => AppWebViewEnvironment.using(() async {
        if (!owner.isCurrent) return;
        _syncedOwner = null;
        final cleared = await web.CookieManager.instance(
          webViewEnvironment: AppWebViewEnvironment.instance,
        ).deleteAllCookies();
        if (!cleared) throw const Error('网页 Cookie 清理失败，请重试');
      }),
    );
  }
}
