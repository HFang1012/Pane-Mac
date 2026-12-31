import AudioToolbox
import CoreAudio
import Foundation

struct AudioFailure: LocalizedError, Equatable {
    let step: String
    let status: OSStatus

    var errorDescription: String? { "The device didn’t open (\(step), error \(status))." }
}

/// Everything inside the app is mixed at one rate, as interleaved stereo floats.
enum Mix {
    static let rate: Double = 48_000

    static func format(rate: Double = Mix.rate, channels: Int = 2) -> AudioStreamBasicDescription {
        AudioStreamBasicDescription(
            mSampleRate: rate,
            mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
            mBytesPerPacket: UInt32(4 * channels), mFramesPerPacket: 1, mBytesPerFrame: UInt32(4 * channels),
            mChannelsPerFrame: UInt32(channels), mBitsPerChannel: 32, mReserved: 0
        )
    }
}

/// One audio unit bound to one device, for input or for output.
///
/// This C interface is used in place of `AVAudioEngine` on purpose. The engine reports problems by
/// raising Objective-C exceptions, which Swift cannot catch. One raised inside a button click left
/// the whole window unable to respond. Here every call returns a status instead.
final class HALUnit {
    let raw: AudioUnit
    private var isPrepared = false
    private var isStarted = false

    init(device: AudioDeviceID, isInput: Bool) throws {
        var description = AudioComponentDescription(
            componentType: kAudioUnitType_Output, componentSubType: kAudioUnitSubType_HALOutput,
            componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0
        )
        guard let component = AudioComponentFindNext(nil, &description) else {
            throw AudioFailure(step: "find", status: kAudioUnitErr_NoConnection)
        }
        var made: AudioUnit?
        let status = AudioComponentInstanceNew(component, &made)
        guard status == noErr, let made else { throw AudioFailure(step: "create", status: status) }
        raw = made
        if isInput {
            try set("enable input", kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Input, 1, UInt32(1))
            try set("disable output", kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Output, 0, UInt32(0))
        }
        try set("select", kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, device)
        try set("buffer", kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0, UInt32(Self.maxFrames))
    }

    static let maxFrames = 8192

    func set<T: BitwiseCopyable>(
        _ step: String, _ property: AudioUnitPropertyID, _ scope: AudioUnitScope, _ bus: AudioUnitElement, _ value: T
    ) throws {
        var value = value
        try Self.check(step, AudioUnitSetProperty(raw, property, scope, bus, &value, UInt32(MemoryLayout<T>.size)))
    }

    func hardwareFormat() throws -> AudioStreamBasicDescription {
        var format = AudioStreamBasicDescription()
        var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        try Self.check("read format", AudioUnitGetProperty(
            raw, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 1, &format, &size
        ))
        return format
    }

    /// Does the slow part of starting ahead of time.
    func prepare() throws {
        guard !isPrepared else { return }
        try Self.check("prepare", AudioUnitInitialize(raw))
        isPrepared = true
    }

    func start() throws {
        guard !isStarted else { return }
        try prepare()
        try Self.check("start", AudioOutputUnitStart(raw))
        isStarted = true
    }

    /// Returns once the audio thread is out of the callback.
    func stop() {
        if isStarted { AudioOutputUnitStop(raw) }
        isStarted = false
    }

    deinit {
        stop()
        if isPrepared { AudioUnitUninitialize(raw) }
        AudioComponentInstanceDispose(raw)
    }

    static func check(_ step: String, _ status: OSStatus) throws {
        if status != noErr { throw AudioFailure(step: step, status: status) }
    }
}
