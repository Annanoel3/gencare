package com.mediocreatbest.gencare;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

/**
 * Rings one alarm (AlarmPush starts it the moment the push lands): the alarm
 * sound on the alarm volume, so silent mode doesn't stop it, vibration, and a
 * notification whose full-screen intent opens AlarmActivity when the phone is
 * locked or the screen is off. With the phone in use, Android shows it as a
 * banner at the top instead (with the same buttons), unless GenCare itself is
 * on screen, when the alarm screen opens right away. After RING_MS with no
 * answer it stops and leaves a quiet "missed" notification.
 *
 * The buttons (here, on the banner and on the alarm screen, AlarmActions):
 *   event    Got it
 *   record   Got it, Record (opens the visit's Record page)
 *   reminder Stop, Done (marks it done for that time: functions/claimItem)
 */
public class AlarmService extends Service {

    private static final String TAG = "GenCare";
    static final String CHANNEL_ID = "gencare_alarms";
    static final String MISSED_CHANNEL_ID = "gencare_alarm_missed";
    static final String LOUD_CHANNEL_ID = "gencare_alarms_loud";
    static final String ACTION_RING = "com.mediocreatbest.gencare.alarm.RING";
    static final String EXTRA_ALARM = "alarm";
    static final int NOTE_ID = 0x47A1A0;
    private static final long RING_MS = 3L * 60L * 1000L;

    /** The alarm ringing now (title, body, kind, ids), for AlarmActivity. Null when quiet. */
    static volatile JSONObject current = null;

    private MediaPlayer player;
    private Vibrator vibrator;
    private PowerManager.WakeLock wake;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable ringOut = this::missed;

    /**
     * Starts ringing. False when this phone can't (notifications off, or Android
     * wouldn't start the ringing service), so the push shows the usual way.
     */
    static boolean ring(Context ctx, JSONObject alarm, String title, String body, String screen) {
        if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) {
            return false;
        }
        try {
            JSONObject a = new JSONObject(alarm.toString());
            a.put("title", title == null ? "" : title);
            a.put("body", body == null ? "" : body);
            if (a.optString("screen", "").isEmpty() && screen != null) {
                a.put("screen", screen);
            }
            ensureChannels(ctx);
            Intent i = new Intent(ctx, AlarmService.class).setAction(ACTION_RING).putExtra(EXTRA_ALARM, a.toString());
            try {
                // A high-priority push is one of the moments Android lets a
                // foreground service start from the background.
                ContextCompat.startForegroundService(ctx, i);
            } catch (Exception refused) {
                // Android said no to the service this time: the alarm notification
                // rings on its own instead (the alarm sound, over and over, until
                // it's answered), with the same screen and buttons.
                Log.w(TAG, "AlarmService: ringing service refused, ringing with the notification", refused);
                current = a;
                Notification n = buildNotification(ctx, a, LOUD_CHANNEL_ID);
                n.flags |= Notification.FLAG_INSISTENT;
                NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return false;
                nm.notify(NOTE_ID, n);
            }
            return true;
        } catch (Exception e) {
            Log.w(TAG, "AlarmService: could not start ringing", e);
            return false;
        }
    }

    /** Stop ringing (any button, or the alarm screen closing). */
    static void stop(Context ctx) {
        current = null;
        try {
            ctx.stopService(new Intent(ctx, AlarmService.class));
        } catch (Exception ignored) {
        }
        try {
            NotificationManagerCompat.from(ctx).cancel(NOTE_ID);
        } catch (Exception ignored) {
        }
        AlarmActivity.closeIfOpen();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannels(this);
        JSONObject a = null;
        try {
            if (intent != null && ACTION_RING.equals(intent.getAction())) {
                a = new JSONObject(intent.getStringExtra(EXTRA_ALARM));
            }
        } catch (Exception ignored) {
        }
        if (a == null) {
            // Nothing to ring (restarted by the system): Android still needs the
            // foreground notification before the service may stop.
            goForeground(new NotificationCompat.Builder(this, CHANNEL_ID).setSmallIcon(R.drawable.ic_stat_gencare).setContentTitle("GenCare").build());
            stopSelf();
            return START_NOT_STICKY;
        }
        // A second alarm while one rings: the new one takes over; the first
        // is left as missed, so it isn't lost.
        JSONObject before = current;
        if (before != null && !before.optString("key").equals(a.optString("key"))) {
            postMissed(this, before);
        }
        current = a;
        goForeground(buildNotification(this, a));
        startSound();
        startVibration();
        holdWake();
        handler.removeCallbacks(ringOut);
        handler.postDelayed(ringOut, RING_MS);
        if (MainActivity.isInForeground()) {
            try {
                startActivity(new Intent(this, AlarmActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP));
            } catch (Exception e) {
                Log.w(TAG, "AlarmService: could not open the alarm screen", e);
            }
        } else {
            AlarmActivity.refreshIfOpen();
        }
        return START_NOT_STICKY;
    }

    private void goForeground(Notification n) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTE_ID, n);
            }
        } catch (Exception e) {
            Log.w(TAG, "AlarmService: could not go to the foreground", e);
        }
    }

    /** Rang out with nobody answering. */
    private void missed() {
        JSONObject a = current;
        if (a != null) {
            postMissed(this, a);
        }
        stop(this);
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(ringOut);
        stopSound();
        if (wake != null && wake.isHeld()) {
            try { wake.release(); } catch (Exception ignored) { }
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // MARK: sound and vibration

    private void startSound() {
        stopSound();
        Uri uri = RingtoneManager.getActualDefaultRingtoneUri(this, RingtoneManager.TYPE_ALARM);
        if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (uri == null) uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        if (uri == null) return;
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
            Log.w(TAG, "AlarmService: could not play the alarm sound", e);
        }
    }

    private void startVibration() {
        try {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            long[] pattern = {0, 800, 600};
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0),
                        new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
            } else {
                vibrator.vibrate(pattern, 0);
            }
        } catch (Exception e) {
            Log.w(TAG, "AlarmService: could not vibrate", e);
        }
    }

    private void stopSound() {
        if (player != null) {
            try { player.stop(); } catch (Exception ignored) { }
            try { player.release(); } catch (Exception ignored) { }
            player = null;
        }
        if (vibrator != null) {
            try { vibrator.cancel(); } catch (Exception ignored) { }
            vibrator = null;
        }
    }

    private void holdWake() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            if (wake == null) wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GenCare:alarm");
            if (!wake.isHeld()) wake.acquire(RING_MS + 10_000L);
        } catch (Exception ignored) {
        }
    }

    // MARK: notifications

    static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            // The service plays the sound; the channel itself is quiet.
            NotificationChannel c = new NotificationChannel(CHANNEL_ID, "Alarms", NotificationManager.IMPORTANCE_HIGH);
            c.setDescription("Event reminders and reminders that ring like an alarm clock");
            c.setSound(null, null);
            c.enableVibration(false);
            c.setBypassDnd(true);
            c.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(c);
        }
        if (nm.getNotificationChannel(LOUD_CHANNEL_ID) == null) {
            // Only when the ringing service can't start: the channel itself rings,
            // on the alarm volume.
            NotificationChannel loud = new NotificationChannel(LOUD_CHANNEL_ID, "Alarms (backup)", NotificationManager.IMPORTANCE_HIGH);
            loud.setDescription("Rings an alarm when the usual way can't");
            Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            loud.setSound(sound, new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            loud.enableVibration(true);
            loud.setVibrationPattern(new long[]{0, 800, 600, 800, 600});
            loud.setBypassDnd(true);
            loud.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(loud);
        }
        if (nm.getNotificationChannel(MISSED_CHANNEL_ID) == null) {
            NotificationChannel m = new NotificationChannel(MISSED_CHANNEL_ID, "Missed alarms", NotificationManager.IMPORTANCE_LOW);
            m.setDescription("An alarm that rang with nobody answering");
            nm.createNotificationChannel(m);
        }
    }

    private static int flags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }

    static Notification buildNotification(Context ctx, JSONObject a) {
        return buildNotification(ctx, a, CHANNEL_ID);
    }

    static Notification buildNotification(Context ctx, JSONObject a, String channel) {
        Intent full = new Intent(ctx, AlarmActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_ALARM, a.toString());
        PendingIntent fullScreen = PendingIntent.getActivity(ctx, 1, full, flags());
        String title = a.optString("title", "");
        String body = a.optString("body", "");
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, channel)
                .setSmallIcon(R.drawable.ic_stat_gencare)
                .setContentTitle(title.isEmpty() ? "GenCare" : title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setOnlyAlertOnce(true)
                .setContentIntent(fullScreen)
                .setFullScreenIntent(fullScreen, true);
        if (LOUD_CHANNEL_ID.equals(channel)) {
            // The backup ring has no service to stop it: it stops on its own.
            b.setTimeoutAfter(RING_MS);
        }
        // Never setSilent(true): Android then treats it as non-interruptive,
        // with no banner and no full screen (ADHDone learned this one).
        String kind = a.optString("kind", "event");
        if ("reminder".equals(kind) && !a.optString("reminderId", "").isEmpty()) {
            b.addAction(0, "Stop", AlarmActions.pending(ctx, AlarmActions.STOP, a, 2));
            b.addAction(0, "Done", AlarmActions.pending(ctx, AlarmActions.DONE, a, 3));
        } else if ("record".equals(kind) && a.optString("screen", "").startsWith("/")) {
            b.addAction(0, "Got it", AlarmActions.pending(ctx, AlarmActions.STOP, a, 2));
            b.addAction(0, "Record", AlarmActions.openPending(ctx, a.optString("screen"), 4));
        } else {
            b.addAction(0, "Got it", AlarmActions.pending(ctx, AlarmActions.STOP, a, 2));
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            b.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return b.build();
    }

    /** A quiet "missed" note in the tray; a tap opens GenCare where the push would have. */
    static void postMissed(Context ctx, JSONObject a) {
        try {
            ensureChannels(ctx);
            String screen = a.optString("screen", "");
            Intent open = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            if (screen.startsWith("/")) open.putExtra(NotifyBridge.EXTRA_OPEN_PATH, screen);
            PendingIntent pi = PendingIntent.getActivity(ctx, a.optString("key").hashCode(), open, flags());
            String title = a.optString("title", "");
            Notification n = new NotificationCompat.Builder(ctx, MISSED_CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_gencare)
                    .setContentTitle(title.isEmpty() ? "GenCare" : title)
                    .setContentText("Missed alarm. " + a.optString("body", ""))
                    .setStyle(new NotificationCompat.BigTextStyle().bigText("Missed alarm. " + a.optString("body", "")))
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build();
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(a.optString("key", "alarm").hashCode(), n);
        } catch (SecurityException e) {
            Log.w(TAG, "AlarmService: notifications not allowed, missed alarm not shown", e);
        } catch (Exception e) {
            Log.w(TAG, "AlarmService: could not show the missed alarm", e);
        }
    }
}
