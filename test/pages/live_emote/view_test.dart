import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pili_aurora_next/features/community/application/live_emote_panel.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/features/community/data/emote_repository.dart';
import 'package:pili_aurora_next/features/community/domain/live_emote/datum.dart';
import 'package:pili_aurora_next/pages/live_emote/view.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:material_ui/material_ui.dart';

import '../../support/memory_box.dart';

class _Repository extends EmoteRepository {
  @override
  Future<LoadingState<List<LiveEmoteDatum>?>> livePackages(
    Account account,
    int roomId,
  ) async => Success([LiveEmoteDatum(), LiveEmoteDatum()]);
}

void main() {
  setUpAll(() {
    GStorage.setting = MemoryBox<dynamic>();
    GStorage.localCache = MemoryBox<dynamic>();
  });

  testWidgets('房间变更与卸载销毁 Widget 持有的活动 Tab', (tester) async {
    Widget panel(int room) => ProviderScope(
      overrides: [emoteRepositoryProvider.overrideWithValue(_Repository())],
      child: MaterialApp(
        home: LiveEmotePanel(
          roomId: room,
          onChoose: (_, _, _) {},
          onSendEmoticonUnique: (_) {},
        ),
      ),
    );
    await tester.pumpWidget(panel(12));
    await tester.pumpAndSettle();
    final tabs = DefaultTabController.of(tester.element(find.byType(TabBar)))
      ..animateTo(1);
    await tester.pump();
    await tester.pumpWidget(panel(34));
    await tester.pumpAndSettle();
    expect(tabs.animation, isNull);
    final current = DefaultTabController.of(tester.element(find.byType(TabBar)))
      ..animateTo(1);
    await tester.pumpWidget(const SizedBox());
    await tester.pumpAndSettle();
    expect(current.animation, isNull);
    expect(tester.takeException(), isNull);
  });
}
