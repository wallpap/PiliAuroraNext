part of 'controller.dart';

extension _PlayerObservations on PlPlayerController {
  void _projectPlaybackSnapshot(
    PlaybackSnapshot snapshot,
    PlaybackOwner owner,
  ) {
    if (!owner.isActive || !identical(_activeOwner, owner)) return;
    if (snapshot.snapshotVersion != _session.currentSnapshot.snapshotVersion) {
      return;
    }
    if (_isSeekUndoCurrent?.call() == false) _clearSeekUndo();
    if (_seekDrag case final drag? when !isSeekDragCurrent(drag.token)) {
      _invalidateSeekDrag();
      if (showSeekPreview) hideSeekPreview();
    }
    if (snapshot.phase == PlaybackPhase.ended && !owner.hasLoadedMedia) {
      return;
    }
    final action = snapshot.pendingAction;
    var completedAction = false;
    if (action != null) {
      if (action.id != _lastHandledActionId) {
        _lastHandledActionId = action.id;
        completedAction = true;
      }
      if (action.ownerId == owner.id &&
          action.id != _lastAcknowledgedActionId &&
          _acknowledgingActionIds.add(action.id)) {
        unawaited(
          owner
              .acknowledgeAction(action)
              .then<void>(
                (result) {
                  _acknowledgingActionIds.remove(action.id);
                  if (result.outcome == CommandOutcome.applied ||
                      result.outcome == CommandOutcome.accepted) {
                    _lastAcknowledgedActionId = action.id;
                  }
                },
                onError: (Object error, StackTrace stackTrace) {
                  _acknowledgingActionIds.remove(action.id);
                  reportError(error, stackTrace);
                },
              ),
        );
      }
    }
    final player = _videoPlayerController;
    if (!identical(_listenedPlayer, player)) {
      _removeListeners();
      if (player != null) _startListeners(player);
    }
    final desired = snapshot.configuration.desired;
    _playbackSpeed.value = desired.playbackSpeed;
    onlyPlayAudio.value = desired.audioOnly;
    if (!isMuted && PlatformUtils.isDesktop) {
      final configuration = snapshot.configuration;
      // 失败会保留期望配置供重试；控件不能把它当作已生效的音量。
      final playerVolume =
          configuration.pending.contains(
            PlaybackConfigurationKey.volume,
          )
          ? desired.volume
          : configuration.applied.volume;
      volume.value = (playerVolume / 100).clamp(0.0, 1.0);
    }
    final wasBuffering = isBuffering.value;
    if (snapshot.actual.buffering case final buffering?) {
      isBuffering.value = buffering;
    }

    final wasLoading = dataStatus.loading;
    dataStatus.value = switch (snapshot.phase) {
      PlaybackPhase.idle => DataStatus.none,
      PlaybackPhase.loading || PlaybackPhase.recovering => DataStatus.loading,
      PlaybackPhase.ready || PlaybackPhase.ended => DataStatus.loaded,
      PlaybackPhase.failed => DataStatus.error,
      PlaybackPhase.closing || PlaybackPhase.disposed => DataStatus.none,
    };
    if (owner.hasLoadedMedia &&
        (snapshot.phase == PlaybackPhase.ready ||
            snapshot.phase == PlaybackPhase.ended)) {
      _progressProjection.confirmLoad(snapshot.loadId!);
      if (snapshot.actual.duration case final actualDuration?
          when actualDuration > Duration.zero) {
        updateDuration(actualDuration);
      }
      _publishPlaybackPosition();
    }
    if (snapshot.phase == PlaybackPhase.ready &&
        snapshot.capabilities.hasAudio == true &&
        snapshot.actual.audioProgressing == false) {
      _ensureAudioRecovery()?.observe();
    }
    _observeVideoRecovery(snapshot);
    final loadId = snapshot.loadId;
    if (snapshot.phase == PlaybackPhase.ready &&
        loadId != null &&
        loadId != _shaderConfiguredLoadId) {
      _shaderConfiguredLoadId = loadId;
      unawaited(setShader());
    }
    final nextStatus = snapshot.phase == PlaybackPhase.ended
        ? PlayerStatus.completed
        : switch (snapshot.actual.playing) {
            true => PlayerStatus.playing,
            false => PlayerStatus.paused,
            null =>
              playerStatus.isCompleted ? PlayerStatus.paused : playerStatus,
          };
    if (nextStatus == playerStatus) {
      if (completedAction) makeHeartBeat(-1, type: .completed);
      if (wasBuffering != isBuffering.value ||
          wasLoading != dataStatus.loading) {
        _updatePlaybackState();
      }
      return;
    }
    playerStatus = nextStatus;
    if (nextStatus.isCompleted) makeHeartBeat(-1, type: .completed);
    _audioRecovery?.onPlaybackChanged();
    if (nextStatus.isPlaying) {
      _stopWakeLockTimer();
      _updatePlaybackState();
      _setWakeLock(true);
      if (_isAutoEnterPip) {
        if (PlPlayerController._isCurrVideoPage) {
          enterPip(autoEnter: true);
        } else {
          _disableAutoEnterPip();
        }
      }
    } else {
      _startWakeLockTimer();
      _disableAutoEnterPip();
    }
    for (final listener in _statusListeners.toList()) {
      try {
        listener(nextStatus);
      } catch (error, stackTrace) {
        reportError(error, stackTrace);
      }
    }
    if (snapshot.actual.position case final position?
        when !nextStatus.isCompleted && position.inSeconds != 0) {
      makeHeartBeat(position.inSeconds, type: .status);
    }
  }

  Future<void>? _refreshPlayer({
    bool tryNextCdn = false,
    bool automaticRecovery = false,
    PlaybackRecoveryTrack? failedTrack,
  }) {
    final owner = _activeOwner;
    final plan = currentPlaybackPlan;
    if (owner == null ||
        !owner.isActive ||
        plan == null ||
        (automaticRecovery &&
            (!plan.source.isNetwork ||
                !owner.guardRecovery(plan.contentKey)())) ||
        processing) {
      return null;
    }
    var reloadPlan = plan;
    final audioOnly = _session.currentSnapshot.configuration.desired.audioOnly;
    if (tryNextCdn && Pref.enableMultiCdn) {
      final next = plan.source.advanceCandidate(
        audioOnly: audioOnly,
        failedTrack: failedTrack,
      );
      if (next != null) {
        reloadPlan = plan.withSource(next);
        if (!automaticRecovery) _currentPlan = reloadPlan;
      }
    }
    return () async {
      if (automaticRecovery) {
        await owner.recover(reloadPlan);
      } else if (identical(reloadPlan, plan)) {
        await owner.retry();
      } else {
        await owner.load(reloadPlan, start: PlaybackStartPolicy.preserve);
      }
    }();
  }

  // 隐藏窗口不会持续消费纹理；可见后再给出画检查一个完整恢复窗口。
  bool _needsVideoRecovery(PlaybackSnapshot snapshot) =>
      _windowVisible &&
      snapshot.phase == PlaybackPhase.ready &&
      snapshot.intent.playing &&
      snapshot.actual.playing == true &&
      snapshot.actual.buffering != true &&
      snapshot.actual.seeking != true &&
      !snapshot.configuration.desired.audioOnly &&
      snapshot.capabilities.hasVideo == true &&
      snapshot.actual.videoProgressing == false;

  void _observeVideoRecovery(PlaybackSnapshot snapshot) {
    isVideoStalled.value = _needsVideoRecovery(snapshot);
    if (isVideoStalled.value) {
      _recoverPlaybackNetwork(
        requireEmptyBuffer: false,
        allowNativeRecovery: false,
        requireVideoProgress: true,
      );
    }
  }

  void _recoverPlaybackNetwork({
    bool requireEmptyBuffer = true,
    bool allowNativeRecovery = true,
    bool waitForCachedPlayback = false,
    bool permissionDenied = false,
    bool requireVideoProgress = false,
  }) {
    final owner = activePlaybackOwner;
    final plan = currentPlaybackPlan;
    if (owner == null || plan == null || !plan.source.isNetwork) return;
    final isCurrent = owner.guardRecovery(plan.contentKey);
    if (!isCurrent()) return;
    if (_networkRecovery?.isActive == false) {
      _networkRecovery?.dispose();
      _networkRecovery = null;
    }
    _networkRecovery ??= PlaybackNetworkRecovery(
      isCurrent: isCurrent,
      readState: () {
        final player = _videoPlayerController;
        if (player == null ||
            player.disposed ||
            (!isLive && player.state.completed)) {
          return null;
        }
        return (
          buffering: isBuffering.value,
          position: player.state.position,
          buffer: player.state.buffer,
        );
      },
      reload: (tryNextCdn) => refreshPlayer(
        tryNextCdn: tryNextCdn,
        automaticRecovery: true,
        failedTrack:
            _session.currentSnapshot.configuration.desired.audioOnly ||
                _session.currentSnapshot.capabilities.hasVideo == false
            ? PlaybackRecoveryTrack.audio
            : PlaybackRecoveryTrack.video,
      ),
      onError: reportError,
      canRecover: () =>
          !_audioSeekInProgress &&
          !isSeeking.value &&
          _session.currentSnapshot.actual.seeking != true,
      videoProgressing: () => !_needsVideoRecovery(_session.currentSnapshot),
      onRetry: () => SmartDialog.showToast(
        '连接中断，正在恢复播放',
        displayTime: const Duration(seconds: 2),
      ),
    );
    if (permissionDenied) {
      _networkRecovery!.stopForPermissionFailure();
      owner.stopRecovery();
      return;
    }
    _networkRecovery!.schedule(
      requireEmptyBuffer: !isLive && requireEmptyBuffer,
      allowNativeRecovery: allowNativeRecovery,
      waitForCachedPlayback: waitForCachedPlayback,
      tryNextCdn: true,
      candidate: Pref.enableMultiCdn ? plan.source.candidateIndex : 0,
      throttle: !isLive,
      requireVideoProgress: requireVideoProgress,
    );
  }

  void _observePlaybackAudio(PlayerLog event) {
    if (isFileSource ||
        (processing && !isPlaybackPermissionFailure(event.text))) {
      return;
    }
    if (event.level != 'error' && event.level != 'fatal') return;
    if (event.prefix != 'ffmpeg/audio' &&
        event.prefix != 'ad' &&
        !isPlaybackPermissionFailure(event.text) &&
        !isPlaybackStreamReadFailure(
          prefix: event.prefix,
          level: event.level,
          message: event.text,
        )) {
      return;
    }
    final recovery = _ensureAudioRecovery();
    recovery?.onLog(
      prefix: event.prefix,
      level: event.level,
      message: event.text,
    );
  }

  PlaybackAudioRecovery? _ensureAudioRecovery() {
    if (isFileSource) return null;
    final owner = activePlaybackOwner;
    final plan = currentPlaybackPlan;
    if (owner == null ||
        plan == null ||
        (plan.source.currentAudioSource?.isNotEmpty != true &&
            _videoPlayerController?.state.tracks.audio.any(
                  (track) => int.tryParse(track.id) != null,
                ) !=
                true)) {
      return null;
    }
    final isCurrent = owner.guardRecovery(plan.contentKey);
    if (!isCurrent()) return null;
    if (_audioRecovery?.isActive == false) {
      _audioRecovery?.dispose();
      _audioRecovery = null;
    }
    _audioRecovery ??= PlaybackAudioRecovery(
      elapsedMilliseconds: _monotonicNow == null
          ? null
          : () => _monotonicNow().inMilliseconds,
      readState: () {
        final player = _videoPlayerController;
        if (!isCurrent() ||
            player == null ||
            player.disposed ||
            player.current.isEmpty) {
          return null;
        }
        return (
          playing:
              player.state.playing &&
              wantsToPlay &&
              !isMuted &&
              volume.value > 0,
          waiting:
              processing ||
              _audioSeekInProgress ||
              isSeeking.value ||
              player.state.buffering ||
              _diagnostics?.property('seeking') == 'yes',
          completed:
              player.state.completed ||
              _diagnostics?.property('eof-reached') == 'yes',
          position: player.state.position,
          duration: player.state.duration,
          audioPts: double.tryParse(_diagnostics?.property('audio-pts') ?? ''),
          audioProgressing: _session.currentSnapshot.actual.audioProgressing,
          audioDelay:
              double.tryParse(
                _diagnostics?.property('audio-delay') ?? '',
              ) ??
              0,
        );
      },
      repairAudio: () {
        if (!isCurrent()) return null;
        return owner.reloadAudio().then(
          (result) => result.outcome == CommandOutcome.applied,
        );
      },
      reload: () => isCurrent()
          ? refreshPlayer(
              tryNextCdn: true,
              automaticRecovery: true,
              failedTrack: PlaybackRecoveryTrack.audio,
            )
          : null,
      onDiagnostic: (action) => _diagnostics?.event(
        action,
        level: DiagnosticLogLevel.warning,
      ),
      onStatusChanged: (status) {
        audioRecoveryStatus.value = status;
        _updatePlaybackState();
      },
      onError: (error) => _diagnostics?.event(
        'audio.recovery.failed',
        level: DiagnosticLogLevel.warning,
        details: {'error': error},
      ),
      onExhausted: () => SmartDialog.showToast('声音恢复失败，可尝试重新播放'),
    );
    return _audioRecovery;
  }

  /// 播放事件监听
  void _startListeners(NativePlayer player) {
    assert(_subscriptions == null);
    _listenedPlayer = player;
    final stream = player.stream;
    if (Platform.isAndroid) {
      _androidDecodeRecovery = AndroidDecodeRecovery(
        readState: () {
          if (player.disposed || player.current.isEmpty) return null;
          return (
            decoder: _diagnostics?.property('hwdec-current'),
            playing: player.state.playing,
            buffering: player.state.buffering,
            seeking: _diagnostics?.property('seeking') == 'yes',
            completed: player.state.completed,
            eof: _diagnostics?.property('eof-reached') == 'yes',
            videoPts: double.tryParse(
              _diagnostics?.property('video-pts') ?? '',
            ),
          );
        },
        applyDecoder: (decoder) {
          _diagnostics?.event(
            'decoder.apply.begin',
            level: DiagnosticLogLevel.warning,
            details: {'requestedDecoder': decoder},
          );
          final owner = _activeOwner;
          if (owner != null && owner.isActive) {
            unawaited(
              owner.setDecoder(
                PlaybackDecoder(decoder, kind: PlaybackDecoderKind.hardware),
              ),
            );
          }
          _diagnostics?.event(
            'decoder.apply.accepted',
            level: DiagnosticLogLevel.warning,
            details: {'requestedDecoder': decoder},
          );
          Diagnostics.instance.playerLog(
            DiagnosticLogLevel.warning,
            'player',
            'Android video output recovery: hwdec=$decoder',
          );
        },
        onFallback: (_) {
          SmartDialog.showToast(
            '正在切换解码...',
            displayTime: const Duration(seconds: 2),
          );
        },
        recoverSoftware: () async {
          if (isLive || isFileSource) return false;
          final reload = refreshPlayer();
          if (reload == null) return false;
          Diagnostics.instance.playerLog(
            DiagnosticLogLevel.warning,
            'player',
            'Android AV1 software recovery: reload current media once',
          );
          await reload;
          return true;
        },
        onDiagnostic: (action, details) => _diagnostics?.event(
          action,
          level: action.contains('failed')
              ? DiagnosticLogLevel.error
              : DiagnosticLogLevel.debug,
          details: details,
        ),
        onError: (error) {
          _diagnostics?.event(
            'decoder.recovery.failed',
            level: DiagnosticLogLevel.error,
            details: {'error': error},
          );
          reportError(error);
        },
      );
    }
    _subscriptions = [
      stream.videoParams.listen((params) {
        final source = VideoOutputSizePolicy.videoDisplaySize(params);
        if (source == null || source == _shaderSourceSize.value) return;
        _shaderSourceSize.value = source;
        if (superResolutionType.value != SuperResolutionType.disable) {
          setShader();
        }
      }),
      player.observeProperty('seeking').listen((_) {
        _audioRecovery?.onPlaybackChanged();
      }),
      stream.log.listen((event) {
        if (isPlaybackPermissionFailure(event.text)) {
          _recoverPlaybackNetwork(permissionDenied: true);
        }
        _observePlaybackAudio(event);
        _androidDecodeRecovery?.onLog(
          prefix: event.prefix,
          level: event.level,
          message: event.text,
        );
        // curl / ffmpeg/demuxer 的错误保留在原始日志流中，不进入 stream.error。
        if (isPlaybackStreamReadFailure(
          prefix: event.prefix,
          level: event.level,
          message: event.text,
        )) {
          _recoverPlaybackNetwork(
            requireEmptyBuffer: false,
            waitForCachedPlayback: true,
          );
        }
      }),

      /// playing
      stream.playing.listen((bool playing) {
        _audioRecovery?.onPlaybackChanged();
      }),

      /// position
      stream.position.listen((_) {
        if (_session.currentSnapshot.phase == PlaybackPhase.ready) {
          _publishPlaybackPosition();
        }
      }),
      stream.duration.listen((_) {
        final snapshot = _session.currentSnapshot;
        if (snapshot.phase == PlaybackPhase.ready &&
            _isProjectedLoad(snapshot) &&
            player.state.duration > Duration.zero) {
          updateDuration(player.state.duration);
        }
      }),
      stream.buffer.listen((_) {
        final snapshot = _session.currentSnapshot;
        if (snapshot.phase == PlaybackPhase.ready &&
            _canProjectPosition(snapshot)) {
          buffered.value = player.state.buffer.inSeconds;
        }
      }),
      stream.buffering.listen((bool buffering) {
        _audioRecovery?.onPlaybackChanged();
        if (buffering && !processing) _recoverPlaybackNetwork();
      }),
      stream.error.listen((String event) {
        // PlayerDiagnostics owns error logging, including its native state snapshot.
        if (isFileSource && event.startsWith("Failed to open file")) {
          return;
        }
        if (event.toLowerCase().contains('av1')) {
          _av1DecodeErrorObserved = true;
        }
        if (_av1DecodeErrorObserved && isHardwareDecodeFailure(event)) {
          // mpv 继续执行完整候选列表；避免同时重开媒体或上报已处理的回退错误。
          return;
        }
        if (event == 'Error decoding audio.' && !isFileSource) {
          // 原始 ad 日志已进入音轨恢复，避免同时重载视频或弹出异常报告。
          return;
        }
        if (isLive) {
          if (isPlaybackNetworkFailure(event)) {
            _recoverPlaybackNetwork();
          }
          return;
        }
        if (isPlaybackNetworkFailure(event)) {
          _recoverPlaybackNetwork();
        } else if (event.startsWith('Could not open codec')) {
          SmartDialog.showToast('无法加载解码器, $event，可能会切换至软解');
        } else if (!onlyPlayAudio.value) {
          if (event.startsWith("error running") ||
              event.startsWith("Failed to open .") ||
              event.startsWith("Cannot open") ||
              event.startsWith("Can not open")) {
            return;
          }
          if (!kDebugMode) {
            reportError('$event\n${player.state.playlist}');
          }
          // SmartDialog.showToast('视频加载错误, $event');
        }
      }),
    ];
  }

  void _resetProgressHandoff() {
    _seekRevision++;
    _clearSeekUndo();
    _audioSeekInProgress = false;
    _progressProjection
      ..suspendPosition()
      ..cancelPendingSeek();
    _invalidateSeekDrag();
  }

  void _invalidateSeekDrag() {
    _seekDrag = null;
    _seekDragEpoch.value++;
    isSeeking.value = false;
  }

  bool _isProjectedLoad(PlaybackSnapshot snapshot) =>
      _activeOwner?.hasLoadedMedia == true &&
      _progressProjection.acceptsPosition(snapshot);

  bool _canProjectPosition(PlaybackSnapshot snapshot) =>
      !_audioSeekInProgress && _isProjectedLoad(snapshot);

  Duration? _observedPosition(PlaybackSnapshot snapshot) =>
      snapshot.phase == PlaybackPhase.ended
      ? snapshot.actual.position
      : _videoPlayerController?.state.position;

  void _publishPlaybackPosition() {
    final snapshot = _session.currentSnapshot;
    if (!_canProjectPosition(snapshot)) return;
    final value = _observedPosition(snapshot);
    if (value == null) return;
    final seconds = value.inSeconds;
    // 加载或 seek 期间可能已完成整段预读且不再发事件，交接后补发当前有效缓存。
    // 使用原生最新值，允许跳转或淘汰后的缓存边界回退。
    final player = _videoPlayerController;
    if (player != null && snapshot.phase == PlaybackPhase.ready) {
      buffered.value = player.state.buffer.inSeconds;
    }
    if (position.value != seconds) {
      position.value = seconds;
      if (snapshot.phase == PlaybackPhase.ready) makeHeartBeat(seconds);
    }
    final bucket = value.inMilliseconds ~/ 100;
    if (bucket != _lastCoarsePositionBucket) {
      _lastCoarsePositionBucket = bucket;
      for (final listener in _coarsePositionListeners) {
        listener(value);
      }
    }
  }

  /// 移除事件监听
  void _removeListeners() {
    _listenedPlayer = null;
    _androidDecodeRecovery?.dispose();
    _androidDecodeRecovery = null;
    _subscriptions?.forEach((e) => e.cancel());
    _subscriptions?.clear();
    _subscriptions = null;
  }
}
