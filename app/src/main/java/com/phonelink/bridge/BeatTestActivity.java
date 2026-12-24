package com.phonelink.bridge;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.audiofx.Visualizer;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.TextView;

/** 律动测试：分别试“系统频谱接口”和“音频播放捕获”，看在这台手机 + 当前播放 App 上有没有数据。 */
public class BeatTestActivity extends Activity {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Button vizButton, capButton, toneButton;
    private TextView vizText, capText;
    private ProgressBar vizBar, capBar;
    private volatile Visualizer viz;
    private volatile float vizLevel;
    private volatile long vizFrames, vizNonZero;
    private String vizStatus = "未开始";

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(R.layout.audio_test);
        vizBar = findViewById(R.id.viz_meter);
        vizText = findViewById(R.id.viz_result);
        capBar = findViewById(R.id.cap_meter);
        capText = findViewById(R.id.cap_result);
        vizButton = findViewById(R.id.test_viz);
        capButton = findViewById(R.id.test_capture);
        toneButton = findViewById(R.id.test_tone);
        findViewById(R.id.test_back).setOnClickListener(v -> finish());
        vizButton.setOnClickListener(v -> {
            if (viz == null) startViz(); else stopViz();
            render();
        });
        if (Build.VERSION.SDK_INT < 29) {
            capButton.setEnabled(false);
            capButton.setAlpha(.45f);
            ((TextView) findViewById(R.id.cap_hint)).setText(R.string.test_low_os);
        }
        capButton.setOnClickListener(v -> {
            if (CaptureService.active) stopService(new Intent(this, CaptureService.class));
            else startCapture();
        });
        toneButton.setOnClickListener(v -> {
            toggleTone();
            toneButton.setText(toneThread != null ? R.string.test_stop_tone : R.string.test_play_tone);
        });
    }

    @Override protected void onStart() {
        super.onStart();
        ui.post(tick);
    }

    @Override protected void onStop() {
        ui.removeCallbacks(tick);
        super.onStop();
    }

    private final Object toneLock = new Object();
    private volatile Thread toneThread;

    /** 用线程身份区分连续两次播放，上一轮退出并释放后，下一轮才能占用输出。 */
    private void toggleTone() {
        if (toneThread != null) { toneThread = null; return; }
        toneThread = new Thread(() -> {
            Thread owner = Thread.currentThread();
            synchronized (toneLock) {
                if (toneThread != owner) return;
                try {
                    playTone(owner);
                } catch (RuntimeException ignored) {
                    ui.post(() -> {
                        if (toneThread != owner) return;
                        toneThread = null;
                        toneButton.setText(R.string.test_play_tone);
                        android.widget.Toast.makeText(this, R.string.test_tone_failed,
                                android.widget.Toast.LENGTH_SHORT).show();
                    });
                }
            }
        }, "tone");
        toneThread.start();
    }

    private void playTone(Thread owner) {
        android.media.AudioTrack t = null;
        try {
            int rate = 16000;
            t = new android.media.AudioTrack.Builder()
                    .setAudioAttributes(new android.media.AudioAttributes.Builder()
                            .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                            .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC).build())
                    .setAudioFormat(new android.media.AudioFormat.Builder()
                            .setEncoding(android.media.AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(rate)
                            .setChannelMask(android.media.AudioFormat.CHANNEL_OUT_MONO).build())
                    .setBufferSizeInBytes(rate)
                    .build();
            t.play();
            short[] buf = new short[rate / 2];
            for (int i = 0; i < buf.length; i++) {
                buf[i] = i < rate * 0.15 ? (short) (12000 * Math.sin(2 * Math.PI * 440 * i / rate)) : 0;
            }
            while (toneThread == owner) {
                if (t.write(buf, 0, buf.length) <= 0) throw new IllegalStateException("音频输出失败");
            }
            t.pause();
            t.flush();
        } finally {
            if (t != null) t.release();
        }
    }

    private void stopViz() {
        Visualizer old = viz;
        viz = null;
        if (old != null) old.release();
        vizLevel = 0;
        vizStatus = "已停止";
    }

    private void startViz() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 1);
            return;
        }
        try {
            if (viz != null) return;
            vizFrames = vizNonZero = 0;
            vizLevel = 0;
            viz = new Visualizer(0);
            viz.setCaptureSize(Visualizer.getCaptureSizeRange()[1]);
            int result = viz.setDataCaptureListener(new Visualizer.OnDataCaptureListener() {
                @Override public void onWaveFormDataCapture(Visualizer v, byte[] w, int rate) {
                    if (v != viz) return;
                    double sum = 0;
                    for (byte x : w) { int s = (x & 0xff) - 128; sum += s * s; }
                    float rms = (float) Math.sqrt(sum / w.length) / 128f;
                    vizLevel = Math.min(1f, rms * 3f);
                    vizFrames++;
                    if (rms > 0.002f) vizNonZero++;
                }
                @Override public void onFftDataCapture(Visualizer v, byte[] f, int rate) {}
            }, Visualizer.getMaxCaptureRate(), true, false);
            if (result != Visualizer.SUCCESS || viz.setEnabled(true) != Visualizer.SUCCESS) {
                stopViz();
                vizStatus = "无法启动系统频谱";
                return;
            }
            vizStatus = "运行中";
        } catch (Throwable e) {
            stopViz();
            vizStatus = "启动失败 · " + e.getClass().getSimpleName();
        }
    }

    private void startCapture() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 2);
            return;
        }
        MediaProjectionManager mpm = getSystemService(MediaProjectionManager.class);
        startActivityForResult(mpm.createScreenCaptureIntent(), 7);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != 7 || isFinishing()) return;
        if (res != RESULT_OK || data == null) { CaptureService.status = "用户拒绝了录屏授权"; return; }
        Intent i = new Intent(this, CaptureService.class).putExtra("code", res).putExtra("data", data);
        startForegroundService(i);
    }

    @Override
    public void onRequestPermissionsResult(int rc, String[] p, int[] r) {
        super.onRequestPermissionsResult(rc, p, r);
        if (rc != 1 && rc != 2) return;
        if (r.length > 0 && r[0] == PackageManager.PERMISSION_GRANTED) {
            if (rc == 1) startViz(); else startCapture();
        } else if (rc == 1) {
            vizStatus = "未授予麦克风权限";
        } else {
            CaptureService.status = "未授予麦克风权限";
        }
        render();
    }

    private void renderMeter(ProgressBar bar, TextView text, boolean active,
                             float level, String status, long frames, long audible) {
        bar.setProgress(AudioMeter.level(active, level));
        String label = active && frames > 0
                ? getString(R.string.test_summary, AudioMeter.result(frames, audible), audible, frames)
                : status;
        if (!label.contentEquals(text.getText())) text.setText(label);
    }

    private void render() {
        boolean capturing = CaptureService.active;
        renderMeter(vizBar, vizText, viz != null, vizLevel, vizStatus, vizFrames, vizNonZero);
        renderMeter(capBar, capText, capturing, CaptureService.level, CaptureService.status,
                CaptureService.frames, CaptureService.nonZero);
        action(vizButton, viz != null, R.string.test_spectrum);
        action(capButton, capturing, R.string.test_capture);
    }

    private void action(Button button, boolean running, int title) {
        if (button.getContentDescription() != null && button.isActivated() == running) return;
        button.setActivated(running);
        button.setText(running ? R.string.test_stop : R.string.test_start);
        button.setContentDescription(button.getText() + getString(title));
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            render();
            ui.postDelayed(this, viz != null || CaptureService.active ? 100 : 400);
        }
    };

    @Override protected void onDestroy() {
        toneThread = null;
        // 切到播放器时保留测试。明确离开此页时也取消刚取得授权、尚未变为 active 的启动请求。
        if (isFinishing()) stopService(new Intent(this, CaptureService.class));
        stopViz();
        ui.removeCallbacks(tick);
        super.onDestroy();
    }
}
