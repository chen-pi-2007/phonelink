package com.phonelink.bridge;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.zip.Deflater;

import org.junit.Test;

public class KrcParserTest {
    private static final int[] KEY = {64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105};

    /** 按酷狗的方式加密一段文本，用来测试解密 */
    private static byte[] encode(String text) {
        Deflater d = new Deflater();
        d.setInput(text.getBytes(StandardCharsets.UTF_8));
        d.finish();
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        bos.write('k'); bos.write('r'); bos.write('c'); bos.write('1');
        byte[] buf = new byte[1024];
        int i = 0;
        while (!d.finished()) {
            int n = d.deflate(buf);
            for (int k = 0; k < n; k++, i++) bos.write(buf[k] ^ KEY[i % 16]);
        }
        return bos.toByteArray();
    }

    @Test public void decodeRoundTrip() throws Exception {
        String krc = "[ti:我是如此相信]\n[37873,2555]<0,225,0>鸟<225,226,0>群";
        assertEquals(krc, KrcParser.decode(encode(krc)));
    }

    @Test public void parseWordsWithRealTiming() {
        List<YrcParser.Line> ls = KrcParser.parse("[37873,2555]<0,225,0>鸟<225,226,0>群<452,377,0>离<829,287,0>开<1115,391,0>了<1507,391,0>森<1898,658,0>林", null);
        assertEquals(1, ls.size());
        YrcParser.Line l = ls.get(0);
        assertEquals("鸟群离开了森林", l.text);
        assertEquals(7, l.words.size());
        assertEquals(37873 + 1898, l.words.get(6).t); // 字时间换算成绝对时间
        assertEquals(658, l.words.get(6).d);          // 每个字时长不同（不是匀速）
        assertEquals(287, l.words.get(3).d);
    }

    @Test public void handlesNegativeOffsetsAndAngleBracketsMonotonically() {
        List<YrcParser.Line> ls = KrcParser.parse(
                "[500,1200]<-20,300,0>抢<280,400,-1>拍 <275,500,0><3", null);
        assertEquals(1, ls.size());
        YrcParser.Line l = ls.get(0);
        assertEquals("抢拍 <3", l.text);
        assertEquals(3, l.words.size());
        assertEquals(480, l.words.get(0).t);
        assertEquals(780, l.words.get(1).t);
        assertEquals(780, l.words.get(2).t); // 微小回退起始偏移钳制到前一词起点，保持单调不降级
        assertEquals("<3", l.words.get(2).w);
    }

    @Test public void creditLines() {
        List<YrcParser.Line> ls = KrcParser.parse(
                "[0,3217]<0,2427,0>我是如此相信 <2427,40,0>- <2467,24,0>周杰伦\n[3217,134]<0,27,0>词：<27,39,0>方文山\n[37873,2555]<0,225,0>鸟群", null);
        assertTrue(KrcParser.isCredit(ls.get(0), "我是如此相信"));
        assertTrue(KrcParser.isCredit(ls.get(1), "我是如此相信"));
        assertFalse(KrcParser.isCredit(ls.get(2), "我是如此相信"));
        List<YrcParser.Line> jp = KrcParser.parse("[0,8000]<0,500,0>打上花火 <500,40,0>- <540,24,0>米津玄師 (よねづ けんし)", null);
        assertTrue(KrcParser.isCredit(jp.get(0), "打上花火 (烟火)")); // 歌名带括号也能认出标题行
        assertTrue(KrcParser.isCreditText("词曲：周杰伦"));
        assertTrue(KrcParser.isCreditText("混音师：张三"));
        assertTrue(KrcParser.isCreditText("录音棚：Studio A"));
        assertFalse(KrcParser.isCreditText("词不达意的温柔"));
    }
}
