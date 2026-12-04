import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/services/diagnostics/record_store.dart';

void main() {
  late Directory directory;
  setUp(() async {
    directory = await Directory.systemTemp.createTemp('pili-diagnostic-store-');
  });
  tearDown(() async {
    await directory.delete(recursive: true);
  });

  test('a failed write is counted and subsequent writes recover', () async {
    final blocker = File('${directory.path}/blocked');
    await blocker.writeAsString('not a directory');
    final recoverable = DiagnosticRecordStore(
      File('${blocker.path}/log.jsonl'),
    )..add({'message': 'fails'});
    await recoverable.flush();
    expect(recoverable.dropped, 1);
    await blocker.delete();
    recoverable.add({'message': 'recovers'});
    await recoverable.flush();
    expect(await recoverable.file.readAsString(), contains('recovers'));
  });

  for (final (limit, burst, retained) in [(null, 4096, 4096), (2, 100, 2)]) {
    test('retains $retained records from a burst of $burst', () async {
      final file = File('${directory.path}/burst.jsonl');
      final store = limit == null
          ? DiagnosticRecordStore(file)
          : DiagnosticRecordStore(file, maxPending: limit);
      for (var i = 0; i < burst; i++) {
        store.add({'index': i});
      }
      await store.flush();
      expect(store.dropped, burst - retained);
      expect(await file.readAsLines(), hasLength(retained));
    });
  }

  test(
    'byte budget and oversized records have explicit drop reasons',
    () async {
      final store = DiagnosticRecordStore(
        File('${directory.path}/budget.jsonl'),
        maxPendingBytes: 256,
        maxRecordBytes: 128,
      );
      expect(store.add({'message': 'x' * 100}), isTrue);
      expect(store.add({'message': 'x' * 100}), isTrue);
      expect(store.add({'message': 'x' * 100}), isFalse);
      expect(store.add({'message': 'x' * 200}), isFalse);
      await store.flush();
      expect(store.dropReasons, {'queue-full': 1, 'record-too-large': 1});
      expect(store.status['pendingBytes'], 0);
    },
  );
  test('batched rotation keeps strict limits and reports eviction', () async {
    final store = DiagnosticRecordStore(
      File('${directory.path}/rotate.jsonl'),
      maxBytes: 128,
      retainedFiles: 2,
    );
    for (var i = 0; i < 20; i++) {
      store.add({'index': i, 'message': 'x' * 50});
    }
    await store.flush();
    expect(store.dropped, 0);
    expect(store.rotations, greaterThan(0));
    expect(store.evictedFiles, greaterThan(0));
    final files = await store.files();
    expect(files, hasLength(2));
    for (final file in files) {
      expect(await file.length(), lessThanOrEqualTo(128));
    }
    expect(await store.file.readAsString(), contains('"index":19'));
  });
}
