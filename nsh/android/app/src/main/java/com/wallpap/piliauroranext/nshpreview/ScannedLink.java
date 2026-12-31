package com.wallpap.piliauroranext.nshpreview;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Pattern;

/** Only return HTTPS targets understood by the catalog's content_link parser. */
final class ScannedLink {
    private static final String SITE = "https://www.bilibili.com";
    private static final String LIVE = "https://live.bilibili.com";
    private static final Pattern CONTENT = Pattern.compile(
            "/(?:video/(?:av[1-9][0-9]*|BV[A-Za-z0-9]{10})|(?:bangumi|cheese)/play/(?:ep|ss)[1-9][0-9]*"
                    + "|(?:read/(?:cv|(?:mobile-)?readlist/rl)|bubble/home/|opus/)[1-9][0-9]*)/?");

    static String parse(String raw) {
        if (raw == null || raw.length() > 2048) return null;
        String value = raw.strip();
        if (value.codePoints().anyMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c))) {
            return null;
        }
        if (value.startsWith("//")) value = "https:" + value;
        else if (!value.contains("://")) value = "https://" + value;
        URI uri;
        try {
            uri = URI.create(value);
        } catch (IllegalArgumentException malformed) {
            return null;
        }
        if (uri.getHost() == null || !uri.getHost().equals(uri.getRawAuthority())) return null;
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        String path = uri.getRawPath();
        String query = uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery();
        if ("bilibili".equalsIgnoreCase(uri.getScheme())) return nativeLink(host, path, query);
        if (!"https".equalsIgnoreCase(uri.getScheme()) && !"http".equalsIgnoreCase(uri.getScheme())) {
            return null;
        }
        return switch (host) {
            case "www.bilibili.com", "m.bilibili.com", "bilibili.com" ->
                    CONTENT.matcher(path).matches() ? SITE + path + query : null;
            case "live.bilibili.com" -> path.matches("/[1-9][0-9]*/?") ? LIVE + path : null;
            case "music.bilibili.com" -> musicLink(path, uri.getRawQuery());
            case "b23.tv" -> path.matches("/[a-zA-Z0-9_-]+/?") ? "https://b23.tv" + path + query : null;
            default -> null;
        };
    }

    private static String musicLink(String path, String query) {
        if (query == null || !path.matches("/(?:pc/|h5/|h5-)music-detail/?")) return null;
        String id = null;
        for (String field : query.split("&")) {
            if (field.equals("music_id")) return null;
            if (!field.startsWith("music_id=")) continue;
            if (id != null || !field.matches("music_id=MA[A-Za-z0-9]{1,62}")) return null;
            id = field.substring("music_id=".length());
        }
        return id == null ? null : "https://music.bilibili.com/h5/music-detail?music_id=" + id;
    }

    private static String nativeLink(String host, String path, String query) {
        if (host.equals("video")) {
            if (path.matches("/[1-9][0-9]*/?")) path = "/av" + path.substring(1);
            if (!CONTENT.matcher("/video" + path).matches()) return null;
            if (!query.matches(".*[?&]p=.*")) {
                var page = Pattern.compile("[?&]page=([0-9]{1,9})(?:&|$)").matcher(query);
                if (page.find()) query = "?p=" + (Integer.parseInt(page.group(1)) + 1);
            }
            return SITE + "/video" + path + query;
        }
        if (host.equals("bangumi") || host.equals("pgc")) {
            if (path.matches("/season/[1-9][0-9]*/?")) return SITE + "/bangumi/play/ss" + path.substring(8);
            if (path.matches("/season/ep/[1-9][0-9]*/?")) return SITE + "/bangumi/play/ep" + path.substring(11);
        }
        if (!path.matches("/[1-9][0-9]*/?")) return null;
        return switch (host) {
            case "article" -> SITE + "/read/cv" + path.substring(1);
            case "live" -> LIVE + path;
            default -> null;
        };
    }
}
