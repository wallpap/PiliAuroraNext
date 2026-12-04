import 'dart:async';
import 'dart:io';

import 'package:pili_aurora_next/features/community/presentation/publish_panel_type.dart';
import 'package:pili_aurora_next/common/widgets/extensions/context_ext.dart';
import 'package:pili_aurora_next/pages/common/publish/publish_bottom_panel.dart';
import 'package:material_ui/material_ui.dart';

abstract class CommonPublishPage<T> extends StatefulWidget {
  const CommonPublishPage({
    super.key,
    this.initialValue,
    this.imageLengthLimit,
    this.onSave,
    this.autofocus = true,
  });

  final String? initialValue;
  final int? imageLengthLimit;
  final ValueChanged<T>? onSave;
  final bool autofocus;
}

abstract class CommonPublishPageState<T extends CommonPublishPage>
    extends State<T>
    with WidgetsBindingObserver {
  bool _paused = false;
  int _panelChange = 0;
  Timer? _focusTimer;
  late final FocusNode focusNode;
  TextEditingController get editController;

  final panelType = ValueNotifier(PanelType.none);
  final readOnly = ValueNotifier(false);
  final enablePublish = ValueNotifier(false);

  bool isPublishing = false;

  bool hasPub = false;
  void initPubState();

  bool get handleKeyboard => Platform.isAndroid && widget.autofocus;

  late ThemeData theme;

  @override
  void initState() {
    super.initState();
    focusNode = FocusNode()..addListener(_onFocusChanged);

    if (handleKeyboard) {
      WidgetsBinding.instance.addObserver(this);
    }

    initPubState();

    if (widget.autofocus) {
      _requestFocus(duration: const Duration(milliseconds: 300));
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    initTheme();
  }

  void initTheme() {
    theme = Theme.of(context);
  }

  void _onFocusChanged() {
    if (focusNode.hasFocus) {
      if (readOnly.value) {
        updatePanelType(.keyboard);
      } else {
        panelType.value = .keyboard;
      }
    } else if (panelType.value == .keyboard) {
      panelType.value = .none;
    }
  }

  @override
  void dispose() {
    _focusTimer?.cancel();
    focusNode.removeListener(_onFocusChanged);
    if (!hasPub) {
      onSave();
    }
    focusNode.dispose();
    editController.dispose();
    panelType.dispose();
    readOnly.dispose();
    enablePublish.dispose();
    if (handleKeyboard) {
      WidgetsBinding.instance.removeObserver(this);
    }
    super.dispose();
  }

  void _requestFocus({Duration duration = const Duration(microseconds: 200)}) {
    _focusTimer?.cancel();
    _focusTimer = Timer(duration, () {
      if (mounted && !_paused) focusNode.requestFocus();
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == .resumed) {
      if (_paused) {
        _paused = false;
        final panelType = this.panelType.value;
        if (panelType == .keyboard || panelType == .none) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (!mounted || _paused) return;
            if (this.panelType.value case .emoji || .more) return;
            if (focusNode.hasFocus) {
              focusNode.unfocus();
            }
            _requestFocus();
          });
        }
      }
    } else if (state == .paused) {
      _paused = true;
      _panelChange++;
      _focusTimer?.cancel();
      if (focusNode.hasFocus) {
        focusNode.unfocus();
      }
    }
  }

  void updatePanelType(PanelType type) {
    _focusTimer?.cancel();
    final change = ++_panelChange;
    final wasReadOnly = readOnly.value;
    final isCustom = type == .emoji || type == .more;
    readOnly.value = isCustom;
    panelType.value = type;
    if (type != .keyboard) {
      focusNode.unfocus();
    } else if (wasReadOnly) {
      // Wait for the input to become editable before requesting its keyboard.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !_paused && change == _panelChange) {
          focusNode.requestFocus();
        }
      });
    } else {
      focusNode.requestFocus();
    }
  }

  Future<void> hidePanel([_]) async {
    final change = ++_panelChange;
    if (focusNode.hasFocus) {
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
    if (mounted && change == _panelChange) updatePanelType(.none);
  }

  Widget buildEmojiPickerPanel(double height) =>
      SizedBox(height: height, child: customPanel);

  Widget buildMorePanel(double height) => throw UnimplementedError();

  Widget buildPanelContainer([Color? panelBgColor]) => PublishBottomPanel(
    panelType: panelType,
    inputFocus: focusNode,
    minimumPanelHeight: context.isTablet ? 300 : 170,
    color: panelBgColor ?? theme.colorScheme.surface,
    buildPanel: (type, height) => switch (type) {
      .emoji => buildEmojiPickerPanel(height),
      .more => buildMorePanel(height),
      _ => const SizedBox.shrink(),
    },
    onKeyboardVisibilityChanged: (visible) =>
        panelType.value = visible ? .keyboard : .none,
  );

  void onSubmitted(String value) {
    if (enablePublish.value) {
      onPublishThrottle();
    }
  }

  void onPublishThrottle() {
    if (isPublishing) return;
    isPublishing = true;
    onPublish().whenComplete(() => isPublishing = false);
  }

  Future<void> onPublish();

  Future<void> onCustomPublish({List? pictures});

  Widget? get customPanel => null;

  void onChanged(String value) {
    enablePublish.value = value.trim().isNotEmpty;
  }

  void onSave();
}
