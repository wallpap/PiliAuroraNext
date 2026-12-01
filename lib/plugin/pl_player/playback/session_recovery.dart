part of 'playback_session.dart';

extension _SessionRecovery on PlaybackSession {
  static const _playbackStartBudget = Duration(seconds: 15);
  static const _playbackStallBudget = Duration(seconds: 30);

  Future<LoadResult> _recover(
    PlaybackOwner owner,
    PlaybackPlan plan, {
    bool sourceEnded = false,
  }) {
    final rejection = _rejectLoad(owner);
    if (rejection != null) return Future.value(rejection);
    if (!_canRecoverLoad(owner, plan.contentKey)) {
      return Future.value(const LoadResult.superseded());
    }
    final incident = _ensureRecoveryIncident(plan.contentKey)
      ..sourceEnded |= sourceEnded;
    if (incident.stopped) {
      return Future.value(const LoadResult.superseded());
    }
    _updateRecoveryClock();
    if (_shouldDeferRecovery(owner, sourceEnded: incident.sourceEnded)) {
      incident.deferredPlan = plan.withConfiguration(_desiredConfiguration);
      _emitTrace('recovery.deferred', {
        'contentKey': plan.contentKey,
        'playing': owner._playing,
        'inhibitors': _ownerInhibitors[owner]?.length ?? 0,
      });
      _publish();
      return Future.value(const LoadResult.deferred());
    }
    if (incident.attempts >= 3 || _recoveryRemaining() <= Duration.zero) {
      final failure = _recoveryBudgetFailure();
      _publishFailure(failure);
      return Future.value(LoadResult.failed(failure));
    }
    if (incident.lastAttemptAt case final last?) {
      final interval = Duration(seconds: incident.attempts == 1 ? 10 : 15);
      final remaining = last + interval - _now();
      if (remaining > Duration.zero) {
        // 限频归属于本次内容故障，原生重新加载后继续保留。
        incident.deferredPlan = plan.withConfiguration(_desiredConfiguration);
        _recoveryCheck?.cancel();
        _recoveryCheck = Timer(remaining, () {
          _recoveryCheck = null;
          _resumeDeferredRecovery();
        });
        return Future.value(const LoadResult.deferred());
      }
    }
    _recoveryCheck?.cancel();
    _recoveryCheck = null;
    if (_recoveryIncident == incident) {
      incident
        ..deferredPlan = null
        ..sourceEnded = false;
    }
    return _load(
      owner,
      _planForReload(plan),
      start: PlaybackStartPolicy.preserve,
      automaticRecovery: true,
    );
  }

  bool _consumeRecoveryBudget(String contentKey) {
    final incident = _ensureRecoveryIncident(contentKey);
    _updateRecoveryClock();
    if (incident.attempts >= 3 || _recoveryRemaining() <= Duration.zero) {
      return false;
    }
    incident.attempts++;
    incident.lastAttemptAt = _now();
    return true;
  }

  void _stopRecovery(PlaybackOwner owner) {
    final plan = _currentPlan;
    if (plan == null || !_canRecoverLoad(owner, plan.contentKey)) return;
    _ensureRecoveryIncident(plan.contentKey)
      ..stopped = true
      ..deferredPlan = null
      ..sourceEnded = false;
    _recoveryCheck?.cancel();
    _recoveryCheck = null;
  }

  bool _canRecoverLoad(PlaybackOwner owner, String contentKey) =>
      owner.hasLoadedMedia &&
      _phase == PlaybackPhase.ready &&
      _acceptedRequest == null &&
      _currentPlan?.contentKey == contentKey;

  _RecoveryIncident _ensureRecoveryIncident(String contentKey) {
    final current = _recoveryIncident;
    if (current != null && current.contentKey == contentKey) return current;
    _clearHealthyObservation();
    final incident = _RecoveryIncident(contentKey);
    _recoveryIncident = incident;
    _updateRecoveryClock();
    return incident;
  }

  bool get _nativeSeekLandingPending => switch (_runtime) {
    PlaybackSeekSubmissionGate(:final seekSubmissionBlocked) =>
      seekSubmissionBlocked,
    _ => false,
  };

  bool _shouldDeferRecovery(
    PlaybackOwner owner, {
    required bool sourceEnded,
  }) =>
      owner._requiresLoad ||
      _pendingSeekSequence != null ||
      (_actual.seeking == true &&
          !(sourceEnded && _nativeSeekLandingPending)) ||
      _sessionInhibitors.isNotEmpty ||
      !owner._playing ||
      (_ownerInhibitors[owner]?.any(
            (token) =>
                token.source != PlaybackInhibitorSource.outputUnavailable,
          ) ??
          false);

  void _updateRecoveryClock([Duration? at]) {
    final incident = _recoveryIncident;
    if (incident == null) return;
    final now = at ?? _now();
    final owner = _activeOwner;
    final active =
        owner != null &&
        !_shouldDeferRecovery(owner, sourceEnded: incident.sourceEnded);
    if (active) {
      incident.activeSince ??= now;
      return;
    }
    final activeSince = incident.activeSince;
    if (activeSince != null) {
      incident
        ..activeElapsed += now - activeSince
        ..activeSince = null;
    }
  }

  Duration _recoveryRemaining() {
    final incident = _recoveryIncident;
    if (incident == null) return const Duration(seconds: 30);
    _updateRecoveryClock();
    var elapsed = incident.activeElapsed;
    final since = incident.activeSince;
    if (since != null) elapsed += _now() - since;
    return const Duration(seconds: 30) - elapsed;
  }

  PlaybackFailure _recoveryBudgetFailure() => PlaybackFailure(
    category: PlaybackFailureCategory.network,
    operation: 'automatic-recovery',
    stage: _stage,
    recoverable: false,
    cause: '自动恢复预算已耗尽。',
  );

  void _resumeDeferredRecovery() {
    if (_phase != PlaybackPhase.ready) return;
    final owner = _activeOwner;
    final incident = _recoveryIncident;
    if (owner == null ||
        incident == null ||
        _shouldDeferRecovery(owner, sourceEnded: incident.sourceEnded) ||
        (_actual.playing != true && !incident.sourceEnded)) {
      return;
    }
    _observeHealth(_now());
    if (!identical(_recoveryIncident, incident)) return;
    final plan = incident.deferredPlan;
    if (plan == null) return;
    // Let observed healthy media continue for the full recovery-reset window
    // before deciding whether the deferred failure still needs a reload.
    if (_healthySince != null) return;
    incident.deferredPlan = null;
    unawaited(_recover(owner, plan));
  }

  Future<LoadResult> _retry(PlaybackOwner owner) {
    final rejection = _rejectLoad(owner);
    if (rejection != null) return Future.value(rejection);
    if (_acceptedRequest != null) {
      return Future.value(const LoadResult.superseded());
    }
    final plan = owner._retryPlan;
    if (plan == null) return Future.value(const LoadResult.noMedia());
    final retryPlan = _planForReload(plan);
    return _load(owner, retryPlan, start: PlaybackStartPolicy.preserve);
  }

  void _observePlaybackProgress() {
    if (_phase != PlaybackPhase.ready ||
        !_effectivePlaying ||
        _pendingSeekSequence != null) {
      _playbackProgressWatch?.timer?.cancel();
      _playbackProgressWatch = null;
      return;
    }
    final watch = _playbackProgressWatch;
    final position = switch (_runtime) {
      _ when _actual.seeking == true => null,
      PlaybackSeekSubmissionGate(seekSubmissionBlocked: true) => null,
      _ => _runtime.position,
    };
    if (watch == null) {
      final next = _PlaybackProgressWatch(
        position,
        _now() + _playbackStartBudget,
      );
      _playbackProgressWatch = next;
      _scheduleProgressCheck(next, _playbackStartBudget);
      return;
    }
    final previous = watch.position;
    watch.position = position;
    if (_actual.playing == true &&
        _actual.buffering != true &&
        previous != null &&
        position != null &&
        position > previous) {
      watch
        ..hasAdvanced = true
        ..deadline = _now() + _playbackStallBudget;
    }
  }

  void _scheduleProgressCheck(_PlaybackProgressWatch watch, Duration delay) {
    watch.timer = Timer(delay, () {
      if (!identical(_playbackProgressWatch, watch)) return;
      _observePlaybackProgress();
      if (!identical(_playbackProgressWatch, watch)) return;
      final remaining = watch.deadline - _now();
      if (remaining > Duration.zero) {
        _scheduleProgressCheck(watch, remaining);
        return;
      }
      _publishFailure(
        PlaybackFailure(
          category: PlaybackFailureCategory.timeout,
          operation: watch.hasAdvanced
              ? 'observe-playback-stall'
              : 'observe-playback-start',
          stage: PlaybackStage.observing,
          recoverable: true,
          cause: watch.hasAdvanced
              ? '媒体位置长时间未继续推进。'
              : '播放器已就绪，但未在时限内观察到媒体位置推进。',
        ),
      );
    });
  }

  bool get _canObserveRecoveryHealth =>
      _phase == PlaybackPhase.ready &&
      _effectivePlaying &&
      _pendingSeekSequence == null &&
      _actual.seeking != true;

  void _observeHealth(Duration now) {
    _updateRecoveryClock(now);
    if (_recoveryIncident == null || !_canObserveRecoveryHealth) {
      _clearHealthyObservation();
      return;
    }
    final audioOnly = _currentPlan?.configuration.audioOnly == true;
    final audioRequired = audioOnly || _capabilities.hasAudio == true;
    final videoRequired = !audioOnly && _capabilities.hasVideo == true;
    final knownTracks =
        _capabilities.hasAudio != null &&
        (audioOnly || _capabilities.hasVideo != null);
    final tracksHealthy =
        knownTracks &&
        (!audioRequired || _actual.audioProgressing == true) &&
        (!videoRequired || _actual.videoProgressing == true) &&
        (audioRequired || videoRequired);
    if (!tracksHealthy ||
        _actual.playing != true ||
        _actual.buffering == true) {
      _clearHealthyObservation();
      return;
    }
    if (_healthySince == null) {
      _healthySince = now;
      _scheduleHealthyCheck(const Duration(seconds: 10));
      return;
    }
    if (now - _healthySince! >= const Duration(seconds: 10)) {
      _resetRecovery();
      _emitTrace('recovery.healthy', {'loadId': _loadId});
    }
  }

  void _resetRecovery() {
    _recoveryIncident = null;
    _clearHealthyObservation();
    _recoveryCheck?.cancel();
    _recoveryCheck = null;
  }

  void _clearHealthyObservation() {
    _healthySince = null;
    _healthyCheck?.cancel();
    _healthyCheck = null;
  }

  void _scheduleHealthyCheck(Duration remaining) {
    _healthyCheck?.cancel();
    _healthyCheck = Timer(remaining, () {
      _healthyCheck = null;
      _observeHealth(_now());
    });
  }
}

class _PlaybackProgressWatch {
  _PlaybackProgressWatch(this.position, this.deadline);

  Duration? position;
  Duration deadline;
  bool hasAdvanced = false;
  Timer? timer;
}

class _RecoveryIncident {
  _RecoveryIncident(this.contentKey);

  final String contentKey;
  Duration activeElapsed = Duration.zero;
  Duration? activeSince;
  int attempts = 0;
  Duration? lastAttemptAt;
  PlaybackPlan? deferredPlan;
  // EOF 后原生已停止，延期恢复仍由用户的播放意图决定。
  bool sourceEnded = false;
  bool stopped = false;
}
