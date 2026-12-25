package com.phonelink.bridge;

import static org.junit.Assert.*;

import org.junit.Test;

public class BeatDetectorTest {
    @Test public void separatesBassBinsAtCommonSampleRates() {
        for (int rate : new int[]{44100000, 48000000}) {
            byte[] fft = new byte[1024];
            fft[0] = 127; fft[1] = 127; // 直流和奈奎斯特频率不能当鼓点
            fft[2] = 64;
            double[] b = BeatDetector.bands(fft, rate);
            assertEquals(.5, b[0], 1e-6);
            assertEquals(0, b[1], 1e-6);
            fft[2] = 0; fft[5] = 32;
            b = BeatDetector.bands(fft, rate);
            assertEquals(0, b[0], 1e-6);
            assertEquals(.25, b[1], 1e-6);
        }
    }

    @Test public void sustainedBassGivesOnlyOneHit() {
        BeatDetector d = new BeatDetector();
        for (int i = 0; i < 20; i++) d.feed(.01, i * 50L);
        assertTrue(d.feed(.7, 1000).onset);
        for (int i = 21; i < 100; i++) assertFalse(d.feed(.7, i * 50L).onset);
    }

    @Test public void tracksStrongAndWeakBeatsAt150Bpm() {
        BeatDetector d = new BeatDetector();
        for (int i = 0; i < 160; i++) {
            boolean kick = i > 0 && i % 8 == 0;
            double level = kick ? (i % 16 == 0 ? .8 : .38) : .06;
            assertEquals(kick, d.feed(level, i * 50L).onset);
        }
    }

    @Test public void constantEnergyNeverOnsets() {
        BeatDetector d = new BeatDetector();
        for (int i = 0; i < 200; i++) assertFalse(d.feed(0.3, i * 50L).onset);
    }

    @Test public void slowBassChangeAfterLoudKickDoesNotPunch() {
        BeatDetector d = new BeatDetector();
        d.feed(.01, 0);
        assertTrue(d.feed(.50, 50).onset);
        for (int i = 2; i < 12; i++) d.feed(.01, i * 50L);
        assertFalse(d.feed(.07, 600).onset);
        assertFalse(d.feed(.18, 650).onset);
        assertFalse(d.feed(.24, 700).onset);
        // 安静的新段落不被过期峰值压制
        for (int i = 15; i < 80; i++) d.feed(.01, i * 50L);
        assertTrue(d.feed(.12, 4000).onset);
    }

    @Test public void spikesEvery500msOnsetOnlyOnSpikes() {
        BeatDetector d = new BeatDetector();
        int onsets = 0;
        for (int i = 0; i < 200; i++) {
            long t = i * 50L;
            boolean spike = i % 10 == 0 && i > 20;
            BeatDetector.Result r = d.feed(spike ? 0.8 : 0.1, t);
            if (r.onset) { assertTrue("onset 只能出现在尖峰帧", spike); onsets++; }
        }
        assertTrue(onsets >= 15);
    }

    @Test public void refractoryBlocksDoubleTrigger() {
        BeatDetector d = new BeatDetector();
        for (int i = 0; i < 40; i++) d.feed(0.1, i * 50L);
        assertTrue(d.feed(0.8, 2000).onset);
        assertFalse(d.feed(0.1, 2050).onset);
        assertFalse(d.feed(0.8, 2100).onset); // 距上次 100ms，冷却中
    }

    @Test public void throttlesContinuousSilenceToKeepaliveAndRecoversImmediately() {
        BeatDetector d = new BeatDetector();
        double[] quiet = new double[]{0.002, 0.004, 0, 0, 0, 0, 0, 0};
        double[] sound = new double[]{0.12, 0.08, 0.03, 0, 0, 0, 0, 0};
        // 前 6 帧静音完整发出以保证副屏平滑归零
        for (int i = 0; i < 6; i++) assertTrue(d.shouldEmit(quiet, false, i * 50L));
        // 随后静音只每 500ms 发一次保活包（由 20fps 降到 2fps）
        int sent = 0;
        for (int i = 6; i < 46; i++) {
            if (d.shouldEmit(quiet, false, i * 50L)) sent++;
        }
        assertEquals(4, sent);
        // 一旦有频段信号或鼓点立即恢复，不延迟
        assertTrue(d.shouldEmit(sound, false, 2320L));
        assertTrue(d.shouldEmit(quiet, false, 2370L));
    }

    @Test public void formatsCompactBeatJsonWithoutObjectWrapper() {
        StringBuilder sb = new StringBuilder();
        String json = BeatSource.formatBeatJson(sb, 12345L, 0.756, true,
                new double[]{0.5, 0.25, 0.125, 0, 0, 0, 0, 0.01});
        assertEquals("{\"t\":\"beat\",\"at\":12345,\"e\":0.76,\"onset\":true,\"b\":[0.5,0.25,0.125,0.0,0.0,0.0,0.0,0.01]}", json);
    }

    @Test public void allowsBeatForLocalPlayersAndBlocksVideoSocialApps() {
        assertTrue(BridgeListenerService.allowsBeat("com.tencent.qqmusic"));
        assertTrue(BridgeListenerService.allowsBeat("com.android.bbkmusic"));
        assertTrue(BridgeListenerService.allowsBeat("com.maxmpz.audioplayer"));
        assertTrue(BridgeListenerService.allowsBeat("com.salt.music"));
        assertTrue(BridgeListenerService.allowsBeat("org.videolan.vlc"));
        assertFalse(BridgeListenerService.allowsBeat("com.ss.android.ugc.aweme"));
        assertFalse(BridgeListenerService.allowsBeat("com.tencent.mm"));
        assertFalse(BridgeListenerService.allowsBeat("tv.danmaku.bili"));
        assertFalse(BridgeListenerService.allowsBeat(""));
        assertFalse(BridgeListenerService.allowsBeat(null));
    }

    @Test public void ignoresGentleVocalAndAcousticFluctuations() {
        BeatDetector d = new BeatDetector();
        double[] gentle = {0.06, 0.09, 0.11, 0.08, 0.12, 0.10, 0.13, 0.09, 0.11, 0.07};
        for (int i = 0; i < 60; i++) {
            assertFalse("普通人声和轻音乐起伏不应误判为重鼓点", d.feed(gentle[i % gentle.length], i * 50L).onset);
        }
    }

    @Test public void silenceGivesZero() {
        BeatDetector d = new BeatDetector();
        BeatDetector.Result r = null;
        for (int i = 0; i < 50; i++) r = d.feed(0, i * 50L);
        assertEquals(0, r.e, 1e-9);
        assertFalse(r.onset);
    }
}
