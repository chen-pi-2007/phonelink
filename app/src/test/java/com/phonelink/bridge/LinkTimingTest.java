package com.phonelink.bridge;

import org.junit.Test;
import static org.junit.Assert.*;

public class LinkTimingTest {
    @Test public void mapsDifferentUptimesAndExcludesHostQueue() {
        LinkTiming link = new LinkTiming();
        assertTrue(link.shouldProbe(1000));
        // 主机比副屏早开机 10 万 ms，单程 30 ms，主机排队 400 ms。
        link.observe(1000, 101030, 101430, 1460);
        assertEquals(60, link.roundTrip(1500));
        assertEquals(2000, link.localTime(102000, 2240));
        assertEquals(2240, link.localTime(-1, 2240));
        assertEquals(2240, link.localTime(103000, 2240));
        assertEquals(16000, link.localTime(102000, 16000));
    }

    @Test public void prefersFasterProbeThenRefreshesAndExpires() {
        LinkTiming link = new LinkTiming();
        assertTrue(link.shouldProbe(200000));
        link.observe(200000, 100020, 100020, 200040);
        assertFalse(link.shouldProbe(201999));
        assertTrue(link.shouldProbe(202000));
        link.observe(202000, 102010, 102010, 202220);
        assertEquals(40, link.roundTrip(203000));
        assertTrue(link.shouldProbe(204000));
        link.observe(204000, 104008, 104008, 204016);
        assertEquals(16, link.roundTrip(205000));
        assertFalse(link.shouldProbe(210000));
        assertTrue(link.shouldProbe(310000));
        link.observe(310000, 210025, 210025, 310050);
        assertEquals(50, link.roundTrip(310060));
        assertEquals(312000, link.localTime(212000, 312125));
        assertEquals(-1, link.roundTrip(500000));
        assertEquals(500000, link.localTime(399980, 500000));
    }

    @Test public void ignoresBadRepliesAndFallsBackOnOldHosts() {
        LinkTiming link = new LinkTiming();
        link.observe(1, 100, 100, 20);
        assertTrue(link.shouldProbe(1000));
        link.observe(999, 100, 100, 1020);
        link.observe(1000, 100, 99, 1020);
        link.observe(1000, 100, 200, 1020);
        link.observe(1000, 100, 105, 3000);
        assertEquals(-1, link.roundTrip(3500));
        assertEquals(3500, link.localTime(100, 3500));
    }
}
