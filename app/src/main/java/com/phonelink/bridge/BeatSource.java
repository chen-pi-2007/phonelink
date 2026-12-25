package com.phonelink.bridge;

import android.media.audiofx.Visualizer;
import android.os.SystemClock;
import android.util.Log;

/**
 * 律动来源：系统频谱接口（Visualizer，session 0 = 整机混音），不需要录屏授权。
 * 只在需要时 start()，不需要就 stop() 释放，省电。热路径复用缓冲，避免 20fps JSONObject 分配。
 */
final class BeatSource {
    interface Sink { void sendRaw(String jsonLine); }

    private final Sink sink;
    private volatile Visualizer viz;

    BeatSource(Sink sink) { this.sink = sink; }

    boolean running() { return viz != null; }

    static String formatBeatJson(StringBuilder sb, long now, double e, boolean onset, double[] levels) {
        sb.setLength(0);
        sb.append("{\"t\":\"beat\",\"at\":").append(now)
          .append(",\"e\":").append(Math.round(e * 100) / 100.0)
          .append(",\"onset\":").append(onset)
          .append(",\"b\":[");
        for (int i = 0; i < levels.length; i++) {
            if (i > 0) sb.append(',');
            sb.append(Math.round(levels[i] * 1000) / 1000.0);
        }
        sb.append("]}");
        return sb.toString();
    }

    void start() {
        if (viz != null) return;
        try {
            viz = new Visualizer(0);
            viz.setCaptureSize(Math.min(1024, Visualizer.getCaptureSizeRange()[1])); // 频率分辨率足够分出低音
            final BeatDetector detector = new BeatDetector();
            final double[] levels = new double[8];
            final StringBuilder sb = new StringBuilder(140);
            viz.setDataCaptureListener(new Visualizer.OnDataCaptureListener() {
                @Override public void onWaveFormDataCapture(Visualizer v, byte[] w, int rate) {}
                @Override public void onFftDataCapture(Visualizer v, byte[] f, int samplingRate) {
                    if (v != viz) return;
                    long now = SystemClock.elapsedRealtime();
                    BeatDetector.bandsInto(f, samplingRate, levels);
                    double bass = Math.max(levels[0], levels[1]) * 0.82 + levels[2] * 0.18;
                    BeatDetector.Result r = detector.feed(bass, now);
                    if (!detector.shouldEmit(levels, r.onset, now)) return;
                    sink.sendRaw(formatBeatJson(sb, now, r.e, r.onset, levels));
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
