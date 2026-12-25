package com.phonelink.bridge;

import android.app.Notification;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Set;

/**
 * 导航信息桥：高德 / 百度 / 腾讯地图。
 * 1. 读地图 App 导航时的常驻通知（文字 + 大图标，大图标通常就是转向箭头）
 * 2. 高德车机标准广播 AUTONAVI_STANDARD_BROADCAST_SEND（手机版不一定发，发了就优先用）
 * 同时把原始数据记进 nav_log.txt，便于按实际字段做精细适配。
 */
final class NavBridge {
    interface Sink { void send(JSONObject o); }
    interface Connected { boolean get(); }
    interface Active { StatusBarNotification[] get(); }

    // 不用 Set.of（安卓 11 才有），兼容更老的系统
    static final Set<String> MAP_PKGS = new java.util.HashSet<>(java.util.Arrays.asList(
            "com.autonavi.minimap",      // 高德地图
            "com.autonavi.amapauto",     // 高德车机版
            "com.autonavi.amapautolite",
            "com.baidu.BaiduMap",        // 百度地图
            "com.baidu.naviauto",
            "com.tencent.map",           // 腾讯地图
            "com.sogou.map.android.maps"));

    private static final String AMAP_ACTION = "AUTONAVI_STANDARD_BROADCAST_SEND";
    private static final long LOG_LIMIT = 300 * 1024;

    private final Context ctx;
    private final Sink sink;
    private JSONObject last;
    private String lastNotifKey;
    private long lastBroadcastAt;
    private BroadcastReceiver amapReceiver;

    private final Connected connected;
    private final Active active;
    private long lastViewsAt;
    private int lastIconHash;
    private String lastIconB64;

    NavBridge(Context ctx, Sink sink, Connected connected, Active active) {
        this.ctx = ctx;
        this.sink = sink;
        this.connected = connected;
        this.active = active;
    }

    void start() {
        amapReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) { onAmapBroadcast(i); }
        };
        IntentFilter f = new IntentFilter(AMAP_ACTION);
        // 高德从本应用外发送导航广播。带 flags 的重载从最低支持的 API 26 即可使用。
        int flags = Build.VERSION.SDK_INT >= 33 ? Context.RECEIVER_EXPORTED : 0;
        ctx.registerReceiver(amapReceiver, f, flags);
    }

    void stop() {
        try { if (amapReceiver != null) ctx.unregisterReceiver(amapReceiver); } catch (Exception ignored) {}
    }

    /** 副屏刚连上时补发当前导航状态；若断连期间通知已消失则清理旧缓存并重扫。 */
    void resend() {
        try {
            StatusBarNotification[] all = active.get();
            if (last != null && "notif".equals(last.optString("src")) && all != null) {
                boolean alive = false;
                for (StatusBarNotification sbn : all) {
                    if (sbn.getKey().equals(lastNotifKey)) { alive = true; break; }
                }
                if (!alive) { last = null; lastNotifKey = null; }
            }
            if (last != null) { sink.send(last); return; }
            if (all == null) return;
            for (StatusBarNotification sbn : all) {
                if (MAP_PKGS.contains(sbn.getPackageName())) {
                    lastViewsAt = 0;
                    onPosted(sbn);
                    if (last != null) break;
                }
            }
        } catch (Exception e) {
            log("scan failed " + e);
        }
    }

    void onPosted(StatusBarNotification sbn) {
        if (sbn == null || !MAP_PKGS.contains(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if (n == null) return;
        Bundle ex = n.extras != null ? n.extras : Bundle.EMPTY;
        boolean navCategory = Notification.CATEGORY_NAVIGATION.equals(n.category)
                || Notification.CATEGORY_SERVICE.equals(n.category);
        if (!connected.get()) {
            if (sbn.isOngoing() || navCategory) lastNotifKey = sbn.getKey();
            return; // 省电：没连副屏不处理
        }
        log("notif " + sbn.getPackageName() + " ongoing=" + sbn.isOngoing() + " cat=" + n.category + " " + dump(ex));
        // 高德广播 3 秒内来过，就以广播为准
        if (System.currentTimeMillis() - lastBroadcastAt < 3000) return;
        try {
            String t0 = str(ex, Notification.EXTRA_TITLE);
            String x0 = str(ex, Notification.EXTRA_TEXT);
            String sub0 = str(ex, Notification.EXTRA_SUB_TEXT);
            String big0 = str(ex, Notification.EXTRA_BIG_TEXT);
            String info0 = str(ex, Notification.EXTRA_INFO_TEXT);
            String ticker = n.tickerText == null ? "" : n.tickerText.toString().trim();

            java.util.List<String> rawLines = new java.util.ArrayList<>();
            addText(rawLines, t0);
            addText(rawLines, x0);
            addText(rawLines, big0);
            addText(rawLines, sub0);
            addText(rawLines, info0);
            addText(rawLines, ticker);
            collectBundleTexts(ex, rawLines, 0);

            // 标准字段缺少明确路况/距离数字时，从自定义 RemoteViews（含 vivo 原子通知/展开布局/反射动作）提取
            if (!hasTurnOrDist(t0) && !hasTurnOrDist(x0)) {
                long now = System.currentTimeMillis();
                if (now - lastViewsAt < 900 && last != null && sbn.getKey().equals(lastNotifKey)) return;
                lastViewsAt = now;
                java.util.List<String> vLines = viewTexts(sbn.getPackageName(), n);
                log("views " + vLines);
                for (String vl : vLines) addText(rawLines, vl);
            }

            java.util.List<String> lines = normalizeLines(rawLines);
            // 非 ongoing 的营销推送（领券/打车福利等）直接过滤；兼容 vivo 胶囊/导航类别无 ongoing 标记的通知
            if (!sbn.isOngoing() && !navCategory && !looksLikeActiveNav(lines)) return;
            if (isPromoText(lines)) return;

            String pickedTitle = pickTitle(lines, t0);
            String pickedRoad = pickRoad(lines, pickedTitle);
            String pickedRemain = pickRemain(lines, sub0);
            if (pickedRoad.isEmpty() && !x0.isEmpty() && !x0.equals(pickedTitle)) pickedRoad = x0;
            if (!looksLikeActiveNav(lines) && (pickedTitle.isEmpty() || pickedTitle.equals(appName(sbn.getPackageName())))
                    && (pickedRoad.isEmpty() || "正在导航".equals(pickedRoad))) {
                // 仅有“高德地图 · 正在导航”占位、尚无任何路线文字时不误弹空卡片，等下一帧引导数据
                if (!sbn.isOngoing()) return;
            }

            JSONObject o = new JSONObject();
            o.put("t", "nav");
            o.put("src", "notif");
            o.put("app", appName(sbn.getPackageName()));
            o.put("title", pickedTitle);
            o.put("text", pickedRoad);
            o.put("sub", pickedRemain);
            o.put("big", big0);
            o.put("info", info0);
            String icon = iconB64(n);
            if (icon != null) o.put("icon", icon);
            lastNotifKey = sbn.getKey();
            emit(o);
        } catch (Exception ignored) {}
    }

    void onRemoved(StatusBarNotification sbn) {
        if (sbn == null || !sbn.getKey().equals(lastNotifKey)) return;
        lastNotifKey = null;
        end();
    }

    private void onAmapBroadcast(Intent i) {
        Bundle ex = i.getExtras();
        if (ex == null) return;
        int type = ex.getInt("KEY_TYPE", -1);
        if (type == 10019) { // 导航状态：8/9/12/2 等表示导航结束或退出（即使副屏暂未连接也要清掉旧缓存）
            int state = ex.getInt("EXTRA_STATE", -1);
            if (state == 9 || state == 12 || state == 2 || state == 8) {
                last = null;
                lastIconB64 = null;
                lastIconHash = 0;
                if (connected.get()) end();
            }
            return;
        }
        if (!connected.get()) return; // 省电：没连副屏不处理实时引导广播
        log("amap-broadcast " + dump(ex));
        try {
            if (type == 10001) { // 引导信息
                lastBroadcastAt = System.currentTimeMillis();
                JSONObject o = new JSONObject();
                o.put("t", "nav");
                o.put("src", "amap");
                o.put("app", "高德地图");
                String dist = fmtDist(ex.getInt("SEG_REMAIN_DIS", -1));
                String act = turnName(ex.getInt("ICON", -1));
                o.put("title", (dist + " " + act).trim());
                String nextRoad = nz(ex.getString("NEXT_ROAD_NAME")).trim();
                o.put("text", nextRoad.isEmpty() ? "" : "进入 " + nextRoad);
                o.put("sub", ("剩余 " + fmtDist(ex.getInt("ROUTE_REMAIN_DIS", -1))
                        + " · " + fmtTime(ex.getInt("ROUTE_REMAIN_TIME", -1))).replaceAll("^剩余\\s*·\\s*", ""));
                o.put("iconId", ex.getInt("ICON", -1));
                emit(o);
            }
        } catch (Exception ignored) {}
    }

    private void emit(JSONObject o) {
        last = o;
        sink.send(o);
    }

    private void end() {
        last = null;
        lastIconB64 = null;
        lastIconHash = 0;
        try {
            JSONObject o = new JSONObject();
            o.put("t", "nav");
            o.put("end", true);
            sink.send(o);
        } catch (Exception ignored) {}
    }

    // ---------------- 工具 ----------------

    private static void addText(java.util.List<String> out, String s) {
        if (s == null) return;
        for (String part : s.split("[\\r\\n]+")) {
            String t = part.trim();
            if (!t.isEmpty() && !out.contains(t)) out.add(t);
        }
    }

    /** 递归提取 vivo 原子通知 / Android 实况通知等塞在 extras 自定义字段里的文字 */
    private static void collectBundleTexts(Bundle b, java.util.List<String> out, int depth) {
        if (b == null || depth > 2) return;
        try {
            for (String k : b.keySet()) {
                if (k == null || k.startsWith("android.appInfo") || k.contains(" token")) continue;
                Object v = b.get(k);
                if (v instanceof CharSequence) {
                    String s = v.toString().trim();
                    if (s.length() >= 2 && s.length() <= 120 && !s.startsWith("android.")) addText(out, s);
                } else if (v instanceof Bundle) {
                    collectBundleTexts((Bundle) v, out, depth + 1);
                }
            }
        } catch (Exception ignored) {}
    }

    /** 把通知的自定义布局渲染出来（带系统主题上下文，失败时反射兜底读取 RemoteViews 内部文本动作） */
    private java.util.List<String> viewTexts(String pkg, Notification n) {
        java.util.List<String> out = new java.util.ArrayList<>();
        android.widget.RemoteViews[] candidates = new android.widget.RemoteViews[]{
                n.bigContentView, n.contentView, n.headsUpContentView,
                n.publicVersion != null ? n.publicVersion.bigContentView : null,
                n.publicVersion != null ? n.publicVersion.contentView : null
        };
        Context themed = new android.view.ContextThemeWrapper(ctx, android.R.style.Theme_DeviceDefault);
        for (android.widget.RemoteViews rv : candidates) {
            if (rv == null) continue;
            int before = out.size();
            try {
                android.view.View v = rv.apply(themed, new android.widget.FrameLayout(themed));
                collect(v, out);
            } catch (Throwable e) {
                log("views apply fallback " + pkg + ": " + e.getClass().getSimpleName());
            }
            if (out.size() == before) reflectRemoteViewsText(rv, out);
            if (!out.isEmpty()) break;
        }
        return out;
    }

    /** 当 OEM/自定义 View 导致 RemoteViews.apply 失败时，直接从 mActions 反射提取 setTextViewText 的文本 */
    private static void reflectRemoteViewsText(android.widget.RemoteViews rv, java.util.List<String> out) {
        try {
            java.lang.reflect.Field f = android.widget.RemoteViews.class.getDeclaredField("mActions");
            f.setAccessible(true);
            Object list = f.get(rv);
            if (!(list instanceof java.util.List)) return;
            for (Object act : (java.util.List<?>) list) {
                if (act == null) continue;
                Class<?> c = act.getClass();
                while (c != null && c != Object.class) {
                    for (java.lang.reflect.Field af : c.getDeclaredFields()) {
                        if (CharSequence.class.isAssignableFrom(af.getType()) || af.getType() == Object.class) {
                            af.setAccessible(true);
                            Object val = af.get(act);
                            if (val instanceof CharSequence) {
                                String s = val.toString().trim();
                                if (!s.isEmpty() && !s.startsWith("set")) addText(out, s);
                            }
                        }
                    }
                    c = c.getSuperclass();
                }
            }
        } catch (Throwable ignored) {}
    }

    private static void collect(android.view.View v, java.util.List<String> out) {
        if (v == null || v.getVisibility() == android.view.View.GONE) return;
        if (v instanceof android.widget.TextView) {
            CharSequence cs = ((android.widget.TextView) v).getText();
            String t = cs == null ? "" : cs.toString().trim();
            if (!t.isEmpty() && !out.contains(t)) out.add(t);
        } else if (v instanceof android.view.ViewGroup) {
            android.view.ViewGroup g = (android.view.ViewGroup) v;
            for (int i = 0; i < g.getChildCount(); i++) collect(g.getChildAt(i), out);
        }
    }

    private static final java.util.regex.Pattern PURE_NUM = java.util.regex.Pattern.compile("^[\\d.]+$");
    private static final java.util.regex.Pattern PURE_UNIT = java.util.regex.Pattern.compile("^(米|公里|千米|km|m)$", java.util.regex.Pattern.CASE_INSENSITIVE);
    static final java.util.regex.Pattern DIST = java.util.regex.Pattern.compile("^[\\d.]+\\s*(米|公里|千米|km|m)$", java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final java.util.regex.Pattern INLINE_NAV = java.util.regex.Pattern.compile(
            "(?:前方|约|行驶|骑行|步行|距离路口|还有)?\\s*([\\d.]+\\s*(?:米|公里|千米|km|m))(?:后)?\\s*(.*)$",
            java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final java.util.regex.Pattern INLINE_ROAD_TURN = java.util.regex.Pattern.compile(
            "^(沿[^\\d，,。\\s]{2,18}?)(?:行驶|骑行|继续行驶|直行)?\\s*([\\d.]+\\s*(?:米|公里|千米|km|m))(?:后)?\\s*(.*)$",
            java.util.regex.Pattern.CASE_INSENSITIVE);

    /** 合并高德自定义布局里拆成两个 TextView 的“280”+“米”，以及拆分复合句“沿XX路骑行300米左转进入YY路” */
    static java.util.List<String> normalizeLines(java.util.List<String> raw) {
        java.util.List<String> merged = new java.util.ArrayList<>();
        if (raw == null) return merged;
        for (int i = 0; i < raw.size(); i++) {
            String cur = raw.get(i) == null ? "" : raw.get(i).trim();
            if (cur.isEmpty()) continue;
            if (PURE_NUM.matcher(cur).matches() && i + 1 < raw.size()) {
                String nxt = raw.get(i + 1) == null ? "" : raw.get(i + 1).trim();
                if (PURE_UNIT.matcher(nxt).matches()) {
                    merged.add(cur + nxt);
                    i++;
                    continue;
                }
            }
            java.util.regex.Matcher rm = INLINE_ROAD_TURN.matcher(cur);
            if (rm.matches()) {
                String road0 = rm.group(1).trim();
                String dist = rm.group(2).trim();
                String tail = rm.group(3).trim();
                merged.add((dist + " " + tail).trim());
                if (!road0.isEmpty()) merged.add(road0);
                continue;
            }
            merged.add(cur);
        }
        return merged;
    }

    private static boolean hasTurnOrDist(String s) {
        return s != null && (s.matches(".*\\d+\\s*(米|公里|千米|km|m).*")
                || s.matches(".*(左转|右转|掉头|调头|直行|环岛|靠左|靠右|推行|天桥|到达目的地).*"));
    }

    static boolean looksLikeActiveNav(java.util.List<String> lines) {
        for (String s : lines) {
            if (hasTurnOrDist(s)) return true;
            if (s.matches(".*(剩余|预计).*\\d+.*(公里|米|分钟|小时|:).*")) return true;
        }
        return false;
    }

    private static boolean isPromoText(java.util.List<String> lines) {
        for (String s : lines) {
            if (s.matches(".*(打车券|优惠券|立减|补贴|领券|红包|特惠|限时福利).*")) return true;
        }
        return false;
    }

    /** 标题：距离 + 动作，兼容“300米 左转”、“前方300米后左转进入建设路”、“前方路口右转” */
    static String pickTitle(java.util.List<String> lines, String fallback) {
        java.util.List<String> norm = normalizeLines(lines);
        for (int i = 0; i < norm.size(); i++) {
            String s = norm.get(i);
            if (s.startsWith("剩余") || s.startsWith("距终点") || s.startsWith("距离终点") || s.startsWith("距离目的地")) continue;
            if (s.matches("^[\\d.]+\\s*(米|公里|千米|km|m).*")) {
                if (DIST.matcher(s).matches() && i + 1 < norm.size() && isAction(norm.get(i + 1))) return s + " " + norm.get(i + 1);
                return cleanInlineRoadFromTitle(s);
            }
            java.util.regex.Matcher m = INLINE_NAV.matcher(s);
            if (m.matches() && !s.contains("剩余")) {
                String dist = m.group(1).trim();
                String rest = m.group(2).trim();
                if (rest.isEmpty() && i + 1 < norm.size() && isAction(norm.get(i + 1))) return dist + " " + norm.get(i + 1);
                return cleanInlineRoadFromTitle((dist + (rest.isEmpty() ? "" : " " + rest)).trim());
            }
        }
        for (String s : norm) {
            if (s.matches("^(前方路口|即将|请)?(左转|右转|掉头|调头|直行|靠左|靠右|进入环岛|到达目的地|下车推行).*")) return s;
        }
        return fallback;
    }

    private static String cleanInlineRoadFromTitle(String title) {
        int idx = title.indexOf("进入");
        if (idx > 0 && title.substring(0, idx).matches(".*(左|右|直行|掉头|调头|环岛|靠).*")) {
            return title.substring(0, idx).trim();
        }
        return title;
    }

    static boolean isAction(String s) {
        return s.length() <= 10 && s.matches(".*(左|右|直行|掉头|调头|环岛|到达|进入|驶出|靠|推行|天桥).*");
    }

    /** 路名：带“进入/沿/往”的一行（或从复合句“前方300米左转进入建设路”中拆出“进入建设路”），或不含数字的纯路名 */
    static String pickRoad(java.util.List<String> lines, String title) {
        java.util.List<String> norm = normalizeLines(lines);
        for (String s : norm) if (s.matches("^(进入|沿|往|朝|驶入).*") && !s.equals(title)) return s;
        for (String s : norm) {
            int idx = s.indexOf("进入");
            if (idx > 0 && idx + 2 < s.length()) {
                String tail = s.substring(idx).split("[，,·。]")[0].trim();
                if (tail.length() >= 3) return tail;
            }
        }
        for (String s : norm) {
            if (!title.contains(s) && !s.matches(".*\\d.*") && s.length() >= 2
                    && !isAction(s) && !s.matches(".*(导航|高德|百度|腾讯|地图|退出|关闭|语音).*")) return s;
        }
        return "";
    }

    /** 剩余里程/时间 */
    static String pickRemain(java.util.List<String> lines, String fallback) {
        java.util.List<String> norm = normalizeLines(lines);
        StringBuilder sb = new StringBuilder();
        for (String s : norm) {
            if (s.matches(".*(剩余|距终点|距离终点|距离目的地|到达|分钟|小时).*")
                    && s.matches(".*\\d.*") && !s.matches("^[\\d.]+\\s*(米|公里)$")) {
                if (sb.length() > 0) sb.append(" · ");
                sb.append(s);
            }
        }
        return sb.length() > 0 ? sb.toString() : fallback;
    }

    private String iconB64(Notification n) {
        try {
            Drawable d = null;
            Icon large = n.getLargeIcon();
            if (large != null) d = large.loadDrawable(ctx);
            if (d == null) return null;
            int w = Math.max(1, Math.min(160, d.getIntrinsicWidth()));
            int h = Math.max(1, Math.min(160, d.getIntrinsicHeight()));
            Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            try {
                d.setBounds(0, 0, w, h);
                d.draw(new Canvas(b));
                int hash = 1;
                for (int gy = 0; gy < 4; gy++) {
                    int y = Math.min(h - 1, (gy * 2 + 1) * h / 8);
                    for (int gx = 0; gx < 4; gx++) {
                        int x = Math.min(w - 1, (gx * 2 + 1) * w / 8);
                        hash = 31 * hash + (w << 12) + (h << 4) + b.getPixel(x, y);
                    }
                }
                if (lastIconB64 != null && hash == lastIconHash) return lastIconB64;
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                b.compress(Bitmap.CompressFormat.PNG, 100, bos);
                lastIconHash = hash;
                lastIconB64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                return lastIconB64;
            } finally {
                b.recycle();
            }
        } catch (Exception e) {
            return null;
        }
    }

    private String appName(String pkg) {
        if (pkg.startsWith("com.autonavi")) return "高德地图";
        if (pkg.startsWith("com.baidu")) return "百度地图";
        if (pkg.startsWith("com.tencent")) return "腾讯地图";
        return pkg;
    }

    private static String str(Bundle b, String k) {
        CharSequence cs = b.getCharSequence(k);
        return cs == null ? "" : cs.toString();
    }

    private static String nz(String s) { return s == null ? "" : s; }

    private static String fmtDist(int m) {
        if (m < 0) return "";
        return m >= 1000 ? String.format(Locale.US, "%.1f公里", m / 1000f) : m + "米";
    }

    private static String fmtTime(int s) {
        if (s < 0) return "";
        int min = (s + 59) / 60;
        return min >= 60 ? (min / 60) + "小时" + (min % 60) + "分" : min + "分钟";
    }

    /** 高德 ICON 编号 -> 文字（常用部分）。 */
    private static String turnName(int icon) {
        switch (icon) {
            case 2: return "左转";
            case 3: return "右转";
            case 4: return "向左前方";
            case 5: return "向右前方";
            case 6: return "向左后方";
            case 7: return "向右后方";
            case 8: return "掉头";
            case 9: return "直行";
            case 10: return "到达途经点";
            case 11: return "进入环岛";
            case 12: return "驶出环岛";
            case 15: return "到达目的地";
            default: return "";
        }
    }

    private static String dump(Bundle b) {
        StringBuilder sb = new StringBuilder("{");
        for (String k : b.keySet()) {
            Object v = b.get(k);
            if (v == null || v instanceof CharSequence || v instanceof Number || v instanceof Boolean) {
                sb.append(k).append('=').append(v).append("; ");
            } else {
                sb.append(k).append("=<").append(v.getClass().getSimpleName()).append(">; ");
            }
        }
        return sb.append('}').toString();
    }

    private String lastLog;

    private synchronized void log(String line) {
        if (line.equals(lastLog)) return; // 导航通知每秒刷新，相同内容不重复记
        lastLog = line;
        try {
            File f = logFile(ctx);
            if (f.length() > LOG_LIMIT) f.delete();
            try (FileWriter w = new FileWriter(f, true)) {
                w.write(new SimpleDateFormat("MM-dd HH:mm:ss", Locale.US).format(new Date()) + " " + line + "\n");
            }
        } catch (Exception ignored) {}
    }

    static File logFile(Context c) { return new File(c.getFilesDir(), "nav_log.txt"); }
}
