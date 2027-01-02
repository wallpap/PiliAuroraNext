import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:pili_aurora_next/features/download/domain/download_entry.dart';
import 'package:pili_aurora_next/features/download/data/response_adapter.dart';
import 'package:pili_aurora_next/features/download/data/stream_writer.dart';
import 'package:pili_aurora_next/core/text/string_ext.dart';
import 'package:dio/dio.dart';

/// 传输单条媒体流，并按已有文件长度请求剩余字节以支持续传。
///
/// 文件 sink 消费速度会反压响应流；调用方负责在暂停、删除和结束时统一
/// 管理任务生命周期。
class DownloadManager {
  final String url;
  final String path;
  final void Function(int, int)? onReceiveProgress;
  final void Function([Object? error]) onDone;

  DownloadStatus _status = DownloadStatus.downloading;

  DownloadStatus get status => _status;
  final _cancelToken = CancelToken();
  late Future<void> task;
  final Dio client;

  DownloadManager({
    required this.url,
    required this.path,
    required this.onReceiveProgress,
    required this.onDone,
    required this.client,
  }) {
    task = _start();
  }

  Future<void> _start() async {
    IOSink? sink;
    Object? failure;
    try {
      final file = File(path);
      final received = file.existsSync() ? file.lengthSync() : 0;
      if (!file.existsSync()) file.createSync(recursive: true);
      sink = file.openWrite(
        mode: received == 0 ? FileMode.writeOnly : FileMode.writeOnlyAppend,
      );
      final response = await client.get<ResponseBody>(
        url.http2https,
        options: Options(
          headers: {'range': 'bytes=$received-'},
          extra: {DownloadResponseAdapter.pauseAwareTimeoutKey: true},
          responseType: ResponseType.stream,
          validateStatus: (status) =>
              status == 200 || status == 206 || status == 416,
        ),
        cancelToken: _cancelToken,
      );
      final data = response.data!;
      final range = response.headers.value('content-range');
      final partial = RegExp(r'^bytes (\d+)-(\d+)/(\d+|\*)$')
          .firstMatch(range ?? '');
      final rangeStart = partial == null ? -1 : int.parse(partial[1]!);
      final rangeEnd = partial == null ? -1 : int.parse(partial[2]!);
      final declaredTotal = partial == null ? null : int.tryParse(partial[3]!);
      // 不匹配的范围不能追加到已有媒体；416 只有长度一致才表示已完成。
      final replay = received > 0 && response.statusCode == 200;
      if ((replay && (range != null || data.contentLength < received)) ||
          (response.statusCode == 206 &&
              (partial == null ||
                  rangeStart != received ||
                  rangeEnd < rangeStart ||
                  (declaredTotal != null && rangeEnd >= declaredTotal) ||
                  (data.contentLength >= 0 &&
                      data.contentLength != rangeEnd - rangeStart + 1))) ||
          (response.statusCode == 416 &&
              (received == 0 || range != 'bytes */$received'))) {
        throw StateError('服务器未返回匹配的下载范围，已保留本地文件');
      }
      final total = switch (response.statusCode) {
        416 => received,
        200 => data.contentLength < 0 ? 0 : data.contentLength,
        _ =>
          declaredTotal ??
              (data.contentLength >= 0 ? received + data.contentLength : 0),
      };
      onReceiveProgress?.call(received, total);
      var written = received;
      if (response.statusCode == 416) {
        await data.stream.drain<void>();
      } else {
        final reportProgress = onReceiveProgress;
        int? last;
        written = await writeDownloadStream(
          replay
              ? _remainingBytes(data.stream, file, received, total)
              : data.stream,
          sink,
          initialBytes: received,
          onProgress: reportProgress == null
              ? null
              : (count) {
                  final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
                  if (last != now) {
                    last = now;
                    reportProgress(count, total);
                  }
                },
        );
      }
      await sink.flush();
      await sink.close();
      sink = null;
      if (_cancelToken.isCancelled) throw _cancelToken.cancelError!;
      if (response.statusCode != 416 && total <= 0) {
        throw StateError('服务器未声明可验证的下载长度，已保留本地文件');
      }
      if (total > 0 && written != total) {
        throw StateError('下载长度与服务器声明不一致，已保留本地文件');
      }
      onReceiveProgress?.call(written, written);
      _status = DownloadStatus.completed;
    } catch (error) {
      failure = error;
      // 保留所有已写入字节；失败与暂停都等待文件关闭后再通知状态所有者。
      if (!_cancelToken.isCancelled) _cancelToken.cancel(error);
      try {
        await sink?.close();
      } catch (_) {}
      if (_status == DownloadStatus.downloading) {
        _status = DownloadStatus.failDownload;
      }
    }
    // 消费者回调的异常属于调用方，不能再次报告为传输失败或重复推进队列。
    onDone(failure);
  }

  // 部分节点忽略 Range 并重发整个文件。逐块比对已有部分，确认是同一份
  // 媒体后才追加余下字节。切源、暂停或比对失败都不截断已有文件。
  static Stream<Uint8List> _remainingBytes(
    Stream<Uint8List> stream,
    File file,
    int received,
    int total,
  ) async* {
    final local = await file.open();
    var offset = 0;
    try {
      await for (final chunk in stream) {
        if (offset + chunk.length > total) {
          throw StateError('下载长度超过服务器声明，已保留本地文件');
        }
        final skip = (received - offset).clamp(0, chunk.length);
        if (skip > 0) {
          final prefix = await local.read(skip);
          for (var i = 0; i < skip; i++) {
            if (i >= prefix.length || prefix[i] != chunk[i]) {
              throw StateError('下载内容与已有文件不匹配，已保留本地文件');
            }
          }
        }
        offset += chunk.length;
        if (skip < chunk.length) {
          yield skip == 0 ? chunk : Uint8List.sublistView(chunk, skip);
        }
      }
      if (offset != total) {
        throw StateError('下载长度与服务器声明不一致，已保留本地文件');
      }
    } finally {
      await local.close();
    }
  }

  Future<void> cancel({required bool isDelete}) {
    if (!isDelete && _status == DownloadStatus.downloading) {
      _status = DownloadStatus.pause;
    }
    if (!_cancelToken.isCancelled) {
      _cancelToken.cancel();
    }
    return task;
  }
}
