package com.phonelink.bridge;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

public class MainActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        String mode = Proto.prefs(this).getString(Proto.KEY_MODE, null);
        if (getIntent().getBooleanExtra("choose", false)) mode = null;
        if ("display".equals(mode)) { go(DisplayActivity.class); return; }
        if ("source".equals(mode)) { go(SourceActivity.class); return; }

        setContentView(R.layout.choose_role);
        findViewById(R.id.role_source).setOnClickListener(v -> { save("source"); go(SourceActivity.class); });
        findViewById(R.id.role_display).setOnClickListener(v -> { save("display"); go(DisplayActivity.class); });
    }

    private void save(String m) { Proto.prefs(this).edit().putString(Proto.KEY_MODE, m).apply(); }

    private void go(Class<?> c) { startActivity(new Intent(this, c)); finish(); }
}
