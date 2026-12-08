package com.wallpap.piliauroranext.nshpreview;

import android.app.Activity;
import android.graphics.Canvas;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import com.longbridge.nsh.NshComponent;
import com.longbridge.nsh.NshComponentContext;
import com.longbridge.nsh.NshView;

public final class MainActivity extends Activity {
    private static final String TAG = "PiliAuroraNsh";

    static {
        System.loadLibrary("preview_android");
    }

    private NshView nsh;

    private static native int negotiateVersion(int requested);

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        nsh = new NshView(this);
        nsh.setStorageDirectory(getFilesDir());
        nsh.setErrorListener(error -> Log.e(TAG, error));
        nsh.registerComponent("piliaurora.preview-surface", PreviewSurface::new);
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
    protected void onDestroy() {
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
