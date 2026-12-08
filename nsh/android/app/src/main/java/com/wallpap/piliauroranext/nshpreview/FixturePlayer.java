package com.wallpap.piliauroranext.nshpreview;

import android.content.Context;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.SurfaceView;
import android.view.View;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.exoplayer.DecoderCounters;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.source.MergingMediaSource;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import com.longbridge.nsh.NshComponent;
import java.io.IOException;
import java.util.Map;
import java.util.function.Consumer;

@UnstableApi
final class FixturePlayer implements NshComponent {
    private static final String TAG = "PiliAuroraNsh";
    private static final long LOAD_TIMEOUT_MS = 15_000;

    enum Source {
        PRIMARY("primary", ""),
        ALTERNATE("alternate", "alternate/");

        final String id;
        private final String directory;

        Source(String id, String directory) {
            this.id = id;
            this.directory = directory;
        }

        boolean available(AssetManager assets) {
            try (var video = assets.open(directory + "video.mp4");
                    var audio = assets.open(directory + "audio.m4a")) {
                return true;
            } catch (IOException missingFixture) {
                return false;
            }
        }

        Uri uri(String filename) {
            return Uri.parse("asset:///" + directory + filename);
        }
    }

    record Bookmark(Source source, long positionMs) {}

    private final SurfaceView surface;
    private final ExoPlayer player;
    private final ProgressiveMediaSource.Factory mediaFactory;
    private final boolean hasAlternate;
    private final Runnable onDestroy;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Consumer<Map<String, Object>> publish;
    private final Runnable progress = this::tick;
    private final Runnable loadTimeout = () -> fail("等待样片画面超时");
    private final Timeline.Window eventWindow = new Timeline.Window();
    private Source source;
    private int generation;
    private String mediaId;
    private long startedMs;
    private long startPositionMs;
    private boolean rendered;
    private boolean bothTracks;
    private boolean ready;
    private String error;
    private boolean released;

    FixturePlayer(
            Context androidContext, Bookmark bookmark, boolean hasAlternate,
            Consumer<Map<String, Object>> publish, Runnable onDestroy) {
        this.publish = publish;
        this.onDestroy = onDestroy;
        this.hasAlternate = hasAlternate;
        surface = new SurfaceView(androidContext);
        player = new ExoPlayer.Builder(androidContext).build();
        Log.i(TAG, "fixture-player-created");
        mediaFactory = new ProgressiveMediaSource.Factory(new DefaultDataSource.Factory(androidContext));
        player.setVideoSurfaceView(surface);

        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean playing) {
                Log.i(TAG, "fixture-playing=" + playing);
                logPlaybackCounters(playing);
                mainHandler.removeCallbacks(progress);
                if (ready) {
                    tick();
                }
            }

            @Override
            public void onPositionDiscontinuity(
                    Player.PositionInfo previous, Player.PositionInfo current, int reason) {
                if (ready && reason == Player.DISCONTINUITY_REASON_SEEK && owns(current.mediaItem)) {
                    Log.i(TAG, "fixture-seek from=" + previous.positionMs
                            + " to=" + current.positionMs);
                    publishState();
                }
            }
        });
        player.addAnalyticsListener(new AnalyticsListener() {
            @Override
            public void onRenderedFirstFrame(EventTime event, Object output, long renderTimeMs) {
                if (!owns(event) || renderTimeMs < startedMs
                        || output != surface.getHolder().getSurface()) {
                    return;
                }
                rendered = true;
                Log.i(TAG, "fixture-first-frame paused=" + !player.getPlayWhenReady()
                        + " positionMs=" + player.getCurrentPosition()
                        + " generation=" + generation + " source=" + source.id);
                confirmReady();
            }

            @Override
            public void onTracksChanged(EventTime event, Tracks tracks) {
                if (!owns(event)) {
                    return;
                }
                boolean video = tracks.isTypeSelected(C.TRACK_TYPE_VIDEO);
                boolean audio = tracks.isTypeSelected(C.TRACK_TYPE_AUDIO);
                bothTracks = video && audio;
                Log.i(TAG, "fixture-tracks video=" + video + " audio=" + audio
                        + " generation=" + generation + " source=" + source.id);
                confirmReady();
            }

            @Override
            public void onVideoDecoderInitialized(
                    EventTime event, String decoder, long timestamp, long initializationMs) {
                if (owns(event)) {
                    Log.i(TAG, "fixture-video-decoder=" + decoder);
                }
            }

            @Override
            public void onAudioDecoderInitialized(
                    EventTime event, String decoder, long timestamp, long initializationMs) {
                if (owns(event)) {
                    Log.i(TAG, "fixture-audio-decoder=" + decoder);
                }
            }

            @Override
            public void onPlayerError(EventTime event, PlaybackException failure) {
                if (owns(event) || (player.getPlayerError() == failure && owns(player.getCurrentMediaItem()))) {
                    fail("播放失败 " + failure.getErrorCodeName());
                }
            }
        });

        load(bookmark.source(), bookmark.positionMs());
    }

    private void load(Source next, long positionMs) {
        source = next;
        generation++;
        mediaId = source.id + ":" + generation;
        startedMs = SystemClock.elapsedRealtime();
        startPositionMs = positionMs;
        rendered = false;
        bothTracks = false;
        ready = false;
        mainHandler.removeCallbacks(progress);
        player.pause();
        Log.i(TAG, "fixture-source-loading generation=" + generation + " source=" + source.id);
        publishState();
        var videoItem = new MediaItem.Builder()
                .setMediaId(mediaId)
                .setUri(source.uri("video.mp4"))
                .build();
        var video = mediaFactory.createMediaSource(videoItem);
        var audio = mediaFactory.createMediaSource(MediaItem.fromUri(source.uri("audio.m4a")));
        mainHandler.postDelayed(loadTimeout, LOAD_TIMEOUT_MS);
        player.setMediaSource(new MergingMediaSource(true, true, video, audio), positionMs);
        player.prepare();
    }

    private boolean owns(MediaItem item) {
        return !released && error == null && item != null && item.mediaId.equals(mediaId);
    }

    private boolean owns(AnalyticsListener.EventTime event) {
        return event.windowIndex >= 0 && event.windowIndex < event.timeline.getWindowCount()
                && owns(event.timeline.getWindow(event.windowIndex, eventWindow).mediaItem);
    }

    private void confirmReady() {
        if (ready || !rendered || !bothTracks) {
            return;
        }
        ready = true;
        mainHandler.removeCallbacks(loadTimeout);
        Log.i(TAG, "fixture-source-ready generation=" + generation + " source=" + source.id
                + " paused=" + !player.getPlayWhenReady()
                + " positionMs=" + player.getCurrentPosition()
                + " elapsedMs=" + (SystemClock.elapsedRealtime() - startedMs));
        publishState();
    }

    private void fail(String message) {
        error = message;
        ready = false;
        mainHandler.removeCallbacks(loadTimeout);
        mainHandler.removeCallbacks(progress);
        Log.e(TAG, "fixture-playback-error=" + message);
        player.stop();
        publishState();
    }

    private void logPlaybackCounters(boolean playing) {
        DecoderCounters video = player.getVideoDecoderCounters();
        DecoderCounters audio = player.getAudioDecoderCounters();
        if (!ready || video == null || audio == null) {
            return;
        }
        video.ensureUpdated();
        audio.ensureUpdated();
        Log.i(TAG, "fixture-playback-counters generation=" + generation + " source=" + source.id
                + " playing=" + playing
                + " elapsedRealtimeMs=" + SystemClock.elapsedRealtime()
                + " positionMs=" + player.getCurrentPosition()
                + " videoRendered=" + video.renderedOutputBufferCount
                + " videoDropped=" + video.droppedBufferCount
                + " videoSkipped=" + video.skippedOutputBufferCount
                + " audioRendered=" + audio.renderedOutputBufferCount);
    }

    private void tick() {
        publishState();
        if (!released && player.isPlaying()) {
            mainHandler.postDelayed(progress, 250);
        }
    }

    private void publishState() {
        if (!released) {
            String message = ready ? "双轨样片已出画" : "正在打开本地双轨样片…";
            publish.accept(Map.of(
                    "generation", generation,
                    "source", source.id,
                    "ready", ready,
                    "durationMs", ready ? Math.max(0, player.getDuration()) : 0,
                    "positionMs", ready ? player.getCurrentPosition() : 0,
                    "playing", ready && player.isPlaying(),
                    "message", error != null ? error : message));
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
        if (released || !ready || !(args instanceof Map<?, ?> control)
                || !(control.get("generation") instanceof Number requested)
                || requested.doubleValue() != generation) {
            return;
        }
        switch (name) {
            case "toggle" -> player.setPlayWhenReady(!player.getPlayWhenReady());
            case "seek" -> {
                if (control.get("positionMs") instanceof Number position
                        && Double.isFinite(position.doubleValue()) && player.getDuration() > 0) {
                    player.seekTo(Math.max(0, Math.min(position.longValue(), player.getDuration())));
                }
            }
            case "switch-source" -> {
                if (hasAlternate) {
                    load(source == Source.PRIMARY ? Source.ALTERNATE : Source.PRIMARY, 0);
                }
            }
            default -> { }
        }
    }

    void pause() {
        player.pause();
    }

    Bookmark bookmark() {
        return new Bookmark(source, ready ? player.getCurrentPosition() : startPositionMs);
    }

    @Override
    public void destroy() {
        if (released) {
            return;
        }
        released = true;
        mainHandler.removeCallbacks(loadTimeout);
        mainHandler.removeCallbacks(progress);
        player.clearVideoSurfaceView(surface);
        player.release();
        onDestroy.run();
        Log.i(TAG, "fixture-player-released");
    }
}
