import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pili_aurora_next/common/widgets/button/icon_button.dart';
import 'package:pili_aurora_next/common/widgets/image/network_img_layer.dart';
import 'package:pili_aurora_next/common/widgets/loading_widget/loading_widget.dart';
import 'package:pili_aurora_next/common/widgets/scaffold/simple_scaffold.dart';
import 'package:pili_aurora_next/common/widgets/scroll_physics.dart'
    show tabBarView;
import 'package:pili_aurora_next/common/widgets/image/image_type.dart';
import 'package:pili_aurora_next/features/content_discovery/application/live_area_preferences.dart';
import 'package:pili_aurora_next/features/content_discovery/domain/live_area.dart';
import 'package:pili_aurora_next/pages/live_area_detail/view.dart';
import 'package:pili_aurora_next/pages/search/widgets/search_text.dart';
import 'package:pili_aurora_next/features/account/application/account_providers.dart';
import 'package:get/route_manager.dart';
import 'package:material_design_icons_flutter/material_design_icons_flutter.dart';
import 'package:material_ui/material_ui.dart';

class LiveAreaPage extends ConsumerStatefulWidget {
  const LiveAreaPage({super.key});
  @override
  ConsumerState<LiveAreaPage> createState() => _LiveAreaPageState();
}

enum _DraftPhase { editing, saving }

class _LiveAreaDraft {
  _LiveAreaDraft(this.source, this.items, this.phase);
  _LiveAreaDraft.edit(LiveAreaPreferences data)
    : this(data.source, [...data.items], _DraftPhase.editing);

  final Object source;
  final List<AreaItem> items;
  final _DraftPhase phase;
}

class _LiveAreaPageState extends ConsumerState<LiveAreaPage> {
  _LiveAreaDraft? _draft;

  _LiveAreaDraft? _draftFor(LiveAreaPreferences? data) =>
      identical(_draft?.source, data?.source) ? _draft : null;

  Future<void> _edit(LiveAreaPreferences data) async {
    final draft = _draftFor(data);
    if (draft == null) {
      setState(() => _draft = _LiveAreaDraft.edit(data));
      return;
    }
    if (draft.phase == _DraftPhase.saving) return;
    final account = ref.read(mainAccountProvider);
    final saving = _LiveAreaDraft(
      draft.source,
      draft.items,
      _DraftPhase.saving,
    );
    setState(() => _draft = saving);
    final result = await ref
        .read(liveAreaPreferencesProvider.notifier)
        .save(data.source, saving.items);
    if (!mounted || !identical(_draft, saving)) return;
    if (!identical(ref.read(mainAccountProvider), account)) {
      return;
    }
    setState(() {
      _draft = result.isSuccess
          ? null
          : _LiveAreaDraft(saving.source, saving.items, _DraftPhase.editing);
    });
    if (!result.isSuccess) result.toast();
  }

  void _toggle(AreaItem item) {
    final draft = _draft;
    if (draft == null || draft.phase != _DraftPhase.editing || item.id == 0) {
      return;
    }
    setState(() {
      if (!draft.items.remove(item)) draft.items.add(item);
    });
  }

  bool _canReorder(LiveAreaPreferences data) {
    if (data.saving) return false;
    final current = ref.read(liveAreaPreferencesProvider);
    return !current.isLoading &&
        !current.hasError &&
        identical(current.value?.source, data.source);
  }

  void _startReorder(LiveAreaPreferences data) {
    if (_draftFor(data) != null || !_canReorder(data)) return;
    setState(() => _draft = _LiveAreaDraft.edit(data));
  }

  void _reorder(LiveAreaPreferences data, AreaItem item, AreaItem target) {
    final draft = _draftFor(data);
    if (draft == null || draft.phase != _DraftPhase.editing) return;
    if (!_canReorder(data)) return;
    final items = draft.items;
    final from = items.indexOf(item);
    final to = items.indexOf(target);
    if (from < 0 || to < 0 || from == to) return;
    setState(() => items.insert(to, items.removeAt(from)));
  }

  void _open(AreaItem item) => Get.to(
    LiveAreaDetailPage(
      areaId: item.id,
      parentAreaId: item.parentId,
      parentName: item.parentName ?? '',
    ),
  );
  @override
  Widget build(BuildContext context) {
    final account = ref.watch(mainAccountProvider);
    final areas = ref.watch(liveAreasProvider);
    final prefs = account.isLogin
        ? ref.watch(liveAreaPreferencesProvider)
        : null;
    final data = prefs != null && !prefs.isLoading && !prefs.hasError
        ? prefs.value
        : null;
    final draft = _draftFor(data);
    final editing = draft != null;
    final saving = draft?.phase == _DraftPhase.saving;
    final items = draft?.items ?? data?.items ?? const <AreaItem>[];
    final padding = MediaQuery.viewPaddingOf(context);
    final theme = Theme.of(context);
    return SimpleScaffold(
      appBar: AppBar(
        title: const Text('全部标签'),
        actions: [
          if (data != null)
            TextButton(
              onPressed: saving || data.saving ? null : () => _edit(data),
              child: Text(
                saving
                    ? '保存中'
                    : editing
                    ? '完成'
                    : '编辑',
              ),
            ),
        ],
      ),
      body: Padding(
        padding: EdgeInsets.only(left: padding.left, right: padding.right),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (prefs?.hasError == true)
              TextButton(
                onPressed: () => ref.invalidate(liveAreaPreferencesProvider),
                child: const Text('常用标签加载失败，重试'),
              ),
            if (data != null)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('我的常用标签  点击进入标签'),
                    const SizedBox(height: 8),
                    if (items.isNotEmpty)
                      Wrap(
                        spacing: 12,
                        runSpacing: 8,
                        children: [
                          for (final item in items)
                            _SortableAreaTag(
                              key: ValueKey((data.source, item)),
                              item: item,
                              source: data.source,
                              enabled: !saving && !data.saving,
                              onDragStarted: () => _startReorder(data),
                              onDrop: (dragged) =>
                                  _reorder(data, dragged, item),
                              highlight: theme.colorScheme.primary,
                              child: Stack(
                                clipBehavior: Clip.none,
                                children: [
                                  DecoratedBox(
                                    decoration: BoxDecoration(
                                      border: Border.all(
                                        color: theme.colorScheme.outline,
                                      ),
                                      color: theme.colorScheme.surface,
                                      borderRadius: const BorderRadius.all(
                                        Radius.circular(4),
                                      ),
                                    ),
                                    child: SearchText(
                                      text: item.name ?? '',
                                      fontSize: 14,
                                      bgColor: Colors.transparent,
                                      padding: const .symmetric(
                                        horizontal: 12,
                                        vertical: 4,
                                      ),
                                      onTap: (_) =>
                                          editing ? _toggle(item) : _open(item),
                                    ),
                                  ),
                                  if (editing)
                                    Positioned(
                                      right: -4,
                                      top: -4,
                                      child: iconButton(
                                        size: 16,
                                        iconSize: 12,
                                        icon: const Icon(Icons.horizontal_rule),
                                        bgColor:
                                            theme.colorScheme.errorContainer,
                                        iconColor:
                                            theme.colorScheme.onErrorContainer,
                                        onPressed: () => _toggle(item),
                                      ),
                                    ),
                                ],
                              ),
                            ),
                        ],
                      ),
                    const SizedBox(height: 4),
                  ],
                ),
              ),
            Expanded(
              child: areas.when(
                skipLoadingOnRefresh: false,
                skipLoadingOnReload: false,
                loading: () => const SizedBox.shrink(),
                error: (error, _) => scrollErrorWidget(
                  errMsg: error.toString(),
                  onReload: () => ref.invalidate(liveAreasProvider),
                ),
                data: (list) => list.isEmpty
                    ? scrollErrorWidget(
                        onReload: () => ref.invalidate(liveAreasProvider),
                      )
                    : _AreaTabs(
                        areas: list,
                        bottom: padding.bottom,
                        itemBuilder: (item) => GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () => editing ? _toggle(item) : _open(item),
                          child: Stack(
                            alignment: Alignment.center,
                            clipBehavior: Clip.none,
                            children: [
                              Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  NetworkImgLayer(
                                    width: 45,
                                    height: 45,
                                    src: item.pic,
                                    type: ImageType.emote,
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    item.name ?? '',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontSize: 12),
                                  ),
                                ],
                              ),
                              if (editing && item.id != 0)
                                Positioned(
                                  top: 0,
                                  right: 16,
                                  child: iconButton(
                                    size: 17,
                                    iconSize: 13,
                                    icon: Icon(
                                      items.contains(item)
                                          ? MdiIcons.check
                                          : MdiIcons.plus,
                                    ),
                                    bgColor:
                                        theme.colorScheme.secondaryContainer,
                                    iconColor:
                                        theme.colorScheme.onSecondaryContainer,
                                    onPressed: () => _toggle(item),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

typedef _TagDrag = ({Object source, AreaItem item});

class _SortableAreaTag extends StatelessWidget {
  const _SortableAreaTag({
    super.key,
    required this.item,
    required this.source,
    required this.enabled,
    required this.onDragStarted,
    required this.onDrop,
    required this.highlight,
    required this.child,
  });

  final AreaItem item;
  final Object source;
  final bool enabled;
  final VoidCallback onDragStarted;
  final ValueChanged<AreaItem> onDrop;
  final Color highlight;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final draggable = Draggable<_TagDrag>(
      data: (source: source, item: item),
      maxSimultaneousDrags: enabled ? 1 : 0,
      onDragStarted: onDragStarted,
      feedback: Material(color: Colors.transparent, child: child),
      childWhenDragging: Opacity(opacity: 0.25, child: child),
      child: child,
    );
    return DragTarget<_TagDrag>(
      onWillAcceptWithDetails: (details) =>
          enabled &&
          identical(details.data.source, source) &&
          details.data.item != item,
      onAcceptWithDetails: (details) => onDrop(details.data.item),
      builder: (context, candidates, rejected) => DecoratedBox(
        position: DecorationPosition.foreground,
        decoration: candidates.isEmpty
            ? const BoxDecoration()
            : BoxDecoration(
                border: Border.all(color: highlight, width: 2),
                borderRadius: BorderRadius.circular(4),
              ),
        child: draggable,
      ),
    );
  }
}

class _AreaTabs extends StatelessWidget {
  const _AreaTabs({
    required this.areas,
    required this.bottom,
    required this.itemBuilder,
  });
  final List<AreaList> areas;
  final double bottom;
  final Widget Function(AreaItem) itemBuilder;
  @override
  Widget build(BuildContext context) => DefaultTabController(
    length: areas.length,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        TabBar(
          isScrollable: true,
          tabAlignment: TabAlignment.start,
          tabs: [for (final area in areas) Tab(text: area.name)],
        ),
        Expanded(
          child: tabBarView(
            children: [
              for (final area in areas)
                GridView.builder(
                  padding: EdgeInsets.only(top: 12, bottom: bottom + 100),
                  gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                    maxCrossAxisExtent: 100,
                    mainAxisSpacing: 10,
                    crossAxisSpacing: 10,
                    mainAxisExtent: 80,
                  ),
                  itemCount: area.areaList.length,
                  itemBuilder: (_, index) => itemBuilder(area.areaList[index]),
                ),
            ],
          ),
        ),
      ],
    ),
  );
}
