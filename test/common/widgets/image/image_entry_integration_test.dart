import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:cached_network_image_ce/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show RenderRepaintBoundary;
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:pili_aurora_next/common/widgets/image/cached_image.dart';
import 'package:pili_aurora_next/common/widgets/image/content_image.dart';
import 'package:pili_aurora_next/common/widgets/image/network_img_layer.dart';
import 'package:pili_aurora_next/common/widgets/image_grid/image_grid_view.dart';
import 'package:pili_aurora_next/pages/article/widgets/html_render.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';

import '../../../support/memory_box.dart';

class _Cache implements DefaultCacheManager {
  _Cache(this.file, {this.originalReady, this.other});
  final File file;
  final File? other;
  final Future<void>? originalReady;
  int loads = 0;
  @override
  Stream<FileResponse> getFileStream(
    String url, {
    String? key,
    Map<String, String>? headers,
    bool? withProgress,
  }) async* {
    loads++;
    if (url == _galleryUrl && originalReady != null) await originalReady;
    final cached = url.startsWith(_otherUrl) ? other ?? file : file;
    yield FileInfo(cached, FileSource.Cache, DateTime(2100), url);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

const _galleryUrl = 'https://example.test/gallery.png';
const _otherUrl = 'https://example.test/other.png';
const _galleryBoundary = ValueKey('gallery-boundary');
const _leftColor = Color(0xffff00ff);
const _middleColor = Color(0xff00ff00);
const _rightColor = Color(0xff00ffff);
const _otherColor = Color(0xffffff00);

Future<void> _png(File file, {Color middle = _middleColor}) async {
  final recorder = ui.PictureRecorder();
  ui.Canvas(recorder)
    ..drawColor(middle, BlendMode.src)
    ..drawRect(const Rect.fromLTWH(0, 0, 400, 400), Paint()..color = _leftColor)
    ..drawRect(
      const Rect.fromLTWH(1200, 0, 400, 400),
      Paint()..color = _rightColor,
    );
  final picture = recorder.endRecording();
  final image = picture.toImageSync(1600, 400);
  picture.dispose();
  final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
  image.dispose();
  await file.writeAsBytes(bytes!.buffer.asUint8List());
}

Future<RawImage> _loaded(
  WidgetTester tester, {
  Finder? within,
  bool Function(ui.Image)? matches,
}) async {
  final image = find.byWidgetPredicate(
    (widget) =>
        widget is RawImage &&
        widget.image != null &&
        (matches?.call(widget.image!) ?? true),
  );
  final finder = within == null
      ? image
      : find.descendant(of: within, matching: image);
  for (var attempt = 0; attempt < 100; attempt++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 5)),
    );
    await tester.pump(const Duration(milliseconds: 16));
    if (finder.evaluate().isNotEmpty) {
      return tester.widget<RawImage>(finder.last);
    }
  }
  fail('real decoder did not publish an image');
}

Widget _host(Widget child) => MaterialApp(
  home: MediaQuery(
    data: const MediaQueryData(devicePixelRatio: 1),
    child: Align(alignment: Alignment.topLeft, child: child),
  ),
);

Future<List<Rect>> _pumpGallery(
  WidgetTester tester,
  _Cache cache, {
  ValueNotifier<bool>? showGrid,
}) async {
  final previousCache = DefaultCacheManager.instance;
  DefaultCacheManager.instance = cache;
  addTearDown(() => DefaultCacheManager.instance = previousCache);
  final grid = Align(
    alignment: Alignment.topLeft,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(40, 30, 0, 0),
      child: SizedBox(
        width: 205,
        child: ImageGridView(
          fullScreen: true,
          animateOnlyWhenVisible: true,
          picArr: [
            ImageModel(width: 1600, height: 400, url: _galleryUrl),
            ImageModel(width: 1600, height: 400, url: _otherUrl),
          ],
        ),
      ),
    ),
  );
  await tester.pumpWidget(
    RepaintBoundary(
      key: _galleryBoundary,
      child: MaterialApp(
        navigatorKey: Get.key,
        theme: ThemeData(platform: TargetPlatform.android),
        home: ColoredBox(
          color: const Color(0xff242424),
          child: showGrid == null
              ? grid
              : ValueListenableBuilder(
                  valueListenable: showGrid,
                  child: grid,
                  builder: (_, visible, child) =>
                      visible ? child! : const SizedBox.expand(),
                ),
        ),
      ),
    ),
  );
  final thumbnails = find.byType(NetworkImgLayer);
  for (final thumbnail in [thumbnails.first, thumbnails.last]) {
    await _loaded(
      tester,
      within: thumbnail,
      matches: (image) => image.width == image.height * 4,
    );
  }
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 150));
  await tester.pump();
  return [tester.getRect(thumbnails.first), tester.getRect(thumbnails.last)];
}

Future<List<Color>> _galleryPixels(
  WidgetTester tester,
  List<Offset> points,
) async {
  final boundary = tester.renderObject<RenderRepaintBoundary>(
    find.byKey(_galleryBoundary),
  );
  final image = boundary.toImageSync();
  try {
    final bytes = (await tester.runAsync(
      () => image.toByteData(format: ui.ImageByteFormat.rawRgba),
    ))!;
    return points.map((point) {
      final start = (point.dy.toInt() * image.width + point.dx.toInt()) * 4;
      return Color.fromARGB(
        255,
        bytes.getUint8(start),
        bytes.getUint8(start + 1),
        bytes.getUint8(start + 2),
      );
    }).toList();
  } finally {
    image.dispose();
  }
}

Future<Rect?> _paintedPhotoBelowGrid(WidgetTester tester) async {
  const step = 10.0;
  final points = [
    for (var y = 140.0; y < 600; y += step)
      for (var x = 0.0; x < 800; x += step) Offset(x, y),
  ];
  final colors = await _galleryPixels(tester, points);
  Rect? bounds;
  for (var index = 0; index < points.length; index++) {
    final color = colors[index];
    if ((color.r - color.g).abs() > 0.15 || (color.b - color.g).abs() > 0.15) {
      final point = points[index] & const Size.square(step);
      bounds = bounds?.expandToInclude(point) ?? point;
    }
  }
  return bounds;
}

Future<void> _openingSettled(WidgetTester tester, Offset thumbnail) async {
  await tester.tapAt(thumbnail);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 300));
  await tester.pump();
  await _loaded(
    tester,
    within: find.byType(ContentImage).first,
    matches: (image) => image.width == 1600,
  );
}

void main() {
  late Directory directory;
  late File file;
  setUpAll(() {
    GStorage.setting = MemoryBox<dynamic>({
      SettingBoxKey.defaultPicQa: 80,
      SettingBoxKey.previewQuality: 100,
    });
    GStorage.localCache = MemoryBox<dynamic>();
  });
  setUp(() async {
    directory = await Directory.systemTemp.createTemp('image-entry-');
    file = File('${directory.path}/cover.png');
    await _png(file);
  });
  tearDown(() async {
    PaintingBinding.instance.imageCache
      ..clear()
      ..clearLiveImages();
    await directory.delete(recursive: true);
  });

  testWidgets('grid photo keeps the painted crop while the original loads', (
    tester,
  ) async {
    final original = Completer<void>();
    addTearDown(() {
      if (!original.isCompleted) original.complete();
    });
    final thumbnails = await _pumpGallery(
      tester,
      _Cache(file, originalReady: original.future),
    );
    final thumbnail = thumbnails.first;
    final firstFrame = [
      thumbnail.centerLeft + const Offset(5, 0),
      thumbnail.center,
      thumbnail.centerRight - const Offset(5, 0),
    ];
    expect(
      await _galleryPixels(tester, firstFrame),
      List.filled(3, _middleColor),
    );
    await tester.tapAt(thumbnail.center);
    await tester.pump();
    await tester.pump();
    expect(
      await _galleryPixels(tester, firstFrame),
      List.filled(3, _middleColor),
    );

    await tester.pump(const Duration(milliseconds: 40));
    final opening = (await _paintedPhotoBelowGrid(tester))!;
    expect(opening.width, inExclusiveRange(100, 600));
    expect(opening.bottom, lessThan(300));
    await tester.pump(const Duration(milliseconds: 260));
    await tester.pump();
    final previewPixels = [const Offset(60, 300), const Offset(740, 300)];
    expect(await _galleryPixels(tester, previewPixels), [
      _leftColor,
      _rightColor,
    ]);

    original.complete();
    await _loaded(
      tester,
      within: find.byType(ContentImage).first,
      matches: (image) => image.width == 1600,
    );
    await tester.pumpAndSettle();
    expect(await _galleryPixels(tester, previewPixels), [
      _leftColor,
      _rightColor,
    ]);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(milliseconds: 200));
  });

  testWidgets(
    'grid photo returns from its painted size into the thumbnail crop',
    (
      tester,
    ) async {
      final thumbnails = await _pumpGallery(tester, _Cache(file));
      final thumbnail = thumbnails.first;
      await _openingSettled(tester, thumbnail.center);

      final detailPixels = [const Offset(60, 300), const Offset(740, 300)];
      expect(await _galleryPixels(tester, detailPixels), [
        _leftColor,
        _rightColor,
      ]);
      Get.key.currentState!.pop();
      await tester.pump();
      await tester.pump();
      expect(await _galleryPixels(tester, detailPixels), [
        _leftColor,
        _rightColor,
      ]);

      await tester.pump(const Duration(milliseconds: 60));
      final returning = (await _paintedPhotoBelowGrid(tester))!;
      expect(returning.width, inExclusiveRange(100, 650));
      expect(returning.bottom, lessThan(350));

      await tester.pumpAndSettle();
      expect(await _galleryPixels(tester, [thumbnail.center]), [_middleColor]);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(milliseconds: 200));
    },
  );

  testWidgets('grid photo continues from the last painted drag position', (
    tester,
  ) async {
    final thumbnails = await _pumpGallery(tester, _Cache(file));
    await _openingSettled(tester, thumbnails.first.center);
    final gesture = await tester.startGesture(const Offset(400, 300));
    await gesture.moveBy(const Offset(0, 40));
    await tester.pump();
    await gesture.moveBy(const Offset(20, 155));
    await tester.pump();
    final dragged = (await _paintedPhotoBelowGrid(tester))!;
    expect(dragged.top, greaterThan(300));
    expect(dragged.width, lessThan(800));

    await gesture.up();
    await tester.pump();
    await tester.pump();
    expect(await _paintedPhotoBelowGrid(tester), dragged);
    await tester.pumpAndSettle();
    expect(find.byType(ContentImage), findsNothing);
    await tester.pump(const Duration(milliseconds: 200));
  });

  testWidgets('grid photo returns to the currently viewed thumbnail', (
    tester,
  ) async {
    final other = File('${directory.path}/other.png');
    await tester.runAsync(() => _png(other, middle: _otherColor));
    final thumbnails = await _pumpGallery(tester, _Cache(file, other: other));
    await _openingSettled(tester, thumbnails.first.center);

    final pager = tester.widget<PageView>(find.byType(PageView));
    pager.controller!.jumpToPage(1);
    await tester.pump();
    await _loaded(
      tester,
      within: find.byType(ContentImage).first,
      matches: (image) => image.width == 1600,
    );
    expect(await _galleryPixels(tester, [const Offset(400, 300)]), [
      _otherColor,
    ]);
    Get.key.currentState!.pop();
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    final returning = (await _paintedPhotoBelowGrid(tester))!;
    expect(returning.center.dx, inExclusiveRange(185, 290));
    expect(await _galleryPixels(tester, [returning.center]), [_otherColor]);

    await tester.pumpAndSettle();
    expect(
      await _galleryPixels(tester, [
        thumbnails.first.center,
        thumbnails.last.center,
      ]),
      [_middleColor, _otherColor],
    );
    await tester.pump(const Duration(milliseconds: 200));
  });

  testWidgets('grid photo fades in place when the target is removed', (
    tester,
  ) async {
    final showGrid = ValueNotifier(true);
    addTearDown(showGrid.dispose);
    final thumbnails = await _pumpGallery(
      tester,
      _Cache(file),
      showGrid: showGrid,
    );
    await _openingSettled(tester, thumbnails.first.center);
    final settled = await _paintedPhotoBelowGrid(tester);
    showGrid.value = false;
    await tester.pump();

    Get.key.currentState!.pop();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect(await _paintedPhotoBelowGrid(tester), settled);
    await tester.pumpAndSettle();
    expect(await _paintedPhotoBelowGrid(tester), isNull);
    await tester.pump(const Duration(milliseconds: 200));
  });

  testWidgets('grid photo rewinds if dismissed before opening finishes', (
    tester,
  ) async {
    final original = Completer<void>();
    addTearDown(() {
      if (!original.isCompleted) original.complete();
    });
    final thumbnails = await _pumpGallery(
      tester,
      _Cache(file, originalReady: original.future),
    );
    final thumbnail = thumbnails.first;
    await tester.tapAt(thumbnail.center);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 80));
    final opening = await _paintedPhotoBelowGrid(tester);
    expect(opening, isNotNull);

    Get.key.currentState!.pop();
    await tester.pump();
    expect(await _paintedPhotoBelowGrid(tester), opening);
    await tester.pump(const Duration(milliseconds: 40));
    final returning = await _paintedPhotoBelowGrid(tester);
    expect(returning?.width ?? 0, lessThan(opening!.width));
    await tester.pumpAndSettle();
    expect(await _galleryPixels(tester, [thumbnail.center]), [_middleColor]);
    original.complete();
    await tester.pump(const Duration(milliseconds: 200));
  });

  testWidgets('unknown wide network cover samples enough pixels for cover', (
    tester,
  ) async {
    final cache = _Cache(file);
    await tester.pumpWidget(
      _host(
        NetworkImgLayer(
          src: 'https://example.test/wide-cover.png',
          width: 100,
          height: 100,
          cacheManager: cache,
          fadeInDuration: Duration.zero,
          getPlaceHolder: () => const SizedBox(width: 100, height: 100),
        ),
      ),
    );
    final raw = await _loaded(tester);
    expect(raw.image!.width, greaterThanOrEqualTo(400));
    expect(raw.image!.height, greaterThanOrEqualTo(100));
    expect(raw.image!.width, lessThan(1600));
    expect(cache.loads, 1);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
    'local cover uses actual decoder geometry and honors the same target',
    (tester) async {
      final provider = LocalImageProvider(
        file,
        decodeTarget: ImageDecodeTarget.forDisplay(
          const Size(100, 100),
          1,
          BoxFit.cover,
        ),
      );
      await tester.pumpWidget(
        _host(
          Image(image: provider, width: 100, height: 100, fit: BoxFit.cover),
        ),
      );
      final raw = await _loaded(tester);
      expect(raw.image!.height, greaterThanOrEqualTo(100));
      expect(raw.image!.width, greaterThanOrEqualTo(400));
      expect(raw.image!.width, lessThan(1600));
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets(
    'external ResizeImage does not replace true source geometry with decoded pixels',
    (tester) async {
      Size? source;
      await tester.pumpWidget(
        _host(
          ContentImage(
            image: ResizeImage(LocalImageProvider(file), width: 80, height: 80),
            sourceSize: const Size(1600, 400),
            width: 200,
            builder: (context, pixels, size) {
              source = size;
              return pixels;
            },
          ),
        ),
      );
      final raw = await _loaded(tester);
      expect(raw.image!.width, lessThanOrEqualTo(80));
      expect(raw.image!.height, lessThanOrEqualTo(80));
      expect(source, const Size(1600, 400));
      expect(tester.getSize(find.byType(ContentImage)), const Size(200, 50));
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets('failed local keys are evicted so the same file can be retried', (
    tester,
  ) async {
    await tester.runAsync(() => file.writeAsBytes([1, 2, 3]));
    final provider = LocalImageProvider(file);
    var failed = false;
    await tester.pumpWidget(
      _host(
        Image(
          image: provider,
          errorBuilder: (context, error, stack) {
            failed = true;
            return const SizedBox();
          },
        ),
      ),
    );
    for (var attempt = 0; attempt < 50 && !failed; attempt++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 5)),
      );
      await tester.pump();
    }
    expect(failed, isTrue);
    expect(PaintingBinding.instance.imageCache.containsKey(provider), isFalse);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.runAsync(() => _png(file));
    await tester.pumpWidget(_host(Image(image: provider)));
    final raw = await _loaded(tester);
    expect(raw.image!.width, 1600);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('HTML CSS image markers use the application image adapter', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(
        ImageLoadingScope(
          enabled: false,
          child: Builder(
            builder: (context) => htmlRender(
              context: context,
              maxWidth: 300,
              html: '<ul style="list-style-image: url(https://example.test/marker.png)"><li>marker</li></ul>',
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is CachedImage &&
            widget.imageUrl.startsWith('https://example.test/marker.png'),
      ),
      findsWidgets,
    );
    expect(
      find.byWidgetPredicate(
        (widget) => widget is Image && widget.image is NetworkImage,
      ),
      findsNothing,
    );
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
