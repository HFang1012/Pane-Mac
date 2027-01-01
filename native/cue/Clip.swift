import AudioToolbox
import Foundation
import os
import Synchronization

/// A sound file decoded to the mixing rate. Decoding runs in the background far faster than
/// playback, so a long song starts at once, and any part of it can be jumped to.
final class Clip: @unchecked Sendable {
    let samples: UnsafeMutablePointer<Int16>
    private let expectedFrames: Int
    private let decodedFrames = Atomic<Int>(0)
    private let isDecoded = Atomic<Bool>(false)

    init(url: URL) throws {
        var opened: ExtAudioFileRef?
        try HALUnit.check("open file", ExtAudioFileOpenURL(url as CFURL, &opened))
        guard let file = opened else { throw AudioFailure(step: "open file", status: kAudioFileUnspecifiedError) }
        do {
            var source = AudioStreamBasicDescription()
            var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
            try HALUnit.check("read file", ExtAudioFileGetProperty(file, kExtAudioFileProperty_FileDataFormat, &size, &source))
            var length: Int64 = 0
            size = UInt32(MemoryLayout<Int64>.size)
            try HALUnit.check("read length", ExtAudioFileGetProperty(file, kExtAudioFileProperty_FileLengthFrames, &size, &length))
            guard source.mSampleRate > 0, length > 0 else {
                throw AudioFailure(step: "empty file", status: kAudioFileUnspecifiedError)
            }
            var target = AudioStreamBasicDescription(
                mSampleRate: Mix.rate, mFormatID: kAudioFormatLinearPCM,
                mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
                mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4,
                mChannelsPerFrame: 2, mBitsPerChannel: 16, mReserved: 0
            )
            try HALUnit.check("decode", ExtAudioFileSetProperty(
                file, kExtAudioFileProperty_ClientDataFormat, UInt32(MemoryLayout<AudioStreamBasicDescription>.size), &target
            ))
            expectedFrames = Int(Double(length) * Mix.rate / source.mSampleRate)
        } catch {
            ExtAudioFileDispose(file)
            throw error
        }
        // The length of an MP3 is an estimate, so leave room. Untouched pages cost no memory.
        let capacity = expectedFrames + Int(Mix.rate) * 2
        samples = calloc(capacity * 2, MemoryLayout<Int16>.size)!.assumingMemoryBound(to: Int16.self)

        nonisolated(unsafe) let reader = file
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            decode(reader, capacity: capacity)
            ExtAudioFileDispose(reader)
        }
    }

    deinit { free(samples) }

    private func decode(_ file: ExtAudioFileRef, capacity: Int) {
        var position = 0
        while position < capacity {
            var frames = UInt32(min(16_384, capacity - position))
            var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
                mNumberChannels: 2, mDataByteSize: frames * 4, mData: samples + position * 2
            ))
            guard ExtAudioFileRead(file, &frames, &list) == noErr, frames > 0 else { break }
            position += Int(frames)
            decodedFrames.store(position, ordering: .releasing)
        }
        isDecoded.store(true, ordering: .releasing)
    }

    /// How long a file is, without decoding it.
    static func duration(of url: URL) -> TimeInterval? {
        var opened: AudioFileID?
        guard AudioFileOpenURL(url as CFURL, .readPermission, 0, &opened) == noErr, let file = opened else { return nil }
        defer { AudioFileClose(file) }
        var seconds: Float64 = 0
        var size = UInt32(MemoryLayout<Float64>.size)
        guard AudioFileGetProperty(file, kAudioFilePropertyEstimatedDuration, &size, &seconds) == noErr, seconds > 0 else { return nil }
        return seconds
    }

    /// Frames that can be played so far.
    var ready: Int { decodedFrames.load(ordering: .acquiring) }
    var isComplete: Bool { isDecoded.load(ordering: .acquiring) }
    var frames: Int { isComplete ? ready : max(expectedFrames, ready) }
    var duration: TimeInterval { Double(frames) / Mix.rate }
}

/// One press of a pad. The headphones and the call each run on their own clock, so each has its
/// own playhead.
final class Voice: @unchecked Sendable {
    let clip: Clip
    private let heads = [Playhead(), Playhead()]
    private let paused = Atomic<Bool>(false)

    /// What evens this sound out with the others, as it was when the pad was pressed.
    private let gain: Float

    init(clip: Clip, gain: Float = 1) {
        self.clip = clip
        self.gain = gain
    }

    var isPaused: Bool {
        get { paused.load(ordering: .relaxed) }
        set { paused.store(newValue, ordering: .relaxed) }
    }

    func position(on side: OutputSide) -> Int { heads[side.rawValue].position }

    func move(to frame: Int, on side: OutputSide) { heads[side.rawValue].request(frame) }

    func hasEnded(on side: OutputSide) -> Bool {
        clip.isComplete && position(on: side) >= clip.ready
    }

    /// Audio thread. Adds the next frames, fading over one buffer when paused or resumed so
    /// neither clicks.
    fileprivate func mix(into output: UnsafeMutablePointer<Float>, frames: Int, side: OutputSide) {
        let head = heads[side.rawValue]
        head.applyRequest()
        let target: Float = isPaused ? 0 : 1
        let start = head.fade
        guard start > 0 || target > 0 else { return }
        let position = head.frame.load(ordering: .relaxed)
        let count = min(frames, clip.ready - position)
        guard count > 0 else { return }
        let source = clip.samples + position * 2
        let step = (target - start) / Float(count)
        let scale = gain / 32_768
        for frame in 0..<count {
            let gain = (start + step * Float(frame)) * scale
            output[frame * 2] += Float(source[frame * 2]) * gain
            output[frame * 2 + 1] += Float(source[frame * 2 + 1]) * gain
        }
        head.fade = target
        head.frame.store(position + count, ordering: .releasing)
    }

    private final class Playhead: @unchecked Sendable {
        let frame = Atomic<Int>(0)
        private let requested = Atomic<Int>(-1)
        /// Only touched by the audio thread.
        var fade: Float = 1

        var position: Int {
            let pending = requested.load(ordering: .acquiring)
            return pending >= 0 ? pending : frame.load(ordering: .acquiring)
        }

        func request(_ target: Int) { requested.store(max(target, 0), ordering: .releasing) }

        func applyRequest() {
            let target = requested.load(ordering: .acquiring)
            guard target >= 0 else { return }
            frame.store(target, ordering: .releasing)
            _ = requested.compareExchange(expected: target, desired: -1, ordering: .acquiringAndReleasing)
        }
    }
}

enum OutputSide: Int, Sendable, CaseIterable {
    case headphones, call
}

/// Adds up everything one output plays: the pads, plus the microphone and apps on the call side.
///
/// It outlives the device it plays through, so swapping headphones never touches the sounds.
final class Mixer: @unchecked Sendable {
    let side: OutputSide
    /// Volume and level of the pads. The microphone and apps carry their own.
    let pads: Strip

    private struct Sources {
        var voices: [Voice] = []
        var inputs: [String: StereoRing] = [:]
        var rings: [StereoRing] = []
    }

    // Held for microseconds by the window, and for one buffer by the audio thread. An unfair lock
    // lends its waiter's priority, so the audio thread is never stuck behind slower work.
    private let sources = OSAllocatedUnfairLock(uncheckedState: Sources())
    private let scratch: UnsafeMutablePointer<Float>
    private var appliedGain: Float

    init(side: OutputSide, pads: Strip) {
        self.side = side
        self.pads = pads
        appliedGain = pads.gain
        scratch = .allocate(capacity: HALUnit.maxFrames * 2)
    }

    deinit { scratch.deallocate() }

    func setVoices(_ voices: [Voice]) {
        // The old list is returned so that it is freed here and not on the audio thread.
        _ = sources.withLockUnchecked { state in
            let old = state.voices
            state.voices = voices
            return old
        }
    }

    func setInput(_ ring: StereoRing?, for key: String) {
        _ = sources.withLockUnchecked { state in
            let old = (state.inputs[key], state.rings)
            state.inputs[key] = ring
            state.rings = Array(state.inputs.values)
            return old
        }
    }

    /// Rejoins long sounds where the other output has got to, after this one was away. A sound that
    /// only just started plays from its beginning, so headphones that are slow to wake miss nothing.
    func catchUp() {
        let other: OutputSide = side == .call ? .headphones : .call
        for voice in sources.withLockUnchecked({ $0.voices }) {
            let ahead = voice.position(on: other)
            if ahead > voice.position(on: side), ahead > Int(Mix.rate * 3) { voice.move(to: ahead, on: side) }
        }
    }

    /// Audio thread.
    func render(into output: UnsafeMutablePointer<Float>, frames: Int) {
        let count = frames * 2
        output.update(repeating: 0, count: count)
        guard frames <= HALUnit.maxFrames else { return }
        sources.withLockUnchecked { state in
            let target = pads.gain
            if state.voices.isEmpty {
                appliedGain = target
                pads.level *= 0.85
            } else {
                scratch.update(repeating: 0, count: count)
                for voice in state.voices { voice.mix(into: scratch, frames: frames, side: side) }
                let step = (target - appliedGain) / Float(frames)
                var peak: Float = 0
                for frame in 0..<frames {
                    let gain = appliedGain + step * Float(frame)
                    let left = scratch[frame * 2] * gain, right = scratch[frame * 2 + 1] * gain
                    output[frame * 2] = left
                    output[frame * 2 + 1] = right
                    peak = max(peak, abs(left), abs(right))
                }
                appliedGain = target
                pads.level = max(peak, pads.level * 0.85)
            }
            for ring in state.rings { ring.mix(into: output, frames: frames) }
        }
        // Several loud sources at once round off instead of crackling. Quiet audio is untouched.
        for index in 0..<count where abs(output[index]) > 0.85 {
            let over = (abs(output[index]) - 0.85) / 0.15
            output[index] = (output[index] < 0 ? -1 : 1) * (0.85 + 0.15 * (over / (1 + over)))
        }
    }
}

/// Plays one `Mixer` through one device.
final class OutputUnit: @unchecked Sendable {
    let device: AudioDeviceID
    private let mixer: Mixer
    private let unit: HALUnit
    private let rate: Double
    private let renderCount = Atomic<Int>(0)
    private(set) var isRunning = false

    init(device: AudioDeviceID, mixer: Mixer) throws {
        self.device = device
        self.mixer = mixer
        rate = HAL.sampleRate(device)
        unit = try HALUnit(device: device, isInput: false)
        // The unit converts from the mixing rate to whatever the device runs at.
        try unit.set("format", kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, Mix.format())
        try unit.set(
            "callback", kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0,
            AURenderCallbackStruct(
                inputProc: { context, _, _, _, frames, data in
                    guard let output = data?.pointee.mBuffers.mData else { return noErr }
                    let this = Unmanaged<OutputUnit>.fromOpaque(context).takeUnretainedValue()
                    this.renderCount.wrappingAdd(1, ordering: .relaxed)
                    this.mixer.render(into: output.assumingMemoryBound(to: Float.self), frames: Int(frames))
                    return noErr
                },
                inputProcRefCon: Unmanaged.passUnretained(self).toOpaque()
            )
        )
        try unit.prepare()
    }

    deinit { unit.stop() }

    func setRunning(_ running: Bool) throws {
        guard running != isRunning else { return }
        if running { try unit.start() } else { unit.stop() }
        isRunning = running
    }

    var renders: Int { renderCount.load(ordering: .relaxed) }
    var hasChangedRate: Bool { HAL.sampleRate(device) != rate }
}
