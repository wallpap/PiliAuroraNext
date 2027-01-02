import 'dart:math';

import 'package:pili_aurora_next/common/widgets/app_menu_theme.dart';
import 'package:pili_aurora_next/features/search/domain/filters/video_search_type.dart';
import 'package:pili_aurora_next/features/search/domain/result.dart';
import 'package:pili_aurora_next/features/search/domain/video_search_relevance.dart';
import 'package:pili_aurora_next/pages/search/widgets/search_text.dart';
import 'package:pili_aurora_next/pages/search_panel/filter_controller.dart';
import 'package:pili_aurora_next/features/search/application/search_results.dart';
import 'package:pili_aurora_next/router/app_scheme.dart';
import 'package:pili_aurora_next/core/time/date_format.dart';
import 'package:pili_aurora_next/common/widgets/extensions/context_ext.dart';
import 'package:pili_aurora_next/features/media_catalog/domain/video_id.dart';
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:material_ui/material_ui.dart';

mixin SearchVideoMixin on SearchVideoController {
  late bool _hasJump2Video = false;

  @override
  void onInit() {
    super.onInit();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!isClosed) _jump2Video();
    });
  }

  @override
  void onResults(SearchResultsState data) {
    if (!_hasJump2Video) {
      _hasJump2Video = true;
      final aid = int.tryParse(keyword);
      if (aid != null && data.firstAid == aid) {
        PiliScheme.videoPush(aid, null, showDialog: false);
      }
    }
  }

  void _jump2Video() {
    if (IdUtils.avRegexExact.hasMatch(keyword)) {
      _hasJump2Video = true;
      PiliScheme.videoPush(
        int.parse(keyword.substring(2)),
        null,
        showDialog: false,
      );
    } else if (IdUtils.bvRegexExact.hasMatch(keyword)) {
      _hasJump2Video = true;
      PiliScheme.videoPush(null, keyword, showDialog: false);
    }
  }
}

class SearchVideoController
    extends SearchPanelController<SearchVideoData, SearchVideoItemModel> {
  SearchVideoController({
    required super.keyword,
    required super.searchType,
    required super.tag,
  });

  @override
  void onInit() {
    super.onInit();
    videoDurationType = .all;
    videoZoneType = .all;
    _resetPubDates(DateTime.now());
  }

  ArchiveFilterType selectedType = ArchiveFilterType.totalrank;
  late final relevance = VideoSearchRelevance(keyword);
  bool titleOnly = false;

  @override
  Map<String, dynamic> get filters => {
    ...super.filters,
    if (titleOnly) 'titleOnly': true,
  };

  VideoPubTimeType? pubTimeType = VideoPubTimeType.all;
  late DateTime pubBeginDate;
  late DateTime pubEndDate;
  bool customPubBeginDate = false;
  bool customPubEndDate = false;

  static final _firstDate = DateTime(2009, 6, 26);

  void _resetPubDates(DateTime now) {
    customPubBeginDate = false;
    customPubEndDate = false;
    pubBeginDate = DateTime(now.year, now.month);
    pubEndDate = DateUtils.dateOnly(now);
  }

  void selectPubDate(DateTime date, {required bool isStart}) {
    if (isStart) {
      customPubBeginDate = true;
      pubBeginDate = date;
    } else {
      customPubEndDate = true;
      pubEndDate = date;
      if (!customPubBeginDate || date.isBefore(pubBeginDate)) {
        customPubBeginDate = false;
        pubBeginDate = _firstDate;
      }
    }
    pubTimeType = null;
    pubBegin = DateUtils.dateOnly(pubBeginDate).millisecondsSinceEpoch ~/ 1000;
    pubEnd =
        DateTime(
          pubEndDate.year,
          pubEndDate.month,
          pubEndDate.day,
          23,
          59,
          59,
        ).millisecondsSinceEpoch ~/
        1000;
  }

  void onShowFilterDialog(BuildContext context) {
    showModalBottomSheet(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      constraints: BoxConstraints(
        maxWidth: min(640, context.mediaQueryShortestSide),
      ),
      builder: (context) => StatefulBuilder(
        builder: (context, setState) {
          final theme = Theme.of(context);
          Widget dateWidget([bool isFirst = true]) {
            final enable =
                pubTimeType == null &&
                (isFirst ? customPubBeginDate : customPubEndDate);
            return SearchText(
              borderRadius: const .all(.circular(AppMenuTheme.itemRadius)),
              text: DateFormatUtils.longFormat.format(
                isFirst ? pubBeginDate : pubEndDate,
              ),
              textAlign: TextAlign.center,
              onTap: (text) {
                showDatePicker(
                  context: context,
                  initialDate: isFirst ? pubBeginDate : pubEndDate,
                  firstDate: _firstDate,
                  lastDate: isFirst ? pubEndDate : DateTime.now(),
                ).then((selectedDate) {
                  if (!isClosed && context.mounted && selectedDate != null) {
                    selectPubDate(selectedDate, isStart: isFirst);
                    SmartDialog.dismiss();
                    setState(() {});
                    onSortSearch(getBack: false);
                  }
                });
              },
              bgColor: enable
                  ? theme.colorScheme.secondaryContainer
                  : theme.colorScheme.outline.withValues(alpha: 0.1),
              textColor: enable
                  ? theme.colorScheme.onSecondaryContainer
                  : theme.colorScheme.outline.withValues(alpha: 0.8),
            );
          }

          return SingleChildScrollView(
            padding: EdgeInsets.only(
              top: 20,
              left: 16,
              right: 16,
              bottom: 100 + MediaQuery.viewPaddingOf(context).bottom,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const SizedBox(height: 10),
                const Text('发布时间', style: TextStyle(fontSize: 16)),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: VideoPubTimeType.values.map(
                    (e) {
                      final isCurr = e == pubTimeType;
                      return SearchText(
                        text: e.label,
                        borderRadius: const .all(
                          .circular(AppMenuTheme.itemRadius),
                        ),
                        onTap: (text) {
                          pubTimeType = e;
                          final now = DateTime.now();
                          _resetPubDates(now);
                          if (e == VideoPubTimeType.all) {
                            pubBegin = null;
                            pubEnd = null;
                          } else {
                            pubBegin =
                                DateTime(
                                  now.year,
                                  now.month,
                                  now.day -
                                      (e == VideoPubTimeType.day
                                          ? 0
                                          : e == VideoPubTimeType.week
                                          ? 6
                                          : 179),
                                  0,
                                  0,
                                  0,
                                ).millisecondsSinceEpoch ~/
                                1000;
                            pubEnd =
                                DateTime(
                                  now.year,
                                  now.month,
                                  now.day,
                                  23,
                                  59,
                                  59,
                                ).millisecondsSinceEpoch ~/
                                1000;
                          }
                          onSortSearch();
                        },
                        bgColor: isCurr
                            ? theme.colorScheme.secondaryContainer
                            : null,
                        textColor: isCurr
                            ? theme.colorScheme.onSecondaryContainer
                            : null,
                      );
                    },
                  ).toList(),
                ),
                const SizedBox(height: 8),
                Row(
                  spacing: 8,
                  children: [
                    Expanded(child: dateWidget()),
                    const Text('至', style: TextStyle(fontSize: 13)),
                    Expanded(child: dateWidget(false)),
                  ],
                ),
                const SizedBox(height: 20),
                const Text('内容时长', style: TextStyle(fontSize: 16)),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: VideoDurationType.values.map(
                    (e) {
                      final isCurr = e == videoDurationType;
                      return SearchText(
                        text: e.label,
                        borderRadius: const .all(
                          .circular(AppMenuTheme.itemRadius),
                        ),
                        onTap: (_) {
                          videoDurationType = e;
                          onSortSearch(label: e.label);
                        },
                        bgColor: isCurr
                            ? theme.colorScheme.secondaryContainer
                            : null,
                        textColor: isCurr
                            ? theme.colorScheme.onSecondaryContainer
                            : null,
                      );
                    },
                  ).toList(),
                ),
                const SizedBox(height: 20),
                const Text('内容分区', style: TextStyle(fontSize: 16)),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: VideoZoneType.values.map(
                    (e) {
                      final isCurr = e == videoZoneType;
                      return SearchText(
                        text: e.label,
                        borderRadius: const .all(
                          .circular(AppMenuTheme.itemRadius),
                        ),
                        onTap: (_) {
                          videoZoneType = e;
                          onSortSearch(label: e.label);
                        },
                        bgColor: isCurr
                            ? theme.colorScheme.secondaryContainer
                            : null,
                        textColor: isCurr
                            ? theme.colorScheme.onSecondaryContainer
                            : null,
                      );
                    },
                  ).toList(),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}
