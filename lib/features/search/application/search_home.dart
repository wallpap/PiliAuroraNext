import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pili_aurora_next/features/search/data/search_local_store.dart';
import 'package:pili_aurora_next/features/search/data/search_repository.dart';
import 'package:pili_aurora_next/features/search/domain/search_expression.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/features/search/domain/suggest.dart';
import 'package:pili_aurora_next/features/search/domain/suggestions/search_rcmd/data.dart';
import 'package:pili_aurora_next/features/search/domain/suggestions/search_trending/data.dart';
import 'package:pili_aurora_next/features/account/application/account_providers.dart';

const _local = SearchLocalStore();

SearchOptions readSearchOptions() => _local.readOptions();

final searchHistoryProvider = NotifierProvider<SearchHistory, List<String>>(
  SearchHistory.new,
);

class SearchHistory extends Notifier<List<String>> {
  @override
  List<String> build() => List.unmodifiable(_local.readHistory());
  void replace(List<String> words) {
    state = List.unmodifiable(words);
    unawaited(_local.saveHistory(state));
  }

  void add(String word) =>
      replace([word, ...state.where((item) => item != word)]);
  void remove(String word) =>
      replace(state.where((item) => item != word).toList());
  void clear() {
    state = const [];
    unawaited(_local.clearHistory());
  }
}

final recordSearchHistoryProvider = NotifierProvider<RecordSearchHistory, bool>(
  RecordSearchHistory.new,
);

class RecordSearchHistory extends Notifier<bool> {
  @override
  bool build() {
    final subscription = _local.watchRecordsHistory().listen(
      (value) => state = value,
    );
    ref.onDispose(subscription.cancel);
    return _local.recordsHistory;
  }

  void set(bool value) {
    state = value;
    unawaited(_local.setRecordsHistory(value));
  }
}

class SearchState {
  const SearchState({
    this.suggestions = const [],
    required this.trending,
    required this.recommend,
  });
  final List<SearchSuggestItem> suggestions;
  final LoadingState<SearchTrendingData> trending;
  final LoadingState<SearchRcmdData> recommend;
  SearchState copyWith({
    List<SearchSuggestItem>? suggestions,
    LoadingState<SearchTrendingData>? trending,
    LoadingState<SearchRcmdData>? recommend,
  }) => SearchState(
    suggestions: suggestions ?? this.suggestions,
    trending: trending ?? this.trending,
    recommend: recommend ?? this.recommend,
  );
}

final searchProvider =
    NotifierProvider.family<SearchNotifier, SearchState, Object>(
      SearchNotifier.new,
      isAutoDispose: true,
    );

class SearchNotifier extends Notifier<SearchState> {
  SearchNotifier(this.key);
  final Object key;
  Timer? _timer;
  int _suggestVersion = 0, _trendingVersion = 0, _recommendVersion = 0;
  bool _alive = true;
  @override
  SearchState build() {
    ref.watch(recommendAccountProvider);
    _alive = true;
    ref.onDispose(() {
      _alive = false;
      ++_suggestVersion;
      ++_trendingVersion;
      ++_recommendVersion;
      _timer?.cancel();
    });
    final options = readSearchOptions();
    if (options.trending) unawaited(refreshTrending());
    if (options.recommendations) unawaited(refreshRecommend());
    return SearchState(
      trending: LoadingState.loading(),
      recommend: LoadingState.loading(),
    );
  }

  void input(String text, {bool immediate = false}) {
    final version = ++_suggestVersion;
    _timer?.cancel();
    _hideSuggestions();
    final term = text.trim();
    if (!readSearchOptions().suggestions ||
        term.isEmpty ||
        SearchExpression(term).hasRules) {
      return;
    }
    if (immediate) {
      unawaited(_suggest(term, version));
    } else {
      _timer = Timer(
        const Duration(milliseconds: 200),
        () => _suggest(term, version),
      );
    }
  }

  void clearSuggestions() {
    ++_suggestVersion;
    _timer?.cancel();
    _hideSuggestions();
  }

  void _hideSuggestions() {
    if (state.suggestions.isNotEmpty) {
      state = state.copyWith(suggestions: const []);
    }
  }

  Future<void> _suggest(String text, int version) async {
    final account = ref.read(recommendAccountProvider);
    try {
      final result = await const SearchRepository().suggest(account, text);
      if (!_alive ||
          version != _suggestVersion ||
          !identical(account, ref.read(recommendAccountProvider))) {
        return;
      }
      if (result case Success(:final response)) {
        final seen = {text.toLowerCase()};
        state = state.copyWith(
          suggestions: List.unmodifiable([
            for (final item in response.tag ?? const <SearchSuggestItem>[])
              if (item.term case final term?
                  when term.trim().isNotEmpty &&
                      seen.add(term.trim().toLowerCase()))
                item,
          ]),
        );
      }
    } catch (_) {
      // 联想失败时仍可提交当前输入。
    }
  }

  Future<void> refreshTrending() async {
    final version = ++_trendingVersion;
    final account = ref.read(recommendAccountProvider);
    LoadingState<SearchTrendingData> result;
    try {
      result = await const SearchRepository().trending(limit: 10);
    } catch (error, stackTrace) {
      result = Error.fromException(error, stackTrace);
    }
    if (_alive &&
        version == _trendingVersion &&
        identical(account, ref.read(recommendAccountProvider))) {
      state = state.copyWith(trending: result);
    }
  }

  Future<void> refreshRecommend() async {
    final version = ++_recommendVersion;
    final account = ref.read(recommendAccountProvider);
    LoadingState<SearchRcmdData> result;
    try {
      result = await const SearchRepository().recommendations();
    } catch (error, stackTrace) {
      result = Error.fromException(error, stackTrace);
    }
    if (_alive &&
        version == _recommendVersion &&
        identical(account, ref.read(recommendAccountProvider))) {
      state = state.copyWith(recommend: result);
    }
  }
}
