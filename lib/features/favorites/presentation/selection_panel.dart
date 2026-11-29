import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:get/route_manager.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/loading_widget/loading_widget.dart';
import 'package:pili_aurora_next/features/favorites/application/favorite_library.dart';
import 'package:pili_aurora_next/features/favorites/domain/folder_attributes.dart';

/// 播放器只提供固定目标、归属判断和确认回调，收藏草稿归面板持有。
class FavoriteSelectionPanel extends ConsumerStatefulWidget {
  const FavoriteSelectionPanel({
    super.key,
    required this.target,
    required this.isCurrent,
    required this.onSaved,
    this.scrollController,
  });
  final FavoriteTarget target;
  final bool Function() isCurrent;
  final ValueChanged<bool> onSaved;
  final ScrollController? scrollController;
  @override
  ConsumerState<FavoriteSelectionPanel> createState() =>
      _FavoriteSelectionPanelState();
}

class _FavoriteSelectionPanelState
    extends ConsumerState<FavoriteSelectionPanel> {
  final _owner = Object();
  FavoriteMembership? _source;
  final _selected = <int>{};
  bool _saving = false;
  String? _error;
  MembershipQuery get _query => (owner: _owner, target: widget.target);
  Future<void> _save(FavoriteMembership data) async {
    final library = ref.read(favoriteLibraryProvider);
    if (_saving) return;
    final value = ref.read(favoriteMembershipProvider(_query));
    if (!widget.isCurrent() ||
        value.isLoading ||
        value.hasError ||
        !identical(value.value, data) ||
        !library.ownsMembership(data)) {
      setState(() => _error = '视频或账号已更新，请重新打开');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final result = await library.select(data, _selected);
    if (!mounted) return;
    setState(() {
      _saving = false;
      if (!result.isSuccess) _error = '$result';
    });
    if (ModalRoute.of(context)?.isCurrent != true ||
        !widget.isCurrent() ||
        !library.owns(data.account)) {
      return;
    }
    if (result.isSuccess) {
      widget.onSaved(result.data);
      Navigator.of(context).pop();
    }
  }

  void _accept(FavoriteMembership data) {
    if (identical(_source, data)) return;
    final previous = _source;
    final added = previous == null
        ? <int>{}
        : _selected.difference(previous.selected);
    final removed = previous == null
        ? <int>{}
        : previous.selected.difference(_selected);
    final keepDraft =
        previous != null &&
        identical(previous.account, data.account) &&
        previous.target == data.target;
    _selected
      ..clear()
      ..addAll(data.selected);
    if (keepDraft) {
      _selected
        ..addAll(added)
        ..removeAll(removed);
    }
    _selected.removeWhere(
      (id) => !data.folders.any((folder) => folder.id == id),
    );
    _source = data;
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context).colorScheme;
    final provider = favoriteMembershipProvider(_query);
    final value = ref.watch(provider);
    final data = !value.isLoading && !value.hasError ? value.value : null;
    if (data != null) _accept(data);
    return Column(
      children: [
        AppBar(
          automaticallyImplyLeading: false,
          backgroundColor: Colors.transparent,
          title: const Text('添加到收藏夹'),
          leading: IconButton(
            tooltip: '关闭',
            onPressed: _saving ? null : () => Navigator.of(context).pop(),
            icon: const Icon(Icons.close_outlined),
          ),
          actions: [
            TextButton.icon(
              onPressed: _saving || data == null
                  ? null
                  : () async {
                      final library = ref.read(favoriteLibraryProvider);
                      final created = await Get.toNamed('/createFav');
                      if (!mounted ||
                          !widget.isCurrent() ||
                          !library.owns(data.account)) {
                        return;
                      }
                      if (created is FavFolderInfo) {
                        setState(() => _selected.add(created.id));
                      }
                    },
              icon: Icon(Icons.add, color: theme.primary),
              label: const Text('新建收藏夹'),
              style: const ButtonStyle(
                visualDensity: .compact,
                padding: WidgetStatePropertyAll(
                  .symmetric(horizontal: 18, vertical: 14),
                ),
              ),
            ),
            const SizedBox(width: 16),
          ],
        ),
        Expanded(
          child: value.isLoading
              ? m3eLoading
              : value.hasError
              ? scrollErrorWidget(
                  errMsg: '${value.error}',
                  controller: widget.scrollController,
                  onReload: () => ref.invalidate(provider),
                )
              : data == null || data.folders.isEmpty
              ? const Center(child: Text('暂无收藏夹，请先创建'))
              : ListView.builder(
                  controller: widget.scrollController,
                  itemCount: data.folders.length,
                  itemBuilder: (context, index) {
                    final folder = data.folders[index];
                    final checked = _selected.contains(folder.id);
                    final full =
                        !data.selected.contains(folder.id) &&
                        FolderAttributes.isFavFolderFull(
                          folder.attr,
                          folder.mediaCount,
                        );
                    final count =
                        folder.mediaCount +
                        (checked ? 1 : 0) -
                        (data.selected.contains(folder.id) ? 1 : 0);
                    final canToggle = !_saving && (!full || checked);
                    void toggle() => setState(() {
                      if (!_selected.add(folder.id)) {
                        _selected.remove(folder.id);
                      }
                    });
                    return Material(
                      type: .transparency,
                      child: ListTile(
                        onTap: canToggle ? toggle : null,
                        dense: true,
                        leading: FolderAttributes.isPublicFav(folder.attr)
                            ? const Icon(Icons.folder_outlined)
                            : const Icon(Icons.lock_outline),
                        minLeadingWidth: 0,
                        title: Text(folder.title),
                        subtitle: Text(
                          '$count个内容${full ? '(已满)' : ''} · ${FolderAttributes.isPublicFavText(folder.attr)}',
                        ),
                        trailing: Transform.scale(
                          scale: 0.9,
                          child: Checkbox(
                            value: checked,
                            onChanged: canToggle ? (_) => toggle() : null,
                          ),
                        ),
                      ),
                    );
                  },
                ),
        ),
        if (_error != null) Text(_error!),
        Divider(height: 1, color: theme.outline.withValues(alpha: 0.1)),
        Padding(
          padding: .only(
            left: 20,
            right: 20,
            top: 12,
            bottom: MediaQuery.viewPaddingOf(context).bottom + 12,
          ),
          child: Row(
            spacing: 25,
            mainAxisAlignment: .end,
            children: [
              FilledButton.tonal(
                onPressed: _saving ? null : () => Navigator.of(context).pop(),
                style: FilledButton.styleFrom(
                  visualDensity: .compact,
                  foregroundColor: theme.outline,
                  backgroundColor: theme.onInverseSurface,
                ),
                child: const Text('取消'),
              ),
              FilledButton.tonal(
                onPressed: _saving || data == null ? null : () => _save(data),
                style: const ButtonStyle(visualDensity: .compact),
                child: Text(_saving ? '提交中' : '完成'),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
