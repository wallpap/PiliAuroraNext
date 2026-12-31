package com.wallpap.piliauroranext.nshpreview;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import com.longbridge.nsh.NshHostReply;
import com.longbridge.nsh.NshView;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONException;
import org.json.JSONObject;

final class ProfileHost {
    static final int PICK_BACKUP = 8102;
    static final int PICK_DOWNLOADS = 8103;
    private static final int LIMIT = 2 * 1024 * 1024;
    private static final int IV_BYTES = 12;
    private static final String KEY_ALIAS = "piliaurora.nsh.preview.profile.v1";
    private static final String DOWNLOAD_TREE = "legacy.download.tree";
    private static final ExecutorService io = Executors.newSingleThreadExecutor();
    private static final ExecutorService login = new ThreadPoolExecutor(
            0, 1, 10, TimeUnit.SECONDS, new SynchronousQueue<>());
    private final Activity activity;
    private Pending pending;
    private NshHostReply downloads;

    private record Pending(String kind, boolean saving, NshHostReply reply) {}

    ProfileHost(Activity activity, NshView nsh) {
        this.activity = activity;
        initialize(
                new Vault(new File(activity.getFilesDir(), "profile.dat"), KEY_ALIAS),
                new Vault(new File(activity.getFilesDir(), "search.dat"), KEY_ALIAS + ".search"),
                new Vault(new File(activity.getFilesDir(), "subscriptions.dat"), KEY_ALIAS + ".subscriptions"),
                new Vault(new File(activity.getFilesDir(), "replies.dat"), KEY_ALIAS + ".replies"),
                new Vault(new File(activity.getFilesDir(), "diagnostics.dat"), KEY_ALIAS + ".diagnostics"));
        nsh.handle("profile.command", (data, reply) -> {
            if (!(data instanceof Map<?, ?> arguments)) {
                reply.reject("账号操作格式无效");
                return;
            }
            String command = new JSONObject(arguments).toString();
            Object action = arguments.get("action");
            ExecutorService executor = "beginLogin".equals(action) || "pollLogin".equals(action) ? login : io;
            submit(executor, reply, () -> deliver(request(command), reply));
        });
        nsh.handle("profile.import", (data, reply) -> pick(data, reply, false));
        nsh.handle("profile.export", (data, reply) -> pick(data, reply, true));
        nsh.handle("legacy.downloads", (data, reply) -> pickDownloads(reply));
        nsh.handle("legacy.restore", (data, reply) -> submit(io, reply, () -> restoreDownloads(reply)));
    }

    private void pick(Object data, NshHostReply reply, boolean saving) {
        final String kind;
        final String filename;
        if (data instanceof String name && (name.equals("accounts") || name.equals("settings")
                || (saving && name.equals("diagnostics")))) {
            kind = name;
            filename = "piliaurora-" + name + ".json";
        } else if (data instanceof Map<?, ?> options && options.get("replies") instanceof Number revision) {
            kind = new JSONObject(java.util.Collections.singletonMap("replies", revision.longValue())).toString();
            filename = "reply.json";
        } else {
            reply.reject("请选择备份类型");
            return;
        }
        activity.runOnUiThread(() -> {
            if (pending != null || downloads != null || activity.isFinishing() || activity.isDestroyed()) {
                reply.reject("请先完成当前文件操作");
                return;
            }
            var intent = new Intent(saving ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(saving ? "application/json" : "*/*");
            if (saving) {
                intent.putExtra(Intent.EXTRA_TITLE, filename);
            } else {
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
            }
            pending = new Pending(kind, saving, reply);
            try {
                activity.startActivityForResult(intent, PICK_BACKUP);
            } catch (RuntimeException failure) {
                pending = null;
                reply.reject("无法打开系统文件选择器");
            }
        });
    }

    private void pickDownloads(NshHostReply reply) {
        activity.runOnUiThread(() -> {
            if (pending != null || downloads != null || activity.isFinishing() || activity.isDestroyed()) {
                reply.reject("请先完成当前文件操作");
                return;
            }
            downloads = reply;
            try {
                activity.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), PICK_DOWNLOADS);
            } catch (RuntimeException failure) {
                downloads = null;
                reply.reject("无法打开系统目录选择器");
            }
        });
    }

    void pickedDownloads(int result, Intent data) {
        NshHostReply reply = downloads;
        downloads = null;
        if (reply == null) return;
        Uri uri = data == null ? null : data.getData();
        if (result != Activity.RESULT_OK || uri == null) {
            reply.resolve(null);
            return;
        }
        final int flags = data.getFlags();
        submit(io, reply, () -> {
            var resolver = activity.getContentResolver();
            String indexed = indexDownloads(new DownloadTree(resolver, uri));
            if (indexed != null && new JSONObject(indexed).has("data")
                    && (flags & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
                rememberDownloads(uri);
            }
            deliver(indexed, reply);
        });
    }

    private void rememberDownloads(Uri uri) {
        var resolver = activity.getContentResolver();
        var preferences = activity.getSharedPreferences("preview", Activity.MODE_PRIVATE);
        String older = preferences.getString(DOWNLOAD_TREE, null);
        try {
            resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException temporaryGrant) {
            return;
        }
        preferences.edit().putString(DOWNLOAD_TREE, uri.toString()).apply();
        if (older != null && !older.equals(uri.toString())) {
            try {
                resolver.releasePersistableUriPermission(Uri.parse(older), Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (SecurityException expired) {
                // The provider may have revoked the previous grant.
            }
        }
    }

    private void restoreDownloads(NshHostReply reply) throws JSONException {
        String saved = activity.getSharedPreferences("preview", Activity.MODE_PRIVATE)
                .getString(DOWNLOAD_TREE, null);
        if (saved == null) {
            reply.resolve(null);
            return;
        }
        Uri uri = Uri.parse(saved);
        var resolver = activity.getContentResolver();
        boolean granted = resolver.getPersistedUriPermissions().stream()
                .anyMatch(permission -> permission.isReadPermission() && permission.getUri().equals(uri));
        if (!granted) {
            reply.reject("旧版下载目录的授权已失效，请重新选择");
            return;
        }
        deliver(indexDownloads(new DownloadTree(resolver, uri)), reply);
    }

    void picked(int result, Intent data) {
        Pending request = pending;
        pending = null;
        if (request == null) {
            return;
        }
        Uri uri = data == null ? null : data.getData();
        if (result != Activity.RESULT_OK || uri == null) {
            request.reply().resolve(null);
            return;
        }
        submit(io, request.reply(), () -> {
            if (request.saving()) {
                byte[] contents = export(request.kind());
                if (contents == null) {
                    request.reply().reject("无法生成备份文件");
                    return;
                }
                try (var stream = activity.getContentResolver().openOutputStream(uri, "wt")) {
                    if (stream == null) {
                        throw new IOException();
                    }
                    stream.write(contents);
                } finally {
                    Arrays.fill(contents, (byte) 0);
                }
                request.reply().resolve(new JSONObject().put("saved", true));
                return;
            }
            try (var stream = activity.getContentResolver().openInputStream(uri)) {
                if (stream == null) {
                    throw new IOException();
                }
                byte[] contents = stream.readNBytes(LIMIT + 1);
                try {
                    deliver(inspect(request.kind(), contents), request.reply());
                } finally {
                    Arrays.fill(contents, (byte) 0);
                }
            }
        });
    }

    private interface Work {
        void run() throws IOException, JSONException;
    }

    private static void submit(ExecutorService executor, NshHostReply reply, Work work) {
        try {
            executor.execute(() -> {
                try {
                    work.run();
                } catch (IOException | JSONException | SecurityException failure) {
                    reply.reject("无法读写备份文件，请重试");
                }
            });
        } catch (RejectedExecutionException busy) {
            reply.reject("本机数据正在处理，请重试");
        }
    }

    private static void deliver(String raw, NshHostReply reply) throws JSONException {
        var result = new JSONObject(raw == null ? "{}" : raw);
        if (result.has("data")) {
            Object value = result.get("data");
            reply.resolve(value == JSONObject.NULL ? null : value);
        } else {
            reply.reject(result.optString("error", "本机数据操作失败"));
        }
    }

    private static native void initialize(Vault profile, Vault searches, Vault subscriptions, Vault replies,
            Vault diagnostics);
    private static native String request(String command);
    private static native String inspect(String kind, byte[] contents);
    private static native byte[] export(String kind);
    private static native String indexDownloads(DownloadTree tree);

    private static final class Vault {
        private final AtomicFile file;
        private final String keyAlias;

        Vault(File path, String keyAlias) {
            file = new AtomicFile(path);
            this.keyAlias = keyAlias;
        }

        public byte[] read() throws GeneralSecurityException, IOException {
            try (var stream = file.openRead()) {
                byte[] bytes = stream.readNBytes(LIMIT + IV_BYTES + 17);
                if (bytes.length < IV_BYTES + 16 || bytes.length > LIMIT + IV_BYTES + 16) {
                    throw new GeneralSecurityException();
                }
                var cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, getKey(false), new GCMParameterSpec(128, bytes, 0, IV_BYTES));
                return cipher.doFinal(bytes, IV_BYTES, bytes.length - IV_BYTES);
            } catch (FileNotFoundException missing) {
                if (file.getBaseFile().exists()) {
                    throw missing;
                }
                return null;
            }
        }

        public void write(byte[] plaintext) throws GeneralSecurityException, IOException {
            try {
                var cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, getKey(true));
                byte[] nonce = cipher.getIV();
                if (nonce.length != IV_BYTES) {
                    throw new GeneralSecurityException();
                }
                byte[] encrypted = cipher.doFinal(plaintext);
                FileOutputStream output = file.startWrite();
                try {
                    output.write(nonce);
                    output.write(encrypted);
                    output.flush();
                    output.getFD().sync();
                    file.finishWrite(output);
                    // AtomicFile may log a rename failure. Verify the committed
                    // generation before reporting a successful transaction.
                    try (var committed = file.openRead()) {
                        if (!Arrays.equals(nonce, committed.readNBytes(IV_BYTES))) {
                            throw new IOException();
                        }
                    }
                } catch (IOException failure) {
                    file.failWrite(output);
                    throw failure;
                }
            } finally {
                Arrays.fill(plaintext, (byte) 0);
            }
        }

        private SecretKey getKey(boolean create) throws GeneralSecurityException, IOException {
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            if (store.getKey(keyAlias, null) instanceof SecretKey existing) {
                return existing;
            }
            if (!create) {
                throw new GeneralSecurityException();
            }
            var generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(
                    keyAlias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(256)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build());
            return generator.generateKey();
        }
    }
}
