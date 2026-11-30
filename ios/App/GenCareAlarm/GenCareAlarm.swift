import Foundation
import UserNotifications
#if canImport(AlarmKit)
import AlarmKit
import ActivityKit
import AppIntents
import SwiftUI
import AVFoundation
import os
#endif

// GenCare's full-screen alarms on iPhone (Anna, Nov 30 2026: "add full screen
// alarms options for this app, just like ADHDone. My mom keeps missing the
// notifications on her iPhone.").
//
// For someone who turned alarms on (Settings, My Family), the server marks
// their event reminders and reminders with `alarm` in the push's data and
// asks for the notification extension (base44/shared/push.ts). The extension
// (GenCareNotify) runs for that push even when GenCare was swiped away, and
// rings it right then as an AlarmKit alarm: full screen, through silent mode
// and Focus, like the Clock app. The push stays in Notification Center,
// quietly, as the record of it. If AlarmKit isn't there (older than iOS 26)
// or says no, the push shows the usual way, sound and all.
//
// This file is compiled into BOTH the app and the extension: the extension
// books the alarm, and the alarm's buttons run in the app (AlarmKit wakes it
// for them, in the background). GENCARE_EXTENSION is set for the extension,
// where the app-only parts (the sign-in, opening a page) are left out.
//
// The buttons:
//   event    "Got it"              stops it
//   record   "Got it" + "Record"   Record opens the app on the visit's Record page
//   reminder "Stop" + "Done"       Done marks that reminder done for that time
//                                  (functions/claimItem action "done"), with
//                                  the app closed. Stop only stops the ring
//                                  (it's also what a swipe or the side button
//                                  does), so the reminder still comes back.
//
// Read it out loud (User.alarm_speak, Nov 30 2026): the push carries speak and
// the words (say). iOS won't let anything talk once the app is closed, but an
// alarm can play a sound file, so the extension renders the words in the
// phone's own voice into a sound file (a few readings with pauses, under 30
// seconds) and the alarm plays that (the same trick as ADHDone, which renders
// in the app). If the voice can't be rendered in time, it rings as usual.

enum GenCareAlarm {
    /// The `alarm` part of a push's data (OneSignal puts the data in custom.a).
    static func payload(from userInfo: [AnyHashable: Any]) -> [String: Any]? {
        var data: [String: Any] = [:]
        if let custom = userInfo["custom"] as? [String: Any], let a = custom["a"] as? [String: Any] {
            data = a
        } else if let a = userInfo["a"] as? [String: Any] {
            data = a
        }
        if let alarm = data["alarm"] as? [String: Any] { return alarm }
        if let text = data["alarm"] as? String, let raw = text.data(using: .utf8),
           let obj = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] { return obj }
        return nil
    }

    static func text(_ value: Any?) -> String {
        if let s = value as? String { return s }
        if let n = value as? NSNumber { return n.stringValue }
        return ""
    }

    /// Reached the phone too late to ring (it was off when it was due): the
    /// push shows as a plain notification instead.
    static func tooLate(_ alarm: [String: Any], now: Date = Date()) -> Bool {
        let at = (alarm["at"] as? NSNumber)?.doubleValue ?? Double(text(alarm["at"])) ?? 0
        guard at > 0 else { return false }
        return now.timeIntervalSince1970 * 1000 - at > 15 * 60 * 1000
    }

    /// The same alarm id for the same reminder at the same time, so a push that
    /// arrives twice rings once. FNV-1a, folded into a UUID (as ADHDone does).
    static func uuid(for key: String) -> UUID {
        func fnv(_ s: String, seed: UInt64) -> UInt64 {
            var h = seed
            for b in s.utf8 {
                h ^= UInt64(b)
                h = h &* 0x100000001b3
            }
            return h
        }
        let a = fnv(key, seed: 0xcbf29ce484222325)
        let b = fnv(key, seed: 0x84222325cbf29ce4)
        var bytes = [UInt8](repeating: 0, count: 16)
        for i in 0..<8 {
            bytes[i] = UInt8((a >> (8 * UInt64(i))) & 0xff)
            bytes[8 + i] = UInt8((b >> (8 * UInt64(i))) & 0xff)
        }
        bytes[6] = (bytes[6] & 0x0f) | 0x40
        bytes[8] = (bytes[8] & 0x3f) | 0x80
        return UUID(uuid: (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                           bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]))
    }

    /// Rings it now. True when AlarmKit took it (then the push stays quiet).
    static func ring(_ alarm: [String: Any]) async -> Bool {
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            return await ringWithAlarmKit(alarm)
        }
        #endif
        return false
    }

    #if canImport(AlarmKit)
    @available(iOS 26.0, *)
    private static func ringWithAlarmKit(_ a: [String: Any]) async -> Bool {
        let kind = text(a["kind"])
        let title = text(a["title"]).isEmpty ? "GenCare" : text(a["title"])
        let key = text(a["key"]).isEmpty ? UUID().uuidString : text(a["key"])
        let id = uuid(for: key)
        let reminderId = text(a["reminderId"])
        let screen = text(a["screen"])
        let label = LocalizedStringResource(stringLiteral: String(title.prefix(120)))

        var presentation: AlarmPresentation
        var secondaryIntent: (any LiveActivityIntent)?
        if kind == "reminder", !reminderId.isEmpty {
            let stop = AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill")
            let done = AlarmButton(text: "Done", textColor: .white, systemImageName: "checkmark")
            presentation = AlarmPresentation(alert: AlarmPresentation.Alert(title: label, stopButton: stop, secondaryButton: done, secondaryButtonBehavior: .custom))
            secondaryIntent = GenCareAlarmDoneIntent(alarmID: id.uuidString, reminderId: reminderId, day: text(a["day"]), time: text(a["time"]), title: title)
        } else if kind == "record", screen.hasPrefix("/") {
            let stop = AlarmButton(text: "Got it", textColor: .white, systemImageName: "checkmark")
            let record = AlarmButton(text: "Record", textColor: .white, systemImageName: "mic.fill")
            presentation = AlarmPresentation(alert: AlarmPresentation.Alert(title: label, stopButton: stop, secondaryButton: record, secondaryButtonBehavior: .custom))
            secondaryIntent = GenCareAlarmOpenIntent(alarmID: id.uuidString, path: screen)
        } else {
            let stop = AlarmButton(text: "Got it", textColor: .white, systemImageName: "checkmark")
            presentation = AlarmPresentation(alert: AlarmPresentation.Alert(title: label, stopButton: stop))
        }
        // Read it out loud: the words in the phone's voice, or the usual ring.
        var sound: AlertConfiguration.AlertSound = .default
        if a["speak"] as? Bool == true || text(a["speak"]) == "1" || text(a["speak"]) == "true" {
            let words = text(a["say"]).isEmpty ? title : text(a["say"])
            if let file = await GenCareVoice.render(words) { sound = .named(file) }
        }
        // GenCare's green.
        let tint = Color(red: 0.30, green: 0.61, blue: 0.45)
        let attributes = AlarmAttributes<GenCareAlarmMetadata>(presentation: presentation,
                                                               metadata: GenCareAlarmMetadata(kind: kind, key: key),
                                                               tintColor: tint)
        let config = AlarmManager.AlarmConfiguration<GenCareAlarmMetadata>(
            countdownDuration: nil,
            schedule: .fixed(Date().addingTimeInterval(1)),
            attributes: attributes,
            stopIntent: nil,
            secondaryIntent: secondaryIntent,
            sound: sound)
        do {
            // No authorizationState check first: inside the extension it can say
            // "not determined" even when alarms are allowed, so the booking
            // itself is the test (it throws when they aren't).
            _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
            return true
        } catch {
            NSLog("[GenCareAlarm] AlarmKit said no for \(key): \(error)")
            return false
        }
    }
    #endif
}

#if canImport(AlarmKit)
/// The phone's own voice rendered to a sound file for an alarm to play (iOS
/// won't let an extension or a closed app talk, but it plays a file). Kept in
/// Library/Sounds, the folder an alarm's named sound is looked up in.
@available(iOS 26.0, *)
enum GenCareVoice {
    /// iOS cuts an alarm or notification sound off at 30 seconds.
    static let maxSeconds: Double = 28
    static let gapSeconds: Double = 2.5

    static var folder: URL {
        let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        let url = library.appendingPathComponent("Sounds", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    /// Plain words for the voice: emoji and symbols would be read out by name.
    static func clean(_ s: String) -> String {
        var t = s.unicodeScalars.filter { !($0.properties.isEmojiPresentation || ($0.properties.isEmoji && $0.value > 0x2000)) }
            .map { String($0) }.joined()
        for (from, to) in [("\u{2014}", ", "), ("\u{2013}", ", "), ("\u{00B7}", ", "), ("\"", "")] { t = t.replacingOccurrences(of: from, with: to) }
        return t.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    /// The file name for these words (the same words give the same file), or
    /// nil when the voice couldn't be rendered in time.
    static func render(_ raw: String) async -> String? {
        let words = clean(raw)
        guard !words.isEmpty else { return nil }
        let name = "speak_\(GenCareAlarm.uuid(for: words).uuidString.prefix(16)).caf"
        let dest = folder.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: dest.path) { return name }
        tidy()
        // The voice takes memory; an extension that runs out is stopped, and
        // then the alarm wouldn't ring at all. Not enough room: ring instead.
        if os_proc_available_memory() < 14 * 1024 * 1024 { return nil }
        let tmp = folder.appendingPathComponent("tmp_\(name)")
        try? FileManager.default.removeItem(at: tmp)
        let ok = await Renderer().write(words, to: tmp, timeout: 8)
        defer { try? FileManager.default.removeItem(at: tmp) }
        guard ok else { return nil }
        return repeatInto(source: tmp, dest: dest) ? name : nil
    }

    /// The reading, then a pause, again and again while it fits, as plain
    /// 16-bit PCM (what alarm and notification sounds want).
    private static func repeatInto(source: URL, dest: URL) -> Bool {
        do {
            let input = try AVAudioFile(forReading: source)
            let format = input.processingFormat
            let frames = AVAudioFrameCount(min(input.length, AVAudioFramePosition(format.sampleRate * maxSeconds)))
            guard frames > 0, let speech = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return false }
            try input.read(into: speech, frameCount: frames)
            let gapFrames = AVAudioFrameCount(format.sampleRate * gapSeconds)
            guard let gap = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: gapFrames) else { return false }
            gap.frameLength = gapFrames // a new buffer is silent
            let settings: [String: Any] = [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVSampleRateKey: format.sampleRate,
                AVNumberOfChannelsKey: format.channelCount,
                AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false,
                AVLinearPCMIsNonInterleaved: false
            ]
            try? FileManager.default.removeItem(at: dest)
            let output = try AVAudioFile(forWriting: dest, settings: settings, commonFormat: format.commonFormat, interleaved: format.isInterleaved)
            let limit = AVAudioFramePosition(format.sampleRate * maxSeconds)
            var written: AVAudioFramePosition = 0
            repeat {
                try output.write(from: speech)
                written += AVAudioFramePosition(speech.frameLength)
                if written + AVAudioFramePosition(gapFrames + speech.frameLength) > limit { break }
                try output.write(from: gap)
                written += AVAudioFramePosition(gapFrames)
            } while true
            return true
        } catch {
            try? FileManager.default.removeItem(at: dest)
            return false
        }
    }

    /// Readings from more than two days ago aren't needed again.
    private static func tidy() {
        let fm = FileManager.default
        guard let files = try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let old = Date().addingTimeInterval(-2 * 86400)
        for f in files where f.lastPathComponent.hasPrefix("speak_") || f.lastPathComponent.hasPrefix("tmp_") {
            let when = (try? f.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
            if when < old { try? fm.removeItem(at: f) }
        }
    }

    /// One reading written to a file as the voice makes it.
    private final class Renderer: @unchecked Sendable {
        private let synth = AVSpeechSynthesizer()
        private var file: AVAudioFile?
        private var resumed = false
        private let lock = NSLock()
        private var isOver: Bool {
            lock.lock()
            defer { lock.unlock() }
            return resumed
        }

        func write(_ words: String, to url: URL, timeout: TimeInterval) async -> Bool {
            await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
                // Once: the voice's last buffer, a failure, or running out of time.
                let finish: @Sendable (Bool) -> Void = { [self] ok in
                    self.lock.lock()
                    defer { self.lock.unlock() }
                    if self.resumed { return }
                    self.resumed = true
                    self.file = nil
                    done.resume(returning: ok)
                }
                let u = AVSpeechUtterance(string: words)
                u.rate = AVSpeechUtteranceDefaultSpeechRate * 0.92
                u.volume = 1
                u.voice = AVSpeechSynthesisVoice(language: AVSpeechSynthesisVoice.currentLanguageCode())
                DispatchQueue.main.async {
                    self.synth.write(u) { buffer in
                        if self.isOver { return }
                        guard let pcm = buffer as? AVAudioPCMBuffer else { finish(false); return }
                        if pcm.frameLength == 0 { finish(self.file != nil); return } // the last, empty one
                        do {
                            if self.file == nil {
                                self.file = try AVAudioFile(forWriting: url, settings: pcm.format.settings,
                                                            commonFormat: pcm.format.commonFormat, interleaved: pcm.format.isInterleaved)
                            }
                            try self.file?.write(from: pcm)
                        } catch {
                            finish(false)
                        }
                    }
                }
                DispatchQueue.global().asyncAfter(deadline: .now() + timeout) {
                    if !self.isOver { DispatchQueue.main.async { self.synth.stopSpeaking(at: .immediate) } }
                    finish(false)
                }
            }
        }
    }
}

/// What the alarm carries (AlarmKit needs a type for it; nothing reads it yet).
@available(iOS 26.0, *)
struct GenCareAlarmMetadata: AlarmMetadata {
    var kind: String
    var key: String
}

/// Done on a reminder's alarm: stops it and marks that reminder done for
/// that time, as the person, without opening the app.
@available(iOS 26.0, *)
struct GenCareAlarmDoneIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Mark the reminder done"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Alarm") var alarmID: String
    @Parameter(title: "Reminder") var reminderId: String
    @Parameter(title: "Day") var day: String
    @Parameter(title: "Time") var time: String
    @Parameter(title: "Title") var reminderTitle: String

    init() {
        alarmID = ""
        reminderId = ""
        day = ""
        time = ""
        reminderTitle = ""
    }

    init(alarmID: String, reminderId: String, day: String, time: String, title: String) {
        self.alarmID = alarmID
        self.reminderId = reminderId
        self.day = day
        self.time = time
        self.reminderTitle = title
    }

    func perform() async throws -> some IntentResult {
        if let id = UUID(uuidString: alarmID) { try? AlarmManager.shared.stop(id: id) }
        #if !GENCARE_EXTENSION
        await AlarmDone.markDone(reminderId: reminderId, day: day, time: time, title: reminderTitle)
        #endif
        return .result()
    }
}

/// Record on an appointment's alarm: stops it and opens the app on that
/// visit's Record page.
@available(iOS 26.0, *)
struct GenCareAlarmOpenIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Open in GenCare"
    static var isDiscoverable: Bool = false
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Alarm") var alarmID: String
    @Parameter(title: "Page") var path: String

    init() {
        alarmID = ""
        path = ""
    }

    init(alarmID: String, path: String) {
        self.alarmID = alarmID
        self.path = path
    }

    func perform() async throws -> some IntentResult {
        if let id = UUID(uuidString: alarmID) { try? AlarmManager.shared.stop(id: id) }
        #if !GENCARE_EXTENSION
        await MainActor.run { AlarmDone.open(path) }
        #endif
        return .result()
    }
}
#endif
