// Tweak's native helper. Pane runs it for the two things Electron can't do on its own:
//
//   pane-files hover <panePid>     Reads "x y" lines on stdin. For each, answers with one JSON line: the file
//                                  under that screen point on the desktop, in a Finder window or in any app's
//                                  Open/Save dialog (its path and its frame on screen), or {} for none. Uses
//                                  Accessibility, which Pane has. "items x y" answers with every file showing in
//                                  the list under that point, and which ones are selected there.
//   pane-files media '<json>'      Trims, crops, rotates, flips, mutes or quiets a video or a song, or pulls the
//                                  sound out of a video, with AVFoundation. Prints {"progress":0.4} lines while
//                                  it works and {"ok":true} or {"error":"…"} at the end. "size" makes it smaller:
//                                  "smaller" is HEVC video at ~0.1 bits a pixel / 96 kbps sound, "smallest" caps video
//                                  at 960×540 and ~0.06 bits a pixel, and sound at 64 kbps.
//   pane-files frame <in> <sec> <out.png>   Saves one frame of a video as a picture.
//   pane-files frames <in> <outdir>          Every frame of a picture (a GIF's or APNG's frames, an icon's sizes, a
//                                            TIFF's pages) as PNGs in outdir. Prints {"count":n,"frames":[…]}; one
//                                            frame prints just {"count":1} and writes nothing.
//   pane-files assemble '<json>'             The other way: PNGs (with delays, or @2x sizes) into one animated GIF or
//                                            PNG, an icon (ICNS, ICO), or a TIFF or PDF of pages.
//   pane-files probe <in>                    A video's or song's size, frame rate and bit rates, for size estimates.
//   pane-files wifi scan                     Plugin's Wi-Fi list: {"wifi":[{device,ssid,current}],"networks":[{ssid,rssi,secure,device}],"named":bool}.
//                                            macOS hides network names from apps without Location access (named:false).
//   pane-files wifi join                     Reads {"device","ssid","password"} from stdin and joins that network.
//   pane-files tap                           Plugin's per-app volume. Reads lines on stdin: "pids <pid>…" (the app's
//                                            processes) and "gain <0…2>". Taps those processes' sound (Core Audio
//                                            process taps, macOS 14.2+), mutes the original and plays it back at that
//                                            gain. Prints {"tapped":n,"peak":x} once a second. Quits when stdin closes,
//                                            and macOS removes the tap with it, so the app's sound is back as it was.
//   pane-files windows <panePid>             Plugin's eyes. Reads one command a line on stdin and answers each with
//                                            one JSON line (see windowsServe): the windows on screen, front to back,
//                                            the apps that are running, and hiding or showing apps for Focus mode.
//
// "quality" (0…1) for media squeezes continuously; 1 is as it is. Pane's editor estimates the result with the
// same numbers (edit.js, mediaEstimate), so keep the two in step.
//
// Built by scripts/native.js (and by Pane itself the first time, while you're working on it).
import Cocoa
import AVFoundation
import UniformTypeIdentifiers
import CoreWLAN
import CoreAudio
import CoreLocation

setvbuf(stdout, nil, _IOLBF, 0)

func emit(_ obj: [String: Any]) {
  if let data = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: data, encoding: .utf8) { print(s) }
}

// ---------- hover: what file is under the pointer ----------

func attr(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
  var v: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
func role(_ e: AXUIElement) -> String { (attr(e, kAXRoleAttribute) as? String) ?? "" }
func frameOf(_ e: AXUIElement) -> CGRect? {
  guard let p = attr(e, kAXPositionAttribute), let s = attr(e, kAXSizeAttribute),
        CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
  var pt = CGPoint.zero, sz = CGSize.zero
  AXValueGetValue(p as! AXValue, .cgPoint, &pt)
  AXValueGetValue(s as! AXValue, .cgSize, &sz)
  return CGRect(origin: pt, size: sz)
}
// Finder hands out file reference URLs (file:///.file/id=…); turn them into real paths.
func filePath(_ e: AXUIElement) -> String? {
  guard let v = attr(e, kAXURLAttribute) else { return nil }
  var url: URL?
  if let u = v as? NSURL { url = u.filePathURL } else if let s = v as? String { url = URL(string: s) }
  guard let u = url, u.isFileURL else { return nil }
  let path = u.path
  return path.isEmpty || path == "/" ? nil : path
}
// Column views (in Finder and in Open/Save dialogs) keep each column's list under AXContents, not AXChildren.
func children(_ e: AXUIElement) -> [AXUIElement] {
  for name in ["AXVisibleRows", kAXVisibleChildrenAttribute, kAXChildrenAttribute, "AXContents"] {
    if let kids = attr(e, name) as? [AXUIElement], !kids.isEmpty { return kids }
  }
  return []
}
// A file anywhere inside a list row (its icon or its name cell carries the URL).
func pathInside(_ e: AXUIElement, depth: Int) -> String? {
  if let p = filePath(e) { return p }
  if depth <= 0 { return nil }
  for k in (attr(e, kAXChildrenAttribute) as? [AXUIElement]) ?? [] {
    if let p = pathInside(k, depth: depth - 1) { return p }
  }
  return nil
}

struct Hit { let path: String; let frame: CGRect }

// Our own hit-test: walk down only into elements whose frame holds the point. The system-wide
// AXUIElementCopyElementAtPosition would find Pane's own targeting layer, which sits on top of everything.
func descend(_ e: AXUIElement, _ pt: CGPoint, _ depth: Int) -> Hit? {
  if depth > 16 { return nil }
  for k in children(e).reversed() { // later children are drawn on top
    let f = frameOf(k)
    if let f = f, !f.insetBy(dx: -1, dy: -1).contains(pt) { continue }
    let r = role(k)
    if r == "AXRow" || r == "AXCell" {
      if let p = pathInside(k, depth: 4), let f = f { return Hit(path: p, frame: f) }
    }
    // A column view's item: a small group of the file's icon and its name (which carries the URL).
    if r == "AXGroup", let f = f, f.height < 120 {
      if let p = (attr(k, kAXChildrenAttribute) as? [AXUIElement])?.lazy.compactMap({ filePath($0) }).first { return Hit(path: p, frame: f) }
    }
    if let hit = descend(k, pt, depth + 1) { return hit }
    if let p = filePath(k), let f = f { return Hit(path: p, frame: f) }
  }
  return nil
}

// Every file showing in a list, for dragging a box around several. Walks like descend, but into everything
// that's on screen (`clip`) instead of only what's under one point.
func collect(_ e: AXUIElement, clip: CGRect, _ depth: Int, _ out: inout [Hit]) {
  if depth > 16 || out.count >= 3000 { return }
  for k in children(e) {
    let f = frameOf(k)
    if let f = f, !f.intersects(clip) { continue }
    let r = role(k)
    if r == "AXRow" || r == "AXCell", let f = f, let p = pathInside(k, depth: 4) { out.append(Hit(path: p, frame: f)); continue }
    if r == "AXGroup", let f = f, f.height < 120,
       let p = (attr(k, kAXChildrenAttribute) as? [AXUIElement])?.lazy.compactMap({ filePath($0) }).first { out.append(Hit(path: p, frame: f)); continue }
    let before = out.count
    collect(k, clip: clip, depth + 1, &out)
    if out.count == before, let p = filePath(k), let f = f { out.append(Hit(path: p, frame: f)) }
  }
}
// The innermost scrolling list under the point: a Finder window's files and not its sidebar, or one column.
func listAt(_ e: AXUIElement, _ pt: CGPoint, _ depth: Int = 0) -> AXUIElement? {
  if depth > 12 { return nil }
  for k in children(e).reversed() {
    if let f = frameOf(k), !f.contains(pt) { continue }
    if let deeper = listAt(k, pt, depth + 1) { return deeper }
    if role(k) == "AXScrollArea" { return k }
  }
  return nil
}
// What's already selected in that list, scrolled out of sight or not.
func selectedIn(_ e: AXUIElement, _ depth: Int = 0) -> [String] {
  for name in [kAXSelectedRowsAttribute, kAXSelectedChildrenAttribute] {
    if let kids = attr(e, name) as? [AXUIElement], !kids.isEmpty {
      let paths = kids.compactMap { pathInside($0, depth: 4) }
      if !paths.isEmpty { return paths }
    }
  }
  if depth >= 4 { return [] }
  for k in children(e) where ["AXOutline", "AXTable", "AXList", "AXBrowser", "AXGroup", "AXScrollArea"].contains(role(k)) {
    let got = selectedIn(k, depth + 1)
    if !got.isEmpty { return got }
  }
  return []
}

// Sandboxed apps' Open/Save dialogs are drawn by this service, in a window it owns, on the app's behalf.
let panelService = "com.apple.appkit.xpc.openAndSavePanelService"
// Open/Save dialogs that aren't sheets float at the modal-panel level.
let modalPanelLayer = Int(CGWindowLevelForKey(.modalPanelWindow))

// The window in front at this point that isn't Pane's.
func windowAt(_ pt: CGPoint, skip: Set<pid_t>) -> (pid: pid_t, layer: Int, bounds: CGRect)? {
  guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] else { return nil }
  for w in list {
    guard let pid = w[kCGWindowOwnerPID as String] as? pid_t, !skip.contains(pid) else { continue }
    if let a = w[kCGWindowAlpha as String] as? Double, a < 0.05 { continue }
    // The Window Server's own surfaces are never what you're pointing at. One of them ("underbelly") lies
    // over the top ~100 points of the screen, just above the desktop's icons, and hid the top row from Tweak.
    if (w[kCGWindowOwnerName as String] as? String) == "Window Server" { continue }
    guard let bd = w[kCGWindowBounds as String] as? NSDictionary, let b = CGRect(dictionaryRepresentation: bd as CFDictionary),
          b.contains(pt) else { continue }
    let layer = (w[kCGWindowLayer as String] as? Int) ?? 0
    // Floating windows are looked through: the menu bar, the Dock (whose window spans the whole screen),
    // see-through overlays like the screenshot tool's, other apps' panels. Files live in normal windows,
    // on the desktop, and in Open/Save dialogs (which float a little).
    if layer > 0 && layer != modalPanelLayer && layer != modalPanelLayer + 1 { continue }
    return (pid, layer, b)
  }
  return nil
}

func near(_ a: CGRect, _ b: CGRect) -> Bool {
  abs(a.minX - b.minX) < 3 && abs(a.minY - b.minY) < 3 && abs(a.width - b.width) < 3 && abs(a.height - b.height) < 3
}

// An app's windows and the sheets hanging off them (an Open/Save sheet is a child of its window). Some apps
// (Discord, and others built on Electron) list no windows at all while a sheet is up, but their focused
// window is the sheet itself.
func windowsAndSheets(_ app: AXUIElement) -> [AXUIElement] {
  var out: [AXUIElement] = []
  var tops = (attr(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []
  if let f = attr(app, kAXFocusedWindowAttribute), CFGetTypeID(f) == AXUIElementGetTypeID() { tops.append(f as! AXUIElement) }
  for w in tops {
    out.append(w)
    for k in (attr(w, kAXChildrenAttribute) as? [AXUIElement]) ?? [] where role(k) == "AXSheet" { out.append(k) }
  }
  return out
}
func isFileDialog(_ e: AXUIElement) -> Bool {
  let sub = (attr(e, kAXSubroleAttribute) as? String) ?? ""
  return role(e) == "AXSheet" || sub == "AXDialog" || sub == "AXSystemDialog"
}

// The Accessibility element for an on-screen window in some app other than Finder: only an Open/Save dialog
// (a sheet or a dialog) counts, so Pane never walks a whole browser page or document looking for files.
func dialogElement(pid: pid_t, bounds: CGRect) -> AXUIElement? {
  let owner = NSRunningApplication(processIdentifier: pid)
  let isService = owner?.bundleIdentifier == panelService
  var apps: [pid_t] = [pid]
  // The service's window holds a view of the dialog that's read through the app it's for, which is in front.
  if isService, let front = NSWorkspace.shared.frontmostApplication?.processIdentifier, front != pid { apps.insert(front, at: 0) }
  for p in apps {
    let app = AXUIElementCreateApplication(p)
    for w in windowsAndSheets(app) {
      guard let f = frameOf(w), near(f, bounds) else { continue }
      if isService || isFileDialog(w) { return w }
    }
  }
  return nil
}

func hover(panePid: pid_t) {
  var skip: Set<pid_t> = [getpid()]
  if panePid > 0 { skip.insert(panePid) }
  while let line = readLine() {
    let wantsItems = line.hasPrefix("items ")
    let parts = line.split(separator: " ").compactMap { Double($0) }
    guard parts.count >= 2 else { emit([:]); continue }
    let pt = CGPoint(x: parts[0], y: parts[1])
    // PANE_HOVER_DESKTOP looks only at the desktop's icons, whatever is in front (for testing).
    let forceDesktop = ProcessInfo.processInfo.environment["PANE_HOVER_DESKTOP"] != nil
    let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first
    // PANE_HOVER_FINDER does the same with Finder's front window, even on another Space.
    typealias Win = (pid: pid_t, layer: Int, bounds: CGRect)
    let forced: Win? = ProcessInfo.processInfo.environment["PANE_HOVER_FINDER"] == nil ? nil : finder.flatMap { f in
      windowsAndSheets(AXUIElementCreateApplication(f.processIdentifier)).lazy.compactMap { frameOf($0) }.first.map { (pid: f.processIdentifier, layer: 0, bounds: $0) }
    }
    guard let win: Win = forceDesktop ? (pid: finder?.processIdentifier ?? 0, layer: -1, bounds: CGRect.null) : forced ?? windowAt(pt, skip: skip) else { emit([:]); continue }
    // Where files could be: the desktop's icons, a Finder window, or another app's Open/Save dialog.
    var roots: [AXUIElement] = []
    if let finder = finder, win.pid == finder.processIdentifier {
      let app = AXUIElementCreateApplication(finder.processIdentifier)
      if win.layer < 0 {
        // The desktop: Finder's scroll area of icons (not one of its AXWindows).
        roots = ((attr(app, kAXChildrenAttribute) as? [AXUIElement]) ?? []).filter { role($0) == "AXScrollArea" }
      } else if let w = windowsAndSheets(app).first(where: { frameOf($0).map { near($0, win.bounds) } ?? false }) {
        roots = [w]
      }
    } else if win.layer >= 0, let d = dialogElement(pid: win.pid, bounds: win.bounds) {
      // Another app asking for a file: its Open/Save dialog lists files much like a Finder window.
      roots = [d]
    }
    if wantsItems {
      var found: [Hit] = [], selected: [String] = []
      for r in roots {
        // A Finder window's title bar, toolbar or an empty edge isn't over a list: nothing to pick from there.
        guard let list = win.layer < 0 ? r : listAt(r, pt) else { continue }
        var clip = frameOf(list) ?? .infinite
        if win.layer >= 0 { clip = clip.intersection(win.bounds) }
        collect(list, clip: clip, 0, &found)
        selected += selectedIn(list)
      }
      emit(["desktop": win.layer < 0, "selected": selected, "items": found.map { h -> [String: Any] in
        ["path": h.path, "x": h.frame.minX, "y": h.frame.minY, "w": h.frame.width, "h": h.frame.height, "dir": isFolder(h.path)]
      }])
      continue
    }
    if let h = roots.lazy.compactMap({ descend($0, pt, 0) }).first {
      emit(["path": h.path, "x": h.frame.minX, "y": h.frame.minY, "w": h.frame.width, "h": h.frame.height, "dir": isFolder(h.path), "desktop": win.layer < 0])
    } else {
      emit([:])
    }
  }
}
func isFolder(_ path: String) -> Bool {
  var isDir: ObjCBool = false
  FileManager.default.fileExists(atPath: path, isDirectory: &isDir)
  return isDir.boolValue || NSWorkspace.shared.isFilePackage(atPath: path)
}

// ---------- media: video and sound ----------

struct MediaOpts: Decodable {
  let input: String
  let output: String
  let format: String // mp4 mov m4v gif | m4a wav aiff caf
  var start: Double?
  var end: Double?
  var crop: [Double]? // x y w h, in the video's upright pixels
  var rotate: Int? // extra quarter turns clockwise: 90 180 270
  var flipH: Bool?
  var flipV: Bool?
  var volume: Double? // 0…1
  var mute: Bool?
  var gifFps: Double?
  var gifWidth: Double?
  var size: String? // full | smaller | smallest: how hard to squeeze the file (older; quality wins)
  var quality: Double? // 0…1: how much to keep. 1 is as it is
  // Worked out by the editor (edit.js, mediaPlan), so its estimate and what comes out are the same sum:
  var codec: String? // hevc | hevc-slow | h264
  var videoBits: Double? // a second, of picture
  var audioBits: Int? // a second, of sound
  var maxSide: Double? // the longest side, at most (the short one keeps to 9/16 of it)
  var q: Double { quality ?? (size == "smallest" ? 0.15 : size == "smaller" ? 0.55 : 1) }
  var squeezed: Bool { videoBits != nil || q < 0.999 }
}

// What a squeeze keeps, from quality q (0…1), when it's asked for by quality alone.
func squeezeLongSide(_ q: Double) -> CGFloat? { q < 0.2 ? 960 : q < 0.45 ? 1280 : q < 0.7 ? 1920 : nil }
func squeezeBitsPerPixel(_ q: Double) -> Double { 0.025 + 0.2 * q }
func squeezeAudioRate(_ q: Double) -> Int { q < 0.25 ? 64000 : q < 0.5 ? 96000 : q < 0.75 ? 128000 : 160000 }

func fail(_ msg: String) -> Never { emit(["error": msg]); exit(1) }

func even(_ v: CGFloat) -> CGFloat { max(2, (v / 2).rounded(.down) * 2) }

// Move a transformed rectangle back so its top-left corner is at 0,0.
func normalized(_ t: CGAffineTransform, _ size: CGSize) -> (CGAffineTransform, CGSize) {
  let r = CGRect(origin: .zero, size: size).applying(t)
  return (t.concatenating(CGAffineTransform(translationX: -r.minX, y: -r.minY)), CGSize(width: abs(r.width), height: abs(r.height)))
}

func media(_ json: String) {
  guard let data = json.data(using: .utf8), let o = try? JSONDecoder().decode(MediaOpts.self, from: data) else { fail("Bad options.") }
  let inURL = URL(fileURLWithPath: o.input), outURL = URL(fileURLWithPath: o.output)
  let asset = AVURLAsset(url: inURL, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
  let duration = asset.duration
  guard duration.seconds > 0 else { fail("Pane can't read this file.") }
  let s = max(0, o.start ?? 0), e = min(duration.seconds, o.end ?? duration.seconds)
  guard e - s > 0.05 else { fail("The clip is too short.") }
  let range = CMTimeRange(start: CMTime(seconds: s, preferredTimescale: 600), end: CMTime(seconds: e, preferredTimescale: 600))

  let audioOut = ["m4a", "wav", "aiff", "caf"].contains(o.format)
  let comp = AVMutableComposition()
  let srcVideo = asset.tracks(withMediaType: .video).first
  var compVideo: AVMutableCompositionTrack?
  if !audioOut, let v = srcVideo {
    compVideo = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
    do { try compVideo?.insertTimeRange(range, of: v, at: .zero) } catch { fail("Couldn't read the video.") }
  }
  if !audioOut && srcVideo == nil { fail("This file has no picture.") }
  var compAudio: [AVMutableCompositionTrack] = []
  if o.mute != true || audioOut {
    for a in asset.tracks(withMediaType: .audio) {
      guard let t = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
      do { try t.insertTimeRange(range, of: a, at: .zero); compAudio.append(t) } catch {}
    }
  }
  if audioOut && compAudio.isEmpty { fail("This file has no sound.") }

  // Picture: upright it, crop, turn and flip, all in one transform.
  var videoComp: AVMutableVideoComposition?
  if let v = srcVideo, let cv = compVideo {
    var (t, size) = normalized(v.preferredTransform, v.naturalSize)
    if let c = o.crop, c.count == 4, c[2] > 4, c[3] > 4 {
      let x = max(0, min(CGFloat(c[0]), size.width - 4)), y = max(0, min(CGFloat(c[1]), size.height - 4))
      let w = min(CGFloat(c[2]), size.width - x), h = min(CGFloat(c[3]), size.height - y)
      t = t.concatenating(CGAffineTransform(translationX: -x, y: -y))
      size = CGSize(width: w, height: h)
    }
    let quarter = ((o.rotate ?? 0) % 360 + 360) % 360
    if quarter != 0 { (t, size) = normalizedAfter(t, size, CGAffineTransform(rotationAngle: CGFloat(quarter) * .pi / 180)) }
    if o.flipH == true { (t, size) = normalizedAfter(t, size, CGAffineTransform(scaleX: -1, y: 1)) }
    if o.flipV == true { (t, size) = normalizedAfter(t, size, CGAffineTransform(scaleX: 1, y: -1)) }
    // A hard squeeze also makes it smaller on screen: no bigger than 960×540, 1280×720 or 1920×1080.
    if o.squeezed, let cap = o.videoBits != nil ? o.maxSide.map({ CGFloat($0) }) : squeezeLongSide(o.q) {
      let long = max(size.width, size.height), short = min(size.width, size.height)
      let k = min(1, cap / long, cap * 9 / 16 / short)
      if k < 1 {
        t = t.concatenating(CGAffineTransform(scaleX: k, y: k))
        size = CGSize(width: size.width * k, height: size.height * k)
      }
    }
    let render = CGSize(width: even(size.width), height: even(size.height))
    let vc = AVMutableVideoComposition()
    vc.renderSize = render
    let fps = v.nominalFrameRate > 0 ? v.nominalFrameRate : 30
    vc.frameDuration = CMTime(value: 1, timescale: CMTimeScale(fps.rounded()))
    let ins = AVMutableVideoCompositionInstruction()
    ins.timeRange = CMTimeRange(start: .zero, duration: comp.duration)
    let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: cv)
    layer.setTransform(t, at: .zero)
    ins.layerInstructions = [layer]
    vc.instructions = [ins]
    videoComp = vc
  }

  var mix: AVMutableAudioMix?
  if let vol = o.volume, vol < 0.999, !compAudio.isEmpty {
    let m = AVMutableAudioMix()
    m.inputParameters = compAudio.map { t in
      let p = AVMutableAudioMixInputParameters(track: t)
      p.setVolume(Float(max(0, min(1, vol))), at: .zero)
      return p
    }
    mix = m
  }

  try? FileManager.default.removeItem(at: outURL)

  if o.format == "gif" { gif(comp, videoComp, o, outURL); return }

  // Smaller video: written frame by frame at a bit rate Pane picks (the export presets choose their own,
  // which barely shrinks anything).
  let fileType: AVFileType = audioOut ? .m4a : (o.format == "mov" ? .mov : o.format == "m4v" ? .m4v : .mp4)

  // Nothing to redraw (only trimmed, or moved to another of the same kinds of file): copy the frames and
  // sound as they are instead of encoding them again. For a big video that's seconds instead of minutes.
  let cropped = (o.crop?.count ?? 0) == 4 && (o.crop![2] > 4 && o.crop![3] > 4)
  let untouched = !cropped && ((o.rotate ?? 0) % 360 + 360) % 360 == 0 && o.flipH != true && o.flipV != true &&
    (o.volume ?? 1) >= 0.999 && !o.squeezed
  if untouched && ["mp4", "mov", "m4v", "m4a"].contains(o.format) {
    if let v = srcVideo { compVideo?.preferredTransform = v.preferredTransform } // a phone video stays upright
    if let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough), ex.supportedFileTypes.contains(fileType) {
      ex.outputURL = outURL
      ex.outputFileType = fileType
      let done = DispatchSemaphore(value: 0)
      ex.exportAsynchronously { done.signal() }
      while done.wait(timeout: .now() + 0.25) == .timedOut { emit(["progress": Double(ex.progress)]) }
      if ex.status == .completed { emit(["ok": true]); return }
      try? FileManager.default.removeItem(at: outURL) // couldn't copy as is: encode it the usual way below
      compVideo?.preferredTransform = .identity // the encoders below apply the turn themselves
    }
  }
  if !audioOut, let vc = videoComp, o.squeezed {
    let srcRate = Double(srcVideo?.estimatedDataRate ?? 0)
    let srcAudio = Double(asset.tracks(withMediaType: .audio).first?.estimatedDataRate ?? 0)
    squeezeVideo(comp, vc, mix, o, srcRate: srcRate, srcAudio: srcAudio, fileType: fileType, out: outURL)
    return
  }

  // wav / aiff / caf: make an m4a first, then afconvert turns it into plain samples.
  // A smaller m4a also goes through afconvert, which can set the bit rate (the export preset can't).
  let squeeze = o.format == "m4a" && o.squeezed
  let viaM4A = ["wav", "aiff", "caf"].contains(o.format) || squeeze
  let exportURL = viaM4A ? URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("pane-\(UUID().uuidString).m4a") : outURL
  let preset = audioOut ? AVAssetExportPresetAppleM4A : AVAssetExportPresetHighestQuality
  guard let ex = AVAssetExportSession(asset: comp, presetName: preset) else { fail("Can't save this kind of file.") }
  ex.outputURL = exportURL
  ex.outputFileType = fileType
  ex.videoComposition = videoComp
  ex.audioMix = mix
  ex.shouldOptimizeForNetworkUse = true
  let done = DispatchSemaphore(value: 0)
  ex.exportAsynchronously { done.signal() }
  while done.wait(timeout: .now() + 0.25) == .timedOut { emit(["progress": Double(ex.progress) * (viaM4A ? 0.8 : 1)]) }
  guard ex.status == .completed else { fail(ex.error?.localizedDescription ?? "Saving didn't work.") }

  if viaM4A {
    let srcAudio = Int(asset.tracks(withMediaType: .audio).first?.estimatedDataRate ?? 0)
    var rate = o.audioBits ?? squeezeAudioRate(o.q) // AAC won't go lower than 64 kbps for stereo here
    if srcAudio > 64000 { rate = min(rate, max(64000, srcAudio / 32000 * 32000)) } // never more than it had
    let kbps = String(rate)
    let fmt: [String] = squeeze ? ["-f", "m4af", "-d", "aac", "-b", kbps] : o.format == "wav" ? ["-f", "WAVE", "-d", "LEI16"] : o.format == "aiff" ? ["-f", "AIFF", "-d", "BEI16"] : ["-f", "caff", "-d", "LEI16"]
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/afconvert")
    p.arguments = fmt + [exportURL.path, outURL.path]
    do { try p.run(); p.waitUntilExit() } catch { fail("Couldn't convert the sound.") }
    try? FileManager.default.removeItem(at: exportURL)
    guard p.terminationStatus == 0 else { fail("Couldn't convert the sound.") }
  }
  emit(["ok": true])
}

// Reads the edited picture and sound (crop, turns, trim, volume all applied by the composition) and writes
// them again at a set bit rate, as HEVC or H.264, with AAC sound. The encoder is let look ahead, order frames as it
// likes and keep key frames ten seconds apart: about a third smaller for the same picture than left to itself.
func squeezeVideo(_ comp: AVComposition, _ vc: AVVideoComposition, _ mix: AVAudioMix?, _ o: MediaOpts, srcRate: Double, srcAudio: Double, fileType: AVFileType, out: URL) {
  let reader: AVAssetReader, writer: AVAssetWriter
  do { reader = try AVAssetReader(asset: comp); writer = try AVAssetWriter(outputURL: out, fileType: fileType) } catch { fail("Couldn't start making it smaller.") }
  let vOut = AVAssetReaderVideoCompositionOutput(videoTracks: comp.tracks(withMediaType: .video),
    videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
  vOut.videoComposition = vc
  vOut.alwaysCopiesSampleData = false
  reader.add(vOut)
  let aTracks = comp.tracks(withMediaType: .audio)
  var aOut: AVAssetReaderAudioMixOutput?
  if !aTracks.isEmpty {
    // Plain 44.1 kHz stereo samples, whatever the source was, so the AAC settings below always fit.
    let o = AVAssetReaderAudioMixOutput(audioTracks: aTracks, audioSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2,
      AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
    o.audioMix = mix
    reader.add(o)
    aOut = o
  }
  let w = vc.renderSize.width, h = vc.renderSize.height
  let fps = vc.frameDuration.seconds > 0 ? 1 / vc.frameDuration.seconds : 30
  var bitrate = max(300_000, Double(w * h) * fps * squeezeBitsPerPixel(o.q))
  if srcRate > 0 { bitrate = min(bitrate, max(300_000, srcRate * 0.95)) } // a squeeze never comes out bigger
  var aRate = squeezeAudioRate(o.q)
  if srcAudio > 64000 { aRate = min(aRate, max(64000, Int(srcAudio) / 32000 * 32000)) }
  if let v = o.videoBits { bitrate = max(20_000, v); aRate = max(64000, min(256000, o.audioBits ?? aRate)) }
  func videoSettings(_ codec: AVVideoCodecType, slow: Bool, tuned: Bool) -> [String: Any] {
    var how: [String: Any] = [AVVideoAverageBitRateKey: bitrate, AVVideoExpectedSourceFrameRateKey: fps]
    if tuned {
      how[AVVideoAllowFrameReorderingKey] = true
      how[AVVideoMaxKeyFrameIntervalDurationKey] = 10
      how[AVVideoMaxKeyFrameIntervalKey] = Int(fps * 10)
      if codec == .h264 { how[AVVideoProfileLevelKey] = AVVideoProfileLevelH264HighAutoLevel; how[AVVideoH264EntropyModeKey] = AVVideoH264EntropyModeCABAC }
      if !slow { how["LookAheadFrames"] = 20; how["SpatialAdaptiveQPLevel"] = -1 }
    }
    var all: [String: Any] = [AVVideoCodecKey: codec, AVVideoWidthKey: w, AVVideoHeightKey: h, AVVideoCompressionPropertiesKey: how]
    // macOS's own software encoder: many times slower than the chip's, and smaller again.
    if slow { all[AVVideoEncoderSpecificationKey] = ["EnableHardwareAcceleratedVideoEncoder": false, "RequireHardwareAcceleratedVideoEncoder": false, "EncoderID": "com.apple.videotoolbox.videoencoder.hevc.vcp"] }
    return all
  }
  // The first this Mac can do: an older one may not know the look-ahead settings, or HEVC.
  let wanted: AVVideoCodecType = o.codec == "h264" ? .h264 : .hevc
  var ways = [videoSettings(wanted, slow: false, tuned: true), videoSettings(wanted, slow: false, tuned: false), videoSettings(.h264, slow: false, tuned: false)]
  if o.codec == "hevc-slow" { ways.insert(videoSettings(.hevc, slow: true, tuned: true), at: 0) }
  guard let settings = ways.first(where: { writer.canApply(outputSettings: $0, forMediaType: .video) }) else { fail("Can't make a video this size.") }
  let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
  vIn.expectsMediaDataInRealTime = false
  writer.add(vIn)
  var aIn: AVAssetWriterInput?
  if aOut != nil {
    let i = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: aRate])
    i.expectsMediaDataInRealTime = false
    writer.add(i)
    aIn = i
  }
  guard reader.startReading(), writer.startWriting() else { fail(writer.error?.localizedDescription ?? reader.error?.localizedDescription ?? "Couldn't start making it smaller.") }
  writer.startSession(atSourceTime: .zero)
  let total = max(0.01, comp.duration.seconds)
  let group = DispatchGroup()
  func pump(_ input: AVAssetWriterInput, _ output: AVAssetReaderOutput, _ name: String, report: Bool) {
    group.enter()
    var finished = false
    input.requestMediaDataWhenReady(on: DispatchQueue(label: "pane.\(name)")) {
      while !finished && input.isReadyForMoreMediaData {
        guard let sb = output.copyNextSampleBuffer() else { finished = true; input.markAsFinished(); group.leave(); return }
        if report { emit(["progress": min(1, CMSampleBufferGetPresentationTimeStamp(sb).seconds / total)]) }
        if !input.append(sb) { finished = true; input.markAsFinished(); group.leave(); return }
      }
    }
  }
  pump(vIn, vOut, "video", report: true)
  if let a = aIn, let o = aOut { pump(a, o, "audio", report: false) }
  group.wait()
  if reader.status == .failed { writer.cancelWriting(); fail(reader.error?.localizedDescription ?? "Couldn't read the video.") }
  let done = DispatchSemaphore(value: 0)
  writer.finishWriting { done.signal() }
  done.wait()
  guard writer.status == .completed else { fail(writer.error?.localizedDescription ?? "Saving didn't work.") }
  emit(["ok": true])
}

func normalizedAfter(_ t: CGAffineTransform, _ size: CGSize, _ extra: CGAffineTransform) -> (CGAffineTransform, CGSize) {
  // Turn the picture already placed at 0,0 (size), then move it back to 0,0.
  let r = CGRect(origin: .zero, size: size).applying(extra)
  let next = t.concatenating(extra).concatenating(CGAffineTransform(translationX: -r.minX, y: -r.minY))
  return (next, CGSize(width: abs(r.width), height: abs(r.height)))
}

// A looping GIF that keeps the video's own frame rate (up to 50, the most a GIF can play) and size (up to
// 1920 wide). Written here rather than by ImageIO: each frame gets its own 255 colors with dithering, pixels
// that didn't change are left see-through to save space, and frames go to disk as they're made.
func gif(_ comp: AVComposition, _ vc: AVMutableVideoComposition?, _ o: MediaOpts, _ out: URL) {
  guard let vc = vc else { fail("This file has no picture.") }
  let source = comp.tracks(withMediaType: .video).first?.nominalFrameRate ?? 0
  let own = o.gifFps ?? (source > 0 ? Double(source) : 1 / vc.frameDuration.seconds)
  let fps = max(4, min(50, own))
  let total = comp.duration.seconds
  let count = max(1, Int((total * fps).rounded()))
  guard count <= 6000 else { fail("That clip is too long for a GIF. Trim it to under two minutes.") }

  let k = min(1, CGFloat(o.gifWidth ?? 1920) / vc.renderSize.width)
  let w = max(1, Int((vc.renderSize.width * k).rounded())), h = max(1, Int((vc.renderSize.height * k).rounded()))

  vc.frameDuration = CMTime(seconds: 1 / fps, preferredTimescale: 600_000)
  // HDR phone video would come out washed out: have it converted to ordinary color.
  vc.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
  vc.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
  vc.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2

  guard let reader = try? AVAssetReader(asset: comp) else { fail("Couldn't read the video.") }
  let output = AVAssetReaderVideoCompositionOutput(videoTracks: comp.tracks(withMediaType: .video),
    videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
  output.videoComposition = vc
  output.alwaysCopiesSampleData = false
  reader.add(output)
  guard reader.startReading() else { fail(reader.error?.localizedDescription ?? "Couldn't read the video.") }
  guard let gif = GifWriter(out, width: w, height: h) else { fail("Can't write a GIF.") }

  let space = CGColorSpace(name: CGColorSpace.sRGB)!
  let info = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue
  var pixels = [UInt8](repeating: 0, count: w * h * 4)
  var i = 0
  while i < count {
    let more: Bool = autoreleasepool {
      guard let sb = output.copyNextSampleBuffer(), let pb = CMSampleBufferGetImageBuffer(sb) else { return false }
      CVPixelBufferLockBaseAddress(pb, .readOnly)
      defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
      // The frame's numbers are taken as they are (both sides labelled sRGB), then scaled into our own buffer.
      guard let provider = CGDataProvider(dataInfo: nil, data: CVPixelBufferGetBaseAddress(pb)!,
              size: CVPixelBufferGetBytesPerRow(pb) * CVPixelBufferGetHeight(pb), releaseData: { _, _, _ in }),
            let img = CGImage(width: CVPixelBufferGetWidth(pb), height: CVPixelBufferGetHeight(pb), bitsPerComponent: 8, bitsPerPixel: 32,
              bytesPerRow: CVPixelBufferGetBytesPerRow(pb), space: space, bitmapInfo: CGBitmapInfo(rawValue: info), provider: provider,
              decode: nil, shouldInterpolate: true, intent: .defaultIntent) else { return false }
      pixels.withUnsafeMutableBytes { buf in
        let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space, bitmapInfo: info)
        ctx?.interpolationQuality = .high
        ctx?.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
      }
      // Whole hundredths of a second, rounded on the running total so the speed stays true.
      let delay = Int((Double(i + 1) * 100 / fps).rounded()) - Int((Double(i) * 100 / fps).rounded())
      gif.add(pixels, delay: delay)
      return true
    }
    if !more { break }
    i += 1
    if i % 5 == 0 { emit(["progress": Double(i) / Double(count)]) }
  }
  if reader.status == .failed { fail(reader.error?.localizedDescription ?? "Couldn't read the video.") }
  guard i > 0, gif.finish() else { fail("Couldn't finish the GIF.") }
  emit(["ok": true])
}

// GIF89a, one frame at a time. Takes BGRA pixels.
final class GifWriter {
  private let file: FileHandle
  private let w: Int, h: Int
  private var shown: [UInt8] = [] // the source pixels behind what is on screen now
  private var waiting: (x: Int, y: Int, w: Int, h: Int, palette: [UInt8], data: Data)?
  private var held = 0 // how long the waiting frame stays up
  private var failed = false

  init?(_ url: URL, width: Int, height: Int) {
    guard width < 65536, height < 65536, FileManager.default.createFile(atPath: url.path, contents: nil),
          let f = try? FileHandle(forWritingTo: url) else { return nil }
    file = f; w = width; h = height
    var head = Data("GIF89a".utf8)
    head.append(contentsOf: le(w))
    head.append(contentsOf: le(h))
    head.append(contentsOf: [0x70, 0, 0] as [UInt8])
    head.append(contentsOf: [0x21, 0xFF, 11] as [UInt8]) // loop forever
    head.append(contentsOf: Array("NETSCAPE2.0".utf8))
    head.append(contentsOf: [3, 1, 0, 0, 0] as [UInt8])
    write(head)
  }

  private func le(_ v: Int) -> [UInt8] { [UInt8(v & 255), UInt8((v >> 8) & 255)] }
  private func write(_ d: Data) { do { try file.write(contentsOf: d) } catch { failed = true } }

  func add(_ px: [UInt8], delay: Int) {
    let first = shown.isEmpty
    var changed = [Bool](repeating: first, count: w * h)
    var x0 = w, y0 = h, x1 = -1, y1 = -1
    for y in 0..<h {
      for x in 0..<w {
        let i = y * w + x, p = i * 4
        if !first {
          // Within 2 levels is video noise, not movement.
          if abs(Int(px[p]) - Int(shown[p])) <= 2 && abs(Int(px[p + 1]) - Int(shown[p + 1])) <= 2 && abs(Int(px[p + 2]) - Int(shown[p + 2])) <= 2 { continue }
          changed[i] = true
        }
        x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
      }
    }
    if x1 < 0 && held + delay <= 65535 { held += delay; return } // nothing moved: the last frame just stays longer
    if x1 < 0 { x0 = 0; y0 = 0; x1 = 0; y1 = 0 }
    flush()
    if first { shown = px }
    let bw = x1 - x0 + 1, bh = y1 - y0 + 1

    let palette = Self.palette(px, changed, w, x0, y0, bw, bh)
    let colors = palette.count / 3
    var cache = [Int16](repeating: -1, count: 1 << 18)
    var out = [UInt8](repeating: 255, count: bw * bh) // 255 is see-through
    // Floyd–Steinberg, a little under full strength: smooth gradients without much grain.
    var cur = [Int](repeating: 0, count: (bw + 2) * 3), next = cur
    for y in 0..<bh {
      for x in 0..<bw {
        let i = (y + y0) * w + x + x0, p = i * 4
        if !changed[i] { continue }
        shown[p] = px[p]; shown[p + 1] = px[p + 1]; shown[p + 2] = px[p + 2]
        let e = (x + 1) * 3
        let r = max(0, min(255, Int(px[p + 2]) + cur[e] / 16))
        let g = max(0, min(255, Int(px[p + 1]) + cur[e + 1] / 16))
        let b = max(0, min(255, Int(px[p]) + cur[e + 2] / 16))
        let key = (r >> 2) << 12 | (g >> 2) << 6 | b >> 2
        var n = Int(cache[key])
        if n < 0 {
          var best = Int.max
          for c in 0..<colors {
            let dr = r - Int(palette[c * 3]), dg = g - Int(palette[c * 3 + 1]), db = b - Int(palette[c * 3 + 2])
            let d = 2 * dr * dr + 4 * dg * dg + 3 * db * db
            if d < best { best = d; n = c }
          }
          cache[key] = Int16(n)
        }
        out[y * bw + x] = UInt8(n)
        let err = [r - Int(palette[n * 3]), g - Int(palette[n * 3 + 1]), b - Int(palette[n * 3 + 2])]
        for c in 0..<3 {
          let v = err[c] * 7 / 8
          cur[e + 3 + c] += v * 7
          next[e - 3 + c] += v * 3
          next[e + c] += v * 5
          next[e + 3 + c] += v
        }
      }
      swap(&cur, &next)
      for j in 0..<next.count { next[j] = 0 }
    }
    waiting = (x0, y0, bw, bh, palette, Self.lzw(out))
    held = delay
  }

  func finish() -> Bool {
    flush()
    write(Data([0x3B]))
    try? file.close()
    return !failed
  }

  private func flush() {
    guard let f = waiting else { return }
    // Each piece is appended on its own: joined with +, GitHub's Swift compiler gives up on the types.
    var d = Data([0x21, 0xF9, 4, 0x05] as [UInt8]) // keep what's there, draw over it
    d.append(contentsOf: le(held))
    d.append(contentsOf: [255, 0, 0x2C] as [UInt8])
    for v in [f.x, f.y, f.w, f.h] { d.append(contentsOf: le(v)) }
    d.append(0x87)
    d.append(contentsOf: f.palette)
    d.append(contentsOf: [UInt8](repeating: 0, count: 768 - f.palette.count))
    d.append(f.data)
    write(d)
    waiting = nil
  }

  // Median cut over the changed pixels (up to 255 colors), then two rounds of nudging each color to the
  // average of the pixels nearest to it.
  private struct Bin { var n = 0, r = 0, g = 0, b = 0 }
  private static func palette(_ px: [UInt8], _ changed: [Bool], _ w: Int, _ x0: Int, _ y0: Int, _ bw: Int, _ bh: Int) -> [UInt8] {
    var bins = [Bin](repeating: Bin(), count: 1 << 18)
    for y in y0..<(y0 + bh) {
      for x in x0..<(x0 + bw) where changed[y * w + x] {
        let p = (y * w + x) * 4
        let r = Int(px[p + 2]), g = Int(px[p + 1]), b = Int(px[p])
        let key = (r >> 2) << 12 | (g >> 2) << 6 | b >> 2
        bins[key].n += 1; bins[key].r += r; bins[key].g += g; bins[key].b += b
      }
    }
    var used = bins.filter { $0.n > 0 }.map { (n: $0.n, c: [Double($0.r) / Double($0.n), Double($0.g) / Double($0.n), Double($0.b) / Double($0.n)]) }
    if used.isEmpty { return [0, 0, 0] }
    // A box is a run of `used`; the one with the widest spread of color (by weight) is split next.
    func measure(_ lo: Int, _ hi: Int) -> (lo: Int, hi: Int, axis: Int, score: Double) {
      var n = 0.0, sum = [0.0, 0.0, 0.0], sq = [0.0, 0.0, 0.0]
      for i in lo..<hi {
        let m = Double(used[i].n)
        n += m
        for a in 0..<3 { sum[a] += used[i].c[a] * m; sq[a] += used[i].c[a] * used[i].c[a] * m }
      }
      let spread = (0..<3).map { sq[$0] - sum[$0] * sum[$0] / n }
      let axis = spread.indices.max { spread[$0] < spread[$1] }!
      return (lo, hi, axis, hi - lo > 1 ? spread[axis] : -1)
    }
    var boxes = [measure(0, used.count)]
    while boxes.count < 255 {
      guard let k = boxes.indices.max(by: { boxes[$0].score < boxes[$1].score }), boxes[k].score > 0 else { break }
      let box = boxes[k]
      used[box.lo..<box.hi].sort { $0.c[box.axis] < $1.c[box.axis] }
      let half = used[box.lo..<box.hi].reduce(0) { $0 + $1.n } / 2
      var cut = box.lo, seen = 0
      while cut < box.hi - 1 && seen < half { seen += used[cut].n; cut += 1 }
      cut = max(box.lo + 1, cut)
      boxes[k] = measure(box.lo, cut)
      boxes.append(measure(cut, box.hi))
    }
    func mean(_ s: [Double], _ n: Double) -> [Double] { [s[0] / n, s[1] / n, s[2] / n] }
    var colors: [[Double]] = boxes.map { box in
      var n = 0.0, s = [0.0, 0.0, 0.0]
      for u in used[box.lo..<box.hi] { n += Double(u.n); for a in 0..<3 { s[a] += u.c[a] * Double(u.n) } }
      return mean(s, n)
    }
    for _ in 0..<2 {
      var n = [Double](repeating: 0, count: colors.count)
      var s = [[Double]](repeating: [0, 0, 0], count: colors.count)
      for u in used {
        var best = Double.infinity, at = 0
        for (i, c) in colors.enumerated() {
          let dr = u.c[0] - c[0], dg = u.c[1] - c[1], db = u.c[2] - c[2]
          let d = 2 * dr * dr + 4 * dg * dg + 3 * db * db
          if d < best { best = d; at = i }
        }
        n[at] += Double(u.n)
        for a in 0..<3 { s[at][a] += u.c[a] * Double(u.n) }
      }
      for i in colors.indices where n[i] > 0 { colors[i] = mean(s[i], n[i]) }
    }
    return colors.flatMap { $0.map { UInt8(max(0, min(255, $0.rounded()))) } }
  }

  // GIF's compression, with 8-bit symbols, in blocks of up to 255 bytes.
  private static func lzw(_ pixels: [UInt8]) -> Data {
    let clear = 256, end = 257
    var bytes: [UInt8] = []
    bytes.reserveCapacity(pixels.count / 2)
    var acc = 0, bits = 0, size = 9, nextCode = 258
    var table = [Int: Int](minimumCapacity: 4096)
    func put(_ code: Int) {
      acc |= code << bits; bits += size
      while bits >= 8 { bytes.append(UInt8(acc & 255)); acc >>= 8; bits -= 8 }
    }
    put(clear)
    var prefix = Int(pixels[0])
    for px in pixels.dropFirst() {
      let key = prefix << 8 | Int(px)
      if let code = table[key] { prefix = code; continue }
      put(prefix)
      table[key] = nextCode
      if nextCode == 1 << size && size < 12 { size += 1 }
      nextCode += 1
      if nextCode == 4096 { put(clear); table.removeAll(keepingCapacity: true); size = 9; nextCode = 258 }
      prefix = Int(px)
    }
    put(prefix)
    // The reader adds one more entry for that last code, which can widen the end code.
    if nextCode == 1 << size && size < 12 { size += 1 }
    put(end)
    if bits > 0 { bytes.append(UInt8(acc & 255)) }
    var out = Data([8])
    var i = 0
    while i < bytes.count {
      let n = min(255, bytes.count - i)
      out.append(UInt8(n))
      out.append(contentsOf: bytes[i..<(i + n)])
      i += n
    }
    out.append(0)
    return out
  }
}

func frame(_ input: String, _ at: Double, _ output: String) {
  let gen = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: input)))
  gen.appliesPreferredTrackTransform = true
  gen.requestedTimeToleranceBefore = .zero
  gen.requestedTimeToleranceAfter = .zero
  guard let img = try? gen.copyCGImage(at: CMTime(seconds: at, preferredTimescale: 600), actualTime: nil),
        let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: output) as CFURL, UTType.png.identifier as CFString, 1, nil) else { fail("Couldn't grab that frame.") }
  CGImageDestinationAddImage(dest, img, nil)
  guard CGImageDestinationFinalize(dest) else { fail("Couldn't save the frame.") }
  emit(["ok": true])
}

// ---------- io: how much each process has read from and written to storage ----------
// Debug's per-app Disk numbers. proc_pid_rusage needs no permission for your own processes (every app you
// opened); macOS's own root tasks are refused and simply left out. One "pid read written" line each.
// With no pids it looks at every process there is.
func allPids() -> [Int32] {
  let n = proc_listallpids(nil, 0)
  guard n > 0 else { return [] }
  var buf = [Int32](repeating: 0, count: Int(n) + 64)
  let got = buf.withUnsafeMutableBytes { proc_listallpids($0.baseAddress, Int32($0.count)) }
  return Array(buf.prefix(Int(max(0, got)))).filter { $0 > 0 }
}
func io(_ args: [String]) {
  var out = ""
  for pid in args.isEmpty ? allPids() : args.compactMap({ Int32($0) }) {
    var info = rusage_info_v2()
    let r = withUnsafeMutablePointer(to: &info) { p in
      p.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V2, $0) }
    }
    if r == 0 { out += "\(pid) \(info.ri_diskio_bytesread) \(info.ri_diskio_byteswritten)\n" }
  }
  FileHandle.standardOutput.write(out.data(using: .utf8)!)
}

// ---------- pictures with more than one frame ----------

func delayOf(_ props: [CFString: Any]) -> Double {
  for key in [kCGImagePropertyGIFDictionary, kCGImagePropertyPNGDictionary, kCGImagePropertyHEICSDictionary] {
    guard let d = props[key] as? [CFString: Any] else { continue }
    for k in [kCGImagePropertyGIFUnclampedDelayTime, kCGImagePropertyGIFDelayTime, kCGImagePropertyAPNGUnclampedDelayTime,
              kCGImagePropertyAPNGDelayTime, kCGImagePropertyHEICSUnclampedDelayTime, kCGImagePropertyHEICSDelayTime] {
      if let v = d[k] as? Double, v > 0 { return v }
    }
  }
  return 0
}

func frames(_ input: String, _ dir: String) {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: input) as CFURL, nil) else { fail("Pane can't read this picture.") }
  let n = CGImageSourceGetCount(src)
  if n <= 1 { emit(["count": n]); return }
  let max = min(n, 600)
  var out: [[String: Any]] = []
  for i in 0..<max {
    guard let img = CGImageSourceCreateImageAtIndex(src, i, nil) else { continue }
    let props = (CGImageSourceCopyPropertiesAtIndex(src, i, nil) as? [CFString: Any]) ?? [:]
    let path = (dir as NSString).appendingPathComponent("\(i).png")
    guard let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, UTType.png.identifier as CFString, 1, nil) else { continue }
    CGImageDestinationAddImage(dest, img, nil)
    guard CGImageDestinationFinalize(dest) else { continue }
    let dpi = (props[kCGImagePropertyDPIWidth] as? Double) ?? 72
    out.append(["path": path, "w": img.width, "h": img.height, "delay": delayOf(props), "dpi": dpi])
  }
  var loop = 0
  if let all = CGImageSourceCopyProperties(src, nil) as? [CFString: Any] {
    if let g = all[kCGImagePropertyGIFDictionary] as? [CFString: Any], let l = g[kCGImagePropertyGIFLoopCount] as? Int { loop = l }
    if let p = all[kCGImagePropertyPNGDictionary] as? [CFString: Any], let l = p[kCGImagePropertyAPNGLoopCount] as? Int { loop = l }
  }
  emit(["count": n, "frames": out, "loop": loop, "partial": n > max])
}

struct AssembleFrame: Decodable { let path: String; var delay: Double?; var dpi: Double? }
struct AssembleOpts: Decodable { let output: String; let type: String; let frames: [AssembleFrame]; var loop: Int? }

func assemble(_ json: String) {
  guard let data = json.data(using: .utf8), let o = try? JSONDecoder().decode(AssembleOpts.self, from: data), !o.frames.isEmpty else { fail("Bad options.") }
  let types: [String: String] = ["gif": UTType.gif.identifier, "png": UTType.png.identifier, "tiff": UTType.tiff.identifier,
    "icns": UTType.icns.identifier, "ico": UTType.ico.identifier, "pdf": UTType.pdf.identifier]
  guard let uti = types[o.type] else { fail("Pane can't write that kind of picture with frames.") }
  let url = URL(fileURLWithPath: o.output)
  try? FileManager.default.removeItem(at: url)
  guard let dest = CGImageDestinationCreateWithURL(url as CFURL, uti as CFString, o.frames.count, nil) else { fail("Can't write that kind of picture.") }
  let loop = o.loop ?? 0
  if o.type == "gif" { CGImageDestinationSetProperties(dest, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: loop]] as CFDictionary) }
  if o.type == "png" { CGImageDestinationSetProperties(dest, [kCGImagePropertyPNGDictionary: [kCGImagePropertyAPNGLoopCount: loop]] as CFDictionary) }
  for (i, f) in o.frames.enumerated() {
    guard let s = CGImageSourceCreateWithURL(URL(fileURLWithPath: f.path) as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(s, 0, nil) else { fail("Couldn't read frame \(i + 1).") }
    var props: [CFString: Any] = [:]
    let d = max(0.02, f.delay ?? 0.1)
    if o.type == "gif" { props[kCGImagePropertyGIFDictionary] = [kCGImagePropertyGIFDelayTime: d] }
    if o.type == "png" { props[kCGImagePropertyPNGDictionary] = [kCGImagePropertyAPNGDelayTime: d] }
    if let dpi = f.dpi, dpi > 0 { props[kCGImagePropertyDPIWidth] = dpi; props[kCGImagePropertyDPIHeight] = dpi }
    if o.type == "tiff" { props[kCGImagePropertyTIFFDictionary] = [kCGImagePropertyTIFFCompression: 5] } // LZW
    CGImageDestinationAddImage(dest, img, props as CFDictionary)
  }
  guard CGImageDestinationFinalize(dest) else { fail("Couldn't finish writing it.") }
  emit(["ok": true])
}

func probe(_ input: String) {
  let asset = AVURLAsset(url: URL(fileURLWithPath: input))
  var out: [String: Any] = ["duration": asset.duration.seconds]
  if let v = asset.tracks(withMediaType: .video).first {
    let (_, size) = normalized(v.preferredTransform, v.naturalSize)
    out["w"] = size.width; out["h"] = size.height
    out["fps"] = v.nominalFrameRate > 0 ? Double(v.nominalFrameRate) : 30
    out["vRate"] = Double(v.estimatedDataRate)
  }
  if let a = asset.tracks(withMediaType: .audio).first {
    out["aRate"] = Double(a.estimatedDataRate)
    if let f = a.formatDescriptions.first, let d = CMAudioFormatDescriptionGetStreamBasicDescription(f as! CMAudioFormatDescription)?.pointee {
      out["sampleRate"] = d.mSampleRate; out["channels"] = Int(d.mChannelsPerFrame)
    }
  }
  emit(out)
}


// ---------- windows: what Plugin's picker outlines and where its badges sit ----------
// Window frames need no permission (their titles need Screen Recording, and are left out without it).
// Commands, one a line, each starting with a number the answer carries back as "n" (so a late answer can't
// be taken for the next one's):
//   w              {"w":[{pid,x,y,w,h,title}]}  every normal window on screen, frontmost first
//   a              {"a":[{pid,bundle,name,path,active,hidden}]}  running apps with a Dock icon
//   hide <pid>…    hide those apps          unhide <pid>…  show them again
//   only <pid>     hide every other app (Focus mode), answering with the pids it hid
// Hiding goes through NSRunningApplication, so it needs no Automation permission either.
func listWindows(skip: pid_t) -> [[String: Any]] {
  guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
  var out: [[String: Any]] = []
  for w in list {
    guard let pid = w[kCGWindowOwnerPID as String] as? pid_t, pid != skip else { continue }
    if ((w[kCGWindowLayer as String] as? Int) ?? 0) != 0 { continue }
    if let a = w[kCGWindowAlpha as String] as? Double, a < 0.05 { continue }
    let owner = (w[kCGWindowOwnerName as String] as? String) ?? ""
    if owner == "Window Server" || owner == "Dock" { continue }
    guard let bd = w[kCGWindowBounds as String] as? NSDictionary, let b = CGRect(dictionaryRepresentation: bd as CFDictionary),
          b.width >= 60, b.height >= 40 else { continue }
    out.append(["pid": pid, "x": b.origin.x, "y": b.origin.y, "w": b.width, "h": b.height,
                "title": (w[kCGWindowName as String] as? String) ?? "", "owner": owner])
  }
  return out
}
func regularApps(skip: pid_t) -> [NSRunningApplication] {
  NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && $0.processIdentifier != skip && !$0.isTerminated }
}
func listApps(skip: pid_t) -> [[String: Any]] {
  regularApps(skip: skip).map { a in
    ["pid": a.processIdentifier, "bundle": a.bundleIdentifier ?? "", "name": a.localizedName ?? "",
     "path": a.bundleURL?.path ?? "", "active": a.isActive, "hidden": a.isHidden]
  }
}
func windowsServe(panePid: pid_t) {
  // NSWorkspace keeps its list of apps fresh on the main run loop, so stdin is read on another thread.
  Thread.detachNewThread {
    while let line = readLine() {
      var parts = line.split(separator: " ").map(String.init)
      let n = Int(parts.first ?? "") ?? 0
      if !parts.isEmpty && Int(parts[0]) != nil { parts.removeFirst() }
      guard let cmd = parts.first else { continue }
      let pids = Set(parts.dropFirst().compactMap { pid_t($0) })
      func emit(_ obj: [String: Any]) { var o = obj; o["n"] = n; if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) { print(s) } }
      DispatchQueue.main.sync {
        switch cmd {
        case "w": emit(["w": listWindows(skip: panePid)])
        case "a": emit(["a": listApps(skip: panePid)])
        case "hide":
          for p in pids { _ = NSRunningApplication(processIdentifier: p)?.hide() }
          emit(["ok": true])
        case "unhide":
          for p in pids { _ = NSRunningApplication(processIdentifier: p)?.unhide() }
          emit(["ok": true])
        case "only":
          var hid: [pid_t] = []
          for a in regularApps(skip: panePid) where !pids.contains(a.processIdentifier) && !a.isHidden && a.bundleIdentifier != "com.apple.finder" {
            if a.hide() { hid.append(a.processIdentifier) }
          }
          emit(["hid": hid])
        default: emit(["error": "unknown command"])
        }
      }
    }
    exit(0)
  }
  RunLoop.main.run()
}

// ---------- wifi: Plugin's "join a network" ----------
// Since macOS 14 an app only sees Wi-Fi names with Location access, so a scan first asks for it (once; macOS
// shows the prompt for Pane). Without it the networks still come back, nameless, and Pane says why.
final class LocWait: NSObject, CLLocationManagerDelegate {
  let m = CLLocationManager()
  var done = false
  override init() { super.init(); m.delegate = self }
  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    if manager.authorizationStatus != .notDetermined { done = true }
  }
}
func askLocation() -> Bool {
  let w = LocWait()
  if w.m.authorizationStatus == .notDetermined {
    w.m.requestWhenInUseAuthorization()
    let until = Date().addingTimeInterval(12)
    while !w.done && Date() < until { RunLoop.main.run(until: Date().addingTimeInterval(0.2)) }
  }
  let s = w.m.authorizationStatus
  return s == .authorizedAlways || s.rawValue == 4 // 4: authorized when in use
}
func wifi(_ args: [String]) {
  let client = CWWiFiClient.shared()
  let ifs = client.interfaces() ?? []
  if args.first == "join" {
    guard let line = readLine(), let d = line.data(using: .utf8),
          let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let ssid = o["ssid"] as? String else { fail("Nothing to join.") }
    let dev = o["device"] as? String
    let pw = o["password"] as? String
    guard let i = ifs.first(where: { dev == nil || $0.interfaceName == dev }) ?? ifs.first else { fail("This Mac has no Wi-Fi.") }
    do {
      let found = try i.scanForNetworks(withName: ssid)
      guard let net = found.first else { fail("Couldn’t find \(ssid). Move closer, or check the name.") }
      try i.associate(to: net, password: (pw?.isEmpty ?? true) ? nil : pw)
      emit(["ok": true, "ssid": ssid, "device": i.interfaceName ?? ""])
    } catch {
      let ns = error as NSError
      fail(ns.code == -3900 || ns.code == -3905 ? "Wrong password for \(ssid)." : "Couldn’t join \(ssid).")
    }
    return
  }
  let named = askLocation()
  var list: [[String: Any]] = []
  var seen = Set<String>()
  for i in ifs {
    let nets = (try? i.scanForNetworks(withName: nil)) ?? []
    for n in nets.sorted(by: { $0.rssiValue > $1.rssiValue }) {
      let name = n.ssid ?? ""
      if !name.isEmpty { if seen.contains(name) { continue }; seen.insert(name) }
      let open = n.supportsSecurity(.none)
      list.append(["ssid": name, "rssi": n.rssiValue, "secure": !open, "device": i.interfaceName ?? ""])
    }
  }
  emit(["wifi": ifs.map { ["device": $0.interfaceName ?? "", "ssid": $0.ssid() ?? "", "on": $0.powerOn()] }, "networks": list, "named": named])
}

// ---------- tap: one app's sound, at its own volume ----------
// A process tap captures the app's audio and (mutedWhenTapped) silences what it was sending to your speakers.
// A private aggregate device made of your current output plus the tap plays it back through an IOProc that
// multiplies every sample by the gain. Nothing is installed: the tap and the device belong to this process and
// vanish with it.
func caGet<T>(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector, _ fallback: T) -> T {
  var addr = AudioObjectPropertyAddress(mSelector: sel, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
  var v = fallback
  var size = UInt32(MemoryLayout<T>.size)
  return AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &v) == noErr ? v : fallback
}
func caList(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> [AudioObjectID] {
  var addr = AudioObjectPropertyAddress(mSelector: sel, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(obj, &addr, 0, nil, &size) == noErr, size > 0 else { return [] }
  var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &ids) == noErr else { return [] }
  return ids
}
func caString(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> String? {
  var addr = AudioObjectPropertyAddress(mSelector: sel, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
  var v: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  guard AudioObjectGetPropertyData(obj, &addr, 0, nil, &size, &v) == noErr, let s = v?.takeRetainedValue() else { return nil }
  return s as String
}
let caSystem = AudioObjectID(kAudioObjectSystemObject)

final class AppTap {
  var gain: Float = 1
  var peak: Float = 0
  private var tapID = AudioObjectID(kAudioObjectUnknown)
  private var aggID = AudioObjectID(kAudioObjectUnknown)
  private var proc: AudioDeviceIOProcID?
  private(set) var objects: [AudioObjectID] = []
  private(set) var outputUID = ""
  var error: String?

  func stop() {
    if let p = proc { AudioDeviceStop(aggID, p); AudioDeviceDestroyIOProcID(aggID, p) }
    proc = nil
    if aggID != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(aggID) }
    aggID = AudioObjectID(kAudioObjectUnknown)
    if tapID != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tapID) }
    tapID = AudioObjectID(kAudioObjectUnknown)
    objects = []
  }
  func start(_ objs: [AudioObjectID], output: String) {
    stop()
    error = nil
    guard !objs.isEmpty, !output.isEmpty else { return }
    let desc = CATapDescription(stereoMixdownOfProcesses: objs)
    desc.uuid = UUID()
    desc.muteBehavior = .mutedWhenTapped
    desc.isPrivate = true
    desc.name = "Pane Plugin"
    var tap = AudioObjectID(kAudioObjectUnknown)
    var st = AudioHardwareCreateProcessTap(desc, &tap)
    guard st == noErr else { error = "tap \(st)"; return }
    tapID = tap
    let agg: [String: Any] = [
      kAudioAggregateDeviceNameKey: "Pane Plugin",
      kAudioAggregateDeviceUIDKey: "pane.plugin.\(UUID().uuidString)",
      kAudioAggregateDeviceMainSubDeviceKey: output,
      kAudioAggregateDeviceIsPrivateKey: true,
      kAudioAggregateDeviceIsStackedKey: false,
      kAudioAggregateDeviceTapAutoStartKey: true,
      kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: output]],
      kAudioAggregateDeviceTapListKey: [[kAudioSubTapDriftCompensationKey: true, kAudioSubTapUIDKey: desc.uuid.uuidString]],
    ]
    var dev = AudioObjectID(kAudioObjectUnknown)
    st = AudioHardwareCreateAggregateDevice(agg as CFDictionary, &dev)
    guard st == noErr else { error = "device \(st)"; stop(); return }
    aggID = dev
    var p: AudioDeviceIOProcID?
    st = AudioDeviceCreateIOProcIDWithBlock(&p, dev, nil) { [unowned self] _, inData, _, outData, _ in
      let ins = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inData))
      let outs = UnsafeMutableAudioBufferListPointer(outData)
      let g = self.gain
      var pk: Float = 0
      for (i, out) in outs.enumerated() {
        guard let o = out.mData?.assumingMemoryBound(to: Float.self) else { continue }
        let n = Int(out.mDataByteSize) / MemoryLayout<Float>.size
        // The tap's buffer for this output buffer (or its first, if the shapes differ).
        let src = ins.count > i ? ins[i] : ins.first
        guard let sb = src, let s = sb.mData?.assumingMemoryBound(to: Float.self) else { memset(o, 0, Int(out.mDataByteSize)); continue }
        let m = min(n, Int(sb.mDataByteSize) / MemoryLayout<Float>.size)
        for k in 0..<m {
          // Exactly the gain below 80% of full scale; above it a soft knee rounds the peaks off instead of
          // clipping them into crackle (only reachable past 100%).
          var v = s[k] * g
          let a = abs(v)
          if a > 0.8 { v = (v < 0 ? -1 : 1) * (0.8 + 0.2 * tanhf((a - 0.8) / 0.2)) }
          o[k] = v
          pk = max(pk, abs(v))
        }
        if m < n { for k in m..<n { o[k] = 0 } }
      }
      self.peak = max(self.peak * 0.9, pk)
    }
    guard st == noErr, let pp = p else { error = "io \(st)"; stop(); return }
    proc = pp
    st = AudioDeviceStart(dev, pp)
    guard st == noErr else { error = "start \(st)"; stop(); return }
    objects = objs
    outputUID = output
  }
}

func tapServe() {
  let t = AppTap()
  var want = Set<pid_t>()
  let lock = NSLock()
  Thread.detachNewThread {
    while let line = readLine() {
      let parts = line.split(separator: " ").map(String.init)
      lock.lock()
      if parts.first == "pids" { want = Set(parts.dropFirst().compactMap { pid_t($0) }) }
      if parts.first == "gain", parts.count > 1, let g = Float(parts[1]) { t.gain = max(0, min(2, g)) }
      lock.unlock()
    }
    t.stop()
    exit(0)
  }
  // Once a second: which of the app's processes are making sound now, and where sound goes. When either
  // changes, the tap is made again for them (a new tab starts playing, you switch to headphones).
  Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
    lock.lock(); let pids = want; lock.unlock()
    let objs = caList(caSystem, kAudioHardwarePropertyProcessObjectList)
      .filter { pids.contains(caGet($0, kAudioProcessPropertyPID, pid_t(-1))) }
      .sorted()
    let out = caGet(caSystem, kAudioHardwarePropertyDefaultOutputDevice, AudioDeviceID(0))
    let uid = caString(out, kAudioDevicePropertyDeviceUID) ?? ""
    if objs != t.objects || uid != t.outputUID { t.start(objs, output: uid) }
    var o: [String: Any] = ["tapped": t.objects.count, "peak": Double(t.peak)]
    if let e = t.error { o["error"] = e }
    emit(o)
    t.peak *= 0.5
  }
  RunLoop.main.run()
}

let args = CommandLine.arguments
switch args.count > 1 ? args[1] : "" {
case "hover": hover(panePid: args.count > 2 ? pid_t(args[2]) ?? 0 : 0)
case "media": media(args.count > 2 ? args[2] : "")
case "frame": frame(args[2], Double(args[3]) ?? 0, args[4])
case "io": io(Array(args.dropFirst(2)))
case "frames": frames(args[2], args[3])
case "assemble": assemble(args.count > 2 ? args[2] : "")
case "probe": probe(args[2])
case "tap": tapServe()
case "wifi": wifi(Array(args.dropFirst(2)))
case "windows": windowsServe(panePid: args.count > 2 ? pid_t(args[2]) ?? 0 : 0)
default: fail("Usage: pane-files hover <pid> | media <json> | frame <in> <sec> <out> | io <pid>…")
}
