// Cue's sound engine: plays the pads into your headphones and into a call, mixes your microphone and the apps you
// pick in beside them, and owns ⌃⌥1 to 9. Pane (tools/cue/main.js) runs it while Cue is on.
//
// One JSON object a line, both ways.
//   In:  {op:'config', config:{…}}   everything you've chosen, whole (Choices in Board.swift). The first one starts it
//        {op:'play', id}  {op:'stop', v}  {op:'stopAll', id?}  {op:'pause', v, on}  {op:'seek', v, at}
//        {op:'watch', on}            something shows positions and levels: send them
//        {op:'test', on}             open the microphone for its meter
//        {op:'askApps'}              have macOS ask about hearing other apps
//        {op:'refresh'}              look at the permissions again
//   Out: {ev:'state', …}  {ev:'playing', list}  {ev:'tick', at, levels}  {ev:'lengths', lengths}  {ev:'failed', id}
//        {ev:'loudness', id, lufs, peak}   for each sound that came with `measure`
// When its input closes, it lets go of every device and leaves.
import AppKit
import CoreAudio

private struct Command: Decodable {
    let op: String
    var config: Choices?
    var id: String?
    var v: Int?
    var on: Bool?
    var at: Double?
}

@main
struct Cue {
    @MainActor private static var board: Board?

    @MainActor static func main() {
        signal(SIGPIPE, SIG_IGN)
        let encoder = JSONEncoder()
        let board = Board { message in
            guard var line = try? encoder.encode(message) else { return }
            line.append(10)
            line.withUnsafeBytes { bytes in
                var sent = 0
                while sent < bytes.count {
                    let count = write(STDOUT_FILENO, bytes.baseAddress! + sent, bytes.count - sent)
                    if count <= 0 { exit(0) }
                    sent += count
                }
            }
        }
        self.board = board

        Thread.detachNewThread {
            let decoder = JSONDecoder()
            while let line = readLine() {
                do {
                    let command = try decoder.decode(Command.self, from: Data(line.utf8))
                    DispatchQueue.main.async { MainActor.assumeIsolated { hear(command) } }
                } catch {
                    FileHandle.standardError.write(Data("pane-cue: \(error)\n".utf8))
                }
            }
            exit(0)
        }

        // macOS's audio service started over, as it does when a cable is put in: every device this holds is gone.
        // Pane starts this again, fresh.
        HAL.listen(HAL.system, kAudioHardwarePropertyServiceRestarted) { exit(0) }

        // Hot keys and device changes arrive through an app's event loop. No Dock icon, no menu bar.
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        app.run()
    }

    @MainActor private static func hear(_ command: Command) {
        guard let board else { return }
        switch command.op {
        case "config": if let config = command.config { board.configure(config) }
        case "play": if let id = command.id { board.play(id) }
        case "stop": if let v = command.v { board.stop(v) }
        case "stopAll": board.stopAll(of: command.id)
        case "pause": if let v = command.v { board.pause(v, command.on ?? true) }
        case "seek": if let v = command.v { board.seek(v, to: command.at ?? 0) }
        case "watch": board.watch(command.on ?? false)
        case "test": board.test(command.on ?? false)
        case "askApps": board.askForApps()
        case "refresh": board.refreshPermissions()
        default: break
        }
    }
}
