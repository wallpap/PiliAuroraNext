part of 'native_playback_runtime.dart';

extension _NativePlaybackObservations on NativePlaybackRuntime {
  void _observePts(String kind, String? raw) {
    final binding = _activeBinding;
    if (binding == null ||
        binding.token == null ||
        raw == null ||
        _mediaClockSeekPending) {
      return;
    }
    final value = double.tryParse(raw);
    if (value == null || !value.isFinite) return;
    final previous = _lastPts[kind];
    _lastPts[kind] = value;
    if (previous == null || value <= previous || _seeking) return;
    final now = _activeNow();
    if (kind == 'audio') {
      _lastAudioPtsAdvance = now;
      _hasAudio = true;
    }
    _scheduleHealthExpiry();
    _emitCapabilities(binding.loadId);
    _emitActual(binding.loadId);
  }

  void _observeVideoPosition(String? raw) {
    final binding = _activeBinding;
    if (binding == null ||
        binding.token == null ||
        raw == null ||
        _mediaClockSeekPending) {
      return;
    }
    final position = double.tryParse(raw);
    if (position == null || !position.isFinite) return;
    final previous = _lastVideoPosition;
    _lastVideoPosition = position;
    if (previous == null || position <= previous || _seeking) return;
    _lastVideoPositionAdvance = _activeNow();
    _scheduleHealthExpiry();
    _emitCapabilities(binding.loadId);
    _emitActual(binding.loadId);
  }

  void _observeOutputProgress(VideoOutputProgress progress) {
    final binding = _activeBinding;
    if (binding == null ||
        binding.token == null ||
        progress.token != binding.token ||
        progress.token.runtimeId != runtimeId ||
        progress.token.loadId != binding.loadId ||
        progress.consumedAtMonotonicUs.isEmpty) {
      return;
    }
    if (!_frameTimings.recordConsumed(progress.consumedAtMonotonicUs)) return;
    if (_seekInProgress) return;
    _lastVideoFrameConsumed = _activeNow();
    _scheduleHealthExpiry();
    _emitActual(binding.loadId);
  }

  void _updateTrackFacts({
    required int loadId,
    required List<NativeVideoTrackMetadata>? videoTracks,
    required bool? hasAudio,
  }) {
    _hasAudio = hasAudio;
    if (videoTracks == null) {
      _hasVideo = null;
      _selectedVideoTrack = null;
    } else if (videoTracks.isEmpty) {
      _hasVideo = false;
      _selectedVideoTrack = false;
    } else {
      _hasVideo = true;
      final selected = videoTracks
          .where((track) => track.selected == true)
          .toList(growable: false);
      if (selected.length == 1) {
        _selectedVideoTrack = true;
      } else {
        _selectedVideoTrack = null;
      }
    }
    _emitCapabilities(loadId);
  }

  bool? _audioProgressing(Duration now) {
    if (_hasAudio == false) return false;
    if (_hasAudio != true) return null;
    return _fresh(_lastAudioPtsAdvance, now) &&
        !_buffering &&
        _playing &&
        !_seekInProgress;
  }

  bool? _videoProgressing(Duration now) {
    if (_hasVideo == false) return false;
    if (_hasVideo != true) return null;
    if (_selectedVideoTrack != true) return null;
    // 帧率元数据可以缺失；健康判定只依赖当前轨道的时钟与实际消费帧。
    // estimated-frame-number 不持续发布属性变更；用 time-pos 的推进
    // 配合当前输出令牌的实际消费帧，确认画面仍在播放。
    return _fresh(_lastVideoPositionAdvance, now) &&
        _fresh(_lastVideoFrameConsumed, now) &&
        !_buffering &&
        _playing &&
        !_seekInProgress;
  }

  bool _fresh(Duration? timestamp, Duration now) =>
      timestamp != null && now - timestamp <= const Duration(seconds: 2);

  void _scheduleHealthExpiry() {
    final now = _activeNow();
    final timestamps = [
      if (_hasAudio == true) _lastAudioPtsAdvance,
      if (_hasVideo == true) ...[
        _lastVideoPositionAdvance,
        _lastVideoFrameConsumed,
      ],
    ].whereType<Duration>().toList();
    if (timestamps.isEmpty) return;
    final futureExpiries = timestamps
        .map((value) => value + const Duration(seconds: 2, microseconds: 1))
        .where((expiry) => expiry > now)
        .toList();
    if (futureExpiries.isEmpty) {
      _healthExpiry?.cancel();
      _healthExpiry = null;
      _healthExpiryDeadline = null;
      return;
    }
    final expires = futureExpiries.reduce(
      (left, right) => left < right ? left : right,
    );
    final currentDeadline = _healthExpiryDeadline;
    if (_healthExpiry?.isActive == true &&
        currentDeadline != null &&
        currentDeadline <= expires) {
      return;
    }
    _healthExpiry?.cancel();
    _healthExpiryDeadline = expires;
    _healthExpiry = Timer(
      expires - now,
      () {
        _healthExpiry = null;
        _healthExpiryDeadline = null;
        _emitActual(_activeBinding?.loadId);
      },
    );
  }

  void _resetHealthEvidence({bool keepCapabilities = false}) {
    _healthExpiry?.cancel();
    _healthExpiry = null;
    _healthExpiryDeadline = null;
    _lastPts.clear();
    _lastAudioPtsAdvance = null;
    _lastVideoPositionAdvance = null;
    _lastVideoFrameConsumed = null;
    _lastVideoPosition = null;
    _frameTimings.invalidate(Timeline.now);
    if (!keepCapabilities) {
      _hasVideo = null;
      _hasAudio = null;
      _selectedVideoTrack = null;
    }
    _lastPublishedActual = null;
  }

  void _emitActual(int? loadId) {
    _syncVideoFrameSampling();
    final player = _player;
    if (player == null || loadId == null || _nativeLifecycleUnknown) return;
    final now = _activeNow();
    final actual = PlaybackActual(
      playing: player.state.playing,
      buffering: player.state.buffering,
      seeking: _seekInProgress,
      position: player.state.position,
      duration: player.state.duration,
      audioProgressing: _audioProgressing(now),
      videoProgressing: _videoProgressing(now),
    );
    final previous = _lastPublishedActual;
    _lastPublishedActual = actual;
    if (previous == null ||
        previous.playing != actual.playing ||
        previous.buffering != actual.buffering ||
        previous.seeking != actual.seeking ||
        previous.duration != actual.duration ||
        previous.audioProgressing != actual.audioProgressing ||
        previous.videoProgressing != actual.videoProgressing) {
      _emit(
        PlaybackRuntimeStateChanged(
          runtimeId: runtimeId,
          loadId: loadId,
          actual: actual,
        ),
      );
    }
    _scheduleHealthExpiry();
  }

  void _emitCapabilities(int? loadId) {
    if (loadId == null || _nativeLifecycleUnknown) return;
    final capabilities = _currentCapabilities();
    final previous = _lastPublishedCapabilities;
    if (previous != null &&
        previous.hasVideo == capabilities.hasVideo &&
        previous.hasAudio == capabilities.hasAudio &&
        previous.seekSupport == capabilities.seekSupport &&
        previous.seekStart == capabilities.seekStart &&
        previous.seekEnd == capabilities.seekEnd) {
      return;
    }
    _lastPublishedCapabilities = capabilities;
    _emit(
      PlaybackRuntimeCapabilitiesChanged(
        runtimeId: runtimeId,
        loadId: loadId,
        capabilities: capabilities,
      ),
    );
  }

  PlaybackCapabilities _currentCapabilities() {
    final duration = _player?.state.duration;
    final seekPolicy = _activePlan?.timeline.seekPolicy;
    final seekSupport = switch (seekPolicy) {
      PlaybackSeekPolicy.disabled => PlaybackSeekSupport.unsupported,
      PlaybackSeekPolicy.unknown || null => PlaybackSeekSupport.unknown,
      PlaybackSeekPolicy.allowed when _seekable == false =>
        PlaybackSeekSupport.unsupported,
      PlaybackSeekPolicy.allowed
          when _seekable == true &&
              _partiallySeekable == false &&
              duration != null &&
              duration > Duration.zero =>
        PlaybackSeekSupport.supported,
      PlaybackSeekPolicy.allowed => PlaybackSeekSupport.unknown,
    };
    return PlaybackCapabilities(
      hasVideo: _hasVideo,
      hasAudio: _hasAudio,
      seekSupport: seekSupport,
      seekStart: seekSupport == PlaybackSeekSupport.supported
          ? Duration.zero
          : null,
      seekEnd: seekSupport == PlaybackSeekSupport.supported ? duration : null,
    );
  }
}
