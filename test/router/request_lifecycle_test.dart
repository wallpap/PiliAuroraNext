import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/features/account/domain/account_type.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/router/app_scheme.dart';
import 'package:pili_aurora_next/router/page_utils.dart';
import 'package:pili_aurora_next/router/navigation_request.dart';
import 'package:pili_aurora_next/router/url_utils.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';

import 'route_request_fixture.dart';

void main() {
  final fixture = RouteRequestFixture(
    redirectTo: 'https://www.bilibili.com/video/av123',
  );
  final requests = fixture.requests;
  final openedVideos = fixture.openedVideos;

  Map<String, Object> video(int cid) => {
    'code': 0,
    'data': [
      {'cid': cid},
    ],
  };
  const failed = {'code': -404, 'message': '迟到错误'};

  const sharedBvid = 'BV1kuCMznEbB';
  const sharedAid = 117737066076842;
  const sharedCid = 44213207675;
  const mobileShare =
      'https://m.bilibili.com/video/$sharedBvid?'
      'mid=redacted==&p=1&share_medium=android&unique_k=lFeMzNd';
  const shortLink = 'https://b23.tv/lFeMzNd';

  for (final (name, link, redirectTargets, part, progress) in [
    ('移动端分享链接', mobileShare, <String>[], 1, null),
    (
      '桌面端分享链接',
      '//www.bilibili.com/video/$sharedBvid/?p=2&start_progress=2500',
      <String>[],
      2,
      2500,
    ),
    ('HTTPS 短链', shortLink, [mobileShare], 1, null),
    ('带播放参数的短链', '$shortLink?p=2&t=2.5', [mobileShare], 2, 2500),
    (
      'HTTP 短链多跳',
      'http://b23.tv/lFeMzNd',
      [shortLink, mobileShare],
      1,
      null,
    ),
    (
      '中间短链提供分 P 和进度',
      'http://b23.tv/lFeMzNd',
      ['$shortLink?p=2&t=2.5', mobileShare],
      2,
      2500,
    ),
    (
      '外链播放器',
      'https://player.bilibili.com/player.html?aid=$sharedAid&p=2&t=2.5',
      <String>[],
      2,
      2500,
    ),
    (
      '旧版 AV 地址',
      'www.bilibili.com/av$sharedAid?p=2&t=2.5',
      <String>[],
      2,
      2500,
    ),
    (
      '旧版 AV 分页地址',
      'www.bilibili.com/video/av$sharedAid/index_2.html?t=2.5',
      <String>[],
      2,
      2500,
    ),
    (
      '浏览器唤起链接',
      Uri(
        scheme: 'bilibili',
        host: 'browser',
        queryParameters: {'url': mobileShare, 'p': '2', 't': '2.5'},
      ).toString(),
      <String>[],
      2,
      2500,
    ),
    (
      '客户端 AV 链接',
      'bilibili://video/av$sharedAid?page=1&t=2.5',
      <String>[],
      2,
      2500,
    ),
    (
      '网页版合集视频',
      'https://www.bilibili.com/list/3354995?oid=$sharedAid&bvid=$sharedBvid',
      <String>[],
      1,
      null,
    ),
    (
      '旧版收藏夹播放链接',
      'https://www.bilibili.com/medialist/play/ml42?oid=$sharedAid',
      <String>[],
      1,
      null,
    ),
  ]) {
    testWidgets('$name进入正确的视频和分 P', (tester) async {
      await fixture.mount(tester);
      final operation = PiliScheme.routePushFromUrl(link, selfHandle: true);
      for (final (index, target) in redirectTargets.indexed) {
        await fixture.until(tester, () => requests.length > index);
        final options = requests[index].options;
        expect(options.method, 'HEAD');
        expect(
          options.uri.toString(),
          index == 0 ? link : redirectTargets[index - 1],
        );
        requests[index].reply.complete(
          Headers.fromMap({
            'location': [target],
          }),
        );
      }
      final index = redirectTargets.length;
      await fixture.until(tester, () => requests.length > index);
      expect(requests[index].options.path, '/x/player/pagelist');
      expect(requests[index].options.queryParameters['bvid'], sharedBvid);
      await fixture.complete(tester, operation, index, {
        'code': 0,
        'data': [
          {'cid': sharedCid},
          {'cid': 42},
        ],
      });
      expect(await operation, isTrue);
      expect(openedVideos.single['aid'], sharedAid);
      expect(openedVideos.single['bvid'], sharedBvid);
      expect(openedVideos.single['cid'], part == 1 ? sharedCid : 42);
      expect(openedVideos.single['progress'], progress);
      await fixture.finish(tester);
    });
  }

  testWidgets('外链播放器的 CID 优先于分 P', (tester) async {
    await fixture.mount(tester);
    expect(
      await PiliScheme.routePushFromUrl(
        'https://player.bilibili.com/player.html?bvid=$sharedBvid'
        '&cid=$sharedCid&p=2&t=2.5',
        selfHandle: true,
      ),
      isTrue,
    );
    await tester.pumpAndSettle();
    expect(requests, isEmpty);
    expect(openedVideos.single['cid'], sharedCid);
    expect(openedVideos.single['progress'], 2500);
    await fixture.finish(tester);
  });

  testWidgets('移动版和纯净版直播地址进入同一个直播间', (tester) async {
    await fixture.mount(tester);
    for (final path in ['/42', '/h5/42', '/blanc/42/']) {
      expect(
        await PiliScheme.routePushFromUrl('live.bilibili.com$path'),
        isTrue,
      );
      await tester.pumpAndSettle();
      expect(find.text('直播间 42'), findsOneWidget);
      Get.back<void>();
      await tester.pumpAndSettle();
    }
    await fixture.finish(tester);
  });

  testWidgets('视频路由拒绝错误路径和无效 ID', (tester) async {
    await fixture.mount(tester);
    for (final link in [
      'https://www.bilibili.com/video/other/$sharedBvid',
      'https://www.bilibili.com/video/${sharedBvid}extra',
      'https://www.bilibili.com/video/BV1IOl000000',
      'bilibili://user@video/av$sharedAid',
    ]) {
      expect(
        await PiliScheme.routePushFromUrl(link, selfHandle: true),
        isFalse,
        reason: link,
      );
    }
    expect(requests, isEmpty);
    await fixture.finish(tester);
  });

  testWidgets('外链播放器的番剧集号优先于投稿 ID', (tester) async {
    await fixture.mount(tester);
    const onlineEpisodeId = 1802601;
    expect(
      await PiliScheme.routePushFromUrl(
        'https://player.bilibili.com/player.html?episodeId=$onlineEpisodeId'
        '&bvid=$sharedBvid',
        selfHandle: true,
      ),
      isTrue,
    );
    await fixture.until(tester, () => requests.isNotEmpty);
    expect(requests.single.options.path, '/pgc/view/web/season');
    expect(requests.single.options.queryParameters['ep_id'], onlineEpisodeId);
    await fixture.complete(tester, Future<void>.value(), 0, failed);
    await fixture.finish(tester);
  });

  final videoScheme = Uri.parse(
    'bilibili://video/2?page=1&start_progress=3000',
  );
  final videoPage = Uri.parse('https://m.bilibili.com/video/av2?p=2&t=3');
  final downloadPage = Uri.https('d.bilibili.com', '/download_app.html', {
    'schema': videoScheme.toString(),
    'preUrl': 'https://m.bilibili.com/video/av3',
  });
  String h5awaken(String url) => base64Encode(
    utf8.encode('open_app_url=${Uri.encodeQueryComponent(url)}'),
  );
  for (final (name, link) in [
    ('网页下载中转', downloadPage),
    (
      '网页下载中转回退到视频页面',
      Uri.https('d.bilibili.com', '/download_app.html', {
        'schema': 'bilibili://root',
        'preUrl': videoPage.toString(),
      }),
    ),
    (
      '浏览器内的下载中转',
      Uri(
        scheme: 'bilibili',
        host: 'browser',
        queryParameters: {
          'url': downloadPage.toString(),
        },
      ),
    ),
    (
      '主页唤起携带网页视频',
      Uri(
        scheme: 'bilibili',
        host: 'root',
        queryParameters: {
          'h5awaken': h5awaken('$videoPage'),
        },
      ),
    ),
    (
      '视频唤起缺少稿件号',
      Uri(
        scheme: 'bilibili',
        host: 'video',
        path: '/0',
        queryParameters: {
          'h5awaken': h5awaken('$videoPage'),
        },
      ),
    ),
    (
      '直接视频唤起优先于网页来源',
      videoScheme.replace(
        queryParameters: {
          ...videoScheme.queryParameters,
          'h5awaken': h5awaken('https://m.bilibili.com/video/av3'),
        },
      ),
    ),
  ]) {
    testWidgets('$name保留稿件、分 P 和播放进度', (tester) async {
      await fixture.mount(tester);
      expect(await PiliScheme.routePush(link, selfHandle: true), isTrue);
      await fixture.until(tester, () => requests.isNotEmpty);
      await fixture.complete(tester, Future<void>.value(), 0, {
        'code': 0,
        'data': [
          {'cid': 41},
          {'cid': 42},
        ],
      });
      expect(openedVideos, hasLength(1));
      expect(openedVideos.single['aid'], 2);
      expect(openedVideos.single['cid'], 42);
      expect(openedVideos.single['progress'], 3000);
      await fixture.finish(tester);
    });
  }

  testWidgets('主页唤起不采用非 B 站视频或损坏的来源', (tester) async {
    await fixture.mount(tester);
    for (final value in [
      null,
      'invalid!',
      h5awaken('https://m.bilibili.com.example.org/video/av2'),
    ]) {
      Get.toNamed('/other');
      await tester.pumpAndSettle();
      final link = Uri(
        scheme: 'bilibili',
        host: 'root',
        queryParameters: value == null ? null : {'h5awaken': value},
      );
      expect(await PiliScheme.routePush(link), isTrue);
      await tester.pumpAndSettle();
      expect(find.text('来源页面'), findsOneWidget);
      expect(requests, isEmpty);
    }
    await fixture.finish(tester);
  });

  testWidgets('下载中转不执行非视频目标', (tester) async {
    await fixture.mount(tester);
    final link = Uri.https('d.bilibili.com', '/download_app.html', {
      'bili_ref': 'bilibili://login',
      'schema': 'bilibili://root',
      'preUrl': 'https://m.bilibili.com.example.org/video/av2',
    });
    expect(await PiliScheme.routePush(link, selfHandle: true), isFalse);
    expect(find.text('来源页面'), findsOneWidget);
    expect(requests, isEmpty);
    await fixture.finish(tester);
  });

  testWidgets('旧视频查询先失败不提示、不关闭新查询或其他任务的加载', (tester) async {
    await fixture.mount(tester);
    SmartDialog.showLoading(msg: '其他任务');
    final first = PiliScheme.videoPush(123, null);
    await fixture.until(tester, () => requests.length == 1);
    final latest = PiliScheme.videoPush(124, null);
    await fixture.until(tester, () => requests.length == 2);
    await fixture.complete(tester, first, 0, failed);
    expect(find.text('迟到错误'), findsNothing);
    expect(
      SmartDialog.checkExist(dialogTypes: {SmartAllDialogType.loading}),
      true,
    );
    expect(find.text('获取中...'), findsOneWidget);
    await fixture.complete(tester, latest, 1, video(42));
    expect(openedVideos, hasLength(1));
    expect(openedVideos.single['aid'], 124);
    expect(find.text('获取中...'), findsNothing);
    expect(
      SmartDialog.checkExist(dialogTypes: {SmartAllDialogType.loading}),
      true,
    );
    final loading = SmartDialog.dismiss(status: SmartStatus.loading);
    await tester.pumpAndSettle();
    await loading;
    await fixture.finish(tester);
  });

  testWidgets('新视频先完成后，旧成功回包不会再次导航', (tester) async {
    await fixture.mount(tester);
    final first = PiliScheme.videoPush(123, null);
    await fixture.until(tester, () => requests.length == 1);
    final latest = PiliScheme.videoPush(124, null);
    await fixture.until(tester, () => requests.length == 2);
    await fixture.complete(tester, latest, 1, video(42));
    await fixture.complete(tester, first, 0, video(43));
    expect(openedVideos, hasLength(1));
    expect(openedVideos.single['cid'], 42);
    await fixture.finish(tester);
  });

  for (final playlist in [false, true]) {
    for (final role in [AccountType.main, AccountType.heartbeat]) {
      testWidgets('${playlist ? '播放列表' : '链接视频'}切换$role后拒绝旧回包', (tester) async {
        await fixture.mount(tester);
        final account = Accounts.heartbeat;
        final Future<void> operation;
        if (playlist) {
          operation = PiliScheme.routePushFromUrl(
            'https://m.bilibili.com/playlist/pl123?bvid=BV17x411w7KC',
          ).then((_) {});
        } else {
          operation = PiliScheme.videoPush(123, null);
        }
        await fixture.until(tester, () => requests.length == 1);
        expect(requests.single.options.extra['account'], same(account));
        Accounts.accountMode[role.index] = LoginAccount(
          BiliCookieJar.fromJson({
            'DedeUserID': '2',
            'bili_jct': 'replacement',
          }),
          null,
          null,
        );
        await fixture.complete(tester, operation, 0, video(42));
        expect(openedVideos, isEmpty);
        expect(find.text('视频暂无可播放内容'), findsNothing);
        await fixture.finish(tester);
      });
    }
  }

  testWidgets('播放列表空结果明确提示，保持原页面', (tester) async {
    await fixture.mount(tester);
    final operation = PiliScheme.routePushFromUrl(
      'https://m.bilibili.com/playlist/pl123?bvid=BV17x411w7KC',
    ).then((_) {});
    await fixture.until(tester, () => requests.length == 1);
    await fixture.complete(tester, operation, 0, {'code': 0, 'data': []});
    expect(find.text('视频暂无可播放内容'), findsOneWidget);
    expect(openedVideos, isEmpty);
    await fixture.finish(tester);
  });

  testWidgets('当前视频空结果明确提示，并关闭自己的加载', (tester) async {
    await fixture.mount(tester);
    final operation = PiliScheme.videoPush(123, null);
    await fixture.until(tester, () => requests.length == 1);
    await fixture.complete(tester, operation, 0, {'code': 0, 'data': []});
    expect(find.text('视频暂无可播放内容'), findsOneWidget);
    expect(find.text('获取中...'), findsNothing);
    expect(openedVideos, isEmpty);
    await fixture.finish(tester);
  });

  testWidgets('离页后即使返回同一页面，旧视频查询仍然失效', (tester) async {
    await fixture.mount(tester);
    final operation = PiliScheme.videoPush(123, null);
    await fixture.until(tester, () => requests.length == 1);
    Get.toNamed('/other');
    await tester.pump(const Duration(milliseconds: 500));
    Get.back();
    await tester.pump(const Duration(milliseconds: 500));
    await fixture.complete(tester, operation, 0, video(42));
    expect(openedVideos, isEmpty);
    expect(find.text('来源页面'), findsOneWidget);
    expect(find.text('获取中...'), findsNothing);
    await fixture.finish(tester);
  });

  testWidgets('普通路由离页再返回后丢弃旧查询', (tester) async {
    await fixture.mount(tester);
    final navigator = Get.key.currentState!
      ..push<void>(
        MaterialPageRoute(builder: (_) => const Scaffold(body: Text('普通来源'))),
      );
    await tester.pumpAndSettle();
    final operation = PiliScheme.videoPush(123, null);
    await fixture.until(tester, () => requests.length == 1);
    navigator.push<void>(
      MaterialPageRoute(builder: (_) => const Scaffold(body: Text('普通下一页'))),
    );
    await tester.pumpAndSettle();
    navigator.pop();
    await tester.pumpAndSettle();
    await fixture.complete(tester, operation, 0, video(42));
    expect(openedVideos, isEmpty);
    expect(find.text('普通来源'), findsOneWidget);
    expect(find.text('获取中...'), findsNothing);
    await fixture.finish(tester);
  });

  testWidgets('当前普通路由的成功查询正常导航', (tester) async {
    await fixture.mount(tester);
    Get.key.currentState!.push<void>(
      MaterialPageRoute(builder: (_) => const Scaffold(body: Text('普通来源'))),
    );
    await tester.pumpAndSettle();
    final operation = PiliScheme.videoPush(123, null);
    await fixture.until(tester, () => requests.length == 1);
    await fixture.complete(tester, operation, 0, video(42));
    expect(openedVideos, hasLength(1));
    expect(openedVideos.single['cid'], 42);
    await fixture.finish(tester);
  });

  testWidgets('普通路由移除后旧查询不提示失败', (tester) async {
    await fixture.mount(tester);
    final navigator = Get.key.currentState!;
    final route = MaterialPageRoute<void>(
      builder: (_) => const Scaffold(body: Text('普通来源')),
    );
    navigator.push(route);
    await tester.pumpAndSettle();
    final operation = PiliScheme.videoPush(123, null);
    await fixture.until(tester, () => requests.length == 1);
    navigator.removeRoute(route);
    await tester.pumpAndSettle();
    await fixture.complete(tester, operation, 0, failed);
    expect(find.text('迟到错误'), findsNothing);
    expect(openedVideos, isEmpty);
    await fixture.finish(tester);
  });

  testWidgets('查询自己的确认弹窗关闭后仍可消费结果', (tester) async {
    await fixture.mount(tester);
    final request = NavigationRequest();
    final confirmation = showDialog<bool>(
      context: Get.key.currentContext!,
      builder: (context) => AlertDialog(
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('确认操作'),
          ),
        ],
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('确认操作'));
    await tester.pumpAndSettle();
    expect(await confirmation, isTrue);
    expect(request.isCurrent, isTrue);
    await request.close();
    await fixture.finish(tester);
  });

  for (final (name, start) in <(String, Future<void> Function())>[
    ('动态', () => PageUtils.pushDynFromId(id: '1')),
    ('番剧', () => PageUtils.viewPgc(seasonId: 1)),
    ('课程', () => PageUtils.viewPugv(seasonId: 1)),
    ('匹配视频链接', () => UrlUtils.matchUrlPush('av123', '')),
    (
      '播放列表',
      () async {
        await PiliScheme.routePushFromUrl(
          'https://m.bilibili.com/playlist/pl123?bvid=BV17x411w7KC',
        );
      },
    ),
  ]) {
    testWidgets('$name离页后的错误回包不打扰新页面', (tester) async {
      await fixture.mount(tester);
      final operation = start();
      await fixture.until(tester, () => requests.length == 1);
      Get.toNamed('/other');
      await tester.pump(const Duration(milliseconds: 500));
      SmartDialog.showLoading(msg: '新页面任务');
      await fixture.complete(tester, operation, 0, failed);
      expect(find.text('迟到错误'), findsNothing);
      expect(find.text('其他页面'), findsOneWidget);
      expect(
        SmartDialog.checkExist(dialogTypes: {SmartAllDialogType.loading}),
        true,
      );
      final loading = SmartDialog.dismiss(status: SmartStatus.loading);
      await tester.pumpAndSettle();
      await loading;
      await fixture.finish(tester);
    });
  }

  testWidgets('评论里的 bili2233.cn 短链优先进入视频页', (tester) async {
    await fixture.mount(tester);
    await GStorage.setting.put(SettingBoxKey.openInBrowser, true);
    addTearDown(() => GStorage.setting.delete(SettingBoxKey.openInBrowser));
    const launcher = MethodChannel('plugins.flutter.io/url_launcher');
    final messenger = tester.binding.defaultBinaryMessenger;
    final launchedUrls = <String>[];
    messenger.setMockMethodCallHandler(launcher, (call) async {
      if (call.method != 'launch') return false;
      launchedUrls.add((call.arguments as Map)['url'] as String);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(launcher, null));

    const link = 'https://bili2233.cn/s3d3z4S';
    final operation = PageUtils.handleWebview(link);
    await fixture.until(
      tester,
      () => requests.isNotEmpty || launchedUrls.isNotEmpty,
    );
    expect(launchedUrls, isEmpty);
    expect(requests.single.options.method, 'HEAD');
    expect(requests.single.options.uri, Uri.parse(link));
    await fixture.complete(tester, operation, 0, '');
    await fixture.until(tester, () => requests.length == 2);
    await fixture.complete(tester, Future<void>.value(), 1, video(42));
    expect(find.text('视频页面'), findsOneWidget);
    expect(openedVideos.single['aid'], 123);
    expect(openedVideos.single['cid'], 42);
    expect(launchedUrls, isEmpty);
    await fixture.finish(tester);
  });

  const toy =
      'https://www.bilibili.com/toy/Example_1/index.html?open_mode=1&x=a%2Bb#start';
  for (final link in [
    toy,
    'bilibili://toy/Example_1/index.html?open_mode=1&x=a%2Bb#start',
    'bilibili://browser/?url=${Uri.encodeComponent(toy)}',
    'bilibili://toy?url=${Uri.encodeComponent(toy)}',
    shortLink,
  ]) {
    testWidgets('分享、扫码和短链直接打开 Toy 并保留作品参数 $link', (tester) async {
      await fixture.mount(tester);
      final uri = PiliScheme.parseSharedLink('我分享了一个 bilibili Toy：$link')!;
      final operation = PiliScheme.routePush(uri, selfHandle: true);
      if (link == shortLink) {
        await fixture.until(tester, () => requests.isNotEmpty);
        expect(requests.single.options.method, 'HEAD');
        await fixture.complete(
          tester,
          operation,
          0,
          Headers.fromMap({
            'location': [toy],
          }),
        );
      }
      expect(await operation, isTrue);
      await tester.pumpAndSettle();
      expect(find.text(toy), findsOneWidget);
      expect(openedVideos, isEmpty);
      await fixture.finish(tester);
    });
  }

  testWidgets('开启外部浏览器时只交给浏览器一次，保留 Toy 原始参数', (tester) async {
    await fixture.mount(tester);
    await GStorage.setting.put(SettingBoxKey.openInBrowser, true);
    addTearDown(() => GStorage.setting.delete(SettingBoxKey.openInBrowser));
    const launcher = MethodChannel('plugins.flutter.io/url_launcher');
    final messenger = tester.binding.defaultBinaryMessenger;
    final urls = <String>[];
    messenger.setMockMethodCallHandler(launcher, (call) async {
      if (call.method == 'launch') urls.add((call.arguments as Map)['url']);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(launcher, null));
    await PageUtils.handleWebview(toy);
    await tester.pumpAndSettle();
    expect(urls, [toy]);
    expect(find.text('来源页面'), findsOneWidget);
    await fixture.finish(tester);
  });

  testWidgets('Android 把作品链接交回应用时终止外跳，返回来源后仍可再次打开', (tester) async {
    const work =
        'https://www.bilibili.com/toy/music-metro/index.html?open_mode=1';
    await fixture.mount(tester);
    await GStorage.setting.put(SettingBoxKey.openInBrowser, true);
    addTearDown(() => GStorage.setting.delete(SettingBoxKey.openInBrowser));
    final messenger = tester.binding.defaultBinaryMessenger;
    final external = <String>[];
    for (final channel in const [
      MethodChannel('plugins.flutter.io/url_launcher'),
      MethodChannel('piliauroranext/browser'),
    ]) {
      messenger.setMockMethodCallHandler(channel, (call) async {
        external.add(call.method);
        return true;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    }
    for (final incoming in [
      work,
      work,
      'bilibili://toy/music-metro/index.html?open_mode=1',
      'bilibili://browser/?url=${Uri.encodeComponent(work)}',
    ]) {
      expect(
        await PiliScheme.routePush(Uri.parse(incoming), fromAppLink: true),
        isTrue,
      );
      await tester.pumpAndSettle();
      expect(find.text(work), findsOneWidget);
      expect(external, isEmpty);
      Get.back();
      await tester.pumpAndSettle();
      expect(find.text('来源页面'), findsOneWidget);
    }
    await fixture.finish(tester);
  });

  testWidgets('分享卡片短链接解析后进入视频页', (tester) async {
    await fixture.mount(tester);
    final link = PiliScheme.parseScannedLink('https://b23.tv/short')!;
    final operation = PiliScheme.routePush(link, selfHandle: true);
    await fixture.until(tester, () => requests.length == 1);
    expect(requests.single.options.method, 'HEAD');
    expect(requests.single.options.uri, link);
    await fixture.complete(tester, operation, 0, '');
    expect(await operation, isTrue);
    await fixture.until(tester, () => requests.length == 2);
    await fixture.complete(tester, Future<void>.value(), 1, video(42));
    expect(openedVideos.single['aid'], 123);
    expect(openedVideos.single['cid'], 42);
    await fixture.finish(tester);
  });

  testWidgets('短链接重定向迟到后不再查询视频或回退网页', (tester) async {
    await fixture.mount(tester);
    var done = false;
    var handled = false;
    final operation = PiliScheme.routePushFromUrl('https://b23.tv/short')
        .then((value) {
          handled = value;
          done = true;
        });
    await fixture.until(tester, () => requests.length == 1);
    Get.toNamed('/other');
    await tester.pump(const Duration(milliseconds: 500));
    requests.single.reply.complete('');
    await fixture.until(tester, () => done);
    await operation;
    expect(handled, true);
    expect(requests, hasLength(1));
    expect(openedVideos, isEmpty);
    expect(find.text('其他页面'), findsOneWidget);
    await fixture.finish(tester);
  });

  testWidgets('短链循环只查询一次且不打开视频', (tester) async {
    await fixture.mount(tester);
    final operation = PiliScheme.routePushFromUrl(shortLink, selfHandle: true);
    await fixture.until(tester, () => requests.isNotEmpty);
    await fixture.complete(
      tester,
      operation,
      0,
      Headers.fromMap({
        'location': ['/lFeMzNd'],
      }),
    );
    expect(await operation, isFalse);
    expect(requests, hasLength(1));
    expect(openedVideos, isEmpty);
    await fixture.finish(tester);
  });
}
