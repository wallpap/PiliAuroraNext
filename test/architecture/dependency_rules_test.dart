import 'dart:convert';
import 'dart:io';

import 'package:analyzer/dart/ast/ast.dart';
import 'package:flutter_test/flutter_test.dart';

import 'dart_source.dart';

const _getxTypes = {
  'FullLifeCycleController',
  'GetLifeCycleBase',
  'GetLifeCycleMixin',
  'GetxController',
  'GetxService',
  'GetxServiceMixin',
  'RxController',
  'SuperController',
  'GetTickerProviderStateMixin',
  'GetSingleTickerProviderStateMixin',
};

const _getxRegistryCalls = {
  'Get.create',
  'Get.delete',
  'Get.find',
  'Get.isRegistered',
  'Get.lazyPut',
  'Get.put',
  'Get.putAsync',
  'Get.putOrFind',
  'Get.replace',
  'GetInstance.create',
  'GetInstance.delete',
  'GetInstance.find',
  'GetInstance.lazyPut',
  'GetInstance.put',
  'GetInstance.putAsync',
  'GetInstance.putOrFind',
  'GetInstance.replace',
};

const _implementationEntries = {
  'features/account/application/accounts.dart',
  'features/account/application/login_sync.dart',
  'services/settings/storage.dart',
};

bool _isRestricted(String target) =>
    _isTransport(target) ||
    target.startsWith('generated/') ||
    featureLayer(target, 'data') ||
    _implementationEntries.contains(target) ||
    const [
      'package:dlna_dart/',
      'package:protobuf/',
      'package:hive_ce/',
      'package:shared_preferences/',
    ].any(target.startsWith);

bool _isTransport(String target) =>
    (target.startsWith('http/') && target != 'http/loading_state.dart') ||
    target.startsWith('grpc/') ||
    target.startsWith('package:dio/') ||
    target.startsWith('package:grpc/');

bool _isProtocolAdapter(String source) =>
    featureLayer(source, 'data') ||
    source.startsWith('grpc/') ||
    source.startsWith('http/') ||
    const {
      'services/messaging/conversation_adapter.dart',
      'services/messaging/session_adapter.dart',
      'services/messaging/settings_adapter.dart',
    }.contains(source);

bool _violatesFeatureDirection(String source, String target) {
  if (!source.startsWith('features/')) return false;
  final presentation = featureLayer(source, 'presentation');
  if (target.startsWith('package:get/') &&
      !(presentation && target == 'package:get/route_manager.dart')) {
    return true;
  }
  if (featureLayer(source, 'domain')) {
    return isPresentation(target) ||
        featureLayer(target, 'application') ||
        featureLayer(target, 'data') ||
        _isRestricted(target) && !target.startsWith('package:hive_ce/') ||
        const [
          'dart:ui',
          'package:flutter',
          'package:material_ui/',
          'platform/',
          'router/',
          'services/settings/',
        ].any(target.startsWith);
  }
  if (featureLayer(source, 'application') || featureLayer(source, 'data')) {
    return isPresentation(target) ||
        target.startsWith('package:flutter_smart_dialog/');
  }
  return false;
}

const _serviceRestrictions = [
  'package:flutter/',
  'package:get/',
  'pages/',
  'http/',
];
const _pureRestrictions = [
  ..._serviceRestrictions,
  'package:dio/',
  'services/settings/storage.dart',
];
const _entryBoundaries = <String, List<String>>{
  'plugin/pl_player/playback/playback_session.dart': _pureRestrictions,
  'plugin/pl_player/playback/network_recovery.dart': _pureRestrictions,
  'features/download/data/download_repository.dart': [
    ..._pureRestrictions,
    'services/logger.dart',
  ],
  'services/settings/settings_backup.dart': [
    ..._serviceRestrictions,
    'package:dio/',
    'services/settings/storage',
    'services/logger.dart',
  ],
  'services/settings/webdav_sync.dart': [
    ..._serviceRestrictions,
    'package:flutter_smart_dialog/',
    'services/settings/storage',
    'platform/device_actions',
  ],
  'plugin/pl_player/view/player_gestures.dart': [
    'pages/',
    'http/',
    'services/settings/storage',
  ],
  'plugin/pl_player/view/video_output.dart': [
    'pages/',
    'http/',
    'services/settings/storage',
  ],
  'features/download/data/download_manager.dart': ['http/'],
  'services/settings/window_preferences.dart': [
    'package:get/',
    'pages/',
    'services/settings/stored_preferences',
  ],
  'services/settings/theme_preferences.dart': [
    'package:get/',
    'pages/',
    'services/settings/stored_preferences',
  ],
};

const _communityTransportCalls = {
  'MemberHttp.memberDynamic',
  'MsgHttp.removeDynamic',
  'DynamicsHttp.setTop',
  'DynamicsHttp.rmTop',
  'DynamicsHttp.createDynamic',
  'DynamicsHttp.editDyn',
  'DynamicsHttp.thumbDynamic',
  'DynamicsHttp.dynamicDetail',
  'DynamicsHttp.dynPrivatePubSetting',
  'ReplyHttp.replySubjectModify',
  'DynGrpc.likeList',
  'DynGrpc.repostList',
  'ReplyGrpc.searchItem',
};

bool _importsComposition(String source, String target) =>
    target == 'main.dart' ||
    target.startsWith('app/') &&
        source != 'main.dart' &&
        !source.startsWith('app/');

bool _isCoreDependency(String target) =>
    target.startsWith('core/') ||
    target.startsWith('dart:') && target != 'dart:ui' ||
    target.startsWith('package:intl/');

const _retiredRoots = ['models/', 'utils/'];
const _playerView = 'plugin/pl_player/view/';

String? _dependencyViolation(
  String source,
  String target,
  List<String> vendoredImplementations,
) {
  if (_importsComposition(source, target)) return 'composition boundary';
  if (_retiredRoots.any(target.startsWith)) return 'module ownership';
  if (source.startsWith('core/') && !_isCoreDependency(target)) {
    return 'framework-independent core';
  }
  if (source.startsWith(_playerView) && target == '${_playerView}view.dart') {
    return 'player view composition boundary';
  }
  if (target == 'services/settings/stored_preferences.dart' &&
      isPresentation(source) &&
      !source.startsWith('pages/setting/')) {
    return 'presentation preferences boundary';
  }
  if (isPresentation(source) &&
      (_isRestricted(target) ||
          vendoredImplementations.any(target.startsWith))) {
    return 'presentation implementation dependency';
  }
  if (_violatesFeatureDirection(source, target)) {
    return 'feature layer direction';
  }
  if (target.startsWith('generated/bilibili/') && !_isProtocolAdapter(source)) {
    return 'protocol adapter boundary';
  }
  if (source != 'services/settings/settings_backup.dart' ||
      target != 'services/settings/storage_key.dart') {
    if (_entryBoundaries[source]?.any(target.startsWith) ?? false) {
      return 'service integration boundary';
    }
  }
  return null;
}

void main() {
  test('application code respects dependency and ownership boundaries', () {
    final registry = jsonDecode(
      File('third_party/dependencies.json').readAsStringSync(),
    ) as Map<String, dynamic>;
    final vendoredImplementations = <String>[
      for (final entry in registry['packages'] as List<dynamic>)
        for (final path in ['src', 'ffi/src', 'generated'])
          'package:${entry['name']}/$path/',
      '../third_party/',
    ];
    final calls = {..._getxRegistryCalls, ..._communityTransportCalls};
    final baseTypes = <String, Set<String>>{};
    final violations = <String>{};
    for (final file in dartFiles('lib')) {
      final source = libPath(file);
      final unit = parseSource(file.readAsStringSync());
      if (_retiredRoots.any(source.startsWith)) {
        violations.add('$source: assign code to its owning module');
      }
      for (final uri in unitDependencies(unit)) {
        final target = localDependency(file, uri) ?? uri;
        final violation = _dependencyViolation(
          source,
          target,
          vendoredImplementations,
        );
        if (violation != null) violations.add('$source -> $target: $violation');
      }
      for (final call in matchingUnitStaticCalls(unit, calls)) {
        if (_getxRegistryCalls.contains(call) ||
            !source.startsWith('features/community/data/')) {
          violations.add('$source calls $call outside its ownership boundary');
        }
      }
      for (final directive in unit.directives) {
        if (source.startsWith(_playerView) &&
            (directive is PartDirective || directive is PartOfDirective)) {
          violations.add('$source shares a player view library through part');
        }
        if (directive is ExportDirective && !featureLayer(source, 'data')) {
          final targets = [
            directive.uri.stringValue,
            for (final configuration in directive.configurations)
              configuration.uri.stringValue,
          ];
          for (final uri in targets.whereType<String>()) {
            final target = localDependency(file, uri) ?? uri;
            if (_isRestricted(target)) {
              violations.add('$source exports $target');
            }
          }
        }
      }
      for (final (:name, :base) in typeInheritance(unit)) {
        baseTypes.putIfAbsent(base, () => {}).add('$source#$name');
      }
    }
    final pending = _getxTypes.toList();
    final visited = <String>{};
    while (pending.isNotEmpty) {
      final base = pending.removeLast();
      if (!visited.add(base)) continue;
      for (final subtype in baseTypes[base] ?? const <String>{}) {
        violations.add('$subtype inherits $base');
        pending.add(subtype.split('#').last);
      }
    }
    expect(
      violations,
      isEmpty,
      reason: (violations.toList()..sort()).join('\n'),
    );
  });
}
