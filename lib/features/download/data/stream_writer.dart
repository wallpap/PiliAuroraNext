import 'dart:async';
import 'dart:typed_data';

const _writeBatchBytes = 64 * 1024;

/// 由目标消费者控制源流读取速度，避免慢盘写入时无限积压数据。
/// 不关闭消费者，由下载任务统一处理成功、取消和错误时的生命周期。
Future<int> writeDownloadStream(
  Stream<List<int>> source,
  StreamConsumer<List<int>> destination, {
  int initialBytes = 0,
  void Function(int received)? onProgress,
}) async {
  var received = initialBytes;
  // IOSink 每个事件都单独向文件线程发出写入请求。保留首块直写，后续
  // 小块合并成有界批次。进度仍按到达的字节更新。
  final batch = BytesBuilder();
  var first = true;
  void flush(EventSink<List<int>> sink) {
    if (batch.isNotEmpty) sink.add(batch.takeBytes());
  }

  final counted = source.map((chunk) {
    received += chunk.length;
    onProgress?.call(received);
    return chunk;
  });
  await destination.addStream(
    counted.transform(
      StreamTransformer<List<int>, List<int>>.fromHandlers(
        handleData: (chunk, sink) {
          if (first || chunk.length >= _writeBatchBytes) {
            first = false;
            flush(sink);
            sink.add(chunk);
          } else {
            batch.add(chunk);
            if (batch.length >= _writeBatchBytes) flush(sink);
          }
        },
        handleError: (error, stack, sink) {
          // 暂停和接收超时也走源流错误；先写完已接收的区间再交付错误。
          flush(sink);
          sink.addError(error, stack);
        },
        handleDone: (sink) {
          flush(sink);
          sink.close();
        },
      ),
    ),
  );
  return received;
}
