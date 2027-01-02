import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/pages/search_panel/video/controller.dart';

void main() {
  test('只选早于本月的截止日时从建站日开始，范围包含截止日全天', () {
    final filters = SearchVideoController(
      keyword: '测试',
      searchType: .video,
      tag: Object(),
    )..onInit();
    addTearDown(filters.dispose);
    int seconds(DateTime value) => value.millisecondsSinceEpoch ~/ 1000;
    filters.selectPubDate(DateTime(2019, 10, 12), isStart: false);
    expect(filters.filters['pubBegin'], seconds(DateTime(2009, 6, 26)));
    expect(
      filters.filters['pubEnd'],
      seconds(DateTime(2019, 10, 12, 23, 59, 59)),
    );
    expect(filters.customPubBeginDate, isFalse);
    expect(filters.customPubEndDate, isTrue);
    filters
      ..selectPubDate(DateTime(2017, 2, 3), isStart: true)
      ..selectPubDate(DateTime(2017, 2, 3), isStart: false);
    expect(filters.filters['pubBegin'], seconds(DateTime(2017, 2, 3)));
    expect(filters.customPubBeginDate, isTrue);
    filters.selectPubDate(DateTime(2016), isStart: false);
    expect(filters.filters['pubBegin'], seconds(DateTime(2009, 6, 26)));
    expect(filters.customPubBeginDate, isFalse);
  });
}
