import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/features/danmaku/domain/danmaku_element.dart';
import 'package:pili_aurora_next/pages/danmaku/merge.dart';
import 'package:pili_aurora_next/features/danmaku/application/work_quota.dart';

DanmakuElement _dm(
  String text,
  int time, {
  int mode = 1,
  bool self = false,
  int pool = 0,
}) => DanmakuElement(
  content: text,
  progress: time,
  mode: mode,
  isSelf: self,
  pool: pool,
);

void main() {
  test('cursor bytes reject new groups without silently changing matching semantics', () {
    final cursor = DanmakuMergeCursor(
      maxGroupBytes: 1500,
      maxNormalizedBytes: 160,
    );
    final original = cursor.appendOrdered([_dm('original', 0)]).single;
    expect(
      () => cursor.appendOrdered([_dm('different', 1)]),
      throwsA(isA<DanmakuWorkTooLarge>()),
    );
    expect(original.count, 1);
    expect(cursor.groupBytes, lessThanOrEqualTo(1500));
    expect(cursor.normalizedBytes, lessThanOrEqualTo(160));
  });

  test('later batches promote the weight without replacing the anchor', () {
    final cursor = DanmakuMergeCursor()
      ..appendDelta([_dm('相同弹幕', 0)..weight = 1]);
    final delta = cursor.appendDelta([_dm('相同弹幕', 1000)..weight = 10]);
    expect(delta.promotions[0]!.weight, 10);
    expect(delta.promotions[0]!.progress, 0);
  });

  test('ordered batches preserve anchors and update earlier counts', () {
    final cursor = DanmakuMergeCursor();
    final first = cursor.appendOrdered([
      _dm('相同内容', 0),
      _dm('固定项', 1, mode: 5),
    ]);
    final second = cursor.appendOrdered([
      _dm('相同内容', 20000),
      _dm('相同内容', 20001),
      _dm('相同内容', 20001, self: true),
    ]);
    expect(first.map((e) => e.count), [2, 1]);
    expect(second.map((e) => e.progress), [20001, 20001]);
    expect(second.map((e) => e.count), [1, 1]);
  });

  test('batch partition does not alter dense matching or result order', () {
    const length = 5000;
    List<Object> run(int batchSize) {
      final cursor = DanmakuMergeCursor();
      final result = <DanmakuElement>[];
      for (var start = 0; start < length; start += batchSize) {
        result.addAll(
          cursor.appendOrdered([
            for (var i = start; i < min(start + batchSize, length); i++)
              _dm(
                i % 3 == 0 ? '重复的长弹幕内容' : '独立条目编号$i',
                i * 11,
                mode: i % 31 == 0 ? 7 : 1,
                self: i % 43 == 0,
                pool: i % 7 == 0 ? 3 : 0,
              ),
          ]),
        );
      }
      return [
        for (final element in result)
          (
            element.progress,
            element.content,
            element.mode,
            element.pool,
            element.isSelf,
            element.count,
          ),
      ];
    }

    final expected = run(length);
    for (final size in [1, 7, 256, 1024]) {
      expect(run(size), expected, reason: 'batchSize=$size');
    }
  });

  test('unordered append fails before modifying existing merge state', () {
    final cursor = DanmakuMergeCursor();
    final first = cursor.appendOrdered([_dm('重复', 100)]).single;
    expect(
      () => cursor.appendOrdered([_dm('重复', 101), _dm('重复', 99)]),
      throwsArgumentError,
    );
    expect(first.count, 1);
    cursor.appendOrdered([_dm('重复', 101)]);
    expect(first.count, 2);
  });

  test(
    'merges repeated rating pool text while preserving different scores',
    () {
      final result = DanmakuMerger().merge([
        _dm('5', 26600, pool: 3),
        _dm('5', 27082, pool: 3),
        _dm('1', 42600, pool: 3),
        _dm('5', 42600, pool: 3),
        _dm('1', 42796, pool: 3),
      ]);
      expect(result.map((e) => e.content), ['5', '1']);
      expect(result.map((e) => e.count), [3, 2]);
      expect(result.every((e) => e.pool == 3), isTrue);
    },
  );

  test('rating pool shares ordinary matching and the anchored time window', () {
    final result = DanmakuMerger().merge([
      _dm('5', 0, pool: 3),
      _dm('５！', 1000),
      _dm('5', 20000, pool: 3),
      _dm('5', 20001, pool: 3),
      _dm('5', 20002, pool: 3, self: true),
      _dm('5', 20003, pool: 3, mode: 5),
      _dm('5', 20004, pool: 3, mode: 7),
    ]);
    expect(result.map((e) => e.progress), [0, 20001, 20002, 20003, 20004]);
    expect(result.map((e) => e.count), [3, 1, 1, 1, 1]);
  });

  test(
    'bounded matcher agrees with full edit distance across shared affixes',
    () {
      final random = Random(42);
      const alphabet = ['a', 'b', 'c', 'd', 'e', 'f', '好', '看', '😀'];
      for (var i = 0; i < 1000; i++) {
        final length = [7, 8, 15, 16, 40, 198, 200, 202][i % 8];
        final first = List.generate(
          length,
          (_) => alphabet[random.nextInt(alphabet.length)],
        );
        final second = first.toList();
        for (var edit = 0; edit < i % 5; edit++) {
          final index = random.nextInt(second.length);
          switch (random.nextInt(3)) {
            case 0:
              second[index] = alphabet[random.nextInt(alphabet.length)];
            case 1:
              second.insert(index, alphabet[random.nextInt(alphabet.length)]);
            case 2:
              second.removeAt(index);
          }
        }
        final text = first.join();
        final other = second.join();
        final normalized = DanmakuMerger.normalize(text).runes.toList();
        final normalizedOther = DanmakuMerger.normalize(other).runes.toList();
        final fuzzy =
            normalizedOther.length >= 8 && normalizedOther.length <= 200;
        final matches =
            normalized.join(',') == normalizedOther.join(',') ||
            (fuzzy &&
                _editDistance(normalized, normalizedOther) <=
                    min(2, normalizedOther.length ~/ 8));
        final result = DanmakuMerger().merge([_dm(text, 0), _dm(other, 1)]);
        expect(
          result.length,
          matches ? 1 : 2,
          reason: 'case $i: $text / $other',
        );
      }
    },
  );

  test(
    'dense windows evict matching state without dropping original messages',
    () {
      final elements = List.generate(2050, (i) => _dm('弹幕$i', i))
        ..addAll([_dm('弹幕0', 2051), _dm('弹幕0', 2052)]);
      final result = DanmakuMerger().merge(elements);
      expect(result, hasLength(2051));
      expect(result.first.count, 1);
      expect(result.last.count, 2);
    },
  );

  test('sorts input and anchors each 20 second window to its first item', () {
    final result = DanmakuMerger().merge([
      _dm('精彩', 20001),
      _dm('精彩', 10000),
      _dm('精彩', 0),
      _dm('精彩', 20000),
    ]);
    expect(result.map((e) => e.progress), [0, 20001]);
    expect(result.map((e) => e.count), [3, 1]);
  });

  test('normalizes punctuation, full width, case and repeated cheers', () {
    final result = DanmakuMerger().merge([
      _dm('ＡＢＣ，好耶！！', 0),
      _dm('abc 好耶', 10),
      _dm('哈哈哈哈哈', 20),
      _dm('哈哈', 30),
    ]);
    expect(result.map((e) => e.count), [2, 2]);
    expect(result.first.content, 'ＡＢＣ，好耶！！');
  });

  test(
    'merges a small typo in long text, preserves short, opposite and numerical messages',
    () {
      final result = DanmakuMerger().merge([
        _dm('这一段动画真的太精彩了', 0),
        _dm('这一段动画真得太精彩了', 10),
        _dm('好看', 20),
        _dm('不好看', 30),
        _dm('这个角色真的很好看', 40),
        _dm('这个角色真的不好看', 50),
        _dm('现在已经有100个人了', 60),
        _dm('现在已经有101个人了', 70),
        _dm('现在已经有1000个人了', 80),
        _dm('111', 90),
        _dm('11', 100),
      ]);
      expect(result.map((entry) => (entry.content, entry.count)), [
        ('这一段动画真的太精彩了', 2),
        ('好看', 1),
        ('不好看', 1),
        ('这个角色真的很好看', 1),
        ('这个角色真的不好看', 1),
        ('现在已经有100个人了', 1),
        ('现在已经有101个人了', 1),
        ('现在已经有1000个人了', 1),
        ('111', 1),
        ('11', 1),
      ]);
    },
  );

  test(
    'keeps own, advanced, subtitle and different mode elements independent',
    () {
      final elements = [
        _dm('同样的内容', 0),
        _dm('同样的内容', 1, mode: 5),
        _dm('同样的内容', 2, self: true),
        _dm('同样的内容', 3, mode: 7),
        _dm('同样的内容', 4, pool: 1),
        _dm('同样的内容', 5, pool: 1),
        _dm('同样的内容', 6, pool: 2),
        _dm('同样的内容', 7, pool: 2),
        _dm('同样的内容', 8, pool: 4),
        _dm('同样的内容', 9, pool: 4),
      ];
      expect(DanmakuMerger().merge(elements), hasLength(10));
      expect(elements.every((e) => e.count == 1), isTrue);
    },
  );

  test('reprocessing elements resets old merge counts', () {
    final elements = [_dm('重复', 0), _dm('重复', 10)];
    final merger = DanmakuMerger();
    expect(merger.merge(elements).single.count, 2);
    expect(merger.merge(elements).single.count, 2);
  });
}

int _editDistance(List<int> first, List<int> second) {
  var previous = List.generate(second.length + 1, (i) => i);
  for (var i = 0; i < first.length; i++) {
    final current = List<int>.filled(second.length + 1, 0)..[0] = i + 1;
    for (var j = 0; j < second.length; j++) {
      current[j + 1] = min(
        previous[j + 1] + 1,
        min(current[j] + 1, previous[j] + (first[i] == second[j] ? 0 : 1)),
      );
    }
    previous = current;
  }
  return previous.last;
}
