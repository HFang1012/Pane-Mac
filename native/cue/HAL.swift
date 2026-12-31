import CoreAudio
import Foundation

/// Small typed wrapper around Core Audio's property calls.
enum HAL {
    static let system = AudioObjectID(kAudioObjectSystemObject)

    static func address(
        _ selector: AudioObjectPropertySelector,
        _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal,
        _ element: AudioObjectPropertyElement = kAudioObjectPropertyElementMain
    ) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: element)
    }

    static func number<T: Numeric & BitwiseCopyable>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> T? {
        var address = address(selector)
        var value: T = 0
        var size = UInt32(MemoryLayout<T>.size)
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr else { return nil }
        return value
    }

    static func flag(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> Bool {
        (number(object, selector) as UInt32?).map { $0 != 0 } ?? false
    }

    static func string(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
        var address = address(selector)
        var value: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr else { return nil }
        return value?.takeRetainedValue() as String?
    }

    static func objects(
        _ object: AudioObjectID,
        _ selector: AudioObjectPropertySelector,
        _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal
    ) -> [AudioObjectID] {
        var address = address(selector, scope)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(object, &address, 0, nil, &size) == noErr, size > 0 else { return [] }
        var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &ids) == noErr else { return [] }
        // The list can shrink between the two calls, so drop the unused tail.
        return Array(ids.prefix(Int(size) / MemoryLayout<AudioObjectID>.size))
    }

    static func listen(
        _ object: AudioObjectID, _ selector: AudioObjectPropertySelector,
        _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal, _ handler: @escaping @Sendable () -> Void
    ) {
        var address = address(selector, scope)
        AudioObjectAddPropertyListenerBlock(object, &address, .main) { _, _ in handler() }
    }

    static func channels(_ device: AudioDeviceID, _ scope: AudioObjectPropertyScope) -> Int {
        var address = address(kAudioDevicePropertyStreamConfiguration, scope)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(device, &address, 0, nil, &size) == noErr, size > 0 else { return 0 }
        let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { raw.deallocate() }
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, raw) == noErr else { return 0 }
        return UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self))
            .reduce(0) { $0 + Int($1.mNumberChannels) }
    }

    static func sampleRate(_ device: AudioDeviceID) -> Double {
        number(device, kAudioDevicePropertyNominalSampleRate) ?? 0
    }

    /// BlackHole keeps its own volume and is often left muted by a fresh install, which silences
    /// the call while everything in this app looks right.
    static func openFully(_ device: AudioDeviceID) {
        let scope = kAudioDevicePropertyScopeOutput
        for element in 0...UInt32(max(channels(device, scope), 0)) {
            var unmuted: UInt32 = 0
            var mute = address(kAudioDevicePropertyMute, scope, element)
            set(device, &mute, &unmuted)
            var full: Float32 = 1
            var volume = address(kAudioDevicePropertyVolumeScalar, scope, element)
            set(device, &volume, &full)
        }
    }

    private static func set<T: BitwiseCopyable>(_ device: AudioDeviceID, _ address: inout AudioObjectPropertyAddress, _ value: inout T) {
        var settable = DarwinBoolean(false)
        guard
            AudioObjectHasProperty(device, &address),
            AudioObjectIsPropertySettable(device, &address, &settable) == noErr, settable.boolValue
        else { return }
        AudioObjectSetPropertyData(device, &address, 0, nil, UInt32(MemoryLayout<T>.size), &value)
    }
}

struct AudioDevice: Identifiable, Hashable, Sendable {
    var id: String { uid }
    let deviceID: AudioDeviceID
    let uid: String
    let name: String
    let hasInput: Bool
    let hasOutput: Bool

    /// Pane's own cable (native/cable), or BlackHole for anyone who has it already.
    var isOurs: Bool { uid == "com.pane.cable" }
    var isCable: Bool { isOurs || name.localizedCaseInsensitiveContains("BlackHole") }

    static func all() -> [AudioDevice] {
        HAL.objects(HAL.system, kAudioHardwarePropertyDevices).compactMap { id in
            guard
                let name = HAL.string(id, kAudioObjectPropertyName),
                let uid = HAL.string(id, kAudioDevicePropertyDeviceUID),
                // Private devices made by this app's captures and by Core Audio itself.
                !uid.hasPrefix(AppCapture.uidPrefix), !uid.hasPrefix("CADefaultDeviceAggregate")
            else { return nil }
            return AudioDevice(
                deviceID: id, uid: uid, name: name,
                hasInput: HAL.channels(id, kAudioDevicePropertyScopeInput) > 0,
                hasOutput: HAL.channels(id, kAudioDevicePropertyScopeOutput) > 0
            )
        }
        .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    static func defaultUID(_ selector: AudioObjectPropertySelector) -> String? {
        guard let id: AudioDeviceID = HAL.number(HAL.system, selector), id != 0 else { return nil }
        return HAL.string(id, kAudioDevicePropertyDeviceUID)
    }
}
