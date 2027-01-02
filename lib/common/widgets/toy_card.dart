import 'package:material_ui/material_ui.dart';
import 'package:pili_aurora_next/common/widgets/image/network_img_layer.dart';
import 'package:pili_aurora_next/features/media_catalog/domain/bilibili_toy.dart';
import 'package:pili_aurora_next/router/app_scheme.dart';

class ToyCard extends StatelessWidget {
  const ToyCard({super.key, required this.toy});

  final BilibiliToy toy;

  @override
  Widget build(BuildContext context) {
    final colors = ColorScheme.of(context);
    final text = Theme.of(context).textTheme;
    return Material(
      color: colors.surfaceContainer,
      borderRadius: const .all(.circular(12)),
      clipBehavior: .antiAlias,
      child: InkWell(
        onTap: () => PiliScheme.routePush(toy.uri),
        child: Padding(
          padding: const .symmetric(horizontal: 12, vertical: 8),
          child: Row(
            spacing: 10,
            children: [
              if (toy.poster case final poster?)
                NetworkImgLayer(src: poster, width: 46, height: 46)
              else
                Icon(Icons.sports_esports_outlined, color: colors.primary),
              Expanded(
                child: Column(
                  mainAxisSize: .min,
                  crossAxisAlignment: .start,
                  children: [
                    Text(
                      toy.title,
                      maxLines: 2,
                      overflow: .ellipsis,
                      style: text.titleSmall,
                    ),
                    Text(
                      toy.subtitle ?? '哔哩哔哩 Toy',
                      maxLines: 1,
                      overflow: .ellipsis,
                      style: text.bodySmall?.copyWith(
                        color: colors.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              Text(
                '去体验',
                style: text.labelLarge?.copyWith(color: colors.primary),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
