package com.mediocreatbest.gencare;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * AlarmBridge — the web app's side of full-screen alarms (src/lib/alarms.js).
 * Same methods as the iPhone's:
 *   status()            -> { available, allowed, fullScreen, os }
 *                          allowed: authorized (notifications on) | denied
 *                          fullScreen: false on Android 14+ until "full screen
 *                          notifications" is allowed for GenCare (it still
 *                          rings, as a banner, until then)
 *   requestPermission() -> { allowed }   (notifications are what it needs)
 *   openSettings()      notifications off: that page; full screen not allowed: that page
 * The ringing itself: AlarmPush, AlarmRing, AlarmActivity, AlarmSpeech.
 */
@CapacitorPlugin(name = "AlarmBridge")
public class AlarmBridge extends Plugin {

    private boolean notificationsOn() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    private boolean fullScreenOn() {
        if (Build.VERSION.SDK_INT < 34) return true;
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        return nm == null || nm.canUseFullScreenIntent();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", true);
        r.put("allowed", notificationsOn() ? "authorized" : "denied");
        r.put("fullScreen", fullScreenOn());
        r.put("os", Build.VERSION.RELEASE);
        call.resolve(r);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", notificationsOn());
        call.resolve(r);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Context ctx = getContext();
        Intent i;
        if (notificationsOn() && !fullScreenOn() && Build.VERSION.SDK_INT >= 34) {
            i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + ctx.getPackageName()));
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
        } else {
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.getPackageName()));
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(i);
        } catch (Exception e) {
            try {
                ctx.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception ignored) {
            }
        }
        call.resolve();
    }
}
