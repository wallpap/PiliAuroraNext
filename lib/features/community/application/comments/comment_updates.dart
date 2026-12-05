import 'dart:async';

import 'package:fixnum/fixnum.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pili_aurora_next/features/account/application/account.dart';
import 'package:pili_aurora_next/features/community/domain/comment.dart';

typedef CommentTarget = ({int oid, int type});

sealed class CommentChange {
  const CommentChange(this.account, this.target);

  final Account account;
  final CommentTarget target;
}

final class CommentPublished extends CommentChange {
  const CommentPublished(
    super.account,
    super.target, {
    required this.reply,
    required this.root,
    required this.parent,
    required this.dialog,
  });

  final CommentReply? reply;
  final Int64? root;
  final Int64? parent;
  final Int64? dialog;
}

final class CommentDeleted extends CommentChange {
  CommentDeleted(Account account, this.reply)
    : super(account, (oid: reply.oid.toInt(), type: reply.type.toInt()));

  final CommentReply reply;
}

final class CommentReacted extends CommentChange {
  CommentReacted(Account account, CommentReply reply, this.action)
    : id = reply.id,
      super(account, (oid: reply.oid.toInt(), type: reply.type.toInt()));

  final Int64 id;
  final Int64 action;

  bool applyTo(CommentReply reply) {
    final before = reply.replyControl.action;
    if (before == action) return false;
    if (before == Int64.ONE && reply.like > Int64.ZERO) reply.like -= Int64.ONE;
    if (action == Int64.ONE) reply.like += Int64.ONE;
    reply.replyControl.action = action;
    return true;
  }
}

/// Shares confirmed writes between active comment queries in the same scope.
final class CommentUpdates {
  final _changes = StreamController<CommentChange>.broadcast(sync: true);
  Stream<CommentChange> get changes => _changes.stream;

  void confirmed(CommentChange change) {
    if (!_changes.isClosed) _changes.add(change);
  }
}

final commentUpdatesProvider = Provider((ref) {
  final updates = CommentUpdates();
  ref.onDispose(() => unawaited(updates._changes.close()));
  return updates;
});
