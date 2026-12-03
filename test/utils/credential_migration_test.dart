import 'dart:convert';
import 'dart:typed_data';

import 'package:pili_aurora_next/services/settings/application_settings.dart';

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:hive_ce/hive.dart';
import 'package:path/path.dart' as path;
import 'package:pili_aurora_next/platform/files/path_actions.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';
import 'package:pili_aurora_next/services/settings/stored_preferences.dart';

void main() {
  test(
    'startup migrates WebDAV plaintext and clears old file records',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'credential-migrate-',
      );
      try {
        appSupportDirPath = directory.path;
        Hive.init(path.join(directory.path, 'hive'));
        final old = await Hive.openBox('setting');
        await old.put(SettingBoxKey.webdavPassword, 'fixture-webdav-secret');
        await old.put('unrelated', 'preserved');
        await old.close();
        final replies = await Hive.openBox<Uint8List>('reply');
        final savedReply = Uint8List.fromList([10, 3, 1, 2, 3]);
        await replies.put('42', savedReply);
        await replies.close();

        await GStorage.init();
        expect(Pref.webdavPassword, 'fixture-webdav-secret');
        expect(GStorage.setting.get('unrelated'), 'preserved');
        expect(GStorage.reply?.get('42'), savedReply);
        final snapshot = await GStorage.playbackSnapshot();
        expect(
          latin1.decode(snapshot['setting']!),
          isNot(contains('fixture-webdav-secret')),
        );
        expect(
          ApplicationSettings.backup.exportJson(),
          isNot(contains('fixture-webdav-secret')),
        );
      } finally {
        await Hive.close();
        Hive.resetAdapters();
        await directory.delete(recursive: true);
      }
    },
  );
}
