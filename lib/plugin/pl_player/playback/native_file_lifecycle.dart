part of 'native_playback_runtime.dart';

extension _NativeFileLifecycle on NativePlaybackRuntime {
  Future<void> _handleLifecycleHook(
    NativeHookRequest request,
    NativeHookApi api,
  ) async {
    if ((_shutdownRequested || _nativeLifecycleUnknown) &&
        request.name != NativeHookName.onUnload) {
      return;
    }
    if (request.name == NativeHookName.onUnload) {
      await _handleUnloadHook(request);
      return;
    }
    if (request.name != NativeHookName.onPreloaded) return;
    if (_bindings[request.playlistEntryId]?.retiring == true) return;
    final pending = _pendingLoad;
    if (pending == null ||
        request.playlistEntryId == null ||
        pending.binding?.entryId != request.playlistEntryId ||
        pending.context.loadId != pending.binding?.loadId) {
      _markNativeLifecycleUnknown(
        'Preloaded hook did not match the active load identity.',
      );
      return;
    }
    if (!api.isValid || !pending.context.isCurrent()) {
      _completeUnknownOutput(pending, 'preloaded-hook-expired');
      return;
    }

    final output = _videoController;
    if (output == null) {
      _completeUnknownOutput(pending, 'video-output-unavailable');
      return;
    }
    pending.context.registerCancellation(() {
      unawaited(output.invalidateOutputGeneration(pending.token));
    });
    try {
      if (pending.plan.configuration.audioOnly) {
        api.setOption('vid', 'no');
        pending.explicitAudioOnly = true;
        return;
      }
      final tracks = api.readVideoTracks();
      pending
        ..hasVideo = tracks.isNotEmpty
        ..preloadedVideoTrackIds = tracks.map((track) => track.id).toSet();
      _hasVideo = pending.hasVideo;
      final allowedTrackId = _allowedVideoTrackId(
        pending.plan,
        tracks,
      );
      final metadata = pending.plan.metadata;
      final confirmedMetadata =
          metadata?.trust == PlaybackMetadataTrust.confirmed ? metadata : null;
      final prepared = await output
          .prepareForLoad(
            pending.token,
            OutputPreparationRequest(
              allowedTrackId: allowedTrackId,
              cropKnownNone: confirmedMetadata?.cropKnownNone == true,
              nativeApi: api,
              sourceWidth: confirmedMetadata?.width,
              sourceHeight: confirmedMetadata?.height,
              pixelAspectRatio: confirmedMetadata?.pixelAspectRatio,
              rotation: confirmedMetadata?.rotation,
            ),
          )
          .timeout(_remaining(pending.context));
      if (!api.isValid || !pending.context.isCurrent()) {
        await output.invalidateOutputGeneration(pending.token);
        return;
      }
      _diagnostics?.event(
        'media.output.preloaded',
        details: {
          'loadId': pending.context.loadId,
          'strategy': prepared.strategy.name,
          'evidence': prepared.evidence.name,
          'trackId': allowedTrackId,
          'trackCount': tracks.length,
          if (tracks.length == 1)
            'selectedBeforeDecode': tracks.single.selected,
        },
      );
      pending.selection = prepared;
      if (prepared.outputEpoch != pending.token.outputEpoch) {
        pending.selection = null;
      }
    } catch (error) {
      pending.selectionFailure = 'output-prepare-failed:${error.runtimeType}';
    }
  }

  String? _allowedVideoTrackId(
    PlaybackPlan plan,
    List<NativeVideoTrackMetadata> tracks,
  ) {
    final explicit = plan.configuration.videoTrackId;
    if (explicit != null) return '$explicit';
    // Auto is unambiguous only when this exact paused file has one video track.
    if (tracks.length == 1) return tracks.single.id;
    return null;
  }

  String? _confirmedVideoTrackId(
    PlaybackPlan plan,
    List<NativeVideoTrackMetadata> tracks,
  ) {
    final activeTracks = tracks
        .where((track) => track.selected == true)
        .toList(growable: false);
    if (activeTracks.length != 1) return null;
    final selectedTrackId = activeTracks.single.id;
    final configuredTrackId = plan.configuration.videoTrackId;
    if (configuredTrackId != null && selectedTrackId != '$configuredTrackId') {
      return null;
    }
    return selectedTrackId;
  }

  Future<void> _handleUnloadHook(NativeHookRequest request) async {
    final entryId = request.playlistEntryId;
    final binding = entryId == null ? null : _bindings[entryId];
    if (entryId == null || binding == null || binding.token == null) {
      _markNativeLifecycleUnknown('Unload hook has no confirmed file binding.');
      return;
    }
    try {
      if (!binding.eofReported) {
        binding
          ..endPosition = _player?.state.position
          ..endDuration = _player?.state.duration;
      }
      if (_frameTimings.frameState.value.output == binding.token) {
        _frameTimings.withdraw(Timeline.now);
        _samplingEnabled = false;
      }
      await _videoController?.invalidateOutputGeneration(binding.token!);
      binding.unloaded = true;
      _tryRetireBinding(binding);
    } catch (error) {
      _markNativeLifecycleUnknown('Output invalidation failed: $error');
    }
  }

  void _handleNativeEvent(NativePlayerEvent event) {
    switch (event) {
      case NativePlaybackEof(
        :final playlistEntryId,
        :final reached,
        :final position,
        :final duration,
      ):
        final binding = playlistEntryId == null
            ? null
            : _bindings[playlistEntryId];
        if (binding == null ||
            !identical(binding, _activeBinding) ||
            binding.retiring) {
          return;
        }
        if (!reached) {
          binding.eofReported = false;
          return;
        }
        _reportEof(binding, position: position, duration: duration);
      case NativeSeekCompleted(:final playlistEntryId, :final observationId):
        final binding = _activeBinding;
        if (!_mediaClockSeekPending ||
            binding == null ||
            binding.retiring ||
            binding.entryId != playlistEntryId ||
            observationId != _mediaClockSeekSequence) {
          return;
        }
        _mediaClockSeekPending = false;
        _mediaClockContinuity++;
        _releaseSeekObservation();
        _emitActual(binding.loadId);
        sampleMediaClock();
      case NativeStartFile(:final playlistEntryId):
        final pending = _pendingLoad ?? _openingLoad;
        if (pending == null || playlistEntryId == null) {
          _markNativeLifecycleUnknown(
            'start-file has no load or entry identity.',
          );
          pending?.fail(const _NativeIdentityFailure('Unknown start-file id.'));
          return;
        }
        if (pending.binding != null) {
          _markNativeLifecycleUnknown(
            'Multiple start-file events in one load.',
          );
          pending.fail(const _NativeIdentityFailure('Duplicate start-file.'));
          return;
        }
        final binding =
            _NativeFileBinding(
                entryId: playlistEntryId,
                loadId: pending.context.loadId,
                token: pending.token,
              )
              ..retiring =
                  _shutdownRequested ||
                  !identical(_pendingLoad, pending) ||
                  !pending.context.isCurrent();
        pending.binding = binding;
        _seeking = false;
        _seekable = null;
        _partiallySeekable = null;
        _lastPublishedCapabilities = null;
        _bindings[playlistEntryId] = binding;
        _activeBinding = binding;
        if (identical(_openingLoad, pending)) _openingLoad = null;
        pending.started.complete();
      case NativeFileLoaded(
        :final playlistEntryId,
        :final videoOutputParameters,
        :final videoTracks,
        :final hasAudio,
        :final seekable,
        :final partiallySeekable,
      ):
        if (_bindings[playlistEntryId]?.retiring == true) return;
        final pending = _pendingLoad;
        final binding = pending?.binding;
        if (pending == null ||
            playlistEntryId == null ||
            binding == null ||
            binding.entryId != playlistEntryId) {
          _markNativeLifecycleUnknown(
            'file-loaded identity did not match start-file.',
          );
          pending?.fail(
            const _NativeIdentityFailure('Unknown file-loaded id.'),
          );
          return;
        }
        _seekable = seekable;
        _partiallySeekable = partiallySeekable;
        _updateTrackFacts(
          loadId: binding.loadId,
          videoTracks: videoTracks,
          hasAudio: hasAudio,
        );
        pending.fileLoaded = true;
        unawaited(
          _confirmOutputAfterFileLoaded(
            pending,
            videoOutputParameters,
            videoTracks,
          ),
        );
      case NativeVideoOutputParametersChanged(
        :final playlistEntryId,
        :final videoOutputParameters,
      ):
        final pending = _pendingLoad;
        if (pending == null ||
            playlistEntryId == null ||
            pending.binding?.entryId != playlistEntryId ||
            !pending.context.isCurrent()) {
          return;
        }
        if (_hasOutputGeometry(videoOutputParameters) &&
            !pending.outputGeometry.isCompleted) {
          pending.outputGeometry.complete(videoOutputParameters);
        }
      case NativeTracksChanged(
        :final playlistEntryId,
        :final videoTracks,
        :final hasAudio,
      ):
        final active = _activeBinding;
        if (active == null || active.token == null) return;
        if (playlistEntryId == null) {
          _updateTrackFacts(
            loadId: active.loadId,
            videoTracks: null,
            hasAudio: null,
          );
          return;
        }
        final binding = _bindings[playlistEntryId];
        if (binding == null || !identical(binding, active)) return;
        _updateTrackFacts(
          loadId: binding.loadId,
          videoTracks: videoTracks,
          hasAudio: hasAudio,
        );
      case NativeEndFile(:final playlistEntryId, :final reason, :final error):
        if (playlistEntryId == null) {
          _markNativeLifecycleUnknown(
            'end-file has no playlist entry identity.',
          );
          _pendingLoad?.fail(
            const _NativeIdentityFailure('Unknown end-file id.'),
          );
          return;
        }
        final binding = _bindings[playlistEntryId];
        if (binding == null) return;
        binding.endFileSeen = true;
        _tryRetireBinding(binding);
        final pending = _pendingLoad;
        if (pending != null && identical(pending.binding, binding)) {
          pending.handleEnd(reason, error);
        }
        if (reason == NativeEndFileReason.eof &&
            identical(binding, _activeBinding)) {
          _reportEof(
            binding,
            position: binding.endPosition ?? _player?.state.position,
            duration: binding.endDuration ?? _player?.state.duration,
          );
        } else if (reason == NativeEndFileReason.error &&
            !_nativeLifecycleUnknown &&
            identical(binding, _activeBinding)) {
          final failure = PlaybackFailure(
            category: PlaybackFailureCategory.source,
            operation: 'end-file',
            stage: PlaybackStage.observing,
            recoverable: true,
            cause: 'Native end-file error $error.',
          );
          _emit(
            PlaybackRuntimeFailure(
              runtimeId: runtimeId,
              loadId: binding.loadId,
              failure: failure,
            ),
          );
        }
      case NativeEventQueueOverflow():
        _markNativeLifecycleUnknown('Native event queue overflowed.');
      case NativeEventBatchDrained(:final batchId):
        if (batchId > _lastBatchId) _lastBatchId = batchId;
    }
  }

  void _reportEof(
    _NativeFileBinding binding, {
    Duration? position,
    Duration? duration,
  }) {
    if (_shutdownRequested ||
        _nativeLifecycleUnknown ||
        binding.retiring ||
        binding.eofReported) {
      return;
    }
    binding
      ..eofReported = true
      ..endPosition = position
      ..endDuration = duration;
    final pending = _pendingLoad;
    if (pending != null && identical(pending.binding, binding)) {
      pending.handleEnd(NativeEndFileReason.eof, 0);
    }
    _emit(
      PlaybackRuntimeEnded(
        runtimeId: runtimeId,
        loadId: binding.loadId,
        position: position,
        duration: duration,
      ),
    );
  }

  Future<void> _confirmOutputAfterFileLoaded(
    _PendingNativeLoad pending,
    NativeVideoOutputParameters? videoOutputParameters,
    List<NativeVideoTrackMetadata>? videoTracks,
  ) async {
    if (pending.output.isCompleted) return;
    if (!pending.context.isCurrent() ||
        !identical(_pendingLoad, pending) ||
        pending.binding?.token != pending.token) {
      _completeUnknownOutput(pending, 'file-loaded-load-no-longer-current');
      return;
    }

    final selection = pending.selection;
    final preloadedIds = pending.preloadedVideoTrackIds;
    if (preloadedIds != null && videoTracks != null) {
      final loadedIds = videoTracks.map((track) => track.id).toSet();
      if (preloadedIds.length != loadedIds.length ||
          !preloadedIds.containsAll(loadedIds)) {
        _completeUnknownOutput(
          pending,
          'preloaded-and-file-loaded-track-list-mismatch',
        );
        return;
      }
    }
    if (pending.explicitAudioOnly) {
      _hasVideo = false;
      _completeOutput(
        pending,
        PlaybackOutputPreparation(
          strategy: PlaybackOutputStrategy.noVideo,
          evidence: 'explicit-audio-only',
          outputEpoch: pending.token.outputEpoch,
          hasVideo: false,
        ),
      );
      return;
    }
    if (videoTracks?.isEmpty == true &&
        selection?.strategy == OutputLoadSelectionStrategy.selectedVideo) {
      _completeUnknownOutput(
        pending,
        'preloaded-and-file-loaded-track-list-mismatch',
      );
      return;
    }
    if (selection?.strategy == OutputLoadSelectionStrategy.noVideo &&
        videoTracks?.isNotEmpty == true) {
      _completeUnknownOutput(
        pending,
        'preloaded-and-file-loaded-track-list-mismatch',
      );
      return;
    }
    if (selection?.strategy == OutputLoadSelectionStrategy.noVideo ||
        videoTracks?.isEmpty == true) {
      _hasVideo = false;
      pending.hasVideo = false;
      final evidence = videoTracks?.isEmpty == true
          ? 'native-track-list-no-video'
          : selection!.evidence.name;
      _completeOutput(
        pending,
        PlaybackOutputPreparation(
          strategy: PlaybackOutputStrategy.noVideo,
          evidence: evidence,
          outputEpoch: pending.token.outputEpoch,
          hasVideo: false,
        ),
      );
      return;
    }
    if (videoTracks == null) {
      _completeUnknownOutput(pending, 'file-loaded-track-list-unavailable');
      return;
    }
    pending.hasVideo = true;
    _hasVideo = true;

    final output = _videoController;
    if (output == null) {
      _completeUnknownOutput(pending, 'video-output-unavailable');
      return;
    }
    final selectionEvidence =
        selection?.evidence.name ??
        pending.selectionFailure ??
        'no-preloaded-selection';
    final allowedTrackId = _confirmedVideoTrackId(
      pending.plan,
      videoTracks,
    );
    if (allowedTrackId == null) {
      _completeUnknownOutput(
        pending,
        '$selectionEvidence+file-loaded-track-selection-unconfirmed',
      );
      return;
    }
    try {
      // FILE_LOADED 可以先于首份输出参数到达；保持暂停，等待同一文件的事实。
      if (!_hasOutputGeometry(videoOutputParameters)) {
        videoOutputParameters = await pending.waitForGeometry(
          _remaining(pending.context),
          live: pending.plan.timeline.kind == PlaybackTimelineKind.live,
        );
        if (!pending.context.isCurrent() || !identical(_pendingLoad, pending)) {
          _completeUnknownOutput(pending, 'output-geometry-expired');
          return;
        }
      }
      final sourceWidth = videoOutputParameters?.width;
      final sourceHeight = videoOutputParameters?.height;
      if (sourceWidth != null &&
          sourceHeight != null &&
          sourceWidth > 0 &&
          sourceHeight > 0) {
        _rendererSourceSize = (width: sourceWidth, height: sourceHeight);
      }
      final confirmation = await output
          .confirmFileLoaded(
            pending.token,
            videoOutputParameters,
            videoTracks: videoTracks,
            allowedTrackId: allowedTrackId,
          )
          .timeout(_remaining(pending.context));
      if (!pending.context.isCurrent() ||
          !identical(_pendingLoad, pending) ||
          confirmation.outputEpoch != pending.token.outputEpoch) {
        await output.invalidateOutputGeneration(pending.token);
        _completeUnknownOutput(pending, 'file-loaded-confirmation-expired');
        return;
      }
      if (confirmation.strategy == OutputPreparationStrategy.noVideo) {
        _hasVideo = false;
        _completeOutput(
          pending,
          PlaybackOutputPreparation(
            strategy: PlaybackOutputStrategy.noVideo,
            evidence: confirmation.evidence.name,
            outputEpoch: confirmation.outputEpoch,
            hasVideo: false,
          ),
        );
        return;
      }
      if (confirmation.strategy != OutputPreparationStrategy.prepared &&
          confirmation.strategy != OutputPreparationStrategy.legacyAttached) {
        _completeUnknownOutput(
          pending,
          '$selectionEvidence+${confirmation.evidence.name}',
        );
        return;
      }
      final attached = await output
          .waitForOutputAttach(pending.token)
          .timeout(_remaining(pending.context));
      if (!pending.context.isCurrent() ||
          !identical(_pendingLoad, pending) ||
          attached.outputEpoch != pending.token.outputEpoch ||
          (attached.strategy != OutputPreparationStrategy.prepared &&
              attached.strategy != OutputPreparationStrategy.legacyAttached)) {
        _completeUnknownOutput(pending, attached.evidence.name);
        return;
      }
      var outputWidth =
          attached.geometry?.width ?? confirmation.geometry?.width;
      var outputHeight =
          attached.geometry?.height ?? confirmation.geometry?.height;
      if (Platform.isWindows) {
        final target = VideoOutputSizePolicy.fitWithinLimit(
          source: VideoOutputSizePolicy.videoDisplaySize(
            VideoParams(
              dw:
                  videoOutputParameters?.displayWidth ??
                  videoOutputParameters?.width,
              dh:
                  videoOutputParameters?.displayHeight ??
                  videoOutputParameters?.height,
              rotate: videoOutputParameters?.rotation,
            ),
          ),
          limit: WindowsVideoOutputLimit.detected,
        );
        if (target != null) {
          // 在暂停加载阶段完成限幅，页面挂载后直接播放最终尺寸的纹理。
          await output
              .setSize(width: target.width, height: target.height)
              ?.timeout(_remaining(pending.context));
          if (!pending.context.isCurrent() ||
              !identical(_pendingLoad, pending)) {
            _completeUnknownOutput(pending, 'output-size-expired');
            return;
          }
          outputWidth = target.width;
          outputHeight = target.height;
        }
      }
      _completeOutput(
        pending,
        PlaybackOutputPreparation(
          strategy: _playbackOutputStrategy(attached.strategy),
          evidence:
              '$selectionEvidence+'
              '${confirmation.evidence.name}+${attached.evidence.name}',
          outputEpoch: attached.outputEpoch,
          width: outputWidth,
          height: outputHeight,
          hasVideo: true,
        ),
      );
    } on PlaybackFailure catch (failure) {
      pending.failLoad(failure, 'video-output-geometry-unavailable');
      _diagnostics?.event(
        'media.startup.failed',
        level: DiagnosticLogLevel.error,
        details: {
          'loadId': pending.context.loadId,
          'operation': failure.operation,
          'cause': failure.cause,
        },
      );
    } catch (error) {
      _completeUnknownOutput(
        pending,
        'file-loaded-output-failed:${error.runtimeType}',
      );
    }
  }

  bool _hasOutputGeometry(NativeVideoOutputParameters? value) =>
      value != null &&
      (value.width ?? 0) > 0 &&
      (value.height ?? 0) > 0 &&
      value.pixelAspectRatio != null &&
      value.rotation != null;

  void _tryRetireBinding(_NativeFileBinding binding) {
    if (binding.endFileSeen && binding.unloaded) {
      if (!binding.retired.isCompleted) binding.retired.complete();
    }
  }

  void _completeOutput(
    _PendingNativeLoad pending,
    PlaybackOutputPreparation output,
  ) {
    if (pending.output.isCompleted) return;
    pending.output.complete(output);
    pending.resultMaybeComplete();
  }

  void _completeUnknownOutput(_PendingNativeLoad pending, String evidence) {
    _completeOutput(
      pending,
      PlaybackOutputPreparation(
        strategy: PlaybackOutputStrategy.unknown,
        evidence: evidence,
        outputEpoch: pending.token.outputEpoch,
        hasVideo: pending.hasVideo,
      ),
    );
  }

  void _markNativeLifecycleUnknown(String reason) {
    if (_nativeLifecycleUnknown) return;
    _nativeLifecycleLost.complete();
    _syncVideoFrameSampling();
    _frameTimings.withdraw(Timeline.now);
    _diagnostics?.event(
      'native.lifecycle.unknown',
      level: DiagnosticLogLevel.error,
      details: {'reason': reason, 'batchId': _lastBatchId},
    );
    if (_shutdownRequested) return;
    final binding = _activeBinding;
    final pending = _pendingLoad;
    final failure = PlaybackFailure(
      category: PlaybackFailureCategory.capability,
      operation: 'native-lifecycle',
      stage: pending == null ? PlaybackStage.observing : PlaybackStage.opening,
      recoverable: false,
      cause: reason,
    );
    pending?.failLoad(failure, 'native-file-identity-unknown');
    pending?.identityLost.complete();
    if (binding == null || binding.retiring) return;
    _emit(
      PlaybackRuntimeFailure(
        runtimeId: runtimeId,
        loadId: binding.loadId,
        failure: failure,
      ),
    );
  }

  PlaybackRuntimeLoadResult _nativeLifecycleLoadFailure([Object? error]) =>
      _loadFailure(
        PlaybackFailureCategory.capability,
        'native-lifecycle',
        error ?? 'Native file identity or unload barrier is unknown.',
      );

  PlaybackOutputStrategy _playbackOutputStrategy(
    OutputPreparationStrategy strategy,
  ) => switch (strategy) {
    OutputPreparationStrategy.prepared => PlaybackOutputStrategy.prepared,
    OutputPreparationStrategy.noVideo => PlaybackOutputStrategy.noVideo,
    OutputPreparationStrategy.legacyAttached =>
      PlaybackOutputStrategy.legacyAttached,
    OutputPreparationStrategy.unknown => PlaybackOutputStrategy.unknown,
  };

  void _handleRuntimeNativeError(Object error) {
    _markNativeLifecycleUnknown('Native event stream error: $error');
    _pendingLoad?.fail(error);
  }
}

class _PendingNativeLoad extends NativeLoadReadiness {
  _PendingNativeLoad({
    required this.plan,
    required this.context,
    required this.token,
  }) : super(outputEpoch: token.outputEpoch);

  final PlaybackPlan plan;
  final PlaybackExecutionContext context;
  final OutputOperationToken token;
  final Completer<void> started = Completer<void>();
  final Completer<void> identityLost = Completer<void>();
  _NativeFileBinding? binding;
  OutputLoadSelectionResult? selection;
  String? selectionFailure;
  Set<String>? preloadedVideoTrackIds;
  bool explicitAudioOnly = false;

  void fail(Object error) {
    if (!output.isCompleted) {
      output.complete(
        PlaybackOutputPreparation(
          strategy: PlaybackOutputStrategy.unknown,
          evidence: 'native-file-identity-unknown',
          outputEpoch: token.outputEpoch,
          hasVideo: hasVideo,
        ),
      );
    }
    if (!result.isCompleted) {
      result.complete(
        PlaybackRuntimeLoadResult(
          loaded: false,
          output: PlaybackOutputPreparation(
            strategy: PlaybackOutputStrategy.unknown,
            evidence: 'native-file-identity-unknown',
            outputEpoch: token.outputEpoch,
            hasVideo: hasVideo,
          ),
          failure: PlaybackFailure(
            category: PlaybackFailureCategory.capability,
            operation: 'native-file-identity',
            stage: PlaybackStage.opening,
            recoverable: false,
            cause: error.toString(),
          ),
        ),
      );
    }
  }
}

class _NativeFileBinding {
  _NativeFileBinding({
    required this.entryId,
    required this.loadId,
    required this.token,
  });

  final int? entryId;
  final int loadId;
  final OutputOperationToken? token;
  final Completer<void> retired = Completer<void>();
  bool endFileSeen = false;
  bool unloaded = false;
  bool retiring = false;
  bool eofReported = false;
  Duration? endPosition;
  Duration? endDuration;
}

class _NativeIdentityFailure implements Exception {
  const _NativeIdentityFailure(this.message);

  final String message;

  @override
  String toString() => message;
}
