// Copyright 2014 The Flutter Authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

part of 'editable_text.dart';

// Signature for a function that determines the target location of the given
// [TextPosition] after applying the given [TextBoundary].
typedef _ApplyTextBoundary = TextPosition Function(
  TextPosition,
  bool,
  TextBoundary,
);

/// A text boundary that uses code points as logical boundaries.
///
/// A code point represents a single character. This may be smaller than what is
/// represented by a user-perceived character, or grapheme. For example, a
/// single grapheme (in this case a Unicode extended grapheme cluster) like
/// "👨‍👩‍👦" consists of five code points: the man emoji, a zero
/// width joiner, the woman emoji, another zero width joiner, and the boy emoji.
/// The [String] has a length of eight because each emoji consists of two code
/// units.
///
/// Code units are the units by which Dart's String class is measured, which is
/// encoded in UTF-16.
///
/// See also:
///
///  * [String.runes], which deals with code points like this class.
///  * [Characters], which deals with graphemes.
///  * [CharacterBoundary], which is a [TextBoundary] like this class, but whose
///    boundaries are graphemes instead of code points.
class _CodePointBoundary extends TextBoundary {
  const _CodePointBoundary(this._text);

  final String _text;

  // Returns true if the given position falls in the center of a surrogate pair.
  bool _breaksSurrogatePair(int position) {
    assert(position > 0 && position < _text.length && _text.length > 1);
    return TextPainter.isHighSurrogate(_text.codeUnitAt(position - 1)) &&
        TextPainter.isLowSurrogate(_text.codeUnitAt(position));
  }

  @override
  int? getLeadingTextBoundaryAt(int position) {
    if (_text.isEmpty || position < 0) {
      return null;
    }
    if (position == 0) {
      return 0;
    }
    if (position >= _text.length) {
      return _text.length;
    }
    if (_text.length <= 1) {
      return position;
    }

    return _breaksSurrogatePair(position) ? position - 1 : position;
  }

  @override
  int? getTrailingTextBoundaryAt(int position) {
    if (_text.isEmpty || position >= _text.length) {
      return null;
    }
    if (position < 0) {
      return 0;
    }
    if (position == _text.length - 1) {
      return _text.length;
    }
    if (_text.length <= 1) {
      return position;
    }

    return _breaksSurrogatePair(position + 1) ? position + 2 : position + 1;
  }
}

// -------------------------------  Text Actions -------------------------------
class _DeleteTextAction<T extends DirectionalTextEditingIntent>
    extends ContextAction<T> {
  _DeleteTextAction(this.state, this.getTextBoundary, this._applyTextBoundary);

  final EditableTextState state;
  final TextBoundary Function() getTextBoundary;
  final _ApplyTextBoundary _applyTextBoundary;

  void _hideToolbarIfTextChanged(ReplaceTextIntent intent) {
    if (state._selectionOverlay == null ||
        !state.selectionOverlay!.toolbarIsVisible) {
      return;
    }
    final TextEditingValue oldValue = intent.currentTextEditingValue;
    final TextEditingValue newValue = intent.currentTextEditingValue.replaced(
      intent.replacementRange,
      intent.replacementText,
    );
    if (oldValue.text != newValue.text) {
      // Hide the toolbar if the text was changed, but only hide the toolbar
      // overlay; the selection handle's visibility will be handled
      // by `_handleSelectionChanged`.
      state.hideToolbar(false);
    }
  }

  @override
  Object? invoke(T intent, [BuildContext? context]) {
    final TextSelection selection = state._value.selection;
    if (!selection.isValid) {
      return null;
    }
    assert(selection.isValid);
    // Expands the selection to ensure the range covers full graphemes.
    final TextBoundary atomicBoundary = state._characterBoundary();
    if (!selection.isCollapsed) {
      // Expands the selection to ensure the range covers full graphemes.
      final range = TextRange(
        start:
            atomicBoundary.getLeadingTextBoundaryAt(selection.start) ??
            state._value.text.length,
        end: atomicBoundary.getTrailingTextBoundaryAt(selection.end - 1) ?? 0,
      );
      final replaceTextIntent = ReplaceTextIntent(
        state._value,
        '',
        range,
        SelectionChangedCause.keyboard,
      );
      _hideToolbarIfTextChanged(replaceTextIntent);
      return Actions.invoke(context!, replaceTextIntent);
    }

    final int target = _applyTextBoundary(
      selection.base,
      intent.forward,
      getTextBoundary(),
    ).offset;

    final TextRange rangeToDelete = TextSelection(
      baseOffset: intent.forward
          ? atomicBoundary.getLeadingTextBoundaryAt(selection.baseOffset) ??
                state._value.text.length
          : atomicBoundary.getTrailingTextBoundaryAt(
                  selection.baseOffset - 1,
                ) ??
                0,
      extentOffset: target,
    );
    final replaceTextIntent = ReplaceTextIntent(
      state._value,
      '',
      rangeToDelete,
      SelectionChangedCause.keyboard,
    );
    _hideToolbarIfTextChanged(replaceTextIntent);
    return Actions.invoke(context!, replaceTextIntent);
  }

  @override
  bool get isActionEnabled =>
      !state.widget.readOnly && state._value.selection.isValid;
}

class _UpdateTextSelectionAction<T extends DirectionalCaretMovementIntent>
    extends ContextAction<T> {
  _UpdateTextSelectionAction(
    this.state,
    this.getTextBoundary,
    this.applyTextBoundary, {
    required this.ignoreNonCollapsedSelection,
    this.isExpand = false,
    this.extentAtIndex = false,
  });

  final EditableTextState state;
  final bool ignoreNonCollapsedSelection;
  final bool isExpand;
  final bool extentAtIndex;
  final TextBoundary Function() getTextBoundary;
  final _ApplyTextBoundary applyTextBoundary;

  static const int newlineCodeUnit = 10;

  // Returns true iff the given position is at a wordwrap boundary in the
  // upstream position.
  bool _isAtWordwrapUpstream(TextPosition position) {
    final end = TextPosition(
      offset: state.renderEditable.getLineAtOffset(position).end,
      affinity: TextAffinity.upstream,
    );
    return end == position &&
        end.offset != state.textEditingValue.text.length &&
        state.textEditingValue.text.codeUnitAt(position.offset) !=
            newlineCodeUnit;
  }

  // Returns true if the given position at a wordwrap boundary in the
  // downstream position.
  bool _isAtWordwrapDownstream(TextPosition position) {
    final start = TextPosition(
      offset: state.renderEditable.getLineAtOffset(position).start,
    );
    return start == position &&
        start.offset != 0 &&
        state.textEditingValue.text.codeUnitAt(position.offset - 1) !=
            newlineCodeUnit;
  }

  @override
  Object? invoke(T intent, [BuildContext? context]) {
    final TextSelection selection = state._value.selection;
    assert(selection.isValid);

    final bool collapseSelection =
        intent.collapseSelection || !state.widget.selectionEnabled;
    if (!selection.isCollapsed &&
        !ignoreNonCollapsedSelection &&
        collapseSelection) {
      return Actions.invoke(
        context!,
        UpdateSelectionIntent(
          state._value,
          TextSelection.collapsed(
            offset: intent.forward ? selection.end : selection.start,
          ),
          SelectionChangedCause.keyboard,
        ),
      );
    }

    TextPosition extent = selection.extent;
    // If continuesAtWrap is true extent and is at the relevant wordwrap, then
    // move it just to the other side of the wordwrap.
    if (intent.continuesAtWrap) {
      if (intent.forward && _isAtWordwrapUpstream(extent)) {
        extent = TextPosition(offset: extent.offset);
      } else if (!intent.forward && _isAtWordwrapDownstream(extent)) {
        extent = TextPosition(
          offset: extent.offset,
          affinity: TextAffinity.upstream,
        );
      }
    }

    final bool shouldTargetBase =
        isExpand &&
        (intent.forward
            ? selection.baseOffset > selection.extentOffset
            : selection.baseOffset < selection.extentOffset);
    final TextPosition newExtent = applyTextBoundary(
      shouldTargetBase ? selection.base : extent,
      intent.forward,
      getTextBoundary(),
    );
    final TextSelection newSelection =
        collapseSelection ||
            (!isExpand && newExtent.offset == selection.baseOffset)
        ? TextSelection.fromPosition(newExtent)
        : isExpand
        ? selection.expandTo(newExtent, extentAtIndex || selection.isCollapsed)
        : selection.extendTo(newExtent);

    final bool shouldCollapseToBase =
        intent.collapseAtReversal &&
        (selection.baseOffset - selection.extentOffset) *
                (selection.baseOffset - newSelection.extentOffset) <
            0;
    final newRange = shouldCollapseToBase
        ? TextSelection.fromPosition(selection.base)
        : newSelection;
    return Actions.invoke(
      context!,
      UpdateSelectionIntent(
        state._value,
        newRange,
        SelectionChangedCause.keyboard,
      ),
    );
  }

  @override
  bool get isActionEnabled {
    if (kIsWeb &&
        state.widget.selectionEnabled &&
        state._value.composing.isValid) {
      return false;
    }

    return state._value.selection.isValid;
  }
}

class _UpdateTextSelectionVerticallyAction<
  T extends DirectionalCaretMovementIntent
>
    extends ContextAction<T> {
  _UpdateTextSelectionVerticallyAction(this.state);

  final EditableTextState state;

  VerticalCaretMovementRun? _verticalMovementRun;
  TextSelection? _runSelection;

  void stopCurrentVerticalRunIfSelectionChanges() {
    final TextSelection? runSelection = _runSelection;
    if (runSelection == null) {
      assert(_verticalMovementRun == null);
      return;
    }
    _runSelection = state._value.selection;
    final TextSelection currentSelection = state.widget.controller.selection;
    final bool continueCurrentRun =
        currentSelection.isValid &&
        currentSelection.isCollapsed &&
        currentSelection.baseOffset == runSelection.baseOffset &&
        currentSelection.extentOffset == runSelection.extentOffset;
    if (!continueCurrentRun) {
      _verticalMovementRun = null;
      _runSelection = null;
    }
  }

  @override
  void invoke(T intent, [BuildContext? context]) {
    assert(state._value.selection.isValid);

    final bool collapseSelection =
        intent.collapseSelection || !state.widget.selectionEnabled;
    final TextEditingValue value = state._textEditingValueforTextLayoutMetrics;
    if (!value.selection.isValid) {
      return;
    }

    if (_verticalMovementRun?.isValid == false) {
      _verticalMovementRun = null;
      _runSelection = null;
    }

    final VerticalCaretMovementRun currentRun =
        _verticalMovementRun ??
        state.renderEditable.startVerticalCaretMovement(
          state.renderEditable.selection!.extent,
        );

    final bool shouldMove =
        intent is ExtendSelectionVerticallyToAdjacentPageIntent
        ? currentRun.moveByOffset(
            (intent.forward ? 1.0 : -1.0) * state.renderEditable.size.height,
          )
        : intent.forward
        ? currentRun.moveNext()
        : currentRun.movePrevious();
    final TextPosition newExtent = shouldMove
        ? currentRun.current
        : intent.forward
        ? TextPosition(offset: value.text.length)
        : const TextPosition(offset: 0);
    final TextSelection newSelection = collapseSelection
        ? TextSelection.fromPosition(newExtent)
        : value.selection.extendTo(newExtent);

    Actions.invoke(
      context!,
      UpdateSelectionIntent(
        value,
        newSelection,
        SelectionChangedCause.keyboard,
      ),
    );
    if (state._value.selection == newSelection) {
      _verticalMovementRun = currentRun;
      _runSelection = newSelection;
    }
  }

  @override
  bool get isActionEnabled {
    if (kIsWeb &&
        state.widget.selectionEnabled &&
        state._value.composing.isValid) {
      return false;
    }

    return state._value.selection.isValid;
  }
}

class _WebComposingDisablingCallbackAction<T extends Intent>
    extends CallbackAction<T> {
  _WebComposingDisablingCallbackAction(this.state, {required super.onInvoke});

  final EditableTextState state;

  @override
  bool get isActionEnabled {
    if (kIsWeb &&
        state.widget.selectionEnabled &&
        state._value.composing.isValid) {
      return false;
    }

    return super.isActionEnabled;
  }
}

class _SelectAllAction extends ContextAction<SelectAllTextIntent> {
  _SelectAllAction(this.state);

  final EditableTextState state;

  @override
  Object? invoke(SelectAllTextIntent intent, [BuildContext? context]) {
    if (!state.widget.selectionEnabled) {
      return null;
    }

    return Actions.invoke(
      context!,
      UpdateSelectionIntent(
        state._value,
        TextSelection(baseOffset: 0, extentOffset: state._value.text.length),
        intent.cause,
      ),
    );
  }
}

class _CopySelectionAction extends ContextAction<CopySelectionTextIntent> {
  _CopySelectionAction(this.state);

  final EditableTextState state;

  @override
  void invoke(CopySelectionTextIntent intent, [BuildContext? context]) {
    if (!state._value.selection.isValid || state._value.selection.isCollapsed) {
      return;
    }

    if (!state.widget.selectionEnabled) {
      return;
    }

    if (intent.collapseSelection) {
      state.cutSelection(intent.cause);
    } else {
      state.copySelection(intent.cause);
    }
  }
}

class _PasteSelectionAction extends ContextAction<PasteTextIntent> {
  _PasteSelectionAction(this.state);

  final EditableTextState state;

  @override
  void invoke(PasteTextIntent intent, [BuildContext? context]) {
    if (!state.widget.selectionEnabled) {
      return;
    }

    state._pasteTextWithReporting(intent.cause);
  }
}

/// A [ClipboardStatusNotifier] whose [value] is hardcoded to
/// [ClipboardStatus.pasteable].
///
/// Useful to avoid showing a permission dialog on web, which happens when
/// [Clipboard.hasStrings] is called.
class _WebClipboardStatusNotifier extends ClipboardStatusNotifier {
  @override
  ClipboardStatus value = ClipboardStatus.pasteable;

  @override
  Future<void> update() {
    return Future<void>.value();
  }
}

class _EditableTextTapOutsideAction
    extends ContextAction<EditableTextTapOutsideIntent> {
  _EditableTextTapOutsideAction();

  @override
  void invoke(EditableTextTapOutsideIntent intent, [BuildContext? context]) {
    // The focus dropping behavior is only present on desktop platforms.
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
      case TargetPlatform.iOS:
      case TargetPlatform.fuchsia:
        // On mobile platforms, we don't unfocus on touch events unless they're
        // in the web browser, but we do unfocus for all other kinds of events.
        switch (intent.pointerDownEvent.kind) {
          case ui.PointerDeviceKind.touch:
            if (kIsWeb) {
              intent.focusNode.unfocus();
            }
          case ui.PointerDeviceKind.mouse:
          case ui.PointerDeviceKind.stylus:
          case ui.PointerDeviceKind.invertedStylus:
          case ui.PointerDeviceKind.unknown:
            intent.focusNode.unfocus();
          case ui.PointerDeviceKind.trackpad:
            throw UnimplementedError(
              'Unexpected pointer down event for trackpad',
            );
        }
      case TargetPlatform.linux:
      case TargetPlatform.macOS:
      case TargetPlatform.windows:
        intent.focusNode.unfocus();
    }
  }
}

class _EditableTextTapUpOutsideAction
    extends ContextAction<EditableTextTapUpOutsideIntent> {
  _EditableTextTapUpOutsideAction();

  @override
  void invoke(EditableTextTapUpOutsideIntent intent, [BuildContext? context]) {
    // The default action is a no-op.
  }
}
