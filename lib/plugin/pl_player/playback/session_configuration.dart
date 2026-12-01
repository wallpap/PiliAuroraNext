part of 'playback_session.dart';

extension _SessionConfiguration on PlaybackSession {
  PlaybackPlan _mergeConfigChangesSinceAcceptance(
    _AcceptedRequest request,
    PlaybackPlan plan,
  ) {
    final config = _configurationDuringLoad(request, plan);
    final merged = plan.withConfiguration(config);
    request.finalPlan = merged;
    _desiredConfiguration = config;
    return merged;
  }

  PlaybackConfiguration _configurationDuringLoad(
    _AcceptedRequest request,
    PlaybackPlan plan,
  ) {
    var result = plan.configuration;
    bool changed(PlaybackConfigurationKey key) =>
        (_configurationRevisions[key] ?? 0) >
        (request.configurationRevisionsAtAcceptance[key] ?? 0);
    final desired = _desiredConfiguration;
    if (changed(PlaybackConfigurationKey.audioOnly)) {
      result = result.copyWith(audioOnly: desired.audioOnly);
    }
    if (changed(PlaybackConfigurationKey.playbackSpeed)) {
      result = result.copyWith(playbackSpeed: desired.playbackSpeed);
    }
    if (changed(PlaybackConfigurationKey.volume)) {
      result = result.copyWith(volume: desired.volume);
    }
    if (changed(PlaybackConfigurationKey.muted)) {
      result = result.copyWith(muted: desired.muted);
    }
    if (changed(PlaybackConfigurationKey.decoder)) {
      result = result.copyWith(hwdec: desired.hwdec);
    }
    if (changed(PlaybackConfigurationKey.audioTrack)) {
      result = result.copyWith(
        audioTrackId: desired.audioTrackId,
        clearAudioTrack: desired.audioTrackId == null,
      );
    }
    if (changed(PlaybackConfigurationKey.videoTrack)) {
      result = result.copyWith(
        videoTrackId: desired.videoTrackId,
        clearVideoTrack: desired.videoTrackId == null,
      );
    }
    if (changed(PlaybackConfigurationKey.subtitleTrack)) {
      result = result.copyWith(
        subtitleTrack: desired.subtitleTrack,
        clearSubtitleTrack: desired.subtitleTrack == null,
      );
    }
    if (changed(PlaybackConfigurationKey.shaders)) {
      result = result.copyWith(shaders: desired.shaders);
    }
    if (changed(PlaybackConfigurationKey.mediaOptions)) {
      result = result.copyWith(mediaOptions: desired.mediaOptions);
    }
    return configurationForPlan?.call(plan.withConfiguration(result)) ?? result;
  }

  Future<CommandResult> _setConfiguration(
    PlaybackOwner owner,
    PlaybackConfigurationKey key,
    PlaybackOperationSlot slot,
    PlaybackConfiguration Function(PlaybackConfiguration current) update, {
    Set<PlaybackConfigurationKey> alsoChanged = const {},
  }) {
    final rejection = _rejectCommand(owner);
    if (rejection != null) return Future.value(rejection);
    if (_currentPlan == null && _acceptedRequest == null) {
      return Future.value(const CommandResult.noMedia());
    }
    final current = _desiredConfiguration;
    final desired = update(current);
    final changedKeys = <PlaybackConfigurationKey>{key, ...alsoChanged};
    if (_sameConfiguration(current, desired)) {
      if (changedKeys.any(_configurationPending.contains)) {
        return Future.value(const CommandResult.accepted());
      }
      var appliedWithDesiredKeys = _appliedConfiguration;
      for (final changedKey in changedKeys) {
        appliedWithDesiredKeys = _copyConfigurationKey(
          appliedWithDesiredKeys,
          desired,
          changedKey,
        );
      }
      if (_sameConfiguration(appliedWithDesiredKeys, _appliedConfiguration)) {
        return Future.value(const CommandResult.applied());
      }
    }
    _desiredConfiguration = desired;
    if (owner._retryPlan case final plan?) {
      owner._retryPlan = plan.withConfiguration(
        changedKeys.fold(
          plan.configuration,
          (configuration, key) =>
              _copyConfigurationKey(configuration, desired, key),
        ),
      );
    }
    final revisions = <PlaybackConfigurationKey, int>{};
    for (final changedKey in changedKeys) {
      final revision = (_configurationRevisions[changedKey] ?? 0) + 1;
      _configurationRevisions[changedKey] = revision;
      _configurationPending.add(changedKey);
      revisions[changedKey] = revision;
    }
    _publish();
    if (_phase != PlaybackPhase.ready) {
      return Future.value(const CommandResult.accepted());
    }
    if (owner._requiresLoad && !identical(_acceptedRequest?.owner, owner)) {
      return Future.value(const CommandResult.accepted());
    }
    if (_requiresConfigurationReload(key)) {
      return _reloadForConfiguration(owner);
    }
    final request = _requestId;
    final load = _loadId;
    final deadline = _now() + commandBudget;
    final operation = _operations.submit<PlaybackRuntimeCommandResult>(
      slot: slot,
      deadline: deadline,
      operation: (context) async {
        if (!_isCommandCurrent(owner, request, load) || !context.isCurrent()) {
          throw const _PlaybackSuperseded();
        }
        final target = key == PlaybackConfigurationKey.playbackSpeed
            ? (
                speed: _desiredConfiguration.playbackSpeed,
                mediaOptions: _desiredConfiguration.mediaOptions,
              )
            : _configurationValue(key, _desiredConfiguration);
        final commandContext = PlaybackExecutionContext(
          requestId: request,
          runtimeId: _runtime.runtimeId,
          loadId: load,
          deadline: context.deadline,
          monotonicNow: _now,
          cancelled: Future<void>.value(),
          registerCancellation: (_) {},
          isCurrent: () =>
              _isCommandCurrent(owner, request, load) &&
              revisions.entries.every(
                (entry) => _configurationRevisions[entry.key] == entry.value,
              ) &&
              context.isCurrent(),
        );
        final result = await _runConfigurationCommand(
          key,
          target,
          commandContext,
        );
        if (commandContext.isCurrent() &&
            result.failure == null &&
            result.applied) {
          for (final changedKey in changedKeys) {
            _appliedConfiguration = _copyConfigurationKey(
              _appliedConfiguration,
              _desiredConfiguration,
              changedKey,
            );
            if (_configurationRevisions[changedKey] == revisions[changedKey]) {
              _configurationPending.remove(changedKey);
            }
          }
          if (_currentPlan case final plan?) {
            _currentPlan = plan.withConfiguration(_desiredConfiguration);
          }
          _publish();
        }
        return result;
      },
    );
    return operation.then((result) {
      if (request == _requestId && load == _loadId) {
        var changed = false;
        for (final entry in revisions.entries) {
          if (_configurationRevisions[entry.key] == entry.value) {
            changed = _configurationPending.remove(entry.key) || changed;
          }
        }
        if (changed) _publish();
      }
      return _commandResult(result, key.name, PlaybackStage.observing);
    });
  }

  Future<PlaybackRuntimeCommandResult> _runConfigurationCommand(
    PlaybackConfigurationKey key,
    Object? target,
    PlaybackExecutionContext context,
  ) => switch (key) {
    PlaybackConfigurationKey.audioOnly => _runtime.setAudioOnly(
      target! as bool,
      context,
    ),
    PlaybackConfigurationKey.playbackSpeed => _runtime.setPlaybackSpeed(
      (target! as ({double speed, Map<String, String> mediaOptions})).speed,
      (target as ({double speed, Map<String, String> mediaOptions}))
          .mediaOptions,
      context,
    ),
    PlaybackConfigurationKey.volume => _runtime.setVolume(
      target! as double,
      context,
    ),
    PlaybackConfigurationKey.muted => _runtime.setMuted(
      target! as bool,
      context,
    ),
    PlaybackConfigurationKey.decoder => _runtime.setDecoder(
      PlaybackDecoder(target! as String, kind: PlaybackDecoderKind.custom),
      context,
    ),
    PlaybackConfigurationKey.audioTrack => _runtime.setAudioTrack(
      target as int?,
      context,
    ),
    PlaybackConfigurationKey.subtitleTrack => _runtime.setSubtitleTrack(
      target as PlaybackSubtitleTrack?,
      context,
    ),
    PlaybackConfigurationKey.shaders => _runtime.setShader(
      target! as List<String>,
      context,
    ),
    PlaybackConfigurationKey.videoTrack ||
    PlaybackConfigurationKey.mediaOptions => Future.value(
      PlaybackRuntimeCommandResult(
        applied: false,
        failure: PlaybackFailure(
          category: PlaybackFailureCategory.capability,
          operation: key.name,
          stage: PlaybackStage.observing,
          recoverable: false,
          cause: '该配置仅可在下一份完整播放计划中应用。',
        ),
      ),
    ),
  };

  bool _requiresConfigurationReload(PlaybackConfigurationKey key) {
    // 活跃解码链切换 VO 会在补偿 seek 前消费旧缓存包。先走卸载屏障，
    // 在下一次 open 前重建渲染器，避免依赖 mpv 的本地时序补丁。
    if (key == PlaybackConfigurationKey.shaders &&
        _runtime.shaderChangeRequiresRendererReset) {
      return true;
    }
    final plan = _currentPlan;
    if (plan?.timeline.kind != PlaybackTimelineKind.live ||
        _capabilities.seekSupport == PlaybackSeekSupport.supported) {
      return false;
    }
    return switch (key) {
      PlaybackConfigurationKey.decoder ||
      PlaybackConfigurationKey.audioOnly => true,
      _ => false,
    };
  }

  Future<CommandResult> _reloadForConfiguration(PlaybackOwner owner) async {
    final plan = _currentPlan;
    if (plan == null) return const CommandResult.noMedia();
    final reloadPlan = _planForReload(plan);
    final result = await _load(
      owner,
      reloadPlan,
      start: PlaybackStartPolicy.preserve,
      retainRequestId: true,
      preservePendingConfiguration: true,
    );
    return _loadCommandResult(result, 'configuration-reload');
  }

  CommandResult _loadCommandResult(LoadResult result, String operation) {
    return switch (result.outcome) {
      LoadOutcome.ready => const CommandResult.applied(),
      LoadOutcome.noMedia => const CommandResult.noMedia(),
      LoadOutcome.deferred => const CommandResult.accepted(),
      LoadOutcome.superseded => const CommandResult.superseded(),
      LoadOutcome.inactive => const CommandResult.inactive(),
      LoadOutcome.closed => const CommandResult.closed(),
      LoadOutcome.failed =>
        result.failure == null
            ? CommandResult.failed(
                PlaybackFailure(
                  category: PlaybackFailureCategory.unknown,
                  operation: operation,
                  stage: _stage,
                  recoverable: false,
                  cause: '重载失败，但运行时未提供失败详情。',
                ),
              )
            : CommandResult.failed(result.failure!),
    };
  }

  Object? _configurationValue(
    PlaybackConfigurationKey key,
    PlaybackConfiguration config,
  ) => switch (key) {
    PlaybackConfigurationKey.audioOnly => config.audioOnly,
    PlaybackConfigurationKey.playbackSpeed => config.playbackSpeed,
    PlaybackConfigurationKey.volume => config.volume,
    PlaybackConfigurationKey.muted => config.muted,
    PlaybackConfigurationKey.decoder => config.hwdec,
    PlaybackConfigurationKey.audioTrack => config.audioTrackId,
    PlaybackConfigurationKey.videoTrack => config.videoTrackId,
    PlaybackConfigurationKey.subtitleTrack => config.subtitleTrack,
    PlaybackConfigurationKey.shaders => config.shaders,
    PlaybackConfigurationKey.mediaOptions => config.mediaOptions,
  };

  PlaybackPlan _planForReload(PlaybackPlan plan) {
    // 状态快照按状态变化发布，续播位置在真正提交重载时向运行时采样。
    final sameMedia =
        identical(_lastLoadOwner, _activeOwner) &&
        _lastLoadPlan?.contentKey == plan.contentKey;
    final position = plan.timeline.kind == PlaybackTimelineKind.live
        ? null
        : sameMedia && _completedLoadId == _loadId
        ? Duration.zero
        : (sameMedia && _runtimePositionAvailable
                  ? _runtime.position ?? _actual.position
                  : null) ??
              (sameMedia
                  ? _lastLoadPlan?.reloadPosition ??
                        _lastLoadPlan?.startPosition
                  : null) ??
              plan.reloadPosition ??
              plan.startPosition;
    return _normalizeResumePlan(
      PlaybackPlan(
        contentKey: plan.contentKey,
        source: plan.source,
        timeline: plan.timeline,
        configuration: sameMedia ? _desiredConfiguration : plan.configuration,
        startPosition: position,
        reloadPosition: position,
        metadata: plan.metadata,
      ),
    );
  }

  PlaybackPlan _normalizeResumePlan(PlaybackPlan plan) {
    final observed = _observedDurationContentKey == plan.contentKey
        ? _observedDuration
        : null;
    final duration = observed ?? plan.timeline.duration;
    Duration? normalize(Duration? position) {
      if (plan.timeline.kind == PlaybackTimelineKind.live) return null;
      if (position == null) return null;
      if (position < Duration.zero ||
          (duration != null &&
              duration > Duration.zero &&
              position >= duration)) {
        return Duration.zero;
      }
      return position;
    }

    return PlaybackPlan(
      contentKey: plan.contentKey,
      source: plan.source,
      timeline: plan.timeline,
      configuration: plan.configuration,
      startPosition: normalize(plan.startPosition),
      reloadPosition: normalize(plan.reloadPosition),
      metadata: plan.metadata,
    );
  }

  Future<CommandResult> _reloadAudio(PlaybackOwner owner) async {
    final rejection = _rejectCommand(owner);
    if (rejection != null) return rejection;
    if (_currentPlan == null) return const CommandResult.noMedia();
    if (owner._requiresLoad || _phase != PlaybackPhase.ready) {
      return const CommandResult.notReady();
    }
    final request = _requestId;
    final load = _loadId;
    final result = await _operations.submit<PlaybackRuntimeCommandResult>(
      slot: PlaybackOperationSlot.audioTrack,
      deadline: _now() + commandBudget,
      operation: (operation) async {
        bool isCurrent() =>
            _isCommandCurrent(owner, request, load) && operation.isCurrent();
        if (!isCurrent()) throw const _PlaybackSuperseded();
        final result = await _runtime.reloadAudio(
          PlaybackExecutionContext(
            requestId: request,
            runtimeId: _runtime.runtimeId,
            loadId: load,
            deadline: operation.deadline,
            monotonicNow: _now,
            cancelled: Future<void>.value(),
            registerCancellation: (_) {},
            isCurrent: isCurrent,
          ),
        );
        if (!isCurrent()) throw const _PlaybackSuperseded();
        return result;
      },
    );
    return _commandResult(result, 'reloadAudio', PlaybackStage.observing);
  }

  bool _sameConfiguration(
    PlaybackConfiguration left,
    PlaybackConfiguration right,
  ) =>
      left.audioOnly == right.audioOnly &&
      left.playbackSpeed == right.playbackSpeed &&
      left.volume == right.volume &&
      left.muted == right.muted &&
      left.hwdec == right.hwdec &&
      left.audioTrackId == right.audioTrackId &&
      left.videoTrackId == right.videoTrackId &&
      left.subtitleTrack == right.subtitleTrack &&
      _listEquals(left.shaders, right.shaders) &&
      _mapEquals(left.mediaOptions, right.mediaOptions);

  bool _listEquals<T>(List<T> left, List<T> right) {
    if (identical(left, right)) return true;
    if (left.length != right.length) return false;
    for (var index = 0; index < left.length; index++) {
      if (left[index] != right[index]) return false;
    }
    return true;
  }

  bool _mapEquals<K, V>(Map<K, V> left, Map<K, V> right) {
    if (identical(left, right)) return true;
    if (left.length != right.length) return false;
    for (final entry in left.entries) {
      if (right[entry.key] != entry.value) return false;
    }
    return true;
  }

  PlaybackConfiguration _copyConfigurationKey(
    PlaybackConfiguration target,
    PlaybackConfiguration source,
    PlaybackConfigurationKey key,
  ) => switch (key) {
    PlaybackConfigurationKey.audioOnly => target.copyWith(
      audioOnly: source.audioOnly,
    ),
    PlaybackConfigurationKey.playbackSpeed => target.copyWith(
      playbackSpeed: source.playbackSpeed,
    ),
    PlaybackConfigurationKey.volume => target.copyWith(volume: source.volume),
    PlaybackConfigurationKey.muted => target.copyWith(muted: source.muted),
    PlaybackConfigurationKey.decoder => target.copyWith(hwdec: source.hwdec),
    PlaybackConfigurationKey.audioTrack => target.copyWith(
      audioTrackId: source.audioTrackId,
      clearAudioTrack: source.audioTrackId == null,
    ),
    PlaybackConfigurationKey.videoTrack => target.copyWith(
      videoTrackId: source.videoTrackId,
      clearVideoTrack: source.videoTrackId == null,
    ),
    PlaybackConfigurationKey.subtitleTrack => target.copyWith(
      subtitleTrack: source.subtitleTrack,
      clearSubtitleTrack: source.subtitleTrack == null,
    ),
    PlaybackConfigurationKey.shaders => target.copyWith(
      shaders: source.shaders,
    ),
    PlaybackConfigurationKey.mediaOptions => target.copyWith(
      mediaOptions: source.mediaOptions,
    ),
  };
}
