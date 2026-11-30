import Foundation
import UIKit
import Capacitor
#if canImport(AlarmKit)
import AlarmKit
#endif

/// AlarmBridge — the web app's side of full-screen alarms (src/lib/alarms.js).
/// Same methods as the Android AlarmBridge:
///   status()            -> { available, allowed, fullScreen, os }
///                          allowed: authorized | denied | notDetermined | unavailable
///   requestPermission() -> { allowed }   Apple's "schedule alarms" question, once
///   openSettings()      the iPhone's Settings page for GenCare
/// The ringing itself is GenCareAlarm.swift, from the GenCareNotify extension.
@objc(AlarmBridge)
public class AlarmBridge: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AlarmBridge"
    public let jsName = "AlarmBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise)
    ]

    @objc func status(_ call: CAPPluginCall) {
        let os = UIDevice.current.systemVersion
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            let allowed: String
            switch AlarmManager.shared.authorizationState {
            case .authorized: allowed = "authorized"
            case .denied: allowed = "denied"
            case .notDetermined: allowed = "notDetermined"
            @unknown default: allowed = "notDetermined"
            }
            call.resolve(["available": true, "allowed": allowed, "fullScreen": true, "os": os])
            return
        }
        #endif
        call.resolve(["available": false, "allowed": "unavailable", "fullScreen": false, "os": os])
    }

    @objc func requestPermission(_ call: CAPPluginCall) {
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            Task {
                let state = try? await AlarmManager.shared.requestAuthorization()
                call.resolve(["allowed": state == .authorized])
            }
            return
        }
        #endif
        call.resolve(["allowed": false])
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }
}
