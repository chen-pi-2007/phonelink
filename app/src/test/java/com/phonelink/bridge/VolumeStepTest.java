package com.phonelink.bridge;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class VolumeStepTest {
    @Test public void snapsToGrid() {
        assertEquals(10, VolumeStep.next(9, 10, true));   // 9 加一档 = 10，不是 19
        assertEquals(20, VolumeStep.next(10, 10, true));
        assertEquals(60, VolumeStep.next(69, 10, false)); // 69 减一档 = 60
        assertEquals(50, VolumeStep.next(60, 10, false));
        assertEquals(0, VolumeStep.next(9, 10, false));
        assertEquals(0, VolumeStep.next(0, 10, false));
        assertEquals(1, VolumeStep.next(0, 1, true));      // 普通 15 级手机：一格就是 1
    }
}
