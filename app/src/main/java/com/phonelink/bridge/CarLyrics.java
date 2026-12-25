package com.phonelink.bridge;

/** “车载蓝牙歌词”模式下，播放器把“歌名-歌手”塞进歌手字段；这里拆开。 */
final class CarLyrics {
    /**
     * 拆出 {歌名, 歌手}；不像“歌名-歌手”时返回 null。
     * 优先按标准“ - ”（最后一次出现）拆分以保留带连字符的歌名（如 Anti-Hero - Taylor Swift）；
     * 无空格横杠排除 A-Lin、Ne-Yo、Jay-Z、AC-DC 等英文连字符艺名。
     */
    static String[] splitArtist(String artist) {
        if (artist == null) return null;
        int spaced = artist.lastIndexOf(" - ");
        if (spaced > 0) {
            String song = artist.substring(0, spaced).trim();
            String singer = artist.substring(spaced + 3).trim();
            if (!song.isEmpty() && !singer.isEmpty()) return new String[]{song, singer};
        }
        int dash = artist.indexOf('-');
        if (dash < 0) return null;
        String song = artist.substring(0, dash).trim(), singer = artist.substring(dash + 1).trim();
        if (song.length() < 2 || singer.isEmpty()) return null;
        // 纯单段短英文/数字连字符（如 Ne-Yo、AC-DC、Jay-Z、G-Dragon、T-ara）是歌手艺名而非“歌名-歌手”
        if (song.matches("[A-Za-z0-9]{1,3}") && singer.matches("[A-Za-z0-9]{1,8}")) return null;
        return new String[]{song, singer};
    }

    private CarLyrics() {}
}
