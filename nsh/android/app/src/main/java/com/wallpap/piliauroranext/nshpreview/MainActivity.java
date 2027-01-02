package com.wallpap.piliauroranext.nshpreview;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.app.SearchManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Log;
import android.util.Rational;
import android.view.Display;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import androidx.media3.common.util.UnstableApi;
import com.longbridge.nsh.NshComponent;
import com.longbridge.nsh.NshComponentContext;
import com.longbridge.nsh.NshView;
import com.longbridge.nsh.NshHostReply;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;

@UnstableApi
public final class MainActivity extends Activity {
    private static final String TAG = "PiliAuroraNsh";
    private static final String PLAYBACK_POSITION = "preview.playbackPositionMs";
    private static final String ALTERNATE_SOURCE = "preview.alternateSource";
    private static final String VOD_BVID = "vod.bvid";
    private static final String VOD_CID = "vod.cid";
    private static final String TEST_MUTED = "preview.muted";

    static {
        System.loadLibrary("preview_android");
    }

    private final OnBackInvokedCallback navigateBack = this::back;
    private final ThreadPoolExecutor queries = new ThreadPoolExecutor(
            3, 3, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(3));
    private NshView nsh;
    private FixturePlayer fixturePlayer;
    private FixturePlayer.Bookmark bookmark;
    private volatile boolean hasBack;
    private boolean smoke;
    private boolean foreground;
    private int originalOrientation;
    private boolean horizontalScreen = true;
    private String fullscreen;
    private boolean darkTheme = true;
    private boolean playerUnderStatusBar;
    private ProfileHost profileHost;
    private NshHostReply pendingScan;

    private static native int negotiateVersion(int requested);
    private static native String queryVod(String request);
    private static native void setDownloadDirectory(String directory);
    static native String takeVodPlan(long ticket);

    private void back() {
        if (hasBack) {
            nsh.send("vod.back", true);
        } else {
            finish();
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT < 35) {
            getWindow().setDecorFitsSystemWindows(false);
        }
        originalOrientation = getRequestedOrientation();
        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, navigateBack);
        boolean hasFixture = FixturePlayer.Source.PRIMARY.available(getAssets());
        boolean hasAlternate = hasFixture && FixturePlayer.Source.ALTERNATE.available(getAssets());
        boolean muted = hasFixture || getIntent().getBooleanExtra("nsh.mute", false)
                || (state != null && state.getBoolean(TEST_MUTED));
        smoke = getIntent().getBooleanExtra("nsh.smoke", false);
        if (!hasFixture && !smoke) {
            setDownloadDirectory(new java.io.File(getFilesDir(), "downloads").getAbsolutePath());
        }
        boolean restoreAlternate = hasAlternate && state != null && state.getBoolean(ALTERNATE_SOURCE);
        bookmark = !hasFixture ? null : new FixturePlayer.Bookmark(
                restoreAlternate ? FixturePlayer.Source.ALTERNATE : FixturePlayer.Source.PRIMARY,
                state == null ? 0 : state.getLong(PLAYBACK_POSITION));
        nsh = new NshView(this);
        nsh.setStorageDirectory(getFilesDir());
        nsh.setErrorListener(error -> Log.e(TAG, error));
        nsh.registerComponent("piliaurora.preview-surface", PreviewSurface::new);
        nsh.registerComponent("piliaurora.fixture-player", context -> {
            fixturePlayer = new FixturePlayer(
                    this,
                    hasFixture ? bookmark : null,
                    hasAlternate,
                    muted,
                    queries,
                    snapshot -> nsh.send(snapshot.containsKey("danmakuRequest") ? "preview.danmaku-hit"
                            : snapshot.containsKey("request")
                            ? "preview.player-info" : "preview.player-state", snapshot),
                    () -> fixturePlayer = null);
            if (!foreground) {
                fixturePlayer.pause();
            }
            return fixturePlayer;
        });
        var parameters = new HashMap<String, Object>();
        parameters.put("fixturePlayer", hasFixture);
        parameters.put("fixtureAlternate", hasAlternate);
        parameters.put("smoke", smoke);
        parameters.put("androidPip", getPackageManager()
                .hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE));
        if (!hasFixture && !smoke) {
            var colors = DynamicColors.read(getResources());
            if (!colors.isEmpty()) parameters.put("dynamicColors", colors);
            String savedBvid = state == null ? null : state.getString(VOD_BVID);
            String savedCid = state == null ? null : state.getString(VOD_CID);
            String video = savedBvid != null ? savedBvid : videoLink(getIntent());
            if (video != null) {
                parameters.put("startVideo", video);
            }
            if (savedCid != null) {
                parameters.put("startCid", savedCid);
                parameters.put("startPositionMs", state.getLong(PLAYBACK_POSITION));
            }
        }
        nsh.setParams(parameters);
        nsh.handle("preview.contract", (data, reply) -> {
            if (!(data instanceof Number number)
                    || number.doubleValue() != number.intValue()) {
                reply.reject("Expected an integer protocol version");
                return;
            }
            int version = negotiateVersion(number.intValue());
            if (version == 0) {
                reply.reject("Unsupported preview protocol version");
                return;
            }
            reply.resolve(version);
        });
        nsh.handle("preview.ready", (data, reply) -> Log.i(TAG, "tsx-rust-ready=" + data));
        nsh.handle("vod.query", this::query);
        if (!hasFixture && !smoke) {
            profileHost = new ProfileHost(this, nsh);
            nsh.handle("display.modes", (data, reply) -> runOnUiThread(() -> {
                Display display = getDisplay();
                if (display == null || !display.isValid()) {
                    reply.reject("暂时无法读取屏幕帧率");
                    return;
                }
                var supported = new ArrayList<String>();
                for (Display.Mode mode : display.getSupportedModes()) {
                    supported.add(displayModeKey(mode));
                }
                reply.resolve(Map.of("supported", supported, "active", displayModeKey(display.getMode())));
            }));
            nsh.handle("display.preferred", (data, reply) -> runOnUiThread(() -> {
                if (data instanceof String key) applyDisplayMode(key);
            }));
            nsh.handle("qr.scan", (data, reply) -> runOnUiThread(() -> openScanner(data, reply)));
            nsh.handle("music.search", (data, reply) -> runOnUiThread(() -> reply.resolve(searchMusic(data))));
        }
        nsh.handle("vod.has-back", (data, reply) -> hasBack = Boolean.TRUE.equals(data));
        nsh.handle("vod.pip", (data, reply) -> runOnUiThread(() -> {
            if (fixturePlayer == null || !fixturePlayer.canEnterPip()) {
                reply.reject("当前视频尚未就绪");
                return;
            }
            var bounds = new Rect();
            fixturePlayer.pictureBounds(bounds);
            double aspect = fixturePlayer.aspectRatio();
            var ratio = new Rational((int) Math.round(1000 * Math.max(0.42, Math.min(2.38, aspect))), 1000);
            try {
                boolean entered = enterPictureInPictureMode(new PictureInPictureParams.Builder()
                        .setAspectRatio(ratio).setSourceRectHint(bounds).build());
                if (entered) reply.resolve(true);
                else reply.reject("系统未开启画中画");
            } catch (IllegalStateException | IllegalArgumentException failure) {
                reply.reject("当前无法进入画中画");
            }
        }));
        nsh.handle("vod.system-bars", (data, reply) -> runOnUiThread(() -> {
            if (data instanceof Map<?, ?> bars && bars.get("dark") instanceof Boolean dark) {
                darkTheme = dark;
                playerUnderStatusBar = Boolean.TRUE.equals(bars.get("player"));
                if (bars.get("horizontalScreen") instanceof Boolean allow && horizontalScreen != allow) {
                    horizontalScreen = allow;
                    applyFullscreen();
                } else {
                    updateSystemBars();
                }
            }
        }));
        nsh.handle("vod.fullscreen", (data, reply) -> runOnUiThread(() -> {
            fullscreen = data instanceof String mode ? mode : Boolean.TRUE.equals(data) ? "keep" : null;
            applyFullscreen();
        }));
        setContentView(nsh);
        nsh.loadAssetBundle("nsh");
    }

    // Match flutter_displaymode's DisplayMode.toString(), including truncated Hz.
    private static String displayModeKey(Display.Mode mode) {
        return "#" + mode.getModeId() + " " + mode.getPhysicalWidth() + "x"
                + mode.getPhysicalHeight() + " @ " + (int) mode.getRefreshRate() + "Hz";
    }

    private void applyDisplayMode(String key) {
        // Mode IDs are local to a display. A backup from another device may reuse one.
        Display display = getDisplay();
        int preferred = 0;
        if (display != null && display.isValid()) {
            for (Display.Mode mode : display.getSupportedModes()) {
                if (key.equals(displayModeKey(mode))) {
                    preferred = mode.getModeId();
                    break;
                }
            }
        }
        var window = getWindow();
        var layout = window.getAttributes();
        if (layout.preferredDisplayModeId == preferred) return;
        layout.preferredDisplayModeId = preferred;
        window.setAttributes(layout);
    }

    private void updateSystemBars() {
        var controller = getWindow().getInsetsController();
        if (controller == null) return;
        int status = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
        int navigation = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        boolean light = !darkTheme && fullscreen == null && !isInPictureInPictureMode();
        int appearance = light ? navigation : 0;
        if (light && !playerUnderStatusBar) appearance |= status;
        controller.setSystemBarsAppearance(appearance, status | navigation);
    }

    private void applyFullscreen() {
        updateSystemBars();
        boolean enabled = fullscreen != null && !isInPictureInPictureMode();
        var controller = getWindow().getInsetsController();
        if (controller != null) {
            if (enabled) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            } else {
                controller.show(WindowInsets.Type.systemBars());
            }
        }
        // Flutter restores portraitUp on phones unless horizontal layout was enabled.
        boolean windowed = isInMultiWindowMode() || isInPictureInPictureMode();
        int normal = horizontalScreen || windowed ? originalOrientation : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
        int orientation = enabled && !windowed ? switch (fullscreen) {
            case "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
            case "portrait" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
            case "sensor" -> ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR;
            default -> normal;
        } : normal;
        if (getRequestedOrientation() != orientation) setRequestedOrientation(orientation);
    }

    @Override
    public void onMultiWindowModeChanged(boolean inMultiWindow, Configuration configuration) {
        super.onMultiWindowModeChanged(inMultiWindow, configuration);
        if (fullscreen != null || !horizontalScreen) applyFullscreen();
    }

    private void query(Object data, NshHostReply reply) {
        if (!(data instanceof Map<?, ?> arguments) || smoke || queries.isShutdown()) {
            reply.reject("视频请求无效");
            return;
        }
        String request = new JSONObject(arguments).toString();
        try {
            queries.execute(() -> {
                try {
                    String result = queryVod(request);
                    JSONObject response = new JSONObject(result == null ? "{}" : result);
                    if (response.has("data")) {
                        reply.resolve(response.get("data"));
                    } else {
                        reply.reject(response.optString("error", "读取视频信息失败"));
                    }
                } catch (JSONException failure) {
                    reply.reject("读取视频信息失败");
                }
            });
        } catch (RejectedExecutionException busy) {
            reply.reject("视频请求较多，请重试");
        }
    }

    private static String videoLink(Intent intent) {
        return Intent.ACTION_VIEW.equals(intent.getAction()) ? intent.getDataString() : null;
    }

    @Override
    public void startActivity(Intent intent) {
        // NSH openUrl sends an implicit VIEW. Exclude our own reader from its chooser.
        String link = videoLink(intent);
        if (link != null && intent.getComponent() == null && intent.getPackage() == null
                && intent.getSelector() == null && link.matches(
                        "https://www[.]bilibili[.]com/(?:read/(?:cv|mobile-readlist/rl|readlist/rl)|opus/)[1-9][0-9]*")) {
            Intent chooser = Intent.createChooser(intent, "外部打开");
            chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new ComponentName[] { getComponentName() });
            super.startActivity(chooser);
            return;
        }
        super.startActivity(intent);
    }

    private boolean searchMusic(Object data) {
        if (!foreground || isFinishing() || isDestroyed() || !(data instanceof Map<?, ?> song)
                || !(song.get("title") instanceof String title) || title.isBlank()) return false;
        Intent search = new Intent(MediaStore.INTENT_ACTION_MEDIA_SEARCH)
                .addCategory(Intent.CATEGORY_DEFAULT)
                .putExtra(SearchManager.QUERY, title)
                .putExtra(MediaStore.EXTRA_MEDIA_TITLE, title);
        if (song.get("artist") instanceof String artist) search.putExtra(MediaStore.EXTRA_MEDIA_ARTIST, artist);
        if (song.get("album") instanceof String album) search.putExtra(MediaStore.EXTRA_MEDIA_ALBUM, album);
        try {
            startActivity(search);
            return true;
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            return false;
        }
    }

    private void openScanner(Object data, NshHostReply reply) {
        if (pendingScan != null || !foreground || isDestroyed() || isFinishing()) {
            reply.reject("暂时无法打开扫一扫");
            return;
        }
        Intent intent = new Intent(this, QrScanActivity.class);
        if (data instanceof Map<?, ?> theme) {
            if (theme.get("dark") instanceof Boolean dark) intent.putExtra("dark", dark.booleanValue());
            for (String name : new String[] {"surface", "foreground", "primary"}) {
                if (theme.get(name) instanceof String color && color.matches("#[0-9a-fA-F]{6}")) {
                    intent.putExtra(name, android.graphics.Color.parseColor(color));
                }
            }
        }
        pendingScan = reply;
        try {
            startActivityForResult(intent, QrScanActivity.REQUEST);
        } catch (RuntimeException failure) {
            pendingScan = null;
            reply.reject("无法打开扫一扫");
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == QrScanActivity.REQUEST && pendingScan != null) {
            NshHostReply reply = pendingScan;
            pendingScan = null;
            String link = result == RESULT_OK && data != null ? data.getStringExtra("link") : null;
            reply.resolve(link == null ? "" : link);
        } else if (request == ProfileHost.PICK_BACKUP && profileHost != null) {
            profileHost.picked(result, data);
        } else if (request == ProfileHost.PICK_DOWNLOADS && profileHost != null) {
            profileHost.pickedDownloads(result, data);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String video = videoLink(intent);
        if (video != null && !smoke) {
            nsh.send("vod.open", video);
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, Configuration configuration) {
        super.onPictureInPictureModeChanged(inPip, configuration);
        if (fullscreen != null || !horizontalScreen) applyFullscreen();
        else updateSystemBars();
        if (fixturePlayer != null) fixturePlayer.updateBrightness();
        if (nsh != null) nsh.send("vod.pip-state", inPip);
        if (!inPip && !foreground && fixturePlayer != null) fixturePlayer.pause();
    }

    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        if (fixturePlayer != null) fixturePlayer.configurationChanged();
    }

    @Override
    protected void onStop() {
        foreground = false;
        if (fixturePlayer != null && !isInPictureInPictureMode()) {
            fixturePlayer.pause();
        }
        super.onStop();
    }

    @Override
    protected void onStart() {
        super.onStart();
        foreground = true;
        if (fixturePlayer != null) {
            fixturePlayer.resume();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean(TEST_MUTED, getIntent().getBooleanExtra("nsh.mute", false)
                || (fixturePlayer != null && fixturePlayer.isMuted()));
        FixturePlayer.Bookmark saved = fixturePlayer == null ? bookmark : fixturePlayer.bookmark();
        if (saved != null) {
            state.putLong(PLAYBACK_POSITION, saved.positionMs());
            state.putBoolean(ALTERNATE_SOURCE, saved.source() == FixturePlayer.Source.ALTERNATE);
            if (saved.vodBvid() != null) {
                state.putString(VOD_BVID, saved.vodBvid());
                state.putString(VOD_CID, saved.vodCid());
            }
        }
    }

    @Override
    protected void onDestroy() {
        getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(navigateBack);
        queries.shutdownNow();
        pendingScan = null;
        nsh.destroy();
        super.onDestroy();
    }

    private static final class PreviewSurface extends View implements NshComponent {
        private boolean drawn;

        PreviewSurface(NshComponentContext context) {
            super(context.getContext());
        }

        @Override
        public View view() {
            return this;
        }

        @Override
        public void setProp(String name, Object value) {}

        @Override
        protected void onDraw(Canvas canvas) {
            canvas.drawColor(0xff126e87);
            if (!drawn && getWidth() > 0 && getHeight() > 0) {
                drawn = true;
                Log.i(TAG, "native-view-drawn");
            }
        }
    }
}
