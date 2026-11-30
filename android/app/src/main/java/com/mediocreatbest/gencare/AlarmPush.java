package com.mediocreatbest.gencare;

import android.content.Context;
import android.util.Log;

import androidx.annotation.Keep;

import com.onesignal.notifications.IDisplayableMutableNotification;
import com.onesignal.notifications.INotificationReceivedEvent;
import com.onesignal.notifications.INotificationServiceExtension;

import org.json.JSONObject;

/**
 * Full-screen alarms (Anna, Nov 30 2026: "add full screen alarms options for
 * this app, just like ADHDone"). Runs for every push OneSignal receives, app
 * open, in the background or swiped away (manifest meta-data
 * com.onesignal.NotificationServiceExtension).
 *
 * A push for someone who turned alarms on carries {@code alarm} in its data
 * (base44/shared/push.ts). That one rings: AlarmService takes over with its own
 * alarm notification and screen, so OneSignal's copy isn't shown. Every other
 * push, an alarm that reached the phone too late (it was off when it was due),
 * or one the phone can't ring (notifications off, Android said no to the
 * ringing service) shows the usual way.
 */
@Keep
public class AlarmPush implements INotificationServiceExtension {

    private static final String TAG = "GenCare";
    private static final long TOO_LATE_MS = 15L * 60L * 1000L;

    @Override
    public void onNotificationReceived(INotificationReceivedEvent event) {
        try {
            IDisplayableMutableNotification n = event.getNotification();
            JSONObject data = n.getAdditionalData();
            JSONObject alarm = data != null ? data.optJSONObject("alarm") : null;
            if (alarm == null && data != null && data.optString("alarm", "").startsWith("{")) {
                alarm = new JSONObject(data.optString("alarm"));
            }
            if (alarm == null) {
                return;
            }
            long at = alarm.optLong("at", 0L);
            if (at > 0L && System.currentTimeMillis() - at > TOO_LATE_MS) {
                Log.d(TAG, "AlarmPush: arrived too late to ring, showing it as a notification");
                return;
            }
            Context ctx = event.getContext();
            String title = alarm.optString("title", n.getTitle() != null ? n.getTitle() : "");
            String body = alarm.optString("body", n.getBody() != null ? n.getBody() : "");
            if (AlarmService.ring(ctx, alarm, title, body, data.optString("screen", ""))) {
                event.preventDefault();
            }
        } catch (Exception e) {
            Log.w(TAG, "AlarmPush: could not ring, showing the push as it came", e);
        }
    }
}
