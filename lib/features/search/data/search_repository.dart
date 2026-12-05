import 'package:dio/dio.dart';
import 'package:pili_aurora_next/http/api.dart';
import 'package:pili_aurora_next/http/init.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/http/search.dart';
import 'package:pili_aurora_next/http/validate.dart';
import 'package:pili_aurora_next/features/search/domain/filters/search_type.dart';
import 'package:pili_aurora_next/features/account/domain/login/gaia_result.dart';
import 'package:pili_aurora_next/features/search/domain/suggestions/search_rcmd/data.dart';
import 'package:pili_aurora_next/features/search/domain/suggestions/search_trending/data.dart';
import 'package:pili_aurora_next/features/search/domain/result.dart';
import 'package:pili_aurora_next/features/search/domain/suggest.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/http/wbi_sign.dart';

class SearchRepository {
  const SearchRepository();

  Future<String?> defaultKeyword() async {
    final response = await Request().get(
      Api.searchDefault,
      queryParameters: await WbiSign.makSign({'web_location': 333.1365}),
    );
    if (response.data['code'] != 0) return null;
    return response.data['data']?['name'] as String? ?? '';
  }

  Future<LoadingState<SearchSuggestModel>> suggest(
    Account account,
    String term,
  ) => SearchHttp.searchSuggest(term: term, account: account);

  Future<LoadingState<SearchTrendingData>> trending({
    int limit = 30,
    bool needsTop = false,
  }) => SearchHttp.searchTrending(limit: limit, needsTop: needsTop);

  Future<LoadingState<SearchRcmdData>> recommendations() =>
      SearchHttp.searchRecommend();

  Future<LoadingState<SearchNumData>> results({
    required Account account,
    required SearchType type,
    required String keyword,
    required int page,
    required Map<String, dynamic> filters,
    String? verificationToken,
    CancelToken? cancelToken,
  }) => SearchHttp.searchByType<SearchNumData>(
    account: account,
    searchType: type,
    keyword: keyword,
    page: page,
    order: filters['order'],
    duration: filters['duration'],
    tids: filters['tids'],
    orderSort: filters['orderSort'],
    userType: filters['userType'],
    categoryId: filters['categoryId'],
    pubBegin: filters['pubBegin'],
    pubEnd: filters['pubEnd'],
    gaiaVtoken: verificationToken,
    cancelToken: cancelToken,
  );

  Future<LoadingState<GaiaChallenge>> registerChallenge(
    Account account,
    String voucher,
  ) => ValidateHttp.gaiaVgateRegister(voucher, account: account);

  Future<LoadingState<GaiaVerificationResult>> submitChallenge({
    required Account account,
    required String challenge,
    required String seccode,
    required String token,
    required String validate,
  }) => ValidateHttp.gaiaVgateValidate(
    account: account,
    challenge: challenge,
    seccode: seccode,
    token: token,
    validate: validate,
  );
}
