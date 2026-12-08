package com.wallpap.piliauroranext.nshpreview;

import android.app.Activity;
import android.graphics.Canvas;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import androidx.media3.common.util.UnstableApi;
import com.longbridge.nsh.NshComponent;
import com.longbridge.nsh.NshComponentContext;
import com.longbridge.nsh.NshView;
import java.util.Map;

@UnstableApi
public final class MainActivity extends Activity {
    private static final String TAG = "PiliAuroraNsh";
    private static final String PLAYBACK_POSITION = "preview.playbackPositionMs";
    private static final String ALTERNATE_SOURCE = "preview.alternateSource";

    static {
        System.loadLibrary("preview_android");
    }

    private final OnBackInvokedCallback closePreview = this::finish;
    private NshView nsh;
    private FixturePlayer fixturePlayer;
    private FixturePlayer.Bookmark bookmark;

    private static native int negotiateVersion(int requested);

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, closePreview);
        boolean hasFixture = FixturePlayer.Source.PRIMARY.available(getAssets());
        boolean hasAlternate = hasFixture && FixturePlayer.Source.ALTERNATE.available(getAssets());
        boolean restoreAlternate = hasAlternate && state != null && state.getBoolean(ALTERNATE_SOURCE);
        bookmark = new FixturePlayer.Bookmark(
                restoreAlternate ? FixturePlayer.Source.ALTERNATE : FixturePlayer.Source.PRIMARY,
                state == null ? 0 : state.getLong(PLAYBACK_POSITION));
        nsh = new NshView(this);
        nsh.setStorageDirectory(getFilesDir());
        nsh.setErrorListener(error -> Log.e(TAG, error));
        nsh.registerComponent("piliaurora.preview-surface", PreviewSurface::new);
        nsh.registerComponent("piliaurora.fixture-player", context -> {
            fixturePlayer = new FixturePlayer(
                    context.getContext(),
                    bookmark,
                    hasAlternate,
                    snapshot -> nsh.send("preview.player-state", snapshot),
                    () -> fixturePlayer = null);
            return fixturePlayer;
        });
        nsh.setParams(Map.of("fixturePlayer", hasFixture, "fixtureAlternate", hasAlternate));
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
        setContentView(nsh);
        nsh.loadAssetBundle("nsh");
    }

    @Override
    protected void onStop() {
        if (fixturePlayer != null) {
            fixturePlayer.pause();
        }
        super.onStop();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        FixturePlayer.Bookmark saved = fixturePlayer == null ? bookmark : fixturePlayer.bookmark();
        state.putLong(PLAYBACK_POSITION, saved.positionMs());
        state.putBoolean(ALTERNATE_SOURCE, saved.source() == FixturePlayer.Source.ALTERNATE);
    }

    @Override
    protected void onDestroy() {
        getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(closePreview);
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
