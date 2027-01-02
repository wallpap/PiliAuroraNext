import 'package:pili_aurora_next/common/constants.dart';
import 'package:pili_aurora_next/features/media_catalog/domain/bilibili_toy.dart';

class DescV2 {
  String? rawText;
  int? type;
  int? bizId;

  final Map<String, BilibiliToy> toys;

  DescV2({this.rawText, this.type, this.bizId, this.toys = const {}});

  static List<DescV2>? parseList(Object? parts, Object? text) {
    if (parts is List && parts.isNotEmpty) {
      return [for (final part in parts) DescV2.fromJson(part)];
    }
    if (text is! String || text.isEmpty) return null;
    return [DescV2(rawText: text, type: 1, toys: _toys(text, null))];
  }

  factory DescV2.fromJson(Map<String, dynamic> json) => DescV2(
    rawText: json['raw_text'] as String?,
    type: json['type'] as int?,
    bizId: json['biz_id'] as int?,
    toys: json['type'] == 1
        ? _toys(json['raw_text'] as String?, json['rich_link'])
        : const {},
  );

  static Map<String, BilibiliToy> _toys(String? text, Object? links) {
    if (text == null || (links is! Map && !text.contains('/toy/'))) {
      return const {};
    }
    final result = <String, BilibiliToy>{};
    for (final match in Constants.urlRegex.allMatches(text)) {
      final url = match[0]!;
      final info = links is Map ? links[url] : null;
      final toy = info is Map
          ? BilibiliToy.parse(info['uri'], title: info['title'])
          : null;
      if ((toy ?? BilibiliToy.parse(url)) case final work?) {
        result[url] = work;
      }
    }
    return result;
  }
}
