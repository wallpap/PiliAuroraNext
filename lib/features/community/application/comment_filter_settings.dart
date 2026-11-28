import 'package:pili_aurora_next/features/community/domain/comment_filter.dart';
import 'package:pili_aurora_next/services/settings/settings_values.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';

abstract final class CommentFilterSettings {
  static ({
    String usernameKeywords,
    String usernamePattern,
    String contentKeywords,
    String contentPattern,
  })?
  _previous;
  static late CommentFilterRules _rules;

  static String get keywords => SettingsValues.general.readOr(
    SettingBoxKey.banWordForReply,
    '',
  );

  static CommentFilterRules readRules() {
    const values = SettingsValues.general;
    final input = (
      usernameKeywords: values.readOr(
        SettingBoxKey.commentUsernameKeywords,
        '',
      ),
      usernamePattern: values.readOr(SettingBoxKey.commentUsernamePattern, ''),
      contentKeywords: values.readOr(SettingBoxKey.commentContentKeywords, ''),
      contentPattern: keywords,
    );
    if (_previous != input) {
      _rules = CommentFilterRules(
        usernameKeywords: input.usernameKeywords,
        usernamePattern: input.usernamePattern,
        contentKeywords: input.contentKeywords,
        contentPattern: input.contentPattern,
      );
      _previous = input;
    }
    return _rules;
  }

  static Future<bool> appendKeyword(String expected, String addition) async {
    if (keywords != expected) return false;
    final pattern = expected + addition;
    RegExp(pattern, caseSensitive: false);
    await SettingsValues.general.save(SettingBoxKey.banWordForReply, pattern);
    return true;
  }
}
