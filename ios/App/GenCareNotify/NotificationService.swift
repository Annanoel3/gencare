import UserNotifications

/// GenCareNotify: sees a push before it shows, when the push asks for it
/// (mutable-content). Only alarm pushes do (base44/shared/push.ts): for those
/// it rings the alarm (GenCareAlarm.swift) and, when the alarm took, keeps the
/// push quiet in Notification Center so it doesn't sound twice. Anything else,
/// or an alarm that couldn't be booked, shows exactly as it came.
/// iOS runs this even when GenCare was swiped away.
class NotificationService: UNNotificationServiceExtension {
    private let lock = NSLock()
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttempt: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        let content = (request.content.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
        lock.lock()
        self.contentHandler = contentHandler
        self.bestAttempt = content
        lock.unlock()

        guard let alarm = GenCareAlarm.payload(from: request.content.userInfo), !GenCareAlarm.tooLate(alarm) else {
            finish(content)
            return
        }
        Task {
            if await GenCareAlarm.ring(alarm) {
                content.sound = nil
                if #available(iOS 15.0, *) { content.interruptionLevel = .passive }
            }
            self.finish(content)
        }
    }

    override func serviceExtensionTimeWillExpire() {
        // Out of time: the push shows as it came, sound and all.
        lock.lock()
        let content = bestAttempt
        lock.unlock()
        if let content = content { finish(content) }
    }

    private func finish(_ content: UNNotificationContent) {
        lock.lock()
        let handler = contentHandler
        contentHandler = nil
        lock.unlock()
        handler?(content)
    }
}
