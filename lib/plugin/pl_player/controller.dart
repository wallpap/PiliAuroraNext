import 'package:pili_aurora_next/plugin/pl_player/playback/frame_timing.dart';

import 'dart:async' show Completer, StreamSubscription, Timer, unawaited;
import 'dart:convert' show ascii;
import 'dart:io' show Platform;
import 'dart:math' show min;

import 'package:pili_aurora_next/features/playback/application/volume_adjustment.dart';
import 'package:flutter/foundation.dart'
    show ValueListenable, ValueNotifier, visibleForTesting;
import 'package:flutter/scheduler.dart' show SchedulerBinding;

import 'package:pili_aurora_next/common/assets.dart';
import 'package:pili_aurora_next/http/video.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/features/playback/application/audio_normalization.dart';
import 'package:pili_aurora_next/features/playback/domain/super_resolution_type.dart';
import 'package:pili_aurora_next/features/playback/domain/media/video_type.dart';
import 'package:pili_aurora_next/features/playback/data/danmaku_rule_cache.dart';
import 'package:pili_aurora_next/features/playback/domain/danmaku_rule.dart';
import 'package:pili_aurora_next/features/playback/domain/media/url.dart';
import 'package:pili_aurora_next/features/playback/application/seek_preview_timeline.dart';
import 'package:pili_aurora_next/features/playback/domain/danmaku_metadata.dart';
import 'package:pili_aurora_next/features/playback/domain/seek_preview.dart';
import 'package:pili_aurora_next/pages/danmaku/display_binding.dart';
import 'package:pili_aurora_next/pages/danmaku/interaction.dart';
import 'package:pili_aurora_next/features/sponsor_block/application/playback_preferences.dart';
import 'package:pili_aurora_next/plugin/pl_player/models/data_source.dart';
import 'package:pili_aurora_next/plugin/pl_player/models/data_status.dart';
import 'package:pili_aurora_next/plugin/pl_player/models/double_tap_type.dart';
import 'package:pili_aurora_next/plugin/pl_player/models/duration.dart';
import 'package:pili_aurora_next/plugin/pl_player/models/fullscreen_mode.dart';
import 'package:pili_aurora_next/plugin/pl_player/models/heart_beat_type.dart';
import 'package:pili_aurora_next/plugin/pl_player/models/play_repeat.dart';
import 'package:pili_aurora_next/plugin/pl_player/models/play_status.dart';
import 'package:pili_aurora_next/plugin/pl_player/models/video_fit_type.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/fullscreen.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/decode_fallback.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/android_decode_recovery.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/preview_image_cache.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/hardware_video_configuration.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/native_video_options.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/playback_session.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/media_clock.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/playback_contracts.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/native_playback_runtime.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/super_resolution_policy.dart';
import 'package:pili_aurora_next/services/android_video_output_limit.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/network_recovery.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/audio_recovery.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/progress_projection.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/background_policy.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/playback_network_recovery.dart';
import 'package:pili_aurora_next/services/service_locator.dart';
import 'package:pili_aurora_next/services/desktop_playback_windows.dart';
import 'package:pili_aurora_next/services/desktop_playback_request.dart';
import 'package:pili_aurora_next/services/diagnostics/diagnostics.dart';
import 'package:pili_aurora_next/services/diagnostics/player_diagnostics.dart';
import 'package:pili_aurora_next/services/logger.dart';
import 'package:pili_aurora_next/services/settings/window_preferences.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/platform/android/android_helper.dart';
import 'package:pili_aurora_next/platform/android/bindings.g.dart';
import 'package:pili_aurora_next/platform/files/bundled_assets.dart';
import 'package:pili_aurora_next/platform/device_actions.dart';
import 'package:pili_aurora_next/platform/desktop/window_visibility.dart';
import 'package:pili_aurora_next/core/time/duration_format.dart';
import 'package:pili_aurora_next/services/settings/box_ext.dart';
import 'package:pili_aurora_next/services/feedback/feed_back.dart';
import 'package:pili_aurora_next/common/media/image_actions.dart';
import 'package:pili_aurora_next/router/page_utils.dart';
import 'package:pili_aurora_next/platform/files/path_actions.dart';
import 'package:pili_aurora_next/platform/platform_info.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';
import 'package:pili_aurora_next/services/settings/stored_preferences.dart';
import 'package:pili_aurora_next/services/diagnostics/report_error.dart';
import 'package:archive/archive.dart' show getCrc32;
import 'package:flutter/foundation.dart' show kDebugMode;
import 'package:flutter/services.dart' show HapticFeedback, DeviceOrientation;
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:flutter_volume_controller/flutter_volume_controller.dart';
import 'package:get/get.dart';
import 'package:hive_ce/hive.dart';
import 'package:material_ui/material_ui.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import 'package:native_device_orientation/native_device_orientation.dart';
import 'package:path/path.dart' as path;
import 'package:screen_brightness_platform_interface/screen_brightness_platform_interface.dart';
import 'package:wakelock_plus/wakelock_plus.dart';
import 'package:window_manager/window_manager.dart';

part 'controller_window.dart';
part 'controller_observations.dart';
part 'controller_shaders.dart';
part 'controller_screenshot.dart';

typedef PlayCallback = Future<void>? Function();

class PlayerVolumeException implements Exception {
  const PlayerVolumeException(this.result);

  final CommandResult result;

  bool get isObsolete => switch (result.outcome) {
    CommandOutcome.superseded ||
    CommandOutcome.inactive ||
    CommandOutcome.closed => true,
    _ => false,
  };

  @override
  String toString() => '播放器音量设置未完成（${result.outcome.name}）';
}

class PlPlayerController
    with
        BlockConfigMixin,
        AudioNormalizationMixin,
        WidgetsBindingObserver,
        WindowListener,
        DesktopWindowVisibilityListener {
  final NativePlaybackRuntime? _providedRuntime;
  final Duration Function()? _monotonicNow;
  late final NativePlaybackRuntime _runtime =
      _providedRuntime ??
      NativePlaybackRuntime(
        configuration: _captureRuntimeConfiguration(),
        diagnosticsExtra: () => {
          'previewCacheBytes': previewCache.sizeBytes,
          'previewCacheLimitBytes': previewCache.maxBytes,
          'live': isLive,
          'appLifecycle': WidgetsBinding.instance.lifecycleState?.name,
          'session': {
            'phase': _session.currentSnapshot.phase.name,
            'stage': _session.currentSnapshot.stage.name,
            'runtimeId': _session.currentSnapshot.runtimeId,
            'requestId': _session.currentSnapshot.requestId,
            'loadId': _session.currentSnapshot.loadId,
            'playingIntent': _session.currentSnapshot.intent.playing,
            'seeking': _session.currentSnapshot.actual.seeking,
            'inhibitors': [
              for (final inhibitor in _session.currentSnapshot.inhibitors)
                inhibitor.source.name,
            ],
          },
          ..._runtime.videoFrameDiagnostics,
        },
      );
  PlayerDiagnostics? get _diagnostics => _runtime.diagnostics;
  Player? get _videoPlayerController => _runtime.player;
  VideoController? get _videoController => _runtime.videoController;

  static PlPlayerController? _instance;

  PlayerStatus playerStatus = .paused;

  final Rx<DataStatus> dataStatus = Rx(.none);

  final RxBool isSeeking = false.obs;
  final _seekDragEpoch = 0.obs;
  int get seekDragEpoch => _seekDragEpoch.value;
  ({Object token, int requestId, int loadId})? _seekDrag;

  final RxInt position = RxInt(0);
  final RxInt seekPosition = RxInt(0);
  final _progressProjection = PlaybackProgressProjection();
  int get progress => isSeeking.value ? seekPosition.value : position.value;

  int get positionInMilliseconds {
    final snapshot = _session.currentSnapshot;
    return (_canProjectPosition(snapshot) ? _observedPosition(snapshot) : null)
            ?.inMilliseconds ??
        position.value * 1000;
  }

  final RxInt buffered = RxInt(0);

  final RxInt duration = RxInt(0);

  int get durationInMilliseconds => _progressProjection.duration.inMilliseconds;

  void updateDuration(Duration value) {
    _progressProjection.updateDuration(value);
    duration.value = value.inSeconds;
  }

  late double lastPlaybackSpeed = 1.0;
  final RxDouble _playbackSpeed = Pref.playSpeedDefault.obs;
  late final RxDouble _longPressSpeed = Pref.longPressSpeedDefault.obs;

  final RxDouble volume = RxDouble(
    PlatformUtils.isDesktop ? Pref.desktopVolume : 1.0,
  );
  final setSystemBrightness = Pref.setSystemBrightness;

  final RxDouble brightness = (-1.0).obs;

  final RxBool showControls = false.obs;

  final RxBool longPressStatus = false.obs;

  final RxBool controlsLock = false.obs;

  final RxBool isFullScreen = false.obs;
  final _isLive = false.obs;
  bool get isLive => _isLive.value;
  set isLive(bool value) => _isLive.value = value;

  bool _isVertical = false;

  final Rx<VideoFitType> videoFit = Rx(.contain);

  late final RxBool continuePlayInBackground =
      Pref.continuePlayInBackground.obs;

  bool get wantsToPlay => _session.currentSnapshot.intent.playing;

  // 记录历史记录
  int? _aid;
  String? _bvid;
  int? cid;
  int? _epid;
  int? _seasonId;
  int? _pgcType;
  VideoType _videoType = VideoType.ugc;
  int _heartDuration = 0;
  int? width;
  int? height;

  late final tryLook = !Accounts.get(AccountType.video).isLogin && Pref.p1080;

  Timer? _timer;

  Box setting = GStorage.setting;

  // final Durations durations;

  String get bvid => _bvid!;

  /// 视频播放速度
  double get playbackSpeed => _playbackSpeed.value;

  // 长按倍速
  double get longPressSpeed => _longPressSpeed.value;

  /// [videoPlayerController] instance of Player
  Player? get videoPlayerController => _videoPlayerController;

  /// [videoController] instance of Player
  VideoController? get videoController => _videoController;
  ValueListenable<VideoController?> get videoControllerListenable =>
      _runtime.videoControllerListenable;
  PlaybackOwner? get activePlaybackOwner =>
      _activeOwner?.isActive == true ? _activeOwner : null;
  PlaybackFrameSource get frameSource => _runtime.frameSource;
  ValueListenable<bool> get videoFramePresented => _runtime.videoFramePresented;
  ValueListenable<bool> get videoDisplaySyncActive =>
      _runtime.videoDisplaySyncActive;

  final RxBool muted = DesktopPlaybackWindows.isPlayerWindow.obs;
  bool get isMuted => muted.value;
  int _volumeRevision = 0;

  Future<void> setMuted(bool value) =>
      _changePlayerVolume(muted: value, volume: volume.value);

  Future<void> setMutedFromControls(
    bool value, {
    bool showSuccess = false,
  }) async {
    final owner = activePlaybackOwner;
    final request = _session.revision;
    try {
      await setMuted(value);
      if (showSuccess &&
          identical(owner, activePlaybackOwner) &&
          request == _session.revision &&
          isMuted == value) {
        SmartDialog.showToast('${value ? '' : '取消'}静音');
      }
    } catch (error, stackTrace) {
      _reportVolumeFailure(error, stackTrace, owner, request);
    }
  }

  Future<void> _changePlayerVolume({
    required bool muted,
    required double volume,
  }) async {
    final revision = ++_volumeRevision;
    final owner = activePlaybackOwner;
    final request = _session.revision;
    final previousMuted = isMuted;
    final previousVolume = this.volume.value;
    bool isCurrent() =>
        revision == _volumeRevision &&
        identical(owner, activePlaybackOwner) &&
        request == _session.revision;
    this.muted.value = muted;
    this.volume.value = volume;
    try {
      if (owner != null) {
        final result = await owner.setVolume(muted ? 0 : volumePercent(volume));
        if (!isCurrent()) {
          throw const PlayerVolumeException(CommandResult.superseded());
        }
        switch (result.outcome) {
          case CommandOutcome.applied:
          case CommandOutcome.accepted:
          case CommandOutcome.noMedia:
            break;
          default:
            throw PlayerVolumeException(result);
        }
      }
    } catch (_) {
      if (isCurrent()) {
        final applied = _session.currentSnapshot.configuration.applied.volume;
        this.muted.value = previousMuted;
        this.volume.value = previousMuted
            ? previousVolume
            : (applied / 100).clamp(0.0, maxVolume);
        if (owner != null &&
            _session.currentSnapshot.configuration.desired.volume != applied) {
          // 同时撤回失败的期望，避免下一次自动重载重新应用它。
          try {
            final restored = await owner.setVolume(applied);
            if (restored.outcome == CommandOutcome.failed ||
                restored.outcome == CommandOutcome.unsupported) {
              _diagnostics?.event(
                'playback.volume.rollbackIncomplete',
                level: DiagnosticLogLevel.warning,
                details: {'outcome': restored.outcome.name},
              );
            }
          } catch (error, stackTrace) {
            logger.w(
              '恢复播放器音量期望失败',
              error: error.runtimeType,
              stackTrace: stackTrace,
            );
          }
        }
      }
      if (!isCurrent()) {
        throw const PlayerVolumeException(CommandResult.superseded());
      }
      rethrow;
    } finally {
      if (isCurrent()) _audioRecovery?.onPlaybackChanged();
    }
  }

  void _reportVolumeFailure(
    Object error,
    StackTrace stackTrace,
    PlaybackOwner? owner,
    int request,
  ) {
    if (error is PlayerVolumeException && error.isObsolete) return;
    logger.w('播放器音量设置失败', error: error, stackTrace: stackTrace);
    if (identical(owner, activePlaybackOwner) && request == _session.revision) {
      SmartDialog.showToast('音量设置失败，请重试');
    }
  }

  /// 听视频
  late final RxBool onlyPlayAudio = false.obs;

  Future<CommandResult> setOnlyAudio(bool value) {
    final owner = activePlaybackOwner;
    if (owner == null) return Future.value(const CommandResult.inactive());
    return owner.setAudioOnly(value);
  }

  Future<CommandResult> setPlayerVolumePercent(double value) {
    final owner = activePlaybackOwner;
    if (owner == null) return Future.value(const CommandResult.inactive());
    return owner.setVolume(value.clamp(0, 100).toDouble());
  }

  /// 镜像
  late final RxBool flipX = false.obs;

  late final RxBool flipY = false.obs;

  final RxBool isBuffering = true.obs;
  final audioRecoveryStatus = AudioRecoveryStatus.idle.obs;
  final isVideoStalled = false.obs;

  /// 全屏方向
  // ignore: unnecessary_getters_setters
  bool get isVertical => _isVertical;

  set isVertical(bool value) {
    _isVertical = value;
  }

  /// 弹幕开关
  late final RxBool enableShowDanmaku = Pref.enableShowDanmaku.obs;
  late final RxBool enableShowLiveDanmaku = Pref.enableShowLiveDanmaku.obs;
  RxBool get enableShowDanmakuAdaptive =>
      isLive ? enableShowLiveDanmaku : enableShowDanmaku;

  Future<void> toggleDanmakuVisibility({required bool live}) async {
    final visibility = live ? enableShowLiveDanmaku : enableShowDanmaku;
    final enabled = !visibility.value;
    visibility.value = enabled;
    if (tempPlayerConf) return;
    try {
      await setting.put(
        live
            ? SettingBoxKey.enableShowLiveDanmaku
            : SettingBoxKey.enableShowDanmaku,
        enabled,
      );
    } catch (error, stackTrace) {
      logger.w('保存弹幕开关失败', error: error.runtimeType, stackTrace: stackTrace);
    }
  }

  late final RxBool autoPipEnabled = Pref.autoPiP.obs;
  bool get autoPiP => autoPipEnabled.value;
  late final RxBool pauseOnMinimize = WindowPreference.pauseOnMinimize
      .read()
      .obs;
  PlaybackOwner? _minimizedWindowOwner;
  PlaybackInhibitorToken? _minimizedWindowToken;
  bool _listensToWindowEvents = false;
  bool _windowVisible = true;

  void setAutoPiP(bool value) {
    if (!Platform.isAndroid) return;
    if (!value) _disableAutoEnterPip();
    autoPipEnabled.value = value;
    _isAutoEnterPip = value && DeviceUtils.sdkInt >= 31;
    if (_isAutoEnterPip && playerStatus.isPlaying) enterPip(autoEnter: true);
    if (!tempPlayerConf) setting.put(SettingBoxKey.autoPiP, value);
  }

  @override
  void onWindowVisibilityChanged(bool visible) {
    _windowVisible = visible;
    if (visible) {
      _releaseMinimizedWindow();
    } else {
      _networkRecovery?.cancelVideoRecovery();
      _pauseForMinimizedWindow();
    }
    _observeVideoRecovery(_session.currentSnapshot);
  }

  bool get isPipMode =>
      (Platform.isAndroid && AndroidHelper.isPipMode) ||
      (PlatformUtils.isDesktop && isDesktopPip);
  bool get isDesktopPip => DesktopPlaybackWindows.isPlayerWindow;
  DesktopPlaybackRequest Function()? desktopPlaybackRequest;
  final _openingDesktopWindow = false.obs;
  bool get openingDesktopWindow => _openingDesktopWindow.value;
  bool _desktopWindowPresented = false;

  /// 播放页面已经布局当前媒体的有效纹理后，再交接窗口和声音。
  Future<void> notifyDesktopFramePresented(int loadId) =>
      _notifyDesktopFramePresented(loadId);

  late final RxBool isAlwaysOnTop = isDesktopPip.obs;
  Future<void> setAlwaysOnTop(bool value) {
    isAlwaysOnTop.value = value;
    return windowManager.setAlwaysOnTop(value);
  }

  Future<void> exitDesktopPip() => windowManager.close();

  Future<void> openDesktopWindow() => _openDesktopWindow();

  void toggleDesktopPip() => _toggleDesktopPip();

  late bool _isAutoEnterPip = false;
  bool get isAutoEnterPip => _isAutoEnterPip;

  static bool get _isCurrVideoPage {
    final routing = Get.routing;
    if (routing.route is! GetPageRoute) {
      return false;
    }
    return _isVideoPage(routing.current);
  }

  static bool _isVideoPage(String routeName) {
    return routeName == '/videoV' || routeName == '/liveRoom';
  }

  void enterPip({bool autoEnter = false}) => _enterPip(autoEnter: autoEnter);

  // 弹幕相关配置
  bool get enableTapDm => PlatformUtils.isMobile && Pref.enableTapDm;
  late RuleFilter _filters = DanmakuRuleCache.read();
  RuleFilter get filters => _filters;
  set filters(RuleFilter value) {
    _filters = value;
    for (final listener in _danmakuRuleListeners.toList()) {
      listener();
    }
  }

  final _danmakuRuleListeners = <VoidCallback>{};
  void addDanmakuRuleListener(VoidCallback listener) =>
      _danmakuRuleListeners.add(listener);
  void removeDanmakuRuleListener(VoidCallback listener) =>
      _danmakuRuleListeners.remove(listener);
  final _danmakuOptionsListeners = <VoidCallback>{};
  void addDanmakuOptionsListener(VoidCallback listener) =>
      _danmakuOptionsListeners.add(listener);
  void removeDanmakuOptionsListener(VoidCallback listener) =>
      _danmakuOptionsListeners.remove(listener);
  void notifyDanmakuOptionsChanged() {
    for (final listener in _danmakuOptionsListeners.toList()) {
      listener();
    }
  }

  void refreshDanmakuRules() {
    for (final listener in _danmakuRuleListeners.toList()) {
      listener();
    }
  }

  DanmakuDisplayBinding? danmakuDisplay;

  bool Function() captureDanmakuMedia() {
    final part = cid;
    final display = danmakuDisplay;
    final owner = activePlaybackOwner;
    final ownsPlayback = owner?.guard();
    final request = _session.revision;
    return () =>
        !_facadeDisposed &&
        cid == part &&
        identical(display, danmakuDisplay) &&
        identical(owner, activePlaybackOwner) &&
        request == _session.revision &&
        (ownsPlayback?.call() ?? true);
  }

  DanmakuInteractionHandle<DanmakuExtra>? get danmakuInteraction =>
      danmakuDisplay?.interaction();
  void clearDanmakuDisplay() => danmakuDisplay?.clear();

  final _showDanmaku = true.obs;
  bool get showDanmaku => _showDanmaku.value;
  set showDanmaku(bool value) {
    _showDanmaku.value = value;
    if (!value) clearDanmakuDisplay();
  }

  Set<int> dmState = <int>{};
  bool get mergeDanmaku => Pref.mergeDanmaku;
  late final String midHash = getCrc32(
    ascii.encode(Accounts.main.mid.toString()),
    0,
  ).toRadixString(16);
  late final RxDouble danmakuOpacity = Pref.danmakuOpacity.obs;

  late List<double> speedList = Pref.speedList;
  late bool enableAutoLongPressSpeed = Pref.enableAutoLongPressSpeed;
  late final showControlDuration = Pref.enableLongShowControl
      ? const Duration(seconds: 30)
      : const Duration(seconds: 3);
  // 字幕
  late double subtitleFontScale = Pref.subtitleFontScale;
  late double subtitleFontScaleFS = Pref.subtitleFontScaleFS;
  late int subtitlePaddingH = Pref.subtitlePaddingH;
  late int subtitlePaddingB = Pref.subtitlePaddingB;
  late double subtitleBgOpacity = Pref.subtitleBgOpacity;
  bool get showVipDanmaku => Pref.showVipDanmaku;
  late double subtitleStrokeWidth = Pref.subtitleStrokeWidth;
  late int subtitleFontWeight = Pref.subtitleFontWeight;

  // settings
  late final showFSActionItem = Pref.showFSActionItem;
  late final enableShrinkVideoSize = Pref.enableShrinkVideoSize;
  late final darkVideoPage = Pref.darkVideoPage;
  late final enableSlideVolumeBrightness = Pref.enableSlideVolumeBrightness;
  late final enableSlideFS = Pref.enableSlideFS;
  late final enableDragSubtitle = Pref.enableDragSubtitle;
  late final fastForBackwardDuration = Duration(
    seconds: Pref.fastForBackwardDuration,
  );

  late final horizontalSeasonPanel = Pref.horizontalSeasonPanel;
  bool get preInitPlayer => Pref.preInitPlayer;
  late final showRelatedVideo = Pref.showRelatedVideo;
  late final showVideoReply = Pref.showVideoReply;
  late final showBangumiReply = Pref.showBangumiReply;
  late final reverseFromFirst = Pref.reverseFromFirst;
  late final horizontalPreview = Pref.horizontalPreview;
  late final showDmChart = Pref.showDmChart;
  late final showViewPoints = Pref.showViewPoints;
  late final showFsScreenshotBtn = Pref.showFsScreenshotBtn;
  late final showFsLockBtn = Pref.showFsLockBtn;
  late final keyboardControl = Pref.keyboardControl;
  late final uiScale = Pref.uiScale;

  bool get autoEnterFullScreen => Pref.autoEnterFullScreen;
  bool get autoExitFullscreen => Pref.autoExitFullscreen;
  bool get autoPlayEnable => Pref.autoPlayEnable;
  late final bool enableVerticalExpand = Pref.enableVerticalExpand;
  late final bool pipNoDanmaku = Pref.pipNoDanmaku;

  bool get tempPlayerConf => Pref.tempPlayerConf;

  late int? cacheVideoQa = PlatformUtils.isMobile ? null : Pref.defaultVideoQa;
  late int cacheAudioQa = Pref.defaultAudioQa;
  bool enableHeart = true;
  bool _av1DecodeErrorObserved = false;
  AndroidDecodeRecovery? _androidDecodeRecovery;

  late final progressType = Pref.btmProgressBehavior;
  late final enableQuickDouble = Pref.enableQuickDouble;
  late final fullScreenGestureReverse = Pref.fullScreenGestureReverse;

  late final isRelative = Pref.useRelativeSlide;
  late final offset = isRelative
      ? Pref.sliderDuration / 100
      : Pref.sliderDuration * 1000;

  num get sliderScale => isRelative ? durationInMilliseconds * offset : offset;

  // 播放顺序相关
  late PlayRepeat playRepeat = Pref.playRepeat;

  TextStyle get subTitleStyle => TextStyle(
    height: 1.5,
    fontSize:
        16 * (isFullScreen.value ? subtitleFontScaleFS : subtitleFontScale),
    letterSpacing: 0.1,
    wordSpacing: 0.1,
    color: Colors.white,
    fontWeight: FontWeight.values[subtitleFontWeight],
    backgroundColor: subtitleBgOpacity == 0
        ? null
        : Colors.black.withValues(alpha: subtitleBgOpacity),
  );

  late final Rx<SubtitleViewConfiguration> subtitleConfig = getSubConfig.obs;

  SubtitleViewConfiguration get getSubConfig {
    final subTitleStyle = this.subTitleStyle;
    return SubtitleViewConfiguration(
      style: subTitleStyle,
      strokeStyle: subtitleBgOpacity == 0
          ? subTitleStyle.copyWith(
              color: null,
              background: null,
              backgroundColor: null,
              foreground: Paint()
                ..color = Colors.black
                ..style = PaintingStyle.stroke
                ..strokeWidth = subtitleStrokeWidth,
            )
          : null,
      padding: EdgeInsets.only(
        left: subtitlePaddingH.toDouble(),
        right: subtitlePaddingH.toDouble(),
        bottom: subtitlePaddingB.toDouble(),
      ),
      textScaleFactor: 1,
    );
  }

  void updateSubtitleStyle() {
    subtitleConfig.value = getSubConfig;
  }

  void onUpdatePadding(EdgeInsets padding) {
    subtitlePaddingB = padding.bottom.round().clamp(0, 200);
    updateSubtitleStyle();
    putSubtitleSettings();
  }

  static PlPlayerController? get instance => _instance;

  static void setPlayCallBack(
    PlayCallback? playCallBack, {
    Object? owner,
  }) {
    if (playCallBack == null) {
      if (owner == null || identical(_playCallBackOwner, owner)) {
        _playCallBack = null;
        _playCallBackOwner = null;
      }
      return;
    }
    _playCallBack = playCallBack;
    _playCallBackOwner = owner;
  }

  static PlayCallback? _playCallBack;
  static Object? _playCallBackOwner;

  static Future<void>? playIfExists() {
    return _playCallBack?.call();
  }

  static Future<void>? pauseIfExists({
    bool notify = true,
    bool isInterrupt = false,
  }) {
    if (_instance?.playerStatus.isPlaying ?? false) {
      return _instance?.pause(notify: notify, isInterrupt: isInterrupt);
    }
    return null;
  }

  static Future<void>? seekToIfExists(
    Duration position, {
    bool isSeek = true,
  }) {
    return _instance?.seekTo(position, isSeek: isSeek);
  }

  Box video = GStorage.video;

  bool visible = true;

  DeviceOrientation? _orientation;
  late final checkIsAutoRotate = Platform.isAndroid && mode != .gravity;
  StreamSubscription<OrientationParams>? _orientationListener;

  void _stopOrientationListener() {
    _orientationListener?.cancel();
    _orientationListener = null;
  }

  // 添加一个私有构造函数
  PlPlayerController._({
    NativePlaybackRuntime? runtime,
    this._monotonicNow,
  }) : _providedRuntime = runtime {
    if (PlatformUtils.isDesktop) {
      windowManager.addListener(this);
      WidgetsBinding.instance.addObserver(this);
      _listensToWindowEvents = true;
      didChangeAppLifecycleState(
        WidgetsBinding.instance.lifecycleState ?? AppLifecycleState.resumed,
      );
    }
    if (PlatformUtils.isMobile) {
      _backgroundPolicy = PlaybackBackgroundPolicy(
        session: _session,
        continuePlaying: continuePlayInBackground.value,
      );
      _backgroundPolicySubscription = continuePlayInBackground.listen(
        (value) => _backgroundPolicy?.continuePlaying = value,
      );
      _orientationListener = NativeDeviceOrientationPlatform.instance
          .onOrientationChanged(
            checkIsAutoRotate: checkIsAutoRotate,
            angleDegrees: Platform.isAndroid ? Pref.angleDegrees : null,
          )
          .listen(_onOrientationChanged);
    }

    if (Platform.isAndroid) {
      if (DeviceUtils.sdkInt < 31) {
        final callback = Runnable.implement($Runnable(run: _onUserLeaveHint));
        AndroidHelper$ToDart.onUserLeaveHint = callback;
        callback.release();
      } else {
        _isAutoEnterPip = autoPiP;
      }
    }
    audioSessionHandler?.attachPlaybackController(this);
  }

  @visibleForTesting
  factory PlPlayerController.withRuntime(
    NativePlaybackRuntime runtime, {
    Duration Function()? monotonicNow,
  }) => PlPlayerController._(
    runtime: runtime,
    monotonicNow: monotonicNow,
  );

  // 获取实例 传参
  static PlPlayerController getInstance({bool isLive = false}) {
    final current = _instance;
    if (current == null || current._session.isDisposed) {
      _instance = PlPlayerController._();
    }
    return _instance!..isLive = isLive;
  }

  late final PlaybackSession _session = PlaybackSession(
    runtime: _runtime,
    initialConfiguration: PlaybackConfiguration(playbackSpeed: playbackSpeed),
    monotonicNow: _monotonicNow,
    configurationForPlan: _configurationForPlaybackPlan,
  );
  PlaybackMediaClock get mediaClock => _session;
  PlaybackNetworkRecovery? _networkRecovery;
  PlaybackAudioRecovery? _audioRecovery;
  PlaybackBackgroundPolicy? _backgroundPolicy;
  StreamSubscription<bool>? _backgroundPolicySubscription;
  bool _audioSeekInProgress = false;
  int _seekRevision = 0;
  Timer? _seekUndoTimer;
  final _seekUndoPosition = ValueNotifier<Duration?>(null);
  ValueListenable<Duration?> get seekUndoPosition => _seekUndoPosition;
  bool Function()? _isSeekUndoCurrent;
  PlaybackOwner? _activeOwner;
  // 系统音频会话由进程共享，旧门面的在途请求也先排空再交接。
  static Future<void>? _audioSessionChange;
  static int _audioSessionVersion = 0;
  StreamSubscription<PlaybackSnapshot>? _snapshotSubscription;
  PlaybackPlan? _currentPlan;
  int? _shaderConfiguredLoadId;
  PlaybackOwner? _shaderPendingOwner;
  SuperResolutionType? _shaderPendingMode;
  int _shaderRequestGeneration = 0;

  PlaybackOwner attachPlaybackOwner() {
    final owner = _session.attach();
    activatePlaybackOwner(owner);
    return owner;
  }

  PlaybackKeepAliveLease? acquirePlaybackKeepAlive(PlaybackOwner owner) {
    final lease = owner.acquireKeepAlive();
    if (lease != null) _watchRuntimeRelease();
    return lease;
  }

  void closePlaybackOwner(PlaybackOwner owner) {
    if (identical(_activeOwner, owner)) {
      _resetProgressHandoff();
      if (showSeekPreview) _clearPreview();
    }
    owner.close();
    if (_session.isDisposed) _watchRuntimeRelease();
  }

  PlaybackInhibitorToken? acquireSessionInhibitor(
    PlaybackInhibitorSource source,
  ) => _session.acquireSessionInhibitor(source);

  Future<CommandResult> releaseSessionInhibitor(
    PlaybackInhibitorToken token,
  ) => _session.releaseSessionInhibitor(token);

  Future<CommandResult> synchronizePlaybackIntent() =>
      _session.synchronizePlaybackIntent();

  Future<PlaybackShutdownResult> shutdownPlaybackFacade() {
    _resetProgressHandoff();
    _watchRuntimeRelease();
    return _session.shutdown();
  }

  Future<void> get playbackReleased => _runtime.released;

  bool _watchingRuntimeRelease = false;
  bool _facadeDisposed = false;
  int? _lastHandledActionId;
  int? _lastAcknowledgedActionId;
  final Set<int> _acknowledgingActionIds = {};

  void _watchRuntimeRelease() {
    if (_watchingRuntimeRelease) return;
    _watchingRuntimeRelease = true;
    unawaited(
      _runtime.released.then<void>(
        (_) => _disposeFacadeAfterRelease(),
        onError: (Object error, StackTrace stackTrace) {
          reportError(error, stackTrace);
          _disposeFacadeAfterRelease();
        },
      ),
    );
  }

  void _disposeFacadeAfterRelease() {
    if (_facadeDisposed) return;
    _facadeDisposed = true;
    audioSessionHandler?.detachPlaybackController(this);
    _progressProjection.cancelPendingSeek();
    _clearSeekUndo();
    if (_listensToWindowEvents) {
      windowManager.removeListener(this);
      WidgetsBinding.instance.removeObserver(this);
      _listensToWindowEvents = false;
      _releaseMinimizedWindow();
    }
    _backgroundPolicy?.dispose();
    _backgroundPolicy = null;
    unawaited(_backgroundPolicySubscription?.cancel());
    _backgroundPolicySubscription = null;
    final ownsFacade = identical(_instance, this);
    _snapshotSubscription?.cancel();
    _snapshotSubscription = null;
    _networkRecovery?.dispose();
    _networkRecovery = null;
    _audioRecovery?.dispose();
    _audioRecovery = null;
    if (ownsFacade && removeSafeArea) showSystemBar();
    danmakuDisplay = null;
    _stopOrientationListener();
    if (ownsFacade) _disableAutoEnterPip();
    setPlayCallBack(null, owner: this);
    dmState.clear();
    if (showSeekPreview) _clearPreview();
    if (ownsFacade && Platform.isAndroid) {
      AndroidHelper$ToDart.onUserLeaveHint = null;
    }
    _timer?.cancel();
    volumeTimer?.cancel();
    if (ownsFacade && PlatformUtils.isDesktop && isAlwaysOnTop.value) {
      windowManager.setAlwaysOnTop(false);
    }
    _removeListeners();
    _coarsePositionListeners.clear();
    _statusListeners.clear();
    _lastCoarsePositionBucket = null;
    _stopWakeLockTimer();
    if (ownsFacade) {
      _setWakeLock(false);
      _instance = null;
      videoPlayerServiceHandler?.clear();
    }
  }

  void activatePlaybackOwner(PlaybackOwner owner) {
    owner.activate();
    if (identical(_activeOwner, owner)) return;
    final switching = _activeOwner != null;
    _activeOwner = owner;
    unawaited(_snapshotSubscription?.cancel());
    void resetProgress() {
      _resetProgressHandoff();
      if (switching && showSeekPreview) _clearPreview();
    }

    // 新路由在 initState 接管时旧进度条仍在树上，等本帧构建结束再通知它。
    if (switching &&
        SchedulerBinding.instance.schedulerPhase == .persistentCallbacks) {
      final current = owner.guard();
      SchedulerBinding.instance.addPostFrameCallback((_) {
        if (current()) resetProgress();
      });
    } else {
      resetProgress();
      _projectPlaybackSnapshot(_session.currentSnapshot, owner);
    }
    _snapshotSubscription = owner.snapshots.listen(
      (snapshot) => _projectPlaybackSnapshot(snapshot, owner),
      onError: reportError,
    );
  }

  bool get processing => _session.isLoading;
  String? get currentPlaybackContentKey => _currentPlan?.contentKey;
  PlaybackPlan? get currentPlaybackPlan {
    final loaded = _session.currentPlan;
    final plan =
        _session.currentSnapshot.phase == PlaybackPhase.ready &&
            loaded?.contentKey == _currentPlan?.contentKey
        ? loaded
        : _currentPlan;
    if (plan == null) return null;
    return plan.withConfiguration(
      _session.currentSnapshot.configuration.desired,
    );
  }

  PlaybackSnapshot get currentPlaybackSnapshot => _session.currentSnapshot;
  Duration? get playbackResumePosition => _session.resumePosition;

  PlaybackRuntimeConfig _captureRuntimeConfiguration() {
    final enabled = Pref.enableHA;
    final decoder = Pref.hardwareDecoding;
    final playerOptions = <String, String>{
      'video-sync': Pref.videoSync,
      ...nativeVideoPlayerOptions(),
      if (Platform.isAndroid) 'ao': Pref.audioOutput,
      'volume':
          (PlatformUtils.isMobile
                  ? Pref.playerVolume
                  : volumePercent(volume.value))
              .toString(),
      if (Pref.autosync != '0') 'autosync': Pref.autosync,
    };
    return PlaybackRuntimeConfig(
      playerOptions: playerOptions,
      hardwareAccelerationEnabled: enabled,
      hardwareDecoder: decoder,
      width: width,
      height: height,
      enableAndroidTextureScaling: Pref.enableAndroidTextureScaling,
      readAndroidTextureScaling: () => Pref.enableAndroidTextureScaling,
    );
  }

  PlaybackConfiguration capturePlaybackConfiguration({
    required bool live,
    DataSource? source,
    Volume? mediaVolume,
    bool? audioOnly,
  }) {
    final speed = live ? 1.0 : playbackSpeed;
    final options = (live ? Pref.initLiveBuffer() : Pref.initBuffer(speed))
      ..addAll({
        'video-sync': Pref.videoSync,
        'autosync': Pref.autosync,
      });
    // 先读取并固定归一化偏好；查询期间 Pref 的后续变化不影响本次计划。
    audioFilterExtras(null, map: <String, String>{});
    if (source?.audioSource?.isNotEmpty == true) {
      audioFilterExtras(mediaVolume, map: options);
    }
    final decoder = hardwareVideoConfiguration(
      enabled: Pref.enableHA,
      configured: Pref.hardwareDecoding,
    ).hwdec;
    return PlaybackConfiguration(
      audioOnly: audioOnly ?? onlyPlayAudio.value,
      playbackSpeed: speed,
      volume: isMuted
          ? 0
          : PlatformUtils.isMobile
          ? Pref.playerVolume
          : volumePercent(volume.value),
      hwdec: decoder ?? 'auto',
      mediaOptions: options,
    );
  }

  PlaybackPlan createPlaybackPlan({
    required String contentKey,
    required DataSource source,
    required PlaybackConfiguration configuration,
    required PlaybackTimelineKind timelineKind,
    required PlaybackSeekPolicy seekPolicy,
    Duration? duration,
    Duration? startPosition,
    Duration? reloadPosition,
    PlaybackMetadataHint? metadata,
    Volume? mediaVolume,
  }) {
    final options = Map<String, String>.of(configuration.mediaOptions)
      ..remove('lavfi-complex');
    if (source.audioSource?.isNotEmpty == true) {
      audioFilterExtras(mediaVolume, map: options);
    }
    return PlaybackPlan(
      contentKey: contentKey,
      source: PlaybackSourceSnapshot.fromDataSource(source),
      timeline: PlaybackTimeline(
        kind: timelineKind,
        seekPolicy: seekPolicy,
        duration: duration,
      ),
      configuration: configuration.copyWith(mediaOptions: options),
      startPosition: startPosition,
      reloadPosition: reloadPosition,
      metadata: metadata,
    );
  }

  void preparePlaybackPlan({
    required PlaybackOwner owner,
    required PlaybackPlan plan,
    required bool live,
    bool? isVertical,
    int? aid,
    String? bvid,
    int? cid,
    int? epid,
    int? seasonId,
    int? pgcType,
    VideoType? videoType,
  }) {
    if (!owner.isActive) return;
    // 旧来源的资源准备即使迟到完成，也不能覆盖新来源的 shader 配置。
    _shaderRequestGeneration++;
    _shaderPendingOwner = null;
    _shaderPendingMode = null;
    final sameContent = _currentPlan?.contentKey == plan.contentKey;
    activatePlaybackOwner(owner);
    _networkRecovery?.dispose();
    _networkRecovery = null;
    _audioRecovery?.dispose();
    _audioRecovery = null;
    isLive = live;
    width = plan.metadata?.width;
    height = plan.metadata?.height;
    _videoType = videoType ?? VideoType.ugc;
    _androidDecodeRecovery?.reset();
    _resetProgressHandoff();
    _currentPlan = plan;
    _av1DecodeErrorObserved = false;
    dataStatus.value = DataStatus.loading;
    _isVertical = isVertical ?? false;
    _aid = aid;
    _bvid = bvid;
    this.cid = cid;
    _epid = epid;
    _seasonId = seasonId;
    _pgcType = pgcType;
    if (!sameContent) {
      superResolutionType.value = isAnim
          ? Pref.superResolutionType
          : SuperResolutionType.disable;
    }
    if (showSeekPreview) {
      _clearPreview();
    }
    cancelLongPressTimer();
    _heartDuration = 0;
    _lastCoarsePositionBucket = null;
    clearDanmakuDisplay();
    final metadataWidth = plan.metadata?.width;
    _shaderSourceSize.value = metadataWidth == null
        ? null
        : (
            width: metadataWidth,
            height: plan.metadata?.height ?? metadataWidth,
          );
    final initialPosition =
        plan.reloadPosition ??
        plan.startPosition ??
        (sameContent ? Duration(seconds: position.value) : Duration.zero);
    position.value = buffered.value = initialPosition.inSeconds;
    if (!sameContent || plan.timeline.duration != null) {
      updateDuration(plan.timeline.duration ?? Duration.zero);
    }
  }

  Future<LoadResult> loadPlaybackPlan({
    required PlaybackOwner owner,
    required PlaybackPlan plan,
    required PlaybackStartPolicy start,
    required bool live,
    bool? isVertical,
    int? aid,
    String? bvid,
    int? cid,
    int? epid,
    int? seasonId,
    int? pgcType,
    VideoType? videoType,
    VoidCallback? onReady,
    bool autoFullScreenFlag = false,
  }) async {
    preparePlaybackPlan(
      owner: owner,
      plan: plan,
      live: live,
      isVertical: isVertical,
      aid: aid,
      bvid: bvid,
      cid: cid,
      epid: epid,
      seasonId: seasonId,
      pgcType: pgcType,
      videoType: videoType,
    );
    final result = await owner.load(plan, start: start);
    if (!owner.isActive || !identical(_currentPlan, plan)) return result;
    switch (result.outcome) {
      case LoadOutcome.ready:
        _initVideoFit();
        _prewarmSeekPreview();
        if (autoFullScreenFlag && autoEnterFullScreen) {
          triggerFullScreen(status: true);
        }
        onReady?.call();
      case LoadOutcome.failed:
        dataStatus.value = DataStatus.error;
      case LoadOutcome.deferred:
        break;
      case LoadOutcome.noMedia:
      case LoadOutcome.superseded:
      case LoadOutcome.inactive:
      case LoadOutcome.closed:
        break;
    }
    return result;
  }

  void onPlaybackQueryReady({bool autoFullScreenFlag = false}) {
    _initVideoFit();
    _prewarmSeekPreview();
    if (autoFullScreenFlag && autoEnterFullScreen) {
      triggerFullScreen(status: true);
    }
  }

  // offline
  bool get isFileSource => _currentPlan?.source.isNetwork == false;
  FileSource? get currentFileSource => _currentPlan?.source.fileSource;

  String? shadersDirPath;

  Future<String> get copyShadersToExternalDirectory =>
      _copyShadersToExternalDirectory;

  bool get isAnim => _pgcType == 1 || _pgcType == 4;
  late final Rx<SuperResolutionType> superResolutionType =
      (isAnim ? Pref.superResolutionType : SuperResolutionType.disable).obs;
  final _shaderSourceSize = Rxn<VideoOutputSize>();

  SuperResolutionEligibility get superResolutionAvailability =>
      _superResolutionAvailability;

  Future<void> setShader([SuperResolutionType? type]) => _setShader(type);

  Future<void>? refreshPlayer({
    bool tryNextCdn = false,
    bool automaticRecovery = false,
    PlaybackRecoveryTrack? failedTrack,
  }) => _refreshPlayer(
    tryNextCdn: tryNextCdn,
    automaticRecovery: automaticRecovery,
    failedTrack: failedTrack,
  );

  // 首次加载倍速、shader 与音轨配置均随 PlaybackPlan 提交。

  List<StreamSubscription>? _subscriptions;
  NativePlayer? _listenedPlayer;
  final Set<ValueChanged<Duration>> _coarsePositionListeners = {};
  final Set<ValueChanged<PlayerStatus>> _statusListeners = {};
  int? _lastCoarsePositionBucket;

  Timer? _wakeLockTimer;
  bool _wakeLockHeld = false;
  bool _wakeLockWanted = false;
  Future<void> _wakeLockOperations = Future<void>.value();

  void _setWakeLock(bool enabled) {
    _wakeLockWanted = enabled;
    _wakeLockOperations = _wakeLockOperations.then((_) async {
      while (_wakeLockHeld != _wakeLockWanted) {
        final next = _wakeLockWanted;
        try {
          if (next) {
            await WakelockPlus.enable();
          } else {
            await WakelockPlus.disable();
          }
          _wakeLockHeld = next;
        } catch (error, stackTrace) {
          reportError(error, stackTrace);
          _wakeLockWanted = _wakeLockHeld;
        }
      }
    });
    unawaited(_wakeLockOperations);
  }

  void _startWakeLockTimer() {
    _wakeLockTimer?.cancel();
    _wakeLockTimer = Timer(
      const Duration(milliseconds: 500),
      _stopWakeLock,
    );
  }

  void _stopWakeLockTimer() {
    _wakeLockTimer?.cancel();
    _wakeLockTimer = null;
  }

  void _stopWakeLock() {
    _setWakeLock(false);
    _updatePlaybackState(debugLabel: 'onVideoPaused');
  }

  void _updatePlaybackState({Duration? position, String? debugLabel}) {
    final player = _videoPlayerController;
    if (player == null) return;
    videoPlayerServiceHandler?.onUpdateState(
      playerStatus,
      isBuffering.value,
      isLive,
      position: position ?? player.state.position,
      speed: playbackSpeed,
      loading:
          dataStatus.loading ||
          isVideoStalled.value ||
          audioRecoveryStatus.value == AudioRecoveryStatus.recovering,
      debugLabel: debugLabel,
    );
  }

  Future<void> seek(Duration position, {bool isSeek = false}) =>
      _seek(position, isSeek: isSeek, offerUndo: false);

  Future<void> _seek(
    Duration position, {
    required bool isSeek,
    required bool offerUndo,
  }) async {
    final owner = _activeOwner;
    if (owner == null || !owner.isActive) return;
    final revision = ++_seekRevision;
    _clearSeekUndo();
    final request = _session.requestId;
    final load = _session.loadId;
    bool isCurrent() =>
        revision == _seekRevision &&
        owner.isActive &&
        !isLive &&
        _session.requestId == request &&
        _session.loadId == load &&
        _session.currentSnapshot.phase == PlaybackPhase.ready;

    Duration? origin;
    _audioSeekInProgress = true;
    _audioRecovery?.onPlaybackChanged();
    danmakuDisplay?.seeking?.call();
    final watch = Stopwatch()..start();
    _diagnostics?.event(
      'playback.seek.begin',
      level: DiagnosticLogLevel.debug,
      details: {'targetMs': position.inMilliseconds, 'dragSeek': isSeek},
    );
    try {
      final result = await owner.seek(
        position,
        onSubmitting: offerUndo && !isLive
            ? () {
                // 前一次 seek 确认落点后才采样，避免把相邻跳转累计成一次。
                origin = _observedPosition(_session.currentSnapshot);
              }
            : null,
      );
      final previous = origin;
      if (result.outcome == CommandOutcome.applied &&
          isCurrent() &&
          previous != null &&
          (position - previous).abs() > const Duration(seconds: 30)) {
        _isSeekUndoCurrent = isCurrent;
        _seekUndoTimer = Timer(const Duration(seconds: 4), _clearSeekUndo);
        _seekUndoPosition.value = previous;
      }
      _diagnostics?.event(
        result.outcome == CommandOutcome.applied
            ? 'playback.seek.end'
            : 'playback.seek.notApplied',
        level: DiagnosticLogLevel.debug,
        details: {
          'targetMs': position.inMilliseconds,
          'durationUs': watch.elapsedMicroseconds,
        },
      );
    } catch (e, stack) {
      _diagnostics?.event(
        'playback.seek.failed',
        level: DiagnosticLogLevel.error,
        details: {
          'error': e,
          'stack': stack,
          'targetMs': position.inMilliseconds,
        },
      );
    } finally {
      if (revision == _seekRevision) {
        _audioSeekInProgress = false;
        _publishPlaybackPosition();
        _audioRecovery?.onPlaybackChanged();
      }
    }
  }

  /// 跳转至指定位置
  Future<void> seekTo(
    Duration position, {
    bool isSeek = true,
    bool offerUndo = true,
  }) {
    final owner = _activeOwner;
    if (owner == null || !owner.isActive) return Future.value();
    final target = position < Duration.zero ? Duration.zero : position;
    _heartDuration = target.inSeconds;
    final plan = _currentPlan;
    return _progressProjection.seekWhenDurationKnown(() async {
      if (!owner.isActive || !identical(plan, _currentPlan)) return;
      await _seek(target, isSeek: isSeek, offerUndo: offerUndo);
    });
  }

  Future<void> undoSeek() async {
    final position = _seekUndoPosition.value;
    final isCurrent = _isSeekUndoCurrent?.call() ?? false;
    _clearSeekUndo();
    if (position != null && isCurrent) {
      await seekTo(position, isSeek: false, offerUndo: false);
    }
  }

  void _clearSeekUndo() {
    if (_seekUndoPosition.value == null) return;
    _seekUndoTimer?.cancel();
    _seekUndoTimer = null;
    _isSeekUndoCurrent = null;
    _seekUndoPosition.value = null;
  }

  ({Duration start, Duration end, void Function(Duration) submit})?
  captureTimeSeek() {
    final owner = activePlaybackOwner;
    final snapshot = currentPlaybackSnapshot;
    final duration = _progressProjection.duration;
    if (isLive ||
        owner == null ||
        !_isProjectedLoad(snapshot) ||
        (snapshot.phase != PlaybackPhase.ready &&
            snapshot.phase != PlaybackPhase.ended) ||
        snapshot.capabilities.seekSupport != PlaybackSeekSupport.supported ||
        duration <= Duration.zero) {
      return null;
    }
    final start = snapshot.capabilities.seekStart ?? Duration.zero;
    final seekEnd = snapshot.capabilities.seekEnd;
    final end = seekEnd != null && seekEnd < duration ? seekEnd : duration;
    if (end <= start) return null;
    return (
      start: start,
      end: end,
      submit: (target) {
        final current = currentPlaybackSnapshot;
        if (owner.isActive &&
            snapshot.requestId == current.requestId &&
            snapshot.loadId == current.loadId &&
            _isProjectedLoad(current) &&
            target >= start &&
            target <= end) {
          unawaited(seekTo(target, isSeek: false));
        }
      },
    );
  }

  /// 设置倍速
  Future<void> setPlaybackSpeed(double speed) async {
    final owner = _activeOwner;
    if (owner == null || !owner.isActive) return;
    lastPlaybackSpeed = playbackSpeed;
    final previousSpeed = playbackSpeed;
    if (speed == previousSpeed) return;
    final options = Map<String, String>.of(
      _session.currentSnapshot.configuration.desired.mediaOptions,
    );
    if (!isLive &&
        _currentPlan?.source.isNetwork == true &&
        previousSpeed > 0) {
      final ratio = speed / previousSpeed;
      for (final name in ['cache-secs', 'demuxer-hysteresis-secs']) {
        final value = double.tryParse(options[name] ?? '');
        if (value != null) options[name] = (value * ratio).toStringAsFixed(3);
      }
    }
    await owner.setPlaybackSpeed(speed, mediaOptions: options);
  }

  /// 首次进入和点击播放、重试可能直接加载媒体，绕过 play()。
  /// 同一播放器的自动切片、路由交还仍须等待显式播放。
  Future<void> startWithAudioFocus(
    PlaybackOwner owner,
    Future<void> Function() load, {
    bool initial = false,
  }) async {
    final handler = audioSessionHandler;
    final loss = handler?.androidFocusLossRevision;
    final previous = _session.requestId;
    if (loss == null || (initial && previous != 0)) return load();

    final version = _audioSessionVersion;
    final ownsPage = owner.guard();
    // query 和 load 在返回 Future 之前已接受请求。
    final loading = load();
    final request = _session.requestId;
    await loading;
    if (previous == request || version != _audioSessionVersion) return;
    final loaded = _session.loadId;
    bool current() =>
        ownsPage() &&
        owner.hasLoadedMedia &&
        identical(handler, audioSessionHandler) &&
        handler?.androidFocusLossRevision == loss &&
        request == _session.requestId &&
        loaded == _session.loadId &&
        _session.currentSnapshot.phase == PlaybackPhase.ready &&
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;
    if (!current() || !wantsToPlay) return;
    await _changeAudioSession(
      owner,
      true,
      ++_audioSessionVersion,
      allowFocusReacquisition: true,
      isCurrent: current,
    );
  }

  /// 播放视频
  Future<void> play({
    bool repeat = false,
    bool hideControls = true,
    bool allowFocusReacquisition = true,
  }) async {
    final owner = _activeOwner;
    if (owner == null || !owner.isActive) return;
    final version = ++_audioSessionVersion;
    final handler = audioSessionHandler;
    final loss = handler?.androidFocusLossRevision;
    final ownsPage = owner.guard();
    // 播放时自动隐藏控制条
    controls = !hideControls;
    // repeat为true，将从头播放
    if (repeat || isCompleted) _heartDuration = 0;
    if (repeat && !isCompleted) {
      _clearSeekUndo();
      await owner.seek(Duration.zero);
    }
    // 完播后点击播放会同步接受重开请求，以这次请求为准。
    final playing = owner.setPlaying(true);
    final request = _session.requestId;
    final result = await playing;
    if (result.outcome == CommandOutcome.applied ||
        result.outcome == CommandOutcome.accepted) {
      await _changeAudioSession(
        owner,
        true,
        version,
        allowFocusReacquisition: allowFocusReacquisition && !repeat,
        isCurrent: () =>
            ownsPage() &&
            identical(handler, audioSessionHandler) &&
            loss == handler?.androidFocusLossRevision &&
            request == _session.requestId,
      );
    }
  }

  /// 暂停播放
  Future<void> pause({bool notify = true, bool isInterrupt = false}) async {
    final owner = _activeOwner;
    if (owner == null || !owner.isActive || !notify) return;
    final version = ++_audioSessionVersion;
    final result = await owner.setPlaying(false);

    // 主动暂停时让出音频焦点
    if (!isInterrupt &&
        (result.outcome == CommandOutcome.applied ||
            result.outcome == CommandOutcome.accepted)) {
      await _changeAudioSession(owner, false, version);
    }
  }

  Future<void> _changeAudioSession(
    PlaybackOwner owner,
    bool active,
    int version, {
    bool allowFocusReacquisition = false,
    bool Function()? isCurrent,
  }) {
    final handler = audioSessionHandler;
    if (handler == null) return Future<void>.value();
    bool current() =>
        version == _audioSessionVersion &&
        owner.isActive &&
        identical(owner, _activeOwner) &&
        identical(handler, audioSessionHandler) &&
        _session.currentSnapshot.intent.playing == active &&
        isCurrent?.call() != false;
    late final Future<void> change;
    change = (_audioSessionChange ?? Future<void>.value())
        .then((_) async {
          if (!current()) return;
          try {
            if (!await handler.changeVideoActive(
              this,
              active,
              allowFocusReacquisition: allowFocusReacquisition,
              isCurrent: current,
            )) {
              logger.w('音频会话未接受${active ? '激活' : '释放'}请求');
            }
          } catch (error, stackTrace) {
            // 播放命令已完成，焦点失败只作诊断，不改写播放结果。
            logger.w(
              '音频会话${active ? '激活' : '释放'}失败',
              error: error.runtimeType,
              stackTrace: stackTrace,
            );
          }
        })
        .whenComplete(() {
          if (identical(_audioSessionChange, change)) {
            _audioSessionChange = null;
          }
        });
    return _audioSessionChange = change;
  }

  bool tripling = false;
  bool controlsMenuOpen = false;

  void setControlsMenuOpen(bool value) {
    controlsMenuOpen = value;
    if (value) {
      controls = true;
      _timer?.cancel();
    } else {
      hideTaskControls();
    }
  }

  /// 隐藏控制条
  void hideTaskControls() {
    _timer?.cancel();
    _timer = Timer(showControlDuration, () {
      if (!isSeeking.value && !tripling && !controlsMenuOpen) {
        controls = false;
      }
      _timer = null;
    });
  }

  Object? onSeekStart(int seekFrom) {
    final snapshot = _session.currentSnapshot;
    if (!(_activeOwner?.isActive ?? false) ||
        !_isProjectedLoad(snapshot) ||
        _session.isLoading ||
        snapshot.capabilities.seekSupport == PlaybackSeekSupport.unsupported) {
      return null;
    }
    final token = Object();
    _seekDrag = (
      token: token,
      requestId: _session.requestId,
      loadId: _session.loadId,
    );
    seekPosition.value = seekFrom;
    isSeeking.value = true;
    _audioRecovery?.onPlaybackChanged();
    return token;
  }

  bool isSeekDragCurrent(Object? token) {
    final drag = _seekDrag;
    return drag != null &&
        identical(drag.token, token) &&
        _activeOwner?.isActive == true &&
        !_session.isLoading &&
        _isProjectedLoad(_session.currentSnapshot) &&
        drag.requestId == _session.requestId &&
        drag.loadId == _session.loadId;
  }

  void onSeekUpdate(Object? token, int seconds) {
    if (!isSeekDragCurrent(token)) return;
    if (!isFileSource && showSeekPreview) updatePreviewIndex(seconds);
    seekPosition.value = seconds;
  }

  void onSeekEnd(Object? token, {Duration? target}) {
    if (!isSeekDragCurrent(token)) return;
    _seekDrag = null;
    if (showSeekPreview) hideSeekPreview();
    isSeeking.value = false;
    _audioRecovery?.onPlaybackChanged();
    hideTaskControls();
    if (target != null) unawaited(seekTo(target, isSeek: false));
  }

  final RxBool volumeIndicator = false.obs;
  Timer? volumeTimer;
  bool volumeInterceptEventStream = false;

  final double maxVolume = 1.0;
  Future<void> setVolume(double volume, {bool showIndicator = true}) async {
    volume = roundVolumeRatio(volume.clamp(0.0, maxVolume));
    final changed = this.volume.value != volume;
    final owner = activePlaybackOwner;
    final request = _session.revision;
    var revision = _volumeRevision;
    if (changed ||
        isMuted ||
        _session.currentSnapshot.configuration.applied.volume !=
            volumePercent(volume)) {
      try {
        final changing = _changePlayerVolume(muted: false, volume: volume);
        revision = _volumeRevision;
        await changing;
        if (PlatformUtils.isMobile &&
            identical(owner, activePlaybackOwner) &&
            request == _session.revision) {
          FlutterVolumeController.updateShowSystemUI(false);
          await FlutterVolumeController.setVolume(volume);
        }
      } catch (error, stackTrace) {
        if (revision == _volumeRevision) {
          _reportVolumeFailure(error, stackTrace, owner, request);
        }
      }
    }
    if (revision != _volumeRevision ||
        !identical(owner, activePlaybackOwner) ||
        request != _session.revision) {
      return;
    }
    if (showIndicator) {
      volumeIndicator.value = true;
    }
    volumeInterceptEventStream = true;
    volumeTimer?.cancel();
    volumeTimer = Timer(const Duration(milliseconds: 200), () {
      volumeIndicator.value = false;
      volumeInterceptEventStream = false;
      if (PlatformUtils.isDesktop) {
        setting.put(
          SettingBoxKey.desktopVolume,
          roundVolumeRatio(this.volume.value),
        );
      }
    });
  }

  /// Toggle Change the videofit accordingly
  void toggleVideoFit(VideoFitType value) {
    _prefFit = videoFit.value = value;
    video.put(VideoBoxKey.cacheVideoFit, value.index);
  }

  /// 读取fit
  var _prefFit = VideoFitType.values[Pref.cacheVideoFit];
  void _initVideoFit() {
    if (_isVertical && (_prefFit == .fill || _prefFit.aspectRatio != null)) {
      videoFit.value = .contain;
    } else {
      videoFit.value = _prefFit;
    }
  }

  set controls(bool visible) {
    // 浮层会使画面收到鼠标离开事件；菜单操作期间保持锚点所在的控件栏可见。
    if (!visible && controlsMenuOpen) return;
    showControls.value = visible;
    _timer?.cancel();
    if (visible) {
      hideTaskControls();
    }
  }

  Timer? longPressTimer;
  void cancelLongPressTimer() {
    longPressTimer?.cancel();
    longPressTimer = null;
  }

  /// 设置长按倍速状态 live模式下禁用
  Future<void> setLongPressStatus(bool val) async {
    if (isLive) {
      return;
    }
    if (controlsLock.value) {
      return;
    }
    if (longPressStatus.value == val) {
      return;
    }
    if (val) {
      if (playerStatus.isPlaying) {
        longPressStatus.value = val;
        HapticFeedback.lightImpact();
        await setPlaybackSpeed(
          enableAutoLongPressSpeed ? playbackSpeed * 2 : longPressSpeed,
        );
      }
    } else {
      // if (kDebugMode) debugPrint('$playbackSpeed');
      longPressStatus.value = val;
      await setPlaybackSpeed(lastPlaybackSpeed);
    }
  }

  bool get isCompleted =>
      _activeOwner?.hasLoadedMedia == true &&
      _session.currentSnapshot.phase == PlaybackPhase.ended;

  // 双击播放、暂停
  Future<void> onDoubleTapCenter() async {
    if (!isCompleted && playerStatus.isPlaying) {
      await pause();
    } else {
      await play();
    }
  }

  final RxBool mountSeekBackwardButton = false.obs;
  final RxBool mountSeekForwardButton = false.obs;

  void onDoubleTapSeekBackward() {
    mountSeekBackwardButton.value = true;
  }

  void onDoubleTapSeekForward() {
    mountSeekForwardButton.value = true;
  }

  void onForward(Duration duration) {
    onForwardBackward(videoPlayerController!.state.position + duration);
  }

  void onBackward(Duration duration) {
    onForwardBackward(videoPlayerController!.state.position - duration);
  }

  void onForwardBackward(Duration duration) {
    seekTo(
      duration.clamp(Duration.zero, videoPlayerController!.state.duration),
      isSeek: false,
    );
  }

  void doubleTapFuc(DoubleTapType type) {
    if (!enableQuickDouble) {
      onDoubleTapCenter();
      return;
    }
    switch (type) {
      case DoubleTapType.left:
        // 双击左边区域 👈
        onDoubleTapSeekBackward();
        break;
      case DoubleTapType.center:
        onDoubleTapCenter();
        break;
      case DoubleTapType.right:
        // 双击右边区域 👈
        onDoubleTapSeekForward();
        break;
    }
  }

  /// 关闭控制栏
  void onLockControl(bool val) {
    feedBack();
    controlsLock.value = val;
    if (!val && showControls.value) {
      showControls.refresh();
    }
    controls = !val;
  }

  double screenRatio = 0.0;
  bool isManualFS = true;
  late final FullScreenMode mode = Pref.fullScreenMode;
  late final horizontalScreen = Pref.horizontalScreen;
  late final removeSafeArea = Pref.removeSafeArea;

  Future<void>? changeOrientation({
    required bool isVertical,
    DeviceOrientation? orientation,
  }) => _changeOrientation(isVertical: isVertical, orientation: orientation);

  // 全屏
  bool _fsProcessing = false;
  bool? _fsTarget;
  Completer<void>? _fsDrain;
  ({
    bool status,
    bool inAppFullScreen,
    DeviceOrientation? orientation,
    bool isManualFS,
  })?
  _fsPending;

  Future<void> triggerFullScreen({
    bool status = true,
    bool inAppFullScreen = false,
    DeviceOrientation? orientation,
    bool isManualFS = true,
  }) => _triggerFullScreen(
    status: status,
    inAppFullScreen: inAppFullScreen,
    orientation: orientation,
    isManualFS: isManualFS,
  );

  void addCoarsePositionListener(ValueChanged<Duration> listener) {
    if (_activeOwner?.isActive != true) return;
    _coarsePositionListeners.add(listener);
  }

  void removeCoarsePositionListener(ValueChanged<Duration> listener) {
    _coarsePositionListeners.remove(listener);
  }

  void addStatusLister(ValueChanged<PlayerStatus> listener) {
    if (_activeOwner?.isActive != true) return;
    _statusListeners.add(listener);
  }

  void removeStatusLister(ValueChanged<PlayerStatus> listener) =>
      _statusListeners.remove(listener);

  // 记录播放记录
  Future<void>? makeHeartBeat(
    int progress, {
    HeartBeatType type = .playing,
    bool isManual = false,
    dynamic aid,
    dynamic bvid,
    dynamic cid,
    dynamic epid,
    dynamic seasonId,
    dynamic pgcType,
    VideoType? videoType,
  }) {
    final account = Accounts.heartbeat;
    if (isLive ||
        !account.isLogin ||
        Pref.historyPause ||
        !enableHeart ||
        progress == 0 ||
        (playerStatus.isPaused && !isManual)) {
      return null;
    }

    Future<void> send() async {
      // 进度上报不打断播放；HTTP 层保留失败与待确认结果，写入不自动重试。
      await VideoHttp.heartBeat(
        account: account,
        aid: aid ?? _aid,
        bvid: bvid ?? _bvid,
        cid: cid ?? this.cid,
        progress: progress,
        epid: epid ?? _epid,
        seasonId: seasonId ?? _seasonId,
        subType: pgcType ?? _pgcType,
        videoType: videoType ?? _videoType,
      );
    }

    switch (type) {
      case .playing:
        if (progress - _heartDuration >= 5) {
          _heartDuration = progress;
          return send();
        }
      case .status:
        if (progress - _heartDuration >= 2) {
          _heartDuration = progress;
          return send();
        }
      case .completed:
        if (playerStatus.isCompleted &&
            (durationInMilliseconds - positionInMilliseconds) <= 1000) {
          progress = -1;
        }
        return send();
    }
    return null;
  }

  void setPlayRepeat(PlayRepeat type) {
    playRepeat = type;
    if (!tempPlayerConf) video.put(VideoBoxKey.playRepeat, type.index);
  }

  void putSubtitleSettings() {
    setting.putAllNE({
      SettingBoxKey.subtitleFontScale: subtitleFontScale,
      SettingBoxKey.subtitleFontScaleFS: subtitleFontScaleFS,
      SettingBoxKey.subtitlePaddingH: subtitlePaddingH,
      SettingBoxKey.subtitlePaddingB: subtitlePaddingB,
      SettingBoxKey.subtitleBgOpacity: subtitleBgOpacity,
      SettingBoxKey.subtitleStrokeWidth: subtitleStrokeWidth,
      SettingBoxKey.subtitleFontWeight: subtitleFontWeight,
    });
  }

  bool _isCloseAll = false;
  bool get isCloseAll => _isCloseAll;

  Future<void>? resetScreenRotation() => _resetScreenRotation();

  void onCloseAll() {
    _isCloseAll = true;
    if (PlatformUtils.isDesktop) {
      unawaited(triggerFullScreen(status: false));
    }
    Get.until((route) => route.isFirst);
  }

  void setContinuePlayInBackground() {
    continuePlayInBackground.toggle();
    if (!tempPlayerConf) {
      setting.put(
        SettingBoxKey.continuePlayInBackground,
        continuePlayInBackground.value,
      );
    }
  }

  late final previewCache = PreviewImageCache();
  late final showSeekPreview = Pref.showSeekPreview;
  late final seekPreviewFrame = Rxn<SeekPreviewFrame>();
  late final _previewTimeline = SeekPreviewTimeline(
    (frame) => seekPreviewFrame.value = frame,
  );

  void updatePreviewIndex(int seconds) {
    final scope = _seekPreviewScope();
    if (scope == null) return;
    _previewTimeline.select(
      scope.source,
      seconds,
      isCurrent: scope.isCurrent,
    );
  }

  void _prewarmSeekPreview() {
    if (currentPlaybackSnapshot.phase != PlaybackPhase.ready) return;
    final scope = _seekPreviewScope();
    if (scope == null) return;
    _previewTimeline.prewarm(
      scope.source,
      isCurrent: scope.isCurrent,
      canStart: () => currentPlaybackSnapshot.phase == PlaybackPhase.ready,
    );
  }

  ({SeekPreviewSource source, bool Function() isCurrent})? _seekPreviewScope() {
    final owner = activePlaybackOwner;
    final bvid = _bvid;
    final cid = this.cid;
    if (!showSeekPreview ||
        isLive ||
        isFileSource ||
        bvid == null ||
        cid == null ||
        owner == null) {
      return null;
    }
    final ownsPlayback = owner.guard();
    final plan = _currentPlan;
    return (
      source: (bvid: bvid, cid: cid),
      isCurrent: () => ownsPlayback() && identical(_currentPlan, plan),
    );
  }

  void hideSeekPreview() => _previewTimeline.hide();

  void _clearPreview() {
    _previewTimeline.clear();
    previewCache.clear();
  }

  bool _takingScreenshot = false;
  Future<void> takeScreenshot() async {
    if (_takingScreenshot) return;
    final requestCid = cid;
    final requestBvid = _bvid;
    final route = Get.rawRoute;
    _takingScreenshot = true;
    try {
      await _showScreenshot();
    } catch (error, stackTrace) {
      logger.w('播放器截图失败', error: error.runtimeType, stackTrace: stackTrace);
      if (!_facadeDisposed &&
          requestCid == cid &&
          requestBvid == _bvid &&
          route?.isCurrent == true) {
        SmartDialog.showToast('截图失败，请重试');
      }
    } finally {
      _takingScreenshot = false;
    }
  }

  void onPopInvokedWithResult(bool didPop, Object? result) =>
      _onPopInvokedWithResult(didPop, result);
}
