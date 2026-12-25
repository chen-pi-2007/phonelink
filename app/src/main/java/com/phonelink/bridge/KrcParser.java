package com.phonelink.bridge;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.Inflater;

/**
 * 酷狗 KRC 逐字歌词。下载内容是 base64：去掉开头 4 字节 "krc1"，按 16 字节密钥异或，再 zlib 解压得到文本
 * （LDDC、Lyricify 等开源歌词工具同样做法）。
 * 文本格式：[行开始ms,行时长ms]<字相对行开始ms,字时长ms,0>字 …；翻译在 [language:base64(JSON)] 里。
 */
final class KrcParser {
    private static final int[] KEY = {64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105};
    private static final Pattern LINE = Pattern.compile("^\\[(\\d+),(\\d+)\\](.*)$");
    private static final Pattern WORD = Pattern.compile("<(-?\\d+),(\\d+),-?\\d+>(.*?)(?=<-?\\d+,\\d+,-?\\d+>|$)");

    /** 解密 + 解压，得到 KRC 文本 */
    static String decode(byte[] raw) throws Exception {
        if (raw.length <= 4) return "";
        byte[] x = new byte[raw.length - 4];
        for (int i = 0; i < x.length; i++) x[i] = (byte) (raw[i + 4] ^ KEY[i % 16]);
        Inflater inf = new Inflater();
        inf.setInput(x);
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        while (!inf.finished()) {
            int n = inf.inflate(buf);
            if (n == 0 && (inf.needsInput() || inf.needsDictionary())) break;
            bos.write(buf, 0, n);
        }
        inf.end();
        String s = new String(bos.toByteArray(), StandardCharsets.UTF_8);
        return s.startsWith("\uFEFF") ? s.substring(1) : s;
    }

    /** 解析逐字歌词；字的时间换算成整首的绝对时间。title 用于去掉开头“歌名 - 歌手”行 */
    static List<YrcParser.Line> parse(String krc, String title) {
        List<YrcParser.Line> out = new ArrayList<>();
        if (krc == null) return out;
        for (String raw : krc.split("\\r?\\n")) {
            Matcher m = LINE.matcher(raw.trim());
            if (!m.matches()) continue;
            YrcParser.Line l = new YrcParser.Line();
            l.t = Long.parseLong(m.group(1));
            l.d = Long.parseLong(m.group(2));
            StringBuilder text = new StringBuilder();
            Matcher w = WORD.matcher(m.group(3));
            while (w.find()) {
                YrcParser.Word wd = new YrcParser.Word();
                long rawT = Math.max(0L, l.t + Long.parseLong(w.group(1)));
                long prevT = l.words.isEmpty() ? 0L : l.words.get(l.words.size() - 1).t;
                wd.t = Math.max(prevT, rawT);
                wd.d = Long.parseLong(w.group(2));
                wd.w = w.group(3);
                l.words.add(wd);
                text.append(wd.w);
            }
            l.text = text.toString().trim();
            out.add(l);
        }
        return out;
    }

    /** 署名行（作词、作曲、编曲、制作团队及开头“歌名 - 歌手”）：各曲库统一过滤，避免当成歌词滚动 */
    static boolean isCreditText(String text) {
        if (text == null) return true;
        String t = text.trim();
        if (t.isEmpty()) return true;
        if (t.matches("^(词|曲|词曲|词/曲|作词|作曲|编曲|制作人|制作|混音|混音师|混音室|母带|母带工程|和声|合音|配唱|吉他|木吉他|电吉他|贝斯|鼓|钢琴|弦乐|录音|录音室|录音棚|监制|策划|统筹|出品|发行|版权|文案|封面|鸣谢|OP|SP|演唱|原唱|歌手|音乐总监|联合出品|出品方|宣传)\\s*[:：].*")) return true;
        return t.matches("(?i)^(lyrics|composed|produced|producer|arranged|arranger|written|music|mix|mixed|mixing|master|mastered|mastering|vocal|recording)( by)?\\s*[:：].*");
    }

    static boolean isCredit(YrcParser.Line l, String title) {
        String t = l.text;
        if (isCreditText(t)) return true;
        // 开头的“歌名 - 歌手”行：歌名比对时去掉括号（“打上花火 (烟火)” 对 “打上花火 - 米津玄師”）
        if (l.t >= 20000 || title == null || title.isEmpty() || !t.contains(" - ")) return false;
        String head = LyricsMatch.normalize(t.substring(0, t.indexOf(" - ")));
        return !head.isEmpty() && head.equals(LyricsMatch.normalize(title));
    }

    /** [language:...] 里的翻译（type=1），按歌词行顺序一一对应；没有返回 null */
    static List<String> translations(String krc) {
        Matcher m = Pattern.compile("\\[language:([^\\]]+)\\]").matcher(krc == null ? "" : krc);
        if (!m.find()) return null;
        try {
            String json = new String(android.util.Base64.decode(m.group(1), android.util.Base64.DEFAULT), StandardCharsets.UTF_8);
            org.json.JSONArray content = new org.json.JSONObject(json).optJSONArray("content");
            if (content == null) return null;
            for (int i = 0; i < content.length(); i++) {
                org.json.JSONObject c = content.getJSONObject(i);
                if (c.optInt("type") != 1) continue;
                org.json.JSONArray rows = c.optJSONArray("lyricContent");
                if (rows == null) return null;
                List<String> tr = new ArrayList<>();
                for (int k = 0; k < rows.length(); k++) {
                    org.json.JSONArray row = rows.optJSONArray(k);
                    StringBuilder sb = new StringBuilder();
                    if (row != null) for (int j = 0; j < row.length(); j++) sb.append(row.optString(j));
                    tr.add(sb.toString().trim());
                }
                return tr;
            }
        } catch (Exception ignored) {}
        return null;
    }

    private KrcParser() {}
}
