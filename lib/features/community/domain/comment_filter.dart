import 'dart:convert';

import 'package:fixnum/fixnum.dart';
import 'package:pili_aurora_next/core/text/keyword_pattern.dart';
import 'package:pili_aurora_next/features/community/domain/comment.dart';

final class CommentFilterRules {
  CommentFilterRules({
    required String usernameKeywords,
    required String usernamePattern,
    required String contentKeywords,
    required String contentPattern,
  }) : _usernameKeywords = _compileKeywords(usernameKeywords),
       _usernamePattern = KeywordPattern().resolve(usernamePattern),
       _contentKeywords = _compileKeywords(contentKeywords),
       _contentPattern = KeywordPattern().resolve(contentPattern);

  final RegExp? _usernameKeywords;
  final RegExp? _usernamePattern;
  final RegExp? _contentKeywords;
  final RegExp? _contentPattern;

  static RegExp? _compileKeywords(String input) {
    final keywords = <String>{
      for (final line in const LineSplitter().convert(input))
        if (line.trim().isNotEmpty) RegExp.escape(line.trim()),
    };
    return keywords.isEmpty
        ? null
        : RegExp(keywords.join('|'), caseSensitive: false);
  }

  bool matches(CommentReply reply) {
    final username = reply.member.name;
    final message = reply.content.message;
    return (username.isNotEmpty &&
            (_usernameKeywords?.hasMatch(username) == true ||
                _usernamePattern?.hasMatch(username) == true)) ||
        _contentKeywords?.hasMatch(message) == true ||
        _contentPattern?.hasMatch(message) == true;
  }
}

List<CommentReply> filterReplies(
  List<CommentReply> replies,
  bool Function(CommentReply) isBlocked,
) {
  List<CommentReply>? filtered;
  for (var index = 0; index < replies.length; index++) {
    final reply = replies[index];
    if (isBlocked(reply)) {
      filtered ??= replies.sublist(0, index);
      continue;
    }
    final children = filterReplies(reply.replies, isBlocked);
    if (!identical(children, reply.replies)) {
      (filtered ??= replies.sublist(
        0,
        index,
      )).add(reply.copy(replies: children));
    } else {
      filtered?.add(reply);
    }
  }
  return filtered ?? replies;
}

/// 仅扫描本页及保留评论的预览，不读取设置、不查询用户资料。
void filterRepliesByLevel(
  List<CommentReply> replies,
  int minimumLevel,
  Int64? upMid,
) {
  if (minimumLevel <= 0) return;
  replies.removeWhere((reply) {
    final level = reply.authorLevel;
    if (level != null &&
        level >= 0 &&
        level < minimumLevel &&
        !reply.replyControl.upReply &&
        (upMid == Int64.ZERO || reply.mid != upMid)) {
      return true;
    }
    filterRepliesByLevel(reply.replies, minimumLevel, upMid);
    return false;
  });
}
