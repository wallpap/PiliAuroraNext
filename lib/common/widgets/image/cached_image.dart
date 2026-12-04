import 'dart:async';
import 'dart:collection';
import 'dart:io' show File;
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:cached_network_image_ce/cached_network_image.dart'
    show BaseCacheManager, DefaultCacheManager, FileInfo;
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';
import 'package:pili_aurora_next/services/diagnostics/diagnostics.dart';
import 'package:pili_aurora_next/common/widgets/image/image_resources.dart';
import 'package:pili_aurora_next/common/widgets/image/src/animation_frames.dart';
import 'package:pili_aurora_next/common/widgets/image/src/image_sampling.dart';

export 'src/image_sampling.dart' show ImageDecodeTarget;

/// 静态导出可在暂停动画时继续加载图片。
class ImageLoadingScope extends InheritedWidget {
  const ImageLoadingScope({
    super.key,
    required this.enabled,
    required super.child,
  });

  final bool enabled;

  static bool isEnabled(BuildContext context) =>
      context
          .dependOnInheritedWidgetOfExactType<ImageLoadingScope>()
          ?.enabled ??
      TickerMode.valuesOf(context).enabled;

  @override
  bool updateShouldNotify(ImageLoadingScope oldWidget) =>
      enabled != oldWidget.enabled;
}

/// 静态帧和完整缓存的内置短动图沿用 LRU。其他动图在最后一个监听退出时
/// 交还缓存句柄。显式 keepAlive 仍可保留暂停中的动画。
class CachedImageCache extends ImageCache {
  final _entries = <Object, _ImageCacheEntry>{};

  @override
  ImageStreamCompleter? putIfAbsent(
    Object key,
    ImageStreamCompleter Function() loader, {
    ImageErrorListener? onError,
  }) {
    final completer = super.putIfAbsent(key, loader, onError: onError);
    if (completer is _ImageCompleter &&
        !identical(_entries[key]?.completer, completer)) {
      _entries.remove(key)?.detach();
      late _ImageCacheEntry entry;
      entry = _ImageCacheEntry(
        completer,
        onIdle: () {
          if (completer._animated &&
              !completer._owner.retainsCompletedAnimation &&
              identical(_entries[key], entry)) {
            // 使用 ImageCache 收到的真实键，兼容 ResizeImage 等外层 provider。
            evict(key, includeLive: false);
          }
        },
        onRelease: () {
          if (identical(_entries[key], entry)) _entries.remove(key);
          entry.detach();
        },
      );
      _entries[key] = entry;
    }
    return completer;
  }

  @override
  bool evict(Object key, {bool includeLive = true}) {
    _entries.remove(key)?.detach();
    return super.evict(key, includeLive: includeLive);
  }

  @override
  void clear() {
    for (final entry in _entries.values) {
      entry.detach();
    }
    _entries.clear();
    super.clear();
  }
}

class _ImageCacheEntry {
  _ImageCacheEntry(
    this.completer, {
    required this.onIdle,
    required this.onRelease,
  }) {
    completer._onIdle.add(onIdle);
    completer._onRelease.add(onRelease);
  }

  final _ImageCompleter completer;
  final VoidCallback onIdle;
  final VoidCallback onRelease;

  void detach() {
    completer._onIdle.remove(onIdle);
    completer._onRelease.remove(onRelease);
  }
}

/// 复用磁盘缓存和 Flutter 图片缓存，统一管理解码器与帧的生命周期。
class CachedImageProvider extends ImageProvider<CachedImageProvider> {
  const CachedImageProvider(
    this.url, {
    this.cacheManager,
    this.width,
    this.height,
    this.maxDecodePixels,
    this.decodeTarget,
    this.scale = 1,
  }) : assert(width == null || width > 0),
       assert(height == null || height > 0),
       assert(maxDecodePixels == null || maxDecodePixels > 0);

  final String url;
  final BaseCacheManager? cacheManager;
  final int? width;
  final int? height;
  final int? maxDecodePixels;
  final double scale;
  final ImageDecodeTarget? decodeTarget;

  // 同一张图在不同卡片尺寸下有不同的解码缓存，但应共享正在进行的下载。
  // 这里只保存进行中的任务；完成或失败后立即移除。
  static final _pendingFiles = <(BaseCacheManager, String), Future<File>>{};

  Future<File> getSourceFile() => _getFile();

  Future<void> prefetchSourceFile() async {
    final manager = cacheManager ?? DefaultCacheManager.instance!;
    if (await manager.getFileFromCache(url) == null) await _getFile();
  }

  Future<File> _getFile() {
    final manager = cacheManager ?? DefaultCacheManager.instance!;
    final key = (manager, url);
    return _pendingFiles.putIfAbsent(key, () {
      final result = Completer<File>();
      // 先显示可用的磁盘缓存。继续消费流，让过期文件在后台更新，
      // 避免离线时已有图片也必须等待网络；更新后的文件供后续加载使用。
      unawaited(_readFileStream(manager, result, key));
      return result.future;
    });
  }

  Future<void> _readFileStream(
    BaseCacheManager manager,
    Completer<File> result,
    (BaseCacheManager, String) key,
  ) async {
    final operation = Diagnostics.instance.begin('imageFile', '读取图片文件');
    try {
      await for (final event in manager.getFileStream(url)) {
        if (event is FileInfo && !result.isCompleted) {
          result.complete(event.file);
        }
      }
      if (!result.isCompleted) throw StateError('图片缓存没有返回文件');
    } catch (error, stack) {
      operation?.finish(error: error);
      // 已显示旧缓存时，后台刷新失败不应移除可用图片。
      if (!result.isCompleted) result.completeError(error, stack);
    } finally {
      operation?.finish();
      _pendingFiles.remove(key);
    }
  }

  @override
  Future<CachedImageProvider> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture<CachedImageProvider>(this);

  @override
  ImageStreamCompleter loadImage(
    CachedImageProvider key,
    ImageDecoderCallback decode,
  ) {
    final owner = _CodecOwner();
    return _ImageCompleter(
      owner,
      codec: _load(decode, owner),
      scale: scale,
      debugLabel: url,
    );
  }

  Future<ui.Codec> _load(ImageDecoderCallback decode, _CodecOwner owner) async {
    TraceOperation? operation;
    try {
      final file = await _getFile();
      return await owner.load(() async {
        operation = Diagnostics.instance.begin(
          'imageDecode',
          '创建图片解码器',
          details: {
            'width': width,
            'height': height,
            'maxPixels': maxDecodePixels,
          },
        );
        // 直接映射缓存文件，避免 readAsBytes 与 ImmutableBuffer 各持有一份数据。
        final buffer = await ui.ImmutableBuffer.fromFilePath(file.path);
        final codec = await decode(
          buffer,
          getTargetSize:
              width != null ||
                  height != null ||
                  maxDecodePixels != null ||
                  decodeTarget != null
              ? (sourceWidth, sourceHeight) {
                  owner.sourceSize = Size(
                    sourceWidth.toDouble(),
                    sourceHeight.toDouble(),
                  );
                  return _targetSize(sourceWidth, sourceHeight);
                }
              : null,
        );
        return codec;
      });
    } catch (error) {
      operation?.finish(error: error);
      if (error is! _ImageDecodeCancelled) {
        scheduleMicrotask(
          () => PaintingBinding.instance.imageCache.evict(this),
        );
      }
      rethrow;
    } finally {
      operation?.finish();
    }
  }

  ui.TargetImageSize _targetSize(int sourceWidth, int sourceHeight) {
    if (decodeTarget case final target?) {
      return target.targetSize(
        sourceWidth,
        sourceHeight,
        maximumPixels: maxDecodePixels,
      );
    }
    var ratio = 1.0;
    if (width != null) ratio = math.min(ratio, width! / sourceWidth);
    if (height != null) ratio = math.min(ratio, height! / sourceHeight);
    if (maxDecodePixels case final limit?) {
      ratio = math.min(ratio, math.sqrt(limit / (sourceWidth * sourceHeight)));
    }
    return ui.TargetImageSize(
      width: math.max(1, (sourceWidth * ratio).floor()),
      height: math.max(1, (sourceHeight * ratio).floor()),
    );
  }

  @override
  bool operator ==(Object other) =>
      other is CachedImageProvider &&
      url == other.url &&
      cacheManager == other.cacheManager &&
      width == other.width &&
      height == other.height &&
      maxDecodePixels == other.maxDecodePixels &&
      decodeTarget == other.decodeTarget &&
      scale == other.scale;

  @override
  int get hashCode => Object.hash(
    url,
    cacheManager,
    width,
    height,
    maxDecodePixels,
    scale,
    decodeTarget,
  );
}

class LocalImageProvider extends ImageProvider<LocalImageProvider> {
  const LocalImageProvider(
    this.file, {
    this.width,
    this.height,
    this.maxDecodePixels,
    this.scale = 1,
    this.decodeTarget,
  });

  final File file;
  final int? width;
  final int? height;
  final int? maxDecodePixels;
  final double scale;
  final ImageDecodeTarget? decodeTarget;

  @override
  Future<LocalImageProvider> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture(this);

  @override
  ImageStreamCompleter loadImage(
    LocalImageProvider key,
    ImageDecoderCallback decode,
  ) {
    final owner = _CodecOwner();
    final codec = owner.load(() async {
      final buffer = await ui.ImmutableBuffer.fromFilePath(file.path);
      return decode(
        buffer,
        getTargetSize:
            width != null ||
                height != null ||
                maxDecodePixels != null ||
                decodeTarget != null
            ? (sourceWidth, sourceHeight) {
                owner.sourceSize = Size(
                  sourceWidth.toDouble(),
                  sourceHeight.toDouble(),
                );
                return _targetSize(sourceWidth, sourceHeight);
              }
            : null,
      );
    });
    return _ImageCompleter(
      owner,
      codec: codec.catchError((Object error, StackTrace stack) {
        if (error is! _ImageDecodeCancelled) {
          scheduleMicrotask(
            () => PaintingBinding.instance.imageCache.evict(this),
          );
        }
        Error.throwWithStackTrace(error, stack);
      }),
      scale: scale,
      debugLabel: file.path,
    );
  }

  ui.TargetImageSize _targetSize(int sourceWidth, int sourceHeight) =>
      decodeTarget?.targetSize(
        sourceWidth,
        sourceHeight,
        maximumPixels: maxDecodePixels,
      ) ??
      _frameTargetSize(
        sourceWidth,
        sourceHeight,
        width: width,
        height: height,
        maxDecodePixels: maxDecodePixels,
      );

  @override
  bool operator ==(Object other) =>
      other is LocalImageProvider &&
      file.path == other.file.path &&
      width == other.width &&
      height == other.height &&
      maxDecodePixels == other.maxDecodePixels &&
      scale == other.scale &&
      decodeTarget == other.decodeTarget;
  @override
  int get hashCode => Object.hash(
    file.path,
    width,
    height,
    maxDecodePixels,
    scale,
    decodeTarget,
  );
}

/// 播放应用内的短循环素材，沿用 Image.asset 的布局和解码采样。
class AnimatedAssetImage extends Image {
  AnimatedAssetImage(
    String assetName, {
    super.key,
    super.width,
    super.height,
    super.color,
    super.filterQuality,
    super.semanticLabel,
    int? cacheWidth,
    int? cacheHeight,
  }) : super(
         image: ResizeImage.resizeIfNeeded(
           cacheWidth,
           cacheHeight,
           AnimatedAssetImageProvider(assetName),
         ),
       );
}

/// 为短循环素材复用首轮已合成帧，保留原始帧时长。
class AnimatedAssetImageProvider
    extends ImageProvider<({AssetBundleImageKey asset})> {
  const AnimatedAssetImageProvider(this.assetName);

  final String assetName;

  @override
  Future<({AssetBundleImageKey asset})> obtainKey(
    ImageConfiguration configuration,
  ) =>
      AssetImage(assetName)
          .obtainKey(configuration)
          .then((key) => (asset: key));

  @override
  ImageStreamCompleter loadImage(
    ({AssetBundleImageKey asset}) key,
    ImageDecoderCallback decode,
  ) {
    final asset = key.asset;
    final owner = _CodecOwner(cacheCompletedAnimation: true);
    final codec = owner.load(
      () async => decode(await asset.bundle.loadBuffer(asset.name)),
      minimumFrameDuration: Duration.zero,
    );
    return _ImageCompleter(
      owner,
      codec: codec.catchError((Object error, StackTrace stack) {
        if (error is! _ImageDecodeCancelled) {
          PaintingBinding.instance.imageCache.evict(key);
        }
        Error.throwWithStackTrace(error, stack);
      }),
      scale: asset.scale,
      debugLabel: asset.name,
    );
  }

  @override
  bool operator ==(Object other) =>
      other.runtimeType == runtimeType &&
      other is AnimatedAssetImageProvider &&
      other.assetName == assetName;

  @override
  int get hashCode => Object.hash(runtimeType, assetName);
}

ImageWork<ui.Image> loadImageFrame(
  File file, {
  ImageDecoderCallback? decode,
  int? width,
  int? height,
  int? maxDecodePixels,
  ImageResources? resources,
  Object? owner,
  bool Function()? isCurrent,
}) => (resources ?? ImageResources.shared).schedule(
  () async {
    if (isCurrent?.call() == false) throw const _ImageDecodeCancelled();
    final buffer = await ui.ImmutableBuffer.fromFilePath(file.path);
    if (isCurrent?.call() == false) {
      buffer.dispose();
      throw const _ImageDecodeCancelled();
    }
    final codec = await (decode ?? ui.instantiateImageCodecWithSize)(
      buffer,
      getTargetSize: width != null || height != null || maxDecodePixels != null
          ? (sourceWidth, sourceHeight) => _frameTargetSize(
              sourceWidth,
              sourceHeight,
              width: width,
              height: height,
              maxDecodePixels: maxDecodePixels,
            )
          : null,
    );
    try {
      return (await codec.getNextFrame()).image;
    } finally {
      codec.dispose();
    }
  },
  dispose: (image) => image.dispose(),
  owner: owner,
);

ui.TargetImageSize _frameTargetSize(
  int sourceWidth,
  int sourceHeight, {
  int? width,
  int? height,
  int? maxDecodePixels,
}) {
  var ratio = 1.0;
  if (width != null) ratio = math.min(ratio, width / sourceWidth);
  if (height != null) ratio = math.min(ratio, height / sourceHeight);
  if (maxDecodePixels != null) {
    ratio = math.min(
      ratio,
      math.sqrt(maxDecodePixels / (sourceWidth * sourceHeight)),
    );
  }
  return ui.TargetImageSize(
    width: math.max(1, (sourceWidth * ratio).floor()),
    height: math.max(1, (sourceHeight * ratio).floor()),
  );
}

Future<ui.Image?> loadNetworkImageFrame(
  String url, {
  BaseCacheManager? cacheManager,
  ImageDecoderCallback? decode,
  int? width,
  int? height,
  int? maxDecodePixels,
  Object? owner,
  bool Function()? isCurrent,
}) async {
  final provider = CachedImageProvider(
    url,
    cacheManager: cacheManager,
  );
  final file = await provider._getFile();
  if (isCurrent?.call() == false) return null;
  final resources = ImageResources.shared;
  final key = (
    resources,
    provider,
    file.path,
    (width, height, maxDecodePixels),
    decode,
  );
  final batch = _pendingNetworkFrames.putIfAbsent(key, _NetworkFrameBatch.new);
  void detach() {
    if (identical(_pendingNetworkFrames[key], batch)) {
      _pendingNetworkFrames.remove(key);
    }
  }

  return batch.join(isCurrent, () async {
    try {
      return await loadImageFrame(
        file,
        decode: decode,
        width: width,
        height: height,
        maxDecodePixels: maxDecodePixels,
        resources: resources,
        owner: owner,
        isCurrent: () {
          if (batch.hasDemand()) return true;
          detach();
          return false;
        },
      ).result;
    } on _ImageDecodeCancelled {
      return null;
    } finally {
      detach();
    }
  });
}

typedef _NetworkFrameKey = (
  ImageResources,
  CachedImageProvider,
  String,
  (int?, int?, int?),
  ImageDecoderCallback?,
);
final _pendingNetworkFrames = <_NetworkFrameKey, _NetworkFrameBatch>{};

class _NetworkFrameBatch {
  final _waiting = <Completer<ui.Image?>, bool Function()?>{};

  bool _current(MapEntry<Completer<ui.Image?>, bool Function()?> entry) {
    if (entry.key.isCompleted) return false;
    try {
      if (entry.value?.call() != false) return true;
      entry.key.complete(null);
    } catch (error, stack) {
      entry.key.completeError(error, stack);
    }
    return false;
  }

  bool hasDemand() => _waiting.entries.any(_current);

  Future<ui.Image?> join(
    bool Function()? current,
    Future<ui.Image?> Function() load,
  ) {
    final result = Completer<ui.Image?>();
    _waiting[result] = current;
    if (_waiting.length == 1) unawaited(_deliver(load));
    return result.future;
  }

  Future<void> _deliver(Future<ui.Image?> Function() load) async {
    ui.Image? image;
    try {
      image = await load();
      Completer<ui.Image?>? last;
      for (final entry in _waiting.entries.where(_current)) {
        last?.complete(image?.clone());
        last = entry.key;
      }
      if (last != null) {
        last.complete(image);
        image = null;
      }
    } catch (error, stack) {
      for (final entry in _waiting.entries.where(_current)) {
        entry.key.completeError(error, stack);
      }
    } finally {
      image?.dispose();
    }
  }
}

/// 滚动或刷新可能早于文件读取完成；缓存和监听者都退出后，迟到的 codec
/// 也必须释放。只移除监听时不能释放仍被 ImageCache 保活的动图。
abstract interface class ImageSourceMetadata {
  Size? get sourceSize;
}

class _ImageCompleter extends ImageStreamCompleter
    implements ImageSourceMetadata {
  _ImageCompleter(
    this._owner, {
    required Future<ui.Codec> codec,
    required this.scale,
    required String debugLabel,
  }) {
    this.debugLabel = debugLabel;
    codec.then((value) {
      if (_released) {
        value.dispose();
        return;
      }
      _codec = value;
      _animated = value.frameCount > 1;
      _resume();
    }, onError: _reportDecodeError);
  }

  final _CodecOwner _owner;
  @override
  Size? get sourceSize => _owner.sourceSize;
  final double scale;
  ui.Codec? _codec;
  ui.FrameInfo? _nextFrame;
  Timer? _timer;
  int? _frameCallback;
  Duration? _shownTimestamp;
  Duration? _frameDuration;
  int _framesEmitted = 0;
  bool _decoding = false;
  bool _emitting = false;
  bool _released = false;
  int _handles = 0;
  bool _hadListener = false;
  bool _animated = false;
  final _onIdle = <VoidCallback>{};
  final _onRelease = <VoidCallback>{};

  void _resume() {
    if (!hasListeners || _released || _emitting) return;
    // 恢复监听时复用待显示帧或在途请求，避免迟到结果覆盖下一帧。
    if (_nextFrame != null) {
      _scheduleFrame();
    } else if (_codec != null && !_decoding) {
      unawaited(_decodeNextFrame());
    }
  }

  Future<void> _decodeNextFrame() async {
    _decoding = true;
    try {
      final frame = await _codec!.getNextFrame();
      if (_released) {
        frame.image.dispose();
        return;
      }
      _nextFrame = frame;
      if (_codec!.frameCount == 1) {
        if (hasListeners) _emitFrame();
      } else if (hasListeners) {
        _scheduleFrame();
      }
    } catch (error, stack) {
      _reportDecodeError(error, stack);
    } finally {
      _decoding = false;
    }
  }

  void _reportDecodeError(Object error, StackTrace stack) {
    reportError(
      context: ErrorDescription('resolving an image frame'),
      exception: error,
      stack: stack,
      silent: true,
    );
  }

  void _scheduleFrame() {
    if (_frameCallback != null || _timer != null) return;
    _frameCallback = SchedulerBinding.instance.scheduleFrameCallback((
      timestamp,
    ) {
      _frameCallback = null;
      if (!hasListeners || _released || _nextFrame == null) return;
      final remaining = _shownTimestamp == null
          ? Duration.zero
          : _frameDuration! - (timestamp - _shownTimestamp!);
      if (remaining > Duration.zero) {
        _timer = Timer(remaining * timeDilation, () {
          _timer = null;
          _scheduleFrame();
        });
        return;
      }
      _shownTimestamp = timestamp;
      _emitFrame();
      _resume();
    });
  }

  void _emitFrame() {
    final frame = _nextFrame!;
    _nextFrame = null;
    _frameDuration = frame.duration;
    _framesEmitted++;
    _emitting = true;
    try {
      setImage(
        ImageInfo(
          image: frame.image,
          scale: scale,
          debugLabel: debugLabel,
        ),
      );
    } finally {
      _emitting = false;
    }
    final codec = _codec;
    if (codec != null &&
        (codec.frameCount == 1 ||
            (codec.repetitionCount != -1 &&
                _framesEmitted ~/ codec.frameCount > codec.repetitionCount))) {
      codec.dispose();
      _codec = null;
    }
  }

  @override
  void addListener(ImageStreamListener listener) {
    _hadListener = true;
    _owner.hasListeners = true;
    super.addListener(listener);
    _resume();
  }

  @override
  void removeListener(ImageStreamListener listener) {
    super.removeListener(listener);
    _owner.hasListeners = hasListeners;
    if (!hasListeners) {
      _timer?.cancel();
      _timer = null;
      if (_frameCallback case final callback?) {
        SchedulerBinding.instance.cancelFrameCallbackWithId(callback);
        _frameCallback = null;
      }
      _owner.releaseIdleAdmission();
      for (final callback in _onIdle.toList()) {
        callback();
      }
    }
    _releaseIfUnused();
  }

  @override
  ImageStreamCompleterHandle keepAlive() {
    _handles++;
    return _ImageHandle(super.keepAlive(), () {
      _handles--;
      _releaseIfUnused();
    });
  }

  @override
  void reportError({
    DiagnosticsNode? context,
    required Object exception,
    StackTrace? stack,
    InformationCollector? informationCollector,
    bool silent = false,
  }) {
    // 排队期间退出的图片没有帧可交付，取消属于正常生命周期结束。
    if (exception is _ImageDecodeCancelled) return;
    super.reportError(
      context: context,
      exception: exception,
      stack: stack,
      informationCollector: informationCollector,
      silent: silent,
    );
  }

  void _releaseIfUnused() {
    if (_released || !_hadListener || hasListeners || _handles != 0) return;
    _released = true;
    _nextFrame?.image.dispose();
    _nextFrame = null;
    _owner.dispose();
    _codec = null;
    for (final callback in _onRelease.toList()) {
      callback();
    }
    _onIdle.clear();
    _onRelease.clear();
  }
}

class _ImageHandle implements ImageStreamCompleterHandle {
  _ImageHandle(this._delegate, this._onDispose);

  final ImageStreamCompleterHandle _delegate;
  final VoidCallback _onDispose;

  @override
  void dispose() {
    _delegate.dispose();
    _onDispose();
  }
}

class _CodecOwner {
  _CodecOwner({this.cacheCompletedAnimation = false});

  final bool cacheCompletedAnimation;
  final _resources = ImageResources.shared;
  Size? sourceSize;
  _ThrottledCodec? _codec;
  _DecodeAdmission? _admission;
  bool _disposed = false;
  bool hasListeners = false;

  bool get retainsCompletedAnimation =>
      cacheCompletedAnimation && (_codec?.hasCachedCycle ?? false);

  Future<ui.Codec> load(
    Future<ui.Codec> Function() create, {
    Duration minimumFrameDuration = const Duration(milliseconds: 100),
  }) async {
    if (_disposed) throw const _ImageDecodeCancelled();
    final admission = _admission = _DecodeAdmission(_resources.admit());
    try {
      await admission.ready;
      if (_disposed || admission.cancelled) throw const _ImageDecodeCancelled();
      final codec = await create();
      final managed = _codec = _ThrottledCodec(
        codec,
        admission,
        _resources,
        minimumFrameDuration,
        cacheCompletedAnimation,
      );
      if (_disposed || admission.cancelled) {
        managed.dispose();
        throw const _ImageDecodeCancelled();
      }
      // 暂停的保活流可能暂不请求首帧，先归还名额，避免阻塞其他图片。
      if (!hasListeners) managed.releaseIdleAdmission();
      return managed;
    } catch (_) {
      admission.release();
      rethrow;
    } finally {
      _admission = null;
    }
  }

  void dispose() {
    _disposed = true;
    _admission?.cancel();
    _codec?.dispose();
    _codec = null;
  }

  void releaseIdleAdmission() => _codec?.releaseIdleAdmission();
}

/// 按需解码并复用循环帧，最短帧时长由调用方指定。
class _ThrottledCodec implements ui.Codec {
  _ThrottledCodec(
    this._codec,
    this._decodeAdmission,
    this._resources,
    this._minimumFrameDuration,
    this._releaseNativeWhenCached,
  ) {
    Diagnostics.instance.gauge('imageCodecs', ++_activeCodecs);
  }

  static int _activeCodecs = 0;

  final ui.Codec _codec;
  final ImageResources _resources;
  final Duration _minimumFrameDuration;
  final bool _releaseNativeWhenCached;
  bool _disposed = false;
  bool _nativeDisposed = false;
  bool _firstFrame = true;
  bool _decoding = false;
  _FrameAdmission? _admission;
  _DecodeAdmission? _decodeAdmission;
  AnimationFrameSequence? _replay;
  bool get hasCachedCycle => _replay?.isComplete ?? false;

  @override
  late final int frameCount = _codec.frameCount;

  @override
  late final int repetitionCount = _codec.repetitionCount;

  void releaseIdleAdmission() {
    if (_decoding) return;
    _decodeAdmission?.release();
    _decodeAdmission = null;
  }

  @override
  Future<ui.FrameInfo> getNextFrame() async {
    if (_disposed) throw const _ImageDecodeCancelled();
    if (_replay?.next() case final frame?) {
      _disposeNativeCodec();
      return frame;
    }
    if (_nativeDisposed) throw const _ImageDecodeCancelled();
    _decoding = true;
    final admission = _decodeAdmission ??= _DecodeAdmission(_resources.admit());
    TraceOperation? operation;
    try {
      await admission.ready;
      if (_disposed || admission.cancelled) {
        if (admission.cancelled) dispose();
        throw const _ImageDecodeCancelled();
      }
      operation = Diagnostics.instance.begin('imageFrame', '解码图片帧');
      final frame = await _codec.getNextFrame();
      operation?.finish(
        details: {
          'width': frame.image.width,
          'height': frame.image.height,
          'rgbaBytes': frame.image.width * frame.image.height * 4,
        },
      );
      final first = _firstFrame;
      if (first && !_disposed) {
        _firstFrame = false;
        // 按解码字节数分批交付首帧，避免图片更新集中到同一个绘制周期。
        final admission = _admission = _FrameBudget.admit(
          frame.image.width * frame.image.height * 4,
        );
        await admission.ready;
        _admission = null;
      }
      if (_disposed || admission.cancelled) {
        frame.image.dispose();
        if (admission.cancelled) dispose();
        throw const _ImageDecodeCancelled();
      }
      if (frameCount == 1) return frame;
      final timed = frame.duration < _minimumFrameDuration
          ? TimedImageFrame(frame.image, _minimumFrameDuration)
          : frame;
      if (first && repetitionCount != 0) {
        _replay = _resources.animationFrames.reserve(frameCount, frame.image);
      }
      if (_replay case final replay?) {
        replay.remember(timed);
        if (_releaseNativeWhenCached && replay.isComplete) {
          _disposeNativeCodec();
        }
      }
      return timed;
    } catch (error) {
      _replay?.dispose();
      _replay = null;
      operation?.finish(error: error);
      rethrow;
    } finally {
      _decoding = false;
      admission.release();
      _decodeAdmission = null;
      operation?.finish();
      if (_disposed) _disposeNativeCodec();
    }
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _replay?.dispose();
    _replay = null;
    if (_decoding) {
      _decodeAdmission?.cancel();
    } else {
      _decodeAdmission?.release();
    }
    _admission?.cancel();
    _admission = null;
    // 原生 dispose 可能丢弃在途回调；等待取帧结束后再销毁，确保名额归还。
    if (!_decoding) _disposeNativeCodec();
  }

  void _disposeNativeCodec() {
    if (_nativeDisposed) return;
    _nativeDisposed = true;
    Diagnostics.instance.gauge('imageCodecs', --_activeCodecs);
    _codec.dispose();
  }
}

/// 图片首次可用时淡入一次；淡入结束后只返回图片本身，不再保留过渡层。
///
/// 图片和占位共用一个控制器，保留独立的淡入、淡出时长；
/// 动画结束后移除过渡结构，避免继续保留透明度合成层。
class _ImageFadeIn extends StatefulWidget {
  const _ImageFadeIn({
    super.key,
    required this.child,
    required this.placeholderBuilder,
    required this.duration,
    required this.fadeOutDuration,
    required this.ready,
  });

  /// 已解码的图片子树（`Image.frameBuilder` 的 child）。
  final Widget child;

  /// 图片尚未可用时显示的内容。
  final WidgetBuilder placeholderBuilder;

  /// 淡入时长；[Duration.zero] 表示直接显示。
  final Duration duration;
  final Duration fadeOutDuration;

  /// 图片是否已经可用。
  final bool ready;

  @override
  State<_ImageFadeIn> createState() => _ImageFadeInState();
}

class _ImageFadeInState extends State<_ImageFadeIn>
    with SingleTickerProviderStateMixin {
  AnimationController? _fade;

  AnimationController get _controller =>
      _fade ??= AnimationController(vsync: this, duration: _transitionDuration)
        ..addStatusListener(_onStatusChanged);

  Duration get _transitionDuration => Duration(
    microseconds: math.max(
      widget.duration.inMicroseconds,
      widget.fadeOutDuration.inMicroseconds,
    ),
  );

  late Animation<double> _imageOpacity;
  late Animation<double> _placeholderOpacity;

  /// 淡入已结束：子树退回普通结构，不再有过渡层。
  bool _done = false;

  @override
  void initState() {
    super.initState();
    _startIfReady();
  }

  @override
  void didUpdateWidget(_ImageFadeIn oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.ready) {
      // 图片再次不可用（例如换了 URL）：回到占位，下次可用时重新淡入。
      _fade?.reset();
      _done = false;
      return;
    }
    if (_transitionDuration == Duration.zero) {
      _fade?.stop();
      _done = true;
      return;
    }
    if (!oldWidget.ready) {
      _startIfReady();
    } else if (!_done &&
        (widget.duration != oldWidget.duration ||
            widget.fadeOutDuration != oldWidget.fadeOutDuration)) {
      _configureOpacities();
      _controller.forward();
    }
  }

  void _startIfReady() {
    if (!widget.ready) return;
    // didUpdateWidget 之后紧接着就会 build，无需 setState。
    if (_transitionDuration == Duration.zero) {
      _fade?.stop();
      _done = true;
      return;
    }
    _done = false;
    _configureOpacities();
    _controller.forward(from: 0);
  }

  void _configureOpacities() {
    _controller.duration = _transitionDuration;
    _imageOpacity = _opacity(widget.duration);
    _placeholderOpacity = _opacity(widget.fadeOutDuration, reverse: true);
  }

  Animation<double> _opacity(Duration duration, {bool reverse = false}) {
    if (duration == Duration.zero) {
      return AlwaysStoppedAnimation(reverse ? 0 : 1);
    }
    final opacity = _controller.drive(
      CurveTween(
        curve: Interval(
          0,
          duration.inMicroseconds / _transitionDuration.inMicroseconds,
        ),
      ),
    );
    return reverse ? opacity.drive(Tween<double>(begin: 1, end: 0)) : opacity;
  }

  void _onStatusChanged(AnimationStatus status) {
    if (status == AnimationStatus.completed && mounted) {
      setState(() => _done = true);
    }
  }

  @override
  void dispose() {
    _fade?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.ready) return widget.placeholderBuilder(context);
    if (_done) return widget.child;
    return Stack(
      alignment: Alignment.center,
      children: [
        if (widget.fadeOutDuration != Duration.zero)
          FadeTransition(
            opacity: _placeholderOpacity,
            child: widget.placeholderBuilder(context),
          ),
        if (widget.duration == Duration.zero)
          widget.child
        else
          FadeTransition(opacity: _imageOpacity, child: widget.child),
      ],
    );
  }
}

class CachedImage extends StatelessWidget {
  const CachedImage({
    super.key,
    required this.imageUrl,
    this.cacheManager,
    this.width,
    this.height,
    this.memCacheWidth,
    this.memCacheHeight,
    this.maxDecodePixels = 1 << 20,
    this.decodeTarget,
    this.fit,
    this.alignment = Alignment.center,
    this.filterQuality = FilterQuality.low,
    this.color,
    this.colorBlendMode,
    this.placeholder,
    this.errorBuilder,
    this.imageBuilder,
    this.fadeInDuration = const Duration(milliseconds: 120),
    this.fadeOutDuration = const Duration(milliseconds: 120),
    this.animateOnlyWhenVisible = false,
  });

  final String imageUrl;
  final BaseCacheManager? cacheManager;
  final double? width;
  final double? height;
  final int? memCacheWidth;
  final int? memCacheHeight;
  final int? maxDecodePixels;
  final ImageDecodeTarget? decodeTarget;
  final BoxFit? fit;
  final Alignment alignment;
  final FilterQuality filterQuality;
  final Color? color;
  final BlendMode? colorBlendMode;
  final Widget Function(BuildContext, String)? placeholder;
  final ImageErrorWidgetBuilder? errorBuilder;
  final Widget Function(Widget)? imageBuilder;
  final Duration fadeInDuration;
  final Duration fadeOutDuration;
  final bool animateOnlyWhenVisible;

  @override
  Widget build(BuildContext context) {
    // 隐藏页面保留业务状态，缩略图交还 LRU；恢复时只加载活动页面。
    if (!ImageLoadingScope.isEnabled(context)) {
      return SizedBox(width: width, height: height);
    }
    final provider = CachedImageProvider(
      imageUrl,
      cacheManager: cacheManager,
      width: decodeTarget == null ? memCacheWidth : null,
      height: decodeTarget == null ? memCacheHeight : null,
      maxDecodePixels: maxDecodePixels,
      decodeTarget: decodeTarget,
    );
    Widget buildImage(ImageProvider<CachedImageProvider> image) => Image(
      image: image,
      width: width,
      height: height,
      fit: fit,
      alignment: alignment,
      filterQuality: filterQuality,
      color: color,
      colorBlendMode: colorBlendMode,
      errorBuilder: errorBuilder ?? (context, _, _) => _placeholder(context),
      frameBuilder: (context, child, frame, synchronouslyLoaded) {
        if (frame != null) child = imageBuilder?.call(child) ?? child;
        if (synchronouslyLoaded && frame != null) return child;
        return _ImageFadeIn(
          key: ValueKey(imageUrl),
          ready: frame != null,
          duration: fadeInDuration,
          fadeOutDuration: fadeOutDuration,
          placeholderBuilder: _placeholder,
          child: child,
        );
      },
    );
    return animateOnlyWhenVisible
        ? _ViewportImageAnimation(provider: provider, builder: buildImage)
        : buildImage(provider);
  }

  Widget _placeholder(BuildContext context) => SizedBox(
    width: width,
    height: height,
    child: placeholder?.call(context, imageUrl),
  );
}

class _ViewportImageAnimation extends StatefulWidget {
  const _ViewportImageAnimation({
    required this.provider,
    required this.builder,
  });

  final CachedImageProvider provider;
  final Widget Function(ImageProvider<CachedImageProvider>) builder;

  @override
  State<_ViewportImageAnimation> createState() =>
      _ViewportImageAnimationState();
}

class _ViewportImageAnimationState extends State<_ViewportImageAnimation> {
  final _positions = <ScrollPosition>{};
  late var _provider = _MountedImageProvider(widget.provider);
  bool _visible = false;
  bool _checkScheduled = false;

  @override
  void didUpdateWidget(_ViewportImageAnimation oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.provider != widget.provider) {
      _provider = _MountedImageProvider(widget.provider);
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // 窗口尺寸变化时，即使滚动位置没变也需要重查裁剪范围。
    MediaQuery.maybeSizeOf(context);
    _stopListening();
    for (
      var scrollable = Scrollable.maybeOf(context);
      scrollable != null;
      scrollable = Scrollable.maybeOf(scrollable.context)
    ) {
      if (_positions.add(scrollable.position)) {
        scrollable.position.addListener(_scheduleCheck);
      }
    }
  }

  void _scheduleCheck() {
    if (_checkScheduled) return;
    _checkScheduled = true;
    SchedulerBinding.instance.addPostFrameCallback((_) {
      _checkScheduled = false;
      if (!mounted) return;
      final box = context.findRenderObject();
      final visible = box is RenderBox && box.hasSize && _isInViewport(box);
      if (_visible != visible) setState(() => _visible = visible);
    });
  }

  bool _isInViewport(RenderBox box) {
    if (box.size.isEmpty) return false;
    var visible = MatrixUtils.transformRect(
      box.getTransformTo(null),
      Offset.zero & box.size,
    );
    if (!visible.isFinite || visible.isEmpty) return false;
    RenderObject child = box;
    for (var parent = child.parent; parent != null; parent = child.parent) {
      if (!parent.paintsChild(child)) return false;
      final clip = parent.describeApproximatePaintClip(child);
      if (clip != null) {
        visible = visible.intersect(
          MatrixUtils.transformRect(parent.getTransformTo(null), clip),
        );
        if (!visible.isFinite || visible.isEmpty) return false;
      }
      child = parent;
    }
    return true;
  }

  void _stopListening() {
    for (final position in _positions) {
      position.removeListener(_scheduleCheck);
    }
    _positions.clear();
  }

  @override
  void dispose() {
    _stopListening();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    _scheduleCheck();
    // 图片仍会取首帧。缓存区只暂停后续帧，父级 TickerMode 继续生效。
    return TickerMode(enabled: _visible, child: widget.builder(_provider));
  }
}

class _MountedImageProvider extends ImageProvider<CachedImageProvider> {
  _MountedImageProvider(this.source);

  final CachedImageProvider source;
  _ImageCompleter? _completer;

  @override
  Future<CachedImageProvider> obtainKey(ImageConfiguration configuration) =>
      source.obtainKey(configuration);

  @override
  void resolveStreamForKey(
    ImageConfiguration configuration,
    ImageStream stream,
    CachedImageProvider key,
    ImageErrorListener handleError,
  ) {
    // TickerMode 变化时 Image 会重新解析。优先接回当前挂载仍保活的动图，
    // 即使全局缓存已在最后一个活动监听离开时将其逐出。
    if (_completer case final current?
        when current._animated && !current._released) {
      stream.setCompleter(current);
      return;
    }
    source.resolveStreamForKey(configuration, stream, key, handleError);
    if (stream.completer case final _ImageCompleter completer) {
      _completer = completer;
    }
  }
}

/// 按绘制周期分批交付图片首帧；不限制原生解码或保证 GPU 耗时。
abstract final class _FrameBudget {
  /// 每帧首帧交付的字节预算；单张超预算图片独占一批，避免永久等待。
  static const int _bytesPerFrame = 6 << 20;

  static int _bytes = 0;
  static bool _resetScheduled = false;
  static final _pending = Queue<_FrameAdmission>();

  static _FrameAdmission admit(int bytes) {
    final admission = _FrameAdmission(bytes);
    _pending.add(admission);
    _drain();
    return admission;
  }

  static void cancel(_FrameAdmission admission) {
    _pending.remove(admission);
    if (!admission._ready.isCompleted) admission._ready.complete();
    _drain();
  }

  static void _drain() {
    while (_pending.isNotEmpty &&
        (_bytes == 0 || _bytes + _pending.first.bytes <= _bytesPerFrame)) {
      final admission = _pending.removeFirst();
      _bytes += admission.bytes;
      admission._ready.complete();
    }
    if (_bytes == 0 || _resetScheduled) return;
    _resetScheduled = true;
    WidgetsBinding.instance
      ..addPostFrameCallback((_) {
        _bytes = 0;
        _resetScheduled = false;
        _drain();
      })
      ..ensureVisualUpdate();
  }
}

class _FrameAdmission {
  _FrameAdmission(this.bytes);

  final int bytes;
  final _ready = Completer<void>();

  Future<void> get ready => _ready.future;

  void cancel() => _FrameBudget.cancel(this);
}

/// 从文件映射、codec 创建到首帧交付共用名额，避免队列持有整批原生解码器。
class _DecodeAdmission {
  _DecodeAdmission(this._permit);
  final ImageDecodePermit _permit;
  Future<void> get ready => _permit.ready;
  bool get cancelled => _permit.cancelled;
  void cancel() => _permit.cancel();
  void release() => _permit.release();
}

class _ImageDecodeCancelled implements Exception {
  const _ImageDecodeCancelled();
}
