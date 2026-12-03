import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:pili_aurora_next/features/danmaku/data/danmaku_file_reader.dart';
import 'package:pili_aurora_next/features/danmaku/domain/danmaku_element.dart';
import 'package:pili_aurora_next/features/danmaku/domain/processing_budget.dart';
import 'package:pili_aurora_next/features/danmaku/application/work_quota.dart';

/// 两路读取的编码/解码批次、排序索引、写出编码及文件缓冲。
const orderedDanmakuFileWorkBytes =
    8 * DanmakuProcessingBudget.batchBytes +
    DanmakuProcessingBudget.maxElementEncodedBytes +
    DanmakuProcessingBudget.batchElements * 64 +
    128 * 1024;

/// 一次性有序读取；来源长期复用时持有 [OrderedDanmakuFileStore]。
Stream<List<DanmakuElement>> readOrderedDanmakuFile(
  File source, {
  DanmakuWorkToken? token,
  Directory? temporaryParent,
}) async* {
  final store = OrderedDanmakuFileStore(temporaryParent: temporaryParent);
  try {
    yield* store.read(source, token: token);
  } finally {
    await store.dispose();
  }
}

/// 排序产物归来源所有，规则和范围变化仅取消消费。
/// 来源串行调用读取与文件检查；释放等待当前读取关闭句柄。
class OrderedDanmakuFileStore {
  OrderedDanmakuFileStore({this.temporaryParent});

  final Directory? temporaryParent;
  final _lifetime = DanmakuWorkToken();
  ({String path, int size, DateTime modified, DateTime changed})? _identity;
  _OrderedRun? _run;
  Future<_OrderedRun>? _building;
  Future<void>? _disposing;
  int _readers = 0;
  Completer<void>? _idle;

  /// 返回原文件是否变化。调用方在复用已处理范围前也需核对。
  Future<bool> updateSource(File source) async {
    if (_lifetime.isCancelled) throw const DanmakuWorkCancelled();
    final stat = source.statSync();
    if (stat.type != FileSystemEntityType.file) {
      final old = _run;
      _run = null;
      _identity = null;
      await old?.dispose();
      throw FileSystemException('弹幕文件不存在', source.path);
    }
    final identity = (
      path: source.absolute.path,
      size: stat.size,
      modified: stat.modified,
      changed: stat.changed,
    );
    if (_identity == identity) return false;
    final building = _building;
    if (building != null) await building;
    final old = _run;
    _run = null;
    _identity = identity;
    await old?.dispose();
    return true;
  }

  Stream<List<DanmakuElement>> read(
    File source, {
    DanmakuWorkToken? token,
  }) async* {
    if (_lifetime.isCancelled) throw const DanmakuWorkCancelled();
    _readers++;
    try {
      await updateSource(source);
      if (token?.isCancelled ?? false) throw const DanmakuWorkCancelled();
      final identity = _identity;
      final run = _run ??= await (_building ??= _buildOrderedRun(
        source,
        token: _lifetime,
        temporaryParent: temporaryParent,
      ).whenComplete(() => _building = null));
      if (_lifetime.isCancelled || (token?.isCancelled ?? false)) {
        throw const DanmakuWorkCancelled();
      }
      // 原文件在排序过程中变化时不提交旧快照。
      if (await updateSource(source) || identity != _identity) {
        throw const DanmakuWorkCancelled();
      }
      if (run.file != null) {
        await for (final batch in readDanmakuFile(
          run.file!,
          token: _lifetime,
        )) {
          if (token?.isCancelled ?? false) throw const DanmakuWorkCancelled();
          yield batch;
        }
      }
    } finally {
      if (--_readers == 0) {
        _idle?.complete();
        _idle = null;
      }
    }
  }

  Future<void> dispose() => _disposing ??= _dispose();

  Future<void> _dispose() async {
    _lifetime.cancel();
    if (_readers > 0) await (_idle ??= Completer<void>()).future;
    final building = _building;
    if (building != null) {
      try {
        _run ??= await building;
      } on DanmakuWorkCancelled {
        // 构建中的临时文件由构建任务清理。
      }
    }
    final run = _run;
    _run = null;
    await run?.dispose();
  }
}

class _OrderedRun {
  _OrderedRun(this.directory, this.file);
  final Directory directory;
  final File? file;

  Future<void> dispose() async {
    if (file != null && file!.existsSync()) await file!.delete();
    if (directory.existsSync()) await directory.delete();
  }
}

/// 二路归并保留两个输入批次，run 描述采用二进制进位。
Future<_OrderedRun> _buildOrderedRun(
  File source, {
  DanmakuWorkToken? token,
  Directory? temporaryParent,
}) async {
  final directory = await (temporaryParent ?? Directory.systemTemp).createTemp(
    'pili-danmaku-sort-',
  );
  final ownedFiles = <String>{};
  // 每个 run 完成写出后才开始下一个，整个排序共用同一个写缓冲。
  final writeBuffer = Uint8List(DanmakuProcessingBudget.maxElementEncodedBytes);
  var nextId = 0;
  File newRun() {
    final file = File('${directory.path}/${nextId++}.pb');
    ownedFiles.add(file.path);
    return file;
  }

  Future<void> removeRun(File file) async {
    if (file.existsSync()) await file.delete();
    ownedFiles.remove(file.path);
  }

  Future<File> merge(File left, File right) async {
    final result = newRun();
    final handle = await result.open(mode: FileMode.write);
    final writer = _RunWriter(handle, writeBuffer);
    final a = StreamIterator(readDanmakuFileRecords(left, token: token));
    final b = StreamIterator(readDanmakuFileRecords(right, token: token));
    try {
      var hasA = await a.moveNext();
      var hasB = await b.moveNext();
      var leftIndex = 0;
      var rightIndex = 0;
      while (hasA || hasB) {
        if (token?.isCancelled ?? false) throw const DanmakuWorkCancelled();
        // 左 run 来自较早的原始批次，相同时间戳始终优先选左侧。
        if (!hasB ||
            (hasA &&
                a.current[leftIndex].progress <=
                    b.current[rightIndex].progress)) {
          if (writer.add(a.current[leftIndex++]) case final pending?) {
            await pending;
          }
          if (leftIndex == a.current.length) {
            leftIndex = 0;
            hasA = await a.moveNext();
          }
        } else {
          if (writer.add(b.current[rightIndex++]) case final pending?) {
            await pending;
          }
          if (rightIndex == b.current.length) {
            rightIndex = 0;
            hasB = await b.moveNext();
          }
        }
      }
      await writer.flush();
    } finally {
      await Future.wait([a.cancel(), b.cancel(), handle.close()]);
    }
    await removeRun(left);
    await removeRun(right);
    return result;
  }

  var completed = false;
  try {
    final levels = <File?>[];
    await for (final batch in readDanmakuFileRecords(source, token: token)) {
      final ordered = batch.indexed.toList()
        ..sort((a, b) {
          final time = a.$2.progress.compareTo(b.$2.progress);
          return time == 0 ? a.$1.compareTo(b.$1) : time;
        });
      var run = newRun();
      final handle = await run.open(mode: FileMode.write);
      final writer = _RunWriter(handle, writeBuffer);
      try {
        for (final (_, element) in ordered) {
          if (token?.isCancelled ?? false) throw const DanmakuWorkCancelled();
          if (writer.add(element) case final pending?) await pending;
        }
        await writer.flush();
      } finally {
        await handle.close();
      }
      var level = 0;
      while (level < levels.length && levels[level] != null) {
        run = await merge(levels[level]!, run);
        levels[level] = null;
        level++;
      }
      if (level == levels.length) levels.add(null);
      levels[level] = run;
    }
    File? result;
    for (final run in levels.reversed) {
      if (run != null) result = result == null ? run : await merge(result, run);
    }
    if (token?.isCancelled ?? false) throw const DanmakuWorkCancelled();
    completed = true;
    return _OrderedRun(directory, result);
  } finally {
    if (!completed) {
      // 仅删除本次创建并登记的文件；外部路径与原始来源不参与清理。
      for (final path in ownedFiles) {
        final file = File(path);
        if (file.existsSync()) await file.delete();
      }
      await directory.delete();
    }
  }
}

class _RunWriter {
  _RunWriter(this._file, this._buffer);

  final RandomAccessFile _file;
  final Uint8List _buffer;
  int _length = 0;

  int get _available => _buffer.length - _length;

  Future<void>? add(DanmakuFileRecord record) {
    final wire = record.wire;
    // elems 字段 tag 加长度 varint，64 KiB 元素最多占四个头字节。
    if (wire.length + 4 > _available) return _writeAfterFlush(wire);
    _appendHeader(wire.length);
    _appendWire(wire);
    return null;
  }

  void _appendHeader(int length) {
    _buffer[_length++] = 10;
    while (length >= 128) {
      _buffer[_length++] = (length & 0x7f) | 0x80;
      length >>= 7;
    }
    _buffer[_length++] = length;
  }

  void _appendWire(Uint8List wire) {
    _buffer.setRange(_length, _length + wire.length, wire);
    _length += wire.length;
  }

  Future<void> _writeAfterFlush(Uint8List wire) async {
    await flush();
    _appendHeader(wire.length);
    if (wire.length <= _available) {
      _appendWire(wire);
    } else {
      await flush();
      await _file.writeFrom(wire);
    }
  }

  Future<void> flush() async {
    if (_length == 0) return;
    await _file.writeFrom(_buffer, 0, _length);
    _length = 0;
  }
}
