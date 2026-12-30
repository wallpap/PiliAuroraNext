package com.wallpap.piliauroranext.nshpreview;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.params.OutputConfiguration;
import android.hardware.camera2.params.SessionConfiguration;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.Looper;
import android.util.Size;
import android.view.Surface;
import android.view.TextureView;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.stream.Collectors;

/** A single camera session. All state changes are serialized on the main looper. */
final class QrCamera extends CameraDevice.StateCallback implements AutoCloseable {
    private final TextureView preview;
    private final BarcodeScanner scanner;
    private final Consumer<List<Barcode>> result;
    private final Runnable failure;
    private final Executor main;
    private CameraDevice device;
    private Surface surface;
    private ImageReader reader;
    private boolean processing;
    private boolean closed;
    private int orientation;
    private int sensorAngle;
    private boolean front;
    private int scanSide;

    QrCamera(TextureView preview, BarcodeScanner scanner, Consumer<List<Barcode>> result, Runnable failure) {
        this.preview = preview;
        this.scanner = scanner;
        this.result = result;
        this.failure = failure;
        main = preview.getContext().getMainExecutor();
    }

    void start() {
        var context = preview.getContext();
        CameraManager manager = context.getSystemService(CameraManager.class);
        try {
            String[] ids = manager.getCameraIdList();
            if (ids.length == 0 || context.checkSelfPermission(Manifest.permission.CAMERA)
                    != PackageManager.PERMISSION_GRANTED) {
                failure.run();
                return;
            }
            String selected = ids[0];
            for (String id : ids) {
                var facing = manager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                    selected = id;
                    break;
                }
            }
            var info = manager.getCameraCharacteristics(selected);
            front = info.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT;
            sensorAngle = info.get(CameraCharacteristics.SENSOR_ORIENTATION);
            var streams = info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            var sizes = Arrays.asList(streams.getOutputSizes(SurfaceTexture.class));
            Size size = Arrays.stream(streams.getOutputSizes(ImageFormat.YUV_420_888))
                    .filter(sizes::contains)
                    .filter(s -> s.getWidth() <= 1920 && s.getHeight() <= 1080)
                    .min(Comparator.comparingInt(s -> Math.abs(s.getWidth() - 1280) + Math.abs(s.getHeight() - 720)))
                    .orElseThrow();
            SurfaceTexture texture = preview.getSurfaceTexture();
            texture.setDefaultBufferSize(size.getWidth(), size.getHeight());
            surface = new Surface(texture);
            reader = ImageReader.newInstance(size.getWidth(), size.getHeight(), ImageFormat.YUV_420_888, 3);
            reader.setOnImageAvailableListener(this::frame, new Handler(Looper.getMainLooper()));
            resize();
            manager.openCamera(selected, main, this);
        } catch (CameraAccessException | RuntimeException unavailable) {
            failure.run();
        }
    }

    void resize() {
        int angle = preview.getDisplay().getRotation() * 90;
        orientation = (sensorAngle + (front ? angle : -angle) + 360) % 360;
        boolean swap = orientation % 180 != 0;
        int width = swap ? reader.getHeight() : reader.getWidth();
        int height = swap ? reader.getWidth() : reader.getHeight();
        float scale = Math.max((float) preview.getWidth() / width, (float) preview.getHeight() / height);
        scanSide = Math.round(QrScanActivity.frameSide(preview) / scale);
        // TextureView already applies the sensor transform, but stretches to its bounds.
        float cx = preview.getWidth() / 2f;
        float cy = preview.getHeight() / 2f;
        Matrix matrix = new Matrix();
        matrix.setRotate(-angle, cx, cy);
        matrix.postScale(width * scale / (angle % 180 == 0 ? preview.getWidth() : preview.getHeight()),
                height * scale / (angle % 180 == 0 ? preview.getHeight() : preview.getWidth()), cx, cy);
        preview.setTransform(matrix);
    }

    @Override public void onOpened(CameraDevice camera) {
        if (closed) {
            camera.close();
            return;
        }
        device = camera;
        try {
            Surface analysis = reader.getSurface();
            var builder = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            builder.addTarget(surface);
            builder.addTarget(analysis);
            var outputs = List.of(new OutputConfiguration(surface), new OutputConfiguration(analysis));
            camera.createCaptureSession(new SessionConfiguration(SessionConfiguration.SESSION_REGULAR,
                    outputs, main, new CameraCaptureSession.StateCallback() {
                        @Override public void onConfigured(CameraCaptureSession session) {
                            if (closed) {
                                session.close();
                                return;
                            }
                            try {
                                session.setRepeatingRequest(builder.build(), null, null);
                            } catch (CameraAccessException | RuntimeException unavailable) {
                                failure.run();
                            }
                        }

                        @Override public void onConfigureFailed(CameraCaptureSession session) {
                            if (!closed) failure.run();
                        }
                    }));
        } catch (CameraAccessException | RuntimeException unavailable) {
            failure.run();
        }
    }

    @Override public void onDisconnected(CameraDevice camera) {
        camera.close();
        if (!closed) failure.run();
    }

    @Override public void onError(CameraDevice camera, int error) {
        onDisconnected(camera);
    }

    private void frame(ImageReader source) {
        if (closed) return;
        Image image = source.acquireLatestImage();
        if (image == null) return;
        if (processing) {
            image.close();
            return;
        }
        processing = true;
        int angle = orientation;
        int side = scanSide;
        int width = angle % 180 == 0 ? image.getWidth() : image.getHeight();
        int height = angle % 180 == 0 ? image.getHeight() : image.getWidth();
        try {
            scanner.process(InputImage.fromMediaImage(image, angle)).addOnCompleteListener(main, task -> {
                release(image);
                if (closed) return;
                if (!task.isSuccessful()) {
                    failure.run();
                    return;
                }
                Rect window = new Rect((width - side) / 2, (height - side) / 2,
                        (width + side) / 2, (height + side) / 2);
                List<Barcode> codes = task.getResult().stream().filter(code -> {
                    var corners = code.getCornerPoints();
                    return corners != null && corners.length > 0
                            && Arrays.stream(corners).allMatch(point -> window.contains(point.x, point.y));
                }).collect(Collectors.toList());
                result.accept(codes);
            });
        } catch (RuntimeException unavailable) {
            release(image);
            failure.run();
        }
    }

    private void release(Image image) {
        image.close();
        processing = false;
        if (closed) reader.close();
    }

    @Override public void close() {
        closed = true;
        if (device != null) device.close();
        if (surface != null) surface.release();
        if (reader != null) {
            reader.setOnImageAvailableListener(null, null);
            // ML Kit reads the media image asynchronously and owns it until completion.
            if (!processing) reader.close();
        }
    }
}
