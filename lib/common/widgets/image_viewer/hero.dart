import 'dart:ui' as ui;

import 'package:flutter/widgets.dart';

Widget fromHero({
  required Object tag,
  required Widget child,
}) => Hero(
  tag: tag,
  createRectTween: (begin, end) => RectTween(begin: begin, end: end),
  child: child,
);

Widget previewImageHero({required Object tag, required Widget child}) {
  final image = child is RawImage ? child.image : null;
  return Hero(
    tag: tag,
    flightShuttleBuilder: image == null
        ? null
        : (context, animation, direction, from, to) {
            final destination = (to.widget as Hero).child;
            if (direction == HeroFlightDirection.push) return destination;
            // The route animation runs from 1 to 0 on pop.
            final previewOpacity = animation.drive(
              CurveTween(curve: const Interval(0, 0.25)),
            );
            return Stack(
              fit: StackFit.expand,
              children: [
                FadeTransition(
                  opacity: ReverseAnimation(previewOpacity),
                  child: destination,
                ),
                FadeTransition(
                  opacity: previewOpacity,
                  child: _PreviewFlight(image: image),
                ),
              ],
            );
          },
    child: child,
  );
}

class _PreviewFlight extends StatefulWidget {
  const _PreviewFlight({required this.image});

  final ui.Image image;

  @override
  State<_PreviewFlight> createState() => _PreviewFlightState();
}

class _PreviewFlightState extends State<_PreviewFlight> {
  late final ui.Image _image;

  @override
  void initState() {
    super.initState();
    _image = widget.image.clone();
  }

  @override
  void dispose() {
    _image.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RawImage(
    image: _image,
    fit: BoxFit.cover,
    filterQuality: FilterQuality.low,
  );
}
