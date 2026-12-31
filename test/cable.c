// Plays macOS's part for Pane Cable, without installing it: loads the driver, asks it everything macOS asks, and
// passes sound through it. Built and run by test/cue.js. Says what's wrong, one line each, and how many checks it made.
#include <CoreAudio/AudioServerPlugIn.h>
#include <CoreFoundation/CFPlugInCOM.h>
#include <mach/mach_time.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static int checks, wrong;
#define OK(cond, ...) do { checks++; if (!(cond)) { wrong++; printf("FAIL  "); printf(__VA_ARGS__); printf("\n"); } } while (0)

static AudioServerPlugInDriverRef d;
static _Atomic int asked; static UInt64 askedFor;
static OSStatus changed(AudioServerPlugInHostRef h, AudioObjectID o, UInt32 n, const AudioObjectPropertyAddress *a) { return 0; }
static OSStatus copyS(AudioServerPlugInHostRef h, CFStringRef k, CFPropertyListRef *o) { *o = NULL; return 0; }
static OSStatus writeS(AudioServerPlugInHostRef h, CFStringRef k, CFPropertyListRef o) { return 0; }
static OSStatus delS(AudioServerPlugInHostRef h, CFStringRef k) { return 0; }
static OSStatus request(AudioServerPlugInHostRef h, AudioObjectID o, UInt64 action, void *info) {
    askedFor = action;
    (*d)->PerformDeviceConfigurationChange(d, o, action, info);
    asked = 1;
    return 0;
}
static const AudioServerPlugInHostInterface host = { changed, copyS, writeS, delS, request };

#define A(sel, scope) (&(AudioObjectPropertyAddress) { sel, scope, kAudioObjectPropertyElementMain })
static const AudioObjectPropertyScope G = kAudioObjectPropertyScopeGlobal, IN = kAudioObjectPropertyScopeInput, OUT = kAudioObjectPropertyScopeOutput;
static char *four(UInt32 v) { static char s[8][5]; static int n; char *p = s[n++ % 8]; for (int i = 0; i < 4; i++) p[i] = v >> (24 - 8 * i); p[4] = 0; return p; }
static UInt32 get(AudioObjectID o, UInt32 sel, UInt32 scope, void *out, UInt32 room) {
    UInt32 size = 0, said = 0;
    OSStatus s = (*d)->GetPropertyDataSize(d, o, 0, A(sel, scope), 0, NULL, &size);
    OK(s == 0, "size of '%s' on %u: %d", four(sel), o, s);
    OK((*d)->HasProperty(d, o, 0, A(sel, scope)), "object %u says it has no '%s'", o, four(sel));
    s = (*d)->GetPropertyData(d, o, 0, A(sel, scope), 0, NULL, room, &said, out);
    OK(s == 0 && said == size, "'%s' on %u: %d, %u bytes where it said %u", four(sel), o, s, said, size);
    return said;
}
static UInt32 num(AudioObjectID o, UInt32 sel, UInt32 scope) { UInt32 v = 0xDEAD; get(o, sel, scope, &v, sizeof v); return v; }
static void word(AudioObjectID o, UInt32 sel, const char *want) {
    CFStringRef s = NULL; char got[256] = "";
    get(o, sel, G, &s, sizeof s);
    if (s) { CFStringGetCString(s, got, sizeof got, kCFStringEncodingUTF8); CFRelease(s); }
    OK(!strcmp(got, want), "'%s' on %u is “%s”, not “%s”", four(sel), o, got, want);
}
static AudioServerPlugInIOCycleInfo at(double in, double out) { AudioServerPlugInIOCycleInfo c; memset(&c, 0, sizeof c); c.mInputTime.mSampleTime = in; c.mOutputTime.mSampleTime = out; return c; }
static void put(double t, UInt32 n, float *b) { AudioServerPlugInIOCycleInfo c = at(0, t); OK(!(*d)->DoIOOperation(d, 2, 4, 1, kAudioServerPlugInIOOperationWriteMix, n, &c, b, NULL), "writing at %f", t); }
static void hear(double t, UInt32 n, float *b) { AudioServerPlugInIOCycleInfo c = at(t, 0); for (UInt32 i = 0; i < n * 2; i++) b[i] = 9; OK(!(*d)->DoIOOperation(d, 2, 3, 2, kAudioServerPlugInIOOperationReadInput, n, &c, b, NULL), "reading at %f", t); }
static float wave(long f, int ch) { return (float)((f * 2 + ch) % 100003) / 100003.f + 0.001f; } // every frame its own number
// What came out stays put in memory, so a frame that's wrong is wrong each time it's looked at. On GitHub's macOS 26,
// this program's own sums have come out different once under Rosetta, with the right frame in hand: `again` counts those.
static __attribute__((noinline)) int differs(const volatile float *g, long f) { return g[0] != wave(f, 0) || g[1] != wave(f, 1); }

int main(int argc, char **argv) {
    CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8 *)argv[1], strlen(argv[1]), true);
    CFBundleRef bundle = CFBundleCreate(NULL, url);
    CFErrorRef err = NULL;
    if (!bundle || !CFBundleLoadExecutableAndReturnError(bundle, &err)) { printf("FAIL  it doesn’t load\n"); if (err) CFShow(err); return 1; }
    // As macOS finds it: by the plug-in type in Info.plist, not by name.
    CFArrayRef makers = CFPlugInFindFactoriesForPlugInTypeInPlugIn(kAudioServerPlugInTypeUUID, CFBundleGetPlugIn(bundle));
    if (!makers || CFArrayGetCount(makers) != 1) { printf("FAIL  Info.plist doesn’t name its factory\n"); return 1; }
    IUnknownVTbl **unk = CFPlugInInstanceCreate(NULL, CFArrayGetValueAtIndex(makers, 0), kAudioServerPlugInTypeUUID);
    if (!unk) { printf("FAIL  the factory made nothing\n"); return 1; }
    (*unk)->QueryInterface(unk, CFUUIDGetUUIDBytes(kAudioServerPlugInDriverInterfaceUUID), (void **)&d);
    if (!d) { printf("FAIL  it isn’t an audio driver\n"); return 1; }
    void *no = d;
    OK((*unk)->QueryInterface(unk, CFUUIDGetUUIDBytes(kAudioServerPlugInTypeUUID), &no) != 0 && !no, "says yes to an interface it doesn’t have");
    (*unk)->Release(unk);
    OK(!(*d)->Initialize(d, &host), "Initialize");

    // What it says about itself, the way macOS goes through it.
    AudioObjectID ids[8];
    OK(get(1, kAudioPlugInPropertyDeviceList, G, ids, sizeof ids) == 4 && ids[0] == 2, "the plug-in’s one device");
    OK(get(1, kAudioPlugInPropertyBoxList, G, ids, sizeof ids) == 0, "no boxes");
    for (AudioObjectID o = 1; o <= 4; o++) { num(o, kAudioObjectPropertyClass, G); num(o, kAudioObjectPropertyBaseClass, G); num(o, kAudioObjectPropertyOwner, G); get(o, kAudioObjectPropertyOwnedObjects, G, ids, sizeof ids); }
    word(1, kAudioObjectPropertyManufacturer, "hucklberi"); word(1, kAudioPlugInPropertyResourceBundle, "");
    word(2, kAudioObjectPropertyName, "Pane Cable"); word(2, kAudioObjectPropertyManufacturer, "hucklberi");
    word(2, kAudioDevicePropertyDeviceUID, "com.pane.cable"); word(2, kAudioDevicePropertyModelUID, "com.pane.cable.model");
    CFStringRef uids[] = { CFSTR("com.pane.cable"), CFSTR("nothing") };
    for (int i = 0; i < 2; i++) {
        UInt32 id = 9, size = 0;
        OK(!(*d)->GetPropertyData(d, 1, 0, A(kAudioPlugInPropertyTranslateUIDToDevice, G), sizeof(CFStringRef), &uids[i], 4, &size, &id) && id == (i ? 0 : 2), "finding a device by its uid gave %u", id);
    }
    OK(get(2, kAudioDevicePropertyStreams, G, ids, sizeof ids) == 8 && ids[0] == 3 && ids[1] == 4, "both streams");
    OK(get(2, kAudioDevicePropertyStreams, IN, ids, sizeof ids) == 4 && ids[0] == 3, "the input stream");
    OK(get(2, kAudioDevicePropertyStreams, OUT, ids, sizeof ids) == 4 && ids[0] == 4, "the output stream");
    OK(get(2, kAudioObjectPropertyControlList, G, ids, sizeof ids) == 0, "nothing to turn down");
    OK(num(2, kAudioDevicePropertyTransportType, G) == kAudioDeviceTransportTypeVirtual, "it’s a virtual device");
    OK(num(2, kAudioDevicePropertyDeviceIsAlive, G) == 1 && num(2, kAudioDevicePropertyDeviceIsRunning, G) == 0, "there, and not running");
    OK(num(2, kAudioDevicePropertyDeviceCanBeDefaultDevice, IN) == 1 && num(2, kAudioDevicePropertyDeviceCanBeDefaultSystemDevice, OUT) == 0, "can be the microphone, never where alerts go");
    OK(num(2, kAudioDevicePropertyIsHidden, G) == 0, "it can be seen");
    num(2, kAudioDevicePropertyClockDomain, G); num(2, kAudioDevicePropertyLatency, IN); num(2, kAudioDevicePropertySafetyOffset, OUT); get(2, kAudioDevicePropertyRelatedDevices, G, ids, sizeof ids);
    const UInt32 period = num(2, kAudioDevicePropertyZeroTimeStampPeriod, G);
    UInt32 lr[2]; get(2, kAudioDevicePropertyPreferredChannelsForStereo, OUT, lr, sizeof lr); OK(lr[0] == 1 && lr[1] == 2, "left and right");
    char layout[256]; get(2, kAudioDevicePropertyPreferredChannelLayout, OUT, layout, sizeof layout); OK(((AudioChannelLayout *)layout)->mNumberChannelDescriptions == 2, "two speakers in its layout");
    CFURLRef icon = NULL; get(2, kAudioDevicePropertyIcon, G, &icon, sizeof icon); OK(icon && CFURLResourceIsReachable(icon, NULL), "its icon is there"); if (icon) CFRelease(icon);
    AudioValueRange rates[16]; UInt32 nr = get(2, kAudioDevicePropertyAvailableNominalSampleRates, G, rates, sizeof rates) / sizeof *rates; OK(nr == 4, "%u sample rates", nr);
    Float64 rate = 0; get(2, kAudioDevicePropertyNominalSampleRate, G, &rate, sizeof rate); OK(rate == 48000, "starts at %f", rate);
    for (AudioObjectID o = 3; o <= 4; o++) {
        OK(num(o, kAudioStreamPropertyDirection, G) == (o == 3), "stream %u’s direction", o);
        OK(num(o, kAudioStreamPropertyIsActive, G) == 1 && num(o, kAudioStreamPropertyStartingChannel, G) == 1, "stream %u is on", o);
        num(o, kAudioStreamPropertyTerminalType, G); num(o, kAudioStreamPropertyLatency, G);
        AudioStreamBasicDescription f; get(o, kAudioStreamPropertyVirtualFormat, G, &f, sizeof f); OK(f.mSampleRate == 48000 && f.mChannelsPerFrame == 2 && f.mBytesPerFrame == 8, "stream %u’s format", o);
        get(o, kAudioStreamPropertyPhysicalFormat, G, &f, sizeof f);
        AudioStreamRangedDescription all[16]; OK(get(o, kAudioStreamPropertyAvailableVirtualFormats, G, all, sizeof all) == nr * sizeof *all, "stream %u’s formats", o); get(o, kAudioStreamPropertyAvailablePhysicalFormats, G, all, sizeof all);
    }
    // And no to what it hasn’t got, or what doesn’t fit.
    UInt32 size = 0, v = 0;
    OK(!(*d)->HasProperty(d, 2, 0, A('nope', G)) && (*d)->GetPropertyDataSize(d, 2, 0, A('nope', G), 0, NULL, &size) == kAudioHardwareUnknownPropertyError, "a property that isn’t there");
    OK((*d)->GetPropertyData(d, 77, 0, A(kAudioObjectPropertyClass, G), 0, NULL, 4, &size, &v) == kAudioHardwareBadObjectError, "an object that isn’t there");
    OK((*d)->GetPropertyData(d, 2, 0, A(kAudioDevicePropertyNominalSampleRate, G), 0, NULL, 2, &size, &v) == kAudioHardwareBadPropertySizeError, "too little room");
    Boolean can = true; (*d)->IsPropertySettable(d, 2, 0, A(kAudioObjectPropertyName, G), &can); OK(!can, "its name can’t be changed");
    OK((*d)->SetPropertyData(d, 2, 0, A(kAudioObjectPropertyName, G), 0, NULL, 4, &v) != 0, "or set anyway");
    Float64 odd = 12345; OK((*d)->SetPropertyData(d, 2, 0, A(kAudioDevicePropertyNominalSampleRate, G), 0, NULL, 8, &odd) != 0, "a rate it doesn’t do");

    // Which parts of the sound it does.
    Boolean will, place;
    const UInt32 ops[] = { kAudioServerPlugInIOOperationReadInput, kAudioServerPlugInIOOperationWriteMix, kAudioServerPlugInIOOperationMixOutput, kAudioServerPlugInIOOperationCycle };
    for (int i = 0; i < 4; i++) { (*d)->WillDoIOOperation(d, 2, 1, ops[i], &will, &place); OK(will == (i < 2) && place, "“%s”", four(ops[i])); }

    enum { N = 512, LONG = 65536 };
    static float b[LONG * 2], g[LONG * 2];
    OK(!(*d)->StartIO(d, 2, 1), "starting"); OK(num(2, kAudioDevicePropertyDeviceIsRunning, G) == 1, "running");
    // Nobody has played yet: silence.
    hear(0, N, g); int quiet = 1; for (int i = 0; i < N * 2; i++) quiet &= g[i] == 0; OK(quiet, "an empty cable is silent");
    // Ten minutes through it, in the odd sizes apps use, reader a little behind the writer. Every frame has to come out as it went in.
    srand(4); long w = 0, r = 0, bad = 0, again = 0, at = -1; float got[2] = {0};
    while (r < 48000L * 600) {
        UInt32 n = 32 + rand() % 2000; for (UInt32 i = 0; i < n; i++) { b[i * 2] = wave(w + i, 0); b[i * 2 + 1] = wave(w + i, 1); }
        put(w, n, b); w += n;
        while (w - r > 1500) { UInt32 m = 32 + rand() % 1400; hear(r, m, g); for (UInt32 i = 0; i < m; i++) if (differs(g + i * 2, r + i)) { if (!differs(g + i * 2, r + i)) { again++; continue; } if (!bad++) { at = r + i; got[0] = g[i * 2]; got[1] = g[i * 2 + 1]; } } r += m; }
    }
    OK(!bad, "%ld frames came out wrong, the first at %ld: %.9g %.9g, not %.9g %.9g", bad, at, got[0], got[1], wave(at, 0), wave(at, 1));
    if (again) printf("note  %ld frames only looked wrong the first time\n", again);
    // The one who's playing stops: what's left, then silence, and never the last lap again.
    long after = 0, tail = 0; for (long t = r; t < w + LONG * 3L; t += N) { hear(t, N, g); for (int i = 0; i < N; i++) if (t + i < w) tail += g[i * 2] != wave(t + i, 0); else after += g[i * 2] != 0 || g[i * 2 + 1] != 0; }
    OK(!tail && !after, "after the end: %ld wrong, %ld not silent", tail, after);
    // They come back much later: only silence in between.
    long back = w + LONG * 5L + 777; for (UInt32 i = 0; i < N * 2; i++) b[i] = 0.5f; put(back, N, b);
    long ghost = 0; for (long t = back - LONG + N; t < back; t += N) { UInt32 n = back - t < N ? (UInt32)(back - t) : N; hear(t, n, g); for (UInt32 i = 0; i < n * 2; i++) ghost += g[i] != 0; }
    hear(back, N, g); long kept = 0; for (int i = 0; i < N * 2; i++) kept += g[i] != 0.5f;
    OK(!ghost && !kept, "after a gap: %ld ghosts, %ld lost", ghost, kept);
    // Two listeners hear the same.
    hear(back, N, b); OK(!memcmp(b, g, N * 8), "a second listener hears something else");

    // The clock: marks a period apart, at the rate, never in the future, however late it’s asked.
    mach_timebase_info_data_t tb; mach_timebase_info(&tb);
    for (int k = 0; k < 2; k++) {
        const double want = k ? 96000 : 48000;
        if (k) { asked = 0; OK(!(*d)->SetPropertyData(d, 2, 0, A(kAudioDevicePropertyNominalSampleRate, G), 0, NULL, 8, &want), "asking for 96 kHz"); for (int i = 0; i < 200 && !asked; i++) usleep(5000); OK(asked && askedFor == 96000, "macOS is asked first"); get(2, kAudioDevicePropertyNominalSampleRate, G, &rate, sizeof rate); OK(rate == 96000, "now at %f", rate); }
        Float64 f0, f1; UInt64 h0, h1, s0, s1;
        (*d)->GetZeroTimeStamp(d, 2, 1, &f0, &h0, &s0); usleep(1300000); UInt64 now = mach_absolute_time(); (*d)->GetZeroTimeStamp(d, 2, 1, &f1, &h1, &s1);
        double took = (double)(h1 - h0) * tb.numer / tb.denom / 1e9, got = (f1 - f0) / took;
        OK(f1 > f0 && fmod(f1, period) == 0 && s0 == s1, "marks at %f and %f", f0, f1);
        OK(fabs(got - want) < 0.01, "%f frames a second, not %f", got, want);
        OK(h1 <= mach_absolute_time() && (double)(now - h1) * tb.numer / tb.denom / 1e9 <= period / want + 0.01, "the last mark is the latest one");
    }
    UInt64 s2, s3, h; Float64 f; (*d)->GetZeroTimeStamp(d, 2, 1, &f, &h, &s2);
    (*d)->StartIO(d, 2, 2); (*d)->StopIO(d, 2, 1); OK(num(2, kAudioDevicePropertyDeviceIsRunning, G) == 1, "one left, one still on");
    (*d)->StopIO(d, 2, 2); OK(num(2, kAudioDevicePropertyDeviceIsRunning, G) == 0, "both gone, stopped");
    (*d)->StartIO(d, 2, 1); (*d)->GetZeroTimeStamp(d, 2, 1, &f, &h, &s3); OK(f == 0 && s3 != s2, "a fresh start is a new clock"); (*d)->StopIO(d, 2, 1);

    printf("%d checks, %d wrong\n", checks, wrong);
    return wrong ? 1 : 0;
}
