import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/http/api.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/http/video.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/features/playback/domain/media/video_type.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';
import 'package:pili_aurora_next/features/playback/data/seek_preview_repository.dart';
import 'package:pili_aurora_next/features/playback/data/subtitle_repository.dart';
import 'package:pili_aurora_next/features/playback/domain/subtitle_format.dart';

import '../support/memory_box.dart';
import 'response_fixture.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  final wire = ResponseFixture();
  final original = LoginAccount(
    BiliCookieJar.fromJson({'DedeUserID': '1'}),
    null,
    null,
  );
  Future<LoadingState<Object?>> play() => VideoHttp.videoUrl(
    bvid: 'BV-test',
    cid: 1,
    qn: 80,
    epid: 1,
    tryLook: true,
    videoType: VideoType.ugc,
    language: 'ja',
    voiceBalance: true,
  );
  setUpAll(() {
    GStorage.setting = MemoryBox();
    GStorage.video = MemoryBox();
    GStorage.localCache = MemoryBox();
    wire.install();
  });
  setUp(() async {
    Accounts.accountMode[AccountType.video.index] = original;
    wire.reset();
    await GStorage.localCache.putAll({
      LocalCacheKey.timeStamp: DateTime.now().millisecondsSinceEpoch,
      LocalCacheKey.mixinKey: 'fixture-key',
    });
  });
  tearDownAll(wire.close);
  test('网络或解析失败保留原因，不触发不相关的番剧协议回退', () async {
    wire.fail = true;
    final failed = await play() as Error;
    expect(failed.cause, same(wire.lastFailure));
    expect(wire.requests.single.path, Api.ugcUrl);
    wire
      ..fail = false
      ..requests.clear()
      ..body = {'code': 0, 'data': 'invalid payload'};
    final malformed = await play() as Error;
    expect(malformed.cause, isNotNull);
    expect(malformed.stackTrace, isNotNull);
    expect(wire.requests.single.path, Api.ugcUrl);
  });
  test('业务拒绝允许回退，所有路径保留账号、语言和音量均衡参数', () async {
    wire.beforeReply = (options) {
      if (options.path == Api.ugcUrl) {
        wire.body = {'code': -404};
        Accounts.accountMode[AccountType.video.index] = AnonymousAccount();
      } else {
        wire.body = {
          'code': 0,
          'result': {
            'video_info': {'quality': 80},
            'play_view_business_info': {
              'user_status': {
                'watch_progress': {'current_watch_progress': 123},
              },
            },
          },
        };
      }
    };
    final result = await VideoHttp.videoUrl(
      bvid: 'BV-test',
      cid: 1,
      qn: 80,
      epid: 1,
      tryLook: true,
      videoType: VideoType.ugc,
      language: 'ja',
      voiceBalance: true,
    );
    expect(result.data.quality, 80);
    expect(result.data.lastPlayTime, 123);
    expect(wire.requests.map((r) => r.path), [Api.ugcUrl, Api.pgcUrl]);
    for (final request in wire.requests) {
      expect(request.extra['account'], same(original));
      expect(request.queryParameters['cur_language'], 'ja');
      expect(request.queryParameters['voice_balance'], 1);
    }
  });
  test('已取消的媒体查询不签名或分发，签名准备异常以结果返回', () async {
    await GStorage.localCache.put(LocalCacheKey.timeStamp, 'bad cache');
    final token = CancelToken()..cancel();
    final cancelled = await VideoHttp.videoUrl(
      cid: 1,
      qn: 80,
      tryLook: false,
      videoType: VideoType.ugc,
      cancelToken: token,
    ) as Error;
    expect(cancelled.cause, same(token.cancelError));
    final malformed = await play() as Error;
    expect(malformed.cause, isA<TypeError>());
    expect(wire.requests, isEmpty);
  });
  test('字幕使用独立正文协议，支持完整及相对地址、空字幕和三种格式', () async {
    wire.body = {
      'body': [
        {'from': 0, 'to': 1, 'content': '字幕'},
      ],
    };
    expect(
      (await SubtitleRepository.fetch('//fixture.test/a')).data,
      contains('WEBVTT'),
    );
    expect(wire.requests.last.uri.toString(), 'https://fixture.test/a');
    expect(wire.requests.last.extra['account'], isA<NoAccount>());
    expect(
      (await SubtitleRepository.fetch(
        'https://fixture.test/a',
        format: SubtitleFormat.srt,
      )).data,
      contains('00:00:00,000'),
    );
    expect(
      (await SubtitleRepository.fetch(
        'https://fixture.test/a',
        format: SubtitleFormat.json,
      )).data,
      contains('"body"'),
    );
    wire.body = {'body': <Object>[]};
    expect(
      (await SubtitleRepository.fetch('https://fixture.test/a')).data,
      'WEBVTT\n\n',
    );
  });
  test('字幕失败不再等同无数据，非法地址不发送、转换异常和断连可诊断', () async {
    final invalid = await SubtitleRepository.fetch('file:///private-file');
    expect(invalid, isA<Error>());
    expect(wire.requests, isEmpty);
    for (final data in [
      <String, dynamic>{},
      {
        'body': [
          {'from': 0, 'to': 1, 'content': 3},
        ],
      },
    ]) {
      wire.body = data;
      final result =
          await SubtitleRepository.fetch('https://fixture.test/a') as Error;
      expect(result.cause, isNotNull);
      expect(result.stackTrace, isNotNull);
    }
    wire.fail = true;
    final failed =
        await SubtitleRepository.fetch('https://fixture.test/a') as Error;
    expect(failed.cause, same(wire.lastFailure));
  });
  test('AI 总结保留内外业务状态，预览无数据与坏响应均有明确结果', () async {
    wire.body = {
      'code': 0,
      'data': {'code': 1},
    };
    expect(
      (await VideoHttp.aiConclusion(bvid: 'BV-test', cid: 1) as Error).code,
      1,
    );
    wire.body = {'code': -403, 'message': '拒绝访问'};
    expect(
      (await VideoHttp.aiConclusion(bvid: 'BV-test', cid: 1) as Error).code,
      -403,
    );
    expect(
      (await SeekPreviewRepository.fetch((
        bvid: 'BV-test',
        cid: 1,
      )) as Error).code,
      -403,
    );
    wire.body = {
      'code': 0,
      'data': {'code': 'bad'},
    };
    expect(
      (await VideoHttp.aiConclusion(bvid: 'BV-test', cid: 1) as Error).cause,
      isA<FormatException>(),
    );
    wire.body = {
      'code': 0,
      'data': {
        'img_x_len': 1,
        'img_y_len': 1,
        'img_x_size': 10,
        'img_y_size': 10,
        'image': [],
        'index': [],
      },
    };
    expect(
      (await SeekPreviewRepository.fetch((bvid: 'BV-test', cid: 1))).toString(),
      '暂无视频预览',
    );
    wire.body = {'code': 0, 'data': <String, dynamic>{}};
    expect(
      (await SeekPreviewRepository.fetch((
        bvid: 'BV-test',
        cid: 1,
      )) as Error).cause,
      isNotNull,
    );
    wire.body = {
      'code': 0,
      'data': {
        'img_x_len': 1,
        'img_y_len': 1,
        'image': ['//fixture.test/sprite.jpg'],
        'index': [0, 10],
      },
    };
    final result = await SeekPreviewRepository.fetch((
      bvid: 'BV-preview',
      cid: 2,
    ));
    expect(
      result.dataOrNull?.frameAt(10)?.url,
      'https://fixture.test/sprite.jpg',
    );
    expect(wire.requests.last.queryParameters, {
      'bvid': 'BV-preview',
      'cid': 2,
      'index': 1,
    });
  });
}
