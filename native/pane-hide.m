// Hide's native helper (tools/hide/): covers parts of the screen for whoever's watching it, for you, or for everyone.
//
// Each shape is two windows, one right on top of the other. The cover is an ordinary window, so a screen share,
// a recording and a screenshot all see it. The picture over it is a live view of what's really underneath, in a
// window macOS leaves out of every capture (NSWindowSharingNone), so only you see it. It fails safe: whatever goes
// wrong with the picture, the cover is still there, and you just see what they see.
//
// That's a shape for "them". One for "me" turns it round: its cover is what macOS leaves out of captures, so you see that
// and they see what's really there. One for "all" has a cover everyone sees. Neither needs a picture, but a cover is over
// what you're drawing with too, so while you draw, theirs is a live copy of that: the bar and the corners stay in reach.
//
//   in   {"op":"look","look":"blur"|"blocks"|"solid","color":"#…","rim":"#…"}
//        {"op":"shapes","shapes":[S…]}   everything there is: anything not named goes
//        {"op":"set","shape":S}          one shape, new or changed (many a second while it's dragged)
//        {"op":"drop","id":…}
//        {"op":"warm","on":bool}         have the pictures ready on every screen, before there's anything to cover
//        {"op":"hand","windows":[n…]}    the windows you're drawing with, one a screen. None once you've put it down
//        {"op":"peek","ms":n}            take the pictures away for a moment, so you see what they see
//   out  {"ev":"ready"}   {"ev":"live","on":bool}   {"ev":"trouble","why":"access"|"stopped"|"failed","say":…}
//
//   S, a shape:  {"id","who":"them"|"me"|"all","kind":"box"|"oval"|"brush","display":<CGDirectDisplayID>,"x","y","w","h",
//                 "r":<a box's corners>,"pts":[x,y,…],"size":<a brush's width>}   in points, from the main screen's top left
//
// Three things here look odd and aren't:
//   - Both windows are in a Space of their own, over all the others. While you go to another Space, or in or out of full
//     screen, macOS leaves every ordinary window out of a capture for half a second, whatever its level (test/spaces.swift).
//   - The picture is 99% opaque and a little smaller than its cover. macOS doesn't draw a window that's fully behind
//     an opaque one, and in a screenshot it then leaves the picture out too: what you're hiding would show. See
//     test/hide.js, which checks this against the real thing.
//   - The blur isn't a blur of what's there. It's the average color of big squares, rounded off, and drawn smooth
//     from those, so there are no letters in it to sharpen back.
//
// Needs Screen Recording, which Pane has asked for. Built by scripts/native.js.
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <IOSurface/IOSurface.h>
#import <dlfcn.h>

static const CGFloat EDGE = 2;      // how much smaller the picture is than its cover, on every side
static const CGFloat CELL = 48;     // the smallest square the blur averages, in points
static const int ROUND = 12;        // and what its colors are rounded to, out of 255
static const NSInteger COVER_LEVEL = 3000, PICTURE_LEVEL = 3001; // over every app, the menu bar and Pane's own layers
static const NSInteger YOURS = 2;   // and a cover that's for you is that much higher, over the pictures
static BOOL seen = NO;              // --seen, for the tests only: the pictures can be captured too

static void emit(NSDictionary *o) {
  NSData *d = [NSJSONSerialization dataWithJSONObject:o options:0 error:nil];
  if (!d) return;
  fwrite(d.bytes, 1, d.length, stdout); fputc('\n', stdout); fflush(stdout);
}
static double num(id v, double or) { return [v isKindOfClass:NSNumber.class] ? [v doubleValue] : or; }
static NSString *str(id v, NSString *or) { return [v isKindOfClass:NSString.class] ? v : or; }
static NSColor *hex(id v, NSColor *or) {
  NSString *s = str(v, nil); unsigned n = 0;
  if (s.length != 7 || ![[NSScanner scannerWithString:[s substringFromIndex:1]] scanHexInt:&n]) return or;
  return [NSColor colorWithSRGBRed:(n >> 16 & 255) / 255.0 green:(n >> 8 & 255) / 255.0 blue:(n & 255) / 255.0 alpha:1];
}

// ---------- one shape ----------
@interface Shape : NSObject
@property NSString *kind, *who;
@property CGDirectDisplayID display;
@property CGRect at;                 // from the main screen's top left
@property CGFloat corner, size;
@property NSArray<NSNumber *> *pts;
@property NSPanel *cover, *picture;
@property CALayer *base, *fog;       // the cover's plain color, and the averaged squares over it
@property CALayer *view;             // the live picture of the screen
@property CAShapeLayer *coverMask, *viewMask, *rim;
@property CFTimeInterval fogAt;
@end
@implementation Shape
@end

@class Eye, Ink;
static NSMutableDictionary<NSString *, Shape *> *shapes;
static NSMutableDictionary<NSNumber *, Eye *> *eyes; // one per screen that has something to show
static NSString *look = @"blur";
static NSColor *solid, *rimColor;
static NSMutableDictionary<NSNumber *, Ink *> *inks; // and one per screen where what you're drawing with is under a cover
static NSArray<NSNumber *> *handWindows;
static BOOL warm = NO, stoppedByYou = NO, peeking = NO;
static void settle(void);
static void paintFog(Shape *s, BOOL now);
static BOOL yours(Shape *s) { return ![s.who isEqual:@"them"]; } // you see its cover

// The main screen's height turns macOS's bottom-up window positions into top-down ones, and back.
static CGFloat flipH(void) { return CGDisplayBounds(CGMainDisplayID()).size.height; }
static NSRect cocoa(CGRect r) { return NSMakeRect(r.origin.x, flipH() - r.origin.y - r.size.height, r.size.width, r.size.height); }

// The Space over the others. macOS has no public way to make one, so it's looked up, and without it they're ordinary windows. At 100 it's
// over every desktop and full screen app, and under the lock screen.
static void lift(NSArray<NSWindow *> *windows) {
  static int conn = 0, space = 0; static int (*add)(int, int, CFArrayRef, int);
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    void *sky = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY);
    if (!sky) return;
    int (*mine)(void) = dlsym(sky, "SLSMainConnectionID"), (*make)(int, int, CFDictionaryRef) = dlsym(sky, "SLSSpaceCreate");
    int (*height)(int, int, int) = dlsym(sky, "SLSSpaceSetAbsoluteLevel"), (*show)(int, CFArrayRef) = dlsym(sky, "SLSShowSpaces");
    add = dlsym(sky, "SLSSpaceAddWindowsAndRemoveFromSpaces");
    if (!mine || !make || !height || !show || !add) return;
    conn = mine(); space = make(conn, 1, NULL);
    if (space) { height(conn, space, 100); show(conn, (__bridge CFArrayRef)@[@(space)]); }
  });
  if (space) add(conn, space, (__bridge CFArrayRef)[windows valueForKey:@"windowNumber"], 7);
}

static NSPanel *panel(NSInteger level, BOOL shared) {
  NSPanel *w = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, 10, 10) styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
  w.opaque = NO; w.backgroundColor = NSColor.clearColor; w.hasShadow = NO; w.ignoresMouseEvents = YES; w.hidesOnDeactivate = NO;
  w.releasedWhenClosed = NO; w.animationBehavior = NSWindowAnimationBehaviorNone; w.level = level;
  w.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorStationary | NSWindowCollectionBehaviorIgnoresCycle;
  w.sharingType = shared ? NSWindowSharingReadOnly : NSWindowSharingNone;
  NSView *v = [NSView new]; v.wantsLayer = YES; v.layer = [CALayer layer]; w.contentView = v;
  return w;
}

// A shape's outline inside its own window (bottom-up), `by` smaller on every side. A brush is a line with a width.
static CGPathRef edgeOf(Shape *s, CGFloat by) CF_RETURNS_RETAINED {
  CGFloat W = s.at.size.width, H = s.at.size.height;
  CGMutablePathRef p = CGPathCreateMutable();
  if ([s.kind isEqual:@"brush"]) {
    NSUInteger n = s.pts.count / 2;
    CGPoint (^pt)(NSUInteger) = ^(NSUInteger i) { return CGPointMake(s.pts[i * 2].doubleValue - s.at.origin.x, H - (s.pts[i * 2 + 1].doubleValue - s.at.origin.y)); };
    if (!n) return p;
    CGPoint a = pt(0);
    CGPathMoveToPoint(p, NULL, a.x, a.y);
    if (n == 1) CGPathAddLineToPoint(p, NULL, a.x + 0.1, a.y);
    for (NSUInteger i = 1; i < n; i++) { // through the middles, the way Scrawl draws a line
      CGPoint b = pt(i);
      if (i == n - 1) CGPathAddLineToPoint(p, NULL, b.x, b.y);
      else { CGPoint c = pt(i + 1); CGPathAddQuadCurveToPoint(p, NULL, b.x, b.y, (b.x + c.x) / 2, (b.y + c.y) / 2); }
    }
    CGPathRef fat = CGPathCreateCopyByStrokingPath(p, NULL, MAX(2, s.size - by * 2), kCGLineCapRound, kCGLineJoinRound, 4);
    CGPathRelease(p);
    return fat;
  }
  CGRect r = CGRectMake(by, by, MAX(1, W - by * 2), MAX(1, H - by * 2));
  if ([s.kind isEqual:@"oval"]) CGPathAddEllipseInRect(p, NULL, r);
  else { CGFloat c = MAX(0, MIN(s.corner - by, MIN(r.size.width, r.size.height) / 2)); CGPathAddRoundedRect(p, NULL, r, c, c); }
  return p;
}

// ---------- the live picture of a screen ----------
@interface Eye : NSObject <SCStreamOutput, SCStreamDelegate>
@property CGDirectDisplayID display;
@property CGRect bounds;
@property CGFloat scale;
@property SCStream *stream;
@property IOSurfaceRef surface; // the latest frame
@property BOOL fresh, dead;
@end
static dispatch_queue_t frames;
@implementation Eye
- (void)stream:(SCStream *)st didOutputSampleBuffer:(CMSampleBufferRef)b ofType:(SCStreamOutputType)t {
  CVImageBufferRef px = CMSampleBufferGetImageBuffer(b);
  IOSurfaceRef io = px ? CVPixelBufferGetIOSurface(px) : NULL;
  if (!io) return; // nothing on the screen changed
  CFRetain(io); CFRetain(b); // the frame is ours until the next one is up
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!self.dead) [self show:io];
    CFRelease(io); CFRelease(b);
  });
}
- (void)show:(IOSurfaceRef)io {
  BOOL first = !self.surface;
  if (self.surface) CFRelease(self.surface);
  self.surface = (IOSurfaceRef)CFRetain(io);
  self.fresh = YES;
  [CATransaction begin]; [CATransaction setDisableActions:YES];
  for (Shape *s in shapes.allValues) if (s.display == self.display && !yours(s)) {
    s.view.contents = (__bridge id)io;
    if (first && !peeking) s.picture.alphaValue = 0.99;
  }
  [CATransaction commit];
  if (first) { for (Shape *s in shapes.allValues) if (s.display == self.display) paintFog(s, YES); emit(@{ @"ev": @"live", @"on": @YES }); }
}
- (void)stream:(SCStream *)st didStopWithError:(NSError *)e { dispatch_async(dispatch_get_main_queue(), ^{ if (!self.dead) [self lost:e]; }); }
- (void)lost:(NSError *)e {
  [self end];
  if (eyes[@(self.display)] == self) [eyes removeObjectForKey:@(self.display)];
  for (Shape *s in shapes.allValues) if (s.display == self.display && !yours(s)) s.picture.alphaValue = 0; // you see the cover, not a stale picture
  BOOL yours = [e.domain isEqual:SCStreamErrorDomain] && e.code == SCStreamErrorUserStopped, no = !CGPreflightScreenCaptureAccess();
  emit(@{ @"ev": @"live", @"on": @NO });
  emit(@{ @"ev": @"trouble", @"why": yours ? @"stopped" : no ? @"access" : @"failed", @"say": e.localizedDescription ?: @"" });
  if (yours || no) { stoppedByYou = YES; return; } // until something's drawn or changed again
  static int again = 0; again = MIN(again + 1, 8);
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 400 * again * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ settle(); });
}
- (void)end {
  self.dead = YES;
  [self.stream stopCaptureWithCompletionHandler:^(NSError *e) {}];
  self.stream = nil;
  if (self.surface) { CFRelease(self.surface); self.surface = NULL; }
}
// Everything on the screen but Hide's own windows: what else Pane has up, drawings and all, is under the covers too.
// So is what you draw shapes with: over a shape, you see it in the picture.
- (SCContentFilter *)filter:(SCShareableContent *)c on:(SCDisplay *)d {
  NSMutableArray *apps = NSMutableArray.array;
  for (SCRunningApplication *a in c.applications) if (a.processID == getpid()) [apps addObject:a];
  return [[SCContentFilter alloc] initWithDisplay:d excludingApplications:apps exceptingWindows:@[]];
}
- (void)start {
  [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:NO completionHandler:^(SCShareableContent *c, NSError *e) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self.dead) return;
      SCDisplay *d = nil;
      for (SCDisplay *x in c.displays) if (x.displayID == self.display) d = x;
      if (!d) { [self lost:e ?: [NSError errorWithDomain:@"hide" code:1 userInfo:@{ NSLocalizedDescriptionKey: @"no such screen" }]]; return; }
      SCStreamConfiguration *k = [SCStreamConfiguration new];
      k.width = self.bounds.size.width * self.scale; k.height = self.bounds.size.height * self.scale;
      k.minimumFrameInterval = CMTimeMake(1, 60); k.queueDepth = 4; k.showsCursor = NO; k.pixelFormat = kCVPixelFormatType_32BGRA;
      CGColorSpaceRef cs = CGDisplayCopyColorSpace(self.display); // no conversion, so the picture matches what's around it
      CFStringRef name = cs ? CGColorSpaceCopyName(cs) : NULL;
      if (name) { k.colorSpaceName = name; CFRelease(name); }
      if (cs) CGColorSpaceRelease(cs);
      self.stream = [[SCStream alloc] initWithFilter:[self filter:c on:d] configuration:k delegate:self];
      NSError *bad = nil;
      if (![self.stream addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:frames error:&bad]) { [self lost:bad]; return; }
      [self.stream startCaptureWithCompletionHandler:^(NSError *x) { if (x) dispatch_async(dispatch_get_main_queue(), ^{ if (!self.dead) [self lost:x]; }); }];
    });
  }];
}
@end

// ---------- what you're drawing with, over the covers that are for you ----------
// A copy of Pane's own clear window, with its see-through parts left see-through.
@interface Ink : NSObject <SCStreamOutput, SCStreamDelegate>
@property CGDirectDisplayID display;
@property CGWindowID window;
@property SCStream *stream;
@property IOSurfaceRef surface;
@property BOOL dead;
@end
static CGFloat clear(Shape *s); // how solid its picture is right now
@implementation Ink
- (void)stream:(SCStream *)st didOutputSampleBuffer:(CMSampleBufferRef)b ofType:(SCStreamOutputType)t {
  CVImageBufferRef px = CMSampleBufferGetImageBuffer(b);
  IOSurfaceRef io = px ? CVPixelBufferGetIOSurface(px) : NULL;
  if (!io) return;
  CFRetain(io); CFRetain(b);
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!self.dead) {
      if (self.surface) CFRelease(self.surface);
      self.surface = (IOSurfaceRef)CFRetain(io);
      [CATransaction begin]; [CATransaction setDisableActions:YES];
      for (Shape *s in shapes.allValues) if (s.display == self.display && yours(s)) { s.view.contents = (__bridge id)io; s.picture.alphaValue = clear(s); }
      [CATransaction commit];
    }
    CFRelease(io); CFRelease(b);
  });
}
- (void)stream:(SCStream *)st didStopWithError:(NSError *)e { dispatch_async(dispatch_get_main_queue(), ^{ if (!self.dead) [self end]; }); }
- (void)end {
  self.dead = YES;
  [self.stream stopCaptureWithCompletionHandler:^(NSError *e) {}];
  self.stream = nil;
  if (self.surface) { CFRelease(self.surface); self.surface = NULL; }
  for (Shape *s in shapes.allValues) if (s.display == self.display && yours(s)) { s.picture.alphaValue = 0; s.view.contents = nil; }
}
- (void)start:(int)tries {
  [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:NO completionHandler:^(SCShareableContent *c, NSError *e) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self.dead) return;
      SCWindow *w = nil;
      for (SCWindow *x in c.windows) if (x.windowID == self.window) w = x;
      if (!w) { if (tries > 0) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 80 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ if (!self.dead) [self start:tries - 1]; }); return; }
      CGFloat scale = 1; for (NSScreen *x in NSScreen.screens) if ([x.deviceDescription[@"NSScreenNumber"] unsignedIntValue] == self.display) scale = x.backingScaleFactor;
      SCStreamConfiguration *k = [SCStreamConfiguration new];
      k.width = w.frame.size.width * scale; k.height = w.frame.size.height * scale;
      k.minimumFrameInterval = CMTimeMake(1, 60); k.queueDepth = 4; k.showsCursor = NO; k.pixelFormat = kCVPixelFormatType_32BGRA; k.backgroundColor = CGColorGetConstantColor(kCGColorClear);
      self.stream = [[SCStream alloc] initWithFilter:[[SCContentFilter alloc] initWithDesktopIndependentWindow:w] configuration:k delegate:self];
      if (![self.stream addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:frames error:nil]) return;
      [self.stream startCaptureWithCompletionHandler:^(NSError *x) { if (x) emit(@{ @"ev": @"trouble", @"why": @"hand", @"say": x.localizedDescription ?: @"" }); }];
    });
  }];
}
@end
static CGFloat clear(Shape *s) {
  if (peeking) return 0;
  return (yours(s) ? inks[@(s.display)].surface : eyes[@(s.display)].surface) ? 0.99 : 0;
}
// And its cover: one that only you see isn't there while you look at what they see. It's a touch see-through for the
// same reason a picture is: macOS would leave what's under it out of their share.
static CGFloat covered(Shape *s) { return [s.who isEqual:@"me"] ? (peeking ? 0 : 0.997) : 1; }

// ---------- what they see ----------
// Averages the screen under a shape into big squares. Never fewer than CELL points each, and never more than a
// few across, so even huge letters don't come through.
static void paintFog(Shape *s, BOOL now) {
  CFTimeInterval t = CACurrentMediaTime();
  if ([look isEqual:@"solid"]) { s.fog.contents = nil; return; }
  if (!now && t - s.fogAt < 0.5) return;
  if (now && t - s.fogAt < 0.1) return;
  Eye *e = eyes[@(s.display)];
  IOSurfaceRef io = e.surface;
  if (!io) return;
  s.fogAt = t;
  CGFloat W = s.at.size.width, H = s.at.size.height, cell = MAX(CELL, MIN(W, H) / 4);
  int nx = MAX(1, (int)(W / cell)), ny = MAX(1, (int)(H / cell));
  float *avg = calloc(nx * ny * 3, sizeof(float));
  IOSurfaceLock(io, kIOSurfaceLockReadOnly, NULL);
  const uint8_t *px = IOSurfaceGetBaseAddress(io);
  size_t row = IOSurfaceGetBytesPerRow(io); int iw = (int)IOSurfaceGetWidth(io), ih = (int)IOSurfaceGetHeight(io);
  CGFloat ox = s.at.origin.x - e.bounds.origin.x, oy = s.at.origin.y - e.bounds.origin.y;
  for (int j = 0; j < ny; j++) for (int i = 0; i < nx; i++) {
    double r = 0, g = 0, b = 0; int n = 0;
    for (int v = 0; v < 20; v++) for (int u = 0; u < 20; u++) {
      int x = (int)((ox + W * (i + (u + 0.5) / 20) / nx) * e.scale), y = (int)((oy + H * (j + (v + 0.5) / 20) / ny) * e.scale);
      const uint8_t *p = px + MAX(0, MIN(ih - 1, y)) * row + MAX(0, MIN(iw - 1, x)) * 4;
      b += p[0]; g += p[1]; r += p[2]; n++;
    }
    float *a = avg + (j * nx + i) * 3;
    a[0] = r / n; a[1] = g / n; a[2] = b / n;
    for (int c = 0; c < 3; c++) a[c] = MIN(255, roundf(a[c] / ROUND) * ROUND);
  }
  IOSurfaceUnlock(io, kIOSurfaceLockReadOnly, NULL);
  // Blocks are the squares as they are. The blur eases from each one's middle to the next.
  BOOL blocks = [look isEqual:@"blocks"];
  int ow = blocks ? nx : MAX(2, (int)(W / 6)), oh = blocks ? ny : MAX(2, (int)(H / 6));
  CGColorSpaceRef cs = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef ctx = CGBitmapContextCreate(NULL, ow, oh, 8, 0, cs, kCGImageAlphaNoneSkipLast);
  uint8_t *out = CGBitmapContextGetData(ctx); size_t orow = CGBitmapContextGetBytesPerRow(ctx);
  for (int y = 0; y < oh; y++) for (int x = 0; x < ow; x++) {
    uint8_t *o = out + y * orow + x * 4;
    if (blocks) { float *a = avg + (y * nx + x) * 3; for (int c = 0; c < 3; c++) o[c] = a[c]; continue; }
    float fx = MAX(0, MIN(nx - 1, (x + 0.5f) / ow * nx - 0.5f)), fy = MAX(0, MIN(ny - 1, (y + 0.5f) / oh * ny - 0.5f));
    int x0 = (int)fx, y0 = (int)fy, x1 = MIN(nx - 1, x0 + 1), y1 = MIN(ny - 1, y0 + 1);
    float tx = fx - x0, ty = fy - y0; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    for (int c = 0; c < 3; c++) {
      float a = avg[(y0 * nx + x0) * 3 + c] * (1 - tx) + avg[(y0 * nx + x1) * 3 + c] * tx, b = avg[(y1 * nx + x0) * 3 + c] * (1 - tx) + avg[(y1 * nx + x1) * 3 + c] * tx;
      o[c] = a * (1 - ty) + b * ty;
    }
  }
  CGImageRef img = CGBitmapContextCreateImage(ctx);
  s.fog.magnificationFilter = blocks ? kCAFilterNearest : kCAFilterLinear;
  [CATransaction begin];
  if (now) [CATransaction setDisableActions:YES]; else [CATransaction setAnimationDuration:0.45];
  s.fog.contents = (__bridge id)img;
  [CATransaction commit];
  CGImageRelease(img); CGContextRelease(ctx); CGColorSpaceRelease(cs); free(avg);
}

// ---------- shapes ----------
static void dress(Shape *s) {
  [CATransaction begin]; [CATransaction setDisableActions:YES];
  s.base.backgroundColor = ([look isEqual:@"solid"] ? solid : [NSColor colorWithSRGBRed:0.42 green:0.44 blue:0.47 alpha:1]).CGColor;
  s.rim.strokeColor = rimColor.CGColor;
  [CATransaction commit];
  s.fogAt = 0; paintFog(s, YES);
}
static void place(Shape *s) {
  NSRect f = cocoa(s.at), in = NSMakeRect(0, 0, f.size.width, f.size.height);
  CGRect d = CGDisplayBounds(s.display);
  [CATransaction begin]; [CATransaction setDisableActions:YES];
  [s.cover setFrame:f display:NO]; [s.picture setFrame:f display:NO];
  s.base.frame = s.fog.frame = s.coverMask.frame = s.viewMask.frame = s.rim.frame = in;
  // The whole screen's picture, slid so the part under the shape shows through its outline.
  NSRect whole = cocoa(d);
  s.view.frame = CGRectMake(whole.origin.x - f.origin.x, whole.origin.y - f.origin.y, whole.size.width, whole.size.height);
  CGPathRef big = edgeOf(s, 0), small = edgeOf(s, EDGE), line = edgeOf(s, EDGE + 0.5);
  s.coverMask.path = big; s.viewMask.path = yours(s) ? big : small; s.rim.path = line;
  CGPathRelease(big); CGPathRelease(small); CGPathRelease(line);
  [CATransaction commit];
}
static void put(NSDictionary *o) {
  NSString *key = [o[@"id"] description];
  if (!key.length) return;
  Shape *s = shapes[key];
  BOOL fresh = !s;
  if (fresh) s = [Shape new];
  NSString *who = str(o[@"who"], @"them");
  if (![@[@"me", @"all"] containsObject:who]) who = @"them";
  BOOL turned = ![who isEqual:s.who];
  s.who = who;
  s.kind = str(o[@"kind"], @"box"); s.display = (CGDirectDisplayID)num(o[@"display"], CGMainDisplayID());
  s.at = CGRectMake(num(o[@"x"], 0), num(o[@"y"], 0), MAX(1, num(o[@"w"], 1)), MAX(1, num(o[@"h"], 1)));
  s.corner = num(o[@"r"], 10); s.size = num(o[@"size"], 40);
  NSMutableArray *pts = NSMutableArray.array;
  for (id v in [o[@"pts"] isKindOfClass:NSArray.class] ? o[@"pts"] : @[]) [pts addObject:@(num(v, 0))];
  s.pts = pts;
  if (fresh) {
    shapes[key] = s;
    s.cover = panel(COVER_LEVEL, YES); s.picture = panel(PICTURE_LEVEL, seen);
    CALayer *cl = s.cover.contentView.layer, *pl = s.picture.contentView.layer;
    s.base = CALayer.layer; s.fog = CALayer.layer; s.fog.contentsGravity = kCAGravityResize;
    [cl addSublayer:s.base]; [cl addSublayer:s.fog];
    s.coverMask = CAShapeLayer.layer; cl.mask = s.coverMask;
    CALayer *hold = CALayer.layer;
    s.view = CALayer.layer; s.view.contentsGravity = kCAGravityResize;
    s.viewMask = CAShapeLayer.layer; hold.mask = s.viewMask;
    [hold addSublayer:s.view]; [pl addSublayer:hold];
    s.rim = CAShapeLayer.layer; s.rim.fillColor = NULL; s.rim.lineWidth = 1.5; [pl addSublayer:s.rim];
  }
  if (turned) { // for someone else now. The cover stays up the whole time
    NSInteger up = yours(s) ? YOURS : 0;
    s.cover.level = COVER_LEVEL + up; s.picture.level = PICTURE_LEVEL + up;
    s.cover.sharingType = [who isEqual:@"me"] && !seen ? NSWindowSharingNone : NSWindowSharingReadOnly;
    s.cover.alphaValue = covered(s); s.picture.alphaValue = clear(s); s.view.contents = nil;
  }
  IOSurfaceRef io = yours(s) ? inks[@(s.display)].surface : eyes[@(s.display)].surface;
  if (io) [CATransaction begin], [CATransaction setDisableActions:YES], s.view.contents = (__bridge id)io, [CATransaction commit];
  place(s);
  if (fresh) { dress(s); [s.cover orderFrontRegardless]; [s.picture orderFrontRegardless]; lift(@[s.cover, s.picture]); }
  else paintFog(s, YES);
}
static void drop(NSString *key) {
  Shape *s = shapes[key];
  if (!s) return;
  [shapes removeObjectForKey:key];
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext *c) { c.duration = 0.16; s.cover.animator.alphaValue = 0; s.picture.animator.alphaValue = 0; }
    completionHandler:^{ [s.cover close]; [s.picture close]; s.view.contents = nil; }];
}

// A picture for each screen with a shape on it (and every screen, while something's being drawn), and no others.
static void settle(void) {
  NSMutableSet *want = NSMutableSet.set;
  if (!stoppedByYou) {
    BOOL flat = [look isEqual:@"solid"]; // then a cover that's for you needs nothing of what's under it
    for (Shape *s in shapes.allValues) if (!flat || !yours(s)) [want addObject:@(s.display)];
    if (warm) for (NSScreen *x in NSScreen.screens) [want addObject:x.deviceDescription[@"NSScreenNumber"]];
  }
  for (NSNumber *k in eyes.allKeys) {
    Eye *e = eyes[k];
    CGFloat scale = 1; for (NSScreen *x in NSScreen.screens) if ([x.deviceDescription[@"NSScreenNumber"] isEqual:k]) scale = x.backingScaleFactor;
    if ([want containsObject:k] && CGRectEqualToRect(e.bounds, CGDisplayBounds(e.display)) && e.scale == scale) continue;
    [e end]; [eyes removeObjectForKey:k];
  }
  for (NSNumber *k in want) {
    if (eyes[k]) continue;
    NSScreen *on = nil; for (NSScreen *x in NSScreen.screens) if ([x.deviceDescription[@"NSScreenNumber"] isEqual:k]) on = x;
    if (!on) continue; // unplugged
    Eye *e = [Eye new];
    e.display = k.unsignedIntValue; e.bounds = CGDisplayBounds(e.display); e.scale = on.backingScaleFactor;
    eyes[k] = e;
    [e start];
  }
  NSMutableDictionary<NSNumber *, NSNumber *> *hands = NSMutableDictionary.dictionary; // screen -> the window you draw with there
  if (handWindows.count) {
    NSMutableSet *over = NSMutableSet.set; for (Shape *s in shapes.allValues) if (yours(s)) [over addObject:@(s.display)];
    for (NSDictionary *w in over.count ? CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionAll, kCGNullWindowID)) : @[]) {
      if (![handWindows containsObject:w[(id)kCGWindowNumber]]) continue;
      CGRect r; if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)w[(id)kCGWindowBounds], &r)) continue;
      for (NSNumber *k in over) if (CGRectContainsPoint(CGDisplayBounds(k.unsignedIntValue), CGPointMake(CGRectGetMidX(r), CGRectGetMidY(r)))) hands[k] = w[(id)kCGWindowNumber];
    }
  }
  for (NSNumber *k in inks.allKeys) if (!hands[k] || hands[k].unsignedIntValue != inks[k].window || inks[k].dead) { Ink *i = inks[k]; [inks removeObjectForKey:k]; if (!i.dead) [i end]; }
  for (NSNumber *k in hands) if (!inks[k]) { Ink *i = [Ink new]; i.display = k.unsignedIntValue; i.window = hands[k].unsignedIntValue; inks[k] = i; [i start:12]; }
}

static void tick(void) {
  for (Eye *e in eyes.allValues) if (e.fresh) { e.fresh = NO; for (Shape *s in shapes.allValues) if (s.display == e.display) paintFog(s, NO); }
}
static void hear(NSDictionary *o) {
  NSString *op = str(o[@"op"], @"");
  if ([op isEqual:@"look"]) {
    look = str(o[@"look"], look); solid = hex(o[@"color"], solid); rimColor = hex(o[@"rim"], rimColor);
    for (Shape *s in shapes.allValues) dress(s);
    settle();
  } else if ([op isEqual:@"shapes"]) {
    stoppedByYou = NO;
    NSMutableSet *named = NSMutableSet.set;
    for (NSDictionary *s in o[@"shapes"]) { [named addObject:[s[@"id"] description]]; put(s); }
    for (NSString *k in shapes.allKeys) if (![named containsObject:k]) drop(k);
    settle();
  } else if ([op isEqual:@"set"]) { stoppedByYou = NO; put(o[@"shape"]); settle(); }
  else if ([op isEqual:@"drop"]) { drop([o[@"id"] description]); settle(); }
  else if ([op isEqual:@"warm"]) { warm = num(o[@"on"], 0) != 0; if (warm) stoppedByYou = NO; settle(); }
  else if ([op isEqual:@"hand"]) { handWindows = [o[@"windows"] isKindOfClass:NSArray.class] ? o[@"windows"] : @[]; settle(); }
  else if ([op isEqual:@"peek"]) {
    static int turn = 0; int mine = ++turn;
    double ms = num(o[@"ms"], 3000);
    peeking = ms > 0;
    void (^fade)(void) = ^{ [NSAnimationContext runAnimationGroup:^(NSAnimationContext *c) { c.duration = 0.22; for (Shape *s in shapes.allValues) { s.picture.animator.alphaValue = clear(s); if ([s.who isEqual:@"me"]) s.cover.animator.alphaValue = covered(s); } }]; };
    fade();
    if (peeking) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, ms * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ if (mine == turn) { peeking = NO; fade(); } });
  }
}

int main(int argc, const char **argv) {
  @autoreleasepool {
    for (int i = 1; i < argc; i++) if (!strcmp(argv[i], "--seen")) seen = YES;
    NSApplication *app = NSApplication.sharedApplication;
    app.activationPolicy = NSApplicationActivationPolicyAccessory;
    shapes = NSMutableDictionary.dictionary; eyes = NSMutableDictionary.dictionary; inks = NSMutableDictionary.dictionary; handWindows = @[];
    solid = hex(@"#20242C", nil); rimColor = hex(@"#FFD84A", nil);
    frames = dispatch_queue_create("frames", dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INTERACTIVE, 0));
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidChangeScreenParametersNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *n) { for (Shape *s in shapes.allValues) place(s); settle(); }];
    NSTimer *a = [NSTimer scheduledTimerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *t) { tick(); }]; a.tolerance = 0.1;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0), ^{
      char *line = NULL; size_t cap = 0; ssize_t n;
      while ((n = getline(&line, &cap, stdin)) > 0) {
        NSDictionary *o = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:line length:n] options:0 error:nil];
        if ([o isKindOfClass:NSDictionary.class]) dispatch_async(dispatch_get_main_queue(), ^{ @autoreleasepool { hear(o); } });
      }
      dispatch_async(dispatch_get_main_queue(), ^{ exit(0); }); // Pane has gone
    });
    emit(@{ @"ev": @"ready" });
    [app run];
  }
  return 0;
}
