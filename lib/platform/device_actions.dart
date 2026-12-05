import 'dart:ffi' show AllocatorAlloc, StructPointer;
import 'dart:io' show OSError, Platform, exit;

import 'package:ffi/ffi.dart' show using;
import 'package:pili_aurora_next/platform/android/bindings.g.dart';
import 'package:pili_aurora_next/platform/platform_info.dart';
import 'package:flutter/widgets.dart' show WidgetsBinding, Size;
import 'package:win32/win32.dart' as kernel32;

abstract final class DeviceUtils {
  static void terminateApp() {
    if (Platform.isWindows) {
      // WebView2 的退出清理可能阻塞，沿用主窗口的原生退出方式。
      final result = kernel32.TerminateProcess(kernel32.GetCurrentProcess(), 0);
      if (!result.value) throw OSError('结束应用进程失败', result.error);
    } else {
      exit(0);
    }
  }

  static final int sdkInt = AndroidHelper.sdkInt();

  static int? readBatteryLevel() {
    final int level;
    if (PlatformUtils.isMobile) {
      level = AndroidHelper.readBatteryLevel();
    } else if (PlatformUtils.isDesktop) {
      level = using((arena) {
        final status = arena<kernel32.SYSTEM_POWER_STATUS>();
        if (!kernel32.GetSystemPowerStatus(status).value) return -1;
        const noBatteryFlag = 128;
        const unknownFlags = 255;
        final flags = status.ref.BatteryFlag;
        if (flags != unknownFlags && (flags & noBatteryFlag) != 0) return -1;
        return status.ref.BatteryLifePercent;
      });
    } else {
      return null;
    }
    return level >= 0 && level <= 100 ? level : null;
  }

  static bool get isTablet {
    return size.shortestSide >= 600;
  }

  static Size get size {
    final view = WidgetsBinding.instance.platformDispatcher.views.first;
    return view.physicalSize / view.devicePixelRatio;
  }

  static String get platformName => PlatformUtils.isDesktop
      ? 'desktop'
      : isTablet
      ? 'pad'
      : 'phone';
}
