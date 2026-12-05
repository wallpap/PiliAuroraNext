import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pili_aurora_next/common/skeleton/video_card_h.dart';
import 'package:pili_aurora_next/common/widgets/app_popup_menu_item.dart';
import 'package:pili_aurora_next/common/widgets/sliver/sliver_floating_header.dart';
import 'package:pili_aurora_next/common/widgets/video_card/video_card_h.dart';
import 'package:pili_aurora_next/features/search/domain/filters/video_search_type.dart';
import 'package:pili_aurora_next/features/search/domain/result.dart';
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
        padding: const .fromLTRB(12, 0, 12, 6),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _buildSortBar(),
            if (expression.hasRules)
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.only(top: 2, bottom: 2),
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

  Widget _buildSortBar() => OverflowBar(
    alignment: MainAxisAlignment.spaceBetween,
    spacing: 8,
    children: [
      PopupMenuButton<ArchiveFilterType>(
        tooltip: '排序',
        position: PopupMenuPosition.under,
        onSelected: (order) {
          if (controller.selectedType == order) return;
          controller
            ..order = order == .totalrank ? '' : order.name
            ..selectedType = order
            ..onSortSearch(getBack: false);
        },
        itemBuilder: (_) => [
          for (final order in ArchiveFilterType.values)
            AppPopupMenuItem(
              value: order,
              selected: controller.selectedType == order,
              child: Text(order.desc),
            ),
        ],
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              spacing: 4,
              children: [
                Flexible(
                  child: Text(
                    controller.selectedType.desc,
                    style:
                        Theme.of(
                              context,
                            ).textTheme.labelLarge
                            ?.copyWith(color: colorScheme.primary),
                  ),
                ),
                Icon(
                  Icons.arrow_drop_down,
                  size: 20,
                  color: colorScheme.primary,
                ),
              ],
            ),
          ),
        ),
      ),
      Wrap(
        spacing: 4,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          if (controller.relevance.enabled)
            FilterChip(
              label: const Text('仅匹配标题'),
              selected: controller.titleOnly,
              side: BorderSide(color: colorScheme.outlineVariant),
              onSelected: (enabled) => controller
                ..titleOnly = enabled
                ..onSortSearch(getBack: false),
            ),
          IconButton(
            tooltip: '筛选',
            onPressed: () => controller.onShowFilterDialog(context),
            icon: Icon(
              Icons.filter_list_outlined,
              size: 20,
              color: colorScheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    ],
  );

  Widget _queryCondition(String text) => DecoratedBox(
    decoration: BoxDecoration(
      color: colorScheme.surfaceContainer,
      borderRadius: BorderRadius.circular(8),
    ),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      child: Text(
        text,
        style: Theme.of(
          context,
        ).textTheme.bodySmall?.copyWith(color: colorScheme.onSurfaceVariant),
      ),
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
