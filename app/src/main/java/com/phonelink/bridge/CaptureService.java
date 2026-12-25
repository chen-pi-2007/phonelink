package com.phonelink.bridge;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;

/** 音频测试页的播放捕获对照。生产环境的副屏律动单独使用 BeatSource。 */
public class CaptureService extends Service {
    static volatile float level;        // 最近一帧音量 0..1
    static volatile long frames, nonZero;
    static volatile String status = "未开始";
    static volatile boolean active;     // 会话是否挂着

    private MediaProjection projection;
    private AudioRecord rec;
    private volatile boolean reading;

    @Override public IBinder onBind(Intent i) { return null; }

    @SuppressLint("MissingPermission")
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (reading) return START_NOT_STICKY;
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("capture", "律动捕获", NotificationManager.IMPORTANCE_MIN));
        Notification n = new Notification.Builder(this, "capture")
                .setSmallIcon(R.drawable.ic_link)
                .setContentTitle("音频测试正在读取播放电平")
                .build();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(3, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            } else {
                startForeground(3, n);
            }
        } catch (Throwable e) {
            // Android 14+ 在缺少有效录屏授权令牌时启动 mediaProjection 前台服务会抛 SecurityException
            endCapture("无法启动捕获服务 · " + e.getClass().getSimpleName());
            return START_NOT_STICKY;
        }
        if (intent == null || Build.VERSION.SDK_INT < 29) {
            endCapture(intent == null ? "已停止" : "系统版本过低（需安卓 10+）");
            return START_NOT_STICKY;
        }
        int code = intent.getIntExtra("code", 0);
        Intent data = intent.getParcelableExtra("data");
        if (data == null) { endCapture("没有授权数据"); return START_NOT_STICKY; }
        try {
            MediaProjectionManager mpm = getSystemService(MediaProjectionManager.class);
            projection = mpm.getMediaProjection(code, data);
            projection.registerCallback(new MediaProjection.Callback() {
                @Override public void onStop() {
                    if (active) endCapture("会话被系统结束");
                }
            }, null);
            AudioPlaybackCaptureConfiguration cfg = new AudioPlaybackCaptureConfiguration.Builder(projection)
                    .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                    .addMatchingUsage(AudioAttributes.USAGE_GAME)
                    .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                    .build();
            AudioFormat fmt = new AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(16000)
                    .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                    .build();
            rec = new AudioRecord.Builder()
                    .setAudioFormat(fmt)
                    .setBufferSizeInBytes(16000)
                    .setAudioPlaybackCaptureConfig(cfg)
                    .build();
            active = true;
            status = "会话已挂起（未读取）";
            startReading();
        } catch (Exception e) {
            endCapture("启动失败 · " + e.getClass().getSimpleName());
        }
        return START_NOT_STICKY;
    }

    // 测试页只在有活动会话时提供“停止”。授权失效或启动失败时主动撤销前台通知。
    private void endCapture(String reason) {
        active = false;
        status = reason;
        stopReading();
        stopSelf();
    }

    void startReading() {
        if (rec == null || reading) return;
        reading = true;
        frames = 0;
        nonZero = 0;
        level = 0;
        rec.startRecording();
        final AudioRecord input = rec;
        final Handler main = new Handler(Looper.getMainLooper());
        new Thread(() -> {
            short[] buf = new short[800]; // 50ms
            while (reading) {
                int count;
                try {
                    count = input.read(buf, 0, buf.length);
                } catch (RuntimeException e) {
                    count = AudioRecord.ERROR_INVALID_OPERATION;
                }
                if (!reading) break;
                final int n = count;
                if (n < 0) {
                    main.post(() -> {
                        if (reading && rec == input) endCapture("读取失败 · " + n);
                    });
                    break;
                }
                if (n == 0) { SystemClock.sleep(10); continue; }
                double sum = 0;
                for (int i = 0; i < n; i++) sum += (double) buf[i] * buf[i];
                float rms = (float) Math.sqrt(sum / n) / 32768f;
                level = Math.min(1f, rms * 4f);
                frames++;
                if (rms > 0.001f) nonZero++;
            }
        }, "capture-read").start();
        status = "正在读取";
    }

    void stopReading() {
        reading = false;
        try { if (rec != null) rec.stop(); } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        if (active) status = "已停止";
        active = false;
        stopReading();
        level = 0;
        if (rec != null) { rec.release(); rec = null; }
        if (projection != null) { projection.stop(); projection = null; }
        super.onDestroy();
    }
}
