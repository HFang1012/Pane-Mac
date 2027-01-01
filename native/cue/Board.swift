import AppKit
import CoreAudio

/// What you've chosen, as Pane keeps it (tools/cue/main.js). Sent whole each time something changes.
struct Choices: Decodable {
    struct Sound: Decodable {
        let id: String
        let path: String
        /// What evens it out with the others.
        var gain: Double?
        /// Nobody knows how loud it is yet.
        var measure: Bool?
    }

    var headphones: Double
    var call: Double
    var mic: Double
    var micOn: Bool
    var noise: Bool
    var keys: Bool
    var allApps: Bool
    var output: String?
    var microphone: String?
    var appsOn: [String]
    var appsOff: [String]
    var appVolumes: [String: Double]
    var appNames: [String: String]
    var sounds: [Sound]
}

/// What Pane shows, sent whenever any of it changes.
struct State: Encodable, Equatable {
    struct Device: Encodable, Equatable {
        var uid: String
        var name: String
    }
    struct Cable: Encodable, Equatable {
        var name: String
        var ours: Bool
    }
    struct Call: Encodable, Equatable {
        /// none (no cable), ready, connected, or wrong (a call is listening to something else).
        var state: String
        var app: String?
        var device: String?
    }
    struct App: Encodable, Equatable {
        var id: String
        var name: String
        var path: String?
        /// off, waiting, connecting, live, failed, or held (left out of "all apps" so a call doesn't hear itself).
        var state: String
        var problem: String?
        var open: Bool
        var playing: Bool
        var hears: Bool
    }

    var ev = "state"
    var outputs: [Device] = []
    var microphones: [Device] = []
    var output: Device?
    var microphone: Device?
    var cable: Cable?
    /// Pane's own cable is there, whichever one the call is using.
    var hasOurs = false
    var call = Call(state: "none")
    var apps: [App] = []
    var micAccess = Permission.undecided
    var appAccess = Permission.undecided
    var micLive = false
    var micProblem: String?
    var outputProblem: String?
    var callProblem: String?
    /// Micro Sound Board is open too, and answers the same keys.
    var oldBoard = false
}

/// The whole board: what is playing, what goes into the call, and which devices are open for it.
@MainActor
final class Board {
    private struct Playing {
        let number: Int
        let id: String
        let voice: Voice
        var isPaused = false
    }

    struct PlayingNow: Encodable, Equatable {
        let v: Int
        let id: String
        let at: Double
        let length: Double
        let paused: Bool
    }
    private struct PlayingEvent: Encodable { var ev = "playing"; let list: [PlayingNow] }
    private struct Levels: Encodable, Equatable {
        var headphones = 0.0, call = 0.0, mic = 0.0
        var apps: [String: Double] = [:]
    }
    private struct Tick: Encodable, Equatable {
        var ev = "tick"
        var at: [Int: Double] = [:]
        var levels = Levels()
    }
    private struct Lengths: Encodable { var ev = "lengths"; let lengths: [String: Double] }
    private struct Measured: Encodable { var ev = "loudness"; let id: String; let lufs: Double; let peak: Double }
    private struct Failed: Encodable { var ev = "failed"; let id: String }

    private let say: (any Encodable) -> Void
    private var choices: Choices?
    private var devices = Devices()
    private let appList = AppList()
    private var report = AudioReport()
    private var microphonePermission = Permission.microphone
    private var appPermission = Permission.appAudio

    private var playing: [Playing] = []
    private var lastNumber = 0
    private var clips: [String: Clip] = [:]
    private var measured: Set<String> = []
    private var weighed: Set<String> = []

    private let headphones = Strip()
    private let call = Strip()
    private let mic = Strip()
    private var appStrips: [String: Strip] = [:]
    private let gate = NoiseGate()
    private var core: AudioCore!

    private var appsGeneration = 0
    private var restsAt = Date.distantPast
    private var asksUntil = Date.distantPast
    private var isWatched = false
    private var isTesting = false
    private var hasKeys = false
    private var isOldBoardOpen = false
    private var timer: Timer?
    private var lastState: State?
    private var lastTick = Tick()

    init(say: @escaping (any Encodable) -> Void) {
        self.say = say
        core = AudioCore(
            headphones: Mixer(side: .headphones, pads: headphones), call: Mixer(side: .call, pads: call),
            microphone: mic, gate: gate
        ) { [weak self] report in
            Task { @MainActor in self?.receive(report) }
        }
    }

    /// The first choices start everything; later ones change it.
    func configure(_ next: Choices) {
        let isFirst = choices == nil
        choices = next
        headphones.gain = Self.volume(next.headphones)
        call.gain = Self.volume(next.call)
        mic.gain = Self.volume(next.mic)
        for (id, strip) in appStrips { strip.gain = Self.volume(next.appVolumes[id] ?? 1) }
        gate.isOn = next.noise
        let ids = Set(next.sounds.map(\.id))
        clips = clips.filter { ids.contains($0.key) }
        if playing.contains(where: { !ids.contains($0.id) }) {
            playing.removeAll { !ids.contains($0.id) }
            playingChanged()
        }
        measure()
        if isFirst {
            Hotkeys.shared.onPress = { [weak self] in self?.play(at: $0) }
            devices.start { [weak self] in self?.sync() }
            appList.start { [weak self] in
                self?.refreshPermissions()
                self?.sync()
            }
        }
        sync()
    }

    /// A fader's place, 0 to 2, as what the samples are multiplied by. Ears hear ratios: halving the samples only
    /// sounds a little quieter. Squared, halfway down sounds about half as loud and the top about twice.
    nonisolated static func volume(_ value: Double) -> Float {
        let place = Float(min(max(value, 0), 2))
        return place * place
    }

    // MARK: Playing

    private func play(at index: Int) {
        if let sounds = choices?.sounds, sounds.indices.contains(index) { play(sounds[index].id) }
    }

    /// Starts the sound on top of whatever is playing.
    func play(_ id: String) {
        guard let sound = choices?.sounds.first(where: { $0.id == id }) else { return }
        guard let clip = clips[id] ?? (try? Clip(url: URL(fileURLWithPath: sound.path))) else {
            say(Failed(id: id))
            return
        }
        // Short sounds stay in memory for instant repeats. Songs are read again.
        if clip.duration < 20 { clips[id] = clip }
        lastNumber += 1
        playing.append(Playing(number: lastNumber, id: id, voice: Voice(clip: clip, gain: Float(min(max(sound.gain ?? 1, 0), 4)))))
        playingChanged()
    }

    func pause(_ number: Int, _ on: Bool) {
        guard let index = playing.firstIndex(where: { $0.number == number }) else { return }
        playing[index].isPaused = on
        playing[index].voice.isPaused = on
        sayPlaying()
    }

    func seek(_ number: Int, to seconds: Double) {
        guard let item = playing.first(where: { $0.number == number }) else { return }
        let frame = Int(min(max(seconds, 0), item.voice.clip.duration) * Mix.rate)
        OutputSide.allCases.forEach { item.voice.move(to: frame, on: $0) }
        sayPlaying()
    }

    func stop(_ number: Int) {
        playing.removeAll { $0.number == number }
        playingChanged()
    }

    func stopAll(of id: String?) {
        playing.removeAll { id == nil || $0.id == id }
        playingChanged()
    }

    private func playingChanged() {
        core.setVoices(playing.map(\.voice))
        // Stay awake for a while so the next pad starts at once, then let the speakers rest.
        restsAt = .now + 30
        DispatchQueue.main.asyncAfter(deadline: .now() + 30.1) { [weak self] in
            MainActor.assumeIsolated { if let self, self.playing.isEmpty, self.restsAt <= .now { self.sync() } }
        }
        sync()
        sayPlaying()
        settleTimer()
    }

    private func position(of item: Playing) -> Double {
        let furthest = report.running.map { item.voice.position(on: $0) }.max() ?? item.voice.position(on: .headphones)
        return (Double(furthest) / Mix.rate * 100).rounded() / 100
    }

    private func sayPlaying() {
        say(PlayingEvent(list: playing.map {
            PlayingNow(v: $0.number, id: $0.id, at: position(of: $0), length: $0.voice.clip.duration, paused: $0.isPaused)
        }))
    }

    /// Every output that plays the pads, or is still opening to do so. A sound is over once it has
    /// ended on all of them.
    private var listeningSides: [OutputSide] {
        OutputSide.allCases.filter { side in
            (side == .call ? isHeard : output != nil) && report.outputErrors[side] == nil
        }
    }

    // MARK: Watching

    /// Positions and levels are only worked out while something shows them.
    func watch(_ on: Bool) {
        isWatched = on
        lastTick = Tick()
        settleTimer()
    }

    private func settleTimer() {
        let isNeeded = isWatched || !playing.isEmpty
        guard isNeeded == (timer == nil) else { return }
        timer?.invalidate()
        timer = nil
        guard isNeeded else { return }
        let timer = Timer(timeInterval: 0.05, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        timer.tolerance = 0.01
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    private func tick() {
        let listening = listeningSides
        let remaining = playing.filter { item in
            listening.isEmpty || !listening.allSatisfy { item.voice.hasEnded(on: $0) }
        }
        if remaining.count < playing.count {
            playing = remaining
            playingChanged()
        }
        guard isWatched else { return }
        var next = Tick()
        for item in playing { next.at[item.number] = position(of: item) }
        next.levels.headphones = Self.level(headphones)
        next.levels.call = Self.level(call)
        next.levels.mic = Self.level(mic)
        for (id, strip) in appStrips where report.liveApps.contains(id) { next.levels.apps[id] = Self.level(strip) }
        guard next != lastTick else { return }
        lastTick = next
        say(next)
    }

    /// Loudness is not linear, so spread quiet sounds over more of the meter.
    private static func level(_ strip: Strip) -> Double {
        let level = Double(min(strip.level, 1)).squareRoot()
        return level < 0.04 ? 0 : (level * 50).rounded() / 50
    }

    private func measure() {
        let unknown = (choices?.sounds ?? []).filter { measured.insert($0.id).inserted }
        let unweighed = (choices?.sounds ?? []).filter { $0.measure == true && weighed.insert($0.id).inserted }
        guard !unknown.isEmpty || !unweighed.isEmpty else { return }
        Task.detached(priority: .utility) {
            var lengths: [String: Double] = [:]
            for sound in unknown { lengths[sound.id] = Clip.duration(of: URL(fileURLWithPath: sound.path)) }
            let found = lengths
            if !found.isEmpty { await MainActor.run { [weak self] in self?.say(Lengths(lengths: found)) } }
            for sound in unweighed {
                guard let loudness = Loudness.measure(URL(fileURLWithPath: sound.path)) else { continue }
                let said = Measured(id: sound.id, lufs: (loudness.lufs * 100).rounded() / 100, peak: (Double(loudness.peak) * 1000).rounded() / 1000)
                await MainActor.run { [weak self] in self?.say(said) }
            }
        }
    }

    // MARK: Devices

    private var output: AudioDevice? { devices.output(choices?.output) }
    private var microphone: AudioDevice? { devices.microphone(choices?.microphone) }

    /// The cable a call is listening to, or the one to point it at: Pane's own before BlackHole.
    private var cable: AudioDevice? {
        devices.cables.first { cable in appList.apps.contains { $0.hears(cable) } }
            ?? devices.cables.first(where: \.isOurs) ?? devices.cables.first
    }

    /// Something is listening to the cable. Pane is always open, so nothing that goes into a call is
    /// opened before there is one: the microphone's light stays off, and Bluetooth headphones keep
    /// their good sound.
    private var isHeard: Bool {
        guard let cable else { return false }
        return appList.apps.contains { $0.hears(cable) }
    }

    /// Opens the microphone for its meter only. No sound goes anywhere.
    func test(_ on: Bool) {
        isTesting = on
        refreshPermissions()
        sync()
    }

    /// Opens the apps that are on for a moment, so macOS asks about them now and not during a call.
    func askForApps() {
        guard appPermission != .granted else { return }
        asksUntil = .now + 60
        DispatchQueue.main.asyncAfter(deadline: .now() + 60.1) { [weak self] in
            MainActor.assumeIsolated { self?.sync() }
        }
        sync()
    }

    /// Tells the audio side what should be open now. Cheap, so it is called after any change.
    private func sync() {
        guard let choices else { return }
        // Micro Sound Board answers the same keys, and both would play into the call: it has them while it's open.
        isOldBoardOpen = !NSRunningApplication.runningApplications(withBundleIdentifier: "com.microsoundboard.app").isEmpty
        let wantsKeys = choices.keys && !isOldBoardOpen
        if wantsKeys != hasKeys { hasKeys = wantsKeys; Hotkeys.shared.setEnabled(wantsKeys) }
        let isHeard = isHeard
        var plan = AudioPlan()
        plan.headphones = output
        plan.headphonesRun = !playing.isEmpty || restsAt > .now
        plan.appsGeneration = appsGeneration
        plan.call = cable
        plan.callRuns = isHeard
        if (isHeard && choices.micOn) || isTesting, microphonePermission == .granted { plan.microphone = microphone }
        if isHeard || asksUntil > .now {
            for app in appRows where isOn(app) && !app.processes.isEmpty {
                // With everything on, a quiet app waits until it first makes a sound.
                guard choices.appsOn.contains(app.id) || app.isPlaying || report.liveApps.contains(app.id) else { continue }
                plan.apps[app.id] = .init(processes: app.processes, strip: strip(for: app.id))
            }
        }
        core.apply(plan)
        appList.isBusy = isHeard || isWatched
        sayState()
    }

    private func receive(_ new: AudioReport) {
        report = new
        refreshPermissions()
        sayState()
    }

    // MARK: Permissions

    func refreshPermissions() {
        if microphonePermission != .microphone {
            microphonePermission = .microphone
            sync()
        }
        let current = Permission.appAudio
        guard current != appPermission else { return }
        appPermission = current
        asksUntil = .distantPast
        // An app opened before permission was given only ever delivers silence.
        if current == .granted { appsGeneration += 1 }
        sync()
    }

    // MARK: Apps

    /// Open apps, plus any that is switched on but closed, so it can still be switched off.
    private var appRows: [AudioApp] {
        let open = Set(appList.apps.map(\.id))
        let closed = (choices?.appsOn ?? []).filter { !open.contains($0) }
            .map { AudioApp(id: $0, name: choices?.appNames[$0] ?? $0) }
        return (appList.apps + closed).sorted(by: AudioApp.inListOrder)
    }

    /// "All apps" leaves out the call that listens to this board, since sending a call its own
    /// audio makes everyone in it hear themselves. It can still be switched on by hand.
    private func isOn(_ app: AudioApp) -> Bool {
        guard let choices else { return false }
        return choices.appsOn.contains(app.id)
            || (choices.allApps && !choices.appsOff.contains(app.id) && !app.hears(cable))
    }

    private func state(of app: AudioApp) -> String {
        guard let choices, isOn(app) else {
            return choices?.allApps == true && app.hears(cable) && choices?.appsOff.contains(app.id) == false ? "held" : "off"
        }
        if report.liveApps.contains(app.id) { return "live" }
        if report.failedApps[app.id] != nil { return "failed" }
        let isQuiet = !choices.appsOn.contains(app.id) && !app.isPlaying
        return app.processes.isEmpty || !isHeard || isQuiet ? "waiting" : "connecting"
    }

    private func strip(for id: String) -> Strip {
        if let strip = appStrips[id] { return strip }
        let strip = Strip(gain: Double(Self.volume(choices?.appVolumes[id] ?? 1)))
        appStrips[id] = strip
        return strip
    }

    private var callStatus: State.Call {
        guard let cable else { return .init(state: "none") }
        if let listener = appList.apps.first(where: { $0.hears(cable) }) { return .init(state: "connected", app: listener.name) }
        if let app = appList.apps.first(where: { $0.isCallApp && !$0.inputs.isEmpty }) {
            return .init(state: "wrong", app: app.name, device: app.inputs[0].name)
        }
        return .init(state: "ready")
    }

    private func sayState() {
        func shown(_ device: AudioDevice?) -> State.Device? { device.map { .init(uid: $0.uid, name: $0.name) } }
        let next = State(
            outputs: devices.outputs.compactMap(shown), microphones: devices.microphones.compactMap(shown),
            output: shown(output), microphone: shown(microphone),
            cable: cable.map { .init(name: $0.name, ours: $0.isOurs) }, hasOurs: devices.cables.contains(where: \.isOurs),
            call: callStatus,
            apps: appRows.map { app in
                .init(
                    id: app.id, name: app.name, path: app.path, state: state(of: app), problem: report.failedApps[app.id],
                    open: !app.processes.isEmpty, playing: app.isPlaying, hears: app.hears(cable)
                )
            },
            micAccess: microphonePermission, appAccess: appPermission,
            micLive: report.isMicrophoneLive, micProblem: report.microphoneError,
            outputProblem: report.outputErrors[.headphones], callProblem: report.outputErrors[.call],
            oldBoard: isOldBoardOpen
        )
        guard next != lastState else { return }
        lastState = next
        say(next)
    }
}
