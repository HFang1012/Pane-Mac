import Foundation
import Synchronization

/// The volume and live level of one source. The window writes the volume and reads the level while
/// the audio thread does the reverse, so both are atomic.
final class Strip: Sendable {
    private let gainBits: Atomic<UInt32>
    private let levelBits = Atomic<UInt32>(0)

    init(gain: Double = 1) {
        gainBits = Atomic(Float(gain).bitPattern)
    }

    var gain: Float {
        get { Float(bitPattern: gainBits.load(ordering: .relaxed)) }
        set { gainBits.store(newValue.bitPattern, ordering: .relaxed) }
    }

    /// Recent peak, 0 to 1.
    var level: Float {
        get { Float(bitPattern: levelBits.load(ordering: .relaxed)) }
        set { levelBits.store(newValue.bitPattern, ordering: .relaxed) }
    }
}

/// Carries stereo audio from one device's thread to another's.
///
/// Two devices never run at exactly the same speed and never call at the same moments, so the
/// reader keeps a small cushion: it waits for one before it starts, and skips ahead when the
/// backlog grows past a limit instead of letting the delay build up over a long call.
final class StereoRing: @unchecked Sendable {
    private let capacity = 1 << 16
    private let samples: UnsafeMutablePointer<Float>
    private let written = Atomic<Int>(0)
    private let consumed = Atomic<Int>(0)
    private let largestWrite = Atomic<Int>(0)
    private var isPrimed = false

    init() {
        samples = .allocate(capacity: capacity * 2)
        samples.initialize(repeating: 0, count: capacity * 2)
    }

    deinit { samples.deallocate() }

    func write(_ source: UnsafePointer<Float>, frames: Int) {
        let head = written.load(ordering: .relaxed)
        let count = min(frames, capacity - (head - consumed.load(ordering: .acquiring)))
        guard count > 0 else { return }
        if count > largestWrite.load(ordering: .relaxed) { largestWrite.store(count, ordering: .relaxed) }
        for frame in 0..<count {
            let slot = ((head &+ frame) & (capacity - 1)) * 2
            samples[slot] = source[frame * 2]
            samples[slot + 1] = source[frame * 2 + 1]
        }
        written.store(head &+ count, ordering: .releasing)
    }

    /// Adds the next frames onto `output`.
    func mix(into output: UnsafeMutablePointer<Float>, frames: Int) {
        var tail = consumed.load(ordering: .relaxed)
        var ready = written.load(ordering: .acquiring) - tail
        let cushion = frames + largestWrite.load(ordering: .relaxed)
        if !isPrimed {
            guard ready >= cushion else { return }
            isPrimed = true
        }
        if ready > cushion + Int(Mix.rate * 0.06) {
            tail += ready - cushion
            ready = cushion
        }
        let count = min(ready, frames)
        for frame in 0..<count {
            let slot = ((tail &+ frame) & (capacity - 1)) * 2
            output[frame * 2] += samples[slot]
            output[frame * 2 + 1] += samples[slot + 1]
        }
        if count < frames { isPrimed = false }
        consumed.store(tail &+ count, ordering: .releasing)
    }
}
