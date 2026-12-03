import 'dart:async';
import 'dart:io';
import 'dart:developer' show Timeline;

import 'package:pili_aurora_next/plugin/pl_player/playback/frame_timing.dart';

import 'package:flutter/foundation.dart';
import 'package:media_kit/media_kit.dart';
import 'package:media_kit_video/media_kit_video.dart';
import 'package:pili_aurora_next/services/web_user_agent.dart';
import 'package:pili_aurora_next/common/service_urls.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/playback_contracts.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/native_media_clock_sampling.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/native_media_clock_worker.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/native_load_readiness.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/playback_runtime_slot.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/shader_updates.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/video_frame_timings.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/android_raster_scheduling.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/hardware_video_configuration.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/native_audio_recovery.dart';
import 'package:pili_aurora_next/plugin/pl_player/utils/native_media_source.dart';
import 'package:pili_aurora_next/services/android_video_output_limit.dart';
import 'package:pili_aurora_next/services/diagnostics/diagnostics.dart';
import 'package:pili_aurora_next/services/diagnostics/player_diagnostics.dart';
import 'package:pili_aurora_next/services/windows_video_output_limit.dart';

part 'native_file_lifecycle.dart';
part 'native_playback_observations.dart';

/// 一个控制器生命周期内的原生资源 owner。
///
/// Session 将所有业务命令送入此对象；这里串行化真正触碰 Player 的操作，
/// 并以原生 entry ID、hook 和输出令牌建立每份媒体的生命周期边界。
class NativePlaybackRuntime
    implements
        PlaybackRuntimePort,
        PlaybackSeekSubmissionGate,
        PlaybackMediaClockSampler {
  NativePlaybackRuntime({
    required this.configuration,
    required this.diagnosticsExtra,
    PlaybackRuntimeSlot? resourceSlot,
  }) : _resourceSlot = resourceSlot ?? PlaybackRuntimeSlot.shared,
       _createReplacementPlayer = null,
       _createReplacementVideoController = null;

  @visibleForTesting
  NativePlaybackRuntime.withResources({
    required this.configuration,
    required this.diagnosticsExtra,
    required Player player,
    required VideoController videoController,
    bool subscribeToPlaybackEvents = false,
    PlaybackRuntimeSlot? resourceSlot,
    this._createReplacementPlayer,
    this._createReplacementVideoController,
  }) : _player = player,
       _videoController = videoController,
       _resourceSlot = resourceSlot ?? PlaybackRuntimeSlot.shared {
    _bindNativeLifecycle(player);
    if (subscribeToPlaybackEvents) {
      _subscribePlaybackEvents(player, videoController);
    }
    _videoControllerListenable.value = videoController;
  }

  static int _nextRuntimeId = 1;
  static final Stopwatch _fallbackClock = Stopwatch()..start();
  static Duration _fallbackNow() => _fallbackClock.elapsed;

  @override
  final int runtimeId = _nextRuntimeId++;

  @override
  Duration? get position => _nativeLifecycleUnknown
      ? null
      : _activeBinding?.eofReported == true
      ? _activeBinding?.endPosition
      : _player?.state.position;

  final PlaybackRuntimeConfig configuration;
  final PlaybackRuntimeSlot _resourceSlot;
  final Future<Player> Function()? _createReplacementPlayer;
  final Future<VideoController> Function(Player)?
  _createReplacementVideoController;
  final Map<String, Object?> Function() diagnosticsExtra;

  @override
  bool get shaderChangeRequiresRendererReset =>
      Platform.isWindows &&
      _player != null &&
      _videoController != null &&
      _activeBinding != null &&
      _player!.state.width > 0;

  final _frameTimings = PlaybackVideoFrameTimings(
    useRequestTimings: Platform.isAndroid,
  );
  PlaybackFrameSource get frameSource => _frameTimings;
  ValueListenable<bool> get videoFramePresented => _frameTimings.presented;
  final ValueNotifier<bool> videoDisplaySyncActive = ValueNotifier(false);
  final StreamController<PlaybackRuntimeEvent> _events =
      StreamController<PlaybackRuntimeEvent>.broadcast(sync: true);
  final Completer<void> _released = Completer<void>();
  final Map<int, _NativeFileBinding> _bindings = {};

  @visibleForTesting
  int get retainedNativeFileCount => _bindings.length;
  final List<StreamSubscription<dynamic>> _subscriptions = [];
  final Map<String, double> _lastPts = {};

  Player? _player;
  VideoController? _videoController;
  AndroidRasterScheduling? _rasterScheduling;
  final _videoControllerListenable = ValueNotifier<VideoController?>(null);
  PlayerDiagnostics? _diagnostics;
  NativeHookRegistration? _hookRegistration;
  Future<void>? _initializeFuture;
  Future<void> _operationTail = Future<void>.value();
  Future<PlaybackShutdownResult>? _shutdownFuture;
  _PendingNativeLoad? _pendingLoad;
  _PendingNativeLoad? _openingLoad;
  _NativeFileBinding? _activeBinding;
  PlaybackPlan? _activePlan;
  VideoOutputSize? _rendererSourceSize;
  Duration Function() _activeNow = _fallbackNow;
  Duration? _lastAudioPtsAdvance;
  Duration? _lastVideoPositionAdvance;
  Duration? _lastVideoFrameConsumed;
  double? _lastVideoPosition;
  bool? _selectedVideoTrack;
  PlaybackActual? _lastPublishedActual;
  PlaybackCapabilities? _lastPublishedCapabilities;
  Timer? _healthExpiry;
  Duration? _healthExpiryDeadline;
  int _outputEpoch = 0;
  int _configRevision = 0;
  late String _appliedShaderList =
      configuration.playerOptions['glsl-shaders'] ?? '';
  int _lastBatchId = 0;
  bool _shutdownRequested = false;
  var _nativeLifecycleLost = Completer<void>();
  bool get _nativeLifecycleUnknown => _nativeLifecycleLost.isCompleted;
  bool _nativeOpenNeedsRetirement = false;
  bool _seeking = false;
  int _mediaClockSeekSequence = 0;
  int _mediaClockContinuity = 0;
  bool _mediaClockSeekPending = false;
  bool get _seekInProgress => _seeking || _mediaClockSeekPending;
  final _mediaClockSampling = NativeMediaClockSampling();
  NativeMediaClockWorker? _mediaClockWorker;
  bool _seekSubmissionBlocked = false;
  final _seekSubmissionChanges = StreamController<void>.broadcast(sync: true);
  Timer? _seekObservationTimeout;

  @override
  bool get seekSubmissionBlocked => _seekSubmissionBlocked;
  @override
  Stream<void> get seekSubmissionChanges => _seekSubmissionChanges.stream;

  void _releaseSeekObservation() {
    _seekObservationTimeout?.cancel();
    _seekObservationTimeout = null;
    if (!_seekSubmissionBlocked) return;
    _seekSubmissionBlocked = false;
    _seekSubmissionChanges.add(null);
  }

  bool _buffering = false;
  bool _playing = false;
  bool? _hasVideo;
  bool? _hasAudio;
  bool? _seekable;
  bool? _partiallySeekable;

  @override
  Stream<PlaybackRuntimeEvent> get events => _events.stream;

  @override
  Future<void> get released => _released.future;

  Player? get player => _player;
  VideoController? get videoController => _videoController;
  ValueListenable<VideoController?> get videoControllerListenable =>
      _videoControllerListenable;
  PlayerDiagnostics? get diagnostics => _diagnostics;

  Map<String, Object?> get videoFrameDiagnostics =>
      _frameTimings.diagnostics(Timeline.now);

  @override
  Future<PlaybackRuntimeLoadResult> load(
    PlaybackPlan plan,
    PlaybackExecutionContext context,
  ) => _serialize(() => _load(plan, context));

  @override
  Future<PlaybackRuntimeCommandResult> setPlaying(
    bool playing,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    if (player == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    if (playing) {
      await player.play();
    } else {
      await player.pause();
    }
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackRuntimeCommandResult> seek(
    Duration target,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    final binding = _activeBinding;
    if (player == null || binding == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    if (_mediaClockSeekPending) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    _mediaClockSeekSequence = context.seekSequence;
    _mediaClockSeekPending = true;
    _samplingSeekConfirmed = false;
    _seekSubmissionBlocked = true;
    _resetHealthEvidence(keepCapabilities: true);
    _emitActual(binding.loadId);
    _seekObservationTimeout = Timer(const Duration(seconds: 5), () {
      _seekObservationTimeout = null;
      if (_shutdownRequested ||
          _nativeLifecycleUnknown ||
          !identical(_activeBinding, binding) ||
          binding.retiring ||
          binding.eofReported ||
          !_mediaClockSeekPending ||
          _mediaClockSeekSequence != context.seekSequence) {
        return;
      }
      _diagnostics?.event(
        'media.seek.observation.timeout',
        details: {
          'loadId': context.loadId,
          'seekSequence': context.seekSequence,
        },
      );
      _emit(
        PlaybackRuntimeFailure(
          runtimeId: runtimeId,
          loadId: binding.loadId,
          failure: const PlaybackFailure(
            category: PlaybackFailureCategory.timeout,
            operation: 'observe-native-seek',
            stage: PlaybackStage.observing,
            recoverable: true,
            cause: '未在时限内确认原生跳转落点。',
          ),
        ),
      );
    });
    try {
      await player.seek(target, observationId: context.seekSequence);
    } catch (_) {
      _mediaClockSeekPending = false;
      _releaseSeekObservation();
      _emitActual(binding.loadId);
      sampleMediaClock();
      rethrow;
    }
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackRuntimeCommandResult> setPlaybackSpeed(
    double value,
    Map<String, String> mediaOptions,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    if (player == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    await player.setRate(value);
    sampleMediaClock();
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    try {
      for (final name in const ['cache-secs', 'demuxer-hysteresis-secs']) {
        final option = mediaOptions[name];
        if (option != null) player.setProperty(name, option);
      }
    } catch (error) {
      return PlaybackRuntimeCommandResult(
        applied: false,
        failure: _failure(
          PlaybackFailureCategory.capability,
          'update-buffer-for-speed',
          error,
        ),
      );
    }
    _configRevision++;
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackRuntimeCommandResult> setVolume(
    double value,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    if (player == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    await player.setVolume(value);
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    _configRevision++;
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackRuntimeCommandResult> setMuted(
    bool value,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    if (player == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    player.setProperty('mute', value ? 'yes' : 'no');
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    _configRevision++;
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackRuntimeCommandResult> setAudioOnly(
    bool value,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    if (player == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    final videoTrackId = _activePlan?.configuration.videoTrackId;
    final track = value
        ? VideoTrack.no()
        : videoTrackId == null
        ? VideoTrack.auto()
        : VideoTrack('$videoTrackId', null, null);
    await player.setVideoTrack(track);
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    if (value) {
      _hasVideo = false;
      _selectedVideoTrack = false;
    } else {
      _hasVideo = null;
      _selectedVideoTrack = null;
    }
    _emitCapabilities(context.loadId);
    _configRevision++;
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackRuntimeCommandResult> setAudioTrack(
    int? trackId,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    if (player == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    await player.setAudioTrack(
      trackId == null ? AudioTrack.auto() : AudioTrack('$trackId', null, null),
    );
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    _hasAudio = null;
    _lastAudioPtsAdvance = null;
    _emitCapabilities(context.loadId);
    _configRevision++;
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackRuntimeCommandResult> reloadAudio(
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    final audio = _activePlan?.source.currentAudioSource;
    if (player == null || audio == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    final applied = await reloadNativeAudio(
      player: player,
      audioUrl: audio,
      trackList: _diagnostics?.property('track-list'),
      isCurrent: context.isCurrent,
    );
    if (applied) {
      _lastPts.remove('audio');
      _lastAudioPtsAdvance = null;
      _emitActual(context.loadId);
    }
    return PlaybackRuntimeCommandResult(applied: applied);
  });

  @override
  Future<PlaybackRuntimeCommandResult> setSubtitleTrack(
    PlaybackSubtitleTrack? track,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    if (player == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    await player.setSubtitleTrack(_nativeSubtitleTrack(track));
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    _configRevision++;
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackRuntimeCommandResult> setDecoder(
    PlaybackDecoder decoder,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    if (player == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    player.setProperty('hwdec', decoder.value);
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    _configRevision++;
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackRuntimeCommandResult> setShader(
    List<String> shaders,
    PlaybackExecutionContext context,
  ) => _serialize(() async {
    final player = _usablePlayer(context);
    if (player == null) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    final output = _videoController;
    final reset = shaderChangeRequiresRendererReset;
    final shaderList = playbackShaderList(
      shaders,
      baseShaders: configuration.playerOptions['glsl-shaders'],
      separator: Platform.isWindows ? ';' : ':',
    );
    await applyShaderList(
      shaderList,
      command: player.command,
      resetRenderer: reset ? output!.resetRenderer : null,
    );
    _appliedShaderList = shaderList;
    if (!context.isCurrent()) {
      return const PlaybackRuntimeCommandResult(applied: false);
    }
    _configRevision++;
    return const PlaybackRuntimeCommandResult();
  });

  @override
  Future<PlaybackShutdownResult> shutdown() {
    _shutdownRequested = true;
    _syncVideoFrameSampling();
    _releaseSeekObservation();
    if (_shutdownFuture == null && _player != null) {
      Diagnostics.instance.playerLog(
        DiagnosticLogLevel.info,
        'player',
        'runtime.shutdown.requested',
        details: {'runtimeId': runtimeId, 'loadId': _activeBinding?.loadId},
      );
    }
    return _shutdownFuture ??= _serialize(_shutdown);
  }

  Future<T> _serialize<T>(Future<T> Function() action) {
    final result = Completer<T>();
    final run = _operationTail.then<void>((_) async {
      try {
        result.complete(await action());
      } catch (error, stack) {
        result.completeError(error, stack);
      }
    });
    _operationTail = run.catchError((Object _) {});
    return result.future;
  }

  Future<PlaybackRuntimeLoadResult> _load(
    PlaybackPlan plan,
    PlaybackExecutionContext context,
  ) async {
    if (_shutdownRequested || !context.isCurrent()) {
      return _loadFailure(
        PlaybackFailureCategory.timeout,
        'load',
        StateError('Load request is no longer current.'),
      );
    }
    _quarantineUnboundOpen();
    if (_nativeLifecycleUnknown) {
      try {
        final oldPlayer = _player;
        if (oldPlayer != null) {
          final failure = await _releaseNativeResources(
            oldPlayer,
            _recordReleaseStages('replace'),
          );
          if (failure != null) {
            return _nativeLifecycleLoadFailure(failure.cause);
          }
        }
      } catch (error) {
        return _nativeLifecycleLoadFailure(error);
      }
      _nativeLifecycleLost = Completer<void>();
      if (!context.isCurrent() || _shutdownRequested) return _supersededLoad();
    }

    final player = await _ensureInitialized(context);
    if (player == null) {
      return _loadFailure(
        PlaybackFailureCategory.timeout,
        'initialize',
        TimeoutException('The runtime slot or initialization budget expired.'),
      );
    }
    if (!context.isCurrent() || _shutdownRequested) {
      return _loadFailure(
        PlaybackFailureCategory.timeout,
        'initialize',
        StateError('Load expired during native player initialization.'),
      );
    }

    _PendingNativeLoad? pendingLoad;
    try {
      final resetForSource = _rendererNeedsSourceReset(plan);
      await _unloadActiveFile(player, context);
      if (!context.isCurrent()) return _supersededLoad();
      if (_nativeLifecycleUnknown) return _nativeLifecycleLoadFailure();
      _activePlan = null;
      _lastPublishedCapabilities = null;

      final output = _videoController;
      if (output == null) {
        return _loadFailure(
          PlaybackFailureCategory.output,
          'create-video-output',
          StateError('Video output controller is unavailable.'),
        );
      }

      final token = OutputOperationToken(
        runtimeId: runtimeId,
        loadId: context.loadId,
        outputEpoch: ++_outputEpoch,
        configRevision: _configRevision,
      );
      _samplingEnabled = false;
      _samplingSeekConfirmed = true;
      _frameTimings.beginLoad(token, Timeline.now);
      await output.beginOutputForLoad(token);
      if (!context.isCurrent()) {
        await output.invalidateOutputGeneration(token);
        return _supersededLoad();
      }

      final pending = _PendingNativeLoad(
        plan: plan,
        context: context,
        token: token,
      );
      pendingLoad = pending;
      _pendingLoad = pending;
      context.registerCancellation(() {
        pending.binding?.retiring = true;
        if (!pending.result.isCompleted) {
          pending.result.complete(_supersededLoad());
        }
      });
      _activeNow = context.monotonicNow;
      _resetHealthEvidence();

      player
        ..setMediaHeader(
          userAgent: BrowserUa.pc,
          referer: HttpString.baseUrl,
          headers: plan.source.headers.isEmpty ? null : plan.source.headers,
        )
        ..setProperty('hwdec', plan.configuration.hwdec);
      await player.setRate(plan.configuration.playbackSpeed);
      if (!context.isCurrent()) {
        await output.invalidateOutputGeneration(token);
        return _supersededLoad();
      }
      await player.setVolume(plan.configuration.volume);
      if (!context.isCurrent()) {
        await output.invalidateOutputGeneration(token);
        return _supersededLoad();
      }

      player.setProperty('mute', plan.configuration.muted ? 'yes' : 'no');

      final source = nativeMediaSourceFromSnapshot(
        source: plan.source,
        audioOnly: plan.configuration.audioOnly,
        start: plan.timeline.kind == PlaybackTimelineKind.live
            ? null
            : (plan.reloadPosition ?? plan.startPosition),
        extras: plan.configuration.mediaOptions,
      );
      // Shader lists are player-wide state. Prepare them after the previous
      // file has crossed its unload barrier and before opening this media so a
      // Windows renderer reset cannot reinitialize an active (possibly live)
      // stream. Always send the list, including an empty one, to clear a prior
      // media's filters.
      final shaderList = playbackShaderList(
        plan.configuration.shaders,
        baseShaders: configuration.playerOptions['glsl-shaders'],
        separator: Platform.isWindows ? ';' : ':',
      );
      final resetRenderer =
          Platform.isWindows &&
          (resetForSource || shaderList != _appliedShaderList);
      await applyShaderList(
        shaderList,
        command: player.command,
        resetRenderer: resetRenderer ? output.resetRenderer : null,
      );
      if (resetRenderer) {
        _rendererSourceSize = null;
        _diagnostics?.event(
          'media.renderer.reset',
          details: {
            'loadId': context.loadId,
            'sourceResources': resetForSource,
            'shaderChanged': shaderList != _appliedShaderList,
          },
        );
      }
      _appliedShaderList = shaderList;
      if (!context.isCurrent()) {
        await output.invalidateOutputGeneration(token);
        return _supersededLoad();
      }
      if (_nativeLifecycleUnknown) {
        await output.invalidateOutputGeneration(token);
        return _nativeLifecycleLoadFailure();
      }
      _diagnostics?.event(
        'media.open.requested',
        details: {
          'requestId': context.requestId,
          'loadId': context.loadId,
          'startMs': source.start?.inMilliseconds,
          'sourceType': plan.source.isNetwork ? 'network-snapshot' : 'local',
          'audioOnly': plan.configuration.audioOnly,
          'shaderCount': plan.configuration.shaders.length,
          'sourceWidthHint': plan.metadata?.width,
          'sourceHeightHint': plan.metadata?.height,
          'outputEpoch': token.outputEpoch,
        },
      );
      final watch = Stopwatch()..start();
      await player.open(
        source,
        play: false,
        onLoadSubmitted: () {
          _nativeOpenNeedsRetirement = true;
          _openingLoad = pending;
        },
      );
      // open 回执可能先于 start-file；取消后仍需保留归属，直到原生身份已知。
      await Future.any([
        pending.started.future,
        pending.identityLost.future,
      ]).timeout(_remaining(context));
      _diagnostics?.event(
        'media.open.completed',
        details: {
          'durationUs': watch.elapsedMicroseconds,
          'isCurrent': context.isCurrent(),
        },
      );
      if (!context.isCurrent()) {
        await output.invalidateOutputGeneration(token);
        return _supersededLoad();
      }
      if (_nativeLifecycleUnknown) return _nativeLifecycleLoadFailure();

      final result = await _awaitPendingLoad(pending);
      if (!context.isCurrent()) {
        await output.invalidateOutputGeneration(token);
        return _supersededLoad();
      }
      if (_nativeLifecycleUnknown) return _nativeLifecycleLoadFailure();
      if (result.loaded &&
          result.output.strategy != PlaybackOutputStrategy.unknown) {
        _mediaClockSeekSequence = context.seekSequence;
        _mediaClockContinuity++;
        _mediaClockSeekPending = false;
        _releaseSeekObservation();
        _activePlan = plan;
        final binding = pending.binding;
        if (binding != null) _activeBinding = binding;
        await _applyLoadedTrackConfiguration(player, plan, context);
        if (!context.isCurrent()) return _supersededLoad();
        if (_nativeLifecycleUnknown) return _nativeLifecycleLoadFailure();
        _emitCapabilities(context.loadId);
        _emitActual(context.loadId);
        return PlaybackRuntimeLoadResult(
          loaded: true,
          output: result.output,
          failure: result.failure,
          capabilities: _currentCapabilities(),
        );
      }
      return result;
    } catch (error) {
      if (_nativeLifecycleUnknown) return _nativeLifecycleLoadFailure();
      final category = error is TimeoutException
          ? PlaybackFailureCategory.timeout
          : PlaybackFailureCategory.source;
      final failure = _failure(category, 'load', error);
      final pending = pendingLoad;
      if (pending != null && !pending.result.isCompleted) {
        pending.result.complete(
          PlaybackRuntimeLoadResult(
            loaded: false,
            output: PlaybackOutputPreparation(
              strategy: PlaybackOutputStrategy.unknown,
              evidence: 'load-failed',
              outputEpoch: pending.token.outputEpoch,
              hasVideo: pending.hasVideo,
            ),
            failure: failure,
          ),
        );
      }
      _diagnostics?.event(
        'media.open.failed',
        level: DiagnosticLogLevel.error,
        details: {'loadId': context.loadId, 'error': error.toString()},
      );
      return PlaybackRuntimeLoadResult(
        loaded: false,
        output: PlaybackOutputPreparation(
          strategy: PlaybackOutputStrategy.unknown,
          evidence: 'load-failed',
          outputEpoch: pending?.token.outputEpoch ?? 0,
          hasVideo: pending?.hasVideo,
        ),
        failure: failure,
      );
    } finally {
      if (identical(_pendingLoad, pendingLoad)) _pendingLoad = null;
    }
  }

  bool _rendererNeedsSourceReset(PlaybackPlan plan) {
    final previous = _rendererSourceSize;
    if (!Platform.isWindows || previous == null) return false;
    if (plan.configuration.audioOnly) return true;
    final width = plan.metadata?.width;
    final height = plan.metadata?.height;
    if (width != null && height != null && width > 0 && height > 0) {
      // 提示仅决定是否回收缓存；新文件的输出仍须由原生几何确认。
      return width < previous.width || height < previous.height;
    }
    // 同一源的恢复重载继续复用。新源尺寸未知时先回收旧渲染图，
    // 避免其降分辨率后仍持有高分辨率的 GL 中间资源。
    return !identical(_activePlan?.source, plan.source);
  }

  Future<PlaybackRuntimeLoadResult> _awaitPendingLoad(
    _PendingNativeLoad pending,
  ) async {
    final remaining = pending.context.deadline - pending.context.monotonicNow();
    if (remaining <= Duration.zero) {
      return _loadFailure(
        PlaybackFailureCategory.timeout,
        'load',
        TimeoutException('Load deadline expired before native readiness.'),
      );
    }
    try {
      return await pending.result.future.timeout(remaining);
    } on TimeoutException catch (error) {
      await _videoController?.invalidateOutputGeneration(pending.token);
      return _loadFailure(PlaybackFailureCategory.timeout, 'load', error);
    } on _NativeIdentityFailure catch (error) {
      return _loadFailure(
        PlaybackFailureCategory.capability,
        'native-file-identity',
        error,
      );
    }
  }

  Future<void> _unloadActiveFile(
    Player player,
    PlaybackExecutionContext context,
  ) async {
    _remaining(context);
    final binding = _activeBinding;
    if (binding == null || _nativeLifecycleUnknown) return;
    if (binding.unloaded && binding.endFileSeen) {
      _bindings.remove(binding.entryId);
      _nativeOpenNeedsRetirement = false;
      _activeBinding = null;
      return;
    }
    if (binding.entryId == null || binding.token == null) {
      const reason = 'Cannot retire a native file without identity and token.';
      _markNativeLifecycleUnknown(reason);
      throw StateError(reason);
    }
    binding.retiring = true;
    await player.stop();
    final remaining = context.deadline - context.monotonicNow();
    if (remaining <= Duration.zero) {
      throw TimeoutException('Load deadline expired while retiring old file.');
    }
    await binding.retired.future.timeout(remaining);
    await _videoController!.invalidateOutputGeneration(binding.token!);
    _bindings.remove(binding.entryId);
    _nativeOpenNeedsRetirement = false;
    _activeBinding = null;
  }

  Future<void> _applyLoadedTrackConfiguration(
    Player player,
    PlaybackPlan plan,
    PlaybackExecutionContext context,
  ) async {
    final trackId = plan.configuration.audioTrackId;
    await player.setAudioTrack(
      trackId == null ? AudioTrack.auto() : AudioTrack('$trackId', null, null),
    );
    if (!context.isCurrent()) return;
    await player.setSubtitleTrack(
      _nativeSubtitleTrack(plan.configuration.subtitleTrack),
    );
    if (!context.isCurrent()) return;
  }

  Future<Player?> _ensureInitialized(PlaybackExecutionContext context) {
    if (_player != null) return Future.value(_player);
    if (_shutdownRequested) return Future.value(null);
    final existing = _initializeFuture;
    if (existing != null) return existing.then((_) => _player);
    final future = _initialize(context);
    _initializeFuture = future;
    return future.whenComplete(() {
      if (identical(_initializeFuture, future)) _initializeFuture = null;
    });
  }

  Future<Player?> _initialize(PlaybackExecutionContext context) async {
    PlaybackRuntimeSlotLease? lease;
    Player? player;
    final watch = Stopwatch()..start();
    var previousStageUs = 0;
    void recordStage(String stage) {
      final elapsed = watch.elapsedMicroseconds;
      Diagnostics.instance.playerLog(
        DiagnosticLogLevel.info,
        'player',
        'runtime.initialize.$stage',
        details: {
          'runtimeId': runtimeId,
          'requestId': context.requestId,
          'loadId': context.loadId,
          'durationUs': elapsed,
          'stageDurationUs': elapsed - previousStageUs,
        },
      );
      previousStageUs = elapsed;
    }

    recordStage('begin');
    try {
      lease = await _resourceSlot.acquire(
        deadline: context.deadline,
        now: context.monotonicNow,
        cancelled: context.cancelled,
        isCancelled: () => !context.isCurrent() || _shutdownRequested,
      );
      if (lease == null || !context.isCurrent() || _shutdownRequested) {
        lease?.release();
        return null;
      }
      recordStage('slot-acquired');
      try {
        player =
            await (_createReplacementPlayer?.call() ??
                Player.create(
                  configuration: PlayerConfiguration(
                    logLevel: kDebugMode ? .warn : .error,
                    options: configuration.playerOptions,
                  ),
                ));
      } on NativePlayerCreationFailure catch (error) {
        // Creation can fail after native allocation. Keep the process slot
        // isolated until this particular handle proves its destruction.
        lease.attachReleased(error.released);
        rethrow;
      }
      lease.attachReleased(player.released);
      _player = player;
      recordStage('player-created');
      if (!context.isCurrent() ||
          context.deadline <= context.monotonicNow() ||
          _shutdownRequested) {
        await _cleanupFailedInitialization(player);
        return null;
      }
      _bindNativeLifecycle(player);
      if (_createReplacementPlayer == null) {
        _diagnostics = PlayerDiagnostics(player, extra: diagnosticsExtra);
      }

      final base = hardwareVideoConfiguration(
        enabled: configuration.hardwareAccelerationEnabled,
        configured: configuration.hardwareDecoder,
        // 未知几何时固定最小占位输出，避免原生尺寸事件先按完整 4K
        // 分配纹理、FILE_LOADED 后又缩到显示器上限。ready 前仍须等待
        // 当前文件的原生几何，并取得最终尺寸的首帧回执。
        windowsSourceSize: Platform.isWindows
            ? configuration.width != null && configuration.height != null
                  ? (
                      width: configuration.width!,
                      height: configuration.height!,
                    )
                  : (width: 1, height: 1)
            : null,
        windowsOutputLimit: Platform.isWindows
            ? WindowsVideoOutputLimit.detected
            : null,
        androidOutputLimit: Platform.isAndroid
            ? () =>
                  (configuration.readAndroidTextureScaling?.call() ??
                      configuration.enableAndroidTextureScaling)
                  ? AndroidVideoOutputLimit.detected
                  : null
            : null,
        onAndroidDiagnostic: (event, details) => _diagnostics?.event(
          event,
          level: event.contains('error')
              ? DiagnosticLogLevel.error
              : DiagnosticLogLevel.info,
          details: details,
        ),
      );
      // The explicit preloaded participant owns paused-load surface sizing;
      // the legacy post-videoParams attach mode bypasses that proof gate.
      final videoConfiguration = VideoControllerConfiguration(
        vo: base.vo,
        hwdec: base.hwdec,
        width: base.width,
        height: base.height,
        enableHardwareAcceleration: base.enableHardwareAcceleration,
        androidOutputLimitWidth: base.androidOutputLimitWidth,
        androidOutputLimitHeight: base.androidOutputLimitHeight,
        androidOutputLimit: base.androidOutputLimit,
        onAndroidDiagnostic: base.onAndroidDiagnostic,
        androidAttachSurfaceAfterVideoParameters: false,
      );
      final video =
          await (_createReplacementVideoController?.call(player) ??
              VideoController.create(
                player,
                configuration: videoConfiguration,
              ));
      _videoController = video;
      if (Platform.isAndroid) {
        try {
          _rasterScheduling = await AndroidRasterScheduling.open();
          _rasterScheduling?.useAppCpus(true);
          if (_rasterScheduling case final scheduling?) {
            _diagnostics?.event(
              'raster.scheduling.applied',
              details: scheduling.diagnostics,
            );
          }
        } catch (_) {
          _diagnostics?.event('raster.scheduling.unavailable');
        }
      }
      if (!context.isCurrent() ||
          context.deadline <= context.monotonicNow() ||
          _shutdownRequested) {
        await _cleanupFailedInitialization(player);
        return null;
      }
      if (Platform.isAndroid) player.setProperty('force-window', 'no');
      player.setMediaHeader(
        userAgent: BrowserUa.pc,
        referer: HttpString.baseUrl,
      );
      _subscribePlaybackEvents(player, video);
      // 输出已可挂载；媒体探测和首帧准备继续在原生加载链中完成。
      _videoControllerListenable.value = video;
      recordStage('output-created');
      return player;
    } catch (error) {
      recordStage('failed');
      if (player == null) {
        lease?.release();
      } else {
        await _cleanupFailedInitialization(player);
      }
      _diagnostics?.event(
        'player.create.failed',
        level: DiagnosticLogLevel.error,
        details: {'error': error.toString()},
      );
      return null;
    }
  }

  void _subscribePlaybackEvents(Player player, VideoController video) {
    _subscribePlayerState(player);
    _subscriptions.add(
      player
          .observeProperty('display-sync-active')
          .listen(
            (value) => _setDisplaySyncActive(value == 'yes'),
            onError: (Object _) => _setDisplaySyncActive(false),
          ),
    );
    _subscriptions.add(
      player
          .observeProperty('audio-pts')
          .listen(
            (value) => _observePts('audio', value),
            onError: (Object _) => _observePts('audio', null),
          ),
    );
    _subscriptions.add(
      player
          .observeProperty('time-pos')
          .listen(
            _observeVideoPosition,
            onError: (Object _) => _observeVideoPosition(null),
          ),
    );
    _subscriptions.add(
      player
          .observeProperty('seeking')
          .listen(
            (value) {
              _seeking = value == 'yes';
              if (_seeking) _resetHealthEvidence(keepCapabilities: true);
              _emitActual(_activeBinding?.loadId);
            },
            onError: (Object _) {
              _seeking = false;
              _emitActual(_activeBinding?.loadId);
            },
          ),
    );
    _subscriptions.add(
      video.outputProgress.listen(_observeOutputProgress),
    );
    _frameTimings.setFrameTimelineSupported(video.frameTimelineSupported);
    _subscriptions.add(
      video.frameEvents.listen(_frameTimings.accept),
    );
  }

  void _bindNativeLifecycle(Player player) {
    _subscriptions.add(
      player.nativeEvents.listen(
        _handleNativeEvent,
        onError: (Object error, StackTrace stack) =>
            _handleRuntimeNativeError(error),
      ),
    );
    _hookRegistration = player.registerLifecycleHookHandler(
      _handleLifecycleHook,
    );
  }

  @override
  void sampleMediaClock() {
    _mediaClockSampling.invalidate();
    final player = _player;
    final binding = _activeBinding;
    if (player == null ||
        binding == null ||
        binding.entryId == null ||
        binding.retiring ||
        _shutdownRequested ||
        _nativeLifecycleUnknown ||
        _pendingLoad != null ||
        _mediaClockSeekPending) {
      return;
    }
    final continuity = _mediaClockContinuity;
    final seekSequence = _mediaClockSeekSequence;
    final handleAddress = player.handle;
    final libraryPath = player.nativeLibraryPath;
    bool isCurrent() =>
        !_shutdownRequested &&
        identical(_player, player) &&
        identical(_activeBinding, binding) &&
        !binding.retiring &&
        !_nativeLifecycleUnknown &&
        _pendingLoad == null &&
        !_mediaClockSeekPending &&
        _mediaClockContinuity == continuity &&
        _mediaClockSeekSequence == seekSequence;

    _mediaClockSampling.request(
      () => isCurrent()
          ? (_mediaClockWorker ??= NativeMediaClockWorker(
              handleAddress: handleAddress,
              libraryPath: libraryPath,
            )).sample(
              playlistEntryId: binding.entryId!,
              continuity: continuity,
            )
          : Future.value(null),
      (anchor) {
        if (!isCurrent()) return;
        _samplingSeekConfirmed = true;
        _syncVideoFrameSampling();
        _emit(
          PlaybackRuntimeMediaAnchor(
            runtimeId: runtimeId,
            loadId: binding.loadId,
            seekSequence: seekSequence,
            anchor: anchor,
          ),
        );
      },
    );
  }

  void _subscribePlayerState(Player player) {
    _subscriptions.addAll([
      player.stream.position.listen((_) => sampleMediaClock()),
      player.stream.completed.listen((_) {
        _syncVideoFrameSampling();
        sampleMediaClock();
      }),
      player.stream.playing.listen((value) {
        _playing = value;
        sampleMediaClock();
        _emitActual(_activeBinding?.loadId);
      }),
      player.stream.buffering.listen((value) {
        _buffering = value;
        sampleMediaClock();
        _emitActual(_activeBinding?.loadId);
      }),
      player.stream.duration.listen((_) => _emitActual(_activeBinding?.loadId)),
      // stream.error 包含损坏包、解码回退等诊断；PlayerDiagnostics 和恢复策略
      // 继续处理它们。会话终止由带文件身份的 end-file error 确认。
    ]);
  }

  bool _samplingEnabled = false;
  bool _samplingSeekConfirmed = true;

  void _setDisplaySyncActive(bool active) {
    videoDisplaySyncActive.value = active;
    _frameTimings.setDisplaySyncActive(active);
  }

  void _syncVideoFrameSampling() {
    final output = _videoController;
    final token = _activeBinding?.token;
    final enabled =
        !_shutdownRequested &&
        !_nativeLifecycleUnknown &&
        _playing &&
        !_buffering &&
        !_seeking &&
        !_mediaClockSeekPending &&
        _samplingSeekConfirmed &&
        _player?.state.completed == false &&
        token != null &&
        _activeBinding?.retiring == false &&
        token == _frameTimings.frameState.value.output;
    if (_samplingEnabled == enabled) return;
    _samplingEnabled = enabled;
    final revision = _frameTimings.beginSamplingChange(enabled, Timeline.now);
    if (output != null && token != null) {
      unawaited(
        output
            .setVideoFrameSampling(token, enabled)
            .then((receipt) {
              if (!_shutdownRequested) {
                _frameTimings.completeSamplingChange(revision, receipt);
              }
            })
            .catchError((Object error) {
              if (!_shutdownRequested &&
                  _frameTimings.frameState.value.output == token) {
                _frameTimings.invalidate(Timeline.now);
              }
              _diagnostics?.event(
                'video.sampling.failed',
                details: {'error': '$error'},
              );
            }),
      );
    }
  }

  SubtitleTrack _nativeSubtitleTrack(PlaybackSubtitleTrack? track) {
    if (track == null || track.id == 'auto') return SubtitleTrack.auto();
    if (track.id == 'no' && !track.uri) return SubtitleTrack.no();
    if (track.uri) {
      return SubtitleTrack.uri(
        track.id,
        title: track.title,
        language: track.language,
      );
    }
    return SubtitleTrack(
      track.id,
      track.title,
      track.language,
    );
  }

  void _emit(PlaybackRuntimeEvent event) {
    if (!_events.isClosed) _events.add(event);
  }

  Player? _usablePlayer(PlaybackExecutionContext context) {
    if (_shutdownRequested || _nativeLifecycleUnknown || !context.isCurrent()) {
      return null;
    }
    final player = _player;
    if (player == null || player.disposed || _activeBinding == null) {
      return null;
    }
    return player;
  }

  Duration _remaining(PlaybackExecutionContext context) {
    final value = context.deadline - context.monotonicNow();
    if (value <= Duration.zero) {
      throw TimeoutException('Playback request deadline expired.');
    }
    return value;
  }

  PlaybackRuntimeLoadResult _supersededLoad() =>
      const PlaybackRuntimeLoadResult(
        loaded: false,
        output: PlaybackOutputPreparation(
          strategy: PlaybackOutputStrategy.unknown,
          evidence: 'superseded',
          outputEpoch: 0,
        ),
      );

  PlaybackRuntimeLoadResult _loadFailure(
    PlaybackFailureCategory category,
    String operation,
    Object error,
  ) => PlaybackRuntimeLoadResult(
    loaded: false,
    output: const PlaybackOutputPreparation(
      strategy: PlaybackOutputStrategy.unknown,
      evidence: 'load-failed',
      outputEpoch: 0,
    ),
    failure: _failure(category, operation, error),
  );

  PlaybackFailure _failure(
    PlaybackFailureCategory category,
    String operation,
    Object error,
  ) => PlaybackFailure(
    category: category,
    operation: operation,
    stage: PlaybackStage.opening,
    recoverable:
        category == PlaybackFailureCategory.timeout ||
        category == PlaybackFailureCategory.source,
    cause: error.toString(),
  );

  void _quarantineUnboundOpen() {
    if (!_nativeLifecycleUnknown &&
        _activeBinding == null &&
        _nativeOpenNeedsRetirement) {
      _markNativeLifecycleUnknown('Submitted native open has no file binding.');
    }
  }

  Future<void> _retireFileForRelease(
    Player player,
    void Function(String) recordStage,
  ) async {
    _quarantineUnboundOpen();
    final binding = _activeBinding;
    if (!_nativeLifecycleUnknown && binding == null) return;
    if (binding != null && (binding.entryId == null || binding.token == null)) {
      _markNativeLifecycleUnknown('Shutdown has an incomplete file binding.');
    }

    if (_nativeLifecycleUnknown ||
        !(binding!.endFileSeen && binding.unloaded)) {
      recordStage('stopping-file');
      var stopConfirmed = false;
      try {
        await player.stop();
        stopConfirmed = true;
      } on TimeoutException {
        recordStage('stop-reply-timed-out');
      }
      if (!_nativeLifecycleUnknown) {
        recordStage('waiting-for-file-retirement');
        await Future.any<void>([
          binding!.retired.future,
          _nativeLifecycleLost.future,
        ]);
      }
      if (_nativeLifecycleUnknown) {
        if (!stopConfirmed) {
          recordStage('confirming-stop-after-identity-loss');
          await player.stop();
        }
        recordStage('waiting-for-no-native-file');
        await player.observeProperty('path').firstWhere((path) => path == null);
        return;
      }
    }

    recordStage('invalidating-output');
    await _videoController?.invalidateOutputGeneration(binding!.token!);
  }

  void Function(String) _recordReleaseStages(String operation) {
    final watch = Stopwatch()..start();
    var previousStageUs = 0;
    return (stage) {
      if (_player == null) return;
      final elapsed = watch.elapsedMicroseconds;
      Diagnostics.instance.playerLog(
        DiagnosticLogLevel.info,
        'player',
        'runtime.$operation.$stage',
        details: {
          'runtimeId': runtimeId,
          'durationUs': elapsed,
          'stageDurationUs': elapsed - previousStageUs,
          'loadId': _activeBinding?.loadId,
          'entryId': _activeBinding?.entryId,
          'outputEpoch': _activeBinding?.token?.outputEpoch,
          'endFileSeen': _activeBinding?.endFileSeen,
          'unloaded': _activeBinding?.unloaded,
          'nativeLifecycleUnknown': _nativeLifecycleUnknown,
          'batchId': _lastBatchId,
        },
      );
      previousStageUs = elapsed;
    };
  }

  Future<PlaybackFailure?> _releaseNativeResources(
    Player player,
    void Function(String) recordStage,
  ) async {
    if (!player.disposed) {
      await _retireFileForRelease(player, recordStage);
      _activeBinding = null;
      _nativeOpenNeedsRetirement = false;
    }

    recordStage('file-retired');
    _diagnostics?.dispose();
    _diagnostics = null;
    recordStage('releasing-subscriptions');
    for (final subscription in _subscriptions) {
      await subscription.cancel();
    }
    _subscriptions.clear();
    await _hookRegistration?.dispose();
    _hookRegistration = null;
    recordStage('subscriptions-released');
    recordStage('waiting-for-media-clock');
    await _closeMediaClockWorker();
    recordStage('releasing-output');
    await _videoController?.releaseOutput();
    recordStage('output-released');
    _restoreRasterScheduling();
    try {
      recordStage('disposing-player');
      if (!player.disposed) await player.dispose();
      recordStage('player-disposed');
      await player.released;
      recordStage('released');
    } catch (error) {
      return _failure(
        PlaybackFailureCategory.disposal,
        'player-dispose',
        error,
      );
    }

    _player = null;
    _videoController = null;
    _activeBinding = null;
    _activePlan = null;
    _openingLoad = null;
    _bindings.clear();
    _nativeOpenNeedsRetirement = false;
    _rendererSourceSize = null;
    _appliedShaderList = configuration.playerOptions['glsl-shaders'] ?? '';
    _lastBatchId = 0;
    _seeking = false;
    _playing = false;
    _buffering = false;
    _mediaClockSeekPending = false;
    _samplingEnabled = false;
    _releaseSeekObservation();
    _resetHealthEvidence();
    _setDisplaySyncActive(false);
    _videoControllerListenable.value = null;
    return null;
  }

  Future<PlaybackShutdownResult> _shutdown() async {
    final recordStage = _recordReleaseStages('shutdown');
    recordStage('begin');
    _shutdownRequested = true;
    _syncVideoFrameSampling();
    _healthExpiry?.cancel();
    try {
      final player = _player;
      if (player != null) {
        final failure = await _releaseNativeResources(player, recordStage);
        if (failure != null) {
          return PlaybackShutdownResult.cleanupIncomplete(failure);
        }
      }
      await _closeRuntimeStreams();
      if (!_released.isCompleted) _released.complete();
      return const PlaybackShutdownResult.released();
    } on TimeoutException catch (error) {
      return PlaybackShutdownResult.cleanupIncomplete(
        _failure(PlaybackFailureCategory.timeout, 'shutdown', error),
      );
    } catch (error) {
      return PlaybackShutdownResult.cleanupIncomplete(
        _failure(PlaybackFailureCategory.disposal, 'shutdown', error),
      );
    } finally {
      _restoreRasterScheduling();
    }
  }

  void _restoreRasterScheduling() {
    final scheduling = _rasterScheduling;
    _rasterScheduling = null;
    try {
      scheduling?.restore();
    } catch (_) {
      Diagnostics.instance.playerLog(
        DiagnosticLogLevel.warning,
        'player',
        'raster.scheduling.restore.failed',
      );
    }
  }

  Future<void> _cleanupFailedInitialization(Player player) async {
    _diagnostics?.dispose();
    _diagnostics = null;
    try {
      for (final subscription in _subscriptions) {
        await subscription.cancel();
      }
      _subscriptions.clear();
      await _closeMediaClockWorker();
      await _hookRegistration?.dispose();
      await _videoController?.releaseOutput();
      _restoreRasterScheduling();
      if (!player.disposed) await player.dispose();
      await player.released;
      _player = null;
      _videoController = null;
      if (!_released.isCompleted && _shutdownRequested) _released.complete();
    } catch (_) {
      // An unconfirmed native release keeps the process-wide slot occupied.
    } finally {
      _restoreRasterScheduling();
    }
  }

  Future<void> _closeMediaClockWorker() async {
    _mediaClockSampling.invalidate();
    await _mediaClockSampling.idle;
    await _mediaClockWorker?.close();
    _mediaClockWorker = null;
  }

  Future<void> _closeRuntimeStreams() async {
    await _mediaClockSampling.close();
    _videoControllerListenable.value = null;
    for (final subscription in _subscriptions) {
      unawaited(subscription.cancel());
    }
    _subscriptions.clear();
    if (!_events.isClosed) unawaited(_events.close());
    _frameTimings.invalidate(Timeline.now);
    videoDisplaySyncActive.value = false;
    unawaited(_seekSubmissionChanges.close());
    _frameTimings.dispose();
    videoDisplaySyncActive.dispose();
    _videoControllerListenable.dispose();
  }
}
