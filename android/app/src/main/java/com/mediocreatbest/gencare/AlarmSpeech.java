package com.mediocreatbest.gencare;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.audiofx.LoudnessEnhancer;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;

import java.util.Locale;

/**
 * "Read it out loud" (Anna, Nov 30 2026; the same idea as ADHDone's spoken
 * alarm): on the alarm screen the phone's own voice reads the reminder, waits
 * a few seconds and reads it again, until it's answered. It speaks on the
 * alarm volume (silent mode doesn't stop it), boosted, since speech comes out
 * much quieter than a tone. If no voice starts within a few seconds (no speech
 * engine, no voice data), onFail() runs and the screen rings the tone instead,
 * so an alarm is never silent.
 */
final class AlarmSpeech {

    private static final String TAG = "GenCare";
    private static final long GAP_MS = 3_000L;
    private static final long START_TIMEOUT_MS = 5_000L;
    /** Millibels: 1000 = +10 dB, roughly twice as loud to the ear. */
    private static final int BOOST_MB = 1000;

    private final Context ctx;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable onFail;
    private TextToSpeech tts;
    private LoudnessEnhancer booster;
    private int sessionId = 0;
    private String words = "";
    private boolean stopped = false;
    private boolean failed = false;
    private volatile boolean spoke = false;
    private int count = 0;

    private final Runnable again = this::speakOnce;
    private final Runnable watchdog = () -> {
        if (!stopped && !spoke) {
            Log.w(TAG, "AlarmSpeech: no voice yet, ringing instead");
            fail();
        }
    };

    AlarmSpeech(Context ctx, Runnable onFail) {
        this.ctx = ctx.getApplicationContext();
        this.onFail = onFail;
    }

    /** Plain words for the voice: emoji and symbols would be read out by name. */
    static String clean(String s) {
        if (s == null) return "";
        return s.replaceAll("[\\x{1F000}-\\x{1FAFF}\\x{2600}-\\x{27BF}\\x{FE00}-\\x{FE0F}\\x{200D}]", " ")
                .replaceAll("\\p{So}", " ")
                .replace("—", ", ").replace("–", ", ").replace("·", ", ")
                .replace("\"", "")
                .replaceAll("\\s+", " ")
                .replaceAll("\\s+,", ",")
                .trim();
    }

    void start(String text) {
        words = clean(text);
        if (words.isEmpty()) words = "GenCare reminder.";
        stopped = false;
        spoke = false;
        handler.postDelayed(watchdog, START_TIMEOUT_MS);
        try {
            tts = new TextToSpeech(ctx, status -> handler.post(() -> {
                if (stopped) return;
                if (status != TextToSpeech.SUCCESS || tts == null) {
                    fail();
                    return;
                }
                setUp();
                speakOnce();
            }));
        } catch (Exception e) {
            Log.w(TAG, "AlarmSpeech: no speech engine", e);
            fail();
        }
    }

    private void setUp() {
        try {
            int lang = tts.setLanguage(Locale.getDefault());
            if (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) {
                tts.setLanguage(Locale.US);
            }
            tts.setSpeechRate(0.9f);
        } catch (Exception ignored) {
        }
        try {
            tts.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build());
        } catch (Exception ignored) {
        }
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                sessionId = am.generateAudioSessionId();
                booster = new LoudnessEnhancer(sessionId);
                booster.setTargetGain(BOOST_MB);
                booster.setEnabled(true);
            }
        } catch (Exception e) {
            // No booster on this phone: it still speaks, just not boosted.
            releaseBooster();
        }
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String id) {
                spoke = true;
            }

            @Override
            public void onDone(String id) {
                handler.post(() -> {
                    if (!stopped) handler.postDelayed(again, GAP_MS);
                });
            }

            @Override
            public void onError(String id) {
                handler.post(() -> {
                    if (stopped) return;
                    if (!spoke) fail();
                    else handler.postDelayed(again, GAP_MS);
                });
            }
        });
    }

    private void speakOnce() {
        if (stopped || tts == null) return;
        try {
            Bundle params = new Bundle();
            if (sessionId != 0) params.putInt(TextToSpeech.Engine.KEY_PARAM_SESSION_ID, sessionId);
            // For speech engines that only listen to a stream.
            params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_ALARM);
            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
            int r = tts.speak(words, TextToSpeech.QUEUE_FLUSH, params, "gencare_alarm_" + (count++));
            if (r != TextToSpeech.SUCCESS && !spoke) fail();
        } catch (Exception e) {
            Log.w(TAG, "AlarmSpeech: could not speak", e);
            if (!spoke) fail();
        }
    }

    private void fail() {
        if (failed) return;
        failed = true;
        stop();
        if (onFail != null) onFail.run();
    }

    private void releaseBooster() {
        LoudnessEnhancer b = booster;
        booster = null;
        sessionId = 0;
        if (b != null) {
            try { b.setEnabled(false); } catch (Exception ignored) { }
            try { b.release(); } catch (Exception ignored) { }
        }
    }

    /** Stops speaking and lets the voice go. Safe to call more than once. */
    void stop() {
        stopped = true;
        handler.removeCallbacks(again);
        handler.removeCallbacks(watchdog);
        TextToSpeech t = tts;
        tts = null;
        if (t != null) {
            try { t.stop(); } catch (Exception ignored) { }
            try { t.shutdown(); } catch (Exception ignored) { }
        }
        releaseBooster();
    }
}
