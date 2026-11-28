import 'package:pili_aurora_next/core/text/keyword_pattern.dart';
import 'package:pili_aurora_next/features/community/domain/dynamics/result.dart';
import 'package:pili_aurora_next/services/settings/stored_preferences.dart';

abstract final class ContentFilterPreferences {
  static final _dynamics = KeywordPattern();

  static DynamicsDecodeOptions dynamics() => DynamicsDecodeOptions(
    keywords: _dynamics.resolve(Pref.banWordForDyn),
    hideGoods: Pref.antiGoodsDyn,
    showInteraction: Pref.showDynInteraction,
    showDispute: Pref.showDynDispute,
    showDecoration: Pref.showDecorate,
  );
}
