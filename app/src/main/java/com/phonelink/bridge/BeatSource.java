package com.phonelink.bridge;

import android.media.audiofx.Visualizer;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONObject;

/**
 * 律动来源：系统频谱接口（Visualizer，session 0 = 整机混音），不需要录屏授权。
 * 只在需要时 start()，不需要就 stop() 释放，省电。需要 RECORD_AUDIO 权限（只是权限名，不录麦克风）。
 */
final class BeatSource {
    interface Sink { void send(JSONObject beat); }

    private final Sink sink;
    private volatile Visualizer viz;

    BeatSource(Sink sink) { this.sink = sink; }

    boolean running() { return viz != null; }

    void start() {
        if (viz != null) return;
        try {
            viz = new Visualizer(0);
            viz.setCaptureSize(Math.min(1024, Visualizer.getCaptureSizeRange()[1])); // 频率分辨率足够分出低音
            final BeatDetector detector = new BeatDetector();
            viz.setDataCaptureListener(new Visualizer.OnDataCaptureListener() {
                @Override public void onWaveFormDataCapture(Visualizer v, byte[] w, int rate) {}
                @Override public void onFftDataCapture(Visualizer v, byte[] f, int samplingRate) {
                    if (v != viz) return;
                    long now = SystemClock.elapsedRealtime();
                    double[] levels = BeatDetector.bands(f, samplingRate);
                    double bass = Math.max(levels[0], levels[1]) * 0.82 + levels[2] * 0.18;
                    BeatDetector.Result r = detector.feed(bass, now);
                    try {
                        JSONObject o = new JSONObject();
                        o.put("t", "beat");
                        o.put("at", now);
                        o.put("e", Math.round(r.e * 100) / 100.0);
                        o.put("onset", r.onset);
                        // 8 个对数频段（30Hz~8kHz）的原始能量，副屏做包络跟随和自动增益
                        org.json.JSONArray bands = new org.json.JSONArray();
                        for (double level : levels) bands.put(Math.round(level * 1000) / 1000.0);
                        o.put("b", bands);
                        sink.send(o);
                    } catch (Exception ignored) {}
                }
            }, Math.min(Visualizer.getMaxCaptureRate(), 20000), false, true); // 约 20 次/秒
            viz.setEnabled(true);
        } catch (Throwable e) {
            Log.w("PhoneLinkBeat", "Visualizer unavailable: " + e);
            stop();
        }
    }

    void stop() {
        if (viz == null) return;
        try { viz.setEnabled(false); viz.release(); } catch (Throwable ignored) {}
        viz = null;
    }
}
