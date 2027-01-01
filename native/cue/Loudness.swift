import AudioToolbox
import Foundation

/// How loud a sound is to people, as broadcasters measure it (ITU-R BS.1770, in LUFS). Its highest sample says little:
/// two sounds that both touch the top can be far apart. This weighs the sound the way ears do, 0.4 seconds at a time,
/// and leaves out the silences. The same as `Loudness` in native/win/PaneCue.cs.
struct Loudness {
    private static let hop = 4800 // 0.1 s
    private static let longest = 300 * 48_000 // five minutes say enough about a song

    /// The K filter at 48 kHz: a lift for the treble, then a cut under the bass.
    private struct Filter {
        private var a1 = 0.0, a2 = 0.0, b1 = 0.0, b2 = 0.0

        mutating func callAsFunction(_ x: Double) -> Double {
            let a = x + 1.69065929318241 * a1 - 0.73248077421585 * a2
            let y = 1.53512485958697 * a - 2.69169618940638 * a1 + 1.19839281085285 * a2
            a2 = a1; a1 = a
            let b = y + 1.99004745483398 * b1 - 0.99007225036621 * b2
            let z = b - 2 * b1 + b2
            b2 = b1; b1 = b
            return z
        }
    }

    private var left = Filter(), right = Filter()
    private var hops: [Double] = []
    private var energy = 0.0
    private var filled = 0
    private(set) var peak: Float = 0

    mutating func add(_ samples: UnsafePointer<Float>, frames: Int) {
        for frame in 0..<frames {
            let l = samples[frame * 2], r = samples[frame * 2 + 1]
            peak = max(peak, abs(l), abs(r))
            let x = left(Double(l)), y = right(Double(r))
            energy += x * x + y * y
            filled += 1
            if filled == Self.hop { hops.append(energy); energy = 0; filled = 0 }
        }
    }

    /// -70 for silence.
    var lufs: Double {
        let all = filled > 0 ? hops + [energy] : hops
        func loudness(_ power: Double) -> Double { -0.691 + 10 * log10(max(power, 1e-12)) }
        func mean(_ list: [Double]) -> Double { list.reduce(0, +) / Double(max(list.count, 1)) }
        let blocks = (0...max(0, all.count - 4)).map { all.dropFirst($0).prefix(4).reduce(0, +) / Double(4 * Self.hop) }
        let heard = blocks.filter { loudness($0) > -70 }
        guard !heard.isEmpty else { return -70 }
        let gate = loudness(mean(heard)) - 10
        return loudness(mean(heard.filter { loudness($0) > gate }))
    }

    /// Nil if it can't be read.
    static func measure(_ url: URL) -> Loudness? {
        var opened: ExtAudioFileRef?
        guard ExtAudioFileOpenURL(url as CFURL, &opened) == noErr, let file = opened else { return nil }
        defer { ExtAudioFileDispose(file) }
        var format = Mix.format()
        guard ExtAudioFileSetProperty(
            file, kExtAudioFileProperty_ClientDataFormat, UInt32(MemoryLayout<AudioStreamBasicDescription>.size), &format
        ) == noErr else { return nil }
        let size = 16_384
        let samples = UnsafeMutablePointer<Float>.allocate(capacity: size * 2)
        defer { samples.deallocate() }
        var found = Loudness(), read = 0
        while read < longest {
            var frames = UInt32(size)
            var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
                mNumberChannels: 2, mDataByteSize: frames * 8, mData: samples
            ))
            guard ExtAudioFileRead(file, &frames, &list) == noErr, frames > 0 else { break }
            found.add(samples, frames: Int(frames))
            read += Int(frames)
        }
        return read > 0 ? found : nil
    }
}
