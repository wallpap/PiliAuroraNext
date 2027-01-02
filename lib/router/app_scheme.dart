// ignore_for_file: constant_identifier_names

import 'dart:async' show unawaited;
import 'dart:convert' show base64, utf8;

import 'package:pili_aurora_next/common/widgets/scaffold/simple_scaffold.dart';
import 'package:pili_aurora_next/services/logger.dart';
import 'package:pili_aurora_next/common/widgets/view_safe_area.dart';
import 'package:pili_aurora_next/features/media_catalog/domain/bilibili_toy.dart';
import 'package:pili_aurora_next/features/playback/domain/audio_track.dart';
import 'package:pili_aurora_next/http/search.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/features/favorites/domain/fav_type.dart';
import 'package:pili_aurora_next/features/playback/domain/media/source_type.dart';
import 'package:pili_aurora_next/pages/audio/view.dart';
import 'package:pili_aurora_next/pages/dynamics/widgets/vote.dart';
import 'package:pili_aurora_next/pages/follow/view.dart';
import 'package:pili_aurora_next/features/following/application/follow_relations.dart';
import 'package:pili_aurora_next/pages/follow_type/view.dart';
import 'package:pili_aurora_next/pages/live/view.dart';
import 'package:pili_aurora_next/pages/rank/view.dart';
import 'package:pili_aurora_next/features/subscriptions/presentation/subscription_detail_page.dart';
import 'package:pili_aurora_next/pages/video/reply_reply/view.dart';
import 'package:pili_aurora_next/features/media_catalog/domain/video_id.dart';
import 'package:pili_aurora_next/features/account/application/accounts.dart';
import 'package:pili_aurora_next/router/navigation_request.dart';
import 'package:pili_aurora_next/router/page_utils.dart';
import 'package:pili_aurora_next/core/parsing/parse_string.dart';
import 'package:pili_aurora_next/platform/platform_info.dart';
import 'package:pili_aurora_next/features/account/presentation/real_name_dialog.dart';
import 'package:pili_aurora_next/router/url_utils.dart';
import 'package:pili_aurora_next/common/motion/hero_tag.dart';
import 'package:app_links/app_links.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:get/get.dart';
import 'package:material_ui/material_ui.dart';
import 'package:window_manager/window_manager.dart';

abstract final class PiliScheme {
  static final uriDigitRegExp = RegExp(r'/(\d+)');
  static final _prefixRegex = RegExp(r'^\S+://');
  static final _whitespace = RegExp(r'\s');
  static final _sharedLinkPattern = RegExp(
    r'''(?:^|[\s(<\["'【】「」『』《》〈〉（）：。，、！？；])'''
    r'''((?:https?://|bilibili://|(?://)?(?:[\w-]+\.)*bilibili\.com|'''
    r'''(?://)?(?:b23\.tv|bili2233\.cn))[^\s<>"'【】「」『』《》〈〉（）。，、！？；：]*)''',
    caseSensitive: false,
  );
  static final _trailingPunctuation = RegExp(
    r'[\])}.,!?;】」』》〉）。，、！？；：]+$',
  );
  static const _webVideoHosts = {bilibili, 'www.$bilibili', bilibili_m};
  static final _bilibiliHost = RegExp(r'^(?:[a-z0-9-]+\.)*bilibili\.com$');
  static final _videoListPath = RegExp(r'^/list/(?:ml)?\d+/?$');
  static final _legacyVideoPart = RegExp(r'^index_(\d+)\.html$');
  static final _liveRoomPath = RegExp(r'^/(?:h5/|blanc/)?(\d+)/?$');

  static Uri? parseScannedLink(String? value) {
    final text = value?.trim();
    if (text == null || text.isEmpty || _whitespace.hasMatch(text)) return null;
    final uri = Uri.tryParse(
      text.startsWith('//')
          ? 'https:$text'
          : _prefixRegex.hasMatch(text)
          ? text
          : 'https://$text',
    );
    if (uri == null || uri.host.isEmpty) return null;
    return _isNativeLink(uri) || _isBilibiliWebLink(uri) ? uri : null;
  }

  static Uri? parseSharedLink(String text) {
    final direct = parseScannedLink(
      text.trimRight().replaceFirst(_trailingPunctuation, ''),
    );
    if (direct != null) return direct;
    for (final match in _sharedLinkPattern.allMatches(text)) {
      final url = match[1]!.replaceFirst(_trailingPunctuation, '');
      final uri = parseScannedLink(url);
      if (uri != null) return uri;
    }
    return null;
  }

  static Future<void> Function() listenForAppLinks() {
    var active = true;
    final listener = AppLinks().uriLinkStream.listen(
      (uri) => unawaited(_handleAppLink(uri, () => active)),
      onError: (Object error, StackTrace stackTrace) {
        logger.w('读取应用链接失败', error: error.runtimeType, stackTrace: stackTrace);
      },
    );
    Future<void>? closing;
    return () {
      active = false;
      return closing ??= listener.cancel().catchError((
        Object error,
        StackTrace stackTrace,
      ) {
        logger.w('关闭应用链接失败', error: error.runtimeType, stackTrace: stackTrace);
      });
    };
  }

  static Future<void> _handleAppLink(Uri uri, bool Function() isActive) async {
    if (!isActive()) return;
    if (PlatformUtils.isDesktop) {
      try {
        await windowManager.show();
        if (!isActive()) return;
        await windowManager.focus();
      } catch (error, stackTrace) {
        logger.w('显示应用窗口失败', error: error.runtimeType, stackTrace: stackTrace);
      }
    }
    if (isActive()) await routePush(uri, fromAppLink: PlatformUtils.isMobile);
  }

  static int? _videoProgress(Map<String, String> queryParameters) {
    if (queryParameters['start_progress'] case final p?) {
      return int.tryParse(p);
    } else if (queryParameters['dm_progress'] case final p?) {
      final progress = int.tryParse(p);
      if (progress != null) return progress > 3000 ? progress - 3000 : 0;
    } else if (queryParameters['t'] case final t0?) {
      final milliseconds = (double.tryParse(t0) ?? double.nan) * 1000;
      if (milliseconds.isFinite && milliseconds >= 0) {
        return milliseconds.toInt();
      }
    }
    return null;
  }

  static String? _nativePart(Map<String, String> query) {
    final page = int.tryParse(query['page'] ?? '');
    return page != null && page >= 0 && page < IdUtils.MAX_AID
        ? '${page + 1}'
        : null;
  }

  static Uri _videoWithoutComment(Uri uri) => uri.replace(
    queryParameters: {
      for (final entry in uri.queryParametersAll.entries)
        if (!const {
          'comment_root_id',
          'comment_secondary_id',
          'comment_on',
        }.contains(entry.key))
          entry.key: entry.value,
    },
  );

  static ({int? aid, String? bvid}) _nativeVideoId(Uri uri) {
    final id = switch (uri.pathSegments) {
      [final id] || [final id, ''] => id,
      _ => '',
    };
    return _videoId(id, allowNumeric: true);
  }

  static ({int? aid, String? bvid}) _videoId(
    String id, {
    bool allowNumeric = false,
  }) => (
    aid: _positiveId(
      IdUtils.avRegexExact.firstMatch(id)?.group(1) ??
          (allowNumeric ? id : null),
      max: IdUtils.MAX_AID,
    ),
    bvid: _validBvid(id),
  );

  static String? _validBvid(String? id) =>
      id != null &&
          IdUtils.bvRegexExact.hasMatch(id) &&
          id.codeUnits.skip(3).every(IdUtils.invData.containsKey)
      ? 'BV${id.substring(2)}'
      : null;

  static int? _positiveId(String? value, {int? max}) {
    if (value == null || !IdUtils.digitOnlyRegExp.hasMatch(value)) return null;
    final id = int.tryParse(value);
    return id != null && id > 0 && (max == null || id < max) ? id : null;
  }

  static Uri? _webVideoTarget(String? value) {
    final uri = Uri.tryParse(value ?? '');
    if (uri == null || !_isWebLink(uri) || !_webVideoHosts.contains(uri.host)) {
      return null;
    }
    final id = switch (uri.pathSegments) {
      ['video', final id] || ['video', final id, ''] => id,
      _ => '',
    };
    return _videoId(id) == (aid: null, bvid: null) ? null : uri;
  }

  static Uri? _h5VideoDestination(Uri uri) {
    Uri download = uri;
    String? browserRef;
    if (uri.scheme == 'bilibili') {
      if (uri.host == 'root' ||
          (uri.host == 'video' &&
              _nativeVideoId(uri) == (aid: null, bvid: null))) {
        final payload = uri.queryParameters['h5awaken'];
        if (payload == null) return null;
        try {
          final metadata = Uri.splitQueryString(
            utf8.decode(base64.decode(payload)),
          );
          return _webVideoTarget(metadata['open_app_url']);
        } on FormatException {
          return null;
        } on ArgumentError {
          return null;
        }
      }
      if (uri.host != 'browser') return null;
      final url = Uri.tryParse(uri.queryParameters['url'] ?? '');
      if (url == null) return null;
      download = url;
      browserRef = uri.queryParameters['bili_ref'];
    }
    if (!_isWebLink(download) ||
        download.host != 'd.bilibili.com' ||
        download.path != '/download_app.html') {
      return null;
    }
    final query = download.queryParameters;
    for (final value in [browserRef, query['bili_ref'], query['schema']]) {
      final target = Uri.tryParse(value ?? '');
      if (target != null &&
          _isNativeLink(target) &&
          target.host == 'video' &&
          _nativeVideoId(target) != (aid: null, bvid: null)) {
        return target;
      }
      final web = _webVideoTarget(value);
      if (web != null) return web;
    }
    return _webVideoTarget(query['preUrl']);
  }

  static Future<bool> routePushFromUrl(
    String url, {
    bool selfHandle = false,
    bool off = false,
    Map? parameters,
    int? businessId,
    int? oid,
  }) async {
    try {
      url = url.trim();
      if (url.startsWith('//')) {
        url = 'https:$url';
      } else if (!_prefixRegex.hasMatch(url)) {
        url = 'https://$url';
      }
      return await routePush(
        Uri.parse(url),
        selfHandle: selfHandle,
        off: off,
        parameters: parameters,
        businessId: businessId,
        oid: oid,
      );
    } catch (error, stackTrace) {
      logger.w('解析链接失败', error: error.runtimeType, stackTrace: stackTrace);
      if (!selfHandle) SmartDialog.showToast('链接无效或暂时无法打开');
      return false;
    }
  }

  /// 路由跳转
  static Future<bool> routePush(
    Uri uri, {
    bool fromAppLink = false,
    bool selfHandle = false,
    bool off = false,
    Map? parameters,
    int? businessId,
    int? oid,
  }) async {
    try {
      // 系统已把作品网址交给本应用。浏览器再次唤起时只在当前应用消费一次。
      if (fromAppLink) {
        final toy = BilibiliToy.destination(uri);
        if (toy != null) {
          PageUtils.inAppWebview(toy.toString(), off: off, forceInApp: true);
          return true;
        }
      }
      return await _routePush(
        uri,
        selfHandle: selfHandle,
        off: off,
        parameters: parameters,
        businessId: businessId,
        oid: oid,
      );
    } catch (error, stackTrace) {
      logger.w('打开应用链接失败', error: error.runtimeType, stackTrace: stackTrace);
      if (!selfHandle) SmartDialog.showToast('链接无效或暂时无法打开');
      return false;
    }
  }

  static Future<bool> _routePush(
    Uri uri, {
    bool selfHandle = false,
    bool off = false,
    Map? parameters,
    int? businessId,
    int? oid,
  }) async {
    if (uri.scheme == 'bilibili' && !_isNativeLink(uri)) return false;
    if (uri.scheme == 'bilibili' && uri.host == 'toy') {
      final target = BilibiliToy.destination(uri);
      if (target == null) return false;
      PageUtils.inAppWebview(target.toString(), off: off);
      return true;
    }
    if (_h5VideoDestination(uri) case final video?) {
      uri = _withShareParameters(video, uri);
    }
    final String scheme = uri.scheme;
    final String host = uri.host;
    final String path = uri.path;

    switch (scheme) {
      case 'bilibili':
        switch (host) {
          case 'root':
            Get.key.currentState!.popUntil(
              (Route<dynamic> route) => route.isFirst,
            );
            return true;
          case 'pgc':
            // bilibili://pgc/season/ep/123456?h5_awaken_params=random
            String? id = uriDigitRegExp.firstMatch(path)?.group(1);
            if (id != null) {
              bool isEp = path.contains('/ep/');
              PageUtils.viewPgc(
                seasonId: isEp ? null : id,
                epId: isEp ? id : null,
                progress: _videoProgress(uri.queryParameters),
                off: off,
              );
              return true;
            }
            return false;
          case 'space':
            // bilibili://space/12345678?frommodule=XX&h5awaken=random
            String? mid = uriDigitRegExp.firstMatch(path)?.group(1);
            if (mid != null) {
              if (path.startsWith('/realname')) {
                RealNameDialog.show(mid);
                return true;
              }
              PageUtils.toDupNamed('/member?mid=$mid', off: off);
              return true;
            }
            return false;
          case 'video':
            // bilibili://video/12345678?dm_progress=123000&cid=12345678&dmid=12345678
            // bilibili://video/{aid}/?comment_root_id=***&comment_secondary_id=***
            final queryParameters = uri.queryParameters;
            final (:aid, :bvid) = _nativeVideoId(uri);
            if (aid == null && bvid == null) return false;
            final part = queryParameters['p'] ?? _nativePart(queryParameters);
            if (queryParameters['comment_root_id'] case final root?) {
              // to video reply
              if (_positiveId(root) case final rpid?) {
                VideoReplyReplyPanel.toReply(
                  oid: aid ?? IdUtils.bv2av(bvid!),
                  rootId: rpid,
                  rpIdStr: queryParameters['comment_secondary_id'],
                  type: 1,
                  uri: _videoWithoutComment(uri),
                );
                return true;
              }
              return false;
            }

            // to video
            // bilibili://video/12345678?page=0&h5awaken=random
            final progress = _videoProgress(queryParameters);
            if (queryParameters['cid'] case final rawCid?) {
              final cid = _positiveId(rawCid);
              if (cid == null) throw const FormatException('Invalid CID');
              PageUtils.toVideoPage(
                aid: aid,
                bvid: bvid,
                cid: cid,
                progress: progress,
                off: off,
              );
            } else {
              videoPush(aid, bvid, off: off, progress: progress, part: part);
            }
            return true;
          case 'live':
            // bilibili://live/12345678?extra_jump_from=1&from=1&is_room_feed=1&h5awaken=random
            String? roomId = uriDigitRegExp.firstMatch(path)?.group(1);
            if (roomId != null) {
              PageUtils.toLiveRoom(int.parse(roomId), off: off);
              return true;
            }
            return false;
          case 'bangumi':
            // bilibili://bangumi/season/12345678?h5_awaken_params=random
            if (path.startsWith('/season')) {
              String? seasonId = uriDigitRegExp.firstMatch(path)?.group(1);
              if (seasonId != null) {
                PageUtils.viewPgc(
                  seasonId: seasonId,
                  progress: _videoProgress(uri.queryParameters),
                  off: off,
                );
                return true;
              }
            }
            return false;
          case 'opus':
            bool hasMatch = _onPushDynDetail(uri, off);
            return hasMatch;
          case 'search':
            final keyword = uri.queryParameters['keyword'];
            if (keyword != null) {
              PageUtils.toDupNamed(
                '/searchResult',
                parameters: {'keyword': keyword},
                off: off,
              );
              return true;
            }
            Get.toNamed('/search');
            return true;
          case 'article':
            // bilibili://article/40679479?jump_opus=1&jump_opus_type=1&opus_type=article&h5awaken=random
            String? id = uriDigitRegExp.firstMatch(path)?.group(1);
            if (id != null) {
              PageUtils.toDupNamed(
                '/articlePage',
                parameters: {
                  'id': id,
                  'type': 'read',
                },
                off: off,
              );
              return true;
            }
            return false;
          case 'comment':
            if (path.startsWith("/detail/") || path.startsWith("/msg_fold/")) {
              // bilibili://comment/detail/17/832703053858603029/238686570016/?subType=0&anchor=238686628816&showEnter=1&extraIntentId=0&scene=1&enterName=%E6%9F%A5%E7%9C%8B%E5%8A%A8%E6%80%81%E8%AF%A6%E6%83%85&enterUri=bilibili://following/detail/832703053858603029
              // bilibili://comment/msg_fold/1/22222/33333/11111/?enterUri=bilibili://video/22222 //(aid)
              // bilibili://comment/msg_fold/11/22222/33333/11111/?enterUri=bilibili://following/detail/44444 (dynId)
              final pathSegments = uri.pathSegments;
              final queryParameters = uri.queryParameters;
              final type = int.parse(pathSegments[1]); // business_id
              final oid = int.parse(pathSegments[2]); // subject_id
              final rootId = int.parse(pathSegments[3]); // root_id // target_id
              // int subType = int.parse(queryParameters['subType'] ?? '0');
              // int extraIntentId =
              // int.parse(queryParameters['extraIntentId'] ?? '0');
              VideoReplyReplyPanel.toReply(
                oid: oid,
                rootId: rootId,
                rpIdStr:
                    queryParameters['anchor'] ?? pathSegments[3], // source_id
                type: type,
                uri: _commentSource(type, oid, queryParameters['enterUri']),
              );
              return true;
            }
            return false;
          case 'following':
            // businessId == 17 => dynId == oid
            // bilibili://following/detail/832703053858603029 (dynId)
            // bilibili://following/detail/12345678?comment_root_id=654321\u0026comment_on=1
            String? cvid = RegExp(
              r'^/detail/cv(\d+)',
              caseSensitive: false,
            ).matchAsPrefix(path)?.group(1);
            if (cvid != null) {
              PageUtils.toDupNamed(
                '/articlePage',
                parameters: {
                  'id': cvid,
                  'type': 'read',
                },
                off: off,
              );
              return true;
            }
            if ((oid != null || businessId == 17) &&
                path.startsWith("/detail/")) {
              final queryParameters = uri.queryParameters;
              final commentRootId = queryParameters['comment_root_id'];
              if (commentRootId != null) {
                String? dynId = uriDigitRegExp.firstMatch(path)?.group(1);
                int? rpid = int.tryParse(commentRootId);
                if (dynId != null && rpid != null) {
                  VideoReplyReplyPanel.toReply(
                    oid: oid ?? int.parse(dynId),
                    rootId: rpid,
                    rpIdStr: queryParameters['comment_secondary_id'],
                    type: businessId ?? 17,
                    uri: uri.replace(query: ''),
                  );
                  return true;
                }
              }
            }
            return _onPushDynDetail(uri, off);
          case 'album':
            String? rid = uriDigitRegExp.firstMatch(path)?.group(1);
            if (rid != null) {
              PageUtils.pushDynFromId(rid: rid, off: off);
              return true;
            }
            return false;
          case 'medialist':
            String? mediaId = uriDigitRegExp.firstMatch(path)?.group(1);
            if (mediaId != null) {
              PageUtils.toDupNamed(
                '/favDetail',
                parameters: {
                  'mediaId': mediaId,
                  'heroTag': makeHeroTag(mediaId),
                },
                off: off,
              );
              return true;
            }
            return false;
          // bilibili://browser/?url=https%3A%2F%2Fwww.bilibili.com%2F
          case 'browser':
            final target = Uri.tryParse(uri.queryParameters['url'] ?? '');
            if (target == null || !_isWebLink(target)) return false;
            if (_isBilibiliWebLink(target)) {
              final handled = await _fullPathPush(
                _withShareParameters(target, uri),
                selfHandle: selfHandle,
                off: off,
                parameters: parameters,
              );
              return handled || !selfHandle;
            }
            if (selfHandle) return false;
            _toWebview(target.toString(), off, parameters);
            return true;
          case bilibili_m:
            // bilibili://m.bilibili.com/topic-detail?topic_id=1028161&frommodule=H5&h5awaken=xxx
            final id = uri.queryParameters['topic_id'];
            if (id != null) {
              PageUtils.toDupNamed(
                '/dynTopic',
                parameters: {'id': id},
                off: off,
              );
              return true;
            }
            return false;
          case 'cheese':
            // bilibili://cheese/season/123456
            String? seasonId = uriDigitRegExp.firstMatch(path)?.group(1);
            if (seasonId != null) {
              PageUtils.viewPugv(
                seasonId: seasonId,
                progress: _videoProgress(uri.queryParameters),
                off: off,
              );
              return true;
            }
            return false;
          case 'history':
            Get.toNamed('/history');
            return true;
          case 'main':
            if (path.startsWith('/favorite')) {
              final tab = uri.queryParameters['tab'];
              int index = 0;
              if (tab != null) {
                try {
                  index = FavTabType.values.byName(tab).index;
                } catch (e, stackTrace) {
                  logger.w(
                    '收藏链接页签无效，使用默认页签',
                    error: e.runtimeType,
                    stackTrace: stackTrace,
                  );
                }
              }
              Get.toNamed('/fav', arguments: index);
              return true;
            }
            return false;
          case 'livearea':
            Get.to(
              SimpleScaffold(
                appBar: AppBar(title: const Text('直播')),
                body: const ViewSafeArea(child: LivePage()),
              ),
            );
            return true;
          case 'rank':
            Get.to(
              SimpleScaffold(
                appBar: AppBar(title: const Text('排行榜')),
                body: const ViewSafeArea(child: RankPage()),
              ),
            );
            return true;
          case 'login':
            Get.toNamed('/loginPage');
            return true;
          case 'music':
            if (path.startsWith('/playlist/')) {
              final mediaId = uriDigitRegExp.firstMatch(path)?.group(1);
              if (mediaId != null) {
                Get.toNamed(
                  '/favDetail',
                  parameters: {
                    'mediaId': mediaId,
                    'heroTag': makeHeroTag(mediaId),
                  },
                );
                return true;
              }
            }
            return false;
          case 'download':
            Get.toNamed('/download');
            return true;
          default:
            if (!selfHandle) {
              // if (kDebugMode) debugPrint('$uri');
              SmartDialog.showToast('暂不支持此链接');
            }
            return false;
        }
      case 'http' || 'https':
        return _fullPathPush(
          uri,
          selfHandle: selfHandle,
          off: off,
          parameters: parameters,
        );
      default:
        final aid = IdUtils.avRegexExact.matchAsPrefix(path)?.group(1);
        final bvid = IdUtils.bvRegexExact.matchAsPrefix(path)?.group(0);
        if (aid != null || bvid != null) {
          videoPush(
            aid != null ? int.parse(aid) : null,
            bvid,
            off: off,
          );
          return true;
        }
        if (!selfHandle) {
          // if (kDebugMode) debugPrint('$uri');
          SmartDialog.showToast('暂不支持此链接');
        }
        return false;
    }
  }

  static const b23_tv = 'b23.tv';
  static const _shortLinkHosts = {b23_tv, 'bili2233.cn'};
  static const _maxShortLinkRedirects = 5;
  static const _videoShareParameters = {
    'p',
    't',
    'start_progress',
    'dm_progress',
  };
  static const bilibili = 'bilibili.com';
  static const bilibili_m = 'm.$bilibili';
  static const bilibili_t = 't.$bilibili';
  static const bilibili_live = 'live.$bilibili';
  static const bilibili_space = 'space.$bilibili';
  static const bilibili_search = 'search.$bilibili';
  static const bilibili_music = 'music.$bilibili';

  static bool _isBilibiliHost(String host) => _bilibiliHost.hasMatch(host);

  static bool _isNativeLink(Uri uri) =>
      uri.scheme == 'bilibili' &&
      uri.host.isNotEmpty &&
      !uri.hasPort &&
      !uri.authority.contains('@');

  static bool _isWebLink(Uri uri) =>
      (uri.scheme == 'http' || uri.scheme == 'https') &&
      uri.host.isNotEmpty &&
      !uri.authority.contains('@');

  static bool _isBilibiliWebLink(Uri uri) =>
      _isWebLink(uri) &&
      (_isBilibiliHost(uri.host) || _shortLinkHosts.contains(uri.host));

  static Future<bool> _fullPathPush(
    Uri uri, {
    bool selfHandle = false,
    bool off = false,
    Map? parameters,
  }) async {
    final request = NavigationRequest();
    try {
      return await _fullPathPushOwned(
        uri,
        request: request,
        selfHandle: selfHandle,
        off: off,
        parameters: parameters,
      );
    } finally {
      await request.close();
    }
  }

  static Future<bool> _fullPathPushOwned(
    Uri uri, {
    required NavigationRequest request,
    bool selfHandle = false,
    bool off = false,
    Map? parameters,
  }) async {
    final account = Accounts.heartbeat;
    final mainAccount = Accounts.main;
    bool current() =>
        request.isCurrent &&
        identical(account, Accounts.heartbeat) &&
        identical(mainAccount, Accounts.main);

    // https://m.bilibili.com/bangumi/play/ss39708
    // https | m.bilibili.com | /bangumi/play/ss39708

    void launchURL() {
      if (!selfHandle) {
        _toWebview(uri.toString(), off, parameters);
      }
    }

    final isShortLink = _shortLinkHosts.contains(uri.host);
    if (!_isBilibiliWebLink(uri)) {
      launchURL();
      return false;
    }

    if (isShortLink) {
      final visited = <Uri>{};
      var target = uri;
      var playbackOptions = uri;
      for (var hop = 0; hop < _maxShortLinkRedirects; hop++) {
        final endpoint = target.removeFragment();
        if (!visited.add(endpoint)) break;
        final redirectUrl = await UrlUtils.parseRedirectUrl(
          endpoint.toString(),
        );
        // 已消费的旧链接不可再触发浏览器回退或覆盖用户的新导航。
        if (!current()) return true;
        final next = redirectUrl == null ? null : Uri.tryParse(redirectUrl);
        if (next == null || !_isWebLink(next)) break;
        playbackOptions = _withShareParameters(next, playbackOptions);
        target = next;
        if (!_shortLinkHosts.contains(target.host)) {
          uri = playbackOptions;
          break;
        }
      }
    }
    if (BilibiliToy.destination(uri) case final toy?) {
      PageUtils.inAppWebview(toy.toString(), off: off);
      return true;
    }
    if (_h5VideoDestination(uri) case final video?) {
      return _routePush(
        _withShareParameters(video, uri),
        selfHandle: selfHandle,
        off: off,
        parameters: parameters,
      );
    }

    final host = uri.host;
    if (!_isBilibiliHost(host)) {
      launchURL();
      return false;
    }

    final path = uri.path;
    late final queryParameters = uri.queryParameters;

    final isEmbeddedPlayer =
        (host == 'player.$bilibili' && path == '/player.html') ||
        (_webVideoHosts.contains(host) &&
            path == '/blackboard/html5mobileplayer.html');
    if (isEmbeddedPlayer ||
        (_webVideoHosts.contains(host) && _videoListPath.hasMatch(path))) {
      final handled = _pushQueryVideo(
        queryParameters,
        embedded: isEmbeddedPlayer,
        off: off,
      );
      if (!handled) launchURL();
      return handled;
    }

    if (host == bilibili_t) {
      if (_onPushDynDetail(uri, off)) {
        return true;
      } else if (path.startsWith('/vote')) {
        // t.bilibili.com/vote/h5/index?vote_id={{vote_id}}#/result
        if (queryParameters['vote_id'] case final voteIdStr?) {
          final voteId = int.tryParse(voteIdStr);
          if (voteId != null) {
            if (Get.context != null) {
              showVoteDialog(Get.context!, voteId);
            }
            return true;
          }
        }
      }
      launchURL();
      return false;
    } else if (host == bilibili_live) {
      final roomId = _positiveId(_liveRoomPath.firstMatch(path)?.group(1));
      if (roomId != null) {
        PageUtils.toLiveRoom(roomId, off: off);
        return true;
      }
      launchURL();
      return false;
    } else if (host == bilibili_space) {
      void toType({
        required String mid,
        required String? type,
      }) {
        switch (type) {
          case 'follow':
            FollowPage.toFollowPage(mid: mid);
            break;
          case 'fans':
            FollowTypePage.open(kind: FollowKind.fans, mid: mid);
            break;
          case 'followed':
            FollowTypePage.open(kind: FollowKind.followed, mid: mid);
            break;
          default:
            PageUtils.toDupNamed('/member?mid=$mid', off: off);
        }
      }

      // space.bilibili.com/h5/follow?mid={{mid}}&type={{type}}
      if (path.startsWith('/h5/follow')) {
        final mid = queryParameters['mid'];
        final type = queryParameters['type'];
        if (mid != null) {
          toType(mid: mid, type: type);
          return true;
        }
      }

      // space.bilibili.com/{{uid}}/lists/{{season_id}}
      // space.bilibili.com/{{uid}}/lists?sid={{season_id}}
      // space.bilibili.com/{{uid}}/channel/collectiondetail?sid={{season_id}}
      final sid =
          queryParameters['sid'] ??
          RegExp(r'lists/(\d+)').firstMatch(path)?.group(1);
      if (sid != null) {
        SubDetailPage.toSubDetailPage(int.parse(sid));
        return true;
      }

      // space.bilibili.com/{{mid}}/relation/{{type}}
      final mid = uriDigitRegExp.firstMatch(path)?.group(1);
      final type = RegExp(r'relation/([a-z]+)').firstMatch(path)?.group(1);
      if (mid != null) {
        toType(mid: mid, type: type);
        return true;
      }
      launchURL();
      return false;
    } else if (host == bilibili_search) {
      String? keyword = uri.queryParameters['keyword'];
      if (keyword != null) {
        PageUtils.toDupNamed(
          '/searchResult',
          parameters: {'keyword': keyword},
          off: off,
        );
        return true;
      }
      launchURL();
      return false;
    } else if (host == bilibili_music) {
      // music.bilibili.com/pc/music-detail?music_id=MA***
      // music.bilibili.com/h5-music-detail?music_id=MA***
      if (path.contains('music-detail')) {
        final musicId = uri.queryParameters['music_id'];
        if (musicId != null && musicId.startsWith('MA')) {
          PageUtils.toDupNamed(
            '/musicDetail',
            parameters: {'musicId': musicId},
          );
          return true;
        }
      }
      launchURL();
      return false;
    }

    final pathSegments = uri.pathSegments;
    if (pathSegments.isEmpty) {
      launchURL();
      return false;
    }
    final first = pathSegments.first;
    final areaIndex = const ['mobile', 'h5', 'v'].contains(first) ? 1 : 0;
    final area = pathSegments.elementAtOrNull(areaIndex);
    // if (kDebugMode) debugPrint('area: $area');
    switch (area) {
      case 'note' || 'note-app':
        String? id = uri.queryParameters['cvid'];
        if (id != null) {
          PageUtils.toDupNamed(
            '/articlePage',
            parameters: {
              'id': id,
              'type': 'read',
            },
            off: off,
          );
          return true;
        }
        launchURL();
        return false;
      case 'dynamic' || 'opus':
        bool hasMatch = _onPushDynDetail(uri, off);
        if (!hasMatch) {
          launchURL();
        }
        return hasMatch;
      case 'playlist':
        // http://m.bilibili.com/playlist/pl12345678?bvid=BVxxxxxxxx&page_type=4
        String? mediaId = RegExp(
          r'/pl(\d+)',
          caseSensitive: false,
        ).firstMatch(path)?.group(1);
        String? bvid =
            _validBvid(queryParameters['bvid']) ??
            _validBvid(IdUtils.bvRegex.firstMatch(path)?.group(0));
        if (bvid != null) {
          if (mediaId != null) {
            final result = await SearchHttp.pageWithDimension(
              bvid: bvid,
              account: account,
              part: parseIntOrNull(queryParameters['p']),
            );
            if (!current()) return true;
            if (result is Error) {
              result.toast();
              return true;
            }
            final res = result.dataOrNull;
            final cid = res?.cid;
            if (cid == null || cid <= 0) {
              SmartDialog.showToast('视频暂无可播放内容');
            } else {
              PageUtils.toVideoPage(
                bvid: bvid,
                cid: cid,
                progress: _videoProgress(queryParameters),
                off: off,
                dimension: res!.dimension,
                // title: res.title,
                extraArguments: {
                  'sourceType': SourceType.playlist,
                  'favTitle': '播放列表',
                  'mediaId': mediaId,
                  'desc': true,
                  'isContinuePlaying': true,
                },
              );
            }
          } else {
            videoPush(
              null,
              bvid,
              off: off,
              progress: _videoProgress(queryParameters),
              part: queryParameters['p'],
            );
          }
          return true;
        }
        launchURL();
        return false;
      case 'bangumi':
        // www.bilibili.com/bangumi/play/ep{eid}?start_progress={offset}&thumb_up_dm_id={dmid}
        // if (kDebugMode) debugPrint('番剧');
        bool hasMatch = PageUtils.viewPgcFromUri(
          path,
          progress: _videoProgress(queryParameters),
          off: off,
        );
        if (hasMatch) {
          return true;
        }
        launchURL();
        return false;
      case 'video':
        final segments = pathSegments.skip(areaIndex + 1).toList();
        final id = segments.firstOrNull ?? '';
        final suffix = segments.elementAtOrNull(1);
        final legacyPart = suffix == null
            ? null
            : _legacyVideoPart.firstMatch(suffix)?.group(1);
        final (:aid, :bvid) = _videoId(id);
        if ((aid != null || bvid != null) &&
            segments.length <= 2 &&
            (suffix == null ||
                suffix.isEmpty ||
                legacyPart != null ||
                suffix == 'index.html')) {
          final part = queryParameters['p'] ?? legacyPart;
          if (_positiveId(queryParameters['comment_root_id'])
              case final root?) {
            VideoReplyReplyPanel.toReply(
              oid: aid ?? IdUtils.bv2av(bvid!),
              rootId: root,
              rpIdStr: queryParameters['comment_secondary_id'],
              type: 1,
              uri: _videoWithoutComment(uri),
            );
            return true;
          }
          videoPush(
            aid,
            bvid,
            off: off,
            progress: _videoProgress(queryParameters),
            part: part,
          );
          return true;
        }
        launchURL();
        return false;
      case 'read':
        if (path.contains('readlist')) {
          String? id = RegExp(
            r'/rl(\d+)',
            caseSensitive: false,
          ).firstMatch(path)?.group(1);
          if (id != null) {
            PageUtils.toDupNamed(
              '/articleList',
              parameters: {'id': id},
              off: off,
            );
            return true;
          }
          launchURL();
          return false;
        }
        // if (kDebugMode) debugPrint('专栏');
        String? id = RegExp(
          r'cv(\d+)',
          caseSensitive: false,
        ).firstMatch(path)?.group(1);
        if (id != null) {
          PageUtils.toDupNamed(
            '/articlePage',
            parameters: {
              'id': id,
              'type': 'read',
            },
            off: off,
          );
          return true;
        }
        launchURL();
        return false;
      case 'space':
        // if (kDebugMode) debugPrint('个人空间');
        String? mid = uriDigitRegExp.firstMatch(path)?.group(1);
        if (mid != null) {
          PageUtils.toDupNamed(
            '/member?mid=$mid',
            off: off,
          );
          return true;
        }
        launchURL();
        return false;
      case 'medialist':
        String? mediaId = RegExp(r'/ml(\d+)').firstMatch(path)?.group(1);
        if (mediaId != null) {
          if (_pushQueryVideo(queryParameters, embedded: false, off: off)) {
            return true;
          }
          PageUtils.toDupNamed(
            '/favDetail',
            parameters: {
              'mediaId': mediaId,
              'heroTag': makeHeroTag(mediaId),
            },
            off: off,
          );
          return true;
        }
        launchURL();
        return false;
      case 'topic' || 'topic-detail':
        String? id = uri.queryParameters['topic_id'];
        if (id != null) {
          PageUtils.toDupNamed(
            '/dynTopic',
            parameters: {'id': id},
            off: off,
          );
          return true;
        }
        launchURL();
        return false;
      case 'comment':
        // https://www.bilibili.com/h5/comment/sub?oid=123456&pageType=1&root=87654321
        final oid = _positiveId(queryParameters['oid']);
        final root = _positiveId(queryParameters['root']);
        final pageType = _positiveId(queryParameters['pageType']);
        if (oid != null && root != null && pageType != null) {
          VideoReplyReplyPanel.toReply(
            oid: oid,
            rootId: root,
            rpIdStr: queryParameters['comment_secondary_id'],
            type: pageType,
            uri: _commentSource(pageType, oid, queryParameters['enterUri']),
          );
          return true;
        }
        launchURL();
        return false;
      case 'match' || 'game':
        if (path.contains('match/data/detail') ||
            path.contains('match/singledata')) {
          String? cid = uriDigitRegExp.firstMatch(path)?.group(1);
          if (cid != null) {
            PageUtils.toDupNamed(
              '/matchInfo',
              parameters: {'cid': cid},
              off: off,
            );
            return true;
          }
        }
        launchURL();
        return false;
      case 'cheese':
        // https://www.bilibili.com/cheese/play/ss123456
        bool hasMatch = PageUtils.viewPgcFromUri(
          path,
          isPgc: false,
          progress: _videoProgress(queryParameters),
          off: off,
        );
        if (hasMatch) {
          return true;
        }
        launchURL();
        return false;
      case 'audio':
        // https://www.bilibili.com/audio/au123456
        String? oid = RegExp(
          r'/au(\d+)',
          caseSensitive: false,
        ).firstMatch(path)?.group(1);
        if (oid != null) {
          AudioPage.toAudioPage(
            itemType: 3,
            oid: int.parse(oid),
            from: AudioPlaylistSource.audioCard,
          );
          return true;
        }
        launchURL();
        return false;
      case 'bubble':
        // https://www.bilibili.com/bubble/home/1
        final id = uriDigitRegExp.firstMatch(path)?.group(1);
        if (id != null) {
          Get.toNamed('/bubble', arguments: {'id': id});
          return true;
        }
        launchURL();
        return false;
      default:
        final (:aid, :bvid) = _videoId(area ?? '');
        final suffix = pathSegments.skip(areaIndex + 1);
        if ((aid != null || bvid != null) &&
            (suffix.isEmpty || (suffix.length == 1 && suffix.first.isEmpty))) {
          videoPush(
            aid,
            bvid,
            off: off,
            progress: _videoProgress(queryParameters),
            part: queryParameters['p'],
          );
          return true;
        }
        launchURL();
        return false;
    }
  }

  static Uri _withShareParameters(Uri target, Uri source) {
    if (!_isBilibiliWebLink(target) &&
        !(_isNativeLink(target) && target.host == 'video')) {
      return target;
    }
    final parameters = {
      for (final entry in source.queryParameters.entries)
        if (_videoShareParameters.contains(entry.key)) entry.key: entry.value,
    };
    return parameters.isEmpty
        ? target
        : target.replace(
            queryParameters: {...target.queryParametersAll, ...parameters},
          );
  }

  static Uri? _commentSource(int type, int oid, String? enterUri) {
    final target = Uri.tryParse(enterUri ?? '');
    if (target != null &&
        (_isNativeLink(target) || _isBilibiliWebLink(target))) {
      return target;
    }
    return switch (type) {
      1 => Uri(scheme: 'bilibili', host: 'video', path: '$oid'),
      12 => Uri(scheme: 'bilibili', host: 'article', path: '$oid'),
      11 || 16 || 17 => Uri(
        scheme: 'bilibili',
        host: 'following',
        path: 'detail/$oid',
      ),
      _ => null,
    };
  }

  static bool _pushQueryVideo(
    Map<String, String> query, {
    required bool embedded,
    required bool off,
  }) {
    final progress = _videoProgress(query);
    final epId = embedded ? _positiveId(query['episodeId']) : null;
    if (epId != null) {
      PageUtils.viewPgc(epId: epId, progress: progress, off: off);
      return true;
    }

    final bvid = _validBvid(query['bvid']);
    final aid = bvid == null
        ? _positiveId(query[embedded ? 'aid' : 'oid'], max: IdUtils.MAX_AID)
        : null;
    if (aid != null || bvid != null) {
      final cid = embedded ? _positiveId(query['cid']) : null;
      if (cid != null) {
        PageUtils.toVideoPage(
          aid: aid,
          bvid: bvid,
          cid: cid,
          progress: progress,
          off: off,
        );
      } else {
        videoPush(aid, bvid, off: off, progress: progress, part: query['p']);
      }
      return true;
    }

    final seasonId = embedded ? _positiveId(query['seasonId']) : null;
    if (seasonId == null) return false;
    PageUtils.viewPgc(seasonId: seasonId, progress: progress, off: off);
    return true;
  }

  static bool _onPushDynDetail(Uri uri, bool off) {
    String? id = uriDigitRegExp.firstMatch(uri.path)?.group(1);
    bool isRid = uri.queryParameters['type'] == '2';
    if (id != null) {
      PageUtils.pushDynFromId(
        id: isRid ? null : id,
        rid: isRid ? id : null,
        off: off,
      );
      return true;
    }
    return false;
  }

  static void _toWebview(
    String url,
    bool off,
    Map? parameters,
  ) {
    PageUtils.toDupNamed(
      '/webview',
      parameters: {
        'url': url,
        ...?parameters,
      },
      off: off,
    );
  }

  // 投稿跳转
  static Future<void> videoPush(
    int? aid,
    String? bvid, {
    bool showDialog = true,
    bool off = false,
    int? progress, // milliseconds
    String? part,
  }) async {
    final request = NavigationRequest();
    final account = Accounts.heartbeat;
    final mainAccount = Accounts.main;
    bool current() =>
        request.isCurrent &&
        identical(account, Accounts.heartbeat) &&
        identical(mainAccount, Accounts.main);
    try {
      aid ??= IdUtils.bv2av(bvid!);
      bvid ??= IdUtils.av2bv(aid);
      if (showDialog) {
        request.showLoading();
      }
      final result = await SearchHttp.pageWithDimension(
        bvid: bvid,
        aid: aid,
        account: account,
        part: parseIntOrNull(part),
      );
      if (!current()) return;
      if (result is Error) {
        result.toast();
        return;
      }
      final res = result.dataOrNull;
      final cid = res?.cid;
      if (cid == null || cid <= 0) {
        SmartDialog.showToast('视频暂无可播放内容');
        return;
      }
      PageUtils.toVideoPage(
        aid: aid,
        bvid: bvid,
        cid: cid,
        progress: progress,
        off: off,
        dimension: res!.dimension,
        // title: res.title,
      );
    } catch (error, stackTrace) {
      logger.w('获取链接视频失败', error: error.runtimeType, stackTrace: stackTrace);
      if (current()) SmartDialog.showToast('视频获取失败，请重试');
    } finally {
      await request.close();
    }
  }
}
