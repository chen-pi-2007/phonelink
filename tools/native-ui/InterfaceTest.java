package com.phonelink.bridge;

import static org.junit.Assert.*;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.os.Looper;
import android.view.View;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.Test;
import org.json.JSONObject;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowAudioRecord;
import org.robolectric.shadows.ShadowAudioTrack;
import org.robolectric.util.ReflectionHelpers;

/** 在电脑渲染应用资源，所有音频状态均由测试注入。 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 30, qualifiers = "zh-rCN-w390dp-h844dp-normal-long-port-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class InterfaceTest {
    private static void save(String name, Bitmap bmp) throws IOException {
        File dir = new File(System.getProperty("screens"));
        assertTrue(dir.isDirectory() || dir.mkdirs());
        try (FileOutputStream out = new FileOutputStream(new File(dir, name + ".png"))) {
            assertTrue(bmp.compress(Bitmap.CompressFormat.PNG, 100, out));
        }
    }

    private static void layout(View view, int w, int h) {
        view.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        view.layout(0, 0, w, h);
    }

    private static void screen(Activity a, String name) throws IOException {
        View c = a.findViewById(android.R.id.content);
        layout(c, 1170, 2532);
        Bitmap frame = Bitmap.createBitmap(c.getWidth(), c.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(frame);
        Drawable background = a.getWindow().getDecorView().getBackground();
        background.setBounds(0, 0, c.getWidth(), c.getHeight());
        background.draw(canvas);
        c.draw(canvas);
        save(name, frame);
        save(name + "-small", Bitmap.createScaledBitmap(frame, 390, 844, true));
    }

    @Test public void selectsSource() throws IOException {
        MainActivity a = Robolectric.buildActivity(MainActivity.class).setup().get();
        screen(a, "android-role");
        a.findViewById(R.id.role_source).performClick();
        assertEquals("source", Proto.prefs(a).getString(Proto.KEY_MODE, null));
    }

    @Test public void selectsDisplay() {
        MainActivity a = Robolectric.buildActivity(MainActivity.class).setup().get();
        a.findViewById(R.id.role_display).performClick();
        assertEquals("display", Proto.prefs(a).getString(Proto.KEY_MODE, null));
    }

    @Test public void launcherHasNeutralColorsAndPlayCutout() throws IOException {
        MainActivity a = Robolectric.buildActivity(MainActivity.class).setup().get();
        Drawable d = a.getDrawable(R.mipmap.ic_launcher);
        d.setBounds(0, 0, 256, 256);
        Bitmap icon = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888);
        d.draw(new Canvas(icon));
        save("android-icon", icon);
        assertTrue(Color.red(icon.getPixel(110, 146)) > 230);
        assertTrue(Color.red(icon.getPixel(148, 146)) < 40);
        for (int y = 0; y < 256; y += 4) {
            for (int x = 0; x < 256; x += 4) {
                int pixel = icon.getPixel(x, y);
                assertTrue(Math.abs(Color.red(pixel) - Color.green(pixel)) < 8);
                assertTrue(Math.abs(Color.red(pixel) - Color.blue(pixel)) < 8);
            }
        }
    }

    @Test public void showsDeniedPermissionAndResetsMeterAfterStop() throws IOException {
        BeatTestActivity a = Robolectric.buildActivity(BeatTestActivity.class).setup().get();
        screen(a, "android-test");
        a.onRequestPermissionsResult(1, new String[]{Manifest.permission.RECORD_AUDIO},
                new int[]{PackageManager.PERMISSION_DENIED});
        TextView message = a.findViewById(R.id.viz_result);
        assertTrue(message.getText().toString().contains("未授予"));
        CaptureService.active = true;
        CaptureService.frames = 54;
        CaptureService.nonZero = 38;
        CaptureService.level = .61f;
        Shadows.shadowOf(a.getMainLooper()).idleFor(Duration.ofMillis(450));
        ProgressBar meter = a.findViewById(R.id.cap_meter);
        TextView toggle = a.findViewById(R.id.test_capture);
        assertEquals(61, meter.getProgress());
        assertEquals("停止", toggle.getText().toString());
        screen(a, "android-result");
        toggle.performClick();
        CaptureService.active = false;
        Shadows.shadowOf(a.getMainLooper()).idleFor(Duration.ofMillis(450));
        assertEquals(0, meter.getProgress());
        assertEquals("开始", toggle.getText().toString());
        a.findViewById(R.id.test_back).performClick();
        assertTrue(a.isFinishing());
    }

    @Test public void shortScreenScrollsToEnd() {
        BeatTestActivity a = Robolectric.buildActivity(BeatTestActivity.class).setup().get();
        ScrollView sc = a.findViewById(R.id.test_scroll);
        layout(sc, 960, 1520);
        assertTrue(sc.canScrollVertically(1));
        sc.scrollTo(0, 4000);
        assertTrue(sc.getScrollY() > 0);
        assertFalse(sc.canScrollVertically(1));
    }

    @Test public void noGrantEndsCaptureAndKeepsReasonVisible() {
        CaptureService service = Robolectric.buildService(CaptureService.class).create().get();
        service.onStartCommand(new Intent(), 0, 1);
        assertTrue(Shadows.shadowOf(service).isStoppedBySelf());
        service.onDestroy();
        assertFalse(CaptureService.active);
        assertEquals("没有授权数据", CaptureService.status);
    }

    @Test public void pageReadyRestoresCoverAndLatestPositionOnlyWithinOneConnection() throws Exception {
        DisplaySnapshot session = new DisplaySnapshot();
        assertNull(session.replay());
        session.accept(new JSONObject().put("hasArt", true).put("art", "A").put("pos", 1000));
        JSONObject delta = new JSONObject().put("hasArt", true).put("pos", 5000).put("localAt", 90);
        session.accept(delta);
        JSONObject replay = new JSONObject(session.replay());
        assertEquals("A", replay.getString("art"));
        assertEquals(5000, replay.getInt("pos"));
        assertEquals(90, replay.getInt("localAt"));
        assertFalse(delta.has("art"));
        session.accept(new JSONObject().put("hasArt", false));
        session.accept(delta);
        assertFalse(new JSONObject(session.replay()).has("art"));
        session.accept(new JSONObject().put("art", "B"));
        session.accept(new JSONObject().put("none", true));
        session.accept(delta);
        assertFalse(new JSONObject(session.replay()).has("art"));
        DisplaySnapshot other = new DisplaySnapshot();
        other.accept(delta);
        assertFalse(new JSONObject(other.replay()).has("art"));
    }

    @Test public void captureStopsOnExitButSurvivesSwitchingToThePlayer() {
        var controller = Robolectric.buildActivity(BeatTestActivity.class).setup();
        BeatTestActivity a = controller.get();
        var app = Shadows.shadowOf(a.getApplication());
        CaptureService.active = true;
        try {
            controller.pause().stop();
            assertNull("切换到播放器取样时不应停止捕获", app.getNextStoppedService());
            controller.restart().start().resume();
            Configuration config = new Configuration(a.getResources().getConfiguration());
            config.orientation = Configuration.ORIENTATION_LANDSCAPE;
            config.screenWidthDp = 844;
            config.screenHeightDp = 390;
            controller.configurationChange(config);
            assertSame("旋转不应重建测试页", a, controller.get());
            assertNull(app.getNextStoppedService());
            a.findViewById(R.id.test_back).performClick();
            controller.pause().stop().destroy();
            Intent stopped = app.getNextStoppedService();
            assertNotNull("退出测试页应停止捕获", stopped);
            assertEquals(CaptureService.class.getName(), stopped.getComponent().getClassName());
        } finally {
            CaptureService.active = false;
        }
    }

    @Test public void rapidToneRestartIgnoresStaleFailureAndResetsButton() throws Exception {
        // 让模拟输出在 play 时直接失败，不写入任何音频数据。
        ShadowAudioTrack.enableIllegalStateOnPlay(true);
        var controller = Robolectric.buildActivity(BeatTestActivity.class).setup();
        BeatTestActivity a = controller.get();
        TextView toggle = a.findViewById(R.id.test_tone);
        try {
            toggle.performClick();
            Thread first = ReflectionHelpers.getField(a, "toneThread");
            toggle.performClick();
            toggle.performClick();
            Thread second = ReflectionHelpers.getField(a, "toneThread");
            assertNotSame(first, second);
            first.join(2500);
            second.join(2500);
            assertFalse(first.isAlive());
            assertFalse(second.isAlive());
            Shadows.shadowOf(Looper.getMainLooper()).idle();
            assertNull(ReflectionHelpers.getField(a, "toneThread"));
            assertEquals("播放测试音", toggle.getText().toString());
        } finally {
            controller.pause().stop().destroy();
            ShadowAudioTrack.enableIllegalStateOnPlay(false);
        }
    }

    @Test public void initialStateRecalibratesImmediatelyOnceClockSyncs() throws Exception {
        DisplaySnapshot session = new DisplaySnapshot();
        LinkTiming timing = new LinkTiming();
        assertTrue(timing.shouldProbe(1350));
        // 首包带封面在副屏 1350ms 收到（主机 105000ms 采样，传输花了约 330ms），此时尚未完成对时
        JSONObject first = new JSONObject()
                .put("t", "state").put("hasArt", true).put("art", "COVER_A")
                .put("pos", 5000).put("posAt", 105000)
                .put("localAt", timing.localTime(105000, 1350))
                .put("clockRtt", timing.roundTrip(1350));
        session.accept(first, 1350);
        assertEquals(-1, first.getInt("clockRtt"));
        assertNull("未对时前不应生成回补", session.recalibrate(timing, 1360));

        // 40ms 后收到 clock 回包：主机比副屏早开机 103980ms，往返 36ms
        timing.observe(1352, 105350, 105354, 1392);
        String patchRaw = session.recalibrate(timing, 1392);
        assertNotNull("首次对时成功后应立即产出轻量进度回补", patchRaw);
        JSONObject patch = new JSONObject(patchRaw);
        assertFalse("回补包不应重复携带大体积封面", patch.has("art"));
        assertTrue(patch.getBoolean("hasArt"));
        assertEquals(36, patch.getInt("clockRtt"));
        assertEquals(1020, patch.getLong("localAt"));
        assertNull("已对时的状态不应重复推送回补", session.recalibrate(timing, 1450));

        // 若 WebView 稍晚加载完成，replay 应同时包含封面与校准后的时间戳
        JSONObject replayed = new JSONObject(session.replay());
        assertEquals("COVER_A", replayed.getString("art"));
        assertEquals(36, replayed.getInt("clockRtt"));
        assertEquals(1020, replayed.getLong("localAt"));
    }

    @Test public void multiPointCoverKeyAvoidsCenterPixelCollisionButMatchesClones() {
        Bitmap vinylA = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888);
        vinylA.eraseColor(Color.rgb(180, 70, 50));
        vinylA.setPixel(32, 32, Color.BLACK);

        Bitmap vinylB = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888);
        vinylB.eraseColor(Color.rgb(40, 90, 170));
        vinylB.setPixel(32, 32, Color.BLACK);

        Bitmap cloneA = vinylA.copy(Bitmap.Config.ARGB_8888, false);
        assertEquals("两个中心同为黑点的不同单曲封面不能碰撞",
                false, BridgeListenerService.artKey("", "歌手", vinylA)
                        .equals(BridgeListenerService.artKey("", "歌手", vinylB)));
        assertEquals("车载歌词重复传入相同内容的新位图不应重编码",
                BridgeListenerService.artKey("", "歌手", vinylA),
                BridgeListenerService.artKey("", "歌手", cloneA));
    }

    @Test public void webReadyDisplaySkipsRedundantFallbackBitmapDecoding() throws Exception {
        var controller = Robolectric.buildActivity(DisplayActivity.class).create();
        DisplayActivity a = controller.get();
        try {
            Bitmap tiny = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888);
            tiny.eraseColor(Color.WHITE);
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            tiny.compress(Bitmap.CompressFormat.PNG, 100, bos);
            String b64 = android.util.Base64.encodeToString(bos.toByteArray(), android.util.Base64.NO_WRAP);

            ReflectionHelpers.setField(a, "webReady", true);
            android.widget.ImageView artView = ReflectionHelpers.getField(a, "artView");
            android.widget.ImageView navIcon = ReflectionHelpers.getField(a, "navIcon");
            artView.setImageDrawable(null);
            navIcon.setImageDrawable(null);

            JSONObject st = new JSONObject().put("t", "state").put("title", "夜骑")
                    .put("playing", true).put("duration", 60000).put("pos", 1200)
                    .put("hasArt", true).put("art", b64);
            ReflectionHelpers.callInstanceMethod(a, "render",
                    ReflectionHelpers.ClassParameter.from(JSONObject.class, st));
            assertTrue("常亮策略所需的 playing 标记仍应同步更新",
                    (Boolean) ReflectionHelpers.getField(a, "playing"));
            assertNull("WebView 就绪后隐藏的原生后备层不应重复解码封面位图", artView.getDrawable());

            JSONObject nav = new JSONObject().put("t", "nav").put("title", "200米 左转").put("icon", b64);
            ReflectionHelpers.callInstanceMethod(a, "renderNav",
                    ReflectionHelpers.ClassParameter.from(JSONObject.class, nav));
            assertNull("WebView 就绪后隐藏的原生导航栏不应重复解码箭头位图", navIcon.getDrawable());
        } finally {
            controller.destroy();
        }
    }

    @Test public void failedCaptureReadExitsInsteadOfRetryingForever() throws Exception {
        CaptureService service = Robolectric.buildService(CaptureService.class).create().get();
        AtomicInteger calls = new AtomicInteger();
        CountDownLatch error = new CountDownLatch(1);
        ShadowAudioRecord.setSource(new ShadowAudioRecord.AudioRecordSource() {
            @Override public int readInShortArray(short[] data, int off, int size, boolean block) {
                int attempt = calls.incrementAndGet();
                if (attempt == 1) return 0;
                error.countDown();
                return AudioRecord.ERROR_DEAD_OBJECT;
            }
        });
        try {
            AudioRecord fake = new AudioRecord.Builder()
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(16000)
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setChannelMask(AudioFormat.CHANNEL_IN_MONO).build())
                    .setBufferSizeInBytes(16000).build();
            ReflectionHelpers.setField(service, "rec", fake);
            CaptureService.active = true;
            service.startReading();
            assertTrue(error.await(3, TimeUnit.SECONDS));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            while (CaptureService.active && System.nanoTime() < deadline) {
                Shadows.shadowOf(Looper.getMainLooper()).idle();
                Thread.yield();
            }
            assertEquals(2, calls.get());
            assertFalse(CaptureService.active);
            assertTrue(CaptureService.status.contains("读取失败"));
            assertTrue(Shadows.shadowOf(service).isStoppedBySelf());
        } finally {
            service.onDestroy();
            ShadowAudioRecord.clearSource();
        }
    }
}
