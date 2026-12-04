import 'package:dio/dio.dart';
import 'package:pili_aurora_next/http/init.dart';
import 'package:pili_aurora_next/http/retry_interceptor.dart';

/// Controls the HTTP boundary while exercising real request and result handling.
final class ResponseFixture extends Interceptor {
  ResponseFixture({this.timeout = .receiveTimeout, this.retry = false});

  final DioExceptionType timeout;
  final bool retry;
  final requests = <RequestOptions>[];
  Object? body;
  bool fail = false;
  DioException? lastFailure;
  void Function(RequestOptions)? beforeReply;

  void install() {
    Request();
    final dio = Request.dio;
    dio.interceptors
      ..clear()
      ..addAll([if (retry) RetryInterceptor(dio, 2, 0), this]);
  }

  void reset({Object? body}) {
    requests.clear();
    this.body = body;
    fail = false;
    lastFailure = null;
    beforeReply = null;
  }

  void close() => Request.dio.close(force: true);

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    requests.add(options);
    beforeReply?.call(options);
    if (fail) {
      final failure = lastFailure = DioException(
        requestOptions: options,
        type: timeout,
      );
      handler.reject(failure, retry);
    } else {
      handler.resolve(Response(requestOptions: options, data: body));
    }
  }
}

Response<Object?> wbiSigningResponse(RequestOptions options) => Response(
  requestOptions: options,
  data: {
    'code': 0,
    'data': {
      'wbi_img': {
        'img_url': 'https://example.invalid/${'a' * 32}.png',
        'sub_url': 'https://example.invalid/${'b' * 32}.png',
      },
    },
  },
);
