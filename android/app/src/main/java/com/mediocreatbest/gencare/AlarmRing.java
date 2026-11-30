package com.mediocreatbest.gencare;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONObject;

/**
 * Rings one alarm (AlarmPush calls ring() the moment the push lands). There is
 * no ringing service, so Google Play needs no "media playback" declaration:
 *
 *   - The alarm notification itself rings: the alarm sound on the alarm volume
 *     (silent mode doesn't stop it), again and again until it's answered, with
 *     vibration. Its full-screen intent opens AlarmActivity when the phone is
 *     locked or the screen is off (Android 14+ only once "full screen
 *     notifications" is allowed for GenCare). With the phone in use, Android
 *     shows it as a banner at the top with the same buttons, still ringing,
 *     unless GenCare itself is on screen, when the alarm screen opens at once.
 *   - Once the alarm screen is up it takes over: the notification goes quiet
 *     (quiet()) and the screen plays the sound itself, or reads the reminder
 *     out loud (AlarmSpeech) when the person chose that.
 *   - After RING_MS with no answer it stops and leaves a quiet "missed" note.
 *
 * The buttons (AlarmActions, and the same ones on AlarmActivity):
 *   event    Got it
 *   record   Got it, Record (opens the visit's Record page)
 *   reminder Stop, Done (marks it done for that time: functions/claimItem)
 */
final class AlarmRing {

    private static final String TAG = "GenCare";
    static final String CHANNEL_ID = "gencare_alarm_ring";
    static final String QUIET_CHANNEL_ID = "gencare_alarm_quiet";
    static final String MISSED_CHANNEL_ID = "gencare_alarm_missed";
    static final String EXTRA_ALARM = "alarm";
    static final int NOTE_ID = 0x47A1A0;
    static final long RING_MS = 3L * 60L * 1000L;

    /** The alarm ringing now (title, body, kind, ids, say/speak), for AlarmActivity. Null when quiet. */
    static volatile JSONObject current = null;

    private AlarmRing() {
    }

    /** Starts ringing. False when this phone can't (notifications off), so the push shows the usual way. */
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
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;
            // A second alarm while one rings: the new one takes over; the first
            // is left as missed, so it isn't lost.
            JSONObject before = current;
            if (before != null && !before.optString("key").equals(a.optString("key"))) {
                postMissed(ctx, before);
            }
            current = a;
            Notification n = build(ctx, a, CHANNEL_ID);
            n.flags |= Notification.FLAG_INSISTENT;
            nm.notify(NOTE_ID, n);
            scheduleTimeout(ctx, a.optString("key"));
            if (MainActivity.isInForeground()) {
                try {
                    ctx.startActivity(screenIntent(ctx, a));
                } catch (Exception e) {
                    Log.w(TAG, "AlarmRing: could not open the alarm screen", e);
                }
            } else {
                AlarmActivity.refreshIfOpen();
            }
            return true;
        } catch (Exception e) {
            Log.w(TAG, "AlarmRing: could not ring", e);
            current = null;
            return false;
        }
    }

    /** The alarm screen is up and making the sound itself: the notification stops ringing but stays. */
    static void quiet(Context ctx, JSONObject a) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null || a == null) return;
            // Cancelling is what reliably ends a ringing notification's sound;
            // the same alarm comes straight back on the quiet channel.
            nm.cancel(NOTE_ID);
            nm.notify(NOTE_ID, build(ctx, a, QUIET_CHANNEL_ID));
        } catch (Exception e) {
            Log.w(TAG, "AlarmRing: could not quiet the notification", e);
        }
    }

    /** Stop ringing (any button, the alarm screen closing, or ringing out). */
    static void stop(Context ctx) {
        current = null;
        try {
            NotificationManagerCompat.from(ctx).cancel(NOTE_ID);
        } catch (Exception ignored) {
        }
        cancelTimeout(ctx);
        AlarmActivity.closeIfOpen();
    }

    /** RING_MS went by (AlarmActions TIMEOUT): still unanswered, it's left as missed. */
    static void timedOut(Context ctx, String key) {
        JSONObject a = current;
        if (a == null) {
            // GenCare's process was closed meanwhile: the alarm is still on the notification.
            a = showing(ctx);
        }
        if (a == null || (key != null && !key.isEmpty() && !key.equals(a.optString("key")))) {
            return;
        }
        postMissed(ctx, a);
        stop(ctx);
    }

    /** The alarm on the notification now, if one is showing. */
    private static JSONObject showing(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return null;
            for (StatusBarNotification sbn : nm.getActiveNotifications()) {
                if (sbn.getId() != NOTE_ID) continue;
                String json = sbn.getNotification().extras.getString("gencare_alarm");
                if (json != null) return new JSONObject(json);
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static PendingIntent timeoutIntent(Context ctx, String key) {
        Intent i = new Intent(ctx, AlarmActions.class).setAction(AlarmActions.TIMEOUT).putExtra("key", key == null ? "" : key);
        return PendingIntent.getBroadcast(ctx, 9, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void scheduleTimeout(Context ctx, String key) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            long at = System.currentTimeMillis() + RING_MS;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, timeoutIntent(ctx, key));
            } else {
                am.set(AlarmManager.RTC_WAKEUP, at, timeoutIntent(ctx, key));
            }
        } catch (Exception e) {
            Log.w(TAG, "AlarmRing: could not set the ring-out timer", e);
        }
    }

    private static void cancelTimeout(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am != null) am.cancel(timeoutIntent(ctx, ""));
        } catch (Exception ignored) {
        }
    }

    // MARK: notifications

    static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel c = new NotificationChannel(CHANNEL_ID, "Alarms", NotificationManager.IMPORTANCE_HIGH);
            c.setDescription("Event reminders and reminders that ring like an alarm clock");
            Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (sound == null) sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            c.setSound(sound, new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            c.enableVibration(true);
            c.setVibrationPattern(new long[]{0, 800, 600, 800, 600});
            c.setBypassDnd(true);
            c.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(c);
        }
        if (nm.getNotificationChannel(QUIET_CHANNEL_ID) == null) {
            // The alarm screen plays the sound; this keeps the alarm in the shade meanwhile.
            NotificationChannel q = new NotificationChannel(QUIET_CHANNEL_ID, "Alarm on screen", NotificationManager.IMPORTANCE_HIGH);
            q.setDescription("An alarm while its screen is open");
            q.setSound(null, null);
            q.enableVibration(false);
            q.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(q);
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

    static Intent screenIntent(Context ctx, JSONObject a) {
        return new Intent(ctx, AlarmActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_ALARM, a.toString());
    }

    static Notification build(Context ctx, JSONObject a, String channel) {
        PendingIntent fullScreen = PendingIntent.getActivity(ctx, 1, screenIntent(ctx, a), flags());
        String title = a.optString("title", "");
        String body = a.optString("body", "");
        Bundle extras = new Bundle();
        extras.putString("gencare_alarm", a.toString());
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
                .setContentIntent(fullScreen)
                .addExtras(extras);
        if (CHANNEL_ID.equals(channel)) {
            b.setFullScreenIntent(fullScreen, true);
        } else {
            b.setOnlyAlertOnce(true).setSilent(true);
        }
        // Before Android 8 the sound and vibration come from the notification itself.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O && CHANNEL_ID.equals(channel)) {
            Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (sound != null) b.setSound(sound, android.media.AudioManager.STREAM_ALARM);
            b.setVibrate(new long[]{0, 800, 600, 800, 600});
        }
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
            String text = "Missed alarm. " + a.optString("body", "");
            Notification n = new NotificationCompat.Builder(ctx, MISSED_CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_gencare)
                    .setContentTitle(title.isEmpty() ? "GenCare" : title)
                    .setContentText(text)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build();
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(("missed:" + a.optString("key", "alarm")).hashCode(), n);
        } catch (Exception e) {
            Log.w(TAG, "AlarmRing: could not show the missed alarm", e);
        }
    }
}
