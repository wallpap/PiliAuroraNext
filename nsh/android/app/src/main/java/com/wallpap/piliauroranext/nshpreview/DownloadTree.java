package com.wallpap.piliauroranext.nshpreview;

import android.content.ContentResolver;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;

final class DownloadTree {
    // Total documents visited, including the metadata and track directories.
    private static final int SCAN_LIMIT = 20_000;
    private static final int ENTRY_LIMIT = 1200;
    private static final int RECORD_LIMIT = 256 * 1024;
    private final ContentResolver resolver;
    private final Uri tree;
    private int visited;
    private boolean truncated;

    DownloadTree(ContentResolver resolver, Uri tree) {
        this.resolver = resolver;
        this.tree = tree;
    }

    private record Node(String id, boolean directory, long size) {}

    public String scan() throws IOException, JSONException {
        var result = new JSONArray();
        var pages = children(DocumentsContract.getTreeDocumentId(tree));
        for (Node page : pages.values()) {
            if (!page.directory()) continue;
            for (Node item : children(page.id()).values()) {
                if (!item.directory()) continue;
                if (result.length() == ENTRY_LIMIT || truncated) {
                    truncated = true;
                    break;
                }
                var files = children(item.id());
                JSONObject record = firstRecord(files, "entry.json");
                if (record == null) {
                    result.put(JSONObject.NULL);
                    continue;
                }
                String folder = record.optString("type_tag");
                Node media = files.get(folder);
                var present = new JSONObject();
                if (record.optBoolean("is_completed") && media != null && media.directory()) {
                    var tracks = children(media.id());
                    JSONObject index = firstRecord(tracks, "index.json");
                    if (index != null) {
                        JSONArray segments = index.optJSONArray("segment_list");
                        for (String name : new String[]{"0.mp4", "video.m4s", "audio.m4s"}) {
                            if (name.equals("0.mp4") && segments != null && segments.length() > 1) continue;
                            Node track = tracks.get(name);
                            if (track != null && !track.directory() && track.size() != 0) {
                                present.put(name, DocumentsContract.buildDocumentUriUsingTree(tree, track.id()).toString());
                            }
                        }
                    }
                }
                result.put(new JSONObject().put("record", projection(record)).put("files", present));
            }
            if (truncated) break;
        }
        return new JSONObject().put("items", result).put("truncated", truncated).toString();
    }

    private static JSONObject projection(JSONObject original) throws JSONException {
        var value = new JSONObject();
        for (String key : new String[]{"title", "avid", "type_tag", "is_completed", "media_type",
                "has_dash_audio", "total_time_milli", "time_update_stamp"}) {
            if (original.has(key)) value.put(key, original.get(key));
        }
        for (String key : new String[]{"page_data", "ep"}) {
            var object = original.optJSONObject(key);
            if (object != null) {
                String id = key.equals("ep") ? "episode_id" : "cid";
                String title = key.equals("ep") ? "show_title" : "part";
                var part = new JSONObject();
                if (object.has(id)) part.put(id, object.get(id));
                if (object.has(title)) part.put(title, object.get(title));
                value.put(key, part);
            }
        }
        return value;
    }

    private JSONObject firstRecord(Map<String, Node> files, String name) {
        for (String suffix : new String[]{"", ".bak", ".tmp"}) {
            Node node = files.get(name + suffix);
            if (node == null || node.directory() || node.size() > RECORD_LIMIT) continue;
            Uri uri = DocumentsContract.buildDocumentUriUsingTree(tree, node.id());
            try (var stream = resolver.openInputStream(uri)) {
                if (stream == null) continue;
                byte[] bytes = stream.readNBytes(RECORD_LIMIT + 1);
                if (bytes.length <= RECORD_LIMIT) {
                    return new JSONObject(new String(bytes, java.nio.charset.StandardCharsets.UTF_8));
                }
            } catch (IOException | JSONException ignored) {
                // Fallback follows the Flutter download metadata order.
            }
        }
        return null;
    }

    private Map<String, Node> children(String parent) throws IOException {
        var entries = new HashMap<String, Node>();
        if (truncated) return entries;
        Uri uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent);
        String[] columns = { Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
                Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE };
        try (var rows = resolver.query(uri, columns, null, null, null)) {
            if (rows == null) throw new IOException();
            while (rows.moveToNext()) {
                if (visited++ == SCAN_LIMIT) {
                    truncated = true;
                    break;
                }
                String name = rows.getString(1);
                entries.put(name, new Node(rows.getString(0), Document.MIME_TYPE_DIR.equals(rows.getString(2)),
                        rows.isNull(3) ? -1L : rows.getLong(3)));
            }
        }
        return entries;
    }
}
