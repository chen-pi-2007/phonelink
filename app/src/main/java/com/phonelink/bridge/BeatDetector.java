package com.phonelink.bridge;

/**
 * 节拍检测（纯 Java）：输入每帧音量能量，输出归一化强度和是否为节拍起点。
 * 用局部上升沿区分鼓点和持续低音。取最近 3 秒峰值和 1 秒基线，允许快节奏的弱拍。
 */
final class BeatDetector {
    static final class Result { double e; boolean onset; }

    private static final long PEAK_WINDOW = 3000, AVG_WINDOW = 1000, REFRACTORY = 220;
    private static final int SILENT_HOLD_FRAMES = 6;
    private static final long SILENT_KEEPALIVE_MS = 500;
    private static final double FLOOR = 0.022, BAND_GATE = 0.006;
    private static final int[] EDGES = {30, 60, 120, 250, 500, 1000, 2000, 4000, 8000};

    private int silentFrames;
    private long lastEmitAt = -SILENT_KEEPALIVE_MS;

    /** 连续静音 300ms 后降为每 500ms 保活一帧，减少蓝牙空写；出现有效频段或重拍时立即恢复 20fps。 */
    boolean shouldEmit(double[] levels, boolean onset, long now) {
        boolean active = onset;
        if (!active && levels != null) {
            for (double v : levels) {
                if (v >= BAND_GATE) { active = true; break; }
            }
        }
        if (active) {
            silentFrames = 0;
            lastEmitAt = now;
            return true;
        }
        silentFrames++;
        if (silentFrames <= SILENT_HOLD_FRAMES || now - lastEmitAt >= SILENT_KEEPALIVE_MS) {
            lastEmitAt = now;
            return true;
        }
        return false;
    }

    /** FFT 第 0 对是直流和奈奎斯特频率。其余频点按左闭右开分组，稀疏的低频不重复计数。 */
    static double[] bands(byte[] fft, int sampleRateMilliHz) {
        double[] levels = new double[EDGES.length - 1];
        bandsInto(fft, sampleRateMilliHz, levels);
        return levels;
    }

    static void bandsInto(byte[] fft, int sampleRateMilliHz, double[] levels) {
        java.util.Arrays.fill(levels, 0.0);
        if (fft == null || fft.length < 4 || sampleRateMilliHz <= 0) return;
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
    }

    // 原始类型环形缓冲：20fps 热路径零对象分配、零 GC 抖动
    private static final int CAP = 128;
    private final long[] histAt = new long[CAP];
    private final double[] histVal = new double[CAP];
    private int head = 0, size = 0;
    private long lastOnset = -REFRACTORY;
    private final Result sharedResult = new Result();

    Result feed(double energy, long now) {
        if (size > 0 && now - histAt[(head + size - 1) % CAP] > AVG_WINDOW) {
            head = 0;
            size = 0;
        }
        while (size > 0 && now - histAt[head] > PEAK_WINDOW) {
            head = (head + 1) % CAP;
            size--;
        }
        double peak = energy, sum = 0;
        int n = 0;
        for (int i = 0; i < size; i++) {
            int idx = (head + i) % CAP;
            double v = histVal[idx];
            if (v > peak) peak = v;
            if (now - histAt[idx] <= AVG_WINDOW) { sum += v; n++; }
        }
        Result r = sharedResult;
        r.e = peak > 0 ? Math.min(1, energy / peak) : 0;
        r.onset = false;
        double avg = n > 0 ? sum / n : energy;
        double previous = size == 0 ? energy : histVal[(head + size - 1) % CAP];
        double rise = energy - previous;
        // 平衡灵敏度与防误触：Android Visualizer 低频量化幅度偏小，适度放开底限同时挡住轻柔人声微波动，副屏再结合 8 频段做去人声校验。
        if (n > 0 && energy > FLOOR && energy > avg * 1.32 && r.e >= .44 &&
                rise > Math.max(0.032, previous * 0.52) && rise >= peak * .20 &&
                now - lastOnset >= REFRACTORY) {
            r.onset = true;
            lastOnset = now;
        }
        if (size == CAP) {
            head = (head + 1) % CAP;
            size--;
        }
        int tail = (head + size) % CAP;
        histAt[tail] = now;
        histVal[tail] = energy;
        size++;
        return r;
    }
}
