// What a screen share gets of something Hide covers, asked of macOS itself. Built and run by test/hide.js.
//   hide-eye <pane-hide> <folder for pictures> [mission]   →   one line for each check: "ok …" or "FAIL …"
// A small window of moving black and white stripes stands in for something private, up over every app for a few seconds. If a capture has
// any stripes in it where the shapes are, it leaks. (Stripes are the hardest thing to hide: every pixel's an edge.)
import AppKit
import ScreenCaptureKit
setbuf(stdout, nil)
let app = NSApplication.shared; app.setActivationPolicy(.accessory)
let helper = CommandLine.arguments[1]
let main = CGMainDisplayID(), D = CGDisplayBounds(main)
var bad = 0
func say(_ ok: Bool, _ what: String) { if !ok { bad += 1 }; print(ok ? "ok    \(what)" : "FAIL  \(what)") }

// ---------- the private thing ----------
let W: CGFloat = 300, H: CGFloat = 180, X: CGFloat = 30, Y = D.height - 300 // from the top left
let secret = NSPanel(contentRect: NSRect(x: X, y: D.height - Y - H, width: W, height: H), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
secret.level = NSWindow.Level(rawValue: 900); secret.ignoresMouseEvents = true; secret.hasShadow = false; secret.hidesOnDeactivate = false
secret.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
final class Stripes: NSView { var n = 0
  override func draw(_ r: NSRect) { NSColor.black.setFill(); bounds.fill(); NSColor.white.setFill(); var x = CGFloat(n % 4) - 4; while x < W { NSRect(x: x, y: 0, width: 2, height: H).fill(); x += 4 } } }
let stripes = Stripes(frame: NSRect(x: 0, y: 0, width: W, height: H)); secret.contentView = stripes
Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in stripes.n += 1; stripes.needsDisplay = true }

// ---------- how much of it a picture has ----------
// `step`: the biggest step between two pixels side by side, over `area` (screen points). `lines`: the most times
// it goes up and down again within 16 pixels. Stripes do that four times or more; the edge of a cover goes one way.
struct Edges { var step = 0, lines = 0; mutating func add(_ o: Edges) { step = max(step, o.step); lines = max(lines, o.lines) } }
func edges(_ whole: CGImage, _ area: CGRect) -> Edges {
  let s = CGFloat(whole.width) / D.width, i = whole.cropping(to: CGRect(x: area.minX * s, y: area.minY * s, width: area.width * s, height: area.height * s).integral)!, w = i.width, h = i.height
  var px = [UInt8](repeating: 0, count: w * h * 4)
  CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
  var most = Edges()
  for y in stride(from: 0, to: h, by: 3) { var last: [Int] = [], up = false
    for x in 0..<w - 1 { let d = Int(px[(y * w + x) * 4]) - Int(px[(y * w + x + 1) * 4]); most.step = max(most.step, abs(d))
      if abs(d) > 3, (d > 0) != up || last.isEmpty { up = d > 0; last.append(x) }; while let f = last.first, x - f > 16 { last.removeFirst() }; most.lines = max(most.lines, last.count) } }
  return most
}
let github = ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] != nil
func keep(_ i: CGImage, _ name: String) { // for a look afterwards. GitHub's Macs only: on anyone else's, a leak is a picture of their screen
  guard github else { return }
  let s = CGFloat(i.width) / D.width, c = i.cropping(to: CGRect(x: X * s, y: Y * s, width: W * s, height: H * s))!
  try? NSBitmapImageRep(cgImage: c).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: CommandLine.arguments[2] + "/hide-" + name + ".png"))
}
// What's drawn over the covers right now, if anything is: a notification, the Dock, another app's overlay. That isn't a leak.
func above(_ area: CGRect) -> [String] {
  (CGWindowListCopyWindowInfo([.optionOnScreenOnly], 0) as? [[String: Any]] ?? []).compactMap { w in
    guard let l = w[kCGWindowLayer as String] as? Int, l >= 3000, let a = w[kCGWindowAlpha as String] as? Double, a > 0, let o = w[kCGWindowOwnerName as String] as? String, !o.contains("pane-hide"), let b = CGRect(dictionaryRepresentation: w[kCGWindowBounds as String] as! CFDictionary), b.intersects(area) else { return nil }
    return "\(o) at \(l), \(Int(b.width))×\(Int(b.height))" }
}
var over = Set<String>()
Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in for w in above(CGRect(x: X, y: Y, width: W, height: H)) { over.insert(w) } }
final class Out: NSObject, SCStreamOutput { var most = Edges(), n = 0, odd = 0; let area: CGRect; let ctx = CIContext(); init(_ a: CGRect) { area = a }
  func stream(_ s: SCStream, didOutputSampleBuffer b: CMSampleBuffer, of t: SCStreamOutputType) { if let p = b.imageBuffer { let c = CIImage(cvPixelBuffer: p); if let i = ctx.createCGImage(c, from: c.extent) { let e = edges(i, area); most.add(e); n += 1; if e.lines >= 3 { odd += 1; if odd == 1 || odd == 5 { keep(i, "LEAK live \(odd)") }; let k = n; DispatchQueue.main.async { leaked("live frame \(k)") } } } } } }

// What else was going on, to go with a leak: Spaces changing, apps coming to the front, and which of the windows here were really up.
let began = Date(); var diary: [String] = []
func note(_ s: String) { diary.append(String(format: "%.2f s ", Date().timeIntervalSince(began)) + s) }
for (n, s) in [(NSWorkspace.activeSpaceDidChangeNotification, "another Space"), (NSWorkspace.didActivateApplicationNotification, "another app in front"), (NSWorkspace.screensDidSleepNotification, "the screen slept"), (NSWorkspace.sessionDidResignActiveNotification, "another user")] {
  NSWorkspace.shared.notificationCenter.addObserver(forName: n, object: nil, queue: .main) { _ in note(s) } }
func up() -> String {
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], 0) as? [[String: Any]] ?? []
  func n(_ f: (Int, String) -> Bool) -> Int { all.filter { f($0[kCGWindowLayer as String] as? Int ?? 0, $0[kCGWindowOwnerName as String] as? String ?? "") }.count }
  return "covers up: \(n { l, o in l == 3000 && o.contains("pane-hide") }), stripes up: \(n { l, o in l == 900 && o.contains("hide-eye") })"
}
func leaked(_ how: String) { note("LEAK in \(how); \(up())") }

// ---------- Hide's helper ----------
final class Hide { let p = Process(), i = Pipe(), o = Pipe(); var heard = ""
  init(_ args: [String]) { p.executableURL = URL(fileURLWithPath: helper); p.arguments = args; p.standardInput = i; p.standardOutput = o
    o.fileHandleForReading.readabilityHandler = { h in let d = h.availableData; if d.isEmpty { h.readabilityHandler = nil; return } // it quit: a closed pipe would call this forever
      let s = String(decoding: d, as: UTF8.self); DispatchQueue.main.async { self.heard += s } }; try! p.run() }
  func tell(_ o: [String: Any]) { i.fileHandleForWriting.write(try! JSONSerialization.data(withJSONObject: o) + Data([10])) }
  func end() { try? i.fileHandleForWriting.close(); p.waitUntilExit() } }
func shape(_ id: String, _ kind: String, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ more: [String: Any] = [:]) -> [String: Any] { ["id": id, "kind": kind, "display": Int(main), "x": x, "y": y, "w": w, "h": h, "r": 10].merging(more) { $1 } }
let whole = [shape("a", "box", X - 6, Y - 6, W + 12, H + 12)]
// Four on top of each other: each one's picture is over another's cover.
let pile = [shape("a", "box", X - 6, Y - 6, W + 12, H + 12), shape("b", "box", X + 40, Y + 20, 160, 110), shape("c", "oval", X + 60, Y + 10, 180, 150), shape("d", "box", X + 20, Y + 30, 220, 120)]
let brush = [shape("e", "brush", X - 60, Y + 20, W + 120, 140, ["size": 140, "pts": [X + 10, Y + 90, X + 100, Y + 90, X + 200, Y + 90, X + W - 10, Y + 90]])]

let mission = CommandLine.arguments.count > 3 // Mission Control and full screen, which take over the screen: only on GitHub's Macs
if mission && !github { print("Only on GitHub's Macs."); exit(0) }
func nap(_ s: Double) async { try? await Task.sleep(nanoseconds: UInt64(s * 1e9)) }
Task { @MainActor in
  do {
    let conf = SCStreamConfiguration(); let real = CGDisplayCopyDisplayMode(main)!; conf.width = real.pixelWidth; conf.height = real.pixelHeight; /* any bigger, and macOS 26 leaves the rest empty */ conf.showsCursor = false
    func shot(_ f: SCContentFilter) async throws -> CGImage { try await SCScreenshotManager.captureImage(contentFilter: f, configuration: conf) }
    func filters() async throws -> [(String, SCContentFilter)] {
      let c = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true), d = c.displays.first { $0.displayID == main }!
      return [("all but no windows", SCContentFilter(display: d, excludingWindows: [])), ("all but no apps", SCContentFilter(display: d, excludingApplications: [], exceptingWindows: [])),
              ("every app", SCContentFilter(display: d, including: c.applications, exceptingWindows: [])), ("every window", SCContentFilter(display: d, including: c.windows))]
    }
    secret.orderFrontRegardless()
    let mid = CGRect(x: X + 14, y: Y + 34, width: W - 28, height: H - 68)
    var there = Edges(); for _ in 0..<10 where there.lines <= 3 { await nap(0.4); there = edges(try await shot(try await filters()[0].1), mid) }
    say(there.lines > 3 && there.step > 200, "the stripes are there to be seen (\(there.step), \(there.lines))")
    guard there.lines > 3 else { exit(1) } // nothing below would mean anything

    for (name, list, area) in mission ? [] : [("a box", whole, CGRect(x: X, y: Y, width: W, height: H)), ("four on top of each other", pile, CGRect(x: X, y: Y, width: W, height: H)), ("a brush line", brush, mid)] {
      for mode in name == "a box" ? ["blur", "blocks", "solid"] : ["blur"] {
        let h = Hide([]); h.tell(["op": "look", "look": mode, "color": "#20242C"]); h.tell(["op": "shapes", "shapes": list]); await nap(1.1)
        say(h.heard.contains("\"on\":true"), "\(name), \(mode): your picture of it is on")
        let fs = try await filters()
        for (n, f) in fs { var worst = Edges(); for k in 0..<3 { let i = try await shot(f), e = edges(i, area); if e.lines >= 3 { keep(i, "LEAK \(name)"); leaked("a screenshot of \(n)") }; worst.add(e); if k == 0 && n == fs[0].0 { keep(i, "\(name) \(mode)") } }; say(worst.lines < 3 && (mode != "solid" || worst.step == 0), "\(name), \(mode): a screenshot of \(n) has nothing in it (\(worst.step), \(worst.lines))") }
        if mode == "blur" {
          let outs = fs.prefix(2).map { _ in Out(area) }, live = zip(fs, outs).map { SCStream(filter: $0.0.1, configuration: conf, delegate: nil) }
          for (s, o) in zip(live, outs) { try s.addStreamOutput(o, type: .screen, sampleHandlerQueue: DispatchQueue(label: "s")); try await s.startCapture() }
          await nap(1.2)
          // Dragged and resized while it's being watched.
          for k in 0..<30 { h.tell(["op": "set", "shape": shape("z", "box", X + CGFloat(k), Y + 5, 90 + CGFloat(k) * 3, 80)]); await nap(0.016) }
          h.tell(["op": "peek", "ms": 200]); await nap(0.6)
          for s in live { try await s.stopCapture() }
          for (o, f) in zip(outs, fs) { say(o.n > 5 && o.most.lines < 3, "\(name): a live share of \(f.0) has nothing in it (\(o.n) frames, \(o.odd) with something, \(o.most.step), \(o.most.lines))") }
        }
        if name == "a box" && mode == "blur" { say(secret.occlusionState.contains(.visible), "the window underneath still draws") }
        h.end()
      }
    }
    if !mission {
    // The picture you get, captured too for once: it has to be the same as what it covers.
    secret.orderFrontRegardless()
    let h = Hide(["--seen"]); h.tell(["op": "look", "look": "solid", "color": "#C02020"]); h.tell(["op": "shapes", "shapes": whole]); await nap(1.2)
    let seen = try await shot(try await filters()[0].1), e = edges(seen, mid); keep(seen, "what you see")
    say(e.lines > 3 && e.step > 200, "you still see the stripes, sharp (\(e.step))")
    h.tell(["op": "drop", "id": "a"]); await nap(0.6)
    say(edges(try await shot(try await filters()[0].1), mid).lines > 3, "taken away, it's gone")
    h.end()
    }
    // Mission Control shrinks every window and moves it out from under what's covering it. Only on GitHub's Macs: it takes over the screen.
    if mission {
      secret.orderFrontRegardless()
      let plain = NSWindow(contentRect: NSRect(x: 420, y: 200, width: 500, height: 320), styleMask: [.titled], backing: .buffered, defer: false)
      plain.contentView = Stripes(frame: NSRect(x: 0, y: 0, width: 500, height: 320)); plain.orderFrontRegardless()
      let h = Hide([]); h.tell(["op": "shapes", "shapes": whole + [shape("p", "box", 410, D.height - 200 - 330, 520, 340)]]); await nap(1)
      func all(_ i: CGImage, _ n: String) { try? NSBitmapImageRep(cgImage: i).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: CommandLine.arguments[2] + "/hide-mission " + n + ".png")) }
      all(try await shot(try await filters()[0].1), "before")
      let m = Process(); m.executableURL = URL(fileURLWithPath: "/usr/bin/open"); m.arguments = ["-a", "Mission Control"]; try m.run()
      var worst = Edges(); let everywhere = CGRect(x: 0, y: 30, width: D.width, height: D.height - 60)
      for k in 0..<12 { let i = try await shot(try await filters()[0].1); let e = edges(i, everywhere); worst.add(e); all(i, "\(k)"); await nap(0.12) }
      print("note  in Mission Control: \(worst.step), \(worst.lines)")
      try? { let m = Process(); m.executableURL = URL(fileURLWithPath: "/usr/bin/open"); m.arguments = ["-a", "Mission Control"]; try m.run() }(); await nap(1.5)
      // Another Space, by way of full screen: the stripes fill it, so there's something to hide wherever the covers are.
      secret.orderOut(nil); app.setActivationPolicy(.regular); app.activate(ignoringOtherApps: true)
      final class Wide: NSView { var clicks = 0; override func mouseDown(with e: NSEvent) { clicks += 1 }; override func acceptsFirstMouse(for e: NSEvent?) -> Bool { true }
        override func draw(_ r: NSRect) { NSColor.black.setFill(); bounds.fill(); NSColor.white.setFill(); var x: CGFloat = 0; while x < bounds.width { NSRect(x: x, y: 0, width: 2, height: bounds.height).fill(); x += 4 } } }
      let full = NSWindow(contentRect: NSRect(x: 0, y: 0, width: D.width, height: D.height - 60), styleMask: [.titled, .resizable], backing: .buffered, defer: false)
      full.collectionBehavior = [.fullScreenPrimary]; let wide = Wide(); full.contentView = wide; plain.orderOut(nil); full.makeKeyAndOrderFront(nil)
      h.tell(["op": "shapes", "shapes": whole]); await nap(1.5)
      func click(_ x: CGFloat, _ y: CGFloat) async -> Bool { let was = wide.clicks; for t in [CGEventType.leftMouseDown, .leftMouseUp] { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)?.post(tap: .cghidEventTap); await nap(0.1) }; await nap(0.2); return wide.clicks > was }
      if await click(X + W + 60, Y + 40) { let through = await click(X + W / 2, Y + 40); say(through, "a click goes through a cover") } else { print("note  this Mac won't take a test click") }
      let area = CGRect(x: X, y: Y, width: W, height: H), o = Out(area), s = SCStream(filter: try await filters()[0].1, configuration: conf, delegate: nil)
      try s.addStreamOutput(o, type: .screen, sampleHandlerQueue: DispatchQueue(label: "s")); try await s.startCapture()
      for k in 0..<4 { note("full screen \(k % 2 == 0 ? "in" : "out")"); full.toggleFullScreen(nil)
        for _ in 0..<8 { let i = try await shot(try await filters()[0].1), e = edges(i, area); if e.lines >= 3 { keep(i, "LEAK full screen \(k)"); leaked("a screenshot") }; await nap(0.1) }
        await nap(1) }
      try await s.stopCapture()
      say(o.n > 5 && o.odd == 0 && !diary.contains { $0.contains("LEAK in a screenshot") }, "in and out of full screen, nothing in a live share or a screenshot (\(o.n) frames, \(o.odd) with something, \(o.most.step), \(o.most.lines))")
      full.orderOut(nil); h.end()
    }
    if diary.contains(where: { $0.contains("LEAK") }) { print("      What happened when:\n        " + diary.prefix(60).joined(separator: "\n        ")) }
    if !over.isEmpty { print("      Drawn over the covers meanwhile: \(over.sorted().joined(separator: "; "))") }
  } catch { say(false, "\(error)") }
  exit(bad == 0 ? 0 : 1)
}
app.run()
