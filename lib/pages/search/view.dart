import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pili_aurora_next/common/widgets/dialog/dialog.dart';
import 'package:pili_aurora_next/router/app_scheme.dart';
import 'package:pili_aurora_next/features/media_catalog/domain/video_id.dart';

import 'package:pili_aurora_next/common/widgets/dialog/export_import.dart';
import 'package:pili_aurora_next/common/widgets/disabled_icon.dart';
import 'package:pili_aurora_next/common/widgets/loading_widget/http_error.dart';
import 'package:pili_aurora_next/common/widgets/scaffold/simple_scaffold.dart';
import 'package:pili_aurora_next/common/widgets/sliver_wrap.dart';
import 'package:pili_aurora_next/common/widgets/view_insets_safe_area.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/features/search/domain/suggestions/search_rcmd/data.dart';
import 'package:pili_aurora_next/features/search/application/search_home.dart';
import 'package:pili_aurora_next/features/search/domain/filters/search_type.dart';
import 'package:pili_aurora_next/features/search/domain/search_expression.dart';
import 'package:pili_aurora_next/features/search/domain/suggest.dart';
import 'package:pili_aurora_next/pages/search/widgets/hot_keyword.dart';
import 'package:pili_aurora_next/pages/search/widgets/search_page_bar.dart';
import 'package:pili_aurora_next/pages/search/widgets/search_text.dart';
import 'package:pili_aurora_next/features/search/domain/highlighted_text.dart'
    show Em;
import 'package:pili_aurora_next/common/widgets/extensions/size_ext.dart';
import 'package:get/get.dart';
import 'package:material_ui/material_ui.dart';

class SearchPage extends ConsumerStatefulWidget {
  const SearchPage({super.key});

  @override
  ConsumerState<SearchPage> createState() => _SearchPageState();
}

class _SearchPageState extends ConsumerState<SearchPage> {
  final _tag = Object();
  final _controller = TextEditingController();
  final _focus = FocusNode();
  late final String? _hintText;
  int _initIndex = 0;
  bool _submitting = false;
  SearchNotifier get _search => ref.read(searchProvider(_tag).notifier);
  void _input(String value) => _search.input(value);

  void _clear() {
    _controller.clear();
    _input('');
    _focus.requestFocus();
  }

  Future<void> _submit() async {
    if (_submitting) return;
    final input = _controller.text;
    final text = (input.isEmpty ? _hintText ?? '' : input).trim();
    if (text.isEmpty) return;
    _submitting = true;
    try {
      final link = PiliScheme.parseSharedLink(text);
      if (link != null && await PiliScheme.routePush(link, selfHandle: true)) {
        return;
      }
      if (!mounted || _controller.text != input) return;
      if (input != text) _controller.text = text;
      _search.clearSuggestions();
      if (ref.read(recordSearchHistoryProvider)) {
        ref.read(searchHistoryProvider.notifier).add(text);
      }
      _focus.unfocus();
      final initialType = SearchType.values[_initIndex];
      final initialIndex =
          SearchExpression(text).hasRules &&
              initialType != SearchType.all &&
              initialType != SearchType.video
          ? SearchType.all.index
          : initialType.index;
      _initIndex = initialIndex;
      final result = await Get.toNamed(
        '/searchResult',
        parameters: {'keyword': text},
        arguments: {
          'initIndex': initialIndex,
          'fromSearch': true,
          'onIndexChanged': (int index) {
            _initIndex = index;
          },
        },
      );
      if (!mounted) return;
      _focus.requestFocus();
      if (result == true) _search.input(_controller.text, immediate: true);
    } finally {
      _submitting = false;
    }
  }

  void _clickKeyword(String keyword) {
    _controller.text = keyword;
    _submit();
  }

  Future<void> _clearHistory() async {
    final history = ref.read(searchHistoryProvider.notifier);
    final confirmed = await showConfirmDialog(
      context: context,
      title: const Text('确定清空搜索历史？'),
    );
    if (!confirmed || !context.mounted) return;
    history.clear();
  }

  void _showSearchHelp() {
    showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('视频搜索语法'),
        content: const Text(
          '用引号要求标题包含连续短语，例如 “编码教程”。\n\n'
          '在词前加减号可排除标题包含该词的视频，例如 AV1 -测评。\n\n'
          '两种写法可以一起用，例如 AV1 “编码教程” -测评。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('知道了'),
          ),
        ],
      ),
    );
  }

  late ThemeData theme;
  late bool isPortrait;
  late EdgeInsets padding;

  @override
  void initState() {
    super.initState();
    _hintText = Get.parameters['hintText'];
    _controller.text = Get.parameters['text'] ?? '';
    if (_controller.text.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _search.input(_controller.text, immediate: true);
      });
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    theme = Theme.of(context);
    padding = MediaQuery.viewPaddingOf(context);
    isPortrait = MediaQuery.sizeOf(context).isPortrait;
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(searchProvider(_tag));
    final history = ref.watch(searchHistoryProvider);
    final recordsHistory = ref.watch(recordSearchHistoryProvider);
    final options = readSearchOptions();
    return SimpleScaffold(
      appBar: _buildAppBar,
      body: Padding(
        padding: .only(left: padding.left, right: padding.right),
        child: ViewInsetsSafeArea(
          child: ValueListenableBuilder(
            valueListenable: _controller,
            builder: (context, input, _) {
              final text = input.text.trim();
              return CustomScrollView(
                key: ValueKey(text.isEmpty),
                slivers: [
                  if (text.isEmpty)
                    ..._buildDiscovery(
                      history: history,
                      recordsHistory: recordsHistory,
                      trending: options.trending ? state.trending : null,
                      recommendations: options.recommendations
                          ? state.recommend
                          : null,
                    )
                  else
                    _buildInputResults(
                      text,
                      history,
                      options.suggestions ? state.suggestions : const [],
                    ),
                  SliverPadding(padding: .only(bottom: padding.bottom)),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget get _buildAppBar => SearchPageBar(
    child: Row(
      children: [
        IconButton(
          tooltip: '搜索',
          onPressed: _submit,
          icon: const Icon(Icons.search, size: 20),
        ),
        Expanded(
          child: TextField(
            autofocus: true,
            focusNode: _focus,
            controller: _controller,
            style: theme.textTheme.titleMedium,
            textInputAction: TextInputAction.search,
            onChanged: _input,
            decoration: InputDecoration.collapsed(
              hintText: _hintText ?? '搜索',
            ),
            onSubmitted: (_) => _submit(),
          ),
        ),
        ValueListenableBuilder(
          valueListenable: _controller,
          builder: (_, input, button) =>
              IdUtils.digitOnlyRegExp.hasMatch(input.text)
              ? button!
              : const SizedBox.shrink(),
          child: IconButton(
            tooltip: 'UID搜索用户',
            icon: const Icon(Icons.person_outline, size: 20),
            onPressed: () => Get.toNamed('/member?mid=${_controller.text}'),
          ),
        ),
        ValueListenableBuilder(
          valueListenable: _controller,
          builder: (_, input, clear) => input.text.isNotEmpty
              ? clear!
              : IconButton(
                  tooltip: '视频搜索语法',
                  icon: const Icon(Icons.help_outline, size: 20),
                  onPressed: _showSearchHelp,
                ),
          child: IconButton(
            tooltip: '清空',
            icon: const Icon(Icons.clear, size: 20),
            onPressed: _clear,
          ),
        ),
      ],
    ),
  );

  List<Widget> _buildDiscovery({
    required List<String> history,
    required bool recordsHistory,
    LoadingState<SearchRcmdData>? trending,
    LoadingState<SearchRcmdData>? recommendations,
  }) {
    final hot = trending != null ? _buildHotSearch(trending) : null;
    final rcmd = recommendations != null
        ? _buildHotSearch(recommendations, isTrending: false)
        : null;
    final historySliver = _buildHistory(history, recordsHistory);
    if (isPortrait) return [historySliver, ?hot, ?rcmd];
    if (hot == null && rcmd == null) return [historySliver];
    return [
      SliverCrossAxisGroup(
        slivers: [
          historySliver,
          SliverMainAxisGroup(slivers: [?hot, ?rcmd]),
        ],
      ),
    ];
  }

  Widget _buildInputResults(
    String text,
    List<String> historyWords,
    List<SearchSuggestItem> remoteSuggestions,
  ) {
    final normalized = text.toLowerCase();
    final seen = {normalized};
    final history = historyWords
        .where((word) {
          final match = word.trim().toLowerCase();
          return match.contains(normalized) && seen.add(match);
        })
        .take(5)
        .toList();
    final suggestions = !SearchExpression(text).hasRules
        ? remoteSuggestions
              .where((item) => seen.add(item.term!.trim().toLowerCase()))
              .toList()
        : const [];
    final colors = theme.colorScheme;
    return SliverPadding(
      padding: const EdgeInsets.fromLTRB(12, 6, 12, 0),
      sliver: SliverList.list(
        children: [
          _suggestionRow(
            icon: Icons.search,
            title: Text(
              text,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
            onTap: _submit,
            submit: true,
          ),
          if (history.isNotEmpty || suggestions.isNotEmpty)
            const SizedBox(height: 4),
          for (final word in history)
            _suggestionRow(
              icon: Icons.history,
              title: Text(word, maxLines: 1, overflow: TextOverflow.ellipsis),
              onTap: () => _clickKeyword(word),
            ),
          for (final item in suggestions)
            _suggestionRow(
              icon: Icons.search,
              title: Text.rich(
                TextSpan(
                  children: [
                    for (final part in Em.regTitle(item.textRich))
                      TextSpan(
                        text: part.text,
                        style: part.isEm
                            ? TextStyle(
                                fontWeight: .w600,
                                color: colors.primary,
                              )
                            : null,
                      ),
                  ],
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              onTap: () => _clickKeyword(item.term!),
            ),
        ],
      ),
    );
  }

  Widget _suggestionRow({
    required IconData icon,
    required Widget title,
    required VoidCallback onTap,
    bool submit = false,
  }) {
    final colors = theme.colorScheme;
    return ListTile(
      minTileHeight: 48,
      minVerticalPadding: 8,
      minLeadingWidth: 20,
      horizontalTitleGap: 12,
      contentPadding: const EdgeInsets.symmetric(horizontal: 12),
      visualDensity: VisualDensity.standard,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      tileColor: submit ? colors.secondaryContainer : null,
      iconColor: submit ? colors.onSecondaryContainer : colors.onSurfaceVariant,
      textColor: submit ? colors.onSecondaryContainer : colors.onSurface,
      titleTextStyle: theme.textTheme.bodyLarge,
      leading: Icon(icon, size: 20),
      trailing: submit
          ? const Icon(Icons.arrow_forward_rounded, size: 18)
          : null,
      title: title,
      onTap: onTap,
    );
  }

  Widget _buildHotSearch(
    LoadingState<SearchRcmdData> results, {
    bool isTrending = true,
  }) {
    final text = Text(
      isTrending ? '大家都在搜' : '搜索发现',
      strutStyle: const StrutStyle(leading: 0, height: 1),
      style: theme.textTheme.titleMedium!.copyWith(
        height: 1,
        fontWeight: .bold,
      ),
    );
    final outline = theme.colorScheme.outline;
    final secondary = theme.colorScheme.secondary;
    final style = TextStyle(
      height: 1,
      fontSize: 13,
      color: outline,
    );
    return SliverPadding(
      padding: .fromLTRB(
        10,
        !isTrending && (isPortrait || readSearchOptions().trending) ? 4 : 25,
        4,
        25,
      ),
      sliver: SliverMainAxisGroup(
        slivers: [
          SliverPadding(
            padding: const .fromLTRB(6, 0, 6, 6),
            sliver: SliverToBoxAdapter(
              child: Row(
                mainAxisAlignment: .spaceBetween,
                children: [
                  isTrending
                      ? Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            text,
                            const SizedBox(width: 14),
                            TextButton(
                              style: const ButtonStyle(
                                visualDensity: .compact,
                                tapTargetSize: .shrinkWrap,
                                padding: WidgetStatePropertyAll(
                                  .symmetric(horizontal: 10),
                                ),
                              ),
                              onPressed: () => Get.toNamed('/searchTrending'),
                              child: Row(
                                children: [
                                  Text(
                                    '完整榜单',
                                    strutStyle: const StrutStyle(
                                      leading: 0,
                                      height: 1,
                                    ),
                                    style: style,
                                  ),
                                  Icon(
                                    size: 18,
                                    Icons.keyboard_arrow_right,
                                    color: outline,
                                  ),
                                ],
                              ),
                            ),
                          ],
                        )
                      : text,
                  TextButton.icon(
                    style: const ButtonStyle(
                      visualDensity: .compact,
                      tapTargetSize: .shrinkWrap,
                      padding: WidgetStatePropertyAll(
                        .symmetric(horizontal: 10),
                      ),
                    ),
                    onPressed: isTrending
                        ? _search.refreshTrending
                        : _search.refreshRecommend,
                    icon: Icon(
                      Icons.refresh_outlined,
                      size: 18,
                      color: secondary,
                    ),
                    label: Text(
                      '刷新',
                      strutStyle: const StrutStyle(leading: 0, height: 1),
                      style: TextStyle(height: 1, color: secondary),
                    ),
                  ),
                ],
              ),
            ),
          ),
          _buildHotKey(results, isTrending),
        ],
      ),
    );
  }

  late final mainAxisExtent = 16 + MediaQuery.textScalerOf(context).scale(14);
  Widget _buildHistory(List<String> list, bool recordsHistory) {
    final secondary = theme.colorScheme.secondary;
    return SliverPadding(
      padding: .fromLTRB(
        10,
        isPortrait ? 12 : 25,
        6,
        25,
      ),
      sliver: SliverMainAxisGroup(
        slivers: [
          SliverPadding(
            padding: const .fromLTRB(6, 0, 6, 6),
            sliver: SliverToBoxAdapter(
              child: Row(
                children: [
                  Text(
                    '搜索历史',
                    strutStyle: const StrutStyle(leading: 0, height: 1),
                    style: theme.textTheme.titleMedium!.copyWith(
                      height: 1,
                      fontWeight: .bold,
                    ),
                  ),
                  const SizedBox(width: 12),
                  _recordButton(recordsHistory),
                  _exportBtn,
                  const Spacer(),
                  if (list.isNotEmpty)
                    TextButton.icon(
                      style: const ButtonStyle(
                        visualDensity: .compact,
                        tapTargetSize: .shrinkWrap,
                        padding: WidgetStatePropertyAll(
                          .symmetric(horizontal: 10),
                        ),
                      ),
                      onPressed: _clearHistory,
                      icon: Icon(
                        Icons.clear_all_outlined,
                        size: 18,
                        color: secondary,
                      ),
                      label: Text(
                        '清空',
                        style: TextStyle(height: 1, color: secondary),
                      ),
                    ),
                ],
              ),
            ),
          ),
          SliverFixedWrap(
            mainAxisExtent: mainAxisExtent,
            spacing: 8,
            runSpacing: 8,
            delegate: SliverChildBuilderDelegate(
              addAutomaticKeepAlives: false,
              addRepaintBoundaries: false,
              childCount: list.length,
              (context, index) => SearchText(
                text: list[index],
                onTap: _clickKeyword,
                onLongPress: ref.read(searchHistoryProvider.notifier).remove,
                height: 1,
                maxLines: 1,
                fontSize: 14,
                overflow: .ellipsis,
                padding: const .fromLTRB(11, 8, 11, 0),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _recordButton(bool enable) => IconButton(
    iconSize: 22,
    tooltip: enable ? '记录搜索' : '无痕搜索',
    icon: DisabledIcon(
      disable: !enable,
      child: Icon(
        Icons.history,
        color: theme.colorScheme.onSurfaceVariant.withValues(alpha: 0.8),
      ),
    ),
    style: const ButtonStyle(
      visualDensity: .comfortable,
      tapTargetSize: .shrinkWrap,
      padding: WidgetStatePropertyAll(.zero),
    ),
    onPressed: () {
      ref.read(recordSearchHistoryProvider.notifier).set(!enable);
    },
  );

  Widget get _exportBtn => IconButton(
    iconSize: 22,
    tooltip: '导入/导出历史记录',
    icon: Icon(
      Icons.import_export_outlined,
      color: theme.colorScheme.onSurfaceVariant.withValues(alpha: 0.8),
    ),
    style: const ButtonStyle(
      visualDensity: .comfortable,
      tapTargetSize: .shrinkWrap,
      padding: WidgetStatePropertyAll(.zero),
    ),
    onPressed: () {
      final history = ref.read(searchHistoryProvider.notifier);
      final words = ref.read(searchHistoryProvider);
      showImportExportDialog<List>(
        context,
        title: '历史记录',
        localFileName: () => 'search',
        onExport: () => jsonEncode(words),
        onImport: (json) => history.replace(List<String>.from(json)),
      );
    },
  );

  Widget _buildHotKey(
    LoadingState<SearchRcmdData> loadingState,
    bool isTrending,
  ) {
    return switch (loadingState) {
      Success(:final response) when (response.list?.isNotEmpty ?? false) =>
        SliverHotKeyword(
          hotSearchList: response.list!,
          onClick: _clickKeyword,
        ),
      Error(:final errMsg) => HttpError(
        safeArea: false,
        errMsg: errMsg,
        onReload: isTrending
            ? _search.refreshTrending
            : _search.refreshRecommend,
      ),
      _ => const SliverToBoxAdapter(),
    };
  }
}
