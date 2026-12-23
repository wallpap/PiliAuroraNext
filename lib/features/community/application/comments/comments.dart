import 'dart:async';

import 'package:fixnum/fixnum.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pili_aurora_next/features/community/application/comment_filter_settings.dart';
import 'package:pili_aurora_next/features/community/application/comments/comment_updates.dart';
import 'package:pili_aurora_next/features/community/data/comments/comments_repository.dart';
import 'package:pili_aurora_next/features/community/domain/comment.dart';
import 'package:pili_aurora_next/features/community/domain/comment_filter.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/features/community/domain/comments/reply_sort_type.dart';
import 'package:pili_aurora_next/features/account/application/account_providers.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/features/community/application/comments/comment_preferences.dart';
import 'package:pili_aurora_next/features/content_discovery/application/blocked_authors.dart';

export 'comment_updates.dart' show CommentTarget;

typedef CommentThread = ({int root, int? reply, int? dialog, int? seedAuthor});
typedef CommentsQuery = ({
  Object owner,
  CommentTarget target,
  CommentThread? thread,
});

const commentActions = CommentsRepository();

final commentsProvider = NotifierProvider.autoDispose
    .family<Comments, CommentsState, CommentsQuery>(Comments.new);

class CommentsState {
  const CommentsState({
    required this.source,
    required this.loading,
    required this.sort,
    this.subject,
    this.vote,
    this.root,
    this.count = -1,
    this.hasMore = true,
    this.busy = false,
    this.pageError,
  });

  final Object source;
  final LoadingState<List<CommentReply>> loading;
  final ReplySortType sort;
  final CommentSubject? subject;
  final CommentVoteCard? vote;
  final CommentReply? root;
  final int count;
  final bool hasMore;
  final bool busy;
  final Error? pageError;
  Int64? get upMid => subject?.upMid;
  bool get canLoadMore =>
      hasMore && !busy && pageError == null && loading is Success;
}

class _Owner {
  _Owner(this.account) : rules = CommentFilterSettings.readRules();
  final Account account;
  final CommentFilterRules rules;
  // 主评论请求使用 cursor，楼中楼和对话只发送 offset。
  final seenPages = <Object>{};
  Int64? cursor;
  String? offset;
  bool disposed = false;
  int? replyAnchor;
  List<({CommentChange change, bool countAdjusted})>? pendingChanges;
}

class Comments extends Notifier<CommentsState> {
  Comments(this.query);
  final CommentsQuery query;
  late _Owner _owner;
  late Object _accountGeneration;
  Object? _pinOperation;
  bool get _writingPin => identical(_pinOperation, _accountGeneration);
  late ReplySortType _sort;

  @override
  CommentsState build() {
    final account = ref.watch(mainAccountProvider);
    _accountGeneration = Object();
    _sort = query.thread == null
        ? CommentPreferences.defaultSort
        : CommentPreferences.threadSort;
    final owner = _owner = _Owner(account)..replyAnchor = query.thread?.reply;
    final blocks = BlockedAuthors.blocks.listen((change) {
      final current = _owner;
      if (_current(current) && identical(current.account, change.account)) {
        _applyBlock(change.mid);
      }
    });
    final updates = ref.read(commentUpdatesProvider).changes.listen((change) {
      final current = _owner;
      if (_current(current) && identical(current.account, change.account)) {
        _onChange(current, change);
      }
    });
    ref.onDispose(() {
      _owner.disposed = true;
      unawaited(blocks.cancel());
      unawaited(updates.cancel());
    });
    scheduleMicrotask(() {
      if (_current(owner)) unawaited(_load(owner, replacing: true));
    });
    return CommentsState(
      source: owner,
      loading: LoadingState.loading(),
      sort: _sort,
    );
  }

  bool _current(_Owner owner) =>
      !owner.disposed &&
      ref.mounted &&
      identical(owner, _owner) &&
      identical(owner.account, ref.read(mainAccountProvider));

  bool get checkCommentVisibility =>
      CommentPreferences.checkSendCriteria || sendVisibilityCheck;
  bool get sendVisibilityCheck => CommentPreferences.checkSendVisibility;

  Account get accountIdentity => _owner.account;

  bool isReplyBlocked(CommentReply reply) =>
      (_owner.account.isLogin &&
          BlockedAuthors.contains(reply.authorMid.toInt())) ||
      _owner.rules.matches(reply);

  CommentReply? _filterRoot(
    CommentReply? root,
    bool Function(CommentReply) isBlocked,
  ) {
    if (root == null || isBlocked(root)) return null;
    final replies = filterReplies(root.replies, isBlocked);
    return identical(replies, root.replies)
        ? root
        : root.copy(replies: replies);
  }

  void _applyBlock(int mid) {
    final before = state;
    final rows = before.loading.dataOrNull;
    bool isBlocked(CommentReply reply) => reply.authorMid.toInt() == mid;
    final filtered = rows == null ? null : filterReplies(rows, isBlocked);
    final root = _filterRoot(before.root, isBlocked);
    final hidesSeed = before.root == null && query.thread?.seedAuthor == mid;
    if (!hidesSeed &&
        identical(filtered, rows) &&
        identical(root, before.root)) {
      return;
    }
    _replaceSnapshot(
      before,
      loading: identical(filtered, rows)
          ? before.loading
          : Success(List.unmodifiable(filtered!)),
      root: root,
      count: before.count,
    );
  }

  bool Function() capture() {
    final generation = _accountGeneration;
    final account = _owner.account;
    return () =>
        ref.mounted &&
        identical(generation, _accountGeneration) &&
        identical(account, ref.read(mainAccountProvider));
  }

  Future<void> refresh({bool clear = false}) async {
    if (!_current(_owner)) return;
    _owner.disposed = true;
    final owner = _owner = _Owner(_owner.account);
    final previous = state;
    final rows = previous.loading.dataOrNull;
    state = CommentsState(
      source: owner,
      loading: clear
          ? LoadingState.loading()
          : rows == null
          ? previous.loading
          : Success(List.unmodifiable(filterReplies(rows, isReplyBlocked))),
      sort: _sort,
      count: previous.count,
      root: _filterRoot(previous.root, isReplyBlocked),
      subject: clear ? null : previous.subject,
      vote: clear ? null : previous.vote,
    );
    await _load(owner, replacing: true);
  }

  Future<void> toggleSort() async {
    if (state.busy || state.sort == ReplySortType.select) return;
    _sort = _sort == ReplySortType.hot ? .time : .hot;
    await refresh(clear: true);
  }

  Future<void> loadMore({bool retry = false}) async {
    final before = state;
    if (!_current(_owner) ||
        _writingPin ||
        before.busy ||
        !before.hasMore ||
        before.loading is! Success ||
        (!retry && before.pageError != null)) {
      return;
    }
    await _load(_owner, replacing: false);
  }

  Future<void> _load(_Owner owner, {required bool replacing}) async {
    final before = state;
    final changes = owner.pendingChanges = [];
    state = CommentsState(
      source: owner,
      loading: before.loading,
      sort: before.sort,
      count: before.count,
      subject: before.subject,
      vote: before.vote,
      root: before.root,
      hasMore: before.hasMore,
      busy: true,
    );
    final repository = ref.read(commentsRepositoryProvider);
    final minLevel = CommentPreferences.minimumUserLevel;
    final items = <CommentReply>[if (!replacing) ...?before.loading.dataOrNull];
    final seen = <Int64>{for (final item in items) item.id};
    var count = before.count;
    var subject = before.subject;
    var vote = before.vote;
    var root = before.root;
    var hasMore = before.hasMore;
    var sort = before.sort;
    var applied = false;
    Error? error;
    try {
      var remaining = 0;
      for (var attempt = 0; attempt < 5 && _current(owner); attempt++) {
        final thread = query.thread;
        final response = thread == null
            ? await repository.main(
                owner.account,
                query.target,
                _sort,
                owner.cursor,
                owner.offset,
              )
            : await repository.thread(
                owner.account,
                query.target,
                thread.root,
                thread.dialog,
                owner.replyAnchor,
                _sort,
                owner.offset,
              );
        if (!_current(owner)) return;
        if (response case Error failure) {
          error = failure;
          break;
        }
        final page = response.dataOrNull;
        if (page != null) {
          owner.replyAnchor = null;
          final first = replacing && !applied;
          owner
            ..cursor = page.cursor
            ..offset = page.offset;
          if (first) {
            subject = page.subject;
            vote = page.vote;
            root = page.root;
            if (thread == null && subject.title == ReplySortType.select.desc) {
              sort = .select;
            }
          }
          count = page.count;
          final rows = <CommentReply>[
            if (first)
              if (page.top case final top?)
                top.copy()..replyControl.isUpTop = true,
            ...page.rows.map((item) => item.copy()),
          ];
          final pageIds = <Int64>{};
          rows.removeWhere(
            (item) => seen.contains(item.id) || !pageIds.add(item.id),
          );
          final incoming = rows.length;
          final upMid = page.subject.upMid;
          filterRepliesByLevel(
            rows,
            minLevel,
            upMid == Int64.ZERO ? subject?.upMid : upMid,
          );
          final visible = filterReplies(rows, isReplyBlocked);
          seen.addAll(visible.map((item) => item.id));
          items.addAll(visible);
          hasMore =
              !page.isEnd &&
              owner.seenPages.add(thread == null ? page.cursor : page.offset) &&
              (minLevel > 0 || count < 0 || items.length < count);
          applied = true;
          remaining = remaining > 0
              ? remaining - visible.length
              : incoming - visible.length;
          if (!hasMore || (visible.isNotEmpty && remaining <= 0)) break;
          if (attempt == 4) error = const Error('连续多页无可展示评论，点击继续加载');
        } else {
          error = const Error('评论请求没有返回结果');
          break;
        }
      }
    } catch (cause, stack) {
      error = Error.fromException(cause, stack);
    }
    if (!_current(owner)) return;
    owner.pendingChanges = null;
    var snapshot = CommentsState(
      source: owner,
      loading: replacing && !applied && error != null
          ? error
          : Success(
              // 本轮规则固定，新页已完成关键词过滤。仅复查请求期间可能变化的黑名单。
              List.unmodifiable(
                owner.account.isLogin && BlockedAuthors.hasBlockedAuthors
                    ? filterReplies(
                        items,
                        (row) => BlockedAuthors.contains(row.authorMid.toInt()),
                      )
                    : items,
              ),
            ),
      sort: sort,
      count: count,
      subject: subject,
      vote: vote,
      root: _filterRoot(root, isReplyBlocked),
      hasMore: hasMore,
      pageError: !replacing || applied ? error : null,
    );
    // A response that started before a write can still carry the old replies.
    final changedRoots = <Int64>{};
    for (final entry in changes) {
      snapshot = _applyChange(snapshot, entry.change);
      if (!replacing) continue;
      final root = switch (entry.change) {
        CommentPublished(:final root) => root,
        CommentDeleted(:final reply) => reply.rootId,
        CommentReacted() => null,
      };
      if (root != null) changedRoots.add(root);
    }
    final countAdjusted = changes.any((entry) => entry.countAdjusted);
    if (countAdjusted || changedRoots.isNotEmpty) {
      // A replacement response may already count writes outside its preview.
      final confirmed = state;
      final counts = {
        for (final row in [
          if (query.thread == null) ...?confirmed.loading.dataOrNull,
          ?confirmed.root,
        ])
          if (changedRoots.contains(row.id)) row.id: row.count,
      };
      CommentReply restoreCount(CommentReply row) {
        final count = counts[row.id];
        return count == null || count == row.count
            ? row
            : (row.copy(replies: row.replies)..count = count);
      }

      final rows = snapshot.loading.dataOrNull;
      snapshot = _snapshot(
        snapshot,
        loading: counts.isEmpty || query.thread != null || rows == null
            ? snapshot.loading
            : Success(List.unmodifiable(_updateRows(rows, restoreCount))),
        root: switch (snapshot.root) {
          final root? => restoreCount(root),
          null => null,
        },
        count: countAdjusted ? confirmed.count : snapshot.count,
      );
    }
    state = snapshot;
  }

  bool _matchesTarget(CommentReply reply, CommentTarget target) =>
      reply.oid.toInt() == target.oid && reply.type.toInt() == target.type;

  void _onChange(_Owner owner, CommentChange change) {
    final before = state;
    if (change case CommentPublished(reply: null)) {
      final thread = query.thread;
      final root = before.loading.dataOrNull?.any(
        (row) => row.id == change.root && _matchesTarget(row, change.target),
      );
      if ((change.target == query.target || root == true) &&
          (thread == null || change.root?.toInt() == thread.root) &&
          (thread?.dialog == null ||
              change.dialog?.toInt() == thread?.dialog)) {
        unawaited(refresh());
      }
      return;
    }
    final updated = _applyChange(before, change);
    if (change.target == query.target || !identical(updated, before)) {
      owner.pendingChanges?.add((
        change: change,
        countAdjusted: before.count != updated.count,
      ));
    }
    if (!identical(updated, before)) state = updated;
  }

  CommentsState _applyChange(CommentsState before, CommentChange change) =>
      switch (change) {
        CommentReacted() => _applyReaction(before, change),
        CommentPublished() => _applyPublished(before, change),
        CommentDeleted() => _applyDeleted(before, change),
      };

  CommentsState _applyReaction(CommentsState before, CommentReacted change) {
    CommentReply update(CommentReply reply) {
      if (reply.id == change.id && _matchesTarget(reply, change.target)) {
        final updated = reply.copy(replies: reply.replies);
        return change.applyTo(updated) ? updated : reply;
      }
      final previews = _updateRows(reply.replies, update);
      return identical(previews, reply.replies)
          ? reply
          : reply.copy(replies: previews);
    }

    final rows = before.loading.dataOrNull;
    final updated = rows == null ? null : _updateRows(rows, update);
    final root = before.root;
    final updatedRoot = root == null ? null : update(root);
    if (identical(rows, updated) && identical(root, updatedRoot)) return before;
    return _snapshot(
      before,
      loading: identical(rows, updated)
          ? before.loading
          : Success(List.unmodifiable(updated!)),
      root: updatedRoot,
      count: before.count,
    );
  }

  List<CommentReply> _updateRows(
    List<CommentReply> rows,
    CommentReply Function(CommentReply) update,
  ) {
    List<CommentReply>? updated;
    for (var i = 0; i < rows.length; i++) {
      final next = update(rows[i]);
      if (!identical(next, rows[i])) (updated ??= [...rows])[i] = next;
    }
    return updated ?? rows;
  }

  void published(CommentReply? item, {CommentReply? parent}) {
    if (!_current(_owner)) return;
    if ((parent != null && isReplyBlocked(parent)) ||
        (item != null && isReplyBlocked(item))) {
      return;
    }
    final thread = query.thread;
    final root = switch ((thread, parent)) {
      (final thread?, _) => Int64(thread.root),
      (_, final parent?) => parent.root == Int64.ZERO ? parent.id : parent.root,
      _ => null,
    };
    final dialog =
        thread?.dialog ??
        (parent != null && parent.dialog != Int64.ZERO
            ? parent.dialog.toInt()
            : null);
    final rows = state.loading.dataOrNull;
    final reload =
        item != null &&
        !state.busy &&
        (rows == null ||
            (parent != null &&
                parent.id.toInt() != thread?.root &&
                !rows.any((row) => row.id == parent.id)));
    ref
        .read(commentUpdatesProvider)
        .confirmed(
          CommentPublished(
            _owner.account,
            parent == null
                ? query.target
                : (oid: parent.oid.toInt(), type: parent.type.toInt()),
            reply: item,
            root: root,
            parent: parent?.id,
            dialog: item != null && item.dialog != Int64.ZERO
                ? item.dialog
                : dialog == null
                ? null
                : Int64(dialog),
          ),
        );
    if (reload) unawaited(refresh());
  }

  CommentsState _applyPublished(CommentsState before, CommentPublished change) {
    final item = change.reply!;
    final current = before.loading.dataOrNull;
    if (current == null || isReplyBlocked(item)) return before;
    final items = [...current];
    var root = before.root;
    if (query.thread case final thread?) {
      if (query.target != change.target ||
          change.root?.toInt() != thread.root ||
          (thread.dialog != null && change.dialog?.toInt() != thread.dialog) ||
          items.any((row) => row.id == item.id)) {
        return before;
      }
      final index = items.indexWhere((row) => row.id == change.parent);
      items.insert(index + 1, item.copy());
      if (root != null) root = _withNewReply(root, item);
    } else if (change.root == null) {
      if (query.target != change.target ||
          items.any((row) => row.id == item.id)) {
        return before;
      }
      items.insert(
        items.firstOrNull?.replyControl.isUpTop == true ? 1 : 0,
        item.copy(),
      );
    } else {
      final index = items.indexWhere(
        (row) => row.id == change.root && _matchesTarget(row, change.target),
      );
      if (index < 0) return before;
      final updated = _withNewReply(items[index], item);
      if (identical(updated, items[index])) return before;
      items[index] = updated;
    }
    return _snapshot(
      before,
      loading: Success(List.unmodifiable(items)),
      root: root,
      count: before.count < 0 ? before.count : before.count + 1,
    );
  }

  CommentReply _withNewReply(CommentReply root, CommentReply item) {
    if (root.replies.any((row) => row.id == item.id)) return root;
    return root.copy(replies: [...root.replies, item.copy()])
      ..count += Int64.ONE;
  }

  CommentsState _applyDeleted(CommentsState before, CommentDeleted change) {
    final item = change.reply;
    final current = before.loading.dataOrNull;
    if (current == null) return before;
    final items = [...current];
    var root = before.root;
    final thread = query.thread;
    final index = items.indexWhere(
      (row) => row.id == item.id && _matchesTarget(row, change.target),
    );
    if (thread != null) {
      if (query.target != change.target) return before;
      if (item.id.toInt() == thread.root) {
        return _snapshot(
          before,
          loading: const Success([]),
          root: null,
          count: 0,
          hasMore: false,
        );
      }
      if (index >= 0) {
        items.removeAt(index);
      } else if (thread.dialog != null || item.root.toInt() != thread.root) {
        return before;
      }
      if (root != null) root = _withoutReply(root, item.id);
    } else if (index >= 0) {
      items.removeAt(index);
    } else {
      final parent = items.indexWhere(
        (row) =>
            _matchesTarget(row, change.target) &&
            (row.id == item.root ||
                row.replies.any((child) => child.id == item.id)),
      );
      if (parent < 0) return before;
      items[parent] = _withoutReply(items[parent], item.id);
    }
    return _snapshot(
      before,
      loading: Success(List.unmodifiable(items)),
      root: root,
      count: before.count > 0 ? before.count - 1 : before.count,
    );
  }

  CommentReply _withoutReply(CommentReply root, Int64 id) =>
      root.copy(replies: root.replies.where((reply) => reply.id != id).toList())
        ..count = root.count > Int64.ZERO ? root.count - Int64.ONE : root.count;

  void remove(CommentReply item, int? childIndex) {
    if (!_current(_owner)) return;
    final current = state.loading.dataOrNull;
    if (current == null) return;
    final index = current.indexWhere((row) => row.id == item.id);
    if (index < 0) return;
    if (childIndex != null &&
        (!identical(item, current[index]) ||
            childIndex < 0 ||
            childIndex >= item.replies.length)) {
      return;
    }
    if (state.busy) {
      unawaited(refresh());
      return;
    }
    final items = [...current];
    if (childIndex == null) {
      items.removeAt(index);
    } else {
      final updated = item.copy()..replies.removeAt(childIndex);
      if (updated.count > Int64.ZERO) updated.count -= Int64.ONE;
      items[index] = updated;
    }
    _replace(items, state.count > 0 ? state.count - 1 : state.count);
  }

  Future<LoadingState<void>?> togglePinned(
    CommentReply item, {
    CommentTarget? target,
  }) async {
    final owner = _owner;
    if (!_current(owner) ||
        _writingPin ||
        state.loading.dataOrNull?.any((row) => identical(row, item)) != true) {
      return null;
    }
    final isPinned = item.replyControl.isUpTop;
    final generation = _accountGeneration;
    final current = capture();
    _pinOperation = generation;
    try {
      final result = await ref
          .read(commentsRepositoryProvider)
          .togglePinned(owner.account, target ?? query.target, item);
      if (!current()) return null;
      final items = [...?state.loading.dataOrNull];
      final index = items.indexWhere((row) => row.id == item.id);
      if (result.isSuccess && (!_current(owner) || state.busy || index < 0)) {
        unawaited(refresh());
        return result;
      }
      if (result.isSuccess) {
        final updated = items[index].copy()..replyControl.isUpTop = !isPinned;
        items[index] = updated;
        if (!isPinned) {
          for (var i = 0; i < items.length; i++) {
            if (i != index && items[i].replyControl.isUpTop) {
              items[i] = items[i].copy()..replyControl.isUpTop = false;
            }
          }
          if (index != 0) items.insert(0, items.removeAt(index));
        }
        _replace(items, state.count);
      }
      return result;
    } finally {
      if (identical(_pinOperation, generation)) _pinOperation = null;
    }
  }

  void _replace(List<CommentReply> items, int count) {
    final before = state;
    _replaceSnapshot(
      before,
      loading: Success(List.unmodifiable(items)),
      root: before.root,
      count: count,
    );
  }

  void _replaceSnapshot(
    CommentsState before, {
    required LoadingState<List<CommentReply>> loading,
    required CommentReply? root,
    required int count,
  }) => state = _snapshot(before, loading: loading, root: root, count: count);

  CommentsState _snapshot(
    CommentsState before, {
    required LoadingState<List<CommentReply>> loading,
    required CommentReply? root,
    required int count,
    bool? hasMore,
  }) => CommentsState(
    source: before.source,
    loading: loading,
    sort: before.sort,
    count: count,
    subject: before.subject,
    vote: before.vote,
    root: root,
    hasMore: hasMore ?? before.hasMore,
    busy: before.busy,
    pageError: before.pageError,
  );
}
