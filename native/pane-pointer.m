// The Mouse tool's native helper (tools/mouse/), for what Electron can't do with the pointer.
//
//   pane-pointer watch             Streams "x y buttons flags cursor" to stdout, one line whenever something
//                                  changes. Reads "hide" and "show" on stdin: hide takes the Mac's own pointer off
//                                  the screen in every app, so Pane can draw another in its place.
//                                    flags   1: you're typing in a text field, so macOS would hide the pointer
//                                            2: the app in front has hidden the pointer itself (a film, a game)
//                                    cursor  what the pointer would look like now: arrow, text, hand, resize-ew…
//                                            "other" for one an app drew itself, "blank" for an empty one
//   pane-pointer get               Prints the Mac's mouse settings as JSON: { speed: { v, set }, … }. `set` is
//                                  false while macOS is using its own default.
//   pane-pointer set '<json>'      Changes some: { "speed": 1.5, "dbl": null }. null goes back to macOS's
//                                  default. They apply right away, and are kept the way System Settings keeps them.
//
// It can't leave you without a pointer. Hiding belongs to this process's connection to the window server, so if
// it dies macOS shows the pointer again. And Pane has to keep repeating "hide" (about once a second): if Pane
// freezes, the pointer comes back by itself.
//
// None of this needs a permission. Built by scripts/native.js.
#import <AppKit/AppKit.h>
#import <IOKit/hidsystem/IOHIDLib.h>
#import <IOKit/hidsystem/IOHIDParameter.h>
#import <IOKit/hidsystem/event_status_driver.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <math.h>
#include <unistd.h>
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
#pragma clang diagnostic ignored "-Warc-performSelector-leaks"

// Looked up by name, so a macOS without one of these loses that part and nothing else.
static int (*MainConnection)(void);
static int (*SetConnectionProperty)(int, int, CFStringRef, CFTypeRef);
static int (*CursorSeed)(void);
static int (*GetCursorScale)(int, float *);
static int (*SetCursorScale)(int, float);
static void lookUp(void) {
  dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY);
  MainConnection = dlsym(RTLD_DEFAULT, "SLSMainConnectionID");
  SetConnectionProperty = dlsym(RTLD_DEFAULT, "SLSSetConnectionProperty");
  CursorSeed = dlsym(RTLD_DEFAULT, "SLSCurrentCursorSeed");
  GetCursorScale = dlsym(RTLD_DEFAULT, "SLSGetCursorScale");
  SetCursorScale = dlsym(RTLD_DEFAULT, "SLSSetCursorScale");
}

// ---------- which pointer is showing ----------
// The window server says when the pointer's picture changes, and what it is now. Its outline is compared with
// macOS's own pointers: only the outline, so one you've recolored in Accessibility still matches.
#define GRID 24
typedef struct { char name[20]; float alpha[GRID * GRID]; float rgb[3]; float aspect; } Look;
static Look known[96];
static int knownCount = 0;

static BOOL lookOf(NSImage *image, Look *out) {
  CGImageRef im = [image CGImageForProposedRect:NULL context:nil hints:nil];
  if (!im) return NO;
  size_t w = CGImageGetWidth(im), h = CGImageGetHeight(im);
  if (!w || !h || w > 2048 || h > 2048) return NO;
  uint8_t *px = calloc(w * h, 4);
  CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
  CGContextRef ctx = CGBitmapContextCreate(px, w, h, 8, w * 4, space, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
  CGColorSpaceRelease(space);
  if (!ctx) { free(px); return NO; }
  CGContextDrawImage(ctx, CGRectMake(0, 0, w, h), im);
  long left = (long)w, right = -1, top = (long)h, bottom = -1;
  for (long y = 0; y < (long)h; y++) for (long x = 0; x < (long)w; x++) {
    if (px[(y * w + x) * 4 + 3] < 128) continue;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  BOOL any = right >= left && bottom >= top;
  if (any) {
    long bw = right - left + 1, bh = bottom - top + 1;
    out->aspect = (float)bw / bh;
    float sum[3] = { 0, 0, 0 }, n = 0;
    for (int j = 0; j < GRID; j++) for (int i = 0; i < GRID; i++) {
      long x = left + (long)((i + 0.5) * bw / GRID), y = top + (long)((j + 0.5) * bh / GRID);
      uint8_t *p = px + (y * w + x) * 4;
      out->alpha[j * GRID + i] = p[3] / 255.f;
      // The lower right holds the badge on "copy" and "not allowed": green or not is all that tells them apart.
      if (i > GRID / 2 && j > GRID / 2 && p[3] > 127) { for (int c = 0; c < 3; c++) sum[c] += p[c] / 255.f; n++; }
    }
    for (int c = 0; c < 3; c++) out->rgb[c] = n ? sum[c] / n : 0;
  }
  CGContextRelease(ctx);
  free(px);
  return any;
}
static void learn(const char *name, NSImage *image) {
  if (!image || knownCount >= 96) return;
  Look *k = &known[knownCount];
  strlcpy(k->name, name, sizeof k->name);
  if (lookOf(image, k)) knownCount++;
}
static void learnAll(void) {
  // Asked of AppKit, and read from the files behind them (which is what most apps end up showing).
  NSDictionary *asked = @{
    @"arrowCursor": @"arrow", @"IBeamCursor": @"text", @"IBeamCursorForVerticalLayout": @"vtext", @"pointingHandCursor": @"hand",
    @"openHandCursor": @"grab", @"closedHandCursor": @"grabbing", @"dragCopyCursor": @"copy", @"dragLinkCursor": @"link",
    @"operationNotAllowedCursor": @"no", @"crosshairCursor": @"other", @"contextualMenuCursor": @"other", @"disappearingItemCursor": @"other",
    @"resizeLeftRightCursor": @"resize-ew", @"resizeLeftCursor": @"resize-ew", @"resizeRightCursor": @"resize-ew",
    @"resizeUpDownCursor": @"resize-ns", @"resizeUpCursor": @"resize-ns", @"resizeDownCursor": @"resize-ns",
    @"_windowResizeEastWestCursor": @"resize-ew", @"_windowResizeEastCursor": @"resize-ew", @"_windowResizeWestCursor": @"resize-ew",
    @"_windowResizeNorthSouthCursor": @"resize-ns", @"_windowResizeNorthCursor": @"resize-ns", @"_windowResizeSouthCursor": @"resize-ns",
    @"_windowResizeNorthWestSouthEastCursor": @"resize-nwse", @"_windowResizeNorthWestCursor": @"resize-nwse", @"_windowResizeSouthEastCursor": @"resize-nwse",
    @"_windowResizeNorthEastSouthWestCursor": @"resize-nesw", @"_windowResizeNorthEastCursor": @"resize-nesw", @"_windowResizeSouthWestCursor": @"resize-nesw",
  };
  for (NSString *sel in asked) {
    // Some of these aren't there, or only say they are.
    @try {
      if ([NSCursor respondsToSelector:NSSelectorFromString(sel)]) learn([asked[sel] UTF8String], [(NSCursor *)[NSCursor performSelector:NSSelectorFromString(sel)] image]);
    } @catch (NSException *e) {}
  }
  NSString *dir = @"/System/Library/Frameworks/ApplicationServices.framework/Versions/A/Frameworks/HIServices.framework/Versions/A/Resources/cursors";
  NSDictionary *files = @{
    @"ibeamhorizontal": @"text", @"ibeamvertical": @"vtext", @"pointinghand": @"hand", @"openhand": @"grab", @"closedhand": @"grabbing",
    @"copy": @"copy", @"makealias": @"link", @"notallowed": @"no", @"move": @"grab",
    @"resizeleftright": @"resize-ew", @"resizeleft": @"resize-ew", @"resizeright": @"resize-ew", @"resizeeastwest": @"resize-ew", @"resizeeast": @"resize-ew", @"resizewest": @"resize-ew",
    @"resizeupdown": @"resize-ns", @"resizeup": @"resize-ns", @"resizedown": @"resize-ns", @"resizenorthsouth": @"resize-ns", @"resizenorth": @"resize-ns", @"resizesouth": @"resize-ns",
    @"resizenorthwestsoutheast": @"resize-nwse", @"resizenorthwest": @"resize-nwse", @"resizesoutheast": @"resize-nwse",
    @"resizenortheastsouthwest": @"resize-nesw", @"resizenortheast": @"resize-nesw", @"resizesouthwest": @"resize-nesw",
    @"cross": @"other", @"cell": @"other", @"help": @"other", @"zoomin": @"other", @"zoomout": @"other", @"contextualmenu": @"other",
    @"poof": @"other", @"busybutclickable": @"other", @"screenshotselection": @"other", @"screenshotwindow": @"other",
  };
  for (NSString *f in files) {
    NSImage *pdf = [[NSImage alloc] initWithContentsOfFile:[dir stringByAppendingFormat:@"/%@/cursor.pdf", f]];
    if (!pdf) continue;
    // Drawn at twice its size, as it is on a Retina screen.
    NSImage *big = [NSImage imageWithSize:NSMakeSize(pdf.size.width * 2, pdf.size.height * 2) flipped:NO drawingHandler:^BOOL(NSRect r) { [pdf drawInRect:r]; return YES; }];
    learn([files[f] UTF8String], big);
  }
}
static const char *cursorNow(void) {
  NSCursor *cursor = [NSCursor currentSystemCursor];
  if (!cursor) return "arrow"; // a macOS that won't say: one pointer for everything
  Look now;
  if (!lookOf(cursor.image, &now)) return "blank";
  float score[96], best = 1e9;
  for (int k = 0; k < knownCount; k++) {
    float off = 0;
    for (int i = 0; i < GRID * GRID; i++) off += fabsf(now.alpha[i] - known[k].alpha[i]);
    score[k] = off / (GRID * GRID) + fabsf(logf(now.aspect / known[k].aspect)) * 0.5f;
    if (score[k] < best) best = score[k];
  }
  if (best > 0.16f) return "other";
  // Near ties go to the closest color.
  int pick = -1;
  float nearest = 1e9;
  for (int k = 0; k < knownCount; k++) {
    if (score[k] > best + 0.012f) continue;
    float d = score[k];
    for (int c = 0; c < 3; c++) d += fabsf(now.rgb[c] - known[k].rgb[c]);
    if (d < nearest) { nearest = d; pick = k; }
  }
  return pick < 0 ? "other" : known[pick].name;
}

// ---------- hiding the Mac's own pointer ----------
static int hides = 0;
static void hidePointer(void) { if (CGDisplayHideCursor(CGMainDisplayID()) == kCGErrorSuccess) hides++; }
// The window server counts hides, so each one needs its own show.
static void showPointer(void) { for (; hides > 0; hides--) CGDisplayShowCursor(CGMainDisplayID()); }
static void redrawPointer(void) {
  // A background app's pointer is only redrawn when it moves, so "move" it to where it is. Re-associating skips
  // the short freeze macOS adds after that.
  CGEventRef e = CGEventCreate(NULL);
  if (!e) return;
  CGWarpMouseCursorPosition(CGEventGetLocation(e));
  CGAssociateMouseAndMouseCursorPosition(true);
  CFRelease(e);
}
static double clockNow(void) { return clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e9; }

static int watch(void) {
  [NSApplication sharedApplication];
  // Without this, hiding only works while the app that asks is in front.
  if (MainConnection && SetConnectionProperty) SetConnectionProperty(MainConnection(), MainConnection(), CFSTR("SetsCursorInBackground"), kCFBooleanTrue);
  learnAll();
  fcntl(STDIN_FILENO, F_SETFL, O_NONBLOCK);
  setvbuf(stdout, NULL, _IOLBF, 0);

  BOOL wantHidden = NO, appHid = NO, typing = NO;
  double heard = clockNow(), movedAt = clockNow(), readAgain = 0, askNext = 0;
  double lastX = -1e9, lastY = -1e9;
  int lastButtons = -1, lastFlags = -1, lastSeed = -1, pass = 0;
  const char *cursor = "arrow", *lastCursor = "";
  char buf[256], line[32];
  size_t len = 0;

  for (;;) @autoreleasepool {
    double now = clockNow();
    ssize_t n = read(STDIN_FILENO, buf, sizeof buf);
    if (n == 0) break; // Pane is gone
    for (ssize_t i = 0; i < n; i++) {
      if (buf[i] != '\n') { if (len < sizeof line - 1) line[len++] = buf[i]; continue; }
      line[len] = 0;
      len = 0;
      heard = now;
      if (!strcmp(line, "hide") && !wantHidden) { wantHidden = YES; appHid = NO; askNext = now + 1.2; hidePointer(); }
      else if (!strcmp(line, "show") && wantHidden) { wantHidden = NO; appHid = NO; showPointer(); redrawPointer(); }
    }
    // Pane has stopped repeating itself: it's stuck. Give the pointer back until it's heard from again.
    if (wantHidden && now - heard > 4) { wantHidden = NO; appHid = NO; showPointer(); redrawPointer(); }

    // The Dock, the menu bar and some games bring the pointer back: hide it again before it can be noticed.
    if (wantHidden && CGCursorIsVisible()) { showPointer(); hidePointer(); }

    CGEventRef e = CGEventCreate(NULL);
    if (!e) { usleep(12000); continue; }
    CGPoint p = CGEventGetLocation(e);
    CFRelease(e);
    int buttons = 0;
    for (int b = 0; b < 3; b++) if (CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, b)) buttons |= 1 << b;
    BOOL moved = p.x != lastX || p.y != lastY;
    if (moved || buttons) movedAt = now;

    int seed = CursorSeed ? CursorSeed() : 0;
    if (seed != lastSeed || (readAgain && now > readAgain)) {
      // Read once more a moment later: the picture can land just after the news of it.
      readAgain = seed != lastSeed ? now + 0.04 : 0;
      lastSeed = seed;
      cursor = cursorNow();
    }

    // Has the app in front hidden the pointer itself? Let go of this process's own hide for an instant: if the
    // pointer still isn't there, someone else is holding it. Asked while it rests, then again as it moves.
    if (wantHidden && now > askNext && (appHid ? moved || now - movedAt > 1 : !buttons && now - movedAt > 1)) {
      showPointer();
      // The window server takes most of a millisecond to say so. Any sooner and it always looks hidden.
      BOOL seen = NO;
      for (int i = 0; i < 15 && !(seen = CGCursorIsVisible()); i++) usleep(200);
      appHid = !seen;
      hidePointer();
      double rest = now - movedAt;
      askNext = now + (appHid ? 0.08 : rest < 15 ? 1.5 : 4);
    } else if (wantHidden && moved && !appHid && askNext > now + 1.5) askNext = now + 1.2;

    // Typing hides the pointer in a text field until the mouse moves.
    if (++pass % 8 == 0) {
      double key = CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGEventKeyDown);
      typing = key < 2 && key < now - movedAt ? YES : typing;
    }
    if (moved || buttons) typing = NO;
    int flags = (typing ? 1 : 0) | (appHid ? 2 : 0);

    if (moved || buttons != lastButtons || flags != lastFlags || strcmp(cursor, lastCursor)) {
      if (printf("%.2f %.2f %d %d %s\n", p.x, p.y, buttons, flags, cursor) < 0) break;
      lastX = p.x; lastY = p.y; lastButtons = buttons; lastFlags = flags; lastCursor = cursor;
    }
    usleep(now - movedAt < 1 ? 4000 : 12000); // slower once it's been still for a second
  }
  showPointer();
  return 0;
}

// ---------- the Mac's mouse settings ----------
// Each is kept in macOS's own preferences (where System Settings keeps it) and handed to the running system, so it
// works now and after a restart. The pointer's size is the exception: macOS only lets System Settings keep that
// one, so Pane sets it again each time it opens.
typedef struct { const char *key; const char *pref; const char *hid; double usual, low, high; } Setting;
static const Setting SETTINGS[] = {
  { "speed", "com.apple.mouse.scaling", "HIDMouseAcceleration", 0.6875, 0, 6 },
  { "track", "com.apple.trackpad.scaling", "HIDTrackpadAcceleration", 0.6875, 0, 6 },
  { "scroll", "com.apple.scrollwheel.scaling", "HIDMouseScrollAcceleration", 0.3125, 0, 6 },
  { "linear", "com.apple.mouse.linear", NULL, 0, 0, 1 },
  { "natural", "com.apple.swipescrolldirection", NULL, 1, 0, 1 },
  { "dbl", "com.apple.mouse.doubleClickThreshold", NULL, 0.5, 0.15, 3 },
  { "jump", "AppleScrollerPagingBehavior", NULL, 0, 0, 1 },
  { "size", NULL, NULL, 1, 1, 4 },
};
#define COUNT (sizeof SETTINGS / sizeof *SETTINGS)
static BOOL is(const Setting *s, const char *key) { return !strcmp(s->key, key); }
static BOOL isSwitch(const Setting *s) { return s->low == 0 && s->high == 1; }
static id readPref(const Setting *s) {
  if (!s->pref) return nil;
  return CFBridgingRelease(CFPreferencesCopyValue((__bridge CFStringRef)@(s->pref), kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost));
}
static void writePref(const Setting *s, id value) {
  if (s->pref) CFPreferencesSetValue((__bridge CFStringRef)@(s->pref), (__bridge CFPropertyListRef)value, kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
}
static NSDictionary *readAll(NXEventHandle hid) {
  NSMutableDictionary *out = [NSMutableDictionary dictionary];
  for (size_t i = 0; i < COUNT; i++) {
    const Setting *s = &SETTINGS[i];
    id pref = readPref(s);
    BOOL set = [pref respondsToSelector:@selector(doubleValue)];
    double v = set ? [pref doubleValue] : s->usual, live = 0;
    if (s->hid && hid && IOHIDGetAccelerationWithKey(hid, (__bridge CFStringRef)@(s->hid), &live) == KERN_SUCCESS) v = live;
    if (is(s, "dbl") && hid) v = NXClickTime(hid);
    if (is(s, "size")) { float f = 1; if (GetCursorScale && MainConnection && GetCursorScale(MainConnection(), &f) == 0) v = f; set = fabs(v - 1) > 0.01; }
    out[@(s->key)] = @{ @"v": @(round(v * 1000) / 1000), @"set": @(set), @"usual": @(s->usual), @"can": @(s->hid || is(s, "dbl") ? hid != 0 : is(s, "size") ? SetCursorScale != NULL : YES) };
  }
  return out;
}
static void apply(const Setting *s, id want, NXEventHandle hid) {
  BOOL reset = ![want isKindOfClass:NSNumber.class];
  double v = reset ? s->usual : fmin(s->high, fmax(s->low, [want doubleValue]));
  if (s->hid && hid) IOHIDSetAccelerationWithKey(hid, (__bridge CFStringRef)@(s->hid), v);
  if (is(s, "linear") && hid) { int on = v > 0; IOHIDSetParameter(hid, CFSTR("HIDUseLinearScalingMouseAcceleration"), &on, sizeof on); }
  if (is(s, "dbl") && hid) NXSetClickTime(hid, v);
  if (is(s, "size") && SetCursorScale && MainConnection) SetCursorScale(MainConnection(), (float)v);
  if (is(s, "natural")) {
    dlopen("/System/Library/PrivateFrameworks/PreferencePanesSupport.framework/PreferencePanesSupport", RTLD_LAZY);
    void (*setDirection)(int) = dlsym(RTLD_DEFAULT, "setSwipeScrollDirection");
    if (setDirection) setDirection(v > 0);
  }
  writePref(s, reset ? nil : isSwitch(s) ? (id)@(v > 0) : @(v));
}
static void print(id json) {
  NSData *d = [NSJSONSerialization dataWithJSONObject:json options:0 error:nil];
  fwrite(d.bytes, 1, d.length, stdout);
  putchar('\n');
}
static int settings(const char *change) {
  NXEventHandle hid = NXOpenEventStatus();
  if (change) {
    id want = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:change length:strlen(change)] options:0 error:nil];
    if (![want isKindOfClass:NSDictionary.class]) { print(@{ @"error": @"That isn't a list of settings." }); return 1; }
    for (size_t i = 0; i < COUNT; i++) if (want[@(SETTINGS[i].key)]) apply(&SETTINGS[i], want[@(SETTINGS[i].key)], hid);
    CFPreferencesSynchronize(kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
    // Apps that are open look again at their double-click time and scroll bars.
    NSDistributedNotificationCenter *center = NSDistributedNotificationCenter.defaultCenter;
    if (want[@"jump"]) [center postNotificationName:@"AppleNoRedisplayAppearancePreferenceChanged" object:nil userInfo:nil deliverImmediately:YES];
    if (want[@"natural"]) [center postNotificationName:@"SwipeScrollDirectionDidChangeNotification" object:nil userInfo:nil deliverImmediately:YES];
  }
  print(readAll(hid));
  if (hid) NXCloseEventStatus(hid);
  return 0;
}

int main(int argc, char **argv) {
  @autoreleasepool {
    lookUp();
    if (argc > 1 && !strcmp(argv[1], "watch")) return watch();
    if (argc > 1 && !strcmp(argv[1], "get")) return settings(NULL);
    if (argc > 2 && !strcmp(argv[1], "set")) return settings(argv[2]);
    fprintf(stderr, "pane-pointer watch | get | set '<json>'\n");
    return 2;
  }
}
