import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/features/media_catalog/domain/bilibili_toy.dart';
import 'package:pili_aurora_next/features/playback/domain/video_detail/data.dart';

void main() {
  test('Toy 只接受站内宿主页和明确的作品路径', () {
    for (final link in [
      'http://m.bilibili.com/toy/Mixed-Case_1',
      '//www.bilibili.com/toy/Mixed-Case_1',
      'bilibili://toy/Mixed-Case_1',
    ]) {
      expect(
        BilibiliToy.parse(link)?.uri.toString(),
        'https://www.bilibili.com/toy/Mixed-Case_1',
      );
    }
    for (final invalid in [
      'https://www.bilibili.com.evil.test/toy/foo',
      'https://user@www.bilibili.com/toy/foo',
      'https://www.bilibili.com:8080/toy/foo',
      'https://www.bilibilitoy.com/toy/foo/index.html',
      'https://www.bilibili.com/toy/',
      'https://www.bilibili.com/toy/foo%2fbar',
      'https://www.bilibili.com/toy/intro',
      'https://www.bilibili.com/toy/publish/sdk',
      'bilibili://toy?url=https%3A%2F%2Fexample.org%2Ftoy%2Ffoo',
      'bilibili://toy/foo/other.html',
      'ftp://www.bilibili.com/toy/foo',
    ]) {
      expect(BilibiliToy.parse(invalid), isNull, reason: invalid);
    }
  });

  test('视频简介合并重复作品，保留富链接标题、参数和纯文本入口', () {
    const first = 'https://www.bilibili.com/toy/Demo/index.html';
    const second = 'https://www.bilibili.com/toy/Other';
    const unrelated = 'https://example.org/other';
    final video = VideoDetailData.fromJson({
      'desc_v2': [
        {
          'type': 1,
          'raw_text': '来玩 $first，另一个 $second。$unrelated',
          'rich_link': {
            first: {'title': '拼图', 'uri': '$first?open_mode=1'},
            second: {'title': 42, 'uri': false},
            unrelated: {'uri': 'https://example.org/toy/Other'},
          },
        },
        {'type': 2, 'raw_text': '用户', 'biz_id': 123},
        {'type': 1, 'raw_text': second},
      ],
    });
    expect(video.toys.map((e) => e.title), ['拼图', 'Other']);
    expect(video.toys.map((e) => e.uri.toString()), [
      '$first?open_mode=1',
      second,
    ]);
    expect(video.descV2!.first.toys[unrelated], isNull);
    expect(
      VideoDetailData.fromJson({'desc': second}).toys.single.title,
      'Other',
    );
  });
}
