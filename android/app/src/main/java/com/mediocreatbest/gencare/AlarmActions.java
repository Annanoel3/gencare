package com.mediocreatbest.gencare;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

/**
 * What an alarm's buttons do, from the banner (this receiver) or the alarm
 * screen (AlarmActivity calls the same methods):
 *   Stop / Got it  stops the ring
 *   Done           stops it and marks that reminder done for that time, as the
 *                  person (functions/claimItem action "done"); if that can't
 *                  get through, a notification says so
 *   Record         stops it and opens GenCare on the visit's Record page
 */
public class AlarmActions extends BroadcastReceiver {

    private static final String TAG = "GenCare";
    static final String STOP = "com.mediocreatbest.gencare.alarm.STOP";
    static final String DONE = "com.mediocreatbest.gencare.alarm.DONE";
    /** RING_MS went by (AlarmRing's timer): an unanswered alarm becomes missed. */
    static final String TIMEOUT = "com.mediocreatbest.gencare.alarm.TIMEOUT";
    static final String EXTRA_ALARM = "alarm";

    static PendingIntent pending(Context ctx, String action, JSONObject a, int code) {
        Intent i = new Intent(ctx, AlarmActions.class).setAction(action).putExtra(EXTRA_ALARM, a.toString());
        return PendingIntent.getBroadcast(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Opens GenCare on a page, stopping the ring on the way (MainActivity reads both). */
    static PendingIntent openPending(Context ctx, String path, int code) {
        return PendingIntent.getActivity(ctx, code, openIntent(ctx, path), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Intent openIntent(Context ctx, String path) {
        return new Intent(ctx, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(NotifyBridge.EXTRA_OPEN_PATH, path)
                .putExtra(MainActivity.EXTRA_STOP_ALARM, true);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String action = intent != null ? intent.getAction() : null;
        if (TIMEOUT.equals(action)) {
            AlarmRing.timedOut(ctx, intent.getStringExtra("key"));
            return;
        }
        JSONObject a = null;
        try {
            a = new JSONObject(intent.getStringExtra(EXTRA_ALARM));
        } catch (Exception ignored) {
        }
        AlarmRing.stop(ctx);
        if (DONE.equals(action) && a != null) {
            final JSONObject alarm = a;
            final PendingResult async = goAsync();
            new Thread(() -> {
                try {
                    markDone(ctx, alarm);
                } finally {
                    async.finish();
                }
            }).start();
        }
    }

    /** Off the main thread: claimItem, once more after a moment if there's no connection. */
    static void markDone(Context ctx, JSONObject a) {
        try {
            JSONObject body = new JSONObject();
            body.put("kind", "reminder");
            body.put("action", "done");
            body.put("id", a.optString("reminderId"));
            if (!a.optString("day", "").isEmpty()) body.put("date", a.optString("day"));
            if (!a.optString("time", "").isEmpty()) body.put("time", a.optString("time"));
            Base44Api.Result r = Base44Api.callFunction(ctx, "claimItem", body, 20000);
            if (r.isTransport()) {
                try { Thread.sleep(3000); } catch (InterruptedException ignored) { }
                r = Base44Api.callFunction(ctx, "claimItem", body, 20000);
            }
            if (r.isSuccess()) return;
            Log.w(TAG, "AlarmActions: Done didn't go through (" + r.code + ")");
        } catch (Exception e) {
            Log.w(TAG, "AlarmActions: Done failed", e);
        }
        notDone(ctx, a);
    }

    /** "Not marked done yet": so a Done that didn't get through isn't taken as done. */
    private static void notDone(Context ctx, JSONObject a) {
        try {
            AlarmRing.ensureChannels(ctx);
            String title = a.optString("title", "");
            String screen = a.optString("screen", "");
            Intent open = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            if (screen.startsWith("/")) open.putExtra(NotifyBridge.EXTRA_OPEN_PATH, screen);
            PendingIntent pi = PendingIntent.getActivity(ctx, 7, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            String text = title.isEmpty() ? "Open GenCare to mark it done." : "Open GenCare to mark “" + title + "” done.";
            Notification n = new NotificationCompat.Builder(ctx, AlarmRing.MISSED_CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_gencare)
                    .setContentTitle("Not marked done yet")
                    .setContentText(text)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build();
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(("done:" + a.optString("key")).hashCode(), n);
        } catch (Exception e) {
            Log.w(TAG, "AlarmActions: could not say Done failed", e);
        }
    }
}
