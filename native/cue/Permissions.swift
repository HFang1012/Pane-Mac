import AppKit
import AVFoundation

enum Permission: String, Encodable {
    case granted, denied, undecided

    static var microphone: Permission {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: .granted
        case .notDetermined: .undecided
        default: .denied
        }
    }

    /// Whether macOS lets this app hear other apps. There is no public way to ask, and a capture
    /// without permission opens normally but only delivers silence, so this reads the status itself.
    static var appAudio: Permission {
        guard let preflight else { return .undecided }
        return switch preflight("kTCCServiceAudioCapture" as CFString, nil) {
        case 0: .granted
        case 1: .denied
        default: .undecided
        }
    }

    private typealias Preflight = @convention(c) (CFString, CFDictionary?) -> Int
    private static let preflight: Preflight? = {
        guard
            let library = dlopen("/System/Library/PrivateFrameworks/TCC.framework/TCC", RTLD_NOW),
            let symbol = dlsym(library, "TCCAccessPreflight")
        else { return nil }
        return unsafeBitCast(symbol, to: Preflight.self)
    }()
}
