import CoreAudio
import Foundation

/// The speakers, microphones and cables plugged in, kept current.
@MainActor
final class Devices {
    private(set) var outputs: [AudioDevice] = []
    private(set) var microphones: [AudioDevice] = []
    private(set) var cables: [AudioDevice] = []
    private var defaultOutput: String?
    private var defaultMicrophone: String?

    func start(onChange: @escaping @MainActor () -> Void) {
        read()
        for selector in [
            kAudioHardwarePropertyDevices, kAudioHardwarePropertyDefaultOutputDevice, kAudioHardwarePropertyDefaultInputDevice
        ] {
            HAL.listen(HAL.system, selector) { [weak self] in
                Task { @MainActor in
                    self?.read()
                    onChange()
                }
            }
        }
    }

    private func read() {
        let all = AudioDevice.all()
        outputs = all.filter { $0.hasOutput && !$0.isCable }
        microphones = all.filter { $0.hasInput && !$0.isCable }
        cables = all.filter { $0.hasInput && $0.hasOutput && $0.isCable }
        defaultOutput = AudioDevice.defaultUID(kAudioHardwarePropertyDefaultOutputDevice)
        defaultMicrophone = AudioDevice.defaultUID(kAudioHardwarePropertyDefaultInputDevice)
    }

    /// The chosen device, or what the Mac itself is using while the chosen one is unplugged.
    func output(_ uid: String?) -> AudioDevice? { pick(uid, defaultOutput, outputs) }
    func microphone(_ uid: String?) -> AudioDevice? { pick(uid, defaultMicrophone, microphones) }

    private func pick(_ uid: String?, _ fallback: String?, _ devices: [AudioDevice]) -> AudioDevice? {
        devices.first { $0.uid == uid } ?? devices.first { $0.uid == fallback } ?? devices.first
    }
}

/// The apps that have audio open, kept current.
@MainActor
final class AppList {
    private(set) var apps: [AudioApp] = []
    /// A call is on, or someone is looking: check more often.
    var isBusy = false { didSet { if isBusy != oldValue { restartTimer() } } }

    private var onScan: @MainActor () -> Void = {}
    private let scanner = AppScanner()
    private let queue = DispatchQueue(label: "com.pane.cue.apps", qos: .utility)
    private var isScanning = false
    private var mustRescan = false
    private var watched: Set<AudioObjectID> = []
    private var timer: Timer?

    func start(onScan: @escaping @MainActor () -> Void) {
        self.onScan = onScan
        HAL.listen(HAL.system, kAudioHardwarePropertyProcessObjectList) { [weak self] in
            Task { @MainActor in self?.scan() }
        }
        restartTimer()
        scan()
    }

    /// The listeners catch almost everything. This covers what they miss.
    private func restartTimer() {
        timer?.invalidate()
        let every: TimeInterval = isBusy ? 2 : 8
        let timer = Timer(timeInterval: every, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.scan() }
        }
        timer.tolerance = every / 4
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    private func scan() {
        guard !isScanning else {
            mustRescan = true
            return
        }
        isScanning = true
        queue.async { [scanner] in
            let result = scanner.scan()
            Task { @MainActor [weak self] in self?.finish(result.apps, result.processes) }
        }
    }

    private func finish(_ found: [AudioApp], _ processes: Set<AudioObjectID>) {
        isScanning = false
        for process in processes.subtracting(watched) {
            for (selector, scope) in [
                (kAudioProcessPropertyIsRunningOutput, kAudioObjectPropertyScopeGlobal),
                (kAudioProcessPropertyIsRunningInput, kAudioObjectPropertyScopeGlobal),
                (kAudioProcessPropertyDevices, kAudioObjectPropertyScopeInput)
            ] {
                HAL.listen(process, selector, scope) { [weak self] in
                    Task { @MainActor in self?.scan() }
                }
            }
        }
        watched = processes
        apps = found
        onScan()
        if mustRescan {
            mustRescan = false
            scan()
        }
    }
}
