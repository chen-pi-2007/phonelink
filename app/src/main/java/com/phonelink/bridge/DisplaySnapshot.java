package com.phonelink.bridge;

import org.json.JSONException;
import org.json.JSONObject;

/** 单次蓝牙连接内的最近播放状态。只在网页就绪时补齐封面，平时传递原始增量。 */
final class DisplaySnapshot {
    private JSONObject state;
    private String art;

    void accept(JSONObject update) {
        state = update;
        if (update.optBoolean("none") || !update.optBoolean("hasArt", update.has("art"))) {
            art = null;
        } else if (update.has("art")) {
            art = update.optString("art", "");
        }
    }

    boolean isEmpty() { return state == null; }

    String replay() {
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
