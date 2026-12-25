package com.phonelink.bridge;

import static org.junit.Assert.assertEquals;

import java.util.Arrays;
import java.util.List;

import org.junit.Test;

public class NavParseTest {
    @Test public void splitDistanceAndAction() {
        List<String> l = Arrays.asList("300米", "左转", "进入人民路", "剩余5.2公里", "18分钟");
        String title = NavBridge.pickTitle(l, "");
        assertEquals("300米 左转", title);
        assertEquals("进入人民路", NavBridge.pickRoad(l, title));
        assertEquals("剩余5.2公里 · 18分钟", NavBridge.pickRemain(l, ""));
    }

    @Test public void roadWithoutPrefix() {
        List<String> l = Arrays.asList("高德地图", "1.2公里后右转", "中山大道");
        String title = NavBridge.pickTitle(l, "x");
        assertEquals("1.2公里后右转", title);
        assertEquals("中山大道", NavBridge.pickRoad(l, title));
    }

    @Test public void fallbackWhenNoDistance() {
        assertEquals("正在导航", NavBridge.pickTitle(Arrays.asList("高德地图"), "正在导航"));
    }

    @Test public void parsesSplitNumberUnitAndPrefixedMobileCyclingNotifications() {
        // 高德自定义布局常见拆成两个相邻 TextView："280" + "米"
        List<String> split = Arrays.asList("高德地图", "280", "米", "左转", "建设南路", "剩余5.2公里", "14分钟");
        String t1 = NavBridge.pickTitle(split, "");
        assertEquals("280米 左转", t1);
        assertEquals("建设南路", NavBridge.pickRoad(split, t1));
        assertEquals("剩余5.2公里 · 14分钟", NavBridge.pickRemain(split, ""));

        // 手机版标准字段带“前方…后…进入…”复合句
        List<String> inline = Arrays.asList("高德地图", "前方300米后左转进入建设南路", "剩余1.8公里 约6分钟");
        String t2 = NavBridge.pickTitle(inline, "");
        assertEquals("300米 左转", t2);
        assertEquals("进入建设南路", NavBridge.pickRoad(inline, t2));
        assertEquals("剩余1.8公里 约6分钟", NavBridge.pickRemain(inline, ""));

        // 电动车/骑行导航复合句
        List<String> ride = Arrays.asList("沿人民路骑行240米右转");
        String t3 = NavBridge.pickTitle(ride, "");
        assertEquals("240米 右转", t3);
        assertEquals("沿人民路", NavBridge.pickRoad(ride, t3));
    }
}
