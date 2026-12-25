package com.phonelink.bridge;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 双源歌词时间轴锚定：
 * 用与当前播放器同源的官方逐行 LRC（如 QQ 音乐 LRC）校正跨平台逐字歌词（如酷狗 KRC）的片头留白与段落漂移，
 * 保留逐字歌词内部的字词节奏，在开唱前静态完成对齐，避免运行时跳变。
 */
final class LyricsAligner {
    private static final Pattern LRC_TAG = Pattern.compile("\\[(\\d{1,3}):(\\d{1,2})(?:[.:](\\d{1,3}))?\\]");
    private static final long MAX_ANCHOR_DIFF_MS = 15_000L;

    static final class RefLine implements Comparable<RefLine> {
        final long t;
        final String norm;
        RefLine(long t, String norm) { this.t = t; this.norm = norm; }
        @Override public int compareTo(RefLine o) { return Long.compare(this.t, o.t); }
    }

    static List<RefLine> parseRefLrc(String lrc) {
        List<RefLine> out = new ArrayList<>();
        if (lrc == null || lrc.isEmpty()) return out;
        for (String raw : lrc.split("\\r?\\n")) {
            Matcher m = LRC_TAG.matcher(raw);
            List<Long> times = new ArrayList<>();
            int last = 0;
            while (m.find()) {
                String f = m.group(3);
                long frac = f == null ? 0 : Long.parseLong((f + "00").substring(0, 3));
                long ms = Long.parseLong(m.group(1)) * 60_000L + Long.parseLong(m.group(2)) * 1000L + frac;
                times.add(ms);
                last = m.end();
            }
            if (times.isEmpty()) continue;
            String norm = norm(raw.substring(last));
            if (norm.isEmpty()) continue;
            for (long t : times) out.add(new RefLine(t, norm));
        }
        Collections.sort(out);
        return out;
    }

    static String norm(String s) {
        if (s == null) return "";
        return s.toLowerCase(Locale.ROOT)
                .replaceAll("[\\s，。,.!?！？、'\"“”‘’()（）\\[\\]【】《》~～·\\-—:：;；/]", "");
    }

    /** 按字符频次扣减统计重合度，避免叠字（如“啦啦啦啦啦”）误匹配只含单个相同字的其他句子。 */
    static boolean similar(String a, String b) {
        if (a.isEmpty() || b.isEmpty()) return false;
        if (a.equals(b)) return true;
        String s = a.length() <= b.length() ? a : b;
        String l = a.length() <= b.length() ? b : a;
        if (s.length() >= 4 && l.contains(s) && s.length() * 5 >= l.length() * 3) return true;
        if (l.length() - s.length() > 3 || s.length() < 4) return false;
        Map<Character, Integer> counts = new HashMap<>();
        for (int i = 0; i < l.length(); i++) {
            char c = l.charAt(i);
            Integer n = counts.get(c);
            counts.put(c, n == null ? 1 : n + 1);
        }
        int hit = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            Integer n = counts.get(c);
            if (n != null && n > 0) {
                counts.put(c, n - 1);
                hit++;
            }
        }
        return hit * 5 >= l.length() * 4;
    }

    /** 将逐字歌词对齐到同源参考 LRC；匹配锚点不足 3 句时保持原样返回。 */
    static List<YrcParser.Line> align(List<YrcParser.Line> lines, String refLrc) {
        if (lines == null || lines.size() < 3) return lines;
        List<RefLine> refs = parseRefLrc(refLrc);
        if (refs.size() < 3) return lines;

        List<Integer> anchorIdx = new ArrayList<>();
        List<Long> anchorDelta = new ArrayList<>();
        int rCursor = 0;
        for (int i = 0; i < lines.size(); i++) {
            YrcParser.Line wl = lines.get(i);
            String wn = norm(wl.text);
            if (wn.isEmpty()) continue;
            int bestJ = -1;
            long bestDiff = Long.MAX_VALUE;
            int limit = Math.min(refs.size(), rCursor + 8);
            for (int j = Math.max(0, rCursor - 1); j < limit; j++) {
                RefLine rl = refs.get(j);
                long diff = Math.abs(rl.t - wl.t);
                if (diff > MAX_ANCHOR_DIFF_MS) continue;
                if (similar(wn, rl.norm) && diff < bestDiff) {
                    bestDiff = diff;
                    bestJ = j;
                }
            }
            if (bestJ >= rCursor) {
                anchorIdx.add(i);
                anchorDelta.add(refs.get(bestJ).t - wl.t);
                rCursor = bestJ + 1;
            }
        }
        if (anchorIdx.size() < 3) return lines;

        List<Long> sorted = new ArrayList<>(anchorDelta);
        Collections.sort(sorted);
        long median = sorted.get(sorted.size() / 2);

        int closeToMedian = 0;
        long maxAbs = 0;
        for (long d : anchorDelta) {
            if (Math.abs(d - median) <= 180L) closeToMedian++;
            maxAbs = Math.max(maxAbs, Math.abs(d));
        }
        // 本身已对齐（误差 < 40ms 且无分段漂移）无需搬动
        if (Math.abs(median) < 40L && maxAbs < 100L) return lines;

        boolean uniform = closeToMedian * 5 >= anchorDelta.size() * 4;
        long[] shifts = new long[lines.size()];
        if (uniform) {
            for (int i = 0; i < shifts.length; i++) shifts[i] = median;
        } else {
            int firstIdx = anchorIdx.get(0);
            long firstDelta = anchorDelta.get(0);
            for (int i = 0; i <= firstIdx; i++) shifts[i] = firstDelta;
            for (int k = 0; k < anchorIdx.size() - 1; k++) {
                int i0 = anchorIdx.get(k), i1 = anchorIdx.get(k + 1);
                long d0 = anchorDelta.get(k), d1 = anchorDelta.get(k + 1);
                for (int i = i0; i <= i1; i++) {
                    shifts[i] = i1 == i0 ? d0 : d0 + (d1 - d0) * (i - i0) / (i1 - i0);
                }
            }
            int lastIdx = anchorIdx.get(anchorIdx.size() - 1);
            long lastDelta = anchorDelta.get(anchorDelta.size() - 1);
            for (int i = lastIdx; i < shifts.length; i++) shifts[i] = lastDelta;
        }

        long prevLineT = 0;
        for (int i = 0; i < lines.size(); i++) {
            YrcParser.Line l = lines.get(i);
            long oldStart = l.t;
            long newStart = Math.max(prevLineT, Math.max(0L, oldStart + shifts[i]));
            l.t = newStart;
            prevLineT = newStart;
            for (YrcParser.Word w : l.words) {
                long rel = w.t - oldStart;
                w.t = Math.max(0L, newStart + rel);
            }
        }
        // 分段对齐后若某句词尾超出下一句新起点，按比例收敛本句词跨度，防止两句高亮重叠
        for (int i = 0; i < lines.size() - 1; i++) {
            YrcParser.Line l = lines.get(i);
            long nextStart = lines.get(i + 1).t;
            if (nextStart <= l.t) continue;
            long avail = nextStart - l.t;
            if (l.d > avail) l.d = avail;
            if (l.words.isEmpty()) continue;
            YrcParser.Word lastW = l.words.get(l.words.size() - 1);
            long end = lastW.t + lastW.d;
            if (end > nextStart && end > l.t) {
                double scale = (double) avail / (end - l.t);
                long prevW = l.t;
                for (YrcParser.Word w : l.words) {
                    long wt = l.t + Math.round((w.t - l.t) * scale);
                    w.t = Math.max(prevW, wt);
                    w.d = Math.max(0L, Math.round(w.d * scale));
                    prevW = w.t;
                }
            }
        }
        return lines;
    }

    private LyricsAligner() {}
}
