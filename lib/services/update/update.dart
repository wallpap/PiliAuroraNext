import 'dart:io' show HttpException, Platform;

import 'package:pili_aurora_next/build_config.dart';
import 'package:pili_aurora_next/services/logger.dart';
import 'package:pili_aurora_next/common/constants.dart';
import 'package:pili_aurora_next/http/api.dart';
import 'package:pili_aurora_next/services/web_user_agent.dart';
import 'package:pili_aurora_next/http/init.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/services/update/app_release.dart';
import 'package:pili_aurora_next/services/update/release_notes.dart';
import 'package:pili_aurora_next/router/page_utils.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';
import 'package:pili_aurora_next/services/settings/stored_preferences.dart';
import 'package:device_info_plus/device_info_plus.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show kDebugMode;
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:material_ui/material_ui.dart';

abstract final class Update {
  static const _dialogTag = 'app-update';
  static bool _checking = false;

  static Future<void> checkUpdate([bool isAuto = true]) async {
    if ((kDebugMode && isAuto) || _checking) return;
    _checking = true;
    try {
      final res = await Request().get(
        Api.latestApp,
        queryParameters: {'per_page': 100},
        options: Options(
          headers: {'user-agent': BrowserUa.mob},
          extra: {'account': const NoAccount()},
        ),
      );
      final status = res.statusCode;
      if (status == null || status < 200 || status >= 300) {
        throw HttpException(
          status == null || status < 0 ? '无法连接发布服务' : '发布服务返回 HTTP $status',
        );
      }
      final release = AppRelease.latestStable(res.data);
      if (release == null) {
        if (!isAuto) SmartDialog.showToast('暂无已发布的正式版本');
        return;
      }
      if (!release.isNewerThan(BuildConfig.versionName)) {
        if (!isAuto) SmartDialog.showToast('当前版本已是最新');
        return;
      }
      if (isAuto && Pref.updateIgnoredVersion == release.tag) return;

      showUpdate(release, isAuto: isAuto);
    } catch (e, stackTrace) {
      logger.w('检查更新失败', error: e, stackTrace: stackTrace);
      if (!isAuto) SmartDialog.showToast('检查更新失败，请检查网络或前往发布页面');
    } finally {
      _checking = false;
    }
  }

  /// 展示已确认的新版本，弹窗持有忽略偏好的保存与重试。
  static void showUpdate(AppRelease release, {required bool isAuto}) {
    final notes = ReleaseNotes(release.notes);
    var active = true;
    var saving = false;
    SmartDialog.show(
      tag: _dialogTag,
      keepSingle: true,
      animationType: SmartAnimationType.centerFade_otherSlide,
      onDismiss: () => active = false,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) {
          final actions = <Widget>[
            TextButton(
              onPressed: () => SmartDialog.dismiss(tag: _dialogTag),
              child: const Text('稍后'),
            ),
            if (isAuto)
              TextButton(
                onPressed: saving
                    ? null
                    : () async {
                        if (saving || !active) return;
                        setDialogState(() => saving = true);
                        try {
                          await GStorage.setting.put(
                            SettingBoxKey.updateIgnoredVersion,
                            release.tag,
                          );
                          if (active && context.mounted) {
                            await SmartDialog.dismiss(tag: _dialogTag);
                          }
                        } catch (error, stackTrace) {
                          logger.w(
                            '保存忽略版本失败',
                            error: error.runtimeType,
                            stackTrace: stackTrace,
                          );
                          if (active && context.mounted) {
                            SmartDialog.showToast('设置未保存，请重试');
                          }
                        } finally {
                          if (active && context.mounted) {
                            setDialogState(() => saving = false);
                          }
                        }
                      },
                child: const Text('此版本不再提醒'),
              ),
          ];
          if (Platform.isWindows) {
            actions.addAll([
              TextButton(
                onPressed:
                    release.downloadUrl(
                          platform: 'windows',
                          extension: 'zip',
                        ) ==
                        null
                    ? null
                    : () => onDownload(release, extension: 'zip'),
                child: const Text('便携版 ZIP'),
              ),
              TextButton(
                onPressed:
                    release.downloadUrl(
                          platform: 'windows',
                          extension: 'exe',
                        ) ==
                        null
                    ? null
                    : () => onDownload(release, extension: 'exe'),
                child: const Text('安装版 EXE'),
              ),
            ]);
          } else {
            actions.add(
              TextButton(
                onPressed: () => onDownload(release),
                child: const Text('下载更新'),
              ),
            );
          }

          return AlertDialog(
            insetPadding: const EdgeInsets.all(24),
            title: Text('发现新版本 ${release.tag}'),
            content: ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 420),
              child: SizedBox(
                width: 552,
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        '当前版本：${BuildConfig.versionName}+${BuildConfig.versionCode}',
                      ),
                      const SizedBox(height: 12),
                      notes,
                    ],
                  ),
                ),
              ),
            ),
            actionsPadding: const EdgeInsets.fromLTRB(24, 0, 24, 16),
            actions: [
              Wrap(
                alignment: WrapAlignment.end,
                spacing: 8,
                children: actions,
              ),
            ],
          );
        },
      ),
    );
  }

  static String _releasePage(AppRelease release) =>
      '${Constants.sourceCodeUrl}/releases/tag/${Uri.encodeComponent(release.tag)}';

  static Future<void> onDownload(
    AppRelease release, {
    String? extension,
  }) async {
    await SmartDialog.dismiss(tag: _dialogTag);
    try {
      final abis = Platform.isAndroid
          ? (await DeviceInfoPlugin().androidInfo).supportedAbis
          : const <String>[];
      final url = release.downloadUrl(
        platform: Platform.operatingSystem,
        extension: extension,
        supportedAbis: abis,
      );
      if (url == null) {
        SmartDialog.showToast('该版本暂无适用的安装包，请在发布页面查看');
      }
      await PageUtils.launchURL(url ?? _releasePage(release));
    } catch (e, stackTrace) {
      logger.w('打开更新下载失败', error: e, stackTrace: stackTrace);
      await PageUtils.launchURL(_releasePage(release));
    }
  }
}
