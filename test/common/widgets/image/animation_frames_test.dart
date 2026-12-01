import 'dart:ui' as ui;

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/common/widgets/image/cached_image.dart';
import 'package:pili_aurora_next/common/widgets/image/src/animation_frames.dart';

ui.Image _image(int size) {
  final recorder = ui.PictureRecorder();
  ui.Canvas(recorder).drawColor(const ui.Color(0xff123456), ui.BlendMode.src);
  final picture = recorder.endRecording();
  final image = picture.toImageSync(size, size);
  picture.dispose();
  return image;
}

class _Bundle extends CachingAssetBundle {
  @override
  Future<ByteData> load(String key) async => ByteData(1);

  @override
  Future<ui.ImmutableBuffer> loadBuffer(String key) =>
      ui.ImmutableBuffer.fromUint8List(Uint8List(1));
}

class _LoopingCodec implements ui.Codec {
  _LoopingCodec(this.frames);

  final List<ui.Image> frames;
  int requests = 0;
  int disposals = 0;

  @override
  int get frameCount => frames.length;

  @override
  int get repetitionCount => -1;

  @override
  Future<ui.FrameInfo> getNextFrame() async => TimedImageFrame(
    frames[requests++ % frameCount].clone(),
    const Duration(milliseconds: 50),
  );

  @override
  void dispose() => disposals++;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('asset playback keeps 50 ms frame timing and replays in order', (
    tester,
  ) async {
    const assetName = 'status.gif';
    const provider = AnimatedAssetImageProvider(assetName);
    final frames = [_image(2), _image(3), _image(4)];
    for (final frame in frames) {
      addTearDown(frame.dispose);
    }
    final codec = _LoopingCodec(frames);
    final key = (
      asset: AssetBundleImageKey(bundle: _Bundle(), name: assetName, scale: 2),
    );
    final cache = CachedImageCache();
    final stream = cache.putIfAbsent(
      key,
      () => provider.loadImage(key, (buffer, {getTargetSize}) async {
        buffer.dispose();
        return codec;
      }),
    )!;
    final shown = <int>[];
    final listener = ImageStreamListener((info, _) {
      expect(info.scale, 2);
      shown.add(frames.indexWhere(info.image.isCloneOf));
      info.dispose();
    });
    try {
      stream.addListener(listener);

      for (var i = 0; i < 30 && shown.isEmpty; i++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 2)),
        );
        await tester.pump();
      }
      expect(shown, [0]);
      for (var i = 1; i < 12; i++) {
        await tester.pump(const Duration(milliseconds: 49));
        expect(shown, hasLength(i));
        await tester.pump(const Duration(milliseconds: 1));
        expect(shown, hasLength(i + 1));
        if (shown.length == codec.frameCount) expect(codec.disposals, 1);
      }
      expect(shown, [for (var i = 0; i < 12; i++) i % frames.length]);
      expect(codec.requests, codec.frameCount);
      expect(codec.disposals, 1);
    } finally {
      stream.removeListener(listener);
    }

    expect(cache.statusForKey(key).keepAlive, isTrue);
    await tester.pump(const Duration(seconds: 1));
    expect(shown, hasLength(12));
    expect(
      cache.putIfAbsent(key, () => throw StateError('cache miss')),
      stream,
    );
    stream.addListener(listener);
    try {
      expect(shown.last, 2);
      await tester.pump();
      expect(shown.last, 0);
    } finally {
      stream.removeListener(listener);
      cache.evict(key);
    }
    tester.binding.scheduleFrame();
    await tester.pump();
    expect(codec.requests, codec.frameCount);
    for (final frame in frames) {
      expect(frame.debugGetOpenHandleStackTraces(), hasLength(1));
    }
  });

  test('only complete sequences replay and each frame keeps its duration and ownership', () {
    final cache = AnimationFrameCache();
    final source = _image(8);
    final handles = source.debugGetOpenHandleStackTraces()!.length;
    final sequence = cache.reserve(2, source)!;
    final durations = [
      const Duration(milliseconds: 100),
      const Duration(milliseconds: 215),
    ];
    sequence.remember(TimedImageFrame(source, durations.first));
    expect(sequence.next(), isNull);
    sequence.remember(TimedImageFrame(source, durations.last));
    final replayed = [for (var index = 0; index < 4; index++) sequence.next()!];
    cache.dispose();
    expect(sequence.next(), isNull);
    expect(cache.reserve(2, source), isNull);
    expect(replayed.map((frame) => frame.duration), [
      ...durations,
      ...durations,
    ]);
    for (final frame in replayed) {
      expect(frame.image.isCloneOf(source), isTrue);
      frame.image.dispose();
    }
    expect(source.debugGetOpenHandleStackTraces(), hasLength(handles));
    source.dispose();
  });

  test('active sequences share a byte limit and abandon a growing frame', () {
    final tiny = _image(8), larger = _image(256);
    final cache = AnimationFrameCache(maximumBytes: 4 * 4096);
    final first = cache.reserve(3, tiny)!
      ..remember(TimedImageFrame(tiny, Duration.zero));
    expect(cache.reserve(2, tiny), isNull);
    first.remember(TimedImageFrame(larger, Duration.zero));
    expect(first.next(), isNull);
    expect(tiny.debugGetOpenHandleStackTraces(), hasLength(1));
    final next = cache.reserve(4, tiny)!;
    first.dispose();
    expect(cache.reserve(2, tiny), isNull);
    next.dispose();
    expect(cache.reserve(4, tiny), isNotNull);
    cache.dispose();
    final standard = AnimationFrameCache();
    expect(standard.reserve(65, tiny), isNull);
    expect(standard.reserve(32, larger), isNull);
    standard.dispose();
    tiny.dispose();
    larger.dispose();
  });
}
