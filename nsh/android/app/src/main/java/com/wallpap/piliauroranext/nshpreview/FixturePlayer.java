package com.wallpap.piliauroranext.nshpreview;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.SurfaceView;
import android.view.View;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.source.MergingMediaSource;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import com.longbridge.nsh.NshComponent;
import java.util.Map;
import java.util.function.Consumer;

@UnstableApi
final class FixturePlayer implements NshComponent {
    private static final String TAG = "PiliAuroraNsh";

    private final SurfaceView surface;
    private final ExoPlayer player;
    private final Runnable onDestroy;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Consumer<Map<String, Object>> publish;
    private final Runnable progress = this::tick;
    private String message = "正在打开本地双轨样片…";
    private boolean released;

    FixturePlayer(
            Context androidContext, long startPositionMs,
            Consumer<Map<String, Object>> publish, Runnable onDestroy) {
        this.publish = publish;
        this.onDestroy = onDestroy;
        surface = new SurfaceView(androidContext);
        player = new ExoPlayer.Builder(androidContext).build();
        player.setVideoSurfaceView(surface);

        player.addListener(new Player.Listener() {
            @Override
            public void onRenderedFirstFrame() {
                message = "双轨样片已出画";
                Log.i(TAG, "fixture-first-frame paused=" + !player.getPlayWhenReady()
                        + " positionMs=" + player.getCurrentPosition());
                publishState();
            }

            @Override
            public void onTracksChanged(Tracks tracks) {
                Log.i(TAG, "fixture-tracks video=" + tracks.isTypeSelected(C.TRACK_TYPE_VIDEO)
                        + " audio=" + tracks.isTypeSelected(C.TRACK_TYPE_AUDIO));
            }

            @Override
            public void onIsPlayingChanged(boolean playing) {
                Log.i(TAG, "fixture-playing=" + playing);
                mainHandler.removeCallbacks(progress);
                publishState();
                if (playing) {
                    mainHandler.postDelayed(progress, 250);
                }
            }

            @Override
            public void onPositionDiscontinuity(
                    Player.PositionInfo previous, Player.PositionInfo current, int reason) {
                if (reason == Player.DISCONTINUITY_REASON_SEEK) {
                    Log.i(TAG, "fixture-seek from=" + previous.positionMs
                            + " to=" + current.positionMs);
                    publishState();
                }
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                message = "播放失败 " + error.getErrorCodeName();
                Log.e(TAG, "fixture-playback-error", error);
                publishState();
            }
        });
        player.addAnalyticsListener(new AnalyticsListener() {
            @Override
            public void onVideoDecoderInitialized(
                    EventTime event, String decoder, long timestamp, long initializationMs) {
                Log.i(TAG, "fixture-video-decoder=" + decoder);
            }

            @Override
            public void onAudioDecoderInitialized(
                    EventTime event, String decoder, long timestamp, long initializationMs) {
                Log.i(TAG, "fixture-audio-decoder=" + decoder);
            }
        });

        var factory = new ProgressiveMediaSource.Factory(
                new DefaultDataSource.Factory(androidContext));
        var video = factory.createMediaSource(MediaItem.fromUri(Uri.parse("asset:///video.mp4")));
        var audio = factory.createMediaSource(MediaItem.fromUri(Uri.parse("asset:///audio.m4a")));
        player.setMediaSource(new MergingMediaSource(true, true, video, audio), startPositionMs);
        player.prepare();
    }

    private void tick() {
        publishState();
        if (!released && player.isPlaying()) {
            mainHandler.postDelayed(progress, 250);
        }
    }

    private void publishState() {
        if (!released) {
            publish.accept(Map.of(
                    "durationMs", Math.max(0, player.getDuration()),
                    "positionMs", player.getCurrentPosition(),
                    "playing", player.isPlaying(),
                    "message", message));
        }
    }

    @Override
    public View view() {
        return surface;
    }

    @Override
    public void setProp(String name, Object value) {}

    @Override
    public void command(String name, Object args) {
        switch (name) {
            case "toggle" -> player.setPlayWhenReady(!player.getPlayWhenReady());
            case "seek" -> {
                if (args instanceof Number position && player.getDuration() > 0) {
                    player.seekTo(Math.max(0, Math.min(position.longValue(), player.getDuration())));
                }
            }
            default -> { }
        }
    }

    void pause() {
        player.pause();
    }

    long positionMs() {
        return player.getCurrentPosition();
    }

    @Override
    public void destroy() {
        if (released) {
            return;
        }
        released = true;
        mainHandler.removeCallbacks(progress);
        player.clearVideoSurfaceView(surface);
        player.release();
        onDestroy.run();
        Log.i(TAG, "fixture-player-released");
    }
}
