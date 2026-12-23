package com.phonelink.bridge;

import java.util.ArrayDeque;

/**
 * 节拍检测（纯 Java）：输入每帧音量能量，输出归一化强度和是否为节拍起点。
 * 用局部上升沿区分鼓点和持续低音。取最近 3 秒峰值和 1 秒基线，允许快节奏的弱拍。
 */
final class BeatDetector {
    static final class Result { double e; boolean onset; }

    private static final long PEAK_WINDOW = 3000, AVG_WINDOW = 1000, REFRACTORY = 180;
    private static final double FLOOR = 0.018;
    private static final int[] EDGES = {30, 60, 120, 250, 500, 1000, 2000, 4000, 8000};

    /** FFT 第 0 对是直流和奈奎斯特频率。其余频点按左闭右开分组，稀疏的低频不重复计数。 */
    static double[] bands(byte[] fft, int sampleRateMilliHz) {
        double[] levels = new double[EDGES.length - 1];
        if (fft.length < 4 || sampleRateMilliHz <= 0) return levels;
        double binHz = sampleRateMilliHz / 1000.0 / fft.length;
        for (int i = 0; i < levels.length; i++) {
            int lo = Math.max(1, (int) Math.ceil(EDGES[i] / binHz));
            int hi = Math.min(fft.length / 2, (int) Math.ceil(EDGES[i + 1] / binHz));
            if (hi <= lo) continue;
            double sum = 0;
            for (int k = lo; k < hi; k++) {
                int re = fft[2 * k], im = fft[2 * k + 1];
                sum += re * re + im * im;
            }
            levels[i] = Math.min(1, Math.sqrt(sum / (hi - lo)) / 128);
        }
        return levels;
    }

    private final ArrayDeque<long[]> hist = new ArrayDeque<>(); // {时间, 能量×1e6}
    private long lastOnset = -REFRACTORY;

    Result feed(double energy, long now) {
        if (!hist.isEmpty() && now - hist.peekLast()[0] > AVG_WINDOW) hist.clear();
        while (!hist.isEmpty() && now - hist.peekFirst()[0] > PEAK_WINDOW) hist.pollFirst();
        double peak = energy, sum = 0;
        int n = 0;
        for (long[] h : hist) {
            double v = h[1] / 1e6;
            if (v > peak) peak = v;
            if (now - h[0] <= AVG_WINDOW) { sum += v; n++; }
        }
        Result r = new Result();
        r.e = peak > 0 ? Math.min(1, energy / peak) : 0;
        double avg = n > 0 ? sum / n : energy;
        double previous = hist.isEmpty() ? energy : hist.peekLast()[1] / 1e6;
        double rise = energy - previous;
        // 底鼓结束后，低音换音也可能比局部均值高。用近期峰值同时约束响度和上升幅度。
        if (n > 0 && energy > FLOOR && energy > avg * 1.2 && r.e >= .42 &&
                rise > Math.max(0.009, previous * 0.25) && rise >= peak * .18 &&
                now - lastOnset >= REFRACTORY) {
            r.onset = true;
            lastOnset = now;
        }
        hist.addLast(new long[]{now, Math.round(energy * 1e6)});
        return r;
    }
}
