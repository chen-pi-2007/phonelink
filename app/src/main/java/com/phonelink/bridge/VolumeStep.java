package com.phonelink.bridge;

/**
 * 音量加减一档：结果总是落在整档上。
 * vivo 媒体音量是 0~150、系统只认 10 的倍数；用户在系统里拖到 9 这种值时，
 * 直接 +10 会变成 19 又被系统压回 10，看起来像“先跳一下再弹回”。这里先对齐再加减：9 → 10，69 → 60。
 */
final class VolumeStep {
    static int next(int cur, int step, boolean up) {
        if (step < 1) step = 1;
        int v = up ? (cur / step + 1) * step : ((cur + step - 1) / step - 1) * step;
        return Math.max(0, v);
    }

    private VolumeStep() {}
}
