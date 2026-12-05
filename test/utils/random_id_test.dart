import 'package:flutter_test/flutter_test.dart';
import 'package:pili_aurora_next/features/account/data/client_identity.dart';

void main() {
  test('Buvid3 preserves uppercase UUID, five digit suffix and infoc', () {
    final value = ClientIdentity.generateBuvid3();
    expect(
      RegExp(
        r'^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}\d{5}infoc$',
      ).hasMatch(value),
      isTrue,
    );
  });
}
