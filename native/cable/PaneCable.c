// Pane Cable: a sound device that isn't there. What one app plays into it, another hears as a microphone.
// Cue sends your voice, your sounds and your apps into it, and the app you're calling in listens to it.
//
// It's an AudioServerPlugIn: macOS loads it from /Library/Audio/Plug-Ins/HAL into a small sandboxed process of
// its own. One device (1 in below), two streams on it (an input and an output), and a ring of sound between them.
// Written from Apple's AudioServerPlugIn.h.
//
// It has no volume and no mute on purpose: nothing about it can be turned down by accident, so if the call
// can't hear you, it isn't this.
#include <CoreAudio/AudioServerPlugIn.h>
#include <CoreFoundation/CoreFoundation.h>
#include <dispatch/dispatch.h>
#include <mach/mach_time.h>
#include <math.h>
#include <pthread.h>
#include <stdatomic.h>
#include <string.h>

#define CABLE_NAME "Pane Cable"
#define CABLE_UID "com.pane.cable"
#define CABLE_BUNDLE "com.pane.cable.driver"

enum { kPlugIn = kAudioObjectPlugInObject, kDevice = 2, kInput = 3, kOutput = 4 };
enum { kChannels = 2, kFrameBytes = kChannels * sizeof(Float32) };
enum { kRing = 65536 };   // frames the cable holds: over a third of a second even at the fastest rate
enum { kPeriod = 16384 }; // frames between two marks of the clock
static const Float64 kRates[] = { 44100, 48000, 88200, 96000 };
enum { kRateCount = sizeof(kRates) / sizeof(kRates[0]) };

static AudioServerPlugInHostRef gHost;
static pthread_mutex_t gLock = PTHREAD_MUTEX_INITIALIZER; // guards what follows, except on the sound's own threads
static UInt32 gRunning;          // apps that have the cable open
static Boolean gActive[2] = { 1, 1 };
static _Atomic Float64 gRate = 48000;
static Float64 gTicks;           // of the Mac's clock in a frame
static UInt64 gAnchor;           // when frame 0 was
static UInt64 gSeed = 1;         // a new number tells macOS the clock started over

static Float32 gSound[kRing * kChannels];
static _Atomic SInt64 gWritten;  // everything before this frame has been played into the cable, or filled with silence

static void setTicks(void) {
    mach_timebase_info_data_t base;
    mach_timebase_info(&base);
    gTicks = 1e9 * base.denom / base.numer / atomic_load(&gRate);
}

// ---------- the sound ----------
static UInt32 slot(SInt64 frame) { return (UInt32)(((frame % kRing) + kRing) % kRing); }

static void copyIn(SInt64 at, const Float32 *from, SInt64 frames) { // from NULL: silence
    while (frames > 0) {
        UInt32 s = slot(at), n = (UInt32)(frames < kRing - s ? frames : kRing - s);
        if (from) { memcpy(gSound + s * kChannels, from, n * kFrameBytes); from += n * kChannels; }
        else memset(gSound + s * kChannels, 0, n * kFrameBytes);
        at += n; frames -= n;
    }
}
static void play(SInt64 at, const Float32 *from, UInt32 frames) {
    SInt64 done = atomic_load_explicit(&gWritten, memory_order_relaxed);
    if (at > done) { // nobody played for a while: that stretch is silence, not what was there a lap ago
        SInt64 gap = at - done;
        if (gap > kRing) gap = kRing;
        copyIn(at - gap, NULL, gap);
    }
    copyIn(at, from, frames);
    if (at + frames > done) atomic_store_explicit(&gWritten, at + frames, memory_order_release);
}
static void hear(SInt64 at, Float32 *to, UInt32 frames) {
    SInt64 done = atomic_load_explicit(&gWritten, memory_order_acquire);
    for (UInt32 i = 0; i < frames;) {
        SInt64 f = at + i;
        UInt32 left = frames - i;
        if (f >= done) { memset(to + i * kChannels, 0, left * kFrameBytes); return; } // not played yet, or nobody is playing
        if (f < done - kRing) { to[i * kChannels] = to[i * kChannels + 1] = 0; i++; continue; } // gone
        UInt32 s = slot(f), n = kRing - s;
        if (n > left) n = left;
        if (n > done - f) n = (UInt32)(done - f);
        memcpy(to + i * kChannels, gSound + s * kChannels, n * kFrameBytes);
        i += n;
    }
}

// ---------- what the cable says about itself ----------
static AudioStreamBasicDescription formatAt(Float64 rate) {
    return (AudioStreamBasicDescription) {
        .mSampleRate = rate, .mFormatID = kAudioFormatLinearPCM,
        .mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagsNativeEndian | kAudioFormatFlagIsPacked,
        .mBytesPerPacket = kFrameBytes, .mFramesPerPacket = 1, .mBytesPerFrame = kFrameBytes,
        .mChannelsPerFrame = kChannels, .mBitsPerChannel = 32,
    };
}
static Boolean knownRate(Float64 rate) {
    for (int i = 0; i < kRateCount; i++) if (kRates[i] == rate) return true;
    return false;
}

// Every property goes through here. With `out` NULL it only says how big the answer is.
typedef struct { UInt32 room; void *out; UInt32 size; } Reply;
static OSStatus give(Reply *r, const void *data, UInt32 size) {
    r->size = size;
    if (!r->out) return noErr;
    if (r->room < size) return kAudioHardwareBadPropertySizeError;
    memcpy(r->out, data, size);
    return noErr;
}
static OSStatus giveList(Reply *r, const void *data, UInt32 each, UInt32 count) { // as many as there's room for
    if (r->out && r->room < each * count) count = r->room / each;
    return give(r, data, each * count);
}
static OSStatus giveNumber(Reply *r, UInt32 v) { return give(r, &v, sizeof v); }
static OSStatus giveWords(Reply *r, CFStringRef s) { // whoever asked owns what they get; constants don't mind
    return give(r, &s, sizeof s);
}

static OSStatus plugInProperty(const AudioObjectPropertyAddress *a, UInt32 qSize, const void *q, Reply *r) {
    static const AudioObjectID device = kDevice;
    switch (a->mSelector) {
        case kAudioObjectPropertyBaseClass: return giveNumber(r, kAudioObjectClassID);
        case kAudioObjectPropertyClass: return giveNumber(r, kAudioPlugInClassID);
        case kAudioObjectPropertyOwner: return giveNumber(r, kAudioObjectUnknown);
        case kAudioObjectPropertyManufacturer: return giveWords(r, CFSTR("hucklberi"));
        case kAudioObjectPropertyOwnedObjects:
        case kAudioPlugInPropertyDeviceList: return giveList(r, &device, sizeof device, 1);
        case kAudioPlugInPropertyBoxList: return giveList(r, &device, sizeof device, 0);
        case kAudioPlugInPropertyTranslateUIDToBox: return giveNumber(r, kAudioObjectUnknown);
        case kAudioPlugInPropertyTranslateUIDToDevice: {
            if (!r->out) return giveNumber(r, 0);
            if (qSize != sizeof(CFStringRef) || !q) return kAudioHardwareBadPropertySizeError;
            CFStringRef uid = *(const CFStringRef *)q;
            return giveNumber(r, uid && CFEqual(uid, CFSTR(CABLE_UID)) ? kDevice : kAudioObjectUnknown);
        }
        case kAudioPlugInPropertyResourceBundle: return giveWords(r, CFSTR(""));
    }
    return kAudioHardwareUnknownPropertyError;
}

static OSStatus deviceProperty(const AudioObjectPropertyAddress *a, Reply *r) {
    static const AudioObjectID streams[] = { kInput, kOutput }, device = kDevice;
    const Boolean in = a->mScope != kAudioObjectPropertyScopeOutput, out = a->mScope != kAudioObjectPropertyScopeInput;
    switch (a->mSelector) {
        case kAudioObjectPropertyBaseClass: return giveNumber(r, kAudioObjectClassID);
        case kAudioObjectPropertyClass: return giveNumber(r, kAudioDeviceClassID);
        case kAudioObjectPropertyOwner: return giveNumber(r, kPlugIn);
        case kAudioObjectPropertyName: return giveWords(r, CFSTR(CABLE_NAME));
        case kAudioObjectPropertyManufacturer: return giveWords(r, CFSTR("hucklberi"));
        case kAudioDevicePropertyDeviceUID: return giveWords(r, CFSTR(CABLE_UID));
        case kAudioDevicePropertyModelUID: return giveWords(r, CFSTR(CABLE_UID ".model"));
        case kAudioObjectPropertyOwnedObjects:
        case kAudioDevicePropertyStreams: return giveList(r, in ? streams : streams + 1, sizeof *streams, in + out);
        case kAudioObjectPropertyControlList: return giveList(r, streams, sizeof *streams, 0);
        case kAudioDevicePropertyRelatedDevices: return giveList(r, &device, sizeof device, 1);
        case kAudioDevicePropertyTransportType: return giveNumber(r, kAudioDeviceTransportTypeVirtual);
        case kAudioDevicePropertyClockDomain: return giveNumber(r, 0);
        case kAudioDevicePropertyDeviceIsAlive: return giveNumber(r, 1);
        case kAudioDevicePropertyDeviceIsRunning: {
            pthread_mutex_lock(&gLock);
            UInt32 on = gRunning > 0;
            pthread_mutex_unlock(&gLock);
            return giveNumber(r, on);
        }
        // You can choose it as the Mac's microphone or speakers, but its alert sounds never go into a call.
        case kAudioDevicePropertyDeviceCanBeDefaultDevice: return giveNumber(r, 1);
        case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice: return giveNumber(r, 0);
        case kAudioDevicePropertyLatency: return giveNumber(r, 0);
        case kAudioDevicePropertySafetyOffset: return giveNumber(r, 0);
        case kAudioDevicePropertyIsHidden: return giveNumber(r, 0);
        case kAudioDevicePropertyZeroTimeStampPeriod: return giveNumber(r, kPeriod);
        case kAudioDevicePropertyNominalSampleRate: { Float64 rate = atomic_load(&gRate); return give(r, &rate, sizeof rate); }
        case kAudioDevicePropertyAvailableNominalSampleRates: {
            AudioValueRange all[kRateCount];
            for (int i = 0; i < kRateCount; i++) all[i] = (AudioValueRange) { kRates[i], kRates[i] };
            return giveList(r, all, sizeof *all, kRateCount);
        }
        case kAudioDevicePropertyPreferredChannelsForStereo: { UInt32 lr[] = { 1, 2 }; return give(r, lr, sizeof lr); }
        case kAudioDevicePropertyPreferredChannelLayout: {
            struct { AudioChannelLayoutTag tag; AudioChannelBitmap bits; UInt32 count; AudioChannelDescription each[kChannels]; } l;
            memset(&l, 0, sizeof l);
            l.tag = kAudioChannelLayoutTag_UseChannelDescriptions;
            l.count = kChannels;
            l.each[0].mChannelLabel = kAudioChannelLabel_Left;
            l.each[1].mChannelLabel = kAudioChannelLabel_Right;
            return give(r, &l, sizeof l);
        }
        case kAudioDevicePropertyIcon: {
            CFBundleRef me = CFBundleGetBundleWithIdentifier(CFSTR(CABLE_BUNDLE));
            CFURLRef icon = me ? CFBundleCopyResourceURL(me, CFSTR("icon.icns"), NULL, NULL) : NULL;
            if (!icon) return kAudioHardwareUnknownPropertyError;
            OSStatus s = give(r, &icon, sizeof icon);
            if (!r->out || s != noErr) CFRelease(icon);
            return s;
        }
    }
    return kAudioHardwareUnknownPropertyError;
}

static OSStatus streamProperty(AudioObjectID id, const AudioObjectPropertyAddress *a, Reply *r) {
    switch (a->mSelector) {
        case kAudioObjectPropertyBaseClass: return giveNumber(r, kAudioObjectClassID);
        case kAudioObjectPropertyClass: return giveNumber(r, kAudioStreamClassID);
        case kAudioObjectPropertyOwner: return giveNumber(r, kDevice);
        case kAudioObjectPropertyOwnedObjects: return giveList(r, &id, sizeof id, 0);
        case kAudioStreamPropertyIsActive: {
            pthread_mutex_lock(&gLock);
            UInt32 on = gActive[id == kOutput];
            pthread_mutex_unlock(&gLock);
            return giveNumber(r, on);
        }
        case kAudioStreamPropertyDirection: return giveNumber(r, id == kInput);
        case kAudioStreamPropertyTerminalType: return giveNumber(r, id == kInput ? kAudioStreamTerminalTypeMicrophone : kAudioStreamTerminalTypeSpeaker);
        case kAudioStreamPropertyStartingChannel: return giveNumber(r, 1);
        case kAudioStreamPropertyLatency: return giveNumber(r, 0);
        case kAudioStreamPropertyVirtualFormat:
        case kAudioStreamPropertyPhysicalFormat: { AudioStreamBasicDescription f = formatAt(atomic_load(&gRate)); return give(r, &f, sizeof f); }
        case kAudioStreamPropertyAvailableVirtualFormats:
        case kAudioStreamPropertyAvailablePhysicalFormats: {
            AudioStreamRangedDescription all[kRateCount];
            for (int i = 0; i < kRateCount; i++) all[i] = (AudioStreamRangedDescription) { formatAt(kRates[i]), { kRates[i], kRates[i] } };
            return giveList(r, all, sizeof *all, kRateCount);
        }
    }
    return kAudioHardwareUnknownPropertyError;
}

static OSStatus property(AudioObjectID id, const AudioObjectPropertyAddress *a, UInt32 qSize, const void *q, Reply *r) {
    if (!a) return kAudioHardwareIllegalOperationError;
    switch (id) {
        case kPlugIn: return plugInProperty(a, qSize, q, r);
        case kDevice: return deviceProperty(a, r);
        case kInput: case kOutput: return streamProperty(id, a, r);
    }
    return kAudioHardwareBadObjectError;
}

// ---------- the plug-in's interface ----------
static AudioServerPlugInDriverInterface gInterface;
static AudioServerPlugInDriverInterface *gInterfaceAt = &gInterface;
static AudioServerPlugInDriverRef gDriver = &gInterfaceAt;
static _Atomic UInt32 gRefs;
#define MINE(ref) do { if ((ref) != gDriver) return kAudioHardwareBadObjectError; } while (0)
#define MY_DEVICE(ref, id) do { MINE(ref); if ((id) != kDevice) return kAudioHardwareBadObjectError; } while (0)

static HRESULT QueryInterface(void *me, REFIID want, LPVOID *out) {
    if (me != gDriver || !out) return kAudioHardwareIllegalOperationError;
    CFUUIDRef id = CFUUIDCreateFromUUIDBytes(NULL, want);
    Boolean ok = id && (CFEqual(id, IUnknownUUID) || CFEqual(id, kAudioServerPlugInDriverInterfaceUUID));
    if (id) CFRelease(id);
    *out = ok ? gDriver : NULL;
    if (ok) atomic_fetch_add(&gRefs, 1);
    return ok ? S_OK : E_NOINTERFACE;
}
static ULONG AddRef(void *me) { return me == gDriver ? atomic_fetch_add(&gRefs, 1) + 1 : 0; }
static ULONG Release(void *me) {
    if (me != gDriver) return 0;
    UInt32 n = atomic_load(&gRefs);
    while (n && !atomic_compare_exchange_weak(&gRefs, &n, n - 1)) {}
    return n ? n - 1 : 0;
}

static OSStatus Initialize(AudioServerPlugInDriverRef me, AudioServerPlugInHostRef host) {
    MINE(me);
    gHost = host;
    setTicks();
    return noErr;
}
static OSStatus CreateDevice(AudioServerPlugInDriverRef me, CFDictionaryRef d, const AudioServerPlugInClientInfo *c, AudioObjectID *o) { return kAudioHardwareUnsupportedOperationError; }
static OSStatus DestroyDevice(AudioServerPlugInDriverRef me, AudioObjectID id) { return kAudioHardwareUnsupportedOperationError; }
static OSStatus AddDeviceClient(AudioServerPlugInDriverRef me, AudioObjectID id, const AudioServerPlugInClientInfo *c) { MY_DEVICE(me, id); return noErr; }
static OSStatus RemoveDeviceClient(AudioServerPlugInDriverRef me, AudioObjectID id, const AudioServerPlugInClientInfo *c) { MY_DEVICE(me, id); return noErr; }

// A new sample rate: macOS stops the sound, calls this, and starts it again. The rate itself is the "action".
static OSStatus PerformDeviceConfigurationChange(AudioServerPlugInDriverRef me, AudioObjectID id, UInt64 rate, void *info) {
    MY_DEVICE(me, id);
    if (!knownRate(rate)) return kAudioHardwareIllegalOperationError;
    pthread_mutex_lock(&gLock);
    atomic_store(&gRate, (Float64)rate);
    setTicks();
    gAnchor = mach_absolute_time();
    gSeed++;
    memset(gSound, 0, sizeof gSound);
    atomic_store(&gWritten, 0);
    pthread_mutex_unlock(&gLock);
    return noErr;
}
static OSStatus AbortDeviceConfigurationChange(AudioServerPlugInDriverRef me, AudioObjectID id, UInt64 rate, void *info) { MY_DEVICE(me, id); return noErr; }

static Boolean HasProperty(AudioServerPlugInDriverRef me, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *a) {
    Reply r = { 0 };
    return me == gDriver && property(id, a, 0, NULL, &r) == noErr;
}
static OSStatus IsPropertySettable(AudioServerPlugInDriverRef me, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *a, Boolean *out) {
    MINE(me);
    if (!out) return kAudioHardwareIllegalOperationError;
    Reply r = { 0 };
    OSStatus s = property(id, a, 0, NULL, &r);
    if (s != noErr) return s;
    *out = (id == kDevice && a->mSelector == kAudioDevicePropertyNominalSampleRate)
        || ((id == kInput || id == kOutput) && (a->mSelector == kAudioStreamPropertyIsActive
            || a->mSelector == kAudioStreamPropertyVirtualFormat || a->mSelector == kAudioStreamPropertyPhysicalFormat));
    return noErr;
}
static OSStatus GetPropertyDataSize(AudioServerPlugInDriverRef me, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *a, UInt32 qSize, const void *q, UInt32 *size) {
    MINE(me);
    if (!size) return kAudioHardwareIllegalOperationError;
    Reply r = { 0 };
    OSStatus s = property(id, a, qSize, q, &r);
    if (s == noErr) *size = r.size;
    return s;
}
static OSStatus GetPropertyData(AudioServerPlugInDriverRef me, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *a, UInt32 qSize, const void *q, UInt32 room, UInt32 *size, void *out) {
    MINE(me);
    if (!size || !out) return kAudioHardwareIllegalOperationError;
    Reply r = { .room = room, .out = out };
    OSStatus s = property(id, a, qSize, q, &r);
    if (s == noErr) *size = r.size;
    return s;
}
static OSStatus askForRate(Float64 rate) {
    if (!knownRate(rate)) return kAudioDeviceUnsupportedFormatError;
    if (rate == atomic_load(&gRate) || !gHost) return noErr;
    // Not from inside this call: macOS answers by calling back in.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{ gHost->RequestDeviceConfigurationChange(gHost, kDevice, (UInt64)rate, NULL); });
    return noErr;
}
static OSStatus SetPropertyData(AudioServerPlugInDriverRef me, AudioObjectID id, pid_t pid, const AudioObjectPropertyAddress *a, UInt32 qSize, const void *q, UInt32 size, const void *data) {
    Boolean can = false;
    OSStatus s = IsPropertySettable(me, id, pid, a, &can);
    if (s != noErr) return s;
    if (!can) return kAudioHardwareUnsupportedOperationError;
    if (!data) return kAudioHardwareIllegalOperationError;
    if (id == kDevice) return size == sizeof(Float64) ? askForRate(*(const Float64 *)data) : kAudioHardwareBadPropertySizeError;
    if (a->mSelector == kAudioStreamPropertyIsActive) {
        if (size != sizeof(UInt32)) return kAudioHardwareBadPropertySizeError;
        Boolean on = *(const UInt32 *)data != 0;
        pthread_mutex_lock(&gLock);
        Boolean changed = gActive[id == kOutput] != on;
        gActive[id == kOutput] = on;
        pthread_mutex_unlock(&gLock);
        if (changed && gHost) gHost->PropertiesChanged(gHost, id, 1, a);
        return noErr;
    }
    if (size != sizeof(AudioStreamBasicDescription)) return kAudioHardwareBadPropertySizeError;
    AudioStreamBasicDescription f = *(const AudioStreamBasicDescription *)data, mine = formatAt(f.mSampleRate);
    if (f.mFormatID != mine.mFormatID || f.mFormatFlags != mine.mFormatFlags || f.mChannelsPerFrame != kChannels || f.mBitsPerChannel != 32 || f.mBytesPerFrame != kFrameBytes) return kAudioDeviceUnsupportedFormatError;
    return askForRate(f.mSampleRate);
}

static OSStatus StartIO(AudioServerPlugInDriverRef me, AudioObjectID id, UInt32 client) {
    MY_DEVICE(me, id);
    pthread_mutex_lock(&gLock);
    if (gRunning++ == 0) { // the first one in starts the clock, on an empty cable
        gAnchor = mach_absolute_time();
        gSeed++;
        memset(gSound, 0, sizeof gSound);
        atomic_store(&gWritten, 0);
    }
    pthread_mutex_unlock(&gLock);
    return noErr;
}
static OSStatus StopIO(AudioServerPlugInDriverRef me, AudioObjectID id, UInt32 client) {
    MY_DEVICE(me, id);
    pthread_mutex_lock(&gLock);
    if (gRunning) gRunning--;
    pthread_mutex_unlock(&gLock);
    return noErr;
}
// The last mark of the clock that has gone by. Worked out from the Mac's own clock each time rather than stepped
// along, so however late the question comes, the answer never falls behind.
static OSStatus GetZeroTimeStamp(AudioServerPlugInDriverRef me, AudioObjectID id, UInt32 client, Float64 *frame, UInt64 *when, UInt64 *seed) {
    MY_DEVICE(me, id);
    const Float64 perMark = gTicks * kPeriod;
    const UInt64 now = mach_absolute_time(), marks = now > gAnchor ? (UInt64)((Float64)(now - gAnchor) / perMark) : 0;
    *frame = (Float64)(marks * kPeriod);
    *when = gAnchor + (UInt64)llround((Float64)marks * perMark);
    *seed = gSeed;
    return noErr;
}
static OSStatus WillDoIOOperation(AudioServerPlugInDriverRef me, AudioObjectID id, UInt32 client, UInt32 op, Boolean *will, Boolean *inPlace) {
    MY_DEVICE(me, id);
    if (will) *will = op == kAudioServerPlugInIOOperationReadInput || op == kAudioServerPlugInIOOperationWriteMix;
    if (inPlace) *inPlace = true;
    return noErr;
}
static OSStatus BeginIOOperation(AudioServerPlugInDriverRef me, AudioObjectID id, UInt32 client, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo *cycle) { return noErr; }
static OSStatus DoIOOperation(AudioServerPlugInDriverRef me, AudioObjectID id, AudioObjectID stream, UInt32 client, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo *cycle, void *main, void *second) {
    MY_DEVICE(me, id);
    if (!main || !cycle || frames > kRing) return noErr;
    if (op == kAudioServerPlugInIOOperationWriteMix && stream == kOutput) play(llround(cycle->mOutputTime.mSampleTime), main, frames);
    else if (op == kAudioServerPlugInIOOperationReadInput && stream == kInput) hear(llround(cycle->mInputTime.mSampleTime), main, frames);
    return noErr;
}
static OSStatus EndIOOperation(AudioServerPlugInDriverRef me, AudioObjectID id, UInt32 client, UInt32 op, UInt32 frames, const AudioServerPlugInIOCycleInfo *cycle) { return noErr; }

static AudioServerPlugInDriverInterface gInterface = {
    NULL, QueryInterface, AddRef, Release, Initialize, CreateDevice, DestroyDevice, AddDeviceClient, RemoveDeviceClient,
    PerformDeviceConfigurationChange, AbortDeviceConfigurationChange, HasProperty, IsPropertySettable, GetPropertyDataSize,
    GetPropertyData, SetPropertyData, StartIO, StopIO, GetZeroTimeStamp, WillDoIOOperation, BeginIOOperation, DoIOOperation, EndIOOperation,
};

// What macOS calls to get the plug-in (named in Info.plist).
__attribute__((visibility("default"))) void *PaneCable_Create(CFAllocatorRef a, CFUUIDRef type) {
    if (!CFEqual(type, kAudioServerPlugInTypeUUID)) return NULL;
    atomic_fetch_add(&gRefs, 1);
    return gDriver;
}
