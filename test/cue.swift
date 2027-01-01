// Cue's mixer, checked without opening a device: sounds are drawn into memory and looked at. test/cue.js builds this
// with the engine's own files (all but Cue.swift) and runs it.
import CoreAudio
import Foundation

var checks = 0, wrong = 0
func check(_ ok: Bool, _ what: String) {
    checks += 1
    if !ok { wrong += 1; print("FAIL  \(what)") }
}

let size = 512
let buffer = UnsafeMutablePointer<Float>.allocate(capacity: 8192 * 2)
func draw(_ mixer: Mixer, frames: Int = size) -> [Float] {
    mixer.render(into: buffer, frames: frames)
    return Array(UnsafeBufferPointer(start: buffer, count: frames * 2))
}
func peak(_ samples: [Float]) -> Float { samples.map(abs).max() ?? 0 }
func near(_ a: Float, _ b: Float, _ by: Float = 0.002) -> Bool { abs(a - b) <= by }

/// A file that holds one steady value, so every sample drawn from it is known.
func steady(_ value: Float, seconds: Double, rate: Double = 48_000, channels: Int = 2) -> URL {
    let url = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("cue-\(UUID().uuidString).wav")
    let frames = Int(seconds * rate), bytes = frames * channels * 2
    var data = Data()
    func put<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
    data.append(contentsOf: Array("RIFF".utf8)); put(UInt32(36 + bytes)); data.append(contentsOf: Array("WAVEfmt ".utf8))
    put(UInt32(16)); put(UInt16(1)); put(UInt16(channels)); put(UInt32(rate)); put(UInt32(Int(rate) * channels * 2))
    put(UInt16(channels * 2)); put(UInt16(16)); data.append(contentsOf: Array("data".utf8)); put(UInt32(bytes))
    let sample = Int16(value * 32_767)
    for _ in 0..<(frames * channels) { put(sample) }
    try! data.write(to: url)
    return url
}
func tone(_ value: Double, _ seconds: Double, then quiet: Double = 0, hz: Double = 997) -> [Float] {
    (0..<Int(seconds * 48_000)).flatMap { let v = Float(value * sin(2 * .pi * hz * Double($0) / 48_000)); return [v, v] } + [Float](repeating: 0, count: Int(quiet * 96_000))
}
func lufs(_ samples: [Float]) -> Double { var l = Loudness(); l.add(samples, frames: samples.count / 2); return l.lufs }
func clip(_ url: URL) -> Clip {
    let clip = try! Clip(url: url)
    for _ in 0..<2000 where !clip.isComplete { usleep(1000) }
    return clip
}

@main struct Check {
    static func main() {
        let short = steady(0.2, seconds: 1), mono = steady(0.2, seconds: 1, rate: 44_100, channels: 1)
        let one = clip(short)
        check(abs(one.duration - 1) < 0.001, "a second is a second: \(one.duration)")
        check(abs((Clip.duration(of: short) ?? 0) - 1) < 0.01, "its length without decoding it")
        check(abs(clip(mono).duration - 1) < 0.01, "a mono file at 44.1 kHz is a second too: \(clip(mono).duration)")
        check((try? Clip(url: URL(fileURLWithPath: "/nowhere.mp3"))) == nil, "a missing file says so")

        // Both sides play every sound from its start, each at its own volume.
        let phones = Mixer(side: .headphones, pads: Strip(gain: 1)), call = Mixer(side: .call, pads: Strip(gain: 0.5))
        check(peak(draw(phones)) == 0, "nothing playing is silent")
        var voice = Voice(clip: one)
        phones.setVoices([voice]); call.setVoices([voice])
        check(near(peak(draw(phones)), 0.2), "headphones at full volume")
        check(near(peak(draw(call)), 0.1), "the call at half")
        check(near(phones.pads.level, 0.2) && near(call.pads.level, 0.1), "meters follow")
        check(voice.position(on: .headphones) == size && voice.position(on: .call) == size, "each side keeps its place")

        // Faders: silent, half as loud (12 dB down) halfway, as it came, and four times the samples at the top.
        check([0, 0.5, 1, 2, 9, -1].map(Board.volume) == [0, 0.25, 1, 4, 4, 0], "a fader's place is squared")

        // How loud a sound is. A 997 Hz tone on both sides is 0 LUFS at full scale, by definition.
        check(abs(lufs(tone(0.1, 3)) + 20) < 0.1, "a tone at a tenth is -20: \(lufs(tone(0.1, 3)))")
        check(abs(lufs(tone(0.1, 3, then: 30)) + 20) < 0.5, "silence after it doesn't count: \(lufs(tone(0.1, 3, then: 30)))")
        check(lufs(tone(0.1, 3, hz: 40)) < -23, "bass counts for less: \(lufs(tone(0.1, 3, hz: 40)))")
        check(lufs([Float](repeating: 0, count: 9600)) == -70 && lufs([]) == -70, "silence, and nothing")
        check(Loudness.measure(URL(fileURLWithPath: "/nowhere.mp3")) == nil && near(Loudness.measure(short)?.peak ?? 0, 0.2), "from a file")
        phones.setVoices([Voice(clip: one, gain: 0.5)])
        check(near(peak(draw(phones)), 0.1), "a sound evened down by half")

        // The same sound twice over, and past the top.
        phones.setVoices([Voice(clip: one), Voice(clip: one)])
        check(near(peak(draw(phones)), 0.4), "two at once add up")
        phones.setVoices((0..<12).map { _ in Voice(clip: one) })
        let loud = peak(draw(phones))
        check(loud > 0.85 && loud <= 1, "twelve at once round off below the top: \(loud)")

        // Pausing fades over one buffer, holds its place, and comes back.
        voice = Voice(clip: one)
        phones.setVoices([voice])
        _ = draw(phones)
        voice.isPaused = true
        let fading = draw(phones)
        check(near(fading[0], 0.2, 0.01) && abs(fading[(size - 1) * 2]) < 0.005, "a pause fades out")
        let held = voice.position(on: .headphones)
        check(peak(draw(phones)) == 0 && voice.position(on: .headphones) == held, "and holds its place in silence")
        voice.isPaused = false
        let back = draw(phones)
        check(abs(back[0]) < 0.005 && near(back[(size - 1) * 2], 0.2, 0.01), "and fades back in")

        // Seeking, and the end.
        voice.move(to: 47_900, on: .headphones)
        check(voice.position(on: .headphones) == 47_900, "a seek shows at once")
        let last = draw(phones)
        check(near(last[0], 0.2, 0.01) && last[150 * 2] == 0, "it plays to its last sample, then stops")
        check(voice.hasEnded(on: .headphones) && !voice.hasEnded(on: .call), "ended here, not on the other side")

        // A side that was away joins a long sound where the other one is, and starts a new one from the top.
        let long = clip(steady(0.2, seconds: 10))
        voice = Voice(clip: long)
        phones.setVoices([voice]); call.setVoices([voice])
        voice.move(to: 5 * 48_000, on: .headphones)
        call.catchUp()
        check(voice.position(on: .call) == 5 * 48_000, "a call that joins late catches up")
        voice.move(to: 48_000, on: .headphones); voice.move(to: 0, on: .call)
        call.catchUp()
        check(voice.position(on: .call) == 0, "but not into a sound that just began")
        phones.setVoices([]); call.setVoices([])

        // The microphone and apps come in through rings, and only into the call.
        let ring = StereoRing()
        let voiceIn = [Float](repeating: 0.1, count: size * 2)
        call.setInput(ring, for: "microphone")
        for _ in 0..<4 { ring.write(voiceIn, frames: size) }
        check(near(peak(draw(call)), 0.1), "the microphone reaches the call")
        check(peak(draw(phones)) == 0, "and not your headphones")
        call.setVoices([Voice(clip: one)])
        ring.write(voiceIn, frames: size)
        check(near(peak(draw(call)), 0.2), "a sound at half sits on top of it")
        call.setInput(nil, for: "microphone"); call.setVoices([])
        check(peak(draw(call)) == 0, "unplugged, it's silent")
        // An hour of one device running slightly faster than the other never builds up a delay.
        let drifting = StereoRing()
        var written = 0, most = 0
        for turn in 0..<20_000 {
            let extra = turn % 10 == 0 ? 1 : 0
            drifting.write([Float](repeating: 0.1, count: (size + extra) * 2), frames: size + extra)
            written += size + extra
            buffer.update(repeating: 0, count: size * 2)
            drifting.mix(into: buffer, frames: size)
            most = max(most, written - (turn + 1) * size)
        }
        check(most > 1500 && peak(Array(UnsafeBufferPointer(start: buffer, count: size * 2))) > 0.09, "drift is skipped, not saved up")

        // "All apps": Discord on top, then by name, and a call that hears the cable is known by it.
        let cable = AudioDevice(deviceID: 1, uid: "com.pane.cable", name: "Pane Cable", hasInput: true, hasOutput: true)
        let hole = AudioDevice(deviceID: 2, uid: "BlackHole2ch_UID", name: "BlackHole 2ch", hasInput: true, hasOutput: true)
        let mic = AudioDevice(deviceID: 3, uid: "BuiltInMicrophoneDevice", name: "MacBook Pro Microphone", hasInput: true, hasOutput: false)
        check(cable.isCable && cable.isOurs && hole.isCable && !hole.isOurs && !mic.isCable, "Pane's cable, BlackHole, and neither")
        let discord = AudioApp(id: "com.hnc.Discord", name: "Discord", inputs: [.init(uid: cable.uid, name: cable.name)])
        let apps = [AudioApp(id: "a", name: "zoom.us"), AudioApp(id: "b", name: "Arc"), discord].sorted(by: AudioApp.inListOrder)
        check(apps.map(\.name) == ["Discord", "Arc", "zoom.us"], "the list's order")
        check(discord.hears(cable) && !discord.hears(hole) && !discord.hears(nil), "who hears which cable")

        for file in [short, mono] { try? FileManager.default.removeItem(at: file) }
        print("\(checks) checks, \(wrong) wrong")
        exit(wrong == 0 ? 0 : 1)
    }
}
