package com.phonelink.bridge;

import static org.junit.Assert.assertEquals;

import android.media.AudioDeviceInfo;
import org.junit.Test;

public class AudioRouteTest {
    @Test public void prioritizesBluetoothOverWiredAndSpeaker() {
        AudioRoute bt = AudioRoute.select(
                new int[]{AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP},
                new String[]{"V2309A", "Wired", "vivo TWS 3"},
                "V2309A");
        assertEquals("bt:vivo TWS 3", bt.key);
        assertEquals("蓝牙 · vivo TWS 3", bt.label);

        AudioRoute btUnnamed = AudioRoute.select(
                new int[]{AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, 26},
                new String[]{"V2309A", "V2309A"},
                "V2309A");
        assertEquals("bt", btUnnamed.key);
        assertEquals("蓝牙音频", btUnnamed.label);

        AudioRoute wired = AudioRoute.select(
                new int[]{AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, AudioDeviceInfo.TYPE_USB_HEADSET},
                new String[]{"V2309A", "USB-C Audio"},
                "V2309A");
        assertEquals("wired", wired.key);
        assertEquals("有线耳机", wired.label);

        AudioRoute speaker = AudioRoute.select(
                new int[]{AudioDeviceInfo.TYPE_BUILTIN_EARPIECE, AudioDeviceInfo.TYPE_BUILTIN_SPEAKER},
                new String[]{"V2309A", "V2309A"},
                "V2309A");
        assertEquals("speaker", speaker.key);
        assertEquals("手机扬声器", speaker.label);
    }
}
