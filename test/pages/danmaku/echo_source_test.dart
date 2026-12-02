import 'dart:async';

import 'package:canvas_danmaku/canvas_danmaku.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/painting.dart';
import 'package:pili_aurora_next/pages/danmaku/window_renderer.dart';
import 'package:pili_aurora_next/pages/danmaku/window_coordinator.dart';
import 'package:pili_aurora_next/features/playback/domain/danmaku_metadata.dart';
import 'package:pili_aurora_next/pages/danmaku/echo_source.dart';
import 'package:pili_aurora_next/pages/danmaku/timeline_range.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
    'coverage inherits echo boundaries and leaves removal positions intact',
    () {
      final origin = _Source()
        ..state = DanmakuCoverageState.failed
        ..elements.add(
          const DanmakuTimelineEntry(
            id: 7,
            positionUs: 500,
            content: 'server entry',
          ),
        );
      final source = DanmakuEchoSource(origin);
      addTearDown(origin.events.close);
      addTearDown(source.dispose);
      source.add(DanmakuContentItem('echo'), 1000);
      expect(source.readRange(0, 1000).entries.single.id, 7);
      final reads = origin.entryReads;
      expect(
        source
            .readCoverage(999, 2001)
            .map(
              (range) => (range.startUs, range.endUs, range.state),
            ),
        [
          (999, 1000, DanmakuCoverageState.failed),
          (1000, 2000, DanmakuCoverageState.loaded),
          (2000, 2001, DanmakuCoverageState.failed),
        ],
      );
      expect(origin.entryReads, reads);

      final changes = <DanmakuSourceChange>[];
      final subscription = source.changes.listen(changes.add);
      addTearDown(subscription.cancel);
      source.remove(7);
      expect(changes.first.startUs, 500);
      expect(changes.first.endUs, 1500);
      expect(source.readRange(0, 1000).entries, isEmpty);
    },
  );

  test('rule invalidation allows current echo and local removal preserves other entries', () {
    final origin = _Source();
    final source = DanmakuEchoSource(origin);
    final renderer = DanmakuWindowRenderer<DanmakuExtra>(
      option: const DanmakuOption(massiveMode: true),
      size: const Size(640, 360),
    );
    final coordinator = DanmakuWindowCoordinator<DanmakuExtra>(
      source: source,
      renderer: renderer,
      contentOf: source.contentFor,
    );
    addTearDown(() {
      coordinator.dispose();
      renderer.dispose();
      source.dispose();
    });
    addTearDown(origin.events.close);
    origin.state = DanmakuCoverageState.invalidated;
    origin.events.add(
      const DanmakuSourceChange(
        kind: DanmakuSourceChangeKind.invalidated,
        ruleRevision: 12,
      ),
    );
    source
      ..add(
        DanmakuContentItem(
          'first',
          selfSend: true,
          extra: VideoDanmaku(id: 7, mid: 'self'),
        ),
        0,
      )
      ..add(
        DanmakuContentItem(
          'second',
          selfSend: true,
          extra: VideoDanmaku(id: 8, mid: 'self'),
        ),
        0,
      );
    coordinator.prepareFrame(renderer, 0);
    renderer.present(0, allowUnprepared: true);
    expect(renderer.interaction.snapshot.map((item) => item.text), [
      'first',
      'second',
    ]);
    source.remove(7);
    coordinator.prepareFrame(renderer, 0);
    renderer.present(0, allowUnprepared: true);
    expect(renderer.interaction.snapshot.single.text, 'second');
    origin.state = DanmakuCoverageState.loaded;
    origin.events.add(
      const DanmakuSourceChange(
        kind: DanmakuSourceChangeKind.ready,
        ruleRevision: 11,
      ),
    );
    expect(source.readRange(0, 1000).ruleRevision, 2);
    origin.events.add(
      const DanmakuSourceChange(
        kind: DanmakuSourceChangeKind.ready,
        ruleRevision: 12,
      ),
    );
    coordinator.prepareFrame(renderer, 0);
    renderer.present(0, allowUnprepared: true);
    expect(renderer.interaction.snapshot.single.text, 'second');
  });

  test('echo without server id enters while remote coverage is missing', () {
    final origin = _Source()..state = DanmakuCoverageState.missing;
    addTearDown(origin.events.close);
    final source = DanmakuEchoSource(origin);
    final renderer = DanmakuWindowRenderer<DanmakuExtra>(
      option: const DanmakuOption(),
      size: const Size(640, 360),
    );
    final coordinator = DanmakuWindowCoordinator<DanmakuExtra>(
      source: source,
      renderer: renderer,
      contentOf: source.contentFor,
    );
    addTearDown(() {
      coordinator.dispose();
      renderer.dispose();
      source.dispose();
    });
    source.add(DanmakuContentItem('local', selfSend: true), 0);
    coordinator.prepareFrame(renderer, 0);
    renderer.present(0, allowUnprepared: true);
    expect(renderer.interaction.snapshot.single.text, 'local');
    expect(renderer.interaction.snapshot.single.selfSend, isTrue);
  });

  test(
    'send echo stays stable after server arrival and removal invalidates',
    () {
      final origin = _Source();
      final source = DanmakuEchoSource(origin);
      addTearDown(origin.events.close);
      addTearDown(source.dispose);
      final changes = <DanmakuSourceChange>[];
      final subscription = source.changes.listen(changes.add);
      addTearDown(subscription.cancel);
      final content = DanmakuContentItem<DanmakuExtra>(
        'sent',
        selfSend: true,
        extra: VideoDanmaku(id: 7, mid: 'self'),
      );
      source
        ..add(content, 1000001)
        ..add(content, 1000001);
      final before = source.readRange(0, 2000000).entries.single;
      expect(before.positionUs, 1000001);
      origin.elements.add(
        const DanmakuTimelineEntry(
          id: 7,
          idStr: '7',
          positionUs: 1100000,
          content: 'sent',
        ),
      );
      final after = source.readRange(0, 2000000).entries.single;
      expect(identical(before, after), isTrue);
      expect(source.contentFor(after), same(content));
      source.remove(7);
      expect(source.readRange(0, 2000000).entries, isEmpty);
      expect(changes.map((e) => e.kind), [
        DanmakuSourceChangeKind.ready,
        DanmakuSourceChangeKind.invalidated,
        DanmakuSourceChangeKind.ready,
      ]);
    },
  );
}

class _Source implements DanmakuTimelineSource {
  final elements = <DanmakuTimelineEntry>[];
  var entryReads = 0;
  final events = StreamController<DanmakuSourceChange>.broadcast(sync: true);
  DanmakuCoverageState state = DanmakuCoverageState.loaded;
  @override
  Stream<DanmakuSourceChange> get changes => events.stream;
  @override
  Future<void> ensureRange(int startUs, int endUs) async {}
  @override
  List<DanmakuRangeCoverage> readCoverage(int startUs, int endUs) => [
    if (startUs < endUs) DanmakuRangeCoverage(startUs, endUs, state),
  ];
  @override
  DanmakuTimelineRange readRange(
    int startUs,
    int endUs, {
    int? maxEntriesPerBucket,
  }) {
    entryReads++;
    return DanmakuTimelineRange(
      startUs: startUs,
      endUs: endUs,
      revision: 0,
      entries: elements.where(
        (entry) => entry.positionUs >= startUs && entry.positionUs < endUs,
      ),
      coverage: readCoverage(startUs, endUs),
    );
  }
}
