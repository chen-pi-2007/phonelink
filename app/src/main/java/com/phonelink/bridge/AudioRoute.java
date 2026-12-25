package com.phonelink.bridge;

import android.media.AudioDeviceInfo;

/**
 * 识别主手机当前媒体输出通道（蓝牙耳机/音箱 > 有线/USB 耳机 > 手机扬声器），
 * 供副屏按设备独立保存与自动切换声学延迟微调值。无需新增任何系统权限。
 */
final class AudioRoute {
    final String key;
    final String label;

    AudioRoute(String key, String label) {
        this.key = key;
        this.label = label;
    }

    static AudioRoute select(int[] types, String[] names, String phoneModel) {
        if (types != null) {
            for (int i = 0; i < types.length; i++) {
                if (isBluetoothOutput(types[i])) {
                    String raw = names != null && i < names.length && names[i] != null ? names[i].trim() : "";
                    if (raw.isEmpty() || (phoneModel != null && raw.equalsIgnoreCase(phoneModel.trim()))) {
                        return new AudioRoute("bt", "蓝牙音频");
                    }
                    return new AudioRoute("bt:" + raw, "蓝牙 · " + raw);
                }
            }
            for (int type : types) {
                if (isWiredOutput(type)) {
                    return new AudioRoute("wired", "有线耳机");
                }
            }
        }
        return new AudioRoute("speaker", "手机扬声器");
    }

    private static boolean isBluetoothOutput(int type) {
        return type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                || type == 26  // TYPE_BLE_HEADSET (API 31)
                || type == 27  // TYPE_BLE_SPEAKER (API 31)
                || type == 30; // TYPE_BLE_BROADCAST (API 33)
    }

    private static boolean isWiredOutput(int type) {
        return type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                || type == AudioDeviceInfo.TYPE_USB_HEADSET
                || type == AudioDeviceInfo.TYPE_USB_DEVICE
                || type == AudioDeviceInfo.TYPE_USB_ACCESSORY
                || type == AudioDeviceInfo.TYPE_LINE_ANALOG
                || type == AudioDeviceInfo.TYPE_LINE_DIGITAL;
    }
}
