part of 'controller.dart';

extension _PlayerWindow on PlPlayerController {
  void _pauseForMinimizedWindow() {
    if (!pauseOnMinimize.value || !playerStatus.isPlaying) return;
    final owner = activePlaybackOwner;
    if (owner == null) return;
    if (!identical(_minimizedWindowOwner, owner)) {
      _releaseMinimizedWindow();
    }
    _minimizedWindowOwner = owner;
    _minimizedWindowToken ??= owner.acquireInhibitor(
      PlaybackInhibitorSource.system,
    );
  }

  void _releaseMinimizedWindow() {
    final owner = _minimizedWindowOwner;
    final token = _minimizedWindowToken;
    _minimizedWindowOwner = null;
    _minimizedWindowToken = null;
    if (owner != null && token != null) {
      unawaited(owner.releaseInhibitor(token));
    }
  }

  Future<void> _notifyDesktopFramePresented(int loadId) async {
    final snapshot = currentPlaybackSnapshot;
    if (!isDesktopPip ||
        _desktopWindowPresented ||
        snapshot.loadId != loadId ||
        snapshot.phase != PlaybackPhase.ready ||
        snapshot.actual.playing != true ||
        (!onlyPlayAudio.value &&
            snapshot.capabilities.hasVideo != false &&
            !videoFramePresented.value)) {
      return;
    }
    _desktopWindowPresented = true;
    try {
      await DesktopPlaybackWindows.instance.playerReady();
    } catch (_) {
      await DesktopPlaybackWindows.instance.failPlayerWindow();
    }
  }

  Future<void> _openDesktopWindow() async {
    if (openingDesktopWindow || desktopPlaybackRequest == null) return;
    _openingDesktopWindow.value = true;
    final owner = _activeOwner;
    try {
      await DesktopPlaybackWindows.instance.open(
        desktopPlaybackRequest!(),
        volume: volume.value,
      );
      if (owner != null && owner.isActive && identical(_activeOwner, owner)) {
        await owner.setPlaying(false);
      }
    } catch (error, stackTrace) {
      logger.w('播放窗口启动失败', error: error.runtimeType, stackTrace: stackTrace);
      SmartDialog.showToast('播放窗口启动失败，请重试');
    } finally {
      _openingDesktopWindow.value = false;
    }
  }

  void _toggleDesktopPip() {
    if (isDesktopPip) {
      exitDesktopPip();
    } else {
      openDesktopWindow();
    }
  }

  void _enterPip({bool autoEnter = false}) {
    if (videoPlayerController case NativePlayer(:final state)) {
      PageUtils.enterPip(
        autoEnter: autoEnter,
        width: state.width == 0 ? width : state.width,
        height: state.height == 0 ? height : state.height,
        isLive: isLive,
        isPlaying: playerStatus.isPlaying,
      );
    }
  }

  void _disableAutoEnterPip() {
    if (_isAutoEnterPip) {
      PiliAndroidHelper.disableAutoEnterPip();
    }
  }

  void _onOrientationChanged(OrientationParams param) {
    _orientation = param.orientation;
    final orientation = param.orientation;
    final isFullScreen = this.isFullScreen.value;
    if (checkIsAutoRotate &&
        param.isAutoRotate != true &&
        (!isFullScreen ||
            _isVertical ||
            orientation == .portraitUp ||
            orientation == .portraitDown)) {
      return;
    }
    switch (orientation) {
      case .portraitUp:
        if (!_isVertical && controlsLock.value) return;
        if (!horizontalScreen && !_isVertical && isFullScreen) {
          if (!isManualFS) {
            triggerFullScreen(status: false, orientation: orientation);
          }
        } else {
          portraitUpMode();
        }
      case .portraitDown:
        if (!horizontalScreen) return;
        if (!_isVertical && controlsLock.value) return;
        portraitDownMode();
      case .landscapeLeft:
        if (!horizontalScreen && !isFullScreen) {
          triggerFullScreen(orientation: orientation, isManualFS: false);
        } else {
          landscapeLeftMode();
        }
      case .landscapeRight:
        if (!horizontalScreen && !isFullScreen) {
          triggerFullScreen(orientation: orientation, isManualFS: false);
        } else {
          landscapeRightMode();
        }
    }
  }

  void _onUserLeaveHint() {
    if (autoPiP &&
        playerStatus.isPlaying &&
        PlPlayerController._isCurrVideoPage) {
      enterPip();
    }
  }

  void _setFullScreen(bool val) {
    isFullScreen.value = val;
    updateSubtitleStyle();
  }

  Future<void>? _changeOrientation({
    required bool isVertical,
    DeviceOrientation? orientation,
  }) {
    if (orientation == null && (mode == .none || mode == .gravity)) {
      return null;
    }
    if (orientation == null &&
        (mode == .vertical ||
            (mode == .auto && isVertical) ||
            (mode == .ratio && (isVertical || screenRatio < kScreenRatio)))) {
      return portraitUpMode();
    } else {
      // https://github.com/flutter/flutter/issues/73651
      // https://github.com/flutter/flutter/issues/183708
      if (Platform.isAndroid) {
        if ((orientation ?? _orientation) == .landscapeRight) {
          return landscapeRightMode();
        } else {
          return landscapeLeftMode();
        }
      } else {
        if (orientation == .landscapeLeft) {
          return landscapeLeftMode();
        } else {
          return landscapeRightMode();
        }
      }
    }
  }

  Future<void> _triggerFullScreen({
    bool status = true,
    bool inAppFullScreen = false,
    DeviceOrientation? orientation,
    bool isManualFS = true,
  }) async {
    final requested = (
      status: status,
      inAppFullScreen: inAppFullScreen,
      orientation: orientation,
      isManualFS: isManualFS,
    );
    if (_fsProcessing) {
      // 同一目标不重复提交；反向请求保留到当前原生切换完成之后。
      _fsPending = status == _fsTarget ? null : requested;
      if (status != _fsTarget) await _fsDrain!.future;
      return;
    }
    if (isFullScreen.value == status) return;
    _fsProcessing = true;
    final drain = _fsDrain = Completer<void>();
    var next = requested;
    try {
      while (true) {
        _fsTarget = next.status;
        final previous = isFullScreen.value;
        if (previous != next.status) {
          this.isManualFS = next.isManualFS;
          var applied = false;
          final previousSystemBar = showSystemBar_;
          try {
            if (Platform.isWindows &&
                next.status &&
                (isDesktopPip || !next.inAppFullScreen)) {
              // 先提交全屏布局，再放大原生窗口，避免旧布局被拉伸。
              _setFullScreen(true);
              await SchedulerBinding.instance.endOfFrame;
            }
            if (next.status) {
              if (PlatformUtils.isMobile) {
                await hideSystemBar();
                await changeOrientation(
                  isVertical: isVertical,
                  orientation: next.orientation,
                );
                applied = true;
              } else {
                applied = await enterDesktopFullScreen(
                  inAppFullScreen: next.inAppFullScreen && !isDesktopPip,
                );
              }
            } else {
              if (PlatformUtils.isMobile) {
                if (!removeSafeArea) await showSystemBar();
                if (next.orientation != null || mode != .none) {
                  await resetScreenRotation();
                }
                applied = true;
              } else {
                applied = await exitDesktopFullScreen();
              }
            }
          } catch (error, stackTrace) {
            if (PlatformUtils.isMobile && showSystemBar_ != previousSystemBar) {
              try {
                if (previousSystemBar) {
                  await showSystemBar();
                } else {
                  await hideSystemBar();
                }
              } catch (restoreError, restoreStack) {
                logger.w(
                  '恢复系统栏失败',
                  error: restoreError,
                  stackTrace: restoreStack,
                );
              }
            }
            logger.w('切换全屏失败', error: error, stackTrace: stackTrace);
          } finally {
            final confirmed = applied ? next.status : previous;
            if (isFullScreen.value != confirmed) _setFullScreen(confirmed);
          }
        }
        final pending = _fsPending;
        _fsPending = null;
        if (pending == null) break;
        next = pending;
      }
    } finally {
      _fsTarget = null;
      _fsProcessing = false;
      _fsDrain = null;
      drain.complete();
    }
  }

  Future<void>? _resetScreenRotation() {
    if (horizontalScreen) {
      return fullMode();
    } else {
      return portraitUpMode();
    }
  }

  void _onPopInvokedWithResult(bool didPop, Object? result) {
    if (didPop) {
      if (playerStatus.isPlaying) {
        pause();
      }

      if (Platform.isAndroid) {
        _disableAutoEnterPip();
        if (!setSystemBrightness) {
          ScreenBrightnessPlatform.instance.resetApplicationScreenBrightness();
        }
      }

      return;
    }

    if (controlsLock.value) {
      onLockControl(false);
      return;
    }
    if (isFullScreen.value) {
      triggerFullScreen(status: false);
      return;
    }
    if (isDesktopPip) {
      exitDesktopPip();
      return;
    }
    Get.back();
  }
}
