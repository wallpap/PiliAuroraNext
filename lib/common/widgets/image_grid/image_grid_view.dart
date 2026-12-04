/*
 * This file is part of PiliPlus
 *
 * PiliPlus is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * PiliPlus is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with PiliPlus.  If not, see <https://www.gnu.org/licenses/>.
 */

import 'package:pili_aurora_next/common/widgets/app_popup_menu_item.dart';
import 'package:pili_aurora_next/common/assets.dart';
import 'package:pili_aurora_next/common/style.dart';
import 'package:pili_aurora_next/common/widgets/badge.dart';
import 'package:pili_aurora_next/common/widgets/image/network_img_layer.dart';
import 'package:pili_aurora_next/common/widgets/image_grid/image_grid_builder.dart';
import 'package:pili_aurora_next/common/widgets/image_viewer/gallery_viewer.dart';
import 'package:pili_aurora_next/common/widgets/image_viewer/grid_image_transition.dart';
import 'package:pili_aurora_next/common/widgets/image_viewer/image_flight_frame.dart';
import 'package:pili_aurora_next/common/widgets/scaffold/mini_scaffold.dart';
import 'package:pili_aurora_next/common/media/image_preview_source.dart';
import 'package:pili_aurora_next/common/widgets/extensions/context_ext.dart';
import 'package:pili_aurora_next/common/layout/num_ext.dart';
import 'package:pili_aurora_next/common/widgets/extensions/size_ext.dart';
import 'package:pili_aurora_next/services/settings/display_preferences.dart';
import 'package:pili_aurora_next/common/media/image_actions.dart';
import 'package:pili_aurora_next/router/page_utils.dart';
import 'package:pili_aurora_next/platform/platform_info.dart';
import 'package:flutter/services.dart' show HapticFeedback;
import 'package:get/get_core/src/get_main.dart';
import 'package:get/get_navigation/src/extension_navigation.dart';
import 'package:material_ui/material_ui.dart';

class ImageModel {
  ImageModel({
    required num? width,
    required num? height,
    required this.url,
    this.liveUrl,
  }) {
    this.width = width == null || width == 0 ? 1 : width;
    this.height = height == null || height == 0 ? 1 : height;
  }

  late num width;
  late num height;
  String url;
  String? liveUrl;
  bool? _isLongPic;
  bool? _isLivePhoto;

  bool get isLongPic =>
      _isLongPic ??= (height / width) > Style.imgMaxRatio && width > 100;
  bool get isLivePhoto =>
      _isLivePhoto ??= enableLivePhoto && liveUrl?.isNotEmpty == true;

  Size? get _sourceSize => width > 1 && height > 1
      ? Size(width.toDouble(), height.toDouble())
      : null;

  static bool enableLivePhoto = DisplayPreferences.playLivePhotos;
}

class ImageGridView extends StatelessWidget {
  const ImageGridView({
    super.key,
    required this.picArr,
    this.onViewImage,
    this.fullScreen = false,
    this.allowImageCopy = false,
    this.animateOnlyWhenVisible = false,
  });

  final List<ImageModel> picArr;
  final VoidCallback? onViewImage;
  final bool fullScreen;
  final bool allowImageCopy;
  final bool animateOnlyWhenVisible;

  static bool horizontalPreview = DisplayPreferences.landscapeImagePreview;
  static final _regex = RegExp(r'/videoV|/dynamicDetail$|/articlePage');

  void _onTap(BuildContext context, int index, RenderImageGrid grid) {
    final imgList = picArr.map(
      (item) {
        bool isLive = item.isLivePhoto;
        return SourceModel(
          sourceType: isLive ? .livePhoto : .networkImage,
          url: item.url,
          liveUrl: isLive ? item.liveUrl : null,
          width: isLive ? item.width.toInt() : null,
          height: isLive ? item.height.toInt() : null,
          isLongPic: item.isLongPic,
        );
      },
    ).toList();
    if (horizontalPreview &&
        !fullScreen &&
        Get.currentRoute.startsWith(_regex) &&
        !context.mediaQuerySize.isPortrait) {
      final scaffoldState = MiniScaffold.maybeOf(context);
      if (scaffoldState != null) {
        onViewImage?.call();
        scaffoldState.showBottomSheet(
          constraints: const BoxConstraints(),
          (context) => GalleryViewer(
            sources: imgList,
            initIndex: index,
            quality: DisplayPreferences.imageQuality,
            allowImageCopy: allowImageCopy,
          ),
          enableDrag: false,
        );
        return;
      }
    }
    PageUtils.imageView(
      initialPage: index,
      imgList: imgList,
      tag: hashCode.toString(),
      allowImageCopy: allowImageCopy,
      gridTransition: _gridTransition(context, index, grid, imgList),
    );
  }

  GridImageTransitionSource? _gridTransition(
    BuildContext context,
    int index,
    RenderImageGrid grid,
    List<SourceModel> sources,
  ) {
    if (MediaQuery.disableAnimationsOf(context) ||
        sources.every(
          (item) => item.isLongPic || item.sourceType != .networkImage,
        )) {
      return null;
    }
    final overlay = Get.key.currentState?.overlay?.context.findRenderObject();
    if (overlay is! RenderBox) return null;
    return GridImageTransitionSource(
      overlay: overlay,
      initialImageSize: picArr[index]._sourceSize,
      thumbnailAt: (index) => grid.attached
          ? findImageFlightFrame(
              grid.cellAt(index),
              imageId: sources[index].url,
            )
          : null,
    );
  }

  static BorderRadius _borderRadius(
    int col,
    int length,
    int index, {
    Radius r = Style.imgRadius,
  }) {
    if (length == 1) return Style.mdRadius;

    final bool hasUp = index - col >= 0;
    final bool hasDown = index + col < length;

    final bool isRowStart = index % col == 0;
    final bool isRowEnd = index % col == col - 1 || index == length - 1;

    return BorderRadius.only(
      topLeft: !hasUp && isRowStart ? r : Radius.zero,
      topRight: !hasUp && isRowEnd ? r : Radius.zero,
      bottomLeft: !hasDown && isRowStart ? r : Radius.zero,
      bottomRight: !hasDown && isRowEnd ? r : Radius.zero,
    );
  }

  static bool enableImgMenu = DisplayPreferences.showImageMenu;

  void _showMenu(BuildContext context, int index, Offset offset) {
    HapticFeedback.mediumImpact();
    final item = picArr[index];
    showMenu(
      context: context,
      position: PageUtils.menuPosition(offset),
      items: [
        if (allowImageCopy && PlatformUtils.isDesktop)
          AppPopupMenuItem(
            height: 42,
            onTap: () => ImageUtils.copyImg(item.url),
            child: const Text('复制图片', style: TextStyle(fontSize: 14)),
          ),
        if (PlatformUtils.isMobile)
          AppPopupMenuItem(
            height: 42,
            onTap: () => ImageUtils.onShareImg(item.url),
            child: const Text('分享', style: TextStyle(fontSize: 14)),
          ),
        AppPopupMenuItem(
          height: 42,
          onTap: () => ImageUtils.downloadImg([item.url]),
          child: const Text('保存图片', style: TextStyle(fontSize: 14)),
        ),
        if (PlatformUtils.isDesktop)
          AppPopupMenuItem(
            height: 42,
            onTap: () => PageUtils.launchURL(item.url),
            child: const Text('网页打开', style: TextStyle(fontSize: 14)),
          ),
        if (picArr.length > 1)
          AppPopupMenuItem(
            height: 42,
            onTap: () =>
                ImageUtils.downloadImg(picArr.map((item) => item.url).toList()),
            child: const Text('保存全部', style: TextStyle(fontSize: 14)),
          ),
        if (item.isLivePhoto)
          AppPopupMenuItem(
            height: 42,
            onTap: () => ImageUtils.downloadLivePhoto(
              liveUrl: item.liveUrl!,
            ),
            child: const Text(
              '保存视频',
              style: TextStyle(fontSize: 14),
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const .only(top: 6),
      child: ImageGridBuilder(
        picArr: picArr,
        onTap: (index, grid) => _onTap(context, index, grid),
        onSecondaryTapUp: enableImgMenu && PlatformUtils.isDesktop
            ? (index, offset) => _showMenu(context, index, offset)
            : null,
        onLongPressStart: enableImgMenu && PlatformUtils.isMobile
            ? (index, offset) => _showMenu(context, index, offset)
            : null,
        builder: (BuildContext context, ImageGridInfo info) {
          final width = info.size.width;
          final height = info.size.height;
          late final placeHolder = Container(
            width: width,
            height: height,
            decoration: BoxDecoration(
              color: ColorScheme.of(
                context,
              ).onInverseSurface.withValues(alpha: 0.4),
            ),
            child: Image.asset(
              Assets.themed(Assets.loading, Theme.of(context).brightness),
              width: width,
              height: height,
              cacheWidth: width.cacheSize(context),
            ),
          );
          return List.generate(picArr.length, (index) {
            void onTap() {
              final grid = context.findRenderObject();
              if (grid is RenderImageGrid) _onTap(context, index, grid);
            }

            final item = picArr[index];
            final borderRadius = _borderRadius(
              info.column,
              picArr.length,
              index,
            );
            Widget child = Stack(
              clipBehavior: Clip.none,
              alignment: Alignment.center,
              children: [
                NetworkImgLayer(
                  src: item.url,
                  animateOnlyWhenVisible: animateOnlyWhenVisible,
                  sourceSize: item._sourceSize,
                  width: width,
                  height: height,
                  borderRadius: borderRadius,
                  alignment: item.isLongPic ? .topCenter : .center,
                  cacheWidth: item.width <= item.height,
                  getPlaceHolder: () => placeHolder,
                  imageBuilder: item.isLongPic || item.isLivePhoto
                      ? null
                      : (child) =>
                            ImageFlightFrame(imageId: item.url, child: child),
                ),
                if (item.isLivePhoto)
                  const PBadge(text: 'Live', right: 8, bottom: 8, type: .gray)
                else if (item.isLongPic)
                  const PBadge(text: '长图', right: 8, bottom: 8),
              ],
            );
            if (!item.isLongPic && item.isLivePhoto) {
              child = Hero(tag: '${item.url}$hashCode', child: child);
            }
            child = Semantics(
              label: '图片，第 ${index + 1} 张，共 ${picArr.length} 张',
              button: true,
              onTap: onTap,
              child: child,
            );
            return LayoutId(id: index, child: child);
          });
        },
      ),
    );
  }
}
