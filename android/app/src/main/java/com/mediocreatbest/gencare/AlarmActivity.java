package com.mediocreatbest.gencare;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.text.format.DateFormat;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.Date;

/**
 * The full-screen alarm: the time, what it's for, and big buttons (the same
 * ones the banner has, AlarmActions). Opens over the lock screen and turns the
 * screen on. Back stops the ring, like Stop.
 */
public class AlarmActivity extends Activity {

    private static WeakReference<AlarmActivity> open = new WeakReference<>(null);
    private boolean answered = false;
    private static final int GREEN = Color.rgb(77, 155, 115);
    private static final int BG = Color.rgb(24, 36, 32);

    static void closeIfOpen() {
        AlarmActivity a = open.get();
        if (a != null) {
            a.answered = true;
            a.runOnUiThread(a::finish);
        }
    }

    static void refreshIfOpen() {
        AlarmActivity a = open.get();
        if (a != null) a.runOnUiThread(a::draw);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        open = new WeakReference<>(this);
        draw();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        draw();
    }

    @Override
    protected void onDestroy() {
        if (open.get() == this) open = new WeakReference<>(null);
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        AlarmService.stop(this);
        finish();
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private void draw() {
        JSONObject a = AlarmService.current;
        if (a == null && open.get() == this && getIntent() != null && !answered) {
            // Opened by the backup alarm notification after the app's process
            // restarted: the alarm comes with the screen.
            try { a = new JSONObject(getIntent().getStringExtra(AlarmService.EXTRA_ALARM)); AlarmService.current = a; } catch (Exception ignored) { }
        }
        if (a == null) {
            // Already answered (on the banner, or it rang out).
            finish();
            return;
        }
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(dp(24), dp(56), dp(24), dp(32));

        TextView clock = new TextView(this);
        clock.setText(DateFormat.getTimeFormat(this).format(new Date()));
        clock.setTextColor(Color.WHITE);
        clock.setTextSize(TypedValue.COMPLEX_UNIT_SP, 56);
        clock.setTypeface(Typeface.DEFAULT_BOLD);
        clock.setGravity(Gravity.CENTER);
        col.addView(clock);

        TextView brand = new TextView(this);
        brand.setText("GenCare");
        brand.setTextColor(GREEN);
        brand.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        brand.setGravity(Gravity.CENTER);
        brand.setPadding(0, dp(4), 0, dp(28));
        col.addView(brand);

        TextView title = new TextView(this);
        String t = a.optString("title", "");
        title.setText(t.isEmpty() ? "Reminder" : t);
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        col.addView(title);

        String b = a.optString("body", "");
        if (!TextUtils.isEmpty(b)) {
            TextView body = new TextView(this);
            body.setText(b);
            body.setTextColor(Color.rgb(220, 228, 224));
            body.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
            body.setGravity(Gravity.CENTER);
            body.setPadding(0, dp(12), 0, 0);
            col.addView(body);
        }

        View space = new View(this);
        col.addView(space, new LinearLayout.LayoutParams(1, dp(40)));

        String kind = a.optString("kind", "event");
        if ("reminder".equals(kind) && !a.optString("reminderId", "").isEmpty()) {
            col.addView(button("Done", true, v -> {
                AlarmService.stop(this);
                final JSONObject alarm = a;
                new Thread(() -> AlarmActions.markDone(getApplicationContext(), alarm)).start();
                finish();
            }));
            col.addView(button("Stop", false, v -> { AlarmService.stop(this); finish(); }));
        } else if ("record".equals(kind) && a.optString("screen", "").startsWith("/")) {
            final String screen = a.optString("screen");
            col.addView(button("Record", true, v -> {
                AlarmService.stop(this);
                startActivity(AlarmActions.openIntent(this, screen));
                finish();
            }));
            col.addView(button("Got it", false, v -> { AlarmService.stop(this); finish(); }));
        } else {
            col.addView(button("Got it", true, v -> { AlarmService.stop(this); finish(); }));
        }

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(BG);
        scroll.addView(col);
        setContentView(scroll);
    }

    private Button button(String text, boolean main, View.OnClickListener onClick) {
        Button btn = new Button(this);
        btn.setText(text);
        btn.setAllCaps(false);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setTextColor(main ? Color.WHITE : Color.rgb(220, 228, 224));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(20));
        if (main) {
            bg.setColor(GREEN);
        } else {
            bg.setColor(Color.TRANSPARENT);
            bg.setStroke(dp(2), Color.rgb(120, 140, 132));
        }
        btn.setBackground(bg);
        btn.setOnClickListener(onClick);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(72));
        lp.topMargin = dp(14);
        btn.setLayoutParams(lp);
        return btn;
    }
}
