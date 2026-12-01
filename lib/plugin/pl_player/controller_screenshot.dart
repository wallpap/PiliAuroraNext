part of 'controller.dart';

extension _PlayerScreenshot on PlPlayerController {
  Future<void> _showScreenshot() async {
    if (_facadeDisposed) return;
    final source = videoPlayerController;
    final requestCid = cid;
    final requestBvid = _bvid;
    final context = Get.context;
    if (context == null) return;
    final route = Get.rawRoute;
    bool current() =>
        !_facadeDisposed &&
        context.mounted &&
        identical(source, videoPlayerController) &&
        requestCid == cid &&
        requestBvid == _bvid &&
        route?.isCurrent == true;
    SmartDialog.showToast('截图中');
    final image = await source?.screenshot();
    if (image != null) {
      if (!context.mounted || !current()) {
        image.dispose();
        return;
      }
      final time = DurationUtils.formatDuration(positionInMilliseconds / 1000)
          .replaceAll(':', '-');
      Future<void>? saveTask;
      SmartDialog.showToast('点击弹窗保存截图');
      try {
        await showDialog<void>(
          context: context,
          builder: (context) => GestureDetector(
            onTap: () {
              if (saveTask != null) return;
              saveTask = () async {
                try {
                  final bytes = await image.toByteData(format: .png);
                  if (!context.mounted ||
                      ModalRoute.of(context)?.isCurrent != true) {
                    return;
                  }
                  if (bytes != null) {
                    final saved = await ImageUtils.saveByteImg(
                      bytes: bytes.buffer.asUint8List(),
                      fileName: 'screenshot_${requestCid}_$time',
                    );
                    if (saved?.isSuccess == true &&
                        context.mounted &&
                        ModalRoute.of(context)?.isCurrent == true) {
                      Navigator.of(context).pop();
                    }
                  } else {
                    SmartDialog.showToast('保存失败');
                  }
                } catch (error, stackTrace) {
                  logger.w(
                    '保存截图失败',
                    error: error.runtimeType,
                    stackTrace: stackTrace,
                  );
                  if (context.mounted) SmartDialog.showToast('保存失败');
                } finally {
                  saveTask = null;
                }
              }();
            },
            child: Align(
              alignment: Alignment.centerRight,
              child: Padding(
                padding: const EdgeInsets.only(right: 12),
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxWidth: min(MediaQuery.widthOf(context) / 3, 350),
                  ),
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      border: Border.all(
                        width: 5,
                        color: ColorScheme.of(context).surface,
                      ),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.all(5),
                      child: RawImage(image: image),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      } finally {
        try {
          await saveTask;
        } finally {
          image.dispose();
        }
      }
    } else if (current()) {
      SmartDialog.showToast('截图失败');
    }
  }
}
