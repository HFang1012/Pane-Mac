// Which kinds of window stay up in a capture while the screen goes in and out of full screen? One of each, side by side over the same
// stripes, watched by one live share. Only on GitHub's Macs: it takes over the screen. Built and run by .github/workflows/spaces.yml.
import AppKit
import ScreenCaptureKit
setbuf(stdout, nil)
let app = NSApplication.shared, D = CGDisplayBounds(CGMainDisplayID()), args = CommandLine.arguments
guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] != nil else { print("Only on GitHub's Macs."); exit(0) }
typealias B = NSWindow.CollectionBehavior
let all: B = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
struct Kind { var name: String, level = 3000, traits: B = all, picture = false, space: Int32? = nil, opaque = false, other = false }
let kinds = [
  Kind(name: "as Hide's, on its own"), Kind(name: "a Space of its own, 100", space: 100), Kind(name: "a Space of its own, 100, with a picture", picture: true, space: 100),
  Kind(name: "another program's window, lifted there", space: 100, other: true), Kind(name: "another program's, not lifted", other: true),
]
func area(_ i: Int) -> CGRect { CGRect(x: 40 + CGFloat(i % 4) * 230, y: 120 + CGFloat(i / 4) * 150, width: 200, height: 120) } // from the top left

if args.last == "other" { // a window of another program's, as Pane's drawing layer is to Hide's helper. It says its number, over a cover of the third kind too
  app.setActivationPolicy(.accessory); var keep: [NSWindow] = []
  for r in [area(3), area(4), area(2).insetBy(dx: 60, dy: 30)] { let w = NSPanel(contentRect: NSRect(x: r.minX, y: D.height - r.maxY, width: r.width, height: r.height), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    w.isOpaque = false; w.backgroundColor = .systemBlue; w.ignoresMouseEvents = true; w.hidesOnDeactivate = false; w.level = NSWindow.Level(rawValue: 3010); w.collectionBehavior = all; w.orderFrontRegardless(); keep.append(w); print(w.windowNumber) }
  app.run()
}
if args.last == "covers" { // the covers' own process
  app.setActivationPolicy(.accessory)
  let sky = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)
  func f<T>(_ n: String, _ t: T.Type) -> T { unsafeBitCast(dlsym(sky, n)!, to: t) }
  let conn = f("SLSMainConnectionID", (@convention(c) () -> Int32).self)()
  func ownSpace(_ level: Int32, _ w: [Int]) {
    let s = f("SLSSpaceCreate", (@convention(c) (Int32, Int32, CFDictionary?) -> Int32).self)(conn, 1, nil)
    _ = f("SLSSpaceSetAbsoluteLevel", (@convention(c) (Int32, Int32, Int32) -> Int32).self)(conn, s, level)
    _ = f("SLSShowSpaces", (@convention(c) (Int32, CFArray) -> Int32).self)(conn, [s] as CFArray)
    print("  lifted \(w) to \(level): ", f("SLSSpaceAddWindowsAndRemoveFromSpaces", (@convention(c) (Int32, Int32, CFArray, Int32) -> Int32).self)(conn, s, w as CFArray, 7))
  }
  var keep: [NSWindow] = []
  func panel(_ r: CGRect, _ k: Kind, _ c: NSColor, _ up: Int) -> NSPanel {
    let w = NSPanel(contentRect: NSRect(x: r.minX, y: D.height - r.maxY, width: r.width, height: r.height), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    w.isOpaque = k.opaque; w.backgroundColor = c; w.hasShadow = false; w.ignoresMouseEvents = true; w.hidesOnDeactivate = false; w.animationBehavior = .none
    w.level = NSWindow.Level(rawValue: k.level + up); w.collectionBehavior = k.traits; keep.append(w); return w
  }
  let o = Process(), pipe = Pipe(); o.executableURL = Bundle.main.executableURL; o.arguments = ["run", args[2], "other"]; o.standardOutput = pipe; try! o.run(); Thread.sleep(forTimeInterval: 1)
  let theirs = String(decoding: pipe.fileHandleForReading.availableData, as: UTF8.self).split(separator: "\n").compactMap { Int($0) }
  signal(SIGTERM) { _ in kill(0, SIGKILL) }
  for (i, k) in kinds.enumerated() where !k.other {
    let c = panel(area(i), k, .systemRed, 0); c.orderFrontRegardless(); var mine: [NSWindow] = [c]
    if k.picture { let p = panel(area(i).insetBy(dx: 2, dy: 2), k, .systemGreen, 1); p.alphaValue = 0.99; p.sharingType = .none; p.orderFrontRegardless(); mine.append(p) }
    if let l = k.space { ownSpace(l, mine.map { $0.windowNumber } + (k.picture ? [theirs[2]] : [])) }
  }
  ownSpace(100, [theirs[0]])
  app.run()
}

app.setActivationPolicy(.regular)
final class Wide: NSView { override func draw(_ r: NSRect) { NSColor.black.setFill(); bounds.fill(); NSColor.white.setFill(); var x: CGFloat = 0; while x < bounds.width { NSRect(x: x, y: 0, width: 2, height: bounds.height).fill(); x += 4 } } }
// How often it goes up and down within 16 pixels, along a few rows of an area. A cover's flat.
final class Out: NSObject, SCStreamOutput { var n = 0, first = [Int](repeating: 0, count: kinds.count), odd = [Int](repeating: 0, count: kinds.count), saved = 0, armed = false, name = ""
  func stream(_ s: SCStream, didOutputSampleBuffer b: CMSampleBuffer, of t: SCStreamOutputType) {
    guard armed, let p = b.imageBuffer else { return }; n += 1
    CVPixelBufferLockBaseAddress(p, .readOnly); let base = CVPixelBufferGetBaseAddress(p)!.assumingMemoryBound(to: UInt8.self), row = CVPixelBufferGetBytesPerRow(p), k = CGFloat(CVPixelBufferGetWidth(p)) / D.width; var any = false
    for i in kinds.indices { let a = area(i).insetBy(dx: 8, dy: 8); var worst = 0
      for y in stride(from: a.minY, to: a.maxY, by: 20) { var last: [Int] = [], up = false; let x0 = Int(a.minX * k), x1 = Int(a.maxX * k), r = Int(y * k) * row
        for x in x0..<x1 { let d = Int(base[r + x * 4 + 1]) - Int(base[r + (x + 1) * 4 + 1]); if abs(d) > 12, (d > 0) != up || last.isEmpty { up = d > 0; last.append(x) }; while let f = last.first, x - f > 16 { last.removeFirst() }; worst = max(worst, last.count) } }
      if worst >= 3 { odd[i] += 1; any = true } }
    CVPixelBufferUnlockBaseAddress(p, .readOnly)
    if any && n % 6 == 0 && saved < 8 { saved += 1; let c = CIImage(cvPixelBuffer: p); if let i = CIContext().createCGImage(c, from: c.extent) { try? NSBitmapImageRep(cgImage: i).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: args[2] + "/hide-spaces \(name) \(saved).png")) } }
  } }
Task { @MainActor in
  func nap(_ s: Double) async { try? await Task.sleep(nanoseconds: UInt64(s * 1e9)) }
  do {
    let full = NSWindow(contentRect: NSRect(x: 0, y: 0, width: D.width, height: D.height - 60), styleMask: [.titled, .resizable], backing: .buffered, defer: false)
    full.collectionBehavior = [.fullScreenPrimary]; full.contentView = Wide(); full.makeKeyAndOrderFront(nil); app.activate(ignoringOtherApps: true)
    let c = Process(); c.executableURL = Bundle.main.executableURL; c.arguments = ["run", args[2], "covers"]; try c.run(); await nap(2)
    let conf = SCStreamConfiguration(), m = CGDisplayCopyDisplayMode(CGMainDisplayID())!; conf.width = m.pixelWidth; conf.height = m.pixelHeight; conf.showsCursor = false; conf.pixelFormat = kCVPixelFormatType_32BGRA; conf.minimumFrameInterval = CMTime(value: 1, timescale: 60)
    let s = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false), d = s.displays.first { $0.displayID == CGMainDisplayID() }!, o = Out()
    let st = SCStream(filter: SCContentFilter(display: d, excludingWindows: []), configuration: conf, delegate: nil); try st.addStreamOutput(o, type: .screen, sampleHandlerQueue: DispatchQueue(label: "s")); try await st.startCapture(); await nap(1)
    for way in ["in", "out", "in again", "out again"] { o.name = way; o.saved = 0; o.n = 0; o.odd = o.odd.map { _ in 0 }; o.armed = true; full.toggleFullScreen(nil); await nap(2.5); o.armed = false
      if way == "in" { let i = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: d, excludingWindows: []), configuration: conf); try? NSBitmapImageRep(cgImage: i).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: args[2] + "/hide-spaces settled.png")) }
      print("full screen \(way), \(o.n) frames:"); for (i, k) in kinds.enumerated() { print("  \(o.odd[i] == 0 ? "stays " : "LEAKS ") \(o.odd[i])  \(k.name)") } }
    c.terminate()
  } catch { print("FAIL  \(error)") }
  exit(0)
}
app.run()
