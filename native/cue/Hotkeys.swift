import AppKit
import Carbon.HIToolbox

/// Control-Option-1 to 9 from any app.
///
/// Carbon's hot keys are used because, unlike the newer ways to watch the keyboard, they need no
/// Accessibility permission.
@MainActor
final class Hotkeys {
    static let shared = Hotkeys()

    var onPress: ((Int) -> Void)?

    private var keys: [EventHotKeyRef] = []
    private var handler: EventHandlerRef?
    nonisolated private static let signature = OSType(0x5061_4375)
    private static let codes = [
        kVK_ANSI_1, kVK_ANSI_2, kVK_ANSI_3, kVK_ANSI_4, kVK_ANSI_5, kVK_ANSI_6, kVK_ANSI_7, kVK_ANSI_8, kVK_ANSI_9
    ]

    func setEnabled(_ enabled: Bool) {
        keys.forEach { UnregisterEventHotKey($0) }
        keys = []
        guard enabled else { return }
        installHandler()
        keys = Self.codes.enumerated().compactMap { index, code in
            var key: EventHotKeyRef?
            let id = EventHotKeyID(signature: Self.signature, id: UInt32(index))
            let status = RegisterEventHotKey(
                UInt32(code), UInt32(controlKey | optionKey), id, GetApplicationEventTarget(), 0, &key
            )
            return status == noErr ? key : nil
        }
    }

    private func installHandler() {
        guard handler == nil else { return }
        var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
            var id = EventHotKeyID()
            let status = GetEventParameter(
                event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                nil, MemoryLayout<EventHotKeyID>.size, nil, &id
            )
            guard status == noErr, id.signature == Hotkeys.signature else { return OSStatus(eventNotHandledErr) }
            let index = Int(id.id)
            Task { @MainActor in Hotkeys.shared.onPress?(index) }
            return noErr
        }, 1, &type, nil, &handler)
    }
}
