package com.wallpap.piliauroranext.nshpreview;

import android.app.Activity;
import android.content.Context;
import android.content.res.AssetManager;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.SurfaceView;
import android.view.View;
import android.widget.FrameLayout;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DecoderCounters;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.source.MergingMediaSource;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import com.longbridge.nsh.NshComponent;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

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

    record Bookmark(Source source, long positionMs, String vodBvid, String vodCid) {
        Bookmark(Source source, long positionMs) {
            this(source, positionMs, null, null);
        }
    }

    // Keep the NSH viewport and overlays fixed. Only the decoder surface fits
    // the picture; changing the viewport must also refit an already paused frame.
    private static final class VideoSurface extends SurfaceView {
        private double videoWidth;
        private int videoHeight;
        private double fitWidth;
        private double fitHeight;

        VideoSurface(Context context) {
            super(context);
            // Let the parent clip the hole drawn for the video. SurfaceView's
            // transparent-region optimization otherwise exposes the entire
            // oversized surface outside the viewport in crop and original modes.
            setWillNotDraw(false);
        }

        void reset() {
            videoWidth = videoHeight = 0;
            fitWidth = fitHeight = 0;
            requestLayout();
        }

        boolean setVideoSize(VideoSize size) {
            if (size.width <= 0 || size.height <= 0) return false;
            double width = (double) size.width * size.pixelWidthHeightRatio;
            if (!(width > 0) || !Double.isFinite(width)
                    || (width == videoWidth && size.height == videoHeight)) return false;
            videoWidth = width;
            videoHeight = size.height;
            fitWidth = fitHeight = 0;
            requestLayout();
            return true;
        }

        void fit(double width, double height) {
            if (!(width > 0 && height > 0 && width <= 16 && height <= 16)
                    || (fitWidth == width && fitHeight == height)) return;
            fitWidth = width;
            fitHeight = height;
            requestLayout();
        }

        @Override
        protected void onMeasure(int widthSpec, int heightSpec) {
            super.onMeasure(widthSpec, heightSpec);
            int width = getMeasuredWidth();
            int height = getMeasuredHeight();
            if (videoHeight == 0 || width == 0 || height == 0) return;
            if (fitWidth > 0 && fitHeight > 0) {
                int w = (int) Math.round(width * fitWidth);
                int h = (int) Math.round(height * fitHeight);
                setMeasuredDimension(Math.max(1, Math.min(w, 8192)), Math.max(1, Math.min(h, 8192)));
                return;
            }
            // First-frame fallback until the UI knows both the viewport and the sample aspect.
            double aspect = videoWidth / videoHeight;
            if (width > height * aspect) {
                width = Math.max(1, (int) Math.round(height * aspect));
            } else {
                height = Math.max(1, (int) Math.round(width / aspect));
            }
            setMeasuredDimension(width, height);
        }
    }

    private final VideoSurface surface;
    private final FrameLayout root;
    private final DanmakuView comment;
    private final ExoPlayer player;
    private final MediaSession mediaSession;
    private final Activity context;
    private final float originalBrightness;
    private int brightness;
    private boolean brightnessChanged;
    private boolean systemMuted;
    private final boolean hasAlternate;
    private final boolean muted;
    private final Runnable onDestroy;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Consumer<Map<String, Object>> publish;
    private final Executor queries;
    private final Runnable progress = this::tick;
    private final Runnable loadTimeout = () -> fail("等待视频画面超时，请重试");
    private final Timeline.Window eventWindow = new Timeline.Window();
    private Source source;
    private String vodBvid;
    private String vodCid;
    private String mediaTitle = "";
    private boolean live;
    private boolean offline;
    private boolean requiresAudio;
    private int generation;
    private String mediaId;
    private String videoDecoder;
    private String audioDecoder;
    private long startedMs;
    private long startPositionMs;
    private boolean rendered;
    private boolean bothTracks;
    private boolean ready;
    private boolean startPlaying;
    private boolean stopped;
    private String error;
    private boolean released;
    private boolean danmakuEnabled;
    private String danmakuOptions = "{}";
    private int danmakuSegment;
    private boolean danmakuPending;
    private JSONArray comments;

    private static native String danmaku(String cid, int segment, String options);

    FixturePlayer(
            Activity androidContext, Bookmark bookmark, boolean hasAlternate, boolean muted,
            Executor queries, Consumer<Map<String, Object>> publish, Runnable onDestroy) {
        this.publish = publish;
        this.onDestroy = onDestroy;
        this.hasAlternate = hasAlternate;
        this.muted = muted;
        this.queries = queries;
        context = androidContext;
        originalBrightness = context.getWindow().getAttributes().screenBrightness;
        brightness = originalBrightness >= 0 ? Math.round(originalBrightness * 100) : systemBrightness();
        surface = new VideoSurface(androidContext);
        root = new FrameLayout(androidContext);
        root.setBackgroundColor(Color.BLACK);
        root.addView(surface, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        comment = new DanmakuView(androidContext);
        comment.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        comment.setVisibility(View.GONE);
        root.addView(comment, new FrameLayout.LayoutParams(-1, -1));
        player = new ExoPlayer.Builder(androidContext).build();
        player.setAudioAttributes(androidx.media3.common.AudioAttributes.DEFAULT, !muted);
        mediaSession = bookmark == null ? new MediaSession(androidContext, "PiliAurora") : null;
        if (mediaSession != null) {
            mediaSession.setCallback(new MediaSession.Callback() {
                @Override
                public void onPlay() {
                    if (!canEnterPip()) return;
                    if (player.getPlaybackState() == Player.STATE_ENDED) player.seekTo(0);
                    player.play();
                }

                @Override
                public void onPause() {
                    if (canEnterPip()) player.pause();
                }

                @Override
                public void onSeekTo(long positionMs) {
                    if (canEnterPip()) seek(positionMs);
                }
            }, mainHandler);
        }
        if (muted) {
            player.setVolume(0);
            Log.i(TAG, "fixture-muted");
        }
        Log.i(TAG, "fixture-player-created");
        player.setVideoSurfaceView(surface);

        player.addListener(new Player.Listener() {
            @Override
            public void onTimelineChanged(Timeline timeline, int reason) {
                if (live || ready || startPositionMs <= 0 || !owns(player.getCurrentMediaItem())) return;
                long duration = player.getDuration();
                if (duration > 0 && startPositionMs >= duration) {
                    startPositionMs = 0;
                    player.seekTo(0);
                }
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (ready && state != Player.STATE_IDLE) publishState();
            }

            @Override
            public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                // During buffering or audio focus loss, intent can change without
                // a corresponding isPlaying change.
                if (ready && !player.isPlaying()) publishState();
            }

            @Override
            public void onPlaybackSuppressionReasonChanged(int reason) {
                if (ready) publishState();
            }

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
                    updateDanmaku();
                    publishState();
                }
            }
        });
        player.addAnalyticsListener(new AnalyticsListener() {
            @Override
            public void onVideoSizeChanged(EventTime event, VideoSize size) {
                if (owns(event) && surface.setVideoSize(size) && ready) publishState();
            }

            @Override
            public void onRenderedFirstFrame(EventTime event, Object output, long renderTimeMs) {
                if (!owns(event) || renderTimeMs < startedMs
                        || output != surface.getHolder().getSurface()) {
                    return;
                }
                rendered = true;
                Log.i(TAG, "fixture-first-frame paused=" + !player.getPlayWhenReady()
                        + " positionMs=" + player.getCurrentPosition()
                        + " generation=" + generation + " source=" + sourceId());
                confirmReady();
            }

            @Override
            public void onTracksChanged(EventTime event, Tracks tracks) {
                if (!owns(event)) {
                    return;
                }
                boolean video = tracks.isTypeSelected(C.TRACK_TYPE_VIDEO);
                boolean audio = tracks.isTypeSelected(C.TRACK_TYPE_AUDIO);
                bothTracks = video && (audio || !requiresAudio);
                Log.i(TAG, "fixture-tracks video=" + video + " audio=" + audio
                        + " generation=" + generation + " source=" + sourceId());
                confirmReady();
            }

            @Override
            public void onVideoDecoderInitialized(
                    EventTime event, String decoder, long timestamp, long initializationMs) {
                if (owns(event)) {
                    videoDecoder = decoder;
                    Log.i(TAG, "fixture-video-decoder=" + decoder);
                }
            }

            @Override
            public void onAudioDecoderInitialized(
                    EventTime event, String decoder, long timestamp, long initializationMs) {
                if (owns(event)) {
                    audioDecoder = decoder;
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

        if (bookmark != null) {
            loadFixture(bookmark.source(), bookmark.positionMs());
        }
    }

    private void loadFixture(Source next, long positionMs) {
        source = next;
        generation++;
        load(next.uri("video.mp4"), next.uri("audio.m4a"),
                new DefaultDataSource.Factory(context), positionMs, false);
    }

    private String sourceId() {
        return source == null ? vodBvid + ":" + vodCid : source.id;
    }

    private void load(Uri video, Uri audio, androidx.media3.datasource.DataSource.Factory data,
            long positionMs, boolean autoplay) {
        mediaId = sourceId() + ":" + generation;
        videoDecoder = null;
        audioDecoder = null;
        startedMs = SystemClock.elapsedRealtime();
        startPositionMs = positionMs;
        startPlaying = autoplay;
        error = null;
        rendered = false;
        surface.reset();
        requiresAudio = audio != null || live;
        bothTracks = false;
        ready = false;
        comments = null;
        danmakuSegment = 0;
        danmakuEnabled = false;
        comment.clearPick();
        comment.drawn = null;
        comment.setVisibility(View.GONE);
        mainHandler.removeCallbacks(loadTimeout);
        mainHandler.removeCallbacks(progress);
        player.pause();
        Log.i(TAG, "fixture-source-loading generation=" + generation + " source=" + sourceId());
        publishState();
        var videoItem = new MediaItem.Builder()
                .setMediaId(mediaId)
                .setUri(video)
                .build();
        var mediaFactory = new ProgressiveMediaSource.Factory(data);
        mainHandler.postDelayed(loadTimeout, LOAD_TIMEOUT_MS);
        var videoSource = mediaFactory.createMediaSource(videoItem);
        if (audio == null) {
            if (live) player.setMediaSource(videoSource);
            else player.setMediaSource(videoSource, positionMs);
        } else {
            player.setMediaSource(new MergingMediaSource(true, true, videoSource,
                    mediaFactory.createMediaSource(MediaItem.fromUri(audio))), positionMs);
        }
        player.prepare();
    }

    private void playPlan(Map<?, ?> request) {
        if (!(request.get("ticket") instanceof Number ticket)
                || ticket.longValue() <= generation || ticket.longValue() > Integer.MAX_VALUE
                || ticket.doubleValue() != ticket.longValue()) {
            return;
        }
        String plan = MainActivity.takeVodPlan(ticket.longValue());
        source = null;
        generation = ticket.intValue();
        try {
            if (plan == null) {
                fail("播放地址已失效，请重试");
                return;
            }
            JSONObject media = new JSONObject(plan);
            vodBvid = media.getString("bvid");
            vodCid = media.getString("cid");
            mediaTitle = request.get("title") instanceof String title ? title : "PiliAurora";
            live = media.getBoolean("live");
            offline = media.getBoolean("offline");
            long position = request.get("positionMs") instanceof Number value
                    ? Math.max(0, value.longValue()) : 0;
            androidx.media3.datasource.DataSource.Factory data = offline
                    ? new DefaultDataSource.Factory(context)
                    : new DefaultHttpDataSource.Factory()
                            .setUserAgent(media.getString("userAgent"))
                            .setDefaultRequestProperties(Map.of("Referer", media.getString("referer")));
            float speed = request.get("speed") instanceof Number value ? value.floatValue() : 1f;
            player.setPlaybackSpeed(speed >= 0.25f && speed <= 4f ? speed : 1f);
            float volume = request.get("volume") instanceof Number value ? value.floatValue() : 100f;
            if (!muted) player.setVolume(volume >= 0f && volume <= 100f ? volume / 100f : 1f);
            load(Uri.parse(media.getString("video")), media.isNull("audio") ? null : Uri.parse(media.getString("audio")),
                    data, position, Boolean.TRUE.equals(request.get("autoplay")));
        } catch (JSONException failure) {
            fail("无法读取播放地址，请重试");
        }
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
        surface.setVideoSize(player.getVideoSize());
        // Sample the media stream once per source for automatic subtitles.
        // Never query the system volume service on the playback clock.
        AudioManager audio = context.getSystemService(AudioManager.class);
        systemMuted = audio != null && audio.getStreamVolume(AudioManager.STREAM_MUSIC) == 0;
        ready = true;
        if (mediaSession != null) {
            mediaSession.setMetadata(new MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, mediaTitle)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, Math.max(0, player.getDuration()))
                    .build());
        }
        mainHandler.removeCallbacks(loadTimeout);
        Log.i(TAG, "fixture-source-ready generation=" + generation + " source=" + sourceId()
                + " paused=" + !player.getPlayWhenReady()
                + " positionMs=" + player.getCurrentPosition()
                + " elapsedMs=" + (SystemClock.elapsedRealtime() - startedMs));
        if (startPlaying && !stopped) {
            player.play();
        }
        publishState();
        updateDanmaku();
    }

    private void fail(String message) {
        error = message;
        ready = false;
        mainHandler.removeCallbacks(loadTimeout);
        mainHandler.removeCallbacks(progress);
        comment.setVisibility(View.GONE);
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
        Log.i(TAG, "fixture-playback-counters generation=" + generation + " source=" + sourceId()
                + " playing=" + playing
                + " elapsedRealtimeMs=" + SystemClock.elapsedRealtime()
                + " positionMs=" + player.getCurrentPosition()
                + " videoRendered=" + video.renderedOutputBufferCount
                + " videoDropped=" + video.droppedBufferCount
                + " videoSkipped=" + video.skippedOutputBufferCount
                + " audioRendered=" + audio.renderedOutputBufferCount);
    }

    private void tick() {
        updateDanmaku();
        publishState();
        if (!released && player.isPlaying()) {
            mainHandler.postDelayed(progress, 250);
        }
    }

    private void updateDanmaku() {
        if (released || !ready || live || offline || !danmakuEnabled || vodCid == null) {
            comment.clearPick();
            comment.drawn = null;
            comment.setVisibility(View.GONE);
            return;
        }
        long position = player.getCurrentPosition();
        int segment = (int) (position / 360_000) + 1;
        if (segment != danmakuSegment && !danmakuPending && segment <= 1000) {
            fetchDanmaku(segment);
        }
        comment.setVisibility(View.VISIBLE);
        comment.invalidate();
    }

    private void fetchDanmaku(int segment) {
        int owner = generation;
        String cid = vodCid;
        String options = danmakuOptions;
        if (danmakuSegment + 1 != segment) comments = null;
        danmakuSegment = segment;
        danmakuPending = true;
        try {
            queries.execute(() -> {
                String result = danmaku(cid, segment, options);
                JSONArray received;
                try {
                    received = new JSONArray(result == null ? "[]" : result);
                } catch (JSONException invalid) {
                    received = new JSONArray();
                }
                JSONArray entries = received;
                mainHandler.post(() -> {
                    if (released) {
                        return;
                    }
                    danmakuPending = false;
                    if (owner == generation && segment == danmakuSegment && options.equals(danmakuOptions)) {
                        comments = entries;
                    }
                    updateDanmaku();
                });
            });
        } catch (RejectedExecutionException busy) {
            danmakuPending = false;
            danmakuSegment = 0;
        }
    }

    private final class DanmakuView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private JSONArray drawn;
        private long drawnAt;
        private JSONObject picked;
        private int pickRequest;
        private float pickedX;
        private boolean held;

        void clearPick() {
            if (held) invalidate();
            held = false;
            picked = null;
        }

        void pick(int request, float x, float y) {
            clearPick();
            if (!danmakuEnabled || drawn == null || drawn != comments || !isShown()) return;
            // Replay the last displayed frame, using the same text metrics and z-order.
            visit(null, drawn, drawnAt, x * 1280, y * 720);
            if (picked == null) return;
            pickRequest = request;
            publish.accept(Map.of(
                    "danmakuRequest", request, "generation", generation,
                    "id", picked.optString("id"), "ms", picked.optLong("position_ms"),
                    "mine", picked.optBoolean("mine"),
                    "text", picked.optString("original", picked.optString("content"))));
        }

        void hold(int request) {
            if (request == 0) {
                clearPick();
            } else if (picked != null && request == pickRequest) {
                held = true;
                invalidate();
            }
        }

        DanmakuView(Context context) {
            super(context);
            paint.setColor(Color.WHITE);
            paint.setTextSize(32);
            paint.setStrokeJoin(Paint.Join.ROUND);
            applyStyle("{}");
        }

        void applyStyle(String options) {
            JSONObject style;
            try {
                style = new JSONObject(options);
            } catch (JSONException invalid) {
                style = new JSONObject();
            }
            int weight = Math.max(0, Math.min(8, style.optInt("fontWeight", 5)));
            paint.setTypeface(Typeface.create(Typeface.DEFAULT, (weight + 1) * 100, false));
            paint.setStrokeWidth((float) Math.max(0, Math.min(5, style.optDouble("strokeWidth", 1.5))));
        }

        @Override
        protected void onDraw(Canvas canvas) {
            if (!ready || released || !danmakuEnabled || player == null) return;
            long position = player.getCurrentPosition();
            canvas.save();
            canvas.scale(getWidth() / 1280f, getHeight() / 720f);
            drawn = comments;
            drawnAt = position;
            visit(canvas, drawn, position, 0, 0);
            if (held) drawLine(canvas, picked, pickedX);
            canvas.restore();
            if (player.isPlaying()) postInvalidateOnAnimation();
        }

        private void visit(Canvas canvas, JSONArray entries, long position, float tapX, float tapY) {
            if (entries == null) return;
            int low = 0;
            int high = entries.length();
            while (low < high) {
                int middle = (low + high) / 2;
                if (entries.optJSONObject(middle).optLong("latest_end_ms") <= position) {
                    low = middle + 1;
                } else {
                    high = middle;
                }
            }
            for (int index = low; index < entries.length(); index++) {
                JSONObject entry = entries.optJSONObject(index);
                long elapsed = position - entry.optLong("position_ms");
                if (elapsed < 0) break;
                int duration = entry.optInt("duration_ms");
                if (elapsed >= duration) continue;
                String text = entry.optString("content");
                int font = entry.optInt("font_size");
                paint.setTextSize(font);
                if (held && picked.optString("id").equals(entry.optString("id"))) continue;
                float x = entry.optInt("mode") == 1
                        ? 1280 - (1280 + entry.optInt("width")) * (float) elapsed / duration
                        : (1280 - paint.measureText(text)) / 2;
                if (canvas != null) {
                    drawLine(canvas, entry, x);
                } else {
                    float baseline = entry.optInt("y") + font;
                    if (tapY >= baseline + paint.ascent() && tapY <= baseline + paint.descent()
                            && tapX >= x && tapX <= x + paint.measureText(text)) {
                        picked = entry;
                        pickedX = x;
                    }
                }
            }
        }

        private void drawLine(Canvas canvas, JSONObject entry, float x) {
            String text = entry.optString("content");
            int font = entry.optInt("font_size");
            paint.setTextSize(font);
            float baseline = entry.optInt("y") + font;
            int argb = (int) entry.optLong("argb");
            if (paint.getStrokeWidth() > 0) {
                paint.setStyle(Paint.Style.STROKE);
                paint.setColor(argb & 0xff000000);
                canvas.drawText(text, x, baseline, paint);
                paint.setStyle(Paint.Style.FILL);
            }
            paint.setColor(argb);
            canvas.drawText(text, x, baseline, paint);
        }
    }

    // The active decoder formats, not the manifest or a MediaItem (which can contain URLs).
    // Keep these reads off the periodic playback clock.
    private void publishInfo(int request) {
        var info = new HashMap<String, Object>();
        info.put("request", request);
        info.put("generation", generation);
        Format video = player.getVideoFormat();
        if (video != null) {
            if (videoDecoder != null) info.put("videoDecoder", videoDecoder);
            if (video.sampleMimeType != null) info.put("videoCodec", video.sampleMimeType);
            if (Float.isFinite(video.frameRate)) info.put("frameRate", video.frameRate);
            info.put("videoBitrate", video.averageBitrate);
            if (video.colorInfo != null) {
                var color = video.colorInfo;
                switch (color.colorSpace) {
                    case C.COLOR_SPACE_BT601 -> info.put("colorSpace", "BT.601");
                    case C.COLOR_SPACE_BT709 -> info.put("colorSpace", "BT.709");
                    case C.COLOR_SPACE_BT2020 -> info.put("colorSpace", "BT.2020");
                }
                switch (color.colorRange) {
                    case C.COLOR_RANGE_LIMITED -> info.put("colorRange", "limited");
                    case C.COLOR_RANGE_FULL -> info.put("colorRange", "full");
                }
                switch (color.colorTransfer) {
                    case C.COLOR_TRANSFER_ST2084 -> info.put("gamma", "PQ");
                    case C.COLOR_TRANSFER_HLG -> info.put("gamma", "HLG");
                    case C.COLOR_TRANSFER_SDR -> info.put("gamma", "SDR");
                }
            }
        }
        Format audio = player.getAudioFormat();
        if (audio != null) {
            if (audioDecoder != null) info.put("audioDecoder", audioDecoder);
            if (audio.sampleMimeType != null) info.put("audioCodec", audio.sampleMimeType);
            info.put("audioBitrate", audio.averageBitrate);
            info.put("sampleRate", audio.sampleRate);
            info.put("channels", audio.channelCount);
        }
        publish.accept(info);
    }

    private void publishState() {
        if (!released) {
            boolean buffering = ready && player.getPlayWhenReady()
                    && player.getPlaybackSuppressionReason() == Player.PLAYBACK_SUPPRESSION_REASON_NONE
                    && player.getPlaybackState() == Player.STATE_BUFFERING;
            if (mediaSession != null) {
                boolean active = canEnterPip();
                if (mediaSession.isActive() != active) mediaSession.setActive(active);
                if (active) {
                    long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE;
                    if (!live) actions |= PlaybackState.ACTION_SEEK_TO;
                    int playbackState = buffering ? PlaybackState.STATE_BUFFERING
                            : player.isPlaying() ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
                    var state = new PlaybackState.Builder().setActions(actions).setState(playbackState,
                            player.getCurrentPosition(), player.isPlaying() ? player.getPlaybackParameters().speed : 0f);
                    mediaSession.setPlaybackState(state.build());
                }
            }
            String message = source == null ? (ready ? "" : "正在缓冲…")
                    : (ready ? "双轨样片已出画" : "正在打开本地双轨样片…");
            publish.accept(Map.ofEntries(
                    Map.entry("generation", generation),
                    Map.entry("source", sourceId()),
                    Map.entry("ready", ready),
                    Map.entry("videoWidth", surface.videoWidth),
                    Map.entry("videoHeight", surface.videoHeight),
                    Map.entry("brightness", brightness),
                    Map.entry("systemMuted", systemMuted),
                    Map.entry("durationMs", ready ? Math.max(0, player.getDuration()) : 0),
                    Map.entry("positionMs", ready ? player.getCurrentPosition() : 0),
                    Map.entry("bufferedMs", ready && !live ? Math.max(0, player.getBufferedPosition()) : 0),
                    Map.entry("playing", ready && player.isPlaying()),
                    Map.entry("playWhenReady", ready && player.getPlayWhenReady()),
                    Map.entry("buffering", buffering),
                    Map.entry("ended", ready && player.getPlaybackState() == Player.STATE_ENDED),
                    Map.entry("message", error != null ? error : message),
                    Map.entry("failed", error != null)));
        }
    }

    @Override
    public View view() {
        return root;
    }

    @Override
    public void setProp(String name, Object value) {
        if (released || !name.equals("plan") || source != null) return;
        if (value instanceof Map<?, ?> request) {
            playPlan(request);
        } else if (value == null && mediaId != null) {
            // Withdraw the old source while the next part is being resolved.
            mediaId = null;
            vodBvid = null;
            vodCid = null;
            ready = false;
            startPlaying = false;
            mainHandler.removeCallbacks(loadTimeout);
            mainHandler.removeCallbacks(progress);
            comment.setVisibility(View.GONE);
            if (mediaSession != null) mediaSession.setActive(false);
            player.stop();
            player.clearMediaItems();
        }
    }

    @Override
    public void command(String name, Object args) {
        if (released || !ready || !(args instanceof Map<?, ?> control)
                || !(control.get("generation") instanceof Number requested)
                || requested.doubleValue() != generation) {
            return;
        }
        switch (name) {
            case "pick-danmaku" -> {
                if (control.get("request") instanceof Number id && control.get("x") instanceof Number x
                        && control.get("y") instanceof Number y && owns(player.getCurrentMediaItem())) {
                    comment.pick(id.intValue(), x.floatValue(), y.floatValue());
                }
            }
            case "hold-danmaku" -> {
                if (control.get("request") instanceof Number id) comment.hold(id.intValue());
            }
            case "info" -> {
                if (control.get("request") instanceof Number id && owns(player.getCurrentMediaItem())) {
                    publishInfo(id.intValue());
                }
            }
            case "pause" -> player.pause();
            case "set-playing" -> {
                if (control.get("playing") instanceof Boolean playing
                        && player.getPlaybackState() != Player.STATE_ENDED) {
                    player.setPlayWhenReady(playing);
                }
            }
            case "toggle" -> {
                if (player.getPlaybackState() == Player.STATE_ENDED) {
                    if (live) return;
                    player.seekTo(0);
                    player.play();
                } else {
                    player.setPlayWhenReady(!player.getPlayWhenReady());
                }
            }
            case "fit" -> {
                if (control.get("width") instanceof Number width && control.get("height") instanceof Number height) {
                    surface.fit(width.doubleValue(), height.doubleValue());
                    if (source != null) Log.i(TAG, "fixture-fit=" + Math.round(surface.fitWidth * 1000)
                            + "x" + Math.round(surface.fitHeight * 1000));
                }
            }
            case "danmaku" -> {
                if (control.get("options") instanceof String options && !options.equals(danmakuOptions)) {
                    comment.applyStyle(options);
                    danmakuOptions = options;
                    danmakuSegment = 0;
                    comments = null;
                }
                danmakuEnabled = Boolean.TRUE.equals(control.get("enabled"));
                updateDanmaku();
            }
            case "seek" -> {
                if (control.get("positionMs") instanceof Number position && Double.isFinite(position.doubleValue())) {
                    seek(position.longValue());
                }
            }
            case "speed" -> {
                if (!live && control.get("speed") instanceof Number speed
                        && speed.floatValue() >= 0.25f && speed.floatValue() <= 4f) {
                    player.setPlaybackSpeed(speed.floatValue());
                }
            }
            case "volume" -> {
                if (!muted && source == null && control.get("volume") instanceof Number volume
                        && volume.floatValue() >= 0f && volume.floatValue() <= 100f) {
                    player.setVolume(volume.floatValue() / 100f);
                }
            }
            case "brightness" -> {
                if (control.get("brightness") instanceof Number level && level.doubleValue() >= 0
                        && level.doubleValue() <= 100 && !stopped && !context.isInPictureInPictureMode()) {
                    brightness = Math.round(level.floatValue());
                    brightnessChanged = true;
                    updateBrightness();
                }
            }
            case "switch-source" -> {
                if (hasAlternate) {
                    loadFixture(source == Source.PRIMARY ? Source.ALTERNATE : Source.PRIMARY, 0);
                }
            }
            default -> { }
        }
    }

    private void seek(long position) {
        if (!live && player.getDuration() > 0) {
            player.seekTo(Math.max(0, Math.min(position, player.getDuration())));
        }
    }

    boolean canEnterPip() {
        return ready && !released && !stopped
                && (!live || player.getPlaybackState() != Player.STATE_ENDED);
    }

    double aspectRatio() {
        return surface.videoHeight > 0 ? surface.videoWidth / surface.videoHeight : 16.0 / 9;
    }

    void pictureBounds(Rect bounds) {
        if (!surface.getGlobalVisibleRect(bounds)) root.getGlobalVisibleRect(bounds);
    }

    boolean isMuted() {
        return muted;
    }

    void configurationChanged() {
        if (source != null && ready && !released) {
            Log.i(TAG, "fixture-configuration paused=" + !player.getPlayWhenReady()
                    + " positionMs=" + player.getCurrentPosition()
                    + " generation=" + generation + " source=" + sourceId());
        }
    }

    private int systemBrightness() {
        int level = Settings.System.getInt(context.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128);
        return Math.round(Math.max(0, Math.min(255, level)) * 100f / 255f);
    }

    // A video owns the Activity window override only while it is on screen.
    void updateBrightness() {
        if (!brightnessChanged) return;
        var window = context.getWindow();
        var layout = window.getAttributes();
        float value = released || stopped || context.isInPictureInPictureMode()
                ? originalBrightness : Math.max(0.01f, brightness / 100f);
        if (layout.screenBrightness == value) return;
        layout.screenBrightness = value;
        window.setAttributes(layout);
    }

    void pause() {
        stopped = true;
        updateBrightness();
        startPlaying = false;
        player.pause();
        publishState();
    }

    void resume() {
        stopped = false;
        if (!brightnessChanged && originalBrightness < 0) brightness = systemBrightness();
        updateBrightness();
        publishState();
    }

    Bookmark bookmark() {
        long position = ready ? player.getCurrentPosition() : startPositionMs;
        if (live || (ready && player.getPlaybackState() == Player.STATE_ENDED)) position = 0;
        return new Bookmark(source, position, vodBvid, vodCid);
    }

    @Override
    public void destroy() {
        if (released) {
            return;
        }
        released = true;
        updateBrightness();
        mainHandler.removeCallbacks(loadTimeout);
        mainHandler.removeCallbacks(progress);
        player.clearVideoSurfaceView(surface);
        player.release();
        if (mediaSession != null) mediaSession.release();
        onDestroy.run();
        Log.i(TAG, "fixture-player-released");
    }
}
