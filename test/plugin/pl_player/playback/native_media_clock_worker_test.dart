import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/plugin/pl_player/playback/native_media_clock_worker.dart';

void main() {
  NativeMediaClockWorker missingLibraryWorker() => NativeMediaClockWorker(
    handleAddress: 0,
    libraryPath: './piliauroranext-test-missing-media-clock-library',
  );

  test('worker 无法启动时结束在途采样并允许下次重试', () async {
    final worker = missingLibraryWorker();
    addTearDown(worker.close);

    expect(await worker.sample(playlistEntryId: 1, continuity: 0), isNull);
    expect(await worker.sample(playlistEntryId: 2, continuity: 1), isNull);
  });

  test('close 在起动期间等待 worker 退出并可重复调用', () async {
    final worker = missingLibraryWorker();
    final pending = worker.sample(playlistEntryId: 1, continuity: 0);

    await Future.wait([worker.close(), worker.close()]);
    expect(await pending, isNull);
    expect(await worker.sample(playlistEntryId: 1, continuity: 1), isNull);
  });
}
