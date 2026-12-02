import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/core/time/duration_format.dart';

Future<Duration?> showVideoTimeSeek(
  BuildContext context,
  Duration start,
  Duration end,
) {
  final form = GlobalKey<FormState>();
  Duration? target;
  return showDialog<Duration>(
    context: context,
    builder: (context) {
      void submit() {
        if (form.currentState?.validate() == true) {
          Navigator.of(context).pop(target);
        }
      }

      return AlertDialog(
        title: const Text('跳转到时间'),
        content: Form(
          key: form,
          child: TextFormField(
            autofocus: true,
            textInputAction: TextInputAction.go,
            onFieldSubmitted: (_) => submit(),
            decoration: const InputDecoration(
              labelText: '播放时间',
              hintText: '如 90、1:30、1.30 或 1 30',
            ),
            validator: (input) {
              target = _parseTime(input ?? '');
              final position = target;
              if (position == null) return '请输入秒数、分:秒或时:分:秒';
              if (position < start || position > end) {
                final first = DurationUtils.formatDuration(start.inSeconds);
                final last = DurationUtils.formatDuration(end.inSeconds);
                return '请输入 $first 至 $last 之间的时间';
              }
              return null;
            },
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('取消'),
          ),
          TextButton(onPressed: submit, child: const Text('跳转')),
        ],
      );
    },
  );
}

final _fullWidthDigit = RegExp(r'[０-９]');
final _timeSeparator = RegExp(r'\s*[:：,，.．、。]\s*|\s+');
final _timeFormat = RegExp(r'^[0-9]{1,9}(?::[0-5]?[0-9]){0,2}$');

Duration? _parseTime(String input) {
  final text = input
      .trim()
      .replaceAllMapped(
        _fullWidthDigit,
        (digit) => String.fromCharCode(digit[0]!.codeUnitAt(0) - 0xfee0),
      )
      .replaceAll(_timeSeparator, ':');
  if (!_timeFormat.hasMatch(text)) return null;
  return Duration(seconds: DurationUtils.parseDuration(text));
}
