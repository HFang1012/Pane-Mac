import AppKit
import CoreAudio
import Foundation

/// One app the user would recognise, with every process it plays sound from.
struct AudioApp: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    var path: String?
    var processes: [AudioObjectID] = []
    var isPlaying = false
    /// Devices it is recording from right now.
    var inputs: [Input] = []

    struct Input: Hashable, Sendable {
        let uid: String
        let name: String
    }

    /// It records from the cable, so it is the call this board feeds.
    func hears(_ cable: AudioDevice?) -> Bool { cable != nil && inputs.contains { $0.uid == cable?.uid } }

    var isDiscord: Bool { id.localizedCaseInsensitiveContains("discord") }

    var isCallApp: Bool {
        ["discord", "zoom", "teams", "facetime", "slack", "skype", "telegram", "whatsapp", "vesktop"]
            .contains { id.localizedCaseInsensitiveContains($0) }
    }

    /// Discord first, then by name. Who is playing is ignored, so rows never jump around.
    static func inListOrder(_ lhs: AudioApp, _ rhs: AudioApp) -> Bool {
        if lhs.isDiscord != rhs.isDiscord { return lhs.isDiscord }
        let order = lhs.name.localizedCaseInsensitiveCompare(rhs.name)
        return order == .orderedSame ? lhs.id < rhs.id : order == .orderedAscending
    }
}

/// Finds the apps that have audio open.
///
/// Discord, Chrome and similar apps play from helper processes with IDs of their own. Those are
/// folded into the app that owns them, or switching on "Discord" would miss its sound.
final class AppScanner: @unchecked Sendable {
    private struct Owner {
        let id: String
        let name: String
        let path: String?
        let isRegular: Bool
    }

    /// Looking up an owner is slow, and a process never changes hands.
    private var owners: [String: Owner] = [:]

    func scan() -> (apps: [AudioApp], processes: Set<AudioObjectID>) {
        let processes = HAL.objects(HAL.system, kAudioHardwarePropertyProcessObjectList)
        var apps: [String: AudioApp] = [:]
        var seen: Set<String> = []

        for process in processes {
            guard
                let pid: pid_t = HAL.number(process, kAudioProcessPropertyPID),
                pid > 0, pid != ProcessInfo.processInfo.processIdentifier
            else { continue }
            let key = "\(pid):\(process)"
            seen.insert(key)
            guard let owner = owners[key] ?? Self.owner(of: pid, process: process) else { continue }
            owners[key] = owner

            let isPlaying = HAL.flag(process, kAudioProcessPropertyIsRunningOutput)
            // Pane, and the soundboard Cue came from, hold the cable open too and would look like a call.
            // Background services only matter while they make a sound.
            guard owner.id != Self.own, !owner.id.hasPrefix("com.microsoundboard."), owner.isRegular || isPlaying
            else { continue }

            var app = apps[owner.id] ?? AudioApp(id: owner.id, name: owner.name, path: owner.path)
            app.processes.append(process)
            app.isPlaying = app.isPlaying || isPlaying
            if HAL.flag(process, kAudioProcessPropertyIsRunningInput) {
                app.inputs += HAL.objects(process, kAudioProcessPropertyDevices, kAudioObjectPropertyScopeInput)
                    .compactMap { device in
                        guard let uid = HAL.string(device, kAudioDevicePropertyDeviceUID) else { return nil }
                        return AudioApp.Input(uid: uid, name: HAL.string(device, kAudioObjectPropertyName) ?? uid)
                    }
            }
            apps[owner.id] = app
        }
        owners = owners.filter { seen.contains($0.key) }

        let list = apps.values.map { app in
            var app = app
            app.processes.sort()
            app.inputs = Set(app.inputs).sorted { $0.uid < $1.uid }
            return app
        }
        return (list.sorted(by: AudioApp.inListOrder), Set(processes))
    }

    /// The app this helper works for: Pane.
    private static let own = owner(of: getpid(), process: AudioObjectID(kAudioObjectUnknown))?.id

    private static func owner(of pid: pid_t, process: AudioObjectID) -> Owner? {
        let responsible = responsibility.map { $0(pid) } ?? pid
        if let app = NSRunningApplication(processIdentifier: responsible > 0 ? responsible : pid)
            ?? NSRunningApplication(processIdentifier: pid), let id = app.bundleIdentifier {
            return Owner(
                id: id, name: app.localizedName ?? id, path: app.bundleURL?.path,
                isRegular: app.activationPolicy == .regular
            )
        }
        var buffer = [UInt8](repeating: 0, count: 4096)
        let length = Int(proc_pidpath(pid, &buffer, UInt32(buffer.count)))
        let path = String(decoding: buffer.prefix(max(length, 0)), as: UTF8.self)
        if let end = path.range(of: ".app/") {
            let bundlePath = path[..<end.lowerBound] + ".app"
            if let id = Bundle(path: String(bundlePath))?.bundleIdentifier {
                let name = URL(fileURLWithPath: String(bundlePath)).deletingPathExtension().lastPathComponent
                return Owner(id: id, name: name, path: String(bundlePath), isRegular: false)
            }
        }
        let id = HAL.string(process, kAudioProcessPropertyBundleID) ?? ""
        let executable = (path as NSString).lastPathComponent
        guard !id.isEmpty || !executable.isEmpty else { return nil }
        return Owner(
            id: id.isEmpty ? "exe:\(executable)" : id, name: executable.isEmpty ? id : executable,
            path: nil, isRegular: false
        )
    }

    /// The process macOS holds responsible for another: Discord for its helpers, or a game launcher
    /// for the Java runtime it starts.
    private static let responsibility: (@convention(c) (pid_t) -> pid_t)? = {
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid")
        else { return nil }
        return unsafeBitCast(symbol, to: (@convention(c) (pid_t) -> pid_t).self)
    }()
}
