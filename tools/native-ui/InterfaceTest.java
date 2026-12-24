package com.phonelink.bridge;

import static org.junit.Assert.*;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.time.Duration;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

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
}
