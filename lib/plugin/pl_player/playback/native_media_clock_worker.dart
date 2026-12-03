import 'dart:async';
import 'dart:developer' show Timeline;
import 'dart:ffi';
import 'dart:isolate';

import 'package:media_kit/ffi/ffi.dart';
import 'package:media_kit/generated/libmpv/bindings.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/media_clock.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/native_media_clock.dart';

typedef _Sample = ({int playlistEntryId, int continuity});

/// 同一 Player 复用一个读取 isolate。调用方串行采样，并在销毁 Player
/// 前等待 close 确认 worker 已退出。
class NativeMediaClockWorker {
  NativeMediaClockWorker({
    required this.handleAddress,
    required this.libraryPath,
  });

  final int handleAddress;
  final String libraryPath;
  RawReceivePort? _responses;
  SendPort? _commands;
  Completer<void>? _exited;
  Completer<PlaybackMediaAnchor?>? _pending;
  bool _closed = false;

  Future<PlaybackMediaAnchor?> sample({
    required int playlistEntryId,
    required int continuity,
  }) {
    if (_closed) return Future.value(null);
    if (_pending != null) throw StateError('已有媒体时钟采样在途');
    final result = _pending = Completer<PlaybackMediaAnchor?>();
    final request = (playlistEntryId: playlistEntryId, continuity: continuity);
    if (_commands case final commands?) {
      commands.send(request);
    } else {
      final responses = _responses = RawReceivePort(_handleResponse);
      _exited = Completer<void>();
      unawaited(
        Isolate.spawn(
          _runNativeMediaClockWorker,
          (responses.sendPort, libraryPath, handleAddress, request),
          onError: responses.sendPort,
          onExit: responses.sendPort,
          debugName: 'native-media-clock',
        ).then<void>((_) {}, onError: (Object _) => _finishWorker()),
      );
    }
    return result.future;
  }

  void _handleResponse(Object? message) {
    switch (message) {
      case (final SendPort? commands, final PlaybackMediaAnchor? anchor):
        if (commands != null) {
          _commands = commands;
          if (_closed) commands.send(null);
        }
        final result = _pending;
        _pending = null;
        result?.complete(anchor);
      case null:
        _finishWorker();
      // onError 先于 onExit 到达。等退出后再解除原生句柄的释放屏障。
    }
  }

  void _finishWorker() {
    _responses?.close();
    _responses = null;
    _commands = null;
    final result = _pending;
    final exited = _exited;
    _pending = null;
    _exited = null;
    result?.complete(null);
    exited?.complete();
  }

  Future<void> close() async {
    if (!_closed) {
      _closed = true;
      _commands?.send(null);
    }
    await _exited?.future;
  }
}

void _runNativeMediaClockWorker((SendPort, String, int, _Sample) start) {
  final (responses, libraryPath, handleAddress, first) = start;
  final mpv = MPV(DynamicLibrary.open(libraryPath));
  final handle = Pointer<mpv_handle>.fromAddress(handleAddress);
  String read(String property) {
    final name = property.toNativeUtf8();
    final value = mpv.mpv_get_property_string(handle, name);
    try {
      return value == nullptr ? '' : value.toDartString();
    } finally {
      calloc.free(name);
      if (value != nullptr) mpv.mpv_free(value.cast());
    }
  }

  void sample(_Sample request, [SendPort? commands]) {
    final anchor = sampleNativeMediaClock(
      readProperty: read,
      playlistEntryId: request.playlistEntryId,
      continuity: request.continuity,
      monotonicNowUs: () => Timeline.now,
    );
    responses.send((commands, anchor));
  }

  final commands = ReceivePort();
  sample(first, commands.sendPort);
  commands.listen((message) {
    if (message case final _Sample request) {
      sample(request);
    } else {
      commands.close();
    }
  });
}
