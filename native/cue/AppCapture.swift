import AppKit
import CoreAudio
import Foundation

/// Copies what one app plays, without muting it: Discord, Spotify or a game.
///
/// macOS exposes this as a "process tap", which can only be recorded through a private aggregate
/// device built around it.
final class AppCapture: @unchecked Sendable {
    static let uidPrefix = "Pane-Cue-"

    let processes: [AudioObjectID]
    let input: InputUnit
    private let source: Tap

    init(processes: [AudioObjectID], strip: Strip) throws {
        self.processes = processes
        source = try Tap(processes: processes)
        input = try InputUnit(device: source.device, strip: strip)
    }

    private final class Tap {
        private var tap = AudioObjectID(kAudioObjectUnknown)
        private(set) var device = AudioDeviceID(kAudioObjectUnknown)

        init(processes: [AudioObjectID]) throws {
            let description = CATapDescription(stereoMixdownOfProcesses: processes)
            description.name = "Pane Cue"
            description.isPrivate = true
            description.muteBehavior = .unmuted
            try HALUnit.check("capture", AudioHardwareCreateProcessTap(description, &tap))
            guard let uid = HAL.string(tap, kAudioTapPropertyUID) else {
                throw AudioFailure(step: "identify", status: kAudioHardwareBadObjectError)
            }
            // The tap is the only member. Adding the headphones would tie it to their sample rate.
            let aggregate: [String: Any] = [
                kAudioAggregateDeviceNameKey: "Pane Cue",
                kAudioAggregateDeviceUIDKey: AppCapture.uidPrefix + UUID().uuidString,
                kAudioAggregateDeviceIsPrivateKey: 1,
                kAudioAggregateDeviceTapListKey: [
                    [kAudioSubTapUIDKey: uid, kAudioSubTapDriftCompensationKey: 1]
                ]
            ]
            try HALUnit.check("combine", AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &device))
        }

        deinit {
            if device != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(device) }
            if tap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tap) }
        }
    }
}
