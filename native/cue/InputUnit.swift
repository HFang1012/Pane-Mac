import AudioToolbox
import CoreAudio
import Foundation
import Synchronization

/// Records one device (a microphone, or the private device behind an app capture) and leaves it in
/// `ring` at the mixing rate.
final class InputUnit: @unchecked Sendable {
    let device: AudioDeviceID
    let ring = StereoRing()

    private let strip: Strip
    private let gate: NoiseGate?
    private let unit: HALUnit
    private let channels: Int
    private let rate: Double
    private let resampler: Resampler?
    private let recorded: UnsafeMutablePointer<Float>
    private let stereo: UnsafeMutablePointer<Float>
    private let callbackCount = Atomic<Int>(0)

    init(device: AudioDeviceID, strip: Strip, gate: NoiseGate? = nil) throws {
        self.device = device
        self.strip = strip
        self.gate = gate
        unit = try HALUnit(device: device, isInput: true)
        let hardware = try unit.hardwareFormat()
        channels = max(1, Int(hardware.mChannelsPerFrame))
        rate = hardware.mSampleRate > 0 ? hardware.mSampleRate : Mix.rate
        // A device's input can only be read at the device's own rate, so convert afterwards.
        try unit.set(
            "format", kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 1, Mix.format(rate: rate, channels: channels)
        )
        resampler = rate == Mix.rate ? nil : try Resampler(from: rate)
        recorded = .allocate(capacity: HALUnit.maxFrames * channels)
        stereo = .allocate(capacity: HALUnit.maxFrames * 2)

        try unit.set(
            "callback", kAudioOutputUnitProperty_SetInputCallback, kAudioUnitScope_Global, 0,
            AURenderCallbackStruct(
                inputProc: { context, flags, time, bus, frames, _ in
                    Unmanaged<InputUnit>.fromOpaque(context).takeUnretainedValue()
                        .record(flags: flags, time: time, bus: bus, frames: frames)
                },
                inputProcRefCon: Unmanaged.passUnretained(self).toOpaque()
            )
        )
        try unit.start()
    }

    deinit {
        unit.stop()
        strip.level = 0
        recorded.deallocate()
        stereo.deallocate()
    }

    /// Grows while audio arrives. If it stops, the device went away without reporting an error.
    var callbacks: Int { callbackCount.load(ordering: .relaxed) }

    var hasChangedRate: Bool {
        let current = HAL.sampleRate(device)
        return current > 0 && current != rate
    }

    private func record(
        flags: UnsafeMutablePointer<AudioUnitRenderActionFlags>, time: UnsafePointer<AudioTimeStamp>,
        bus: UInt32, frames: UInt32
    ) -> OSStatus {
        let count = Int(frames)
        guard count > 0, count <= HALUnit.maxFrames else { return noErr }
        var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
            mNumberChannels: UInt32(channels), mDataByteSize: UInt32(count * channels * 4), mData: recorded
        ))
        let status = AudioUnitRender(unit.raw, flags, time, bus, frames, &list)
        guard status == noErr else { return status }
        callbackCount.wrappingAdd(1, ordering: .relaxed)

        let gain = strip.gain
        let right = channels > 1 ? 1 : 0
        var peak: Float = 0
        for frame in 0..<count {
            let l = recorded[frame * channels] * gain
            let r = recorded[frame * channels + right] * gain
            stereo[frame * 2] = l
            stereo[frame * 2 + 1] = r
            peak = max(peak, abs(l), abs(r))
        }
        if let gate { peak = gate.process(stereo, frames: count, peak: peak) }
        // Fall back smoothly instead of flickering with every buffer.
        strip.level = max(peak, strip.level * 0.85)

        if let resampler {
            resampler.convert(stereo, frames: count) { ring.write($0, frames: $1) }
        } else {
            ring.write(stereo, frames: count)
        }
        return noErr
    }
}

/// Turns the microphone down while nobody is talking.
final class NoiseGate: @unchecked Sendable {
    private let enabled = Atomic<Bool>(true)
    private var envelope: Float = 0
    private var gain: Float = 1

    var isOn: Bool {
        get { enabled.load(ordering: .relaxed) }
        set { enabled.store(newValue, ordering: .relaxed) }
    }

    /// Fully open from about −34 dB, so a normal speaking voice passes untouched. The change is
    /// spread across the buffer so it never clicks. Returns the new peak.
    fileprivate func process(_ stereo: UnsafeMutablePointer<Float>, frames: Int, peak: Float) -> Float {
        guard isOn else {
            gain = 1
            return peak
        }
        let open: Float = 0.02, closed: Float = 0.006, floor: Float = 0.06
        envelope += (peak - envelope) * (peak > envelope ? 0.45 : 0.08)
        let position = min(max((envelope - closed) / (open - closed), 0), 1)
        let target = floor + (1 - floor) * position * position
        let start = gain
        gain += (target - gain) * (target > gain ? 0.5 : 0.15)
        guard start < 0.999 || gain < 0.999 else { return peak }

        var newPeak: Float = 0
        for frame in 0..<frames {
            let amount = start + (gain - start) * Float(frame) / Float(frames)
            stereo[frame * 2] *= amount
            stereo[frame * 2 + 1] *= amount
            newPeak = max(newPeak, abs(stereo[frame * 2]), abs(stereo[frame * 2 + 1]))
        }
        return newPeak
    }
}

/// Converts stereo audio to the mixing rate, one buffer at a time.
private final class Resampler {
    private var converter: AudioConverterRef?
    private let output: UnsafeMutablePointer<Float>
    private let capacity: Int
    private static let drained: OSStatus = 1

    private struct Feed {
        var data: UnsafeMutableRawPointer
        var frames: UInt32
    }

    init(from rate: Double) throws {
        capacity = Int(Double(HALUnit.maxFrames) * max(Mix.rate / rate, 1)) + 256
        output = .allocate(capacity: capacity * 2)
        var source = Mix.format(rate: rate)
        var target = Mix.format()
        let status = AudioConverterNew(&source, &target, &converter)
        guard status == noErr else {
            output.deallocate()
            throw AudioFailure(step: "convert", status: status)
        }
    }

    deinit {
        if let converter { AudioConverterDispose(converter) }
        output.deallocate()
    }

    func convert(_ input: UnsafeMutablePointer<Float>, frames: Int, write: (UnsafePointer<Float>, Int) -> Void) {
        guard let converter else { return }
        var feed = Feed(data: UnsafeMutableRawPointer(input), frames: UInt32(frames))
        var produced = UInt32(capacity)
        var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
            mNumberChannels: 2, mDataByteSize: UInt32(capacity * 8), mData: output
        ))
        // Hands over the buffer once, then reports "drained" so the converter keeps its state for
        // the next one rather than treating this as the end of the stream.
        let status = AudioConverterFillComplexBuffer(converter, { _, packets, buffers, _, context in
            let feed = context!.assumingMemoryBound(to: Feed.self)
            guard feed.pointee.frames > 0 else {
                packets.pointee = 0
                return Resampler.drained
            }
            buffers.pointee.mBuffers = AudioBuffer(
                mNumberChannels: 2, mDataByteSize: feed.pointee.frames * 8, mData: feed.pointee.data
            )
            packets.pointee = feed.pointee.frames
            feed.pointee.frames = 0
            return noErr
        }, &feed, &produced, &list, nil)
        guard status == noErr || status == Self.drained, produced > 0 else { return }
        write(output, Int(produced))
    }
}
