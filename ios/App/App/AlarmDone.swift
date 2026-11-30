import Foundation
import UserNotifications
import GenCareNative

/// What an alarm's buttons do in the app (GenCareAlarm.swift's intents call
/// these; AlarmKit wakes the app for them, in the background).
enum AlarmDone {
    /// Done on a reminder's alarm: that reminder marked done for that time, as
    /// the person (functions/claimItem, action "done"). If it can't get through
    /// (no signal, signed out), a notification says so, so it isn't taken as done.
    static func markDone(reminderId: String, day: String, time: String, title: String) async {
        var body: [String: Any] = ["kind": "reminder", "action": "done", "id": reminderId]
        if !day.isEmpty { body["date"] = day }
        if !time.isEmpty { body["time"] = time }
        var result = await BackgroundSync.callFunction("claimItem", body)
        if result.code == 0 {
            // One more try after a moment (the phone may only just be waking up).
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            result = await BackgroundSync.callFunction("claimItem", body)
        }
        if (200..<300).contains(result.code) { return }
        let note = UNMutableNotificationContent()
        note.title = "Not marked done yet"
        note.body = title.isEmpty ? "Open GenCare to mark it done." : "Open GenCare to mark \u{201C}\(title)\u{201D} done."
        note.sound = .default
        let request = UNNotificationRequest(identifier: "alarm-done-failed-\(reminderId)-\(day)-\(time)", content: note, trigger: nil)
        try? await UNUserNotificationCenter.current().add(request)
    }

    /// Record on an appointment's alarm: the app opens on that page.
    static func open(_ path: String) {
        NotifyBridge.openPath(path)
    }
}
