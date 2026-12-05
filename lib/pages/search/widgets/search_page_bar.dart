import 'package:material_ui/material_ui.dart';

class SearchPageBar extends StatelessWidget {
  const SearchPageBar({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return AppBar(
      toolbarHeight: 60,
      titleSpacing: 4,
      title: Padding(
        padding: const EdgeInsetsDirectional.only(end: 8),
        child: Material(
          color: ColorScheme.of(context).surfaceContainerHigh,
          borderRadius: BorderRadius.circular(24),
          clipBehavior: Clip.antiAlias,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: child,
          ),
        ),
      ),
    );
  }
}
