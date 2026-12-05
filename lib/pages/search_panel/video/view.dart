import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pili_aurora_next/common/skeleton/video_card_h.dart';
import 'package:pili_aurora_next/common/widgets/sliver/sliver_floating_header.dart';
import 'package:pili_aurora_next/common/widgets/video_card/video_card_h.dart';
import 'package:pili_aurora_next/features/search/domain/filters/video_search_type.dart';
import 'package:pili_aurora_next/features/search/domain/result.dart';
import 'package:pili_aurora_next/pages/search/widgets/search_text.dart';
import 'package:pili_aurora_next/pages/search_panel/video/controller.dart';
import 'package:pili_aurora_next/pages/search_panel/view.dart';
import 'package:pili_aurora_next/common/layout/grid.dart';
import 'package:material_ui/material_ui.dart';

class SearchVideoPanel extends CommonSearchPanel {
  const SearchVideoPanel({
    super.key,
    required super.keyword,
    required super.tag,
    required super.searchType,
    super.toTop,
    super.onCount,
  });

  @override
  ConsumerState<SearchVideoPanel> createState() => _SearchVideoPanelState();
}

class _SearchVideoPanelState
    extends
        CommonSearchPanelState<
          SearchVideoPanel,
          SearchVideoData,
          SearchVideoItemModel
        >
    with GridMixin, SearchVideoPanelMixin<SearchVideoPanel> {
  @override
  late final SearchVideoController controller = SearchVideoController(
    keyword: widget.keyword,
    searchType: widget.searchType,
    tag: widget.tag,
  );
}

mixin SearchVideoPanelMixin<S extends SearchVideoPanel>
    on
        CommonSearchPanelState<S, SearchVideoData, SearchVideoItemModel>,
        GridMixin {
  @override
  SearchVideoController get controller;

  @override
  Widget buildHeader() {
    final expression = controller.relevance.expression;
    return SliverFloatingHeaderWidget(
      backgroundColor: colorScheme.surface,
      child: Padding(
        padding: const .fromLTRB(12, 0, 12, 4),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _buildSortBar(),
            if (expression.hasRules)
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  spacing: 6,
                  children: [
                    for (final phrase in expression.phrases)
                      _queryCondition('包含「$phrase」'),
                    for (final term in expression.excluded)
                      _queryCondition('排除「$term」'),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildSortBar() => Row(
    children: [
      Expanded(
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Wrap(
            children: [
              for (final e in ArchiveFilterType.values)
                Builder(
                  builder: (_) => SearchText(
                    fontSize: 13,
                    text: e.desc,
                    bgColor: Colors.transparent,
                    textColor: controller.selectedType == e
                        ? colorScheme.primary
                        : colorScheme.outline,
                    onTap: (_) {
                      if (controller.selectedType == e) return;
                      controller
                        ..order = e == .totalrank ? '' : e.name
                        ..selectedType = e
                        ..onSortSearch(getBack: false);
                    },
                  ),
                ),
            ],
          ),
        ),
      ),
      if (controller.relevance.enabled) ...[
        const VerticalDivider(indent: 7, endIndent: 8),
        Semantics(
          selected: controller.titleOnly,
          child: SearchText(
            text: '仅匹配标题',
            fontSize: 13,
            bgColor: controller.titleOnly
                ? colorScheme.secondaryContainer
                : Colors.transparent,
            onTap: (_) => controller
              ..titleOnly = !controller.titleOnly
              ..onSortSearch(getBack: false),
          ),
        ),
        const SizedBox(width: 3),
      ],
      SizedBox(
        width: 32,
        height: 32,
        child: IconButton(
          tooltip: '筛选',
          style: const ButtonStyle(
            padding: WidgetStatePropertyAll(EdgeInsets.zero),
          ),
          onPressed: () => controller.onShowFilterDialog(context),
          icon: Icon(
            Icons.filter_list_outlined,
            size: 18,
            color: colorScheme.primary,
          ),
        ),
      ),
    ],
  );

  Widget _queryCondition(String text) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
    child: Text(
      text,
      style: TextStyle(fontSize: 12, color: colorScheme.onSurfaceVariant),
    ),
  );

  @override
  Widget buildList(List<SearchVideoItemModel> list) {
    final pending = controller.results?.pendingItems;
    late final movedIndexes = Map<SearchVideoItemModel, int>.identity()
      ..addEntries(list.indexed.map((entry) => MapEntry(entry.$2, entry.$1)));

    int? findIndex(Key key) {
      if (key is! _SearchVideoKey) return null;
      final previous = key.index;
      return previous < list.length && identical(list[previous], key.value)
          ? previous
          : movedIndexes[key.value];
    }

    return SliverGrid.builder(
      gridDelegate: gridDelegate,
      findChildIndexCallback: findIndex,
      itemBuilder: (context, index) {
        final item = list[index];
        final key = _SearchVideoKey(item, index);
        return pending?.contains(item) == true
            ? VideoCardHSkeleton(key: key)
            : VideoCardH(
                key: key,
                videoItem: item,
                onRemove: () => removeItem(item),
              );
      },
      itemCount: list.length,
    );
  }

  @override
  Widget get buildLoading => gridSkeleton;
}

class _SearchVideoKey extends ObjectKey {
  const _SearchVideoKey(super.value, this.index);

  final int index;
}
