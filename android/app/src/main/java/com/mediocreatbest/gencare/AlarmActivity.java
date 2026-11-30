package com.mediocreatbest.gencare;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.text.TextUtils;
import android.text.format.DateFormat;
import android.util.Log;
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
 * screen on. While it's up, it makes the sound itself (the notification goes
 * quiet, AlarmRing.quiet): the alarm tone on the alarm volume with vibration,
 * or the reminder read out loud (AlarmSpeech) when the person chose that.
 * Back stops it, like Stop.
 */
public class AlarmActivity extends Activity {

    private static final String TAG = "GenCare";
    private static WeakReference<AlarmActivity> open = new WeakReference<>(null);
    private static final int GREEN = Color.rgb(77, 155, 115);
    private static final int BG = Color.rgb(24, 36, 32);

    private boolean answered = false;
    private String playingKey = "";
    private MediaPlayer player;
    private Vibrator vibrator;
    private AlarmSpeech speech;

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
        setIntent(intent);
        draw();
    }

    @Override
    protected void onDestroy() {
        stopSound();
        if (open.get() == this) open = new WeakReference<>(null);
        // Closed some other way while still ringing (not by a button, not by
        // ringing out): left as missed rather than going quiet unseen.
        if (!answered && !isChangingConfigurations() && AlarmRing.current != null) {
            JSONObject a = AlarmRing.current;
            AlarmRing.postMissed(this, a);
            AlarmRing.stop(this);
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        answer();
    }

    /** Any button: the ring stops and the screen closes. */
    private void answer() {
        answered = true;
        stopSound();
        AlarmRing.stop(this);
        finish();
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private JSONObject alarm() {
        JSONObject a = AlarmRing.current;
        if (a == null && !answered && getIntent() != null) {
            // Opened from the notification after GenCare's process restarted:
            // the alarm comes with the screen.
            try {
                a = new JSONObject(getIntent().getStringExtra(AlarmRing.EXTRA_ALARM));
                AlarmRing.current = a;
            } catch (Exception ignored) {
            }
        }
        return a;
    }

    private void draw() {
        final JSONObject a = alarm();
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
                // The receiver marks it done (it keeps GenCare running until the
                // call is through, even with this screen closed).
                sendBroadcast(new Intent(this, AlarmActions.class).setAction(AlarmActions.DONE).putExtra(AlarmActions.EXTRA_ALARM, a.toString()));
                answer();
            }));
            col.addView(button("Stop", false, v -> answer()));
        } else if ("record".equals(kind) && a.optString("screen", "").startsWith("/")) {
            final String screen = a.optString("screen");
            col.addView(button("Record", true, v -> {
                answer();
                startActivity(AlarmActions.openIntent(this, screen));
            }));
            col.addView(button("Got it", false, v -> answer()));
        } else {
            col.addView(button("Got it", true, v -> answer()));
        }

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(BG);
        scroll.addView(col);
        setContentView(scroll);

        // The sound, once per alarm (a second alarm while this one is up starts over).
        String key = a.optString("key", "");
        if (!key.equals(playingKey) || (player == null && speech == null)) {
            playingKey = key;
            stopSound();
            AlarmRing.quiet(this, a);
            if (a.optBoolean("speak", false)) {
                String words = a.optString("say", "");
                speech = new AlarmSpeech(this, () -> runOnUiThread(() -> {
                    speech = null;
                    if (!answered) startTone();
                }));
                speech.start(words.isEmpty() ? t : words);
                startVibration(true);
            } else {
                startTone();
            }
        }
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

    // MARK: sound

    private void startTone() {
        stopPlayer();
        Uri uri = RingtoneManager.getActualDefaultRingtoneUri(this, RingtoneManager.TYPE_ALARM);
        if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        if (uri != null) {
            try {
                MediaPlayer p = new MediaPlayer();
                // The alarm volume, which silent mode and Do Not Disturb leave alone.
                p.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build());
                p.setDataSource(this, uri);
                p.setLooping(true);
                p.prepare();
                p.start();
                player = p;
            } catch (Exception e) {
                Log.w(TAG, "AlarmActivity: could not play the alarm sound", e);
            }
        }
        startVibration(false);
    }

    /** gentle = a softer buzz under the voice. */
    private void startVibration(boolean gentle) {
        try {
            if (vibrator == null) vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            vibrator.cancel();
            long[] pattern = gentle ? new long[]{0, 400, 2600} : new long[]{0, 800, 600};
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0),
                        new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
            } else {
                vibrator.vibrate(pattern, 0);
            }
        } catch (Exception e) {
            Log.w(TAG, "AlarmActivity: could not vibrate", e);
        }
    }

    private void stopPlayer() {
        if (player != null) {
            try { player.stop(); } catch (Exception ignored) { }
            try { player.release(); } catch (Exception ignored) { }
            player = null;
        }
    }

    private void stopSound() {
        stopPlayer();
        if (speech != null) {
            speech.stop();
            speech = null;
        }
        if (vibrator != null) {
            try { vibrator.cancel(); } catch (Exception ignored) { }
        }
    }
}
