import CoreAudio
import Foundation
import os

/// Everything that should be open right now.
struct AudioPlan: Sendable {
    var headphones: AudioDevice?
    var headphonesRun = false
    var call: AudioDevice?
    var callRuns = false
    /// Nil while the microphone is off.
    var microphone: AudioDevice?
    /// App ID to the audio processes it plays from.
    var apps: [String: AppTarget] = [:]
    /// Raised to reopen every app, after macOS grants permission.
    var appsGeneration = 0

    struct AppTarget: Sendable {
        var processes: [AudioObjectID]
        var strip: Strip
    }
}

/// What is actually open.
struct AudioReport: Sendable, Equatable {
    var running: Set<OutputSide> = []
    var outputErrors: [OutputSide: String] = [:]
    var isMicrophoneLive = false
    var microphoneError: String?
    var liveApps: Set<String> = []
    var failedApps: [String: String] = [:]
}

/// Opens and closes audio devices until they match the latest plan.
///
/// The window only ever says what it wants. Unplugged headphones, a changed sample rate or a stalled
/// microphone all look the same from here: the open devices no longer match, so they are reopened.
/// Opening can take the better part of a second, so none of it runs on the main thread. Each output
/// has its own queue: waking Bluetooth headphones must not hold up what the call hears.
final class AudioCore: @unchecked Sendable {
    private let headphonesPort: OutputPort
    private let callPort: OutputPort
    private var call: Mixer { callPort.mixer }

    private let microphoneStrip: Strip
    private let gate: NoiseGate
    private let onReport: @Sendable (AudioReport) -> Void

    private let plan = OSAllocatedUnfairLock(initialState: AudioPlan())
    private let report = OSAllocatedUnfairLock(initialState: AudioReport())
    private let inputQueue = DispatchQueue(label: "com.pane.cue.inputs", qos: .userInitiated)
    private var timers: [DispatchSourceTimer] = []

    // Only touched on `inputQueue`.
    private var microphone: InputUnit?
    private var lastMicrophoneCallbacks = -1
    private var captures: [String: AppCapture] = [:]
    private var capturesGeneration = 0
    private var failures: [String: Failure] = [:]

    private struct Failure {
        let processes: [AudioObjectID]
        let time: Date
    }

    init(
        headphones: Mixer, call: Mixer, microphone: Strip, gate: NoiseGate,
        onReport: @escaping @Sendable (AudioReport) -> Void
    ) {
        headphonesPort = OutputPort(mixer: headphones)
        callPort = OutputPort(mixer: call)
        self.microphoneStrip = microphone
        self.gate = gate
        self.onReport = onReport
    }

    /// Looks every 2 seconds for a device that stopped without saying so. Only while something is open.
    /// Called from the main thread.
    private func check(_ on: Bool) {
        guard on == timers.isEmpty else { return }
        timers.forEach { $0.cancel() }
        timers = []
        guard on else { return }
        for (queue, check) in [
            (headphonesPort.queue, { [weak self] in self?.matchOutput(.headphones, checkingHealth: true) } as @Sendable () -> Void),
            (callPort.queue, { [weak self] in self?.matchOutput(.call, checkingHealth: true) } as @Sendable () -> Void),
            (inputQueue, { [weak self] in self?.matchInputs(checkingHealth: true) } as @Sendable () -> Void)
        ] {
            let timer = DispatchSource.makeTimerSource(queue: queue)
            timer.schedule(deadline: .now() + 2, repeating: 2, leeway: .milliseconds(200))
            timer.setEventHandler(handler: check)
            timer.resume()
            timers.append(timer)
        }
    }

    deinit { timers.forEach { $0.cancel() } }

    func apply(_ next: AudioPlan) {
        plan.withLock { $0 = next }
        check(next.headphonesRun || next.callRuns || next.microphone != nil || !next.apps.isEmpty)
        headphonesPort.queue.async { [weak self] in self?.matchOutput(.headphones, checkingHealth: false) }
        callPort.queue.async { [weak self] in self?.matchOutput(.call, checkingHealth: false) }
        inputQueue.async { [weak self] in self?.matchInputs(checkingHealth: false) }
    }

    func setVoices(_ voices: [Voice]) {
        headphonesPort.mixer.setVoices(voices)
        callPort.mixer.setVoices(voices)
    }

    private func updateReport(_ change: @Sendable (inout AudioReport) -> Void) {
        let changed: AudioReport? = report.withLock { report in
            let old = report
            change(&report)
            return report == old ? nil : report
        }
        if let changed { onReport(changed) }
    }

    // MARK: Outputs

    private func matchOutput(_ side: OutputSide, checkingHealth: Bool) {
        let plan = plan.withLock { $0 }
        let isCall = side == .call
        let port = isCall ? callPort : headphonesPort
        let problem = port.match(
            isCall ? plan.call : plan.headphones, runs: isCall ? plan.callRuns : plan.headphonesRun,
            checkingHealth: checkingHealth
        )
        let isRunning = port.isRunning
        updateReport {
            if isRunning { $0.running.insert(side) } else { $0.running.remove(side) }
            $0.outputErrors[side] = problem
        }
    }

    // MARK: Inputs

    private func matchInputs(checkingHealth: Bool) {
        let plan = plan.withLock { $0 }
        matchMicrophone(plan.microphone, checkingHealth: checkingHealth)
        matchApps(plan)
    }

    private func matchMicrophone(_ device: AudioDevice?, checkingHealth: Bool) {
        if let open = microphone {
            var isStale = open.device != device?.deviceID
            if checkingHealth, !isStale {
                isStale = open.callbacks == lastMicrophoneCallbacks || open.hasChangedRate
                lastMicrophoneCallbacks = open.callbacks
            }
            if isStale {
                call.setInput(nil, for: "microphone")
                microphone = nil
            }
        }
        var problem: String?
        if microphone == nil, let device {
            do {
                let opened = try InputUnit(device: device.deviceID, strip: microphoneStrip, gate: gate)
                lastMicrophoneCallbacks = -1
                call.setInput(opened.ring, for: "microphone")
                microphone = opened
            } catch {
                problem = error.localizedDescription
            }
        }
        let isLive = microphone != nil
        let message = problem
        updateReport {
            $0.isMicrophoneLive = isLive
            $0.microphoneError = message
        }
    }

    private func matchApps(_ plan: AudioPlan) {
        let mustReopen = plan.appsGeneration != capturesGeneration
        capturesGeneration = plan.appsGeneration
        if mustReopen { failures.removeAll() }

        for id in captures.keys where plan.apps[id] == nil {
            call.setInput(nil, for: id)
            captures[id] = nil
        }
        failures = failures.filter { plan.apps[$0.key] != nil }

        for (id, target) in plan.apps {
            if !mustReopen, let open = captures[id],
               Set(target.processes).isSubset(of: open.processes) { continue }
            if let failure = failures[id], failure.processes == target.processes,
               failure.time.timeIntervalSinceNow > -10 { continue }
            do {
                let opened = try AppCapture(processes: target.processes, strip: target.strip)
                call.setInput(opened.input.ring, for: id)
                captures[id] = opened
                failures[id] = nil
                updateReport { $0.failedApps[id] = nil }
            } catch {
                // A replacement that fails leaves the capture it was replacing in place.
                failures[id] = Failure(processes: target.processes, time: .now)
                let message = error.localizedDescription
                updateReport { $0.failedApps[id] = message }
            }
            let live = Set(captures.keys)
            updateReport { $0.liveApps = live }
        }
        let live = Set(captures.keys)
        let wanted = Set(plan.apps.keys)
        updateReport {
            $0.liveApps = live
            $0.failedApps = $0.failedApps.filter { wanted.contains($0.key) && !live.contains($0.key) }
        }
    }
}

/// Keeps one output open. Everything but `mixer` is only touched on `queue`.
private final class OutputPort: @unchecked Sendable {
    let mixer: Mixer
    let queue: DispatchQueue
    private var unit: OutputUnit?
    private var lastRenders = -1

    init(mixer: Mixer) {
        self.mixer = mixer
        queue = DispatchQueue(label: "com.pane.cue.output.\(mixer.side)", qos: .userInteractive)
    }

    var isRunning: Bool { unit?.isRunning == true }

    /// Returns what went wrong, if anything did.
    func match(_ device: AudioDevice?, runs: Bool, checkingHealth: Bool) -> String? {
        guard let device else {
            unit = nil
            return nil
        }
        if let unit {
            var isStale = unit.device != device.deviceID
            if checkingHealth, !isStale {
                isStale = unit.hasChangedRate || (unit.isRunning && unit.renders == lastRenders)
                lastRenders = unit.renders
            }
            if isStale { self.unit = nil }
        }
        do {
            let unit = try self.unit ?? OutputUnit(device: device.deviceID, mixer: mixer)
            self.unit = unit
            if !device.isOurs, mixer.side == .call, runs, checkingHealth || !unit.isRunning { HAL.openFully(device.deviceID) }
            if runs, !unit.isRunning {
                mixer.catchUp()
                lastRenders = -1
            }
            try unit.setRunning(runs)
            return nil
        } catch {
            unit = nil
            return error.localizedDescription
        }
    }
}
