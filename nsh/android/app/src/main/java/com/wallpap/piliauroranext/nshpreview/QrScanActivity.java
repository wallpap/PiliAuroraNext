package com.wallpap.piliauroranext.nshpreview;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.Paint;
import android.graphics.SurfaceTexture;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.TextureView;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;
import java.io.IOException;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class QrScanActivity extends Activity implements TextureView.SurfaceTextureListener {
    static final int REQUEST = 8104;
    private static final int PHOTO = 1;
    private static final int CAMERA = 2;
    private final ExecutorService images = Executors.newSingleThreadExecutor();
    private BarcodeScanner scanner;
    private QrCamera camera;
    private TextureView preview;
    private View frame;
    private View errorPanel;
    private TextView error;
    private ImageButton gallery;
    private Button retry;
    private int foreground;
    private boolean resumed;
    private boolean requested;
    private boolean picking;
    private boolean warned;
    private Uri photo;
    private int generation;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) {
            requested = state.getBoolean("requested");
            picking = state.getBoolean("picking");
            photo = state.getParcelable("photo", Uri.class);
        }
        scanner = BarcodeScanning.getClient(new BarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_QR_CODE).build());
        boolean dark = getIntent().getBooleanExtra("dark", getResources().getConfiguration().isNightModeActive());
        foreground = getIntent().getIntExtra("foreground", dark ? Color.WHITE : Color.BLACK);
        int surface = getIntent().getIntExtra("surface", dark ? 0xff181818 : Color.WHITE);
        int primary = getIntent().getIntExtra("primary", dark ? 0xffffb0c8 : 0xffab365d);
        getWindow().setDecorFitsSystemWindows(false);
        int bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        LinearLayout root = new LinearLayout(this);
        root.setBackgroundColor(surface);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            var safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return insets;
        });
        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.addView(icon(R.drawable.scan_back, "返回", v -> finish()), dp(56), dp(48));
        TextView title = text("扫一扫", 20);
        title.setPadding(dp(16), 0, 0, 0);
        toolbar.addView(title, new LinearLayout.LayoutParams(0, WRAP_CONTENT, 1));
        gallery = icon(R.drawable.scan_gallery, "从相册识别", v -> pick());
        toolbar.addView(gallery, dp(48), dp(48));
        root.addView(toolbar, MATCH_PARENT, dp(56));
        FrameLayout body = new FrameLayout(this);
        preview = new TextureView(this);
        preview.setSurfaceTextureListener(this);
        body.addView(preview);
        frame = new View(this) {
            private final Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override protected void onDraw(Canvas canvas) {
                float side = frameSide(this);
                float x = (getWidth() - side) / 2f;
                float y = (getHeight() - side) / 2f;
                border.setStyle(Paint.Style.STROKE);
                border.setColor(Color.WHITE);
                border.setStrokeWidth(dp(2));
                canvas.drawRoundRect(x, y, x + side, y + side, dp(16), dp(16), border);
            }
        };
        body.addView(frame);
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setBackgroundColor(surface);
        panel.setPadding(dp(16), 0, dp(16), 0);
        error = text("", 14);
        error.setGravity(Gravity.CENTER);
        panel.addView(error);
        retry = new Button(this, null, android.R.attr.borderlessButtonStyle);
        retry.setText("重试");
        retry.setTextColor(primary);
        retry.setOnClickListener(v -> {
            requested = false;
            update();
        });
        panel.addView(retry, WRAP_CONTENT, WRAP_CONTENT);
        panel.setVisibility(View.GONE);
        errorPanel = panel;
        body.addView(panel);
        root.addView(body, new LinearLayout.LayoutParams(MATCH_PARENT, 0, 1));
        setContentView(root);
        var controller = getWindow().getInsetsController();
        if (controller != null) controller.setSystemBarsAppearance(dark ? 0 : bars, bars);
    }

    private int dp(int value) {
        return Math.round(getResources().getDisplayMetrics().density * value);
    }

    static float frameSide(View view) {
        return Math.min(280 * view.getResources().getDisplayMetrics().density,
                Math.min(view.getWidth(), view.getHeight()) * 0.72f);
    }

    private TextView text(String label, int size) {
        TextView view = new TextView(this);
        view.setText(label);
        view.setTextColor(foreground);
        view.setTextSize(size);
        return view;
    }

    private ImageButton icon(int resource, String description, View.OnClickListener click) {
        ImageButton button = new ImageButton(this, null, android.R.attr.borderlessButtonStyle);
        button.setImageResource(resource);
        button.setScaleType(ImageButton.ScaleType.CENTER);
        button.setPadding(0, 0, 0, 0);
        button.setColorFilter(foreground);
        button.setContentDescription(description);
        button.setTooltipText(description);
        button.setOnClickListener(click);
        return button;
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean("requested", requested);
        state.putBoolean("picking", picking);
        state.putParcelable("photo", photo);
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        if (photo != null) analyze(photo, ++generation);
        update();
    }

    @Override protected void onPause() {
        resumed = false;
        generation++;
        stopCamera();
        super.onPause();
    }

    @Override protected void onDestroy() {
        images.shutdownNow();
        scanner.close();
        super.onDestroy();
    }

    private void stopCamera() {
        if (camera != null) camera.close();
        camera = null;
        frame.setVisibility(View.GONE);
    }

    private void fail(String message) {
        stopCamera();
        error.setText(message);
        errorPanel.setVisibility(View.VISIBLE);
    }

    private void update() {
        gallery.setEnabled(!picking);
        retry.setEnabled(!picking);
        if (!resumed || picking || isFinishing() || camera != null || !preview.isAvailable()) return;
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            if (requested) {
                fail("相机权限未开启，可在系统设置中授权");
            } else {
                requested = true;
                requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
            }
            return;
        }
        errorPanel.setVisibility(View.GONE);
        frame.setVisibility(View.VISIBLE);
        camera = new QrCamera(preview, scanner, codes -> detected(codes, false), () -> fail("无法启动相机"));
        camera.start();
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == CAMERA) update();
    }

    @Override public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) {
        update();
    }

    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) {
        if (camera != null) camera.resize();
    }

    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
        stopCamera();
        return true;
    }

    @Override public void onSurfaceTextureUpdated(SurfaceTexture surface) {}

    private void pick() {
        picking = true;
        stopCamera();
        update();
        try {
            startActivityForResult(new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*"), PHOTO);
        } catch (RuntimeException unavailable) {
            finishPhoto(null);
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PHOTO) return;
        photo = result == RESULT_OK && data != null ? data.getData() : null;
        picking = photo != null;
        if (resumed && picking) analyze(photo, ++generation);
        update();
    }

    private void analyze(Uri uri, int request) {
        images.execute(() -> {
            try {
                Bitmap bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(getContentResolver(), uri),
                        (decoder, info, source) -> {
                            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                            int side = Math.max(info.getSize().getWidth(), info.getSize().getHeight());
                            if (side > 2048) decoder.setTargetSampleSize((side + 2047) / 2048);
                        });
                runOnUiThread(() -> scanBitmap(bitmap, request));
            } catch (IOException | RuntimeException invalid) {
                runOnUiThread(() -> {
                    if (request == generation && !isFinishing()) finishPhoto(null);
                });
            }
        });
    }

    private void scanBitmap(Bitmap bitmap, int request) {
        if (request != generation || isFinishing()) return;
        try {
            scanner.process(InputImage.fromBitmap(bitmap, 0)).addOnCompleteListener(task -> {
                if (request == generation && !isFinishing()) {
                    finishPhoto(task.isSuccessful() ? task.getResult() : null);
                }
            });
        } catch (RuntimeException invalid) {
            finishPhoto(null);
        }
    }

    private void finishPhoto(List<Barcode> codes) {
        photo = null;
        picking = false;
        if (codes == null) toast("无法读取或识别这张图片");
        else detected(codes, true);
        update();
    }

    private void detected(List<Barcode> codes, boolean fromPhoto) {
        if (!resumed || isFinishing()) return;
        if (codes.isEmpty()) {
            if (fromPhoto) toast("图片中未找到二维码");
            warned = false;
            return;
        }
        for (Barcode code : codes) {
            String link = ScannedLink.parse(code.getRawValue());
            if (link != null) {
                stopCamera();
                setResult(RESULT_OK, new Intent().putExtra("link", link));
                finish();
                return;
            }
        }
        if (!warned || fromPhoto) toast("未识别到哔哩哔哩链接");
        warned = true;
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }
}
