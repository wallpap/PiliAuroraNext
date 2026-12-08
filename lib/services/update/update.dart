import 'dart:io' show Platform;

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
      final device = await _updateDevice();
      final release = AppRelease.latestStable(
        res.data,
        platform: Platform.operatingSystem,
        supportedAbis: device.abis,
        androidSdk: device.androidSdk,
        windowsBuild: device.windowsBuild,
      );
      if (release == null) {
        if (!isAuto) SmartDialog.showToast('暂无适用的正式版更新包');
        return;
      }
      if (!release.isNewerThan(BuildConfig.versionName)) {
        if (!isAuto) SmartDialog.showToast('当前版本已是最新');
        return;
      }
      if (isAuto && Pref.updateIgnoredVersion == release.tag) return;

      showUpdate(release, isAuto: isAuto, windowsBuild: device.windowsBuild);
    } catch (e, stackTrace) {
      logger.w('检查更新失败', error: e, stackTrace: stackTrace);
      if (!isAuto) SmartDialog.showToast('检查更新失败，请检查网络或前往发布页面');
    } finally {
      _checking = false;
    }
  }

  /// 展示已确认的新版本，弹窗持有忽略偏好的保存与重试。
  static void showUpdate(
    AppRelease release, {
    required bool isAuto,
    int? windowsBuild,
  }) {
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
                          windowsBuild: windowsBuild,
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
                          windowsBuild: windowsBuild,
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

  static Future<({List<String> abis, int? androidSdk, int? windowsBuild})>
  _updateDevice() async {
    final info = DeviceInfoPlugin();
    if (Platform.isAndroid) {
      final android = await info.androidInfo;
      return (
        abis: android.supportedAbis,
        androidSdk: android.version.sdkInt,
        windowsBuild: null,
      );
    }
    final build = Platform.isWindows
        ? (await info.windowsInfo).buildNumber
        : null;
    return (abis: const <String>[], androidSdk: null, windowsBuild: build);
  }

  static Future<void> onDownload(
    AppRelease release, {
    String? extension,
  }) async {
    await SmartDialog.dismiss(tag: _dialogTag);
    try {
      final device = await _updateDevice();
      final url = release.downloadUrl(
        platform: Platform.operatingSystem,
        extension: extension,
        supportedAbis: device.abis,
        androidSdk: device.androidSdk,
        windowsBuild: device.windowsBuild,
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
