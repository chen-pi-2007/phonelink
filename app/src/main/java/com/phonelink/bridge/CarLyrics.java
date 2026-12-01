package com.phonelink.bridge;

/** “车载蓝牙歌词”模式下，播放器把“歌名-歌手”塞进歌手字段；这里拆开。 */
final class CarLyrics {
    /**
     * 拆出 {歌名, 歌手}；不像“歌名-歌手”时返回 null。
     * 左边至少 2 个字：避开 “A-Lin” 这类本身带横杠的歌手名。
     */
    static String[] splitArtist(String artist) {
        if (artist == null) return null;
        int dash = artist.indexOf('-');
        if (dash < 0) return null;
        String song = artist.substring(0, dash).trim(), singer = artist.substring(dash + 1).trim();
        if (song.length() < 2 || singer.isEmpty()) return null;
        return new String[]{song, singer};
    }

    private CarLyrics() {}
}
