import 'dart:ui' show Color;

import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';
import 'package:pili_aurora_next/services/settings/stored_preferences.dart';

abstract final class DisplayPreferences {
  static int get imageQuality => Pref.picQuality;
  static bool get showFanMedals => Pref.showMedal;
  static bool get darkVideoPage => Pref.darkVideoPage;
  static double get uiScale => Pref.uiScale;
  static bool get landscapeMemberPage => Pref.horizontalMemberPage;
  static bool get expandVideoIntro => Pref.alwaysExpandIntroPanel;
  static bool get expandLandscapeVideoIntro => Pref.expandIntroPanelH;
  static bool get showVideoDispute => Pref.showArgueMsg;
  static bool get showOnlineViewers => Pref.enableOnlineTotal;
  static bool get slideDismissReplyPage => Pref.slideDismissReplyPage;
  static bool get showBatteryLevel => Pref.showBatteryLevel;
  static bool get showAvatarDecoration => Pref.showDecorate;
  static bool get showEmoteTooltips => Pref.enableEmoteTooltip;
  static double get toastOpacity => Pref.defaultToastOp;
  static Color? get dimOverlayColor => Pref.reduceLuxColor;
  static int get galleryQuality => Pref.previewQ;
  static bool get playLivePhotos => Pref.enableLivePhoto;
  static bool get silentImageDownload => Pref.silentDownImg;
  static bool get landscapeImagePreview => Pref.horizontalPreview;
  static bool get showImageMenu => Pref.enableImgMenu;

  static Future<void> saveImageQuality(int quality) =>
      GStorage.setting.put(SettingBoxKey.defaultPicQa, quality);

  static String _publishKeyboardKey(bool landscape) => landscape
      ? LocalCacheKey.publishKeyboardLandscape
      : LocalCacheKey.publishKeyboardPortrait;

  static double publishKeyboardHeight({required bool landscape}) {
    final cached = GStorage.localCache.get(_publishKeyboardKey(landscape));
    return cached is num && cached.isFinite && cached > 0
        ? cached.toDouble()
        : 0;
  }

  static Future<void> rememberPublishKeyboardHeight(
    double height, {
    required bool landscape,
  }) async {
    final cache = GStorage.localCache;
    final key = _publishKeyboardKey(landscape);
    if (cache.get(key) != height) await cache.put(key, height);
  }
}
