package com.phonelink.bridge;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class CarLyricsTest {
    @Test public void splitsSongDashSinger() {
        assertArrayEquals(new String[]{"海语", "亚久津"}, CarLyrics.splitArtist("海语-亚久津"));
        assertArrayEquals(new String[]{"我好像在哪见过你", "薛之谦"}, CarLyrics.splitArtist("我好像在哪见过你 - 薛之谦"));
        assertArrayEquals(new String[]{"Anti-Hero", "Taylor Swift"}, CarLyrics.splitArtist("Anti-Hero - Taylor Swift"));
        assertArrayEquals(new String[]{"Re-make", "ONE OK ROCK"}, CarLyrics.splitArtist("Re-make - ONE OK ROCK"));
    }

    @Test public void ignoresNormalArtists() {
        assertNull(CarLyrics.splitArtist("周杰伦"));
        assertNull(CarLyrics.splitArtist("A-Lin"));   // 歌手名本身带横杠
        assertNull(CarLyrics.splitArtist("Ne-Yo"));
        assertNull(CarLyrics.splitArtist("AC-DC"));
        assertNull(CarLyrics.splitArtist("Jay-Z"));
        assertNull(CarLyrics.splitArtist("G-Dragon"));
        assertNull(CarLyrics.splitArtist("T-ara"));
        assertNull(CarLyrics.splitArtist("海语-"));
        assertNull(CarLyrics.splitArtist(null));
    }
}
