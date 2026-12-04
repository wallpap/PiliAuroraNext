import 'package:flutter_test/flutter_test.dart';
import 'package:hive_ce/hive.dart';
import 'package:pili_aurora_next/http/init.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';

import 'controlled_interceptor.dart';
import 'memory_box.dart';

/// Exercises production requests against a controlled transport with in-memory preferences.
void useControlledRequest(
  ControlledInterceptor interceptor, {
  Box<dynamic>? setting,
  Box<dynamic>? localCache,
  void Function()? prepareStorage,
}) {
  setUpAll(() {
    GStorage.setting = setting ?? MemoryBox();
    GStorage.video = MemoryBox();
    GStorage.localCache = localCache ?? MemoryBox();
    prepareStorage?.call();
    Request();
    Request.dio.interceptors
      ..clear()
      ..add(interceptor);
  });

  tearDownAll(() async {
    Request.dio.close(force: true);
    await interceptor.close();
  });
}
