import 'package:pili_aurora_next/features/media_catalog/domain/video_id.dart';
import 'package:pili_aurora_next/features/search/domain/result.dart';
import 'package:pili_aurora_next/features/search/domain/search_expression.dart';

/// Uses the fields already returned by video search. Equal matches keep their
/// server order, and each page is ranked independently.
final class VideoSearchRelevance {
  VideoSearchRelevance(String keyword)
    : expression = SearchExpression(keyword),
      _direct =
          int.tryParse(keyword.trim()) != null ||
          IdUtils.avRegexExact.hasMatch(keyword.trim()) ||
          IdUtils.bvRegexExact.hasMatch(keyword.trim());

  static final _fullWidth = RegExp(r'[\uFF01-\uFF5E]');
  static final _han = RegExp(r'\p{Script=Han}+', unicode: true);
  static final _hanSpaces = RegExp(
    r'(?<=\p{Script=Han}) (?=\p{Script=Han})',
    unicode: true,
  );
  static final _word = RegExp(
    r'[\p{L}\p{N}]+(?:\.[0-9]+)*[+#]*',
    unicode: true,
  );

  final SearchExpression expression;
  final bool _direct;
  late final _terms = _direct
      ? const <String>[]
      : _words(expression.keyword)
            .split(' ')
            .where((word) => word.isNotEmpty)
            .toList();
  bool get enabled => _terms.isNotEmpty;
  late final _phrase = _terms.join(' ').replaceAll(_hanSpaces, '');
  late final _distinctTerms = _terms
      .map(_bounded)
      .toSet()
      .toList(growable: false);
  late final _boundedTerms = _distinctTerms
      .where((term) => term.startsWith(' '))
      .toList(growable: false);
  late final _hanPairs = {
    for (final term in _terms.where(_han.hasMatch))
      ..._adjacentPairs(term.runes.toList(growable: false)),
  };

  static Iterable<String> _adjacentPairs(List<int> characters) sync* {
    for (var i = 1; i < characters.length; i++) {
      yield String.fromCharCodes([characters[i - 1], characters[i]]);
    }
  }

  static String _words(String value) {
    final folded = value
        .replaceAllMapped(
          _fullWidth,
          (match) => String.fromCharCode(match[0]!.codeUnitAt(0) - 0xfee0),
        )
        .toLowerCase();
    final separated = folded.replaceAllMapped(_han, (match) => ' ${match[0]} ');
    return _word.allMatches(separated).map((match) => match[0]!).join(' ');
  }

  static String _matchText(String value) =>
      ' ${_words(value).replaceAll(_hanSpaces, '')} ';

  static String _bounded(String value) {
    final trimmed = value.trim();
    final firstHan = _han.matchAsPrefix(trimmed) != null;
    final lastHan = _han.allMatches(trimmed).lastOrNull?.end == trimmed.length;
    return '${firstHan ? '' : ' '}$trimmed${lastHan ? '' : ' '}';
  }

  late final _boundedPhrase = _bounded(_phrase);
  late final _requiredPhrases = expression.phrases.map(_pattern).toList();
  late final _excludedPhrases = expression.excluded.map(_pattern).toList();

  static String _pattern(String text) => _bounded(_matchText(text));

  bool _matchesAll(String text) => _distinctTerms.every(text.contains);

  bool _matchesRules(String text) =>
      _requiredPhrases.every(text.contains) &&
      !_excludedPhrases.any(text.contains);

  Iterable<SearchVideoItemModel> order(
    List<SearchVideoItemModel> videos, {
    required bool titleOnly,
    required bool rank,
  }) {
    if (!enabled || (!titleOnly && !rank && !expression.hasRules)) {
      return videos;
    }
    if (!rank) {
      return videos.where((video) {
        final title = _matchText(video.title);
        return _matchesRules(title) && (!titleOnly || _matchesAll(title));
      });
    }
    final fullMatch = List.generate(4, (_) => <SearchVideoItemModel>[]);
    final partialMatch = List.generate(
      _distinctTerms.length + 1,
      (_) => <SearchVideoItemModel>[],
    );
    for (final video in videos) {
      final title = _matchText(video.title);
      if (!_matchesRules(title)) continue;
      final titleMatches = _distinctTerms.where(title.contains).length;
      final allInTitle = titleMatches == _distinctTerms.length;
      if (titleOnly && !allInTitle) continue;
      final bucket = switch (title) {
        _ when allInTitle && title.trim() == _phrase => 0,
        _ when allInTitle && title.contains(_boundedPhrase) => 1,
        _ when allInTitle => 2,
        _
            when _matchesAll(_matchText(video.tag ?? '')) ||
                _matchesAll(_matchText(video.desc ?? '')) =>
          3,
        _ => null,
      };
      if (bucket != null) {
        fullMatch[bucket].add(video);
      } else {
        final coverage = switch (titleMatches) {
          0 => _hanPairs.where(title.contains).take(2).length == 2 ? 1 : 0,
          > 1 when _boundedTerms.any(title.contains) => titleMatches,
          _ => 1,
        };
        partialMatch[coverage].add(video);
      }
    }
    return fullMatch
        .followedBy(partialMatch.reversed)
        .expand((bucket) => bucket);
  }
}
