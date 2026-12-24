package com.phonelink.bridge;

import static org.junit.Assert.assertEquals;
import org.junit.Test;

public class AudioMeterTest {
    @Test public void reportsSilentSparseAndActiveFramesSeparately() {
        assertEquals("采样中", AudioMeter.result(19, 0));
        assertEquals("未检测到声音", AudioMeter.result(20, 0));
        assertEquals("有声帧较少", AudioMeter.result(20, 4));
        assertEquals("有信号", AudioMeter.result(20, 5));
    }

    @Test public void idleMeterResetsAndValuesStayInRange() {
        assertEquals(0, AudioMeter.level(false, .96f));
        assertEquals(0, AudioMeter.level(true, -.4f));
        assertEquals(37, AudioMeter.level(true, .37f));
        assertEquals(100, AudioMeter.level(true, 1.1f));
    }
}
