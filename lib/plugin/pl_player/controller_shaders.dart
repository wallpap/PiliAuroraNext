part of 'controller.dart';

extension _PlayerShaders on PlPlayerController {
  Future<String> get _copyShadersToExternalDirectory async {
    if (shadersDirPath != null) {
      return shadersDirPath!;
    }

    return shadersDirPath = await AssetUtils.getOrCopy(
      'assets/shaders',
      Assets.mpvAnime4KShaders.followedBy(Assets.mpvAnime4KShadersLite),
      path.join(appSupportDirPath, 'anime_shaders'),
    );
  }

  VideoOutputSize? get _shaderDisplaySize {
    final display =
        WidgetsBinding.instance.platformDispatcher.views.firstOrNull?.display;
    return (display == null
            ? null
            : VideoOutputSizePolicy.physicalDisplaySize(display.size)) ??
        (Platform.isAndroid ? AndroidVideoOutputLimit.detected : null);
  }

  SuperResolutionEligibility get _superResolutionAvailability =>
      superResolutionEligibility(
        source: _shaderSourceSize.value,
        display: _shaderDisplaySize,
      );

  PlaybackConfiguration _configurationForPlaybackPlan(PlaybackPlan plan) =>
      superResolutionConfigurationForPlan(plan, display: _shaderDisplaySize);

  Future<void> _setShader([SuperResolutionType? type]) async {
    final owner = _activeOwner;
    final requested = type ?? superResolutionType.value;
    final eligibility = superResolutionAvailability;
    // 显式选择在接触播放器前拒绝，保留当前档位和连续播放状态。
    if (type != null &&
        type != SuperResolutionType.disable &&
        eligibility != SuperResolutionEligibility.allowed) {
      return;
    }
    if (type != null &&
        type == superResolutionType.value &&
        _shaderPendingOwner == null) {
      return;
    }
    final rejected =
        requested != SuperResolutionType.disable &&
        eligibility == SuperResolutionEligibility.resolutionTooHigh;
    final mode = rejected ? SuperResolutionType.disable : requested;
    if (rejected) {
      _diagnostics?.event(
        'shader.update.rejected',
        details: {
          'reason': 'source-exceeds-display',
          'source': _shaderSourceSize.value,
          'display': _shaderDisplaySize,
        },
      );
    }
    Future<void> confirmMode() async {
      superResolutionType.value = mode;
      if (!rejected && type != null && isAnim && !tempPlayerConf) {
        try {
          await setting.put(SettingBoxKey.superResolutionType, mode.index);
        } catch (error, stackTrace) {
          logger.w(
            '超分已设置，偏好保存失败',
            error: error.runtimeType,
            stackTrace: stackTrace,
          );
        }
      }
    }

    if (owner == null || !owner.isActive) {
      await confirmMode();
      return;
    }
    if (identical(_shaderPendingOwner, owner) && _shaderPendingMode == mode) {
      return;
    }
    final requestGeneration = ++_shaderRequestGeneration;
    _shaderPendingOwner = owner;
    _shaderPendingMode = mode;
    final shaders = mode == SuperResolutionType.efficiency
        ? Assets.mpvAnime4KShadersLite
        : Assets.mpvAnime4KShaders;
    _diagnostics?.event(
      'shader.update.requested',
      details: {'mode': mode.name},
    );
    try {
      final List<String> paths;
      if (mode == SuperResolutionType.disable ||
          eligibility == SuperResolutionEligibility.unknownSize) {
        paths = const [];
      } else {
        final base = await copyShadersToExternalDirectory;
        paths = shaders.map((shader) => path.join(base, shader)).toList();
      }
      if (requestGeneration != _shaderRequestGeneration ||
          !owner.isActive ||
          !identical(owner, _activeOwner)) {
        return;
      }
      final currentShaders =
          _session.currentSnapshot.configuration.applied.shaders;
      if (!_sameShaderPaths(currentShaders, paths)) {
        final result = await owner.setShader(paths);
        if (requestGeneration != _shaderRequestGeneration ||
            !owner.isActive ||
            !identical(owner, _activeOwner)) {
          return;
        }
        if (result.outcome != CommandOutcome.applied &&
            result.outcome != CommandOutcome.accepted) {
          _diagnostics?.event(
            'shader.update.failed',
            level: DiagnosticLogLevel.warning,
            details: {
              'mode': mode.name,
              'outcome': result.outcome.name,
              'failure': result.failure,
            },
          );
          if (type != null) SmartDialog.showToast('超分设置未完成，请重试');
          return;
        }
      }
      await confirmMode();
      _diagnostics?.event(
        'shader.update.completed',
        details: {'mode': mode.name, 'shaderCount': paths.length},
      );
    } catch (error, stackTrace) {
      logger.w('超分资源准备失败', error: error.runtimeType, stackTrace: stackTrace);
      _diagnostics?.event(
        'shader.update.failed',
        level: DiagnosticLogLevel.warning,
        details: {'mode': mode.name, 'error': error},
      );
      if (type != null &&
          requestGeneration == _shaderRequestGeneration &&
          owner.isActive &&
          identical(owner, _activeOwner)) {
        SmartDialog.showToast('超分资源准备失败，请重试');
      }
    } finally {
      if (requestGeneration == _shaderRequestGeneration) {
        _shaderPendingOwner = null;
        _shaderPendingMode = null;
      }
    }
  }

  bool _sameShaderPaths(List<String> left, List<String> right) {
    if (left.length != right.length) return false;
    for (var index = 0; index < left.length; index++) {
      if (left[index] != right[index]) return false;
    }
    return true;
  }
}
