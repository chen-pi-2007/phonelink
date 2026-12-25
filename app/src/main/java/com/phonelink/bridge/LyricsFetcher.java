package com.phonelink.bridge;

import android.util.Log;
import android.util.LruCache;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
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
 * 按歌名、歌手和时长匹配曲库。接口非官方，失败时保留播放器的实时歌词。
 * 结果是一条可直接发给副屏的 lyrics 消息：有逐字歌词发 lines，否则发原始 lrc，找不到发空 lines。
 */
final class LyricsFetcher {
    interface Callback { void onLyrics(String requestKey, JSONObject msg); }

    private static final String TAG = "PhoneLinkLyrics";
    private static final String UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
    private final LruCache<String, JSONObject> cache = new LruCache<>(50);
    private final ExecutorService pool = Executors.newSingleThreadExecutor();
    /** 当前想要的歌（只有一个搜索线程，快速连切时过期的请求要尽快让路） */
    private volatile String wanted;

    static String key(String title, String artist) { return (title == null ? "" : title) + "|" + (artist == null ? "" : artist); }

    void close() { pool.shutdownNow(); }

    void fetch(String title, String artist, Callback cb) { fetch(null, title, artist, 0, cb); }

    void fetch(String pkg, String title, String artist, long durationMs, Callback cb) {
        String request = LyricsMatch.cacheKey(pkg, key(title, artist), durationMs);
        wanted = request;
        JSONObject hit = cache.get(request);
        if (hit != null) { cb.onLyrics(request, hit); return; }
        pool.execute(() -> {
            if (!request.equals(wanted)) return;
            JSONObject msg = load(request, pkg, title, artist, durationMs);
            if (msg == null) return;          // 搜到一半换歌了
            if (!msg.optBoolean("err")) cache.put(request, msg);
            msg.remove("err");
            cb.onLyrics(request, msg);
        });
    }

    private JSONObject load(String request, String pkg, String title, String artist, long durationMs) {
        JSONObject msg = new JSONObject();
        try {
            msg.put("t", "lyrics");
            msg.put("key", key(title, artist));
            msg.put("pkg", pkg);
            msg.put("duration", durationMs);
            msg.put("lines", new JSONArray());
        } catch (Exception ignored) {}
        boolean isQQ = pkg != null && pkg.startsWith("com.tencent.qqmusic");
        boolean isNetease = pkg != null && pkg.startsWith("com.netease.cloudmusic");
        // 同平台时间轴最准：网易云优先试自家逐字 yrc；QQ 音乐用自家逐行 LRC 锚定校准酷狗逐字 KRC。
        String[] order = isNetease ? new String[]{"netease", "kugou", "qq"}
                : isQQ ? new String[]{"kugou", "qq", "netease"}
                : new String[]{"kugou", "netease", "qq"};
        int errors = 0;
        String neteaseRefLrc = null, neteaseRefTrans = null;
        for (String src : order) {
            if (!request.equals(wanted)) return null; // 每换一个来源前看一眼：已经换歌就放弃
            try {
                if ("netease".equals(src)) {
                    boolean ok = loadNetease(msg, title, artist, durationMs);
                    if (ok) {
                        // 网易云若只有逐行 lrc 而无逐字 lines，暂存作为参考时间轴，继续尝试用它锚定酷狗逐字 KRC
                        if (isNetease && msg.optJSONArray("lines").length() == 0 && msg.has("lrc")) {
                            neteaseRefLrc = msg.optString("lrc");
                            neteaseRefTrans = msg.optString("tlrc");
                            msg.remove("lrc"); msg.remove("tlrc"); msg.remove("src");
                            continue;
                        }
                        return msg;
                    }
                } else if ("kugou".equals(src)) {
                    String refLrc = neteaseRefLrc, refTrans = neteaseRefTrans;
                    if (isQQ && refLrc == null) {
                        try {
                            String[] qqRef = fetchQQLrcAndTrans(LyricsMatch.searchTitle(title), artist, durationMs);
                            if (qqRef != null) { refLrc = qqRef[0]; refTrans = qqRef[1]; }
                        } catch (Exception ignored) {}
                    }
                    if (loadKugou(msg, title, artist, durationMs, refLrc, refTrans)) return msg;
                    // 酷狗没搜到逐字，但前面已拿到同源逐行歌词，直接采用避免重复请求
                    if (refLrc != null && !refLrc.isEmpty()) {
                        msg.put("lrc", stripCredits(refLrc, title));
                        if (refTrans != null && !refTrans.isEmpty()) msg.put("tlrc", refTrans);
                        msg.put("src", isQQ ? "qq" : "netease");
                        return msg;
                    }
                } else {
                    if (loadQQ(msg, title, artist, durationMs)) return msg;
                }
            } catch (Exception e) {
                errors++;
                Log.w(TAG, src + " lyrics failed: " + e);
            }
        }
        if (neteaseRefLrc != null && !neteaseRefLrc.isEmpty()) {
            try {
                msg.put("lrc", stripCredits(neteaseRefLrc, title));
                if (neteaseRefTrans != null && !neteaseRefTrans.isEmpty()) msg.put("tlrc", neteaseRefTrans);
                msg.put("src", "netease");
                return msg;
            } catch (Exception ignored) {}
        }
        if (errors > 0) { try { msg.put("err", true); } catch (Exception ignored) {} } // 有来源是网络失败：结果不可信，不缓存
        return msg;
    }

    /** 酷狗曲库（周杰伦等网易云没有的歌也有）：KRC 逐字歌词 + 翻译；若有同源参考 LRC 则做句首锚定对齐 */
    private boolean loadKugou(JSONObject msg, String title, String artist, long durationMs,
                              String refLrc, String refTrans) throws Exception {
        String t = LyricsMatch.searchTitle(title);
        String kw = (artist == null || artist.isEmpty() ? "" : artist + " - ") + t;
        JSONObject r = new JSONObject(get("https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword="
                + URLEncoder.encode(kw, "UTF-8") + (durationMs > 0 ? "&duration=" + durationMs : ""), "https://www.kugou.com/"));
        JSONArray cands = r.optJSONArray("candidates");
        if (cands == null) return false;
        JSONObject best = null;
        int bestScore = 59;
        for (int i = 0; i < cands.length(); i++) {
            JSONObject c = cands.getJSONObject(i);
            List<String> artists = new ArrayList<>();
            for (String a : c.optString("singer").split("[、/&,，]")) artists.add(a.trim());
            int sc = LyricsMatch.score(t, artist, c.optString("song"), artists);
            if (sc > 0) sc += LyricsMatch.durationBonus(durationMs, c.optLong("duration"));
            if (sc > bestScore) { bestScore = sc; best = c; }
        }
        if (best == null) return false;
        JSONObject d = new JSONObject(get("https://lyrics.kugou.com/download?ver=1&client=pc&fmt=krc&charset=utf8&id="
                + best.optString("id") + "&accesskey=" + best.optString("accesskey"), "https://www.kugou.com/"));
        String content = d.optString("content");
        if (content.isEmpty()) return false;
        String krc = KrcParser.decode(android.util.Base64.decode(content, android.util.Base64.DEFAULT));
        List<YrcParser.Line> all = KrcParser.parse(krc, title);
        List<String> tr = KrcParser.translations(krc);
        if (tr != null && tr.size() == all.size()) for (int i = 0; i < all.size(); i++) all.get(i).tr = tr.get(i);
        List<YrcParser.Line> lines = new ArrayList<>();
        for (YrcParser.Line l : all) if (!KrcParser.isCredit(l, t)) lines.add(l);
        if (lines.size() < 3) return false;
        if (refLrc != null && !refLrc.isEmpty()) {
            LyricsAligner.align(lines, stripCredits(refLrc, title));
        }
        // 外文歌没带翻译：优先复用已取到的同源翻译，否则去 QQ 曲库补一份
        if (tr == null && !hasCjk(lines)) {
            if (refTrans != null && !refTrans.isEmpty()) {
                msg.put("tlrc", refTrans);
            } else {
                try { String tl = qqTrans(t, artist, durationMs); if (!tl.isEmpty()) msg.put("tlrc", tl); } catch (Exception ignored) {}
            }
        }
        msg.put("lines", toJson(lines));
        msg.put("src", "kugou");
        return true;
    }

    private static boolean hasCjk(List<YrcParser.Line> lines) {
        int cjk = 0, all = 0;
        for (YrcParser.Line l : lines) for (char ch : l.text.toCharArray()) {
            if (Character.isLetter(ch)) { all++; if (ch >= 0x4E00 && ch <= 0x9FFF) cjk++; }
        }
        return all == 0 || cjk * 3 > all;
    }

    /** 只取 QQ 曲库的翻译 */
    private String qqTrans(String title, String artist, long durationMs) throws Exception {
        String mid = searchQQ(title, artist, title + " " + (artist == null ? "" : artist), durationMs);
        if (mid == null) return "";
        JSONObject d = qqLyric(mid);
        return d == null ? "" : b64(d.optString("trans"));
    }

    private JSONObject qqLyric(String mid) throws Exception {
        JSONObject body = new JSONObject();
        body.put("comm", new JSONObject().put("ct", "19").put("cv", "1859"));
        body.put("req", new JSONObject()
                .put("module", "music.musichallSong.PlayLyricInfo")
                .put("method", "GetPlayLyricInfo")
                .put("param", new JSONObject().put("songMID", mid).put("trans", 1).put("roma", 0).put("crypt", 0).put("qrc", 0)));
        return new JSONObject(post("https://u.y.qq.com/cgi-bin/musicu.fcg", body.toString()))
                .getJSONObject("req").getJSONObject("data");
    }

    /** 网易云：优先走 lyric/v1 获取逐字歌词（yrc），不可用时回退旧接口；附带中文翻译（tlyric） */
    private boolean loadNetease(JSONObject msg, String title, String artist, long durationMs) throws Exception {
        String t = LyricsMatch.searchTitle(title);
        long id = search(t, artist, t + " " + (artist == null ? "" : artist), durationMs);
        if (id <= 0) id = search(t, artist, t, durationMs); // 歌手名写法不同（合唱、英文名）时只用歌名再搜一次
        if (id <= 0) return false;
        JSONObject l = null;
        try {
            l = new JSONObject(get("https://music.163.com/api/song/lyric/v1?id=" + id + "&lv=0&kv=0&tv=0&yv=0"));
        } catch (Exception ignored) {}
        String yrc = l != null && l.optJSONObject("yrc") != null ? l.optJSONObject("yrc").optString("lyric") : "";
        String lrc = l != null && l.optJSONObject("lrc") != null ? l.optJSONObject("lrc").optString("lyric") : "";
        if (yrc.isEmpty() && lrc.isEmpty()) {
            l = new JSONObject(get("https://music.163.com/api/song/lyric?id=" + id + "&lv=1&tv=-1&yv=1"));
            yrc = l.optJSONObject("yrc") != null ? l.optJSONObject("yrc").optString("lyric") : "";
            lrc = l.optJSONObject("lrc") != null ? l.optJSONObject("lrc").optString("lyric") : "";
        }
        List<YrcParser.Line> lines = YrcParser.parse(yrc);
        if (lines.isEmpty() && lrc.isEmpty()) return false;
        if (!lines.isEmpty()) msg.put("lines", toJson(lines));
        else msg.put("lrc", stripCredits(lrc, title));
        String tl = l != null && l.optJSONObject("tlyric") != null ? l.optJSONObject("tlyric").optString("lyric") : "";
        if (!tl.isEmpty()) msg.put("tlrc", tl);
        msg.put("src", "netease");
        return true;
    }

    private String[] fetchQQLrcAndTrans(String t, String artist, long durationMs) throws Exception {
        String mid = searchQQ(t, artist, t + " " + (artist == null ? "" : artist), durationMs);
        if (mid == null) mid = searchQQ(t, artist, t, durationMs);
        if (mid == null) return null;
        JSONObject d = qqLyric(mid);
        String lrc = d == null ? "" : b64(d.optString("lyric"));
        if (lrc.trim().isEmpty() || !lrc.contains("[")) return null;
        String tr = b64(d.optString("trans")).trim();
        return new String[]{lrc, tr};
    }

    /** QQ 音乐曲库：和 QQ 音乐 App 里显示的是同一份歌词（逐行）+ 中文翻译 */
    private boolean loadQQ(JSONObject msg, String title, String artist, long durationMs) throws Exception {
        String t = LyricsMatch.searchTitle(title);
        String[] pair = fetchQQLrcAndTrans(t, artist, durationMs);
        if (pair == null) return false;
        msg.put("lrc", stripCredits(pair[0], title));
        if (!pair[1].isEmpty()) msg.put("tlrc", pair[1]);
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
            if (l.tr != null && !l.tr.isEmpty() && !l.tr.equals(l.text)) o.put("tr", l.tr);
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
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    bos.write(buf, 0, n);
                    if (bos.size() > 512 * 1024) throw new IOException("lyric payload too large");
                }
                return new String(bos.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally {
            c.disconnect();
        }
    }
}
