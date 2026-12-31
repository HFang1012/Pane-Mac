// Grab's native helper (tools/grab/), for the two things Electron can't do:
//
//   pane-grab list '<json>'     Finds your recent files. { dirs, depth, folders, order, max } in, one line of JSON
//                               out: [{ path, name, dir, size, edited, added, folder }], sorted. `added` is when the
//                               file landed in its folder, which is what "downloaded" means (and Node can't see it).
//   pane-grab carry '<json>'    Puts files on the pointer: a real macOS drag, with no button held. [path, …] in.
//                               Prints {"on":true} once they're there, and {"end":"dropped"|"cancelled"} when it's
//                               over. Writing "cancel" to stdin (or closing it) puts them back.
//   pane-grab about <path>      Prints how big a picture is or how many pages a PDF has: {"w","h"} or {"pages"}.
//   pane-grab trusted           Prints {"trusted":bool}: whether carry is allowed to work.
//
// How carry works. macOS ends a drag when the mouse button comes up, so Grab holds the button for you: it
// presses on a small window of its own under the pointer and starts an ordinary drag from there. While that
// goes on, an event tap turns the mouse's plain moves into drag moves, and takes the press of your next click
// for itself. The release of that click goes through, and that's the drop. Apps see a drag like any other, from
// the first moment: upload boxes light up, folders spring open, ⌥ copies.
//
// Esc or a right-click puts the files back: Grab's own window, which takes no drops, comes up under the pointer
// and the button is let go there. However it ends, the button is always let go.
//
// The tap and the press need Accessibility, which Pane has. Built by scripts/native.js.
#import <AppKit/AppKit.h>
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <stdatomic.h>

static void emit(id obj) {
  NSData *d = [NSJSONSerialization dataWithJSONObject:obj options:0 error:nil];
  if (!d) return;
  fwrite(d.bytes, 1, d.length, stdout);
  fputc('\n', stdout);
  fflush(stdout);
}
static id parse(const char *s) {
  return s ? [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:s length:strlen(s)] options:0 error:nil] : nil;
}

// ---------- list ----------
static double ms(NSDate *d) { return d ? d.timeIntervalSince1970 * 1000 : 0; }

static void list(NSDictionary *o) {
  NSArray *dirs = o[@"dirs"] ?: @[];
  NSInteger depth = MAX(1, [o[@"depth"] integerValue]);
  BOOL folders = [o[@"folders"] boolValue];
  NSString *order = o[@"order"] ?: @"recent";
  NSUInteger max = [o[@"max"] unsignedIntegerValue] ?: 200;
  NSArray *keys = @[NSURLNameKey, NSURLIsDirectoryKey, NSURLIsPackageKey, NSURLFileSizeKey, NSURLContentModificationDateKey, NSURLAddedToDirectoryDateKey, NSURLCreationDateKey];
  // Half-downloaded files, and folders full of other programs' files. A code project (anything with a .git in it)
  // is left out too, since its files change all day; add its folder by itself to see them.
  NSSet *partial = [NSSet setWithArray:@[@"crdownload", @"download", @"part", @"partial", @"opdownload", @"tmp"]];
  NSSet *skip = [NSSet setWithArray:@[@"node_modules", @"Library", @"__pycache__", @"venv"]];
  NSMutableDictionary *found = [NSMutableDictionary new]; // path -> entry, so a folder inside another isn't listed twice
  NSMutableArray *unreadable = [NSMutableArray new];
  NSDate *until = [NSDate dateWithTimeIntervalSinceNow:2.5]; // a huge folder never keeps the wheel waiting
  for (NSString *dir in dirs) {
    NSURL *root = [NSURL fileURLWithPath:dir isDirectory:YES];
    if (![NSFileManager.defaultManager contentsOfDirectoryAtPath:dir error:nil]) { [unreadable addObject:dir]; continue; }
    NSDirectoryEnumerator *en = [NSFileManager.defaultManager enumeratorAtURL:root includingPropertiesForKeys:keys
      options:NSDirectoryEnumerationSkipsHiddenFiles | NSDirectoryEnumerationSkipsPackageDescendants errorHandler:^BOOL(NSURL *u, NSError *e) { return YES; }];
    NSUInteger seen = 0;
    for (NSURL *u in en) {
      if (++seen > 60000 || (seen % 256 == 0 && until.timeIntervalSinceNow < 0)) break;
      @autoreleasepool {
        NSDictionary *v = [u resourceValuesForKeys:keys error:nil];
        BOOL plainDir = [v[NSURLIsDirectoryKey] boolValue] && ![v[NSURLIsPackageKey] boolValue];
        NSString *name = v[NSURLNameKey] ?: u.lastPathComponent, *path = u.path;
        if (plainDir && ((NSInteger)en.level >= depth || [skip containsObject:name] || access([path stringByAppendingPathComponent:@".git"].fileSystemRepresentation, F_OK) == 0)) [en skipDescendants];
        if (plainDir && !folders) continue;
        if ([partial containsObject:name.pathExtension.lowercaseString]) { if ([v[NSURLIsDirectoryKey] boolValue]) [en skipDescendants]; continue; }
        double edited = ms(v[NSURLContentModificationDateKey]);
        double added = ms(v[NSURLAddedToDirectoryDateKey]) ?: ms(v[NSURLCreationDateKey]);
        found[path] = @{ @"path": path, @"name": name, @"dir": path.stringByDeletingLastPathComponent, @"size": v[NSURLFileSizeKey] ?: @0,
                         @"edited": @(edited), @"added": @(added), @"folder": @(plainDir) };
      }
    }
  }
  double (^rank)(NSDictionary *) = ^double(NSDictionary *f) {
    double e = [f[@"edited"] doubleValue], a = [f[@"added"] doubleValue];
    if ([order isEqual:@"edited"]) return e;
    if ([order isEqual:@"added"]) return a;
    if ([order isEqual:@"size"]) return [f[@"size"] doubleValue];
    return MAX(e, a);
  };
  NSArray *all = [found.allValues sortedArrayUsingComparator:^NSComparisonResult(NSDictionary *x, NSDictionary *y) {
    if (![order isEqual:@"name"]) {
      double p = rank(x), q = rank(y);
      if (p != q) return p > q ? NSOrderedAscending : NSOrderedDescending;
    }
    return [x[@"name"] localizedStandardCompare:y[@"name"]];
  }];
  if (all.count > max) all = [all subarrayWithRange:NSMakeRange(0, max)];
  emit(@{ @"files": all, @"unreadable": unreadable });
}

// ---------- about ----------
static void about(NSString *path) {
  NSURL *u = [NSURL fileURLWithPath:path];
  if ([path.pathExtension.lowercaseString isEqual:@"pdf"]) {
    CGPDFDocumentRef d = CGPDFDocumentCreateWithURL((__bridge CFURLRef)u);
    emit(d ? @{ @"pages": @(CGPDFDocumentGetNumberOfPages(d)) } : @{});
    return;
  }
  CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)u, NULL);
  NSDictionary *p = src ? CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(src, 0, NULL)) : nil;
  NSNumber *w = p[(id)kCGImagePropertyPixelWidth], *h = p[(id)kCGImagePropertyPixelHeight];
  BOOL side = [p[(id)kCGImagePropertyOrientation] intValue] > 4; // a phone's photo, stored lying down
  emit(w && h ? @{ @"w": side ? h : w, @"h": side ? w : h } : @{});
}

// ---------- carry ----------
static const int64_t MINE = 0x50414E45; // marks the events Grab posts itself ("PANE")
enum { WAITING, LIVE, ENDING };
static _Atomic int stage = WAITING;
static _Atomic bool pressed = false; // Grab's own press is down
static CFMachPortRef tap = NULL;

static CGPoint pointer(void) {
  CGEventRef e = CGEventCreate(NULL);
  CGPoint p = CGEventGetLocation(e);
  CFRelease(e);
  return p;
}
static void postAt(CGEventType type, CGPoint at) {
  CGEventRef e = CGEventCreateMouseEvent(NULL, type, at, kCGMouseButtonLeft);
  CGEventSetIntegerValueField(e, kCGEventSourceUserData, MINE);
  CGEventSetIntegerValueField(e, kCGMouseEventClickState, 1);
  if (type != kCGEventLeftMouseDragged) pressed = type == kCGEventLeftMouseDown;
  CGEventPost(kCGHIDEventTap, e);
  CFRelease(e);
}
static void post(CGEventType type) { postAt(type, pointer()); }
static void finish(NSString *how) {
  if (pressed) post(kCGEventLeftMouseUp);
  emit(@{ @"end": how });
  // A moment for that release to leave this process before it goes.
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ exit(0); });
}

@interface Carrier : NSView <NSDraggingSource, NSDraggingDestination>
@property NSArray<NSURL *> *urls;
@property NSPanel *panel;
@property BOOL home; // the drag is over the panel, so letting go puts the files back
- (void)putBack;
@end
static Carrier *carrier = nil;

@implementation Carrier
- (BOOL)acceptsFirstMouse:(NSEvent *)e { return YES; }
// Over its own panel the drag has nowhere to go, which is how the files get put back.
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)s { self.home = YES; return NSDragOperationNone; }
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)s { return NSDragOperationNone; }

// A small picture of the file itself where that's quick (pictures), its icon otherwise.
static NSImage *picture(NSURL *url) {
  UTType *t = nil;
  [url getResourceValue:&t forKey:NSURLContentTypeKey error:nil];
  if ([t conformsToType:UTTypeImage]) {
    CGImageSourceRef src = CGImageSourceCreateWithURL((__bridge CFURLRef)url, NULL);
    if (src) {
      NSDictionary *o = @{ (id)kCGImageSourceCreateThumbnailFromImageAlways: @YES, (id)kCGImageSourceCreateThumbnailWithTransform: @YES, (id)kCGImageSourceThumbnailMaxPixelSize: @144 };
      CGImageRef img = CGImageSourceCreateThumbnailAtIndex(src, 0, (__bridge CFDictionaryRef)o);
      CFRelease(src);
      if (img) {
        NSImage *out = [[NSImage alloc] initWithCGImage:img size:NSMakeSize(CGImageGetWidth(img) / 2.0, CGImageGetHeight(img) / 2.0)];
        CGImageRelease(img);
        return out;
      }
    }
  }
  NSImage *icon = [NSWorkspace.sharedWorkspace iconForFile:url.path];
  icon.size = NSMakeSize(64, 64);
  return icon;
}

- (void)mouseDown:(NSEvent *)e {
  if (stage != WAITING) return;
  NSPoint at = [self convertPoint:e.locationInWindow fromView:nil];
  NSMutableArray *items = [NSMutableArray new];
  [self.urls enumerateObjectsUsingBlock:^(NSURL *u, NSUInteger i, BOOL *stop) {
    NSDraggingItem *it = [[NSDraggingItem alloc] initWithPasteboardWriter:u];
    // Only the top few are ever seen in the pile, so the rest just use their icon.
    NSImage *img = i < 6 ? picture(u) : [NSWorkspace.sharedWorkspace iconForFile:u.path];
    NSSize s = i < 6 ? img.size : NSMakeSize(64, 64);
    [it setDraggingFrame:NSMakeRect(at.x - s.width / 2, at.y - s.height / 2, s.width, s.height) contents:img];
    [items addObject:it];
  }];
  NSDraggingSession *s = [self beginDraggingSessionWithItems:items event:e source:self];
  s.animatesToStartingPositionsOnCancelOrFail = NO;
  if (self.urls.count > 1) s.draggingFormation = NSDraggingFormationPile;
  stage = LIVE;
  // Out of the way, so what's really under the pointer gets the drag.
  self.panel.ignoresMouseEvents = YES;
  [self.panel orderOut:nil];
  emit(@{ @"on": @YES });
}
// What Finder offers, except throwing files away.
- (NSDragOperation)draggingSession:(NSDraggingSession *)s sourceOperationMaskForDraggingContext:(NSDraggingContext)c {
  return c == NSDraggingContextOutsideApplication ? NSDragOperationCopy | NSDragOperationLink | NSDragOperationGeneric | NSDragOperationMove : NSDragOperationNone;
}
- (void)draggingSession:(NSDraggingSession *)s endedAtPoint:(NSPoint)p operation:(NSDragOperation)op {
  stage = ENDING;
  finish(op == NSDragOperationNone ? @"cancelled" : @"dropped");
}

- (void)placePanel {
  NSPoint p = NSEvent.mouseLocation;
  [self.panel setFrame:NSMakeRect(p.x - 60, p.y - 60, 120, 120) display:YES];
  self.panel.ignoresMouseEvents = NO;
  [self.panel orderFrontRegardless];
}
// The drag only looks at what's under it when the pointer moves, so nudge it until it has seen the panel, and
// let go of the button then. Letting go any sooner would drop the files on the app underneath.
- (void)nudge:(int)n from:(CGPoint)at {
  if (self.home || n >= 16) {
    // Never seen it: Esc, sent to this process alone, calls a drag off too.
    if (!self.home) for (int d = 1; d >= 0; d--) {
      CGEventRef e = CGEventCreateKeyboardEvent(NULL, 53, d);
      CGEventPostToPid(getpid(), e);
      CFRelease(e);
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (self.home ? 20 : 150) * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ if (pressed) post(kCGEventLeftMouseUp); });
    return;
  }
  postAt(kCGEventLeftMouseDragged, CGPointMake(at.x + (n % 2 ? 0 : 2), at.y));
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 25 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ [self nudge:n + 1 from:at]; });
}
- (void)putBack {
  if (stage == ENDING) return;
  if (stage == WAITING) { stage = ENDING; finish(@"cancelled"); return; }
  stage = ENDING;
  // macOS only offers a drag to windows below the one its picture is in. Any higher and the panel is passed
  // over, and the files land on whatever is under it. Just below is above every app's windows.
  self.panel.level = kCGDraggingWindowLevel - 1;
  [self placePanel];
  [self nudge:0 from:pointer()];
  // Should the drag not end by itself, leave anyway: the button is up.
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 1500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ finish(@"cancelled"); });
}
@end

static CGEventRef onEvent(CGEventTapProxy proxy, CGEventType type, CGEventRef e, void *ctx) {
  if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) { CGEventTapEnable(tap, true); return e; }
  if (CGEventGetIntegerValueField(e, kCGEventSourceUserData) == MINE) return e;
  int now = stage;
  if (now == WAITING) return e;
  switch (type) {
    case kCGEventMouseMoved:
      if (now == ENDING) return NULL; // a blink of stillness, so the pointer can't slip off the panel
      CGEventSetType(e, kCGEventLeftMouseDragged);
      CGEventSetIntegerValueField(e, kCGMouseEventButtonNumber, kCGMouseButtonLeft);
      return e;
    case kCGEventLeftMouseDown:
      return NULL; // the button is already down, as far as anyone knows. Its release is the drop.
    case kCGEventLeftMouseUp:
      if (now == ENDING) return NULL; // already being put back
      pressed = false;
      return e;
    case kCGEventRightMouseDown:
      dispatch_async(dispatch_get_main_queue(), ^{ [carrier putBack]; });
      return NULL;
    case kCGEventRightMouseUp:
      return NULL;
    case kCGEventKeyDown:
      if (CGEventGetIntegerValueField(e, kCGKeyboardEventKeycode) != 53) return e; // Esc
      dispatch_async(dispatch_get_main_queue(), ^{ [carrier putBack]; });
      return NULL;
    default: return e;
  }
}

static void carry(NSArray *paths) {
  NSMutableArray *urls = [NSMutableArray new];
  for (NSString *p in paths) if ([NSFileManager.defaultManager fileExistsAtPath:p]) [urls addObject:[NSURL fileURLWithPath:p]];
  if (!urls.count) { emit(@{ @"error": @"gone" }); return; }
  if (!AXIsProcessTrusted()) { emit(@{ @"error": @"access" }); return; }
  CGEventMask mask = CGEventMaskBit(kCGEventMouseMoved) | CGEventMaskBit(kCGEventLeftMouseDown) | CGEventMaskBit(kCGEventLeftMouseUp) |
    CGEventMaskBit(kCGEventRightMouseDown) | CGEventMaskBit(kCGEventRightMouseUp) | CGEventMaskBit(kCGEventKeyDown);
  tap = CGEventTapCreate(kCGHIDEventTap, kCGHeadInsertEventTap, kCGEventTapOptionDefault, mask, onEvent, NULL);
  if (!tap) { emit(@{ @"error": @"access" }); return; }

  [NSApplication sharedApplication];
  [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
  // The tap lives on a thread of its own, so the pointer never waits for anything the drag is doing.
  [NSThread detachNewThreadWithBlock:^{
    CFRunLoopSourceRef src = CFMachPortCreateRunLoopSource(NULL, tap, 0);
    CFRunLoopAddSource(CFRunLoopGetCurrent(), src, kCFRunLoopCommonModes);
    CFRunLoopRun();
  }];

  NSPanel *panel = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, 120, 120) styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
  panel.level = kCGScreenSaverWindowLevel + 10;
  panel.opaque = NO;
  panel.hasShadow = NO;
  panel.backgroundColor = [NSColor colorWithWhite:0 alpha:0.005]; // a fully clear window would let the press through
  panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorStationary | NSWindowCollectionBehaviorIgnoresCycle;
  panel.hidesOnDeactivate = NO;
  carrier = [[Carrier alloc] initWithFrame:NSMakeRect(0, 0, 120, 120)];
  carrier.urls = urls;
  carrier.panel = panel;
  panel.contentView = carrier;
  [carrier registerForDraggedTypes:@[NSPasteboardTypeFileURL]];

  // Pane asks for the files back, or is gone.
  [NSThread detachNewThreadWithBlock:^{
    char line[64];
    while (fgets(line, sizeof line, stdin)) if (!strncmp(line, "cancel", 6)) break;
    dispatch_async(dispatch_get_main_queue(), ^{ [carrier putBack]; });
  }];
  signal(SIGTERM, SIG_IGN);
  static dispatch_source_t term;
  term = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, SIGTERM, 0, dispatch_get_main_queue());
  dispatch_source_set_event_handler(term, ^{ [carrier putBack]; });
  dispatch_resume(term);

  // Press, once the click that chose the files is fully let go. If the press doesn't land (the pointer was
  // moving fast), bring the window back under the pointer and try again.
  __block int tries = 0;
  __block void (^go)(void) = nil;
  void (^attempt)(void) = ^{
    if (stage != WAITING) return;
    if (tries++ >= 8) { stage = ENDING; if (pressed) post(kCGEventLeftMouseUp); emit(@{ @"error": @"stuck" }); exit(1); }
    if (pressed) post(kCGEventLeftMouseUp);
    [carrier placePanel];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 35 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      if (stage == WAITING && !CGEventSourceButtonState(kCGEventSourceStateHIDSystemState, kCGMouseButtonLeft) && NSPointInRect(NSEvent.mouseLocation, carrier.panel.frame)) post(kCGEventLeftMouseDown);
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 160 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ go(); });
    });
  };
  go = attempt;
  dispatch_async(dispatch_get_main_queue(), attempt);
  [NSApp run];
}

int main(int argc, const char **argv) {
  @autoreleasepool {
    NSString *cmd = argc > 1 ? @(argv[1]) : @"";
    id o = parse(argc > 2 ? argv[2] : NULL);
    if ([cmd isEqual:@"list"] && [o isKindOfClass:NSDictionary.class]) list(o);
    else if ([cmd isEqual:@"carry"] && [o isKindOfClass:NSArray.class]) carry(o);
    else if ([cmd isEqual:@"about"] && argc > 2) about(@(argv[2]));
    else if ([cmd isEqual:@"trusted"]) emit(@{ @"trusted": @(AXIsProcessTrusted()) });
    else { fprintf(stderr, "usage: pane-grab list '<json>' | carry '[path, …]' | about <path> | trusted\n"); return 2; }
  }
  return 0;
}
