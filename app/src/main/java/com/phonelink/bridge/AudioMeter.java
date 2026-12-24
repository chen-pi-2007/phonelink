package com.phonelink.bridge;

/** 音频测试页只描述已收到的帧，不把弱信号当成完全静音。 */
final class AudioMeter {
    private AudioMeter() {}

    static String result(long frames, long audible) {
        if (frames < 20) return "采样中";
        if (audible == 0) return "未检测到声音";
        return audible > frames / 5 ? "有信号" : "有声帧较少";
    }

    static int level(boolean active, float value) {
        return active ? Math.max(0, Math.min(100, Math.round(value * 100))) : 0;
    }
}
