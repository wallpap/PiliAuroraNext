import 'dart:async';
import 'dart:math' show max;

import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/features/community/presentation/publish_panel_type.dart';
import 'package:pili_aurora_next/services/logger.dart';
import 'package:pili_aurora_next/services/settings/storage.dart';
import 'package:pili_aurora_next/services/settings/storage_key.dart';

class PublishBottomPanel extends StatefulWidget {
  const PublishBottomPanel({
    super.key,
    required this.inputFocus,
    required this.panelType,
    required this.minimumPanelHeight,
    required this.color,
    required this.buildPanel,
    required this.onKeyboardVisibilityChanged,
  });

  final FocusNode inputFocus;
  final ValueListenable<PanelType> panelType;
  final double minimumPanelHeight;
  final Color color;
  final Widget Function(PanelType type, double height) buildPanel;
  final ValueChanged<bool> onKeyboardVisibilityChanged;

  @override
  State<PublishBottomPanel> createState() => _PublishBottomPanelState();
}

class _PublishBottomPanelState extends State<PublishBottomPanel> {
  late PanelType _type = widget.panelType.value;
  String? _heightKey;
  double _uiScale = 1;
  double _inset = 0;
  double _safeBottom = 0;
  double _knownHeight = 0;
  double _heldHeight = 0;
  Timer? _saveHeight;
  Timer? _releaseHold;

  bool get _isCustomPanel => _type == .emoji || _type == .more;
  double get _customHeight => max(widget.minimumPanelHeight, _knownHeight);

  @override
  void initState() {
    super.initState();
    widget.panelType.addListener(_changePanel);
  }

  @override
  void didUpdateWidget(PublishBottomPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.panelType != widget.panelType) {
      oldWidget.panelType.removeListener(_changePanel);
      _type = widget.panelType.value;
      widget.panelType.addListener(_changePanel);
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _safeBottom = MediaQuery.viewPaddingOf(context).bottom;
    final scale =
        MediaQuery.devicePixelRatioOf(context) /
        View.of(context).devicePixelRatio;
    final key = MediaQuery.orientationOf(context) == .portrait
        ? LocalCacheKey.publishKeyboardPortrait
        : LocalCacheKey.publishKeyboardLandscape;
    if (_heightKey != key || scale != _uiScale) {
      _saveHeight?.cancel();
      _heightKey = key;
      _uiScale = scale;
      final saved = GStorage.localCache.get(key);
      _knownHeight = saved is num && saved.isFinite && saved > 0
          ? saved / scale
          : 0;
    }
    final previous = _inset;
    _inset = MediaQuery.viewInsetsOf(context).bottom;
    if (previous == _inset) return;
    _saveHeight?.cancel();
    final visible = _inset > 0;
    if (visible && !_isCustomPanel && widget.inputFocus.hasFocus) {
      if (_inset >= _heldHeight) _clearHold();
      _knownHeight = max(_knownHeight, _inset);
      _rememberHeight(key, _inset, scale);
    }
    if ((previous > 0) != visible) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted &&
            widget.inputFocus.hasFocus &&
            !_isCustomPanel &&
            (_inset > 0) == visible) {
          widget.onKeyboardVisibilityChanged(visible);
        }
      });
    }
  }

  void _rememberHeight(String key, double height, double scale) {
    // IME animations deliver several metrics updates. Persist the settled size.
    _saveHeight = Timer(const Duration(milliseconds: 180), () async {
      if (!mounted || !widget.inputFocus.hasFocus || _isCustomPanel) return;
      _knownHeight = height;
      final unscaled = height * scale;
      try {
        if (GStorage.localCache.get(key) != unscaled) {
          await GStorage.localCache.put(key, unscaled);
        }
      } catch (error, stack) {
        logger.w('保存键盘高度失败', error: error.runtimeType, stackTrace: stack);
      }
    });
  }

  void _clearHold() {
    _releaseHold?.cancel();
    _heldHeight = 0;
  }

  void _changePanel() {
    final wasCustom = _isCustomPanel;
    _type = widget.panelType.value;
    _clearHold();
    if (wasCustom &&
        _type == .keyboard &&
        _inset == 0 &&
        Theme.of(context).platform == TargetPlatform.android) {
      _heldHeight = _customHeight;
      // A hardware keyboard may keep focus without producing an IME inset.
      _releaseHold = Timer(const Duration(milliseconds: 350), () {
        setState(_clearHold);
      });
    }
    setState(() {});
  }

  @override
  void dispose() {
    widget.panelType.removeListener(_changePanel);
    _saveHeight?.cancel();
    _releaseHold?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final height = switch (_type) {
      .emoji || .more => _customHeight,
      .keyboard => max(_safeBottom, max(_inset, _heldHeight)),
      .none => _safeBottom,
    };
    return AnimatedContainer(
      alignment: Alignment.topCenter,
      duration: _inset > 0 || _heldHeight > 0
          ? Duration.zero
          : const Duration(milliseconds: 160),
      clipBehavior: Clip.hardEdge,
      decoration: BoxDecoration(color: widget.color),
      width: double.infinity,
      height: height,
      child: _isCustomPanel ? widget.buildPanel(_type, height) : null,
    );
  }
}
