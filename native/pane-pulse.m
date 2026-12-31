// Pulse's native helper (tools/pulse/): an auto clicker that runs for as long as Pulse is in Pane.
//
// Pane writes one line of JSON per command to stdin, and reads one line of JSON per event from stdout.
//
//   in   {"op":"config","on":bool,"esc":bool,"master":T,"profiles":[P…]}   what to listen for, and what each profile does
//        {"op":"start","id":…,"delay":ms}   run a profile (from Pulse's page or the menu), after `delay`
//        {"op":"stop","id":…}  {"op":"stopAll"}
//        {"op":"listen","for":"trigger"|"action"}  {"op":"cancel"}   the next key (or, for a trigger, mouse button)
//        {"op":"pick"}                                                  the next click's spot on screen
//   out  {"ev":"ready","tap":bool}   {"ev":"master"}   {"ev":"wait","id","ms"}   {"ev":"run","id"}
//        {"ev":"count","id","n"}   {"ev":"end","id","n","why":"stopped"|"done"|"esc"|"key"}
//        {"ev":"key",code,mods,symbols,name}   {"ev":"button",button,symbols,name}   {"ev":"mods",symbols}
//        {"ev":"picked",x,y}   {"ev":"cancelled"}
//
//   T, a key that does something:  {"kind":"key","code":<virtual key>,"mods":<1 ⌃ | 2 ⌥ | 4 ⇧ | 8 ⌘ | 16 fn>}  or  {"kind":"mouse","button":2…}
//   P, a profile:  {"id","on","trigger":T|null,"mode":"toggle"|"hold","every":ms,"jitter":0…0.5,"press":ms,"delay":ms,
//                   "where":"pointer"|"spots","spots":[{x,y}],"wiggle":px,"stop":{"kind":"never"|"count"|"time","n"},
//                   "action":{"kind":"click","button":"left"|"right"|"middle","times":1…3}
//                          | {"kind":"key","code","mods"} | {"kind":"scroll","dir":"up"|"down"|"left"|"right","amount"}
//                          | {"kind":"type","text"}}
//
// The event tap sits ahead of every app (and of Pane's own key hook), so a key bound here is Pulse's alone: binding
// plain F6 or Q never types into the app in front while Pulse is on. Off, only the master key is taken. Everything
// Pulse posts carries a mark of its own, so its own clicks and keys never set anything off.
//
// Each running profile has a thread of its own that sleeps to the next beat on a deadline, so the rate holds at a
// thousand a second as well as once an hour. A press always gets its release, however a run ends. If Pane goes away
// (stdin closes), every run stops and lets go before the helper leaves.
//
// Needs Accessibility, which Pane has. Built by scripts/native.js.
#import <AppKit/AppKit.h>
#import <Carbon/Carbon.h>
#include <stdatomic.h>
#include <pthread.h>

static const int64_t MINE = 0x50554C53; // "PULS", on every event Pulse posts
static CFMachPortRef tap = NULL;
static CGEventSourceRef source = NULL;

static void emit(NSDictionary *obj) {
  NSData *d = [NSJSONSerialization dataWithJSONObject:obj options:0 error:nil];
  if (!d) return;
  @synchronized ([NSFileHandle class]) {
    fwrite(d.bytes, 1, d.length, stdout);
    fputc('\n', stdout);
    fflush(stdout);
  }
}
static double num(id v, double fallback) { return [v isKindOfClass:NSNumber.class] ? [v doubleValue] : fallback; }
static NSString *str(id v, NSString *fallback) { return [v isKindOfClass:NSString.class] ? v : fallback; }
static NSDictionary *dict(id v) { return [v isKindOfClass:NSDictionary.class] ? v : nil; }

// ---------- modifiers ----------
enum { CTRL = 1, OPT = 2, SHIFT = 4, CMD = 8, FN = 16 };
static BOOL fnDown = NO; // an event's fn flag alone won't do: every arrow and F-key has it too
// A MacBook only has these with fn held, so with them fn isn't part of what was pressed: F6 is F6.
static BOOL needsFn(int code) {
  static const int keys[] = { 122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90, 115, 119, 116, 121, 117, 76 };
  for (int i = 0; i < 26; i++) if (keys[i] == code) return YES;
  return NO;
}
static int modsOf(CGEventFlags f) {
  return (f & kCGEventFlagMaskControl ? CTRL : 0) | (f & kCGEventFlagMaskAlternate ? OPT : 0) |
         (f & kCGEventFlagMaskShift ? SHIFT : 0) | (f & kCGEventFlagMaskCommand ? CMD : 0) |
         (fnDown && (f & kCGEventFlagMaskSecondaryFn) ? FN : 0);
}
static CGEventFlags flagsOf(int m) {
  return (m & CTRL ? kCGEventFlagMaskControl : 0) | (m & OPT ? kCGEventFlagMaskAlternate : 0) |
         (m & SHIFT ? kCGEventFlagMaskShift : 0) | (m & CMD ? kCGEventFlagMaskCommand : 0) |
         (m & FN ? kCGEventFlagMaskSecondaryFn : 0);
}
static NSArray *modSymbols(int m) {
  NSMutableArray *a = [NSMutableArray new]; // macOS writes them in this order
  if (m & FN) [a addObject:@"fn"];
  if (m & CTRL) [a addObject:@"⌃"];
  if (m & OPT) [a addObject:@"⌥"];
  if (m & SHIFT) [a addObject:@"⇧"];
  if (m & CMD) [a addObject:@"⌘"];
  return a;
}
static NSArray *modNames(int m) {
  NSMutableArray *a = [NSMutableArray new];
  if (m & FN) [a addObject:@"fn"];
  if (m & CTRL) [a addObject:@"Control"];
  if (m & OPT) [a addObject:@"Option"];
  if (m & SHIFT) [a addObject:@"Shift"];
  if (m & CMD) [a addObject:@"Command"];
  return a;
}
static BOOL isModifierKey(int code) { return code >= 54 && code <= 63; }

// ---------- what a key is called ----------
static NSDictionary *SPECIAL; // code -> @[name, symbol]
static void nameKeys(void) {
  NSMutableDictionary *d = [@{
    @36: @[@"Return", @"↩"], @48: @[@"Tab", @"⇥"], @49: @[@"Space", @"Space"], @51: @[@"Delete", @"⌫"], @53: @[@"Escape", @"⎋"],
    @117: @[@"Forward Delete", @"⌦"], @123: @[@"Left Arrow", @"←"], @124: @[@"Right Arrow", @"→"], @125: @[@"Down Arrow", @"↓"],
    @126: @[@"Up Arrow", @"↑"], @115: @[@"Home", @"Home"], @119: @[@"End", @"End"], @116: @[@"Page Up", @"PgUp"], @121: @[@"Page Down", @"PgDn"],
    @114: @[@"Help", @"Help"], @76: @[@"Keypad Enter", @"⌤"], @71: @[@"Clear", @"⌧"], @57: @[@"Caps Lock", @"⇪"],
    @65: @[@"Keypad .", @"."], @67: @[@"Keypad *", @"*"], @69: @[@"Keypad +", @"+"], @75: @[@"Keypad /", @"/"], @78: @[@"Keypad -", @"-"], @81: @[@"Keypad =", @"="],
  } mutableCopy];
  int fkeys[] = { 122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90 };
  for (int i = 0; i < 20; i++) { NSString *f = [NSString stringWithFormat:@"F%d", i + 1]; d[@(fkeys[i])] = @[f, f]; }
  int pad[] = { 82, 83, 84, 85, 86, 87, 88, 89, 91, 92 };
  for (int i = 0; i < 10; i++) d[@(pad[i])] = @[[NSString stringWithFormat:@"Keypad %d", i], [NSString stringWithFormat:@"%d", i]];
  SPECIAL = d;
}
// The character the key makes on this keyboard, without modifiers (so ⌥ turning A into å doesn't matter).
static NSString *charFor(int code) {
  TISInputSourceRef src = TISCopyCurrentKeyboardLayoutInputSource();
  CFDataRef data = src ? TISGetInputSourceProperty(src, kTISPropertyUnicodeKeyLayoutData) : NULL;
  if (!data) {
    if (src) CFRelease(src);
    src = TISCopyCurrentASCIICapableKeyboardLayoutInputSource();
    data = src ? TISGetInputSourceProperty(src, kTISPropertyUnicodeKeyLayoutData) : NULL;
  }
  NSString *out = nil;
  if (data) {
    UInt32 dead = 0;
    UniChar chars[4];
    UniCharCount len = 0;
    UCKeyTranslate((const UCKeyboardLayout *)CFDataGetBytePtr(data), code, kUCKeyActionDisplay, 0, LMGetKbdType(), kUCKeyTranslateNoDeadKeysBit, &dead, 4, &len, chars);
    if (len) out = [[NSString stringWithCharacters:chars length:len] uppercaseString];
  }
  if (src) CFRelease(src);
  return out.length && ![out isEqual:@" "] ? out : nil;
}
static NSDictionary *describeKey(int code, int mods) {
  NSArray *named = SPECIAL[@(code)];
  NSString *name = named ? named[0] : charFor(code) ?: [NSString stringWithFormat:@"Key %d", code];
  NSString *sym = named ? named[1] : name;
  NSMutableArray *symbols = [modSymbols(mods) mutableCopy];
  [symbols addObject:sym];
  NSMutableArray *words = [modNames(mods) mutableCopy];
  [words addObject:name];
  return @{ @"ev": @"key", @"code": @(code), @"mods": @(mods), @"symbols": symbols, @"name": [words componentsJoinedByString:@" "] };
}
static NSDictionary *describeButton(int b) {
  NSString *sym = b == 2 ? @"Middle" : b == 3 ? @"Back" : b == 4 ? @"Forward" : [NSString stringWithFormat:@"Button %d", b + 1];
  NSString *name = b == 2 ? @"Middle mouse button" : b == 3 ? @"Back mouse button" : b == 4 ? @"Forward mouse button" : [NSString stringWithFormat:@"Mouse button %d", b + 1];
  return @{ @"ev": @"button", @"button": @(b), @"symbols": @[sym], @"name": name };
}

// ---------- posting ----------
static CGPoint pointer(void) {
  CGEventRef e = CGEventCreate(NULL);
  CGPoint p = CGEventGetLocation(e);
  CFRelease(e);
  return p;
}
static void postEvent(CGEventRef e) {
  if (!e) return;
  CGEventSetIntegerValueField(e, kCGEventSourceUserData, MINE);
  CGEventPost(kCGHIDEventTap, e);
  CFRelease(e);
}
static void postMouse(CGEventType type, CGPoint at, CGMouseButton button, int clickState) {
  CGEventRef e = CGEventCreateMouseEvent(source, type, at, button);
  if (!e) return;
  CGEventSetFlags(e, 0); // never a ⌥-click because the trigger's ⌥ is still held
  if (clickState) CGEventSetIntegerValueField(e, kCGMouseEventClickState, clickState);
  postEvent(e);
}
static void postKey(int code, BOOL down, int mods) {
  CGEventRef e = CGEventCreateKeyboardEvent(source, (CGKeyCode)code, down);
  if (!e) return;
  CGEventSetFlags(e, flagsOf(mods));
  postEvent(e);
}
// The modifier keys themselves, pressed around a key, for apps (games mostly) that look at the keys rather than the flags.
static const int MOD_KEYS[][2] = { { FN, 63 }, { CTRL, 59 }, { OPT, 58 }, { SHIFT, 56 }, { CMD, 55 } };
static void postMods(int mods, BOOL down) {
  int held = down ? 0 : mods;
  for (int i = 0; i < 5; i++) {
    int k = down ? i : 4 - i;
    if (!(mods & MOD_KEYS[k][0])) continue;
    held = down ? held | MOD_KEYS[k][0] : held & ~MOD_KEYS[k][0];
    CGEventRef e = CGEventCreateKeyboardEvent(source, (CGKeyCode)MOD_KEYS[k][1], down);
    if (!e) continue;
    CGEventSetFlags(e, flagsOf(held));
    postEvent(e);
  }
}
static void postText(NSString *chunk) {
  UniChar buf[16];
  NSUInteger n = MIN(chunk.length, 16);
  [chunk getCharacters:buf range:NSMakeRange(0, n)];
  for (int down = 1; down >= 0; down--) {
    CGEventRef e = CGEventCreateKeyboardEvent(source, 0, down);
    if (!e) return;
    CGEventSetFlags(e, 0);
    CGEventKeyboardSetUnicodeString(e, n, buf);
    postEvent(e);
  }
}

// ---------- a running profile ----------
@interface Runner : NSObject {
@public
  atomic_bool stopping;
  atomic_long count;
  atomic_int why; // 0 stopped, 1 done, 2 esc, 3 key
}
@property (copy) NSString *pid;
@property (strong) NSDictionary *p;
@property double delay;
@property (strong) dispatch_semaphore_t wake;
@property BOOL running; // past its delay
@property long reported;
@end

static NSMutableDictionary<NSString *, Runner *> *runners; // main thread only
static NSDictionary<NSString *, NSDictionary *> *profiles; // id -> P, main thread only
static NSArray<NSString *> *order;
static BOOL on = NO, escStops = YES;
static NSDictionary *master;

static NSString *const WHY[] = { @"stopped", @"done", @"esc", @"key" };

// 0 to 1, from the system's own randomness: worked out anew for every beat, never a sequence that could come round again.
static double roll(void) { return arc4random() / 4294967296.0; }
@implementation Runner
- (void)stopFor:(int)reason {
  int none = 0;
  atomic_compare_exchange_strong(&why, &none, reason); // the first reason wins
  atomic_store(&stopping, true);
  dispatch_semaphore_signal(self.wake);
}
- (BOOL)halted { return atomic_load(&stopping); }
// Sleeps until `deadline` (mach absolute time), or until told to stop. YES when told to stop.
- (BOOL)sleepUntil:(uint64_t)deadline {
  while (![self halted]) {
    uint64_t now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
    if (now >= deadline) return NO;
    uint64_t left = deadline - now;
    // Long waits on the semaphore; the last stretch of a short one spins, for an even beat at high rates.
    if (left > 1500000) dispatch_semaphore_wait(self.wake, dispatch_time(DISPATCH_TIME_NOW, left - 1000000));
    else if (left > 200000) usleep(100);
    else while (clock_gettime_nsec_np(CLOCK_UPTIME_RAW) < deadline && ![self halted]) {}
  }
  return YES;
}
- (BOOL)sleepMs:(double)ms { return ms > 0 ? [self sleepUntil:clock_gettime_nsec_np(CLOCK_UPTIME_RAW) + (uint64_t)(ms * 1e6)] : [self halted]; }

- (BOOL)atSpots {
  NSArray *spots = self.p[@"spots"];
  return [str(self.p[@"where"], @"pointer") isEqual:@"spots"] && [spots isKindOfClass:NSArray.class] && spots.count;
}
- (CGPoint)spot:(long)i {
  NSArray *spots = self.p[@"spots"];
  if (![self atSpots]) return pointer();
  NSDictionary *s = dict(spots[i % spots.count]);
  CGPoint at = CGPointMake(num(s[@"x"], 0), num(s[@"y"], 0));
  double w = num(self.p[@"wiggle"], 0);
  if (w > 0) { // anywhere in a circle that wide, evenly
    double a = roll() * 2 * M_PI, r = w * sqrt(roll());
    at.x += r * cos(a); at.y += r * sin(a);
  }
  return at;
}
// One beat: a click (or double, triple), a key, some scrolling, or a run of text.
// Every built-in pause inside a beat (a key held down, the gap in a double-click, between typed letters) shrinks to
// fit the rate, so a fast profile really runs at its rate, up to a thousand a second.
- (void)act:(long)i {
  NSDictionary *a = dict(self.p[@"action"]) ?: @{};
  NSString *kind = str(a[@"kind"], @"click");
  double press = num(self.p[@"press"], 0), every = MAX(1, num(self.p[@"every"], 100));
  if ([kind isEqual:@"click"] || [kind isEqual:@"scroll"]) {
    // At the pointer, each event reads where the pointer is right now. A posted mouse event moves the real
    // pointer to its spot, so one that carried a spot from a moment ago would drag your pointer back to it.
    BOOL follow = ![self atSpots];
    CGPoint at = [self spot:i];
    if (!follow) postMouse(kCGEventMouseMoved, at, kCGMouseButtonLeft, 0); // so the spot sees the pointer arrive
    if ([kind isEqual:@"scroll"]) {
      int amt = (int)MAX(1, MIN(50, num(a[@"amount"], 3)));
      NSString *dir = str(a[@"dir"], @"down");
      int dy = [dir isEqual:@"up"] ? amt : [dir isEqual:@"down"] ? -amt : 0, dx = [dir isEqual:@"left"] ? amt : [dir isEqual:@"right"] ? -amt : 0;
      CGEventRef e = CGEventCreateScrollWheelEvent(source, kCGScrollEventUnitLine, 2, dy, dx);
      if (e) { CGEventSetLocation(e, follow ? pointer() : at); CGEventSetFlags(e, 0); postEvent(e); }
      return;
    }
    NSString *b = str(a[@"button"], @"left");
    CGMouseButton button = [b isEqual:@"right"] ? kCGMouseButtonRight : [b isEqual:@"middle"] ? kCGMouseButtonCenter : kCGMouseButtonLeft;
    CGEventType down = button == kCGMouseButtonRight ? kCGEventRightMouseDown : button == kCGMouseButtonCenter ? kCGEventOtherMouseDown : kCGEventLeftMouseDown;
    CGEventType up = button == kCGMouseButtonRight ? kCGEventRightMouseUp : button == kCGMouseButtonCenter ? kCGEventOtherMouseUp : kCGEventLeftMouseUp;
    int times = (int)MAX(1, MIN(3, num(a[@"times"], 1)));
    double gap = MIN(25, every * 0.4 / times); // between the clicks of a double or triple
    for (int t = 1; t <= times; t++) {
      postMouse(down, follow ? pointer() : at, button, t);
      if (press > 0) [self sleepMs:press]; // cut short by a stop, but the release still comes
      postMouse(up, follow ? pointer() : at, button, t);
      if (t < times && [self sleepMs:gap]) break;
    }
    return;
  }
  if ([kind isEqual:@"key"]) {
    int code = (int)num(a[@"code"], -1), mods = (int)num(a[@"mods"], 0);
    if (code < 0) return;
    postMods(mods, YES);
    postKey(code, YES, mods);
    // Some apps miss a key that's up the instant it's down: hold it a moment, less when the rate is fast.
    if (press > 0) [self sleepMs:press]; else usleep((useconds_t)(MIN(8, every * 0.4) * 1000));
    postKey(code, NO, mods);
    postMods(mods, NO);
    return;
  }
  if ([kind isEqual:@"type"]) {
    NSString *text = str(a[@"text"], @"");
    __block BOOL halted = NO;
    [text enumerateSubstringsInRange:NSMakeRange(0, text.length) options:NSStringEnumerationByComposedCharacterSequences usingBlock:^(NSString *ch, NSRange r, NSRange er, BOOL *stop) {
      if ([self halted]) { halted = YES; *stop = YES; return; }
      if ([ch isEqual:@"\n"] || [ch isEqual:@"\r"]) { postKey(36, YES, 0); postKey(36, NO, 0); }
      else if ([ch isEqual:@"\t"]) { postKey(48, YES, 0); postKey(48, NO, 0); }
      else postText(ch);
      usleep((useconds_t)(MIN(6, every * 0.5) * 1000)); // slow enough for every app to keep up, unless the rate asks for more
    }];
  }
}
- (void)run {
  pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
  NSString *pid = self.pid;
  if (self.delay > 0) {
    emit(@{ @"ev": @"wait", @"id": pid, @"ms": @(self.delay) });
    [self sleepMs:self.delay];
  }
  if (![self halted]) {
    dispatch_async(dispatch_get_main_queue(), ^{ self.running = YES; });
    emit(@{ @"ev": @"run", @"id": pid });
    double every = MAX(1, num(self.p[@"every"], 100)), jitter = MAX(0, MIN(0.9, num(self.p[@"jitter"], 0)));
    NSDictionary *stop = dict(self.p[@"stop"]) ?: @{};
    NSString *until = str(stop[@"kind"], @"never");
    double n = num(stop[@"n"], 0);
    uint64_t t0 = clock_gettime_nsec_np(CLOCK_UPTIME_RAW), next = t0;
    for (long i = 0; ![self halted]; i++) {
      [self act:i];
      long done = atomic_fetch_add(&count, 1) + 1;
      if ([until isEqual:@"count"] && done >= n) { [self stopFor:1]; break; }
      double gap = every * (1 + jitter * (roll() * 2 - 1));
      next += (uint64_t)(MAX(1, gap) * 1e6);
      uint64_t now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
      if (next < now) next = now; // a slow app held us up: carry on from here, never in a burst to catch up
      if ([until isEqual:@"time"] && (next - t0) / 1e6 > n) { [self sleepUntil:t0 + (uint64_t)(n * 1e6)]; [self stopFor:1]; break; }
      if ([self sleepUntil:next]) break;
    }
  }
  long n = atomic_load(&count);
  int reason = atomic_load(&why);
  emit(@{ @"ev": @"end", @"id": pid, @"n": @(n), @"why": WHY[reason < 0 || reason > 3 ? 0 : reason] });
  dispatch_async(dispatch_get_main_queue(), ^{ if (runners[pid] == self) [runners removeObjectForKey:pid]; });
}
@end

// ---------- starting and stopping (main thread) ----------
static void startRun(NSString *pid, double delay) {
  NSDictionary *p = profiles[pid];
  if (!p || runners[pid]) return;
  Runner *r = [Runner new];
  r.pid = pid;
  r.p = p;
  r.delay = delay;
  r.wake = dispatch_semaphore_create(0);
  runners[pid] = r;
  [NSThread detachNewThreadWithBlock:^{ [r run]; }];
}
static void stopRun(NSString *pid, int reason) { [runners[pid] stopFor:reason]; }
static void stopAll(int reason) { for (Runner *r in runners.allValues) [r stopFor:reason]; }

// How many so far, ten times a second, for Pulse's page and badge.
static void report(void) {
  for (Runner *r in runners.allValues) {
    long n = atomic_load(&r->count);
    if (n == r.reported) continue;
    r.reported = n;
    emit(@{ @"ev": @"count", @"id": r.pid, @"n": @(n) });
  }
}

// ---------- the keys ----------
enum { LISTEN_NONE, LISTEN_TRIGGER, LISTEN_ACTION };
static int listening = LISTEN_NONE;
static BOOL picking = NO;
static NSMutableSet<NSNumber *> *keysTaken; // keys whose press was Pulse's, so their release is too
static NSMutableSet<NSNumber *> *buttonsTaken;
static BOOL leftTaken = NO, rightTaken = NO;

static BOOL matches(NSDictionary *t, BOOL key, int code, int mods) {
  if (!t) return NO;
  if (key) return [str(t[@"kind"], @"") isEqual:@"key"] && (int)num(t[@"code"], -1) == code && (int)num(t[@"mods"], 0) == mods;
  return [str(t[@"kind"], @"") isEqual:@"mouse"] && (int)num(t[@"button"], -1) == code;
}
// A trigger went down. YES when it was one of Pulse's.
static BOOL pressed(BOOL key, int code, int mods, BOOL repeat) {
  if (matches(master, key, code, mods)) {
    if (!repeat) emit(@{ @"ev": @"master" });
    return YES;
  }
  if (!on) return NO;
  for (NSString *pid in order) {
    NSDictionary *p = profiles[pid];
    if (![p[@"on"] boolValue] || !matches(dict(p[@"trigger"]), key, code, mods)) continue;
    if (repeat) return YES; // a held key repeats its press: hold mode is already running, toggle mode already flipped
    BOOL hold = [str(p[@"mode"], @"toggle") isEqual:@"hold"];
    if (runners[pid] && !hold) stopRun(pid, 3);
    else if (!runners[pid]) startRun(pid, hold ? 0 : num(p[@"delay"], 0));
    return YES;
  }
  return NO;
}
// A trigger came up: a held profile stops.
static void released(BOOL key, int code) {
  for (NSString *pid in order) {
    NSDictionary *p = profiles[pid], *t = dict(p[@"trigger"]);
    if (![str(p[@"mode"], @"toggle") isEqual:@"hold"] || !t) continue;
    BOOL same = key ? [str(t[@"kind"], @"") isEqual:@"key"] && (int)num(t[@"code"], -1) == code
                    : [str(t[@"kind"], @"") isEqual:@"mouse"] && (int)num(t[@"button"], -1) == code;
    if (same) stopRun(pid, 3);
  }
}

static CGEventRef onEvent(CGEventTapProxy proxy, CGEventType type, CGEventRef e, void *ctx) {
  if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) { CGEventTapEnable(tap, true); return e; }
  if (CGEventGetIntegerValueField(e, kCGEventSourceUserData) == MINE) return e; // our own
  switch (type) {
    case kCGEventKeyDown: {
      int code = (int)CGEventGetIntegerValueField(e, kCGKeyboardEventKeycode), mods = modsOf(CGEventGetFlags(e));
      if (needsFn(code)) mods &= ~FN;
      BOOL repeat = CGEventGetIntegerValueField(e, kCGKeyboardEventAutorepeat) != 0;
      if (listening) {
        if (repeat) return NULL;
        [keysTaken addObject:@(code)];
        if (code == 53 && !mods) emit(@{ @"ev": @"cancelled" });
        else emit(describeKey(code, mods));
        listening = LISTEN_NONE;
        return NULL;
      }
      if (picking) {
        if (code != 53) return e;
        picking = NO;
        [keysTaken addObject:@(code)];
        emit(@{ @"ev": @"cancelled" });
        return NULL;
      }
      if (pressed(YES, code, mods, repeat)) { [keysTaken addObject:@(code)]; return NULL; }
      if (code == 53 && escStops && runners.count) { stopAll(2); [keysTaken addObject:@(code)]; return NULL; }
      return e;
    }
    case kCGEventKeyUp: {
      int code = (int)CGEventGetIntegerValueField(e, kCGKeyboardEventKeycode);
      if (![keysTaken containsObject:@(code)]) return e;
      [keysTaken removeObject:@(code)];
      released(YES, code);
      return NULL;
    }
    case kCGEventFlagsChanged:
      if (CGEventGetIntegerValueField(e, kCGKeyboardEventKeycode) == 63) fnDown = (CGEventGetFlags(e) & kCGEventFlagMaskSecondaryFn) != 0;
      // While a key is being chosen, the modifiers held so far show on Pulse's page, and go nowhere else (so holding
      // ⌥ on the way to ⌥F6 doesn't open Scrawl's wheel).
      if (listening) { emit(@{ @"ev": @"mods", @"symbols": modSymbols(modsOf(CGEventGetFlags(e))) }); return NULL; }
      return e;
    case kCGEventLeftMouseDown:
      if (!picking) return e;
      { CGPoint at = CGEventGetLocation(e); emit(@{ @"ev": @"picked", @"x": @(round(at.x)), @"y": @(round(at.y)) }); }
      picking = NO;
      leftTaken = YES;
      return NULL;
    case kCGEventLeftMouseUp:
      if (!leftTaken) return e;
      leftTaken = NO;
      return NULL;
    case kCGEventRightMouseDown:
      if (!picking) return e;
      picking = NO;
      rightTaken = YES;
      emit(@{ @"ev": @"cancelled" });
      return NULL;
    case kCGEventRightMouseUp:
      if (!rightTaken) return e;
      rightTaken = NO;
      return NULL;
    case kCGEventOtherMouseDown: {
      int b = (int)CGEventGetIntegerValueField(e, kCGMouseEventButtonNumber);
      if (listening == LISTEN_TRIGGER) { [buttonsTaken addObject:@(b)]; emit(describeButton(b)); listening = LISTEN_NONE; return NULL; }
      if (listening || picking) return e;
      if (pressed(NO, b, 0, NO)) { [buttonsTaken addObject:@(b)]; return NULL; }
      return e;
    }
    case kCGEventOtherMouseUp: {
      int b = (int)CGEventGetIntegerValueField(e, kCGMouseEventButtonNumber);
      if (![buttonsTaken containsObject:@(b)]) return e;
      [buttonsTaken removeObject:@(b)];
      released(NO, b);
      return NULL;
    }
    default: return e;
  }
}
static BOOL makeTap(void) {
  if (tap) return YES;
  CGEventMask mask = CGEventMaskBit(kCGEventKeyDown) | CGEventMaskBit(kCGEventKeyUp) | CGEventMaskBit(kCGEventFlagsChanged) |
    CGEventMaskBit(kCGEventLeftMouseDown) | CGEventMaskBit(kCGEventLeftMouseUp) | CGEventMaskBit(kCGEventRightMouseDown) |
    CGEventMaskBit(kCGEventRightMouseUp) | CGEventMaskBit(kCGEventOtherMouseDown) | CGEventMaskBit(kCGEventOtherMouseUp);
  tap = CGEventTapCreate(kCGHIDEventTap, kCGHeadInsertEventTap, kCGEventTapOptionDefault, mask, onEvent, NULL);
  if (!tap) return NO;
  CFRunLoopSourceRef src = CFMachPortCreateRunLoopSource(NULL, tap, 0);
  CFRunLoopAddSource(CFRunLoopGetMain(), src, kCFRunLoopCommonModes);
  CFRelease(src);
  return YES;
}

// ---------- commands from Pane (main thread) ----------
static void command(NSDictionary *c) {
  NSString *op = str(c[@"op"], @"");
  if ([op isEqual:@"config"]) {
    on = [c[@"on"] boolValue];
    escStops = c[@"esc"] ? [c[@"esc"] boolValue] : YES;
    master = dict(c[@"master"]);
    NSMutableDictionary *byId = [NSMutableDictionary new];
    NSMutableArray *ids = [NSMutableArray new];
    for (id p in [c[@"profiles"] isKindOfClass:NSArray.class] ? c[@"profiles"] : @[]) {
      NSString *pid = str(dict(p)[@"id"], nil);
      if (!pid) continue;
      byId[pid] = p;
      [ids addObject:pid];
    }
    profiles = byId;
    order = ids;
    // A profile that's gone, turned off, or changed stops; Pulse turned off stops them all.
    for (NSString *pid in runners.allKeys) {
      NSDictionary *now = profiles[pid];
      if (!on || !now || ![now[@"on"] boolValue] || ![now isEqual:runners[pid].p]) stopRun(pid, 0);
    }
  } else if ([op isEqual:@"start"]) {
    NSString *pid = str(c[@"id"], @"");
    if (profiles[pid] && !runners[pid]) startRun(pid, MAX(0, num(c[@"delay"], 0)));
  } else if ([op isEqual:@"stop"]) stopRun(str(c[@"id"], @""), 0);
  else if ([op isEqual:@"stopAll"]) stopAll(0);
  else if ([op isEqual:@"listen"]) { picking = NO; listening = [str(c[@"for"], @"") isEqual:@"action"] ? LISTEN_ACTION : LISTEN_TRIGGER; }
  else if ([op isEqual:@"pick"]) { listening = LISTEN_NONE; picking = YES; }
  else if ([op isEqual:@"cancel"]) { listening = LISTEN_NONE; picking = NO; }
}

// Stops everything, lets every run post its release, then leaves.
static void leave(void) {
  stopAll(0);
  listening = LISTEN_NONE; picking = NO;
  __block int waited = 0;
  __block void (^check)(void);
  void (^attempt)(void) = ^{
    if (!runners.count || waited++ > 40) exit(0);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 25 * NSEC_PER_MSEC), dispatch_get_main_queue(), check);
  };
  check = attempt;
  attempt();
}

int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc > 1 && !strcmp(argv[1], "trusted")) { emit(@{ @"trusted": @(AXIsProcessTrusted()) }); return 0; }
    nameKeys();
    runners = [NSMutableDictionary new];
    profiles = @{};
    order = @[];
    keysTaken = [NSMutableSet new];
    buttonsTaken = [NSMutableSet new];
    source = CGEventSourceCreate(kCGEventSourceStatePrivate);
    CGEventSourceSetLocalEventsSuppressionInterval(source, 0); // your own mouse and keys keep working while it clicks

    BOOL ok = makeTap();
    emit(@{ @"ev": @"ready", @"tap": @(ok) });
    if (!ok) { // no Accessibility yet: keep trying, and say when it works
      static dispatch_source_t retry;
      retry = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
      dispatch_source_set_timer(retry, dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), 2 * NSEC_PER_SEC, NSEC_PER_SEC / 4);
      dispatch_source_set_event_handler(retry, ^{
        if (!makeTap()) return;
        emit(@{ @"ev": @"ready", @"tap": @YES });
        dispatch_source_cancel(retry);
      });
      dispatch_resume(retry);
    }

    static dispatch_source_t ticker;
    ticker = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(ticker, DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC, 20 * NSEC_PER_MSEC);
    dispatch_source_set_event_handler(ticker, ^{ report(); });
    dispatch_resume(ticker);

    // Pane's commands, a line each. When Pane is gone, so is Pulse.
    [NSThread detachNewThreadWithBlock:^{
      char *line = NULL;
      size_t cap = 0;
      while (getline(&line, &cap, stdin) > 0) {
        NSData *d = [NSData dataWithBytes:line length:strlen(line)];
        NSDictionary *c = dict([NSJSONSerialization JSONObjectWithData:d options:0 error:nil]);
        if (c) dispatch_async(dispatch_get_main_queue(), ^{ command(c); });
      }
      dispatch_async(dispatch_get_main_queue(), ^{ leave(); });
    }];
    signal(SIGTERM, SIG_IGN);
    static dispatch_source_t term;
    term = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, SIGTERM, 0, dispatch_get_main_queue());
    dispatch_source_set_event_handler(term, ^{ leave(); });
    dispatch_resume(term);

    CFRunLoopRun();
  }
  return 0;
}
