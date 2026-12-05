/// Separates the video title rules from the keyword sent to the server.
final class SearchExpression {
  factory SearchExpression(String input) {
    final keyword = <String>[];
    final phrases = <String>[];
    final excluded = <String>[];
    for (final match in _token.allMatches(input)) {
      final token = match[1]!;
      final negative = token.startsWith('-') || token.startsWith('－');
      final value = negative ? token.substring(1) : token;
      final quoted =
          value.length > 2 &&
          (value.startsWith('"') && value.endsWith('"') ||
              value.startsWith('“') && value.endsWith('”'));
      final text = quoted ? value.substring(1, value.length - 1).trim() : value;
      if (negative &&
          (quoted ? _word.hasMatch(text) : _word.matchAsPrefix(text) != null)) {
        excluded.add(text);
      } else if (quoted && _word.hasMatch(text)) {
        phrases.add(text);
        keyword.add(text);
      } else {
        keyword.add(token);
      }
    }
    final positive = keyword.join(' ');
    if (!_word.hasMatch(positive) || (phrases.isEmpty && excluded.isEmpty)) {
      return SearchExpression._(input, const [], const []);
    }
    return SearchExpression._(
      positive,
      List.unmodifiable(phrases),
      List.unmodifiable(excluded),
    );
  }

  const SearchExpression._(this.keyword, this.phrases, this.excluded);

  static final _token = RegExp(
    r'(?:^|\s)([-－]?(?:"[^"\r\n]+"|“[^”\r\n]+”)(?=\s|$)|\S+)',
  );
  static final _word = RegExp(r'[\p{L}\p{N}]', unicode: true);

  final String keyword;
  final List<String> phrases;
  final List<String> excluded;

  bool get hasRules => phrases.isNotEmpty || excluded.isNotEmpty;
}
