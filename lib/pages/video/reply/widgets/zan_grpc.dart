import 'package:pili_aurora_next/features/community/domain/comment.dart';
import 'package:pili_aurora_next/features/community/application/comments/comment_actions.dart';
import 'package:pili_aurora_next/features/community/application/comments/comment_updates.dart';
import 'package:pili_aurora_next/http/loading_state.dart';
import 'package:pili_aurora_next/features/account/application/account_scope.dart';
import 'package:pili_aurora_next/services/feedback/feed_back.dart';
import 'package:pili_aurora_next/core/text/number_format.dart';
import 'package:fixnum/fixnum.dart' as $fixnum;
import 'package:flutter_smart_dialog/flutter_smart_dialog.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:font_awesome_flutter/font_awesome_flutter.dart';
import 'package:material_ui/material_ui.dart';

class ZanButtonGrpc extends StatefulWidget {
  const ZanButtonGrpc({
    super.key,
    required this.replyItem,
    this.onUpdate,
  });

  final CommentReply replyItem;
  final VoidCallback? onUpdate;

  @override
  State<ZanButtonGrpc> createState() => _ZanButtonGrpcState();
}

class _ZanButtonGrpcState extends State<ZanButtonGrpc> {
  bool _processing = false;

  Future<void> _react({required bool like}) async {
    if (_processing) return;
    final identity = AccountScope.capture();
    final account = identity.account;
    if (!account.isLogin) {
      SmartDialog.showToast('请先登录');
      return;
    }
    final item = widget.replyItem;
    setState(() => _processing = true);
    feedBack();
    try {
      final result = await CommentActions.react(
        account,
        item,
        updates: ProviderScope.containerOf(
          context,
          listen: false,
        ).read(commentUpdatesProvider),
        like: like,
        isCurrent: () =>
            mounted && identity.isCurrent && identical(item, widget.replyItem),
      );
      if (result == null ||
          !mounted ||
          !identity.isCurrent ||
          !identical(item, widget.replyItem)) {
        return;
      }
      if (result case Success(response: final action)) {
        SmartDialog.showToast(
          action == $fixnum.Int64.ZERO
              ? (like ? '取消赞' : '取消踩')
              : (like ? '点赞成功' : '点踩成功'),
        );
        widget.onUpdate?.call();
      } else {
        result.toast();
      }
    } finally {
      if (mounted) setState(() => _processing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    final action = widget.replyItem.replyControl.action;
    final isLike = action == $fixnum.Int64.ONE;
    final isDislike = action == $fixnum.Int64.TWO;
    final outline = theme.colorScheme.outline;
    final primary = theme.colorScheme.primary;
    final ButtonStyle style = TextButton.styleFrom(
      padding: EdgeInsets.zero,
      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      visualDensity: VisualDensity.compact,
    );
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        SizedBox(
          height: 32,
          child: TextButton(
            style: const ButtonStyle(
              visualDensity: .compact,
              tapTargetSize: .shrinkWrap,
              padding: WidgetStatePropertyAll(.zero),
              minimumSize: WidgetStatePropertyAll(.square(40)),
            ),
            onPressed: _processing ? null : () => _react(like: false),
            child: Icon(
              isDislike
                  ? FontAwesomeIcons.solidThumbsDown.data
                  : FontAwesomeIcons.thumbsDown.data,
              size: 16,
              color: isDislike ? primary : outline,
              semanticLabel: isDislike ? '已踩' : '点踩',
            ),
          ),
        ),
        SizedBox(
          height: 32,
          child: TextButton(
            style: style,
            onPressed: _processing ? null : () => _react(like: true),
            child: Row(
              spacing: 4,
              children: [
                Icon(
                  isLike
                      ? FontAwesomeIcons.solidThumbsUp.data
                      : FontAwesomeIcons.thumbsUp.data,
                  size: 16,
                  color: isLike ? primary : outline,
                  semanticLabel: isLike ? '已赞' : '点赞',
                ),
                Text(
                  NumUtils.numFormat(widget.replyItem.like.toInt()),
                  style: TextStyle(
                    color: isLike ? primary : outline,
                    fontSize: theme.textTheme.labelSmall!.fontSize,
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
