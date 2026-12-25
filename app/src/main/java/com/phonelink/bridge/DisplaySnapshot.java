package com.phonelink.bridge;

import org.json.JSONException;
import org.json.JSONObject;

/** 单次蓝牙连接内的最近播放状态。只在网页就绪时补齐封面，并在首次对时完成后回补首包进度时间。 */
final class DisplaySnapshot {
    private JSONObject state;
    private String art;
    private long rxAt = -1;

    synchronized void accept(JSONObject update) {
        accept(update, -1);
    }

    synchronized void accept(JSONObject update, long receivedAt) {
        state = update;
        rxAt = receivedAt;
        if (update.optBoolean("none") || !update.optBoolean("hasArt", update.has("art"))) {
            art = null;
        } else if (update.has("art")) {
            art = update.optString("art", "");
        }
    }

    synchronized boolean isEmpty() { return state == null; }

    /** 首包 state 到达时往往尚未完成 clock 往返。对时刚就绪时立即回补一次轻量进度，无需等 5 秒轮询。 */
    synchronized String recalibrate(LinkTiming timing, long now) {
        if (state == null || state.optBoolean("none") || rxAt < 0) return null;
        long posAt = state.optLong("posAt", -1);
        long rtt = timing.roundTrip(now);
        if (posAt < 0 || rtt < 0 || state.optLong("clockRtt", -1) >= 0) return null;
        try {
            JSONObject patched = new JSONObject(state.toString());
            patched.remove("art");
            patched.put("localAt", timing.localTime(posAt, rxAt));
            patched.put("clockRtt", rtt);
            state = patched;
            return patched.toString();
        } catch (JSONException ignored) {
            return null;
        }
    }

    synchronized String replay() {
        if (state == null) return null;
        if (art != null && !art.isEmpty() && !state.has("art")) {
            try {
                return new JSONObject(state.toString()).put("art", art).toString();
            } catch (JSONException ignored) {
                // 不能补图时仍保留曲目和进度。
            }
        }
        return state.toString();
    }
}
