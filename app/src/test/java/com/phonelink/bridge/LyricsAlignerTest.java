package com.phonelink.bridge;

import static org.junit.Assert.*;

import java.util.List;
import org.junit.Test;

public class LyricsAlignerTest {
    @Test public void alignsUniformIntroOffsetWhilePreservingWordDurations() {
        // 酷狗 KRC 比 QQ 音频整体早 650ms（片头留白差异）
        String krc = "[1000,1500]<0,400,0>风<400,500,0>从<900,600,0>耳边\n"
                + "[3000,1600]<0,500,0>路<500,1100,0>灯后退\n"
                + "[5200,1800]<0,800,0>把今晚<800,1000,0>骑成歌";
        String qqLrc = "[00:01.65]风从耳边\n[00:03.65]路灯后退\n[00:05.85]把今晚骑成歌";
        List<YrcParser.Line> lines = KrcParser.parse(krc, null);
        LyricsAligner.align(lines, qqLrc);
        assertEquals(1650, lines.get(0).t);
        assertEquals(1650, lines.get(0).words.get(0).t);
        assertEquals(2050, lines.get(0).words.get(1).t);
        assertEquals(500, lines.get(0).words.get(1).d);
        assertEquals(3650, lines.get(1).t);
        assertEquals(5850, lines.get(2).t);
    }

    @Test public void alignsPiecewiseDriftAndCompressesOverflowBeforeNextLine() {
        // 第一段差 +300ms，间奏剪辑不同导致后两句差 +1100ms；且第 2 句若原长搬移会侵入第 3 句，需自动收敛防重叠
        String krc = "[1000,1200]<0,600,0>第一句<600,600,0>开始\n"
                + "[3000,2600]<0,1300,0>过渡长句<1300,1300,0>拖尾\n"
                + "[5000,1500]<0,700,0>副歌<700,800,0>到来\n"
                + "[7000,1500]<0,700,0>副歌<700,800,0>收尾";
        String qqLrc = "[00:01.30]第一句开始\n[00:03.30]过渡长句拖尾\n[00:05.10]副歌到来\n[00:08.10]副歌收尾";
        List<YrcParser.Line> lines = KrcParser.parse(krc, null);
        LyricsAligner.align(lines, qqLrc);
        assertEquals(1300, lines.get(0).t);
        assertEquals(3300, lines.get(1).t);
        assertEquals(5100, lines.get(2).t);
        assertEquals(8100, lines.get(3).t);
        YrcParser.Word tail = lines.get(1).words.get(1);
        assertTrue("前一句词尾不应越过下一句起点", tail.t + tail.d <= lines.get(2).t);
    }

    @Test public void rejectsFalseRepeatedCharacterMatchesAndUnrelatedLyrics() {
        assertFalse(LyricsAligner.similar("啦啦啦啦啦", "啦今天天气好"));
        assertTrue(LyricsAligner.similar("风从耳边吹过", "风从耳边掠过"));

        String krc = "[1000,1000]<0,500,0>甲<500,500,0>乙\n[3000,1000]<0,500,0>丙<500,500,0>丁\n[5000,1000]<0,500,0>戊<500,500,0>己";
        String unrelated = "[00:02.00]完全不同的歌\n[00:04.00]没有任何重合\n[00:06.00]保持原时间轴";
        List<YrcParser.Line> lines = KrcParser.parse(krc, null);
        LyricsAligner.align(lines, unrelated);
        assertEquals(1000, lines.get(0).t);
        assertEquals(3000, lines.get(1).t);
        assertEquals(5000, lines.get(2).t);
    }
}
