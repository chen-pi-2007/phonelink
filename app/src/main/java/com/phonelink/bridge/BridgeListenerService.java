package com.phonelink.bridge;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSession;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.service.notification.NotificationListenerService;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 主手机端核心。
 * 作为通知监听服务由系统绑定：进程被杀后系统会自动重新绑定，这是保活的关键（同 GKD 的无障碍服务思路）。
 * 职责：读取当前媒体会话 -> 通过蓝牙 RFCOMM 推给副屏；接收副屏的控制命令 -> 执行。
 */
public class BridgeListenerService extends NotificationListenerService {
    private static final String TAG = "PhoneLinkSrc";
    private static final String CH = "bridge";

    static volatile String status = "未启动";
    /** 给主手机首页显示：当前在放什么、连着哪台副屏（不额外耗电，只是记下已有的数据） */
    static volatile String nowTitle = "", nowArtist = "", nowApp = "", nowArt = "", displayName = "";
    static volatile BridgeListenerService instance;

    private HandlerThread worker;
    private Handler h;
    private MediaSessionManager msm;
    private MediaController current;
    private volatile BluetoothSocket socket;
    private volatile OutputStream out;
    private volatile boolean running;
    private volatile boolean fgStarted;
    private volatile boolean pushingApk;
    private String lastArtKey;
    private String lastArtB64;

    private final MediaSessionManager.OnActiveSessionsChangedListener sessionsListener =
            controllers -> h.post(this::pickController);

    /** 所有活跃会话都挂监听，任何一个 App 开始播放都能立刻感知（修复：只盯着第一个会话导致切不到 QQ 音乐）。 */
    private final Map<MediaSession.Token, MediaController> watched = new HashMap<>();
    private final Map<MediaSession.Token, MediaController.Callback> callbacks = new HashMap<>();
    /** 每个会话最近一次进入“播放中”的时间，多个同时播放时选最新开始的。 */
    private final Map<MediaSession.Token, Long> playingSince = new HashMap<>();
    /** 副屏手动固定的来源包名，null 为自动。 */
    private String pinnedPkg;

    private MediaController.Callback callbackFor(MediaSession.Token token) {
        return new MediaController.Callback() {
            @Override public void onMetadataChanged(MediaMetadata m) {
                if (isCurrent(token)) { pushState(); scheduleSettle(); }
            }
            @Override public void onPlaybackStateChanged(PlaybackState s) {
                boolean nowPlaying = s != null && s.getState() == PlaybackState.STATE_PLAYING;
                boolean justStarted = false;
                if (nowPlaying) {
                    if (!playingSince.containsKey(token)) {
                        playingSince.put(token, SystemClock.elapsedRealtime());
                        justStarted = true;
                    }
                } else {
                    playingSince.remove(token);
                }
                if (!pickController() && isCurrent(token)) pushState();
                if (justStarted && isCurrent(token)) scheduleSettle();
            }
            @Override public void onQueueChanged(List<MediaSession.QueueItem> q) { if (isCurrent(token)) pushState(); }
            @Override public void onSessionDestroyed() { pickController(); }
        };
    }

    private boolean isCurrent(MediaSession.Token t) {
        return current != null && current.getSessionToken().equals(t);
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        if (running) return;
        status = "服务已启动，正在初始化…";
        try {
            init();
        } catch (Throwable e) {
            // 把启动失败的原因直接显示在设置页，方便排查
            status = "启动出错：" + e;
            Log.e(TAG, "init failed", e);
        }
    }

    private void init() {
        running = true;
        instance = this;
        startFg();
        worker = new HandlerThread("bridge");
        worker.start();
        h = new Handler(worker.getLooper());
        msm = getSystemService(MediaSessionManager.class);
        ComponentName me = new ComponentName(this, BridgeListenerService.class);
        carPkgs.addAll(Proto.prefs(this).getStringSet("car_pkgs", java.util.Collections.emptySet()));
        h.post(() -> {
            try {
                msm.addOnActiveSessionsChangedListener(sessionsListener, me, h);
            } catch (SecurityException e) {
                status = "缺少通知使用权";
            }
            pickController();
        });
        nav = new NavBridge(this, o -> h.post(() -> send(o)), () -> out != null, this::getActiveNotifications);
        nav.start();
        new Thread(this::serverLoop, "bt-server").start();
        scheduleUpdateCheck(60_000L);
        // 兜底轮询只在连着副屏时进行（每 5 秒校准进度）；没连时完全靠系统回调，不额外唤醒 CPU
        connectedTick = new Runnable() {
            @Override public void run() {
                if (!running || out == null) return;
                if (!pickController()) pushState();
                h.postDelayed(this, 5000);
            }
        };
    }

    private NavBridge nav;
    private Runnable connectedTick;
    // 流媒体切歌或刚恢复播放时解码器启动常滞后 200~500ms，900ms 后快速补采一次进度，避免首句等 5 秒才校准
    private final Runnable settleTick = new Runnable() {
        @Override public void run() {
            if (running && out != null && current != null) pushState();
        }
    };
    private void scheduleSettle() {
        if (out == null || h == null) return;
        h.removeCallbacks(settleTick);
        h.postDelayed(settleTick, 900);
    }
    private final LyricsFetcher lyrics = new LyricsFetcher();
    private String lyricKey;
    private long lyricDuration;
    private JSONObject lastLyrics;
    private volatile String pendingBeatRaw;
    private final Runnable flushBeat = new Runnable() {
        @Override public void run() {
            String raw = pendingBeatRaw;
            pendingBeatRaw = null;
            if (raw != null && out != null) sendLine(raw);
        }
    };
    private final BeatSource beat = new BeatSource(raw -> {
        if (out == null || h == null) return;
        boolean needSchedule = (pendingBeatRaw == null);
        pendingBeatRaw = raw;
        if (needSchedule) h.post(flushBeat);
    });
    private boolean displayWantsBeat = true; // 旧版副屏不发开关，默认保留原有行为

    /** 听书类 App 不搜歌词（LinkedHashSet 保持固定顺序） */
    private static final java.util.Set<String> BOOK_PKGS = new java.util.LinkedHashSet<>(java.util.Arrays.asList(
            "com.dragon.read", "com.ximalaya.ting.android", "com.ximalaya.ting.lite",
            "com.xs.fm", "com.phoenix.read", "com.lazyaudio.yayagushi", "bubei.tingshu"));
    /** 律动白名单：音乐 / 听书 App（LinkedHashSet 保持副屏空态启动入口顺序稳定） */
    private static final java.util.Set<String> BEAT_PKGS = new java.util.LinkedHashSet<>(java.util.Arrays.asList(
            "com.tencent.qqmusic", "com.netease.cloudmusic", "com.kugou.android", "cn.kuwo.player",
            "com.dragon.read", "com.ximalaya.ting.android", "com.xs.fm", "com.phoenix.read",
            "com.luna.music", "com.spotify.music", "com.apple.android.music"));

    /** 换歌时搜歌词；旧歌的结果晚到时按 key 丢弃 */
    private void maybeFetchLyrics(String pkg, String title, String artist, long duration) {
        String key = LyricsFetcher.key(title, artist);
        if (LyricsMatch.cacheKey(pkg, key, lyricDuration).equals(lyricKey)
                && !LyricsMatch.changedDuration(lyricDuration, duration)) return;
        lyricDuration = duration;
        lyricKey = LyricsMatch.cacheKey(pkg, key, duration);
        lastLyrics = null;
        if (title == null || title.isEmpty() || BOOK_PKGS.contains(pkg) || duration > 15 * 60_000L) {
            try {
                JSONObject empty = new JSONObject().put("t", "lyrics").put("key", key)
                        .put("pkg", pkg).put("duration", duration).put("lines", new JSONArray());
                lastLyrics = empty;
                send(empty);
            } catch (Exception ignored) {}
            return;
        }
        lyrics.fetch(pkg, title, artist, duration, (k, msg) -> h.post(() -> {
            if (!k.equals(lyricKey)) return;
            lastLyrics = msg;
            send(msg);
        }));
    }

    // ---------- “车载蓝牙歌词”识别 ----------
    // 开启后播放器（如 QQ 音乐）把当前一句歌词塞进标题，把“歌名-歌手”塞进歌手字段。
    // 判定：同一首歌（时长、专辑不变）且进度连续，但标题在变 → 车载歌词模式；此时从歌手字段拆出真歌名。
    private String ltPkg = "", ltAlbum = "", ltTitle = "";
    private long ltDur = -1, ltPos, ltSameTitleSince = -1;
    private boolean carLyricMode, carConfirmedThisTrack;
    /** 开着“车载蓝牙歌词”的 App（按包名记住，切走再切回来不用重新识别） */
    private final java.util.Set<String> carPkgs = new java.util.HashSet<>();

    private String[] fixCarLyrics(String pkg, MediaMetadata m, long pos) {
        String title = str(m, MediaMetadata.METADATA_KEY_TITLE);
        String artist = str(m, MediaMetadata.METADATA_KEY_ARTIST);
        String album = str(m, MediaMetadata.METADATA_KEY_ALBUM);
        long dur = m.getLong(MediaMetadata.METADATA_KEY_DURATION);
        boolean sameTrack = pkg.equals(ltPkg) && dur > 0 && dur == ltDur && album.equals(ltAlbum);
        String[] split = CarLyrics.splitArtist(artist);
        boolean autoExited = false;
        if (!sameTrack) {
            // 换歌或从别的 App 切回来：这个 App 之前开着车载歌词，就直接沿用（以前要等唱到下一句才认出来，
            // 暂停时永远认不出，期间拿“当前这句歌词”当歌名去搜，结果只剩一行歌词）
            carLyricMode = carPkgs.contains(pkg) && split != null;
            carConfirmedThisTrack = false;
            ltSameTitleSince = pos >= 0 ? pos : -1;
        } else if (!title.equals(ltTitle)) {
            ltSameTitleSince = pos >= 0 ? pos : -1;
            if (pos >= ltPos - 3000 && split != null) {
                carLyricMode = true;
                carConfirmedThisTrack = true;
            }
        } else if (carLyricMode && !carConfirmedThisTrack && pos >= 0) {
            // 仅凭历史记忆进入车载模式后，连续播放超过 45 秒标题仍未变过：说明已关闭车载歌词，自动解除
            if (ltSameTitleSince < 0 || pos < ltSameTitleSince) ltSameTitleSince = pos;
            else if (pos - ltSameTitleSince >= 45_000L) {
                carLyricMode = false;
                autoExited = carPkgs.remove(pkg);
            }
        }
        boolean changed = autoExited || (carLyricMode ? carPkgs.add(pkg)
                : sameTrack && split == null && carPkgs.remove(pkg)); // 歌手字段不再是“歌名-歌手”：用户关掉了车载歌词
        if (changed) Proto.prefs(this).edit().putStringSet("car_pkgs", new java.util.HashSet<>(carPkgs)).apply(); // 更新重启后也记得
        ltPkg = pkg; ltAlbum = album; ltDur = dur; ltTitle = title; ltPos = pos;
        if (carLyricMode && split != null) return new String[]{split[0], split[1], title.equals(split[0]) ? null : title};
        return new String[]{title, artist, null};
    }

    /** 视频/社交等非音乐应用不自动开启律动采集，避免刷视频时额外耗电；其他所有正规音乐/本地播放器均自动支持律动 */
    private static final java.util.Set<String> NO_BEAT_PKGS = new java.util.HashSet<>(java.util.Arrays.asList(
            "com.ss.android.ugc.aweme", "com.ss.android.ugc.aweme.lite",
            "com.smile.gifmaker", "com.kuaishou.nebula",
            "com.tencent.mm", "com.tencent.mobileqq",
            "tv.danmaku.bili", "com.bilibili.app.in",
            "com.qiyi.video", "com.tencent.qqlive", "com.youku.phone",
            "com.google.android.youtube", "com.xingin.xhs"));

    static boolean allowsBeat(String pkg) {
        return pkg != null && !pkg.isEmpty() && !NO_BEAT_PKGS.contains(pkg);
    }

    /** 律动只在：已连接 + 正在播放 + 非视频社交类播放器 + 有麦克风权限 时运行 */
    private void updateBeat(String pkg, boolean playing) {
        boolean want = displayWantsBeat && out != null && playing && allowsBeat(pkg)
                && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                   == android.content.pm.PackageManager.PERMISSION_GRANTED;
        if (want) beat.start(); else beat.stop();
    }

    @Override
    public void onNotificationPosted(android.service.notification.StatusBarNotification sbn) {
        if (nav != null && h != null && sbn != null && NavBridge.MAP_PKGS.contains(sbn.getPackageName())) {
            h.post(() -> nav.onPosted(sbn));
        }
    }

    @Override
    public void onNotificationRemoved(android.service.notification.StatusBarNotification sbn) {
        if (nav != null && h != null && sbn != null && NavBridge.MAP_PKGS.contains(sbn.getPackageName())) {
            h.post(() -> nav.onRemoved(sbn));
        }
    }

    @Override
    public void onListenerDisconnected() {
        super.onListenerDisconnected();
        // 被系统解绑时请求重新绑定
        requestRebind(new ComponentName(this, BridgeListenerService.class));
    }

    @Override
    public void onDestroy() {
        running = false;
        if (instance == this) instance = null;
        if (nav != null) nav.stop();
        beat.stop();
        lyrics.close();
        closeSocket();
        if (msm != null) msm.removeOnActiveSessionsChangedListener(sessionsListener);
        for (Map.Entry<MediaSession.Token, MediaController> e : watched.entrySet()) {
            e.getValue().unregisterCallback(callbacks.get(e.getKey()));
        }
        if (worker != null) worker.quitSafely();
        super.onDestroy();
    }

    void ensureForeground() {
        if (running && !fgStarted) startFg();
    }

    private void startFg() {
        if (fgStarted) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CH, "副屏桥接", NotificationManager.IMPORTANCE_MIN));
        PendingIntent pi = PendingIntent.getActivity(this, 0,
                new Intent(this, SourceActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, CH)
                .setSmallIcon(R.drawable.ic_link)
                .setContentTitle("手机副屏桥接运行中")
                .setContentIntent(pi)
                .setOngoing(true)
                .build();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            } else {
                startForeground(1, n);
            }
            fgStarted = true;
        } catch (Exception e) {
            Log.w(TAG, "startForeground failed", e);
        }
    }

    // ---------------- 媒体会话 ----------------

    private List<MediaController> sessions = new ArrayList<>();

    private boolean pickController() {
        List<MediaController> list;
        try {
            list = msm.getActiveSessions(new ComponentName(this, BridgeListenerService.class));
        } catch (SecurityException e) {
            status = "缺少通知使用权";
            return false;
        }
        sessions = list;
        // 同步监听集合
        Set<MediaSession.Token> alive = new HashSet<>();
        for (MediaController c : list) {
            MediaSession.Token t = c.getSessionToken();
            alive.add(t);
            if (!watched.containsKey(t)) {
                MediaController.Callback cb = callbackFor(t);
                c.registerCallback(cb, h);
                watched.put(t, c);
                callbacks.put(t, cb);
                PlaybackState s = c.getPlaybackState();
                if (s != null && s.getState() == PlaybackState.STATE_PLAYING) playingSince.put(t, 0L);
            }
        }
        for (Iterator<Map.Entry<MediaSession.Token, MediaController>> it = watched.entrySet().iterator(); it.hasNext(); ) {
            Map.Entry<MediaSession.Token, MediaController> e = it.next();
            if (!alive.contains(e.getKey())) {
                e.getValue().unregisterCallback(callbacks.remove(e.getKey()));
                playingSince.remove(e.getKey());
                it.remove();
            }
        }


        MediaController best = null;
        // 1) 副屏手动固定的来源
        if (pinnedPkg != null) {
            for (MediaController c : list) if (c.getPackageName().equals(pinnedPkg)) { best = c; break; }
        }
        // 2) 正在播放的，取最近开始播放的那个
        if (best == null) {
            long bestAt = -1;
            for (MediaController c : list) {
                PlaybackState s = c.getPlaybackState();
                if (s == null || s.getState() != PlaybackState.STATE_PLAYING) continue;
                Long at = playingSince.get(c.getSessionToken());
                long v = at == null ? 0 : at;
                if (v > bestAt) { bestAt = v; best = c; }
            }
        }
        // 3) 都没在播：保持当前
        if (best == null && current != null) {
            for (MediaController c : list) if (c.getSessionToken().equals(current.getSessionToken())) best = c;
        }
        if (best == null && !list.isEmpty()) best = list.get(0);
        if (best == null ? current == null : (current != null && best.getSessionToken().equals(current.getSessionToken()))) return false;
        current = best;
        artSent = false;
        pushState();
        return true;
    }

    /** 没连副屏时只记下歌名（给首页看），不编码封面、不发送，省电 */
    private void snapshotNow() {
        MediaController c = current;
        nowArt = "";
        if (c == null) { nowTitle = ""; nowArtist = ""; nowApp = ""; return; }
        nowApp = appLabel(c.getPackageName());
        MediaMetadata m = c.getMetadata();
        if (m != null) {
            String artist = str(m, MediaMetadata.METADATA_KEY_ARTIST);
            String[] split = carPkgs.contains(c.getPackageName()) ? CarLyrics.splitArtist(artist) : null;
            nowTitle = split == null ? str(m, MediaMetadata.METADATA_KEY_TITLE) : split[0];
            nowArtist = split == null ? artist : split[1];
        } else { nowTitle = ""; nowArtist = ""; }
    }

    private void pushState() {
        if (out == null) { snapshotNow(); return; }
        try {
            JSONObject o = new JSONObject();
            o.put("t", "state");
            JSONArray ss = new JSONArray();
            for (MediaController sc : sessions) {
                JSONObject so = new JSONObject();
                PlaybackState ps = sc.getPlaybackState();
                so.put("pkg", sc.getPackageName());
                so.put("app", appLabel(sc.getPackageName()));
                so.put("state", ps == null ? -1 : ps.getState());
                // App 图标每个只发一次（副屏缓存），用于来源切换按钮
                if (!iconSent.contains(sc.getPackageName())) {
                    String ic = appIconB64(sc.getPackageName());
                    if (ic != null) so.put("icon", ic);
                    iconSent.add(sc.getPackageName());
                }
                ss.put(so);
            }
            o.put("sessions", ss);
            o.put("pinned", pinnedPkg == null ? "" : pinnedPkg);
            o.put("ver", Updater.myVersionName(this)); // 副屏显示主手机版本，方便排查
            // 主手机的下一个闹钟（系统接口，无需权限），副屏显示在时钟旁
            android.app.AlarmManager.AlarmClockInfo alarm =
                    getSystemService(android.app.AlarmManager.class).getNextAlarmClock();
            o.put("nextAlarm", alarm == null ? 0 : alarm.getTriggerTime());
            MediaController c = current;
            if (c == null) {
                snapshotNow();
                o.put("none", true);
                putVolume(o);
                o.put("players", installedPlayers()); // 副屏可以点一个直接开播
                send(o);
                beat.stop();                   // 播放器都没了：停掉频谱采集，省电
                lyricKey = null; lastLyrics = null; // 之后续播同一首歌也要重新发歌词
                return;
            }
            String pkg = c.getPackageName();
            o.put("pkg", pkg);
            o.put("app", appLabel(pkg));
            MediaMetadata m = c.getMetadata();
            if (m != null) {
                o.put("title", str(m, MediaMetadata.METADATA_KEY_TITLE));
                o.put("artist", str(m, MediaMetadata.METADATA_KEY_ARTIST));
                o.put("album", str(m, MediaMetadata.METADATA_KEY_ALBUM));
                o.put("dTitle", str(m, MediaMetadata.METADATA_KEY_DISPLAY_TITLE));
                o.put("dSub", str(m, MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE));
                o.put("dDesc", str(m, MediaMetadata.METADATA_KEY_DISPLAY_DESCRIPTION));
                o.put("duration", m.getLong(MediaMetadata.METADATA_KEY_DURATION));
                putArt(o, m);
            } else {
                nowTitle = ""; nowArtist = ""; nowArt = "";
                o.put("hasArt", false);
                artSent = false;
            }
            PlaybackState s = c.getPlaybackState();
            if (s != null) {
                long pos = s.getPosition();
                boolean playing = s.getState() == PlaybackState.STATE_PLAYING;
                long sampledAt = SystemClock.elapsedRealtime();
                if (playing && pos >= 0 && s.getLastPositionUpdateTime() > 0) {
                    pos += (long) (Math.max(0, sampledAt - s.getLastPositionUpdateTime()) * s.getPlaybackSpeed());
                }
                o.put("pos", pos);
                o.put("posAt", sampledAt);
                o.put("playing", playing);
                o.put("speed", s.getPlaybackSpeed());
                o.put("actions", s.getActions());
            }
            putVolume(o);
            List<MediaSession.QueueItem> q = c.getQueue();
            if (q != null && !q.isEmpty()) {
                JSONArray arr = new JSONArray();
                long active = s != null ? s.getActiveQueueItemId() : -1;
                for (int i = 0; i < Math.min(q.size(), 100); i++) {
                    MediaSession.QueueItem it = q.get(i);
                    JSONObject qi = new JSONObject();
                    qi.put("id", it.getQueueId());
                    CharSequence tt = it.getDescription().getTitle();
                    CharSequence st = it.getDescription().getSubtitle();
                    qi.put("title", tt == null ? "" : tt.toString());
                    qi.put("sub", st == null ? "" : st.toString());
                    qi.put("active", it.getQueueId() == active);
                    arr.put(qi);
                }
                o.put("queue", arr);
            }
            String effTitle = null, effArtist = null;
            nowApp = appLabel(pkg);
            if (m != null) {
                String[] fixed = fixCarLyrics(pkg, m, o.optLong("pos"));
                effTitle = fixed[0];
                effArtist = fixed[1];
                o.put("title", effTitle);
                o.put("artist", effArtist);
                nowTitle = effTitle;
                nowArtist = effArtist;
                if (fixed[2] != null) o.put("line", fixed[2]); // 播放器塞进来的实时歌词
            }
            send(o);
            if (m != null) maybeFetchLyrics(pkg, effTitle, effArtist, m.getLong(MediaMetadata.METADATA_KEY_DURATION));
            updateBeat(pkg, s != null && s.getState() == PlaybackState.STATE_PLAYING);
        } catch (Exception e) {
            Log.w(TAG, "pushState", e);
        }
    }

    /** 4x4 网格像素指纹：避免无专辑名或黑胶中心孔封面的单像素碰撞，同时在车载歌词每句推同图时免重编码。 */
    static String artKey(String album, String artist, Bitmap bmp) {
        if (bmp == null) return "";
        int w = bmp.getWidth(), h = bmp.getHeight();
        if (w <= 0 || h <= 0) return "";
        int hash = 1;
        for (int gy = 0; gy < 4; gy++) {
            int y = Math.min(h - 1, (gy * 2 + 1) * h / 8);
            for (int gx = 0; gx < 4; gx++) {
                int x = Math.min(w - 1, (gx * 2 + 1) * w / 8);
                hash = 31 * hash + bmp.getPixel(x, y);
            }
        }
        return (album == null ? "" : album) + "|" + (artist == null ? "" : artist)
                + "|" + w + "x" + h + "|" + Integer.toHexString(hash);
    }

    private void putArt(JSONObject o, MediaMetadata m) throws Exception {
        Bitmap bmp = m.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
        if (bmp == null) bmp = m.getBitmap(MediaMetadata.METADATA_KEY_ART);
        if (bmp == null) bmp = m.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
        String key = artKey(str(m, MediaMetadata.METADATA_KEY_ALBUM), str(m, MediaMetadata.METADATA_KEY_ARTIST), bmp);
        boolean valid = !key.isEmpty();
        o.put("hasArt", valid);
        if (!valid) { artSent = false; nowArt = ""; return; }
        if (!key.equals(lastArtKey)) {
            int size = 320;
            int targetH = Math.max(1, size * bmp.getHeight() / Math.max(1, bmp.getWidth()));
            Bitmap scaled = Bitmap.createScaledBitmap(bmp, size, targetH, true);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, 75, bos);
            if (scaled != bmp) scaled.recycle();
            lastArtB64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
            lastArtKey = key;
            artSent = false;
        }
        nowArt = lastArtB64;
        // 封面只在变化后发一次，节省带宽
        if (!artSent) {
            o.put("art", lastArtB64);
            o.put("artKey", lastArtKey);
            artSent = true;
        }
    }

    private boolean artSent;
    private final java.util.Set<String> iconSent = new java.util.HashSet<>();

    private String appIconB64(String pkg) {
        try {
            android.graphics.drawable.Drawable d = getPackageManager().getApplicationIcon(pkg);
            Bitmap b = Bitmap.createBitmap(72, 72, Bitmap.Config.ARGB_8888);
            try {
                d.setBounds(0, 0, 72, 72);
                d.draw(new android.graphics.Canvas(b));
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                b.compress(Bitmap.CompressFormat.PNG, 100, bos);
                return Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
            } finally {
                b.recycle();
            }
        } catch (Exception e) {
            return null;
        }
    }

    private static String str(MediaMetadata m, String k) {
        CharSequence cs = m.getText(k);
        return cs == null ? "" : cs.toString();
    }

    private String appLabel(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            return pm.getApplicationLabel(ai).toString();
        } catch (Exception e) {
            return pkg;
        }
    }

    /** 主手机媒体音量与当前出声通道（蓝牙耳机/有线/外放），随状态一起发给副屏 */
    private void putVolume(JSONObject o) {
        try {
            android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
            o.put("vol", am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC));
            o.put("volMax", am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC));
            android.media.AudioDeviceInfo[] devs = am.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS);
            int[] types = new int[devs.length];
            String[] names = new String[devs.length];
            for (int i = 0; i < devs.length; i++) {
                types[i] = devs[i].getType();
                CharSequence pn = devs[i].getProductName();
                names[i] = pn == null ? "" : pn.toString();
            }
            AudioRoute route = AudioRoute.select(types, names, Build.MODEL);
            o.put("outKey", route.key);
            o.put("outName", route.label);
        } catch (Exception ignored) {}
    }

    // ---------- 副屏唤起播放器开播（主手机上播放器没开着也行） ----------

    /** 装了的音乐 / 听书 App（图标每个只发一次） */
    private JSONArray installedPlayers() {
        JSONArray arr = new JSONArray();
        android.content.pm.PackageManager pm = getPackageManager();
        java.util.List<String> order = new java.util.ArrayList<>(BEAT_PKGS);
        for (String p : BOOK_PKGS) if (!order.contains(p)) order.add(p);
        for (String p : order) {
            try {
                pm.getPackageInfo(p, 0);
                JSONObject x = new JSONObject().put("pkg", p).put("app", appLabel(p));
                if (!iconSent.contains(p)) {
                    String ic = appIconB64(p);
                    if (ic != null) x.put("icon", ic);
                    iconSent.add(p);
                }
                arr.put(x);
            } catch (Exception ignored) {} // 没装
        }
        return arr;
    }

    /**
     * 让播放器开始播放，不打开它的界面：
     * 1. 连接它的媒体浏览服务（车机 / 手表就是这样控制播放器的）直接 play()，进程没开会被系统拉起；
     * 2. 不让连（有的 App 只允许白名单）就给它发一个“播放”媒体键，和蓝牙耳机按播放键一样；
     * pkg 为空：交给系统，恢复上次播放的 App。
     */
    private void startPlayer(String pkg) {
        if (pkg == null || pkg.isEmpty()) { mediaKeyToSystem(); return; }
        Intent q = new Intent(android.service.media.MediaBrowserService.SERVICE_INTERFACE).setPackage(pkg);
        java.util.List<android.content.pm.ResolveInfo> svcs = getPackageManager().queryIntentServices(q, 0);
        if (svcs == null || svcs.isEmpty()) { mediaKeyTo(pkg); return; }
        ComponentName cn = new ComponentName(pkg, svcs.get(0).serviceInfo.name);
        final android.media.browse.MediaBrowser[] holder = new android.media.browse.MediaBrowser[1];
        holder[0] = new android.media.browse.MediaBrowser(this, cn, new android.media.browse.MediaBrowser.ConnectionCallback() {
            @Override public void onConnected() {
                try {
                    new MediaController(BridgeListenerService.this, holder[0].getSessionToken()).getTransportControls().play();
                } catch (Exception e) {
                    mediaKeyTo(pkg);
                }
                h.postDelayed(holder[0]::disconnect, 5000);
            }
            @Override public void onConnectionFailed() { mediaKeyTo(pkg); }
        }, null);
        try { holder[0].connect(); } catch (Exception e) { mediaKeyTo(pkg); }
        checkStarted(pkg);
    }

    private void mediaKeyTo(String pkg) {
        ComponentName receiver = null;
        try {
            java.util.List<android.content.pm.ResolveInfo> rs = getPackageManager().queryBroadcastReceivers(
                    new Intent(Intent.ACTION_MEDIA_BUTTON).setPackage(pkg), 0);
            if (rs != null && !rs.isEmpty() && rs.get(0).activityInfo != null) {
                receiver = new ComponentName(pkg, rs.get(0).activityInfo.name);
            }
        } catch (Exception ignored) {}
        for (int action : new int[]{android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.ACTION_UP}) {
            Intent i = new Intent(Intent.ACTION_MEDIA_BUTTON);
            if (receiver != null) i.setComponent(receiver); else i.setPackage(pkg);
            i.addFlags(Intent.FLAG_INCLUDE_STOPPED_PACKAGES | Intent.FLAG_RECEIVER_FOREGROUND);
            i.putExtra(Intent.EXTRA_KEY_EVENT, new android.view.KeyEvent(action, android.view.KeyEvent.KEYCODE_MEDIA_PLAY));
            sendBroadcast(i);
        }
    }

    private void mediaKeyToSystem() {
        android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
        am.dispatchMediaKeyEvent(new android.view.KeyEvent(android.view.KeyEvent.ACTION_DOWN, android.view.KeyEvent.KEYCODE_MEDIA_PLAY));
        am.dispatchMediaKeyEvent(new android.view.KeyEvent(android.view.KeyEvent.ACTION_UP, android.view.KeyEvent.KEYCODE_MEDIA_PLAY));
        checkStarted(null);
    }

    private Runnable launchCheck;

    /** 6 秒后看有没有播起来，告诉副屏结果（防重复点击产生两次回调） */
    private void checkStarted(String pkg) {
        if (launchCheck != null) h.removeCallbacks(launchCheck);
        launchCheck = () -> {
            launchCheck = null;
            boolean ok = false;
            try {
                for (MediaController mc : msm.getActiveSessions(new ComponentName(this, BridgeListenerService.class))) {
                    PlaybackState ps = mc.getPlaybackState();
                    if ((pkg == null || pkg.equals(mc.getPackageName())) && ps != null && ps.getState() == PlaybackState.STATE_PLAYING) ok = true;
                }
            } catch (Exception ignored) {}
            try { send(new JSONObject().put("t", "launchResult").put("ok", ok).put("app", pkg == null ? "" : appLabel(pkg))); } catch (Exception ignored) {}
            if (!pickController()) pushState();
        };
        h.postDelayed(launchCheck, 6000);
    }

    // ---------- 歌单：通过播放器的媒体浏览服务（车机 / 手表用的接口）浏览“我的歌单”等，点了直接播 ----------
    private android.media.browse.MediaBrowser browser;
    private String browserPkg;

    private void browse(String pkg, String id) {
        if (pkg == null || pkg.isEmpty()) { browseErr(id, "主手机没有在用播放器"); return; }
        if (browser != null && browser.isConnected() && pkg.equals(browserPkg)) { listChildren(id); return; }
        closeBrowser();
        Intent q = new Intent(android.service.media.MediaBrowserService.SERVICE_INTERFACE).setPackage(pkg);
        java.util.List<android.content.pm.ResolveInfo> svcs = getPackageManager().queryIntentServices(q, 0);
        if (svcs == null || svcs.isEmpty()) { browseErr(id, appLabel(pkg) + " 不提供歌单接口"); return; }
        browserPkg = pkg;
        final android.media.browse.MediaBrowser b = new android.media.browse.MediaBrowser(this,
                new ComponentName(pkg, svcs.get(0).serviceInfo.name), new android.media.browse.MediaBrowser.ConnectionCallback() {
            @Override public void onConnected() { listChildren(id); }
            @Override public void onConnectionFailed() { browser = null; browseErr(id, appLabel(pkg) + " 只允许它认证过的车机读取歌单"); }
            @Override public void onConnectionSuspended() { browser = null; }
        }, null);
        browser = b;
        try { b.connect(); } catch (Exception e) { browser = null; browseErr(id, "连接 " + appLabel(pkg) + " 失败"); }
    }

    private void listChildren(String id) {
        final android.media.browse.MediaBrowser b = browser;
        if (b == null) return;
        String parent = id == null || id.isEmpty() ? b.getRoot() : id;
        b.subscribe(parent, new android.media.browse.MediaBrowser.SubscriptionCallback() {
            @Override public void onChildrenLoaded(String parentId, List<android.media.browse.MediaBrowser.MediaItem> children) {
                try { b.unsubscribe(parentId); } catch (Exception ignored) {}
                try {
                    JSONArray arr = new JSONArray();
                    for (int i = 0; i < Math.min(children.size(), 300); i++) {
                        android.media.browse.MediaBrowser.MediaItem it = children.get(i);
                        CharSequence t = it.getDescription().getTitle(), sub = it.getDescription().getSubtitle();
                        arr.put(new JSONObject().put("id", it.getMediaId()).put("title", t == null ? "" : t.toString())
                                .put("sub", sub == null ? "" : sub.toString()).put("folder", it.isBrowsable()).put("play", it.isPlayable()));
                    }
                    send(new JSONObject().put("t", "browse").put("id", id == null ? "" : id).put("items", arr));
                } catch (Exception ignored) {}
            }
            @Override public void onError(String parentId) { browseErr(id, "这个列表打不开"); }
        });
    }

    private void browseErr(String id, String msg) {
        try { send(new JSONObject().put("t", "browse").put("id", id == null ? "" : id).put("err", msg)); } catch (Exception ignored) {}
    }

    private void playMediaId(String id) {
        try {
            if (browser != null && browser.isConnected()) {
                new MediaController(this, browser.getSessionToken()).getTransportControls().playFromMediaId(id, null);
            } else if (current != null) {
                current.getTransportControls().playFromMediaId(id, null);
            }
        } catch (Exception e) {
            Log.w(TAG, "playFromMediaId", e);
        }
    }

    private void closeBrowser() {
        try { if (browser != null) browser.disconnect(); } catch (Exception ignored) {}
        browser = null; browserPkg = null;
    }

    private void handleCommand(JSONObject o) {
        if ("spectrum".equals(o.optString("c"))) {
            displayWantsBeat = o.optBoolean("enabled", true);
            PlaybackState state = current != null ? current.getPlaybackState() : null;
            updateBeat(current != null ? current.getPackageName() : "",
                    state != null && state.getState() == PlaybackState.STATE_PLAYING);
            return;
        }
        if ("update".equals(o.optString("c"))) { autoUpdate(true); return; }
        if ("browse".equals(o.optString("c"))) { browse(current != null ? current.getPackageName() : null, o.optString("id")); return; }
        if ("playId".equals(o.optString("c"))) { playMediaId(o.optString("id")); return; }
        if ("launch".equals(o.optString("c"))) { startPlayer(o.optString("p")); return; }
        if ("vol".equals(o.optString("c"))) { // 副屏调主手机音量：d=+1/-1 调一格，或 v=绝对格数
            try {
                android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
                int st = android.media.AudioManager.STREAM_MUSIC;
                int max = am.getStreamMaxVolume(st);
                int before = am.getStreamVolume(st);
                int dir = o.optInt("d");
                int target;
                if (o.has("v")) target = o.optInt("v");
                else {
                    // 不用系统的“调一格”：vivo 一格是 150 级里的 30 级，只有 5 档，忽大忽小；自己按 15 档算
                    int step = Math.max(1, Math.round(max / 15f));
                    target = VolumeStep.next(before, step, dir > 0);
                }
                int clamped = Math.max(0, Math.min(max, target));
                boolean setOk = false;
                try {
                    am.setStreamVolume(st, clamped, 0);
                    setOk = (clamped == before) || (am.getStreamVolume(st) != before);
                } catch (SecurityException se) {
                    Log.w(TAG, "setStreamVolume denied, fallback to adjust", se);
                }
                // 部分机型/蓝牙绝对音量下 setStreamVolume 可能被静默忽略，回退到标准 adjustStreamVolume
                if (!setOk && !o.has("v") && dir != 0) {
                    am.adjustStreamVolume(st, dir > 0
                            ? android.media.AudioManager.ADJUST_RAISE
                            : android.media.AudioManager.ADJUST_LOWER, 0);
                }
                JSONObject r = new JSONObject().put("t", "vol");
                putVolume(r);
                send(r);
            } catch (Exception e) {
                Log.w(TAG, "vol", e); // 勿扰模式等情况下系统可能拒绝
            }
            return;
        }
        if ("pin".equals(o.optString("c"))) {
            String p = o.optString("p");
            pinnedPkg = p.isEmpty() ? null : p;
            if (!pickController()) pushState();
            return;
        }
        MediaController c = current;
        if (c == null) return;
        MediaController.TransportControls t = c.getTransportControls();
        String cmd = o.optString("c");
        switch (cmd) {
            case "toggle": {
                PlaybackState s = c.getPlaybackState();
                if (s != null && s.getState() == PlaybackState.STATE_PLAYING) t.pause(); else t.play();
                break;
            }
            case "next": t.skipToNext(); break;
            case "prev": t.skipToPrevious(); break;
            case "seekBy": {
                PlaybackState s = c.getPlaybackState();
                if (s == null) break;
                long pos = s.getPosition();
                if (s.getState() == PlaybackState.STATE_PLAYING && s.getLastPositionUpdateTime() > 0) {
                    pos += (long) ((SystemClock.elapsedRealtime() - s.getLastPositionUpdateTime()) * s.getPlaybackSpeed());
                }
                t.seekTo(Math.max(0, pos + o.optLong("v")));
                break;
            }
            case "seekTo": t.seekTo(o.optLong("v")); break;
            case "queue": t.skipToQueueItem(o.optLong("v")); break;
        }
    }

    // ---------------- 蓝牙 ----------------

    /**
     * 主手机只做蓝牙服务端：后台挂着等副屏来连，自己从不主动发起连接（省电）。
     * 副屏 App 在前台时才会来连，退到后台就断开。
     */
    @SuppressLint("MissingPermission")
    private void serverLoop() {
        BluetoothAdapter ad = getSystemService(BluetoothManager.class).getAdapter();
        BluetoothServerSocket server = null;
        while (running) {
            if (ad == null) { status = "本机没有蓝牙"; return; }
            try {
                if (!ad.isEnabled()) {
                    try { if (server != null) server.close(); } catch (Exception ignored) {}
                    server = null;
                    closeSocket();
                    status = "蓝牙未开启";
                    sleep(10_000);
                    continue;
                }
                if (server == null) server = ad.listenUsingRfcommWithServiceRecord(Proto.SDP_NAME, Proto.UUID_SPP);
                if (socket == null) status = "待机中，等待副屏连接（不耗电）";
                // accept 独立运行：半开断流时副屏发来的新连接可立即被接收并替换旧连接，正常断连也不销毁监听套接字
                BluetoothSocket s = server.accept();
                BluetoothSocket prev;
                synchronized (this) {
                    prev = socket;
                    socket = s;
                    out = s.getOutputStream();
                    displayName = s.getRemoteDevice().getName();
                    status = "已连接 " + displayName;
                }
                if (prev != null && prev != s) {
                    try { prev.close(); } catch (Exception ignored) {}
                }
                new Thread(() -> handleClient(s), "bt-conn").start();
            } catch (SecurityException e) {
                status = "缺少蓝牙权限，请在 App 里授权";
                sleep(5_000);
            } catch (Exception e) {
                try { if (server != null) server.close(); } catch (Exception ignored) {}
                server = null;
                sleep(1000);
            }
        }
        try { if (server != null) server.close(); } catch (Exception ignored) {}
        closeSocket();
    }

    private void handleClient(BluetoothSocket s) {
        try {
            h.post(() -> {
                if (socket != s) return;
                artSent = false;
                displayWantsBeat = true;
                iconSent.clear(); // 和 pushState 在同一个线程里改，避免遍历时被清空
                if (!pickController()) pushState();
                if (nav != null) nav.resend();
                if (lastLyrics != null) send(lastLyrics);
                h.removeCallbacks(connectedTick);
                h.postDelayed(connectedTick, 5000);
            });
            BufferedReader r = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
            String line;
            while (running && socket == s && (line = r.readLine()) != null) {
                try {
                    long receivedAt = SystemClock.elapsedRealtime();
                    JSONObject cmd = new JSONObject(line);
                    if ("cmd".equals(cmd.optString("t"))) h.post(() -> handleCommand(cmd));
                    else if ("clock".equals(cmd.optString("t"))) {
                        JSONObject reply = new JSONObject().put("t", "clock")
                                .put("echo", cmd.optLong("echo", -1)).put("rx", receivedAt);
                        synchronized (this) {
                            send(reply.put("tx", SystemClock.elapsedRealtime()));
                        }
                    } else if ("hello".equals(cmd.optString("t"))) {
                        int dv = cmd.optInt("ver");
                        if (dv < Updater.myVersion(this)) {
                            new Thread(() -> pushApkToDisplay(s), "apk-push").start();
                        } else if (dv > Updater.myVersion(this)) {
                            h.post(() -> scheduleUpdateCheck(0)); // 副屏更新：主手机立即查新版并通知
                        }
                    }
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {
        } finally {
            closeClient(s);
        }
    }


    /** 副屏版本比主手机旧：把主手机自己装着的 APK 通过蓝牙发过去，防并发重入并留出实时控制间隙。 */
    private void pushApkToDisplay(BluetoothSocket target) {
        if (pushingApk) return;
        pushingApk = true;
        try {
            java.io.File apk = new java.io.File(getPackageCodePath());
            byte[] data = java.nio.file.Files.readAllBytes(apk.toPath());
            JSONObject head = new JSONObject();
            head.put("t", "apk");
            head.put("size", data.length);
            head.put("sha256", Updater.sha256(data));
            head.put("ver", Updater.myVersion(this));
            send(head);
            int chunk = 12 * 1024;
            for (int i = 0; i < data.length && running && socket == target && out != null; i += chunk) {
                byte[] part = java.util.Arrays.copyOfRange(data, i, Math.min(data.length, i + chunk));
                JSONObject c = new JSONObject();
                c.put("t", "chunk");
                c.put("d", Base64.encodeToString(part, Base64.NO_WRAP));
                send(c);
                sleep(15);
            }
            if (running && socket == target && out != null) {
                JSONObject end = new JSONObject();
                end.put("t", "apkEnd");
                send(end);
            }
        } catch (Exception e) {
            Log.w(TAG, "pushApk", e);
        } finally {
            pushingApk = false;
        }
    }

    /** 每 12 小时查一次新版本，有就发通知，点开设置页更新。 */
    private long lastUpdateCheck;
    private volatile boolean updating, pendingUserUpdate;

    private void sendHostUpdStatus(String text) {
        try {
            send(new JSONObject().put("t", "hostUpd").put("text", text));
        } catch (Exception ignored) {}
    }

    /** 后台自动更新：查新版 → 下载校验 → 自我安装。userAsked=false 时，连着副屏就先不装，避免骑行中断；
     *  一旦用户在副屏点击“让主手机更新”，立即唤醒等待中的任务并向副屏回传进度提示。 */
    private void autoUpdate(boolean userAsked) {
        if (userAsked) pendingUserUpdate = true;
        if (updating) {
            if (userAsked) sendHostUpdStatus("主手机正在处理更新，请留意主手机通知栏");
            return;
        }
        updating = true;
        new Thread(() -> {
            try {
                if (userAsked || pendingUserUpdate) sendHostUpdStatus("主手机正在检查新版…");
                Updater.Info info = Updater.fetchLatest();
                if (info == null) {
                    if (userAsked || pendingUserUpdate) sendHostUpdStatus("主手机连不上更新源，请检查网络");
                    return;
                }
                if (info.versionCode <= Updater.myVersion(this)) {
                    if (userAsked || pendingUserUpdate) sendHostUpdStatus("主手机已是最新版 v" + Updater.myVersionName(this));
                    return;
                }
                if (userAsked || pendingUserUpdate) sendHostUpdStatus("主手机正在下载 v" + info.versionName + "…");
                java.io.File f = Updater.download(this, info, m -> {});
                if (!userAsked && !pendingUserUpdate) {
                    // 等到没连副屏或用户主动点更新时再装（每 2 秒检查一次，避免 6 小时死锁忽略副屏手动触发）
                    for (int i = 0; i < 10_800 && out != null && running && !pendingUserUpdate; i++) sleep(2_000);
                }
                if (!running) return;
                if (!getPackageManager().canRequestPackageInstalls()) {
                    if (userAsked || pendingUserUpdate) sendHostUpdStatus("请在主手机打开“手机副屏”点检查更新并允许安装");
                    return;
                }
                Updater.installSession(this, f);
                if (userAsked || pendingUserUpdate) sendHostUpdStatus("已下好 v" + info.versionName + "，请下拉主手机通知栏点确认安装");
            } catch (Exception e) {
                Log.w(TAG, "autoUpdate", e);
                if (userAsked || pendingUserUpdate) sendHostUpdStatus("主手机更新失败，请在主手机内点检查更新");
            } finally {
                pendingUserUpdate = false;
                updating = false;
            }
        }, "auto-update").start();
    }

    private void scheduleUpdateCheck(long delay) {
        if (delay == 0 && SystemClock.elapsedRealtime() - lastUpdateCheck < 10 * 60_000L) return;
        h.postDelayed(() -> {
            lastUpdateCheck = SystemClock.elapsedRealtime();
            if (!running) return;
            autoUpdate(false);
            if (delay != 0) scheduleUpdateCheck(12 * 3600_000L); // 立即检查不再额外排定时，避免叠加
        }, delay);
    }

    private synchronized void send(JSONObject o) {
        if (out == null) return;
        sendLine(o.toString());
    }

    private synchronized void sendLine(String json) {
        BluetoothSocket cur = socket;
        OutputStream os = out;
        if (os == null) return;
        try {
            os.write((json + "\n").getBytes(StandardCharsets.UTF_8));
            os.flush();
        } catch (Exception e) {
            closeClient(cur);
        }
    }

    private void closeSocket() {
        closeClient(socket);
    }

    private void closeClient(BluetoothSocket target) {
        if (target == null) return;
        boolean wasActive;
        synchronized (this) {
            wasActive = (socket == target);
            if (wasActive) {
                out = null;
                socket = null;
                displayName = "";
                nowArt = "";
            }
        }
        if (wasActive) {
            if (running) status = "待机中，等待副屏连接（不耗电）";
            beat.stop(); // 断开即停律动
            if (h != null) h.post(this::closeBrowser); // 歌单浏览连接也断掉，不在后台挂着
        }
        try { target.close(); } catch (Exception ignored) {}
    }

    private static void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException ignored) {}
    }
}
