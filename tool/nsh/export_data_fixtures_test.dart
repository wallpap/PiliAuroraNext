import 'dart:convert';
import 'dart:io';

import 'package:fixnum/fixnum.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as path;
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/features/download/data/download_repository.dart';
import 'package:pili_aurora_next/features/download/domain/download_media.dart';
import 'package:pili_aurora_next/features/playback/domain/media/url.dart';
import 'package:pili_aurora_next/generated/bilibili/community/service/dm/v1.pb.dart';
import 'package:pili_aurora_next/platform/files/path_actions.dart';
import 'package:pili_aurora_next/services/settings/settings_backup.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';
import 'package:pili_aurora_next/services/settings/theme/theme_type.dart';

import '../../test/services/download/download_fixtures.dart';
import '../../test/support/memory_box.dart';

/// Use actual serializers with synthetic inputs. The producer never opens the
/// application's data directories or calls the Bilibili API.
void main() {
  test('export synthetic migration fixtures', _exportFixtures);
  const exports = String.fromEnvironment('NSH_BACKUP_EXPORTS');
  if (exports.isNotEmpty) {
    test('Flutter reads the NSH account and settings exports', () async {
      for (final platform in ['windows', 'android']) {
        final accountJson = await File(
          path.join(exports, '$platform-accounts.json'),
        ).readAsString();
        final document = jsonDecode(accountJson) as Map<String, dynamic>;
        expect(document.keys, ['10001'], reason: platform);
        final account = LoginAccount.fromJson(document['10001'] as Map);
        expect(account.mid, 10001, reason: platform);
        expect(account.csrf, 'synthetic', reason: platform);
        expect(account.type, {AccountType.video}, reason: platform);

        final settingsJson = await File(
          path.join(exports, '$platform-settings.json'),
        ).readAsString();
        final setting = _BackupBox({});
        final video = _BackupBox({});
        await SettingsBackup(
          setting: setting,
          video: video,
        ).restoreJson(settingsJson);
        expect(setting.data, isEmpty, reason: platform);
        expect(video.data, {
          VideoBoxKey.playSpeedDefault: 1.25,
        }, reason: platform);
      }
    });
  }
}

Future<void> _exportFixtures() async {
  final media = Directory('build/nsh/fixtures/1080p30');
  final video = File(path.join(media.path, 'video.mp4'));
  final audio = File(path.join(media.path, 'audio.m4a'));
  final videoBytes = await video.length();
  final audioBytes = await audio.length();
  final output = await Directory('build/nsh/fixtures/data').create(
    recursive: true,
  );
  const encoder = JsonEncoder.withIndent('  ');
  Future<void> writeJson(String name, Object data) =>
      File(path.join(output.path, name))
          .writeAsString('${encoder.convert(data)}\n');

  final account = LoginAccount(
    BiliCookieJar.fromJson({'DedeUserID': '10001', 'bili_jct': 'synthetic'}),
    null,
    null,
    {AccountType.main, AccountType.video},
  );
  final payload = account.toJson()!;
  expect(LoginAccount.fromJson(payload).mid, account.mid);
  await writeJson('accounts.json', {'10001': payload});

  final setting = _BackupBox({SettingBoxKey.themeMode: ThemeType.dark.index});
  final preferences = _BackupBox({VideoBoxKey.playSpeedDefault: 1.25});
  final backup = SettingsBackup(
    setting: setting,
    video: preferences,
  );
  final settingsJson = backup.exportJson();
  final restoredSetting = _BackupBox({});
  final restoredPreferences = _BackupBox({});
  await SettingsBackup(
    setting: restoredSetting,
    video: restoredPreferences,
  ).restoreJson(settingsJson);
  expect(restoredSetting.data, setting.data);
  expect(restoredPreferences.data, preferences.data);
  await File(path.join(output.path, 'settings.json'))
      .writeAsString('$settingsJson\n');

  final repository = DownloadRepository(
    rootPath: () => path.join(output.path, 'download'),
  );
  final entry = downloadEntry(aid: 10001, cid: 20001, completed: true)
    ..mediaType = 2
    ..hasDashAudio = true
    ..totalBytes = videoBytes + audioBytes
    ..totalTimeMilli = 36000
    ..videoQuality = 80;
  entry.downloadedBytes = entry.totalBytes;
  final videoFile = Type2File(
    id: 80,
    baseUrl: 'https://fixture.invalid/video.mp4',
    bandwidth: 6000000,
    codecid: 7,
    size: videoBytes,
    md5: '',
    noRexcode: true,
    frameRate: '30',
    width: 1920,
    height: 1080,
  );
  final audioFile = Type2File(
    id: 30280,
    baseUrl: 'https://fixture.invalid/audio.m4a',
    bandwidth: 128000,
    codecid: 0,
    size: audioBytes,
    md5: '',
    noRexcode: true,
  );
  await repository.create(entry);
  final mediaDirectory = await repository.saveMediaInfo(
    entry,
    Type2(duration: 36, video: [videoFile], audio: [audioFile]),
  );
  await video.copy(path.join(mediaDirectory, PathUtils.videoNameType2));
  await audio.copy(path.join(mediaDirectory, PathUtils.audioNameType2));
  expect(
    (await repository.load()).any((item) => item.cid == entry.cid),
    isTrue,
  );

  final playUrl = {
    'quality': 80,
    'timelength': 36000,
    'dash': {
      'duration': 36,
      'video': [videoFile.toJson()],
      'audio': [audioFile.toJson()],
    },
  };
  final model = PlayUrlModel.fromJson(playUrl);
  expect(model.dash?.video?.single.baseUrl, videoFile.baseUrl);
  expect(model.dash?.audio?.single.baseUrl, audioFile.baseUrl);
  await writeJson('playurl-response.json', {'code': 0, 'data': playUrl});

  final danmaku = DmSegMobileReply(
    elems: [
      DanmakuElem(
        id: Int64(1),
        progress: 2000,
        mode: 1,
        fontsize: 25,
        color: 0xffffff,
        content: '迁移样片弹幕',
      ),
    ],
  );
  final danmakuBytes = danmaku.writeToBuffer();
  expect(DmSegMobileReply.fromBuffer(danmakuBytes).elems.single.progress, 2000);
  await File(path.join(output.path, 'danmaku-segment.pb')).writeAsBytes(
    danmakuBytes,
  );
}

class _BackupBox extends MemoryBox<dynamic> {
  _BackupBox(super.initial);

  @override
  Map<dynamic, dynamic> toMap() => Map.of(data);
}
