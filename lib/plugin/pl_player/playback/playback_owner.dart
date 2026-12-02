part of 'playback_session.dart';

class PlaybackOwner {
  PlaybackOwner._(this._session, this.id);

  final PlaybackSession _session;
  final int id;
  final Set<PlaybackInhibitorToken> _inhibitors = {};
  PlaybackPlan? _retryPlan;
  int _generation = 0;
  bool _playing = false;
  bool _requiresLoad = true;
  bool _closed = false;
  bool _attached = true;

  bool get isClosed => _closed;
  bool get isActive =>
      !_closed &&
      _attached &&
      !_session.isDisposed &&
      identical(_session._activeOwner, this);
  bool get hasLoadedMedia => isActive && !_requiresLoad;
  bool ownsLoadedContent(String contentKey) =>
      hasLoadedMedia &&
      _session._currentPlan?.contentKey == contentKey &&
      (_session._phase == PlaybackPhase.ready ||
          _session._phase == PlaybackPhase.ended);

  bool get isQuerying =>
      identical(_session._acceptedRequest?.owner, this) &&
      _session._stage == PlaybackStage.resolving;
  Stream<PlaybackSnapshot> get snapshots => _session._watch(this);

  Future<LoadResult> load(
    PlaybackPlan plan, {
    PlaybackStartPolicy start = PlaybackStartPolicy.preserve,
  }) => _session._load(this, plan, start: start);

  Future<LoadResult> query(
    Future<PlaybackPlan?> Function(PlaybackQuery query) resolve, {
    PlaybackStartPolicy start = PlaybackStartPolicy.preserve,
    bool Function()? shouldLoad,
  }) => _session._query(this, resolve, start: start, shouldLoad: shouldLoad);

  Future<LoadResult> retry() => _session._retry(this);

  Future<LoadResult> recover(PlaybackPlan plan) =>
      _session._recover(this, plan);

  void stopRecovery() => _session._stopRecovery(this);

  Future<CommandResult> setPlaying(bool playing) =>
      _session._setPlaying(this, playing);

  Future<CommandResult> seek(
    Duration target, {
    void Function()? onSubmitting,
  }) => _session._seek(this, target, onSubmitting: onSubmitting);

  Future<CommandResult> reloadAudio() => _session._reloadAudio(this);

  Future<CommandResult> setPlaybackSpeed(
    double value, {
    Map<String, String>? mediaOptions,
  }) {
    if (!value.isFinite || value <= 0) {
      return Future.value(
        CommandResult.failed(
          PlaybackFailure(
            category: PlaybackFailureCategory.capability,
            operation: 'playbackSpeed',
            stage: _session._stage,
            recoverable: false,
            cause: '倍速必须为有限正数。',
          ),
        ),
      );
    }
    return _session._setConfiguration(
      this,
      PlaybackConfigurationKey.playbackSpeed,
      PlaybackOperationSlot.playbackSpeed,
      (current) => current.copyWith(
        playbackSpeed: value,
        mediaOptions: mediaOptions,
      ),
      alsoChanged: mediaOptions == null
          ? const {}
          : const {PlaybackConfigurationKey.mediaOptions},
    );
  }

  Future<CommandResult> setVolume(double value) {
    if (!value.isFinite || value < 0 || value > 100) {
      return Future.value(
        CommandResult.failed(
          PlaybackFailure(
            category: PlaybackFailureCategory.capability,
            operation: 'volume',
            stage: _session._stage,
            recoverable: false,
            cause: '音量必须在 0 到 100 之间。',
          ),
        ),
      );
    }
    return _session._setConfiguration(
      this,
      PlaybackConfigurationKey.volume,
      PlaybackOperationSlot.volume,
      (current) => current.copyWith(volume: value),
    );
  }

  Future<CommandResult> setMuted(bool value) => _session._setConfiguration(
    this,
    PlaybackConfigurationKey.muted,
    PlaybackOperationSlot.muted,
    (current) => current.copyWith(muted: value),
  );

  Future<CommandResult> setAudioOnly(bool value) => _session._setConfiguration(
    this,
    PlaybackConfigurationKey.audioOnly,
    PlaybackOperationSlot.audioOnly,
    (current) => current.copyWith(audioOnly: value),
  );

  Future<CommandResult> setAudioTrack(int? trackId) =>
      _session._setConfiguration(
        this,
        PlaybackConfigurationKey.audioTrack,
        PlaybackOperationSlot.audioTrack,
        (current) => current.copyWith(
          audioTrackId: trackId,
          clearAudioTrack: trackId == null,
        ),
      );

  Future<CommandResult> setSubtitleTrack(PlaybackSubtitleTrack? track) =>
      _session._setConfiguration(
        this,
        PlaybackConfigurationKey.subtitleTrack,
        PlaybackOperationSlot.subtitleTrack,
        (current) => current.copyWith(
          subtitleTrack: track,
          clearSubtitleTrack: track == null,
        ),
      );

  Future<CommandResult> setDecoder(PlaybackDecoder decoder) =>
      _session._setConfiguration(
        this,
        PlaybackConfigurationKey.decoder,
        PlaybackOperationSlot.decoder,
        (current) => current.copyWith(hwdec: decoder.value),
      );

  Future<CommandResult> setShader(List<String> shaders) =>
      _session._setConfiguration(
        this,
        PlaybackConfigurationKey.shaders,
        PlaybackOperationSlot.shader,
        (current) => current.copyWith(shaders: shaders),
      );

  PlaybackInhibitorToken? acquireInhibitor(PlaybackInhibitorSource source) =>
      _session._acquireInhibitor(this, source);

  Future<CommandResult> releaseInhibitor(PlaybackInhibitorToken token) =>
      _session._releaseInhibitor(this, token);

  Future<CommandResult> acknowledgeAction(PlaybackAction action) =>
      _session._acknowledgeAction(this, action);

  PlaybackKeepAliveLease? acquireKeepAlive() =>
      _session._acquireKeepAlive(this);

  bool Function() guard() {
    final generation = _generation;
    return () => isActive && generation == _generation;
  }

  bool Function() guardRecovery(String contentKey) {
    final stillOwnsPage = guard();
    final request = _session.requestId;
    final load = _session.loadId;
    return () =>
        stillOwnsPage() &&
        request == _session.requestId &&
        load == _session.loadId &&
        _session._canRecoverLoad(this, contentKey);
  }

  void activate() => _session._activate(this);

  void close() => _session._releaseOwner(this);

  void invalidateRequests() {
    _generation++;
  }
}

class PlaybackKeepAliveLease {
  PlaybackKeepAliveLease._(this._release);

  final void Function() _release;
  bool _closed = false;

  void close() {
    if (_closed) return;
    _closed = true;
    _release();
  }
}
