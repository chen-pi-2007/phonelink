package com.phonelink.bridge;

import android.util.Log;
import android.util.LruCache;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 按歌名 + 歌手去网易云搜歌词。接口非官方：任何失败都静默返回“没有歌词”，不影响其他功能。
 * 结果是一条可直接发给副屏的 lyrics 消息：有逐字歌词发 lines，否则发原始 lrc，找不到发空 lines。
 */
final class LyricsFetcher {
    interface Callback { void onLyrics(String key, JSONObject msg); }

    private static final String TAG = "PhoneLinkLyrics";
    private static final String UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
    private final LruCache<String, JSONObject> cache = new LruCache<>(50);
    private final ExecutorService pool = Executors.newSingleThreadExecutor();

    static String key(String title, String artist) { return (title == null ? "" : title) + "|" + (artist == null ? "" : artist); }

    void fetch(String title, String artist, Callback cb) { fetch(null, title, artist, 0, cb); }

    void fetch(String pkg, String title, String artist, long durationMs, Callback cb) {
        String key = key(title, artist);
        JSONObject hit = cache.get(key);
        if (hit != null) { cb.onLyrics(key, hit); return; }
        pool.execute(() -> {
            JSONObject msg = load(key, pkg, title, artist, durationMs);
            if (!msg.optBoolean("err")) cache.put(key, msg); // 网络失败不缓存，下次换歌回来还能再搜
            msg.remove("err");
            cb.onLyrics(key, msg);
        });
    }

    private JSONObject load(String key, String pkg, String title, String artist, long durationMs) {
        JSONObject msg = new JSONObject();
        try {
            msg.put("t", "lyrics");
            msg.put("key", key);
            msg.put("lines", new JSONArray());
        } catch (Exception ignored) {}
        boolean qqFirst = pkg != null && pkg.startsWith("com.tencent.qqmusic");
        int errors = 0;
        for (int round = 0; round < 2; round++) {
            boolean useQQ = (round == 0) == qqFirst;
            try {
                if (useQQ ? loadQQ(msg, title, artist, durationMs) : loadNetease(msg, title, artist, durationMs)) return msg;
            } catch (Exception e) {
                errors++;
                Log.w(TAG, (useQQ ? "qq" : "netease") + " lyrics failed: " + e);
            }
        }
        if (errors == 2) { try { msg.put("err", true); } catch (Exception ignored) {} } // 两家都是网络失败：不缓存
        return msg;
    }

    /** 网易云：逐字歌词（yrc）优先，没有就逐行；附带中文翻译（tlyric） */
    private boolean loadNetease(JSONObject msg, String title, String artist, long durationMs) throws Exception {
        String t = LyricsMatch.searchTitle(title);
        long id = search(t, artist, t + " " + (artist == null ? "" : artist), durationMs);
        if (id <= 0) id = search(t, artist, t, durationMs); // 歌手名写法不同（合唱、英文名）时只用歌名再搜一次
        if (id <= 0) return false;
        JSONObject l = new JSONObject(get("https://music.163.com/api/song/lyric?id=" + id + "&lv=1&tv=-1&yv=1"));
        String yrc = l.optJSONObject("yrc") != null ? l.optJSONObject("yrc").optString("lyric") : "";
        List<YrcParser.Line> lines = YrcParser.parse(yrc);
        String lrc = l.optJSONObject("lrc") != null ? l.optJSONObject("lrc").optString("lyric") : "";
        if (lines.isEmpty() && lrc.isEmpty()) return false;
        if (!lines.isEmpty()) msg.put("lines", toJson(lines));
        else msg.put("lrc", stripCredits(lrc, title));
        String tl = l.optJSONObject("tlyric") != null ? l.optJSONObject("tlyric").optString("lyric") : "";
        if (!tl.isEmpty()) msg.put("tlrc", tl);
        msg.put("src", "netease");
        return true;
    }

    /** QQ 音乐曲库：和 QQ 音乐 App 里显示的是同一份歌词（逐行）+ 中文翻译 */
    private boolean loadQQ(JSONObject msg, String title, String artist, long durationMs) throws Exception {
        String t = LyricsMatch.searchTitle(title);
        String mid = searchQQ(t, artist, t + " " + (artist == null ? "" : artist), durationMs);
        if (mid == null) mid = searchQQ(t, artist, t, durationMs);
        if (mid == null) return false;
        JSONObject body = new JSONObject();
        body.put("comm", new JSONObject().put("ct", "19").put("cv", "1859"));
        body.put("req", new JSONObject()
                .put("module", "music.musichallSong.PlayLyricInfo")
                .put("method", "GetPlayLyricInfo")
                .put("param", new JSONObject().put("songMID", mid).put("trans", 1).put("roma", 0).put("crypt", 0).put("qrc", 0)));
        JSONObject d = new JSONObject(post("https://u.y.qq.com/cgi-bin/musicu.fcg", body.toString()))
                .getJSONObject("req").getJSONObject("data");
        String lrc = b64(d.optString("lyric"));
        if (lrc.trim().isEmpty() || !lrc.contains("[")) return false;
        msg.put("lrc", stripCredits(lrc, title));
        String tr = b64(d.optString("trans"));
        if (!tr.trim().isEmpty()) msg.put("tlrc", tr);
        msg.put("src", "qq");
        return true;
    }

    private String searchQQ(String title, String artist, String query, long durationMs) throws Exception {
        String q = URLEncoder.encode(query.trim(), "UTF-8");
        JSONObject r = new JSONObject(get("https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=" + q, "https://y.qq.com/"));
        JSONObject data = r.optJSONObject("data");
        JSONArray songs = data == null || data.optJSONObject("song") == null ? null : data.optJSONObject("song").optJSONArray("list");
        if (songs == null) return null;
        String best = null;
        int bestScore = 59;
        for (int i = 0; i < songs.length(); i++) {
            JSONObject s = songs.getJSONObject(i);
            List<String> artists = new ArrayList<>();
            JSONArray ar = s.optJSONArray("singer");
            if (ar != null) for (int k = 0; k < ar.length(); k++) artists.add(ar.getJSONObject(k).optString("name"));
            int sc = LyricsMatch.score(title, artist, s.optString("songname"), artists);
            if (sc > 0) sc += LyricsMatch.durationBonus(durationMs, s.optLong("interval") * 1000L);
            if (sc > bestScore) { bestScore = sc; best = s.optString("songmid"); }
        }
        return best == null || best.isEmpty() ? null : best;
    }

    private static String b64(String s) {
        if (s == null || s.isEmpty()) return "";
        try { return new String(android.util.Base64.decode(s, android.util.Base64.DEFAULT), StandardCharsets.UTF_8); }
        catch (Exception e) { return ""; }
    }

    private long search(String title, String artist, String query, long durationMs) throws Exception {
        String q = URLEncoder.encode(query.trim(), "UTF-8");
        JSONObject r = new JSONObject(get("https://music.163.com/api/search/get/web?type=1&limit=10&s=" + q));
        JSONArray songs = r.optJSONObject("result") == null ? null : r.optJSONObject("result").optJSONArray("songs");
        if (songs == null) return -1;
        long best = -1;
        int bestScore = 59; // 至少标题包含才算
        for (int i = 0; i < songs.length(); i++) {
            JSONObject s = songs.getJSONObject(i);
            List<String> artists = new ArrayList<>();
            JSONArray ar = s.optJSONArray("artists");
            if (ar != null) for (int k = 0; k < ar.length(); k++) artists.add(ar.getJSONObject(k).optString("name"));
            int sc = LyricsMatch.score(title, artist, s.optString("name"), artists);
            if (sc > 0) sc += LyricsMatch.durationBonus(durationMs, s.optLong("duration")); // 优先时长一致的版本
            if (sc > bestScore) { bestScore = sc; best = s.optLong("id"); }
        }
        return best;
    }

    /** 去掉开头“作词 : xx”“作曲 : xx”这类署名行，避免当成歌词滚动 */
    static String stripCredits(String lrc) { return stripCredits(lrc, null); }

    static String stripCredits(String lrc, String title) {
        StringBuilder sb = new StringBuilder();
        for (String line : lrc.split("\n")) {
            String body = line.replaceAll("^(\\[[^\\]]*\\])+", "").trim();
            if (body.matches("^(作词|作曲|编曲|制作人|混音|母带|和声|吉他|贝斯|鼓|录音|监制|出品|发行|OP|SP|词|曲)\\s*[:：].*")) continue;
            if (body.matches("(?i)^(lyrics|composed|produced|arranged|written|music|mixed|mastered)( by)?\\s*[:：].*")) continue;
            if (title != null && !title.isEmpty() && body.startsWith(title) && body.contains(" - ")) continue; // QQ 开头的“歌名 - 歌手”
            sb.append(line).append('\n');
        }
        return sb.toString();
    }

    private static JSONArray toJson(List<YrcParser.Line> lines) throws Exception {
        JSONArray arr = new JSONArray();
        for (YrcParser.Line l : lines) {
            JSONObject o = new JSONObject();
            o.put("t", l.t);
            o.put("d", l.d);
            o.put("text", l.text);
            JSONArray ws = new JSONArray();
            for (YrcParser.Word w : l.words) {
                JSONObject wo = new JSONObject();
                wo.put("t", w.t);
                wo.put("d", w.d);
                wo.put("w", w.w);
                ws.put(wo);
            }
            o.put("words", ws);
            arr.put(o);
        }
        return arr;
    }

    private static String get(String url) throws Exception { return get(url, "https://music.163.com/"); }

    private static String post(String url, String json) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(8000);
        c.setDoOutput(true);
        c.setRequestMethod("POST");
        c.setRequestProperty("User-Agent", UA);
        c.setRequestProperty("Referer", "https://y.qq.com/");
        c.setRequestProperty("Content-Type", "application/json");
        try (java.io.OutputStream o = c.getOutputStream()) { o.write(json.getBytes(StandardCharsets.UTF_8)); }
        return read(c);
    }

    private static String get(String url, String referer) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(8000);
        c.setRequestProperty("User-Agent", UA);
        c.setRequestProperty("Referer", referer);
        return read(c);
    }

    private static String read(HttpURLConnection c) throws Exception {
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            c.disconnect();
        }
    }
}
