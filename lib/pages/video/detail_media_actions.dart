part of 'controller.dart';

extension _VideoDetailMediaActions on VideoDetailController {
  void _openAudioPage() {
    int? id;
    int? extraId;
    var from = AudioPlaylistSource.archive;
    if (isPlayAll) {
      id = args['mediaId'];
      extraId = sourceType.extraId;
      from = sourceType.playlistSource!;
    } else if (isUgc) {
      id = _ugcIntro?.videoDetail.value.ugcSeason?.id;
      if (id != null) {
        extraId = 8;
        from = AudioPlaylistSource.mediaList;
      }
    }
    final video = bvid;
    final part = cid.value;
    AudioPage.toAudioPage(
      itemType: 1,
      id: id,
      oid: aid,
      subId: [cid.value],
      from: from,
      initialVolume: _autoPlay.value ? volume : null,
      onPosition: _autoPlay.value
          ? (position) {
              if (!isClosed && bvid == video && cid.value == part) {
                playedTime = position;
              }
            }
          : null,
      start: playedTime,
      audioUrl: audioUrl,
      extraId: extraId,
    );
  }

  Future<void> _showDownloadPanel(BuildContext context) async {
    VideoDetailData? videoDetail;
    List<ugc.BaseEpisodeItem>? episodes;
    UgcIntroController? ugcIntroController;
    PgcInfoModel? pgcItem;
    if (isUgc) {
      try {
        ugcIntroController = _ugcIntro;
        videoDetail = ugcIntroController?.videoDetail.value;
        if (videoDetail?.ugcSeason?.sections case final sections?) {
          episodes = <ugc.BaseEpisodeItem>[];
          for (final i in sections) {
            if (i.episodes case final e?) {
              episodes.addAll(e);
            }
          }
        } else {
          episodes = videoDetail?.pages;
        }
      } catch (e, s) {
        logger.w('download ugc failed', error: e, stackTrace: s);
      }
    } else {
      try {
        pgcItem = _pgcIntro?.pgcItem;
        episodes = pgcItem?.episodes;
      } catch (e, s) {
        logger.w('download pgc failed', error: e, stackTrace: s);
      }
    }
    if (episodes != null && episodes.isNotEmpty) {
      final downloadService = ProviderScope.containerOf(
        context,
        listen: false,
      ).read(downloadServiceProvider);
      final initialization = await downloadService.waitForInitialization;
      if (!context.mounted) {
        return;
      }
      if (!initialization.isSuccess) {
        initialization.toast();
        return;
      }
      final Set<int> cidSet = downloadService.downloadList
          .followedBy(downloadService.waitDownloadQueue)
          .map((e) => e.cid)
          .toSet();
      final index = episodes.indexWhere(
        (e) => e.cid == (seasonCid ?? cid.value),
      );

      showModalBottomSheet(
        context: context,
        useSafeArea: true,
        isScrollControlled: true,
        constraints: BoxConstraints(
          maxWidth: min(640, context.mediaQueryShortestSide),
        ),
        builder: (context) {
          final maxChildSize =
              PlatformUtils.isMobile && !context.mediaQuerySize.isPortrait
              ? 1.0
              : 0.7;
          return DraggableScrollableSheet(
            snap: true,
            expand: false,
            minChildSize: 0,
            snapSizes: [maxChildSize],
            maxChildSize: maxChildSize,
            initialChildSize: maxChildSize,
            builder: (context, scrollController) => DownloadPanel(
              index: index,
              videoDetail: videoDetail,
              pgcItem: pgcItem,
              episodes: episodes!,
              scrollController: scrollController,
              videoDetailController: this,
              ugcIntroController: isUgc ? ugcIntroController : null,
              cidSet: cidSet,
            ),
          );
        },
      );
    }
  }

  Future<void> _openCast() async {
    if (_casting || isClosed) return;
    _casting = true;
    final request = NavigationRequest();
    final requestCid = cid.value;
    final requestBvid = bvid;
    final requestAid = aid;
    final requestEpId = epId;
    final accountOwner = AccountScope.captureVideo();
    final account = accountOwner.account;
    bool current() =>
        !isClosed &&
        request.isCurrent &&
        cid.value == requestCid &&
        bvid == requestBvid &&
        aid == requestAid &&
        epId == requestEpId &&
        accountOwner.isCurrent;
    try {
      request.showLoading('投屏地址获取中');
      final res = await loadCastUrl(
        account: account,
        cid: requestCid,
        aid: requestAid,
        episodeId: requestEpId,
        quality: currentVideoQa.value?.code,
      );
      if (!current()) return;
      if (res case Success(response: final url)) {
        if (url == null) {
          SmartDialog.showToast('不支持投屏');
          return;
        }
        final title = isUgc
            ? _ugcIntro?.videoDetail.value.title
            : _pgcIntro?.videoDetail.value.title;
        Get.toNamed('/dlna', parameters: {'url': url, 'title': ?title});
      } else {
        res.toast();
      }
    } catch (error, stackTrace) {
      logger.w('获取投屏地址失败', error: error.runtimeType, stackTrace: stackTrace);
      if (current()) SmartDialog.showToast('投屏地址获取失败，请重试');
    } finally {
      await request.close();
      _casting = false;
    }
  }
}
