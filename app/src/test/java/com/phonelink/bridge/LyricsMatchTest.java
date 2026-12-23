package com.phonelink.bridge;

import org.junit.Test;
import static org.junit.Assert.*;

public class LyricsMatchTest {
    @Test public void distinguishesVersionsAndProviders() {
        String song = "试唱|乐队";
        String key = LyricsMatch.cacheKey("qq", song, 200000);
        assertNotEquals(key, LyricsMatch.cacheKey("qq", song, 203000));
        assertNotEquals(key, LyricsMatch.cacheKey("book", song, 200000));
        assertTrue(LyricsMatch.changedDuration(0, 200000));
        assertTrue(LyricsMatch.changedDuration(200000, 203000));
        assertFalse(LyricsMatch.changedDuration(200000, 200150));
        assertFalse(LyricsMatch.changedDuration(200000, 0));
    }

    @Test public void prefersClosestDurationWithoutOverridingArtistMatch() {
        int exact = LyricsMatch.durationBonus(200000, 200000);
        int close = LyricsMatch.durationBonus(200000, 201500);
        assertTrue(exact > close && close > 0);
        assertTrue(exact < 40);
        assertEquals(0, LyricsMatch.durationBonus(0, 200000));
        assertTrue(LyricsMatch.durationBonus(200000, 208000) < -140);
    }
}
