// Cue's sound engine on Windows: plays the pads into your headphones and into a call, mixes your microphone and the
// apps you pick in beside them, and owns Alt+Shift+1 to 9. Pane (tools/cue/main.js) runs it while Cue is on, and
// talks to it exactly as it does to the Mac's (native/cue/Cue.swift says how). This file follows that one's shape.
//
// A cable here is two devices: Cue plays into one ("CABLE Input"), and the call uses the other as its microphone
// ("CABLE Output"). Windows only loads drivers signed by Microsoft, so Pane has none of its own: this finds VB-CABLE
// and others like it.
//
//   pane-cue                 the engine: JSON lines in and out, until its input closes
//   pane-cue decode <file>   what a sound decodes to, for test/win-helpers.js
//   pane-cue mix <file>      the mixer, with no device, for the same
//   pane-cue hear <pid>      a second of one app's sound, for the same
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("Pane")] // its name in Windows' volume mixer

namespace PaneApp {
  // ---------- Windows' sound calls ----------
  [StructLayout(LayoutKind.Explicit, Size = 24)] struct CUEPROP { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public long v; [FieldOffset(8)] public IntPtr p; [FieldOffset(8)] public uint size; [FieldOffset(16)] public IntPtr data; }
  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct CUEKEY { public Guid id; public uint n; }

  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class CueEnumerator { }
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out ICueCollection list);
    [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out ICueDevice d);
    [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out ICueDevice d);
    [PreserveSig] int RegisterEndpointNotificationCallback(ICueNotice n);
  }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueCollection { [PreserveSig] int GetCount(out uint n); [PreserveSig] int Item(uint i, out ICueDevice d); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueDevice {
    [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    [PreserveSig] int OpenPropertyStore(int how, out ICueProps p);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueProps { [PreserveSig] int GetCount(out uint n); [PreserveSig] int GetAt(uint i, out CUEKEY k); [PreserveSig] int GetValue(ref CUEKEY k, out CUEPROP v); }
  [ComImport, Guid("7991EEC9-7E89-4D85-8390-6C703CEC60C0"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueNotice {
    void OnDeviceStateChanged([MarshalAs(UnmanagedType.LPWStr)] string id, uint state);
    void OnDeviceAdded([MarshalAs(UnmanagedType.LPWStr)] string id);
    void OnDeviceRemoved([MarshalAs(UnmanagedType.LPWStr)] string id);
    void OnDefaultDeviceChanged(int flow, int role, [MarshalAs(UnmanagedType.LPWStr)] string id);
    void OnPropertyValueChanged([MarshalAs(UnmanagedType.LPWStr)] string id, CUEKEY key);
  }
  [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueClient {
    [PreserveSig] int Initialize(int mode, uint flags, long length, long period, IntPtr format, IntPtr session);
    [PreserveSig] int GetBufferSize(out uint n);
    [PreserveSig] int GetStreamLatency(out long t);
    [PreserveSig] int GetCurrentPadding(out uint n);
    [PreserveSig] int IsFormatSupported(int mode, IntPtr f, out IntPtr near);
    [PreserveSig] int GetMixFormat(out IntPtr f);
    [PreserveSig] int GetDevicePeriod(out long a, out long b);
    [PreserveSig] int Start();
    [PreserveSig] int Stop();
    [PreserveSig] int Reset();
    [PreserveSig] int SetEventHandle(IntPtr h);
    [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o);
  }
  [ComImport, Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueRender { [PreserveSig] int GetBuffer(uint n, out IntPtr p); [PreserveSig] int ReleaseBuffer(uint n, uint flags); }
  [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueCapture { [PreserveSig] int GetBuffer(out IntPtr p, out uint n, out uint flags, IntPtr at, IntPtr when); [PreserveSig] int ReleaseBuffer(uint n); [PreserveSig] int GetNextPacketSize(out uint n); }
  [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueSessions { [PreserveSig] int GetAudioSessionControl(IntPtr g, uint f, out IntPtr c); [PreserveSig] int GetSimpleAudioVolume(IntPtr g, uint f, out IntPtr v); [PreserveSig] int GetSessionEnumerator(out ICueSessionList e); }
  [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueSessionList { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, out ICueSession s); }
  [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueSession {
    [PreserveSig] int GetState(out int s); void a1(); void a2(); void a3(); void a4(); void a5(); void a6(); void a7(); void a8(); void a9(); void a10();
    [PreserveSig] int GetProcessId(out uint pid); [PreserveSig] int IsSystemSoundsSession(); [PreserveSig] int SetDuckingPreference(int optOut);
  }
  [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueActivated { void ActivateCompleted(ICueActivation op); }
  [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueActivation { [PreserveSig] int GetActivateResult(out int hr, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [ComImport, Guid("94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICueAgile { }

  // ---------- Windows' decoders (Media Foundation) ----------
  [ComImport, Guid("44AE0FA8-EA31-4109-8D2E-4CAE4997C555"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueMediaType {
    void a1(); void a2(); void a3(); void a4(); [PreserveSig] int GetUINT32(ref Guid k, out int v); void a6(); void a7(); [PreserveSig] int GetGUID(ref Guid k, out Guid v); void a9(); void a10(); void a11(); void a12(); void a13(); void a14(); void a15();
    void a16(); void a17(); void a18(); [PreserveSig] int SetUINT32(ref Guid k, int v); void a20(); void a21(); [PreserveSig] int SetGUID(ref Guid k, ref Guid v);
  }
  [ComImport, Guid("045FA593-8799-42B8-BC8D-8968C6453507"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueBuffer { [PreserveSig] int Lock(out IntPtr p, out int max, out int n); [PreserveSig] int Unlock(); }
  [ComImport, Guid("C40A00F2-B93A-4D80-AE8C-5A1C634F58E4"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueSample {
    void a1(); void a2(); void a3(); void a4(); void a5(); void a6(); void a7(); void a8(); void a9(); void a10(); void a11(); void a12(); void a13(); void a14(); void a15();
    void a16(); void a17(); void a18(); void a19(); void a20(); void a21(); void a22(); void a23(); void a24(); void a25(); void a26(); void a27(); void a28(); void a29(); void a30();
    void b1(); void b2(); void b3(); void b4(); void b5(); void b6(); void b7(); void b8(); [PreserveSig] int ConvertToContiguousBuffer(out ICueBuffer b);
  }
  [ComImport, Guid("70AE66F2-C809-4E4F-8915-BDCB406B7993"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICueReader {
    void a1(); [PreserveSig] int SetStreamSelection(uint s, bool on); void a3(); [PreserveSig] int GetCurrentMediaType(uint s, out ICueMediaType t);
    [PreserveSig] int SetCurrentMediaType(uint s, IntPtr none, ICueMediaType t); void a6();
    [PreserveSig] int ReadSample(uint s, uint ctl, out uint actual, out uint flags, out long time, out ICueSample sample);
    void a8(); void a9(); [PreserveSig] int GetPresentationAttribute(uint s, ref Guid k, out CUEPROP v);
  }

  class Trouble : Exception { public Trouble(string s) : base(s) { } }
  static class Say {
    // What went wrong with a device, in words.
    public static void Check(int hr) {
      if (hr >= 0) return;
      switch ((uint)hr) {
        case 0x88890004: throw new Trouble("It was unplugged.");
        case 0x8889000A: throw new Trouble("Another app is keeping it to itself.");
        case 0x88890010: throw new Trouble("Windows’ audio service isn’t running.");
        case 0x80070005: throw new Trouble("Windows didn’t allow it.");
        default: throw new Trouble("Windows couldn’t open it (" + ((uint)hr).ToString("X8") + ").");
      }
    }
  }

  // Everything is mixed as stereo floats at this rate. Windows turns it into what each device runs at, and back.
  static class Mix {
    public const int Rate = 48000;
    static IntPtr format;
    public static IntPtr Format {
      get {
        if (format != IntPtr.Zero) return format;
        IntPtr p = Marshal.AllocHGlobal(20);
        Marshal.WriteInt16(p, 0, 3); Marshal.WriteInt16(p, 2, 2); Marshal.WriteInt32(p, 4, Rate); Marshal.WriteInt32(p, 8, Rate * 8); Marshal.WriteInt16(p, 12, 8); Marshal.WriteInt16(p, 14, 32); Marshal.WriteInt16(p, 16, 0);
        return format = p;
      }
    }
  }

  // The volume and live level of one source.
  class Strip { public volatile float Gain = 1, Level; }

  // Carries sound from one device's thread to another's. Two devices never run at exactly the same speed, so the
  // reader keeps a small cushion: it waits for one before it starts, and skips ahead when too much has built up.
  unsafe class Ring {
    const int SIZE = 1 << 16;
    readonly float[] samples = new float[SIZE * 2];
    long written, consumed; int largest; bool primed;
    public void Write(float* from, int frames) {
      long head = written; int n = (int)Math.Min(frames, SIZE - (head - Volatile.Read(ref consumed)));
      if (n <= 0) return;
      if (n > largest) Volatile.Write(ref largest, n);
      for (int i = 0; i < n; i++) { int at = (int)((head + i) & (SIZE - 1)) * 2; samples[at] = from[i * 2]; samples[at + 1] = from[i * 2 + 1]; }
      Volatile.Write(ref written, head + n);
    }
    public void Add(float* to, int frames) {
      long tail = consumed, ready = Volatile.Read(ref written) - tail; int cushion = frames + Volatile.Read(ref largest);
      if (!primed) { if (ready < cushion) return; primed = true; }
      if (ready > cushion + Mix.Rate * 0.06) { tail += ready - cushion; ready = cushion; }
      int n = (int)Math.Min(ready, frames);
      for (int i = 0; i < n; i++) { int at = (int)((tail + i) & (SIZE - 1)) * 2; to[i * 2] += samples[at]; to[i * 2 + 1] += samples[at + 1]; }
      if (n < frames) primed = false;
      Volatile.Write(ref consumed, tail + n);
    }
  }

  // Turns sound at one rate into the mixing rate, a piece at a time.
  class Resampler {
    const int PHASES = 256;
    readonly double step; readonly int half; readonly float[] table;
    float[] held = new float[0]; double at;
    public Resampler(int rate) {
      step = rate / (double)Mix.Rate;
      double cut = Math.Min(1, 1 / step) * 0.94;
      half = (int)Math.Ceiling(16 * Math.Max(1, step));
      table = new float[(PHASES + 1) * half * 2];
      for (int p = 0; p <= PHASES; p++) for (int k = 0; k < half * 2; k++) {
        double x = k - half + 1 - p / (double)PHASES, w = x / half;
        double window = Math.Abs(w) >= 1 ? 0 : 0.42 + 0.5 * Math.Cos(Math.PI * w) + 0.08 * Math.Cos(2 * Math.PI * w);
        table[p * half * 2 + k] = (float)((Math.Abs(x) < 1e-9 ? 1 : Math.Sin(Math.PI * cut * x) / (Math.PI * cut * x)) * cut * window);
      }
      held = new float[(half - 1) * 2];
    }
    public float[] Convert(float[] from, bool last) {
      var all = new float[held.Length + from.Length + (last ? half * 2 : 0)];
      Array.Copy(held, all, held.Length); Array.Copy(from, 0, all, held.Length, from.Length);
      int have = all.Length / 2, width = half * 2;
      var to = new List<float>((int)(from.Length / step) + 64);
      for (; (int)at + width <= have; at += step) {
        int i = (int)at; double f = (at - i) * PHASES; int p = (int)f; float mix = (float)(f - p), l = 0, r = 0;
        for (int k = 0, a = p * width, b = a + width, s = i * 2; k < width; k++, s += 2) { float g = table[a + k] + (table[b + k] - table[a + k]) * mix; l += all[s] * g; r += all[s + 1] * g; }
        to.Add(l); to.Add(r);
      }
      int used = Math.Min((int)at, have);
      held = new float[(have - used) * 2]; Array.Copy(all, used * 2, held, 0, held.Length); at -= used;
      return to.ToArray();
    }
  }

  // A sound file, read a piece at a time as stereo floats at its own rate.
  abstract class Source : IDisposable {
    public int Rate; public double Seconds;
    public abstract float[] Next(); // null at the end
    public virtual void Dispose() { }
    public static Source Open(string path) {
      var head = new byte[12];
      using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) f.Read(head, 0, 12);
      return head[0] == 'F' && head[1] == 'O' && head[2] == 'R' && head[3] == 'M' ? (Source)new Aiff(path) : new Media(path);
    }
    // More than two channels: the middle and the back are heard on both sides.
    protected static void Two(float[] all, int channels, int frames, float[] to) {
      for (int i = 0; i < frames; i++) {
        int a = i * channels; float l = all[a], r = channels > 1 ? all[a + 1] : l;
        if (channels == 6 || channels == 8) { l += 0.7f * (all[a + 2] + all[a + 4]); r += 0.7f * (all[a + 2] + all[a + 5]); }
        to[i * 2] = l; to[i * 2 + 1] = r;
      }
    }
  }
  // What Windows can play by itself: MP3, WAV, M4A, AAC, MP4, WMA, FLAC.
  class Media : Source {
    [DllImport("mfplat.dll")] static extern int MFStartup(uint version, uint flags);
    [DllImport("mfplat.dll")] static extern int MFCreateMediaType(out ICueMediaType t);
    [DllImport("mfreadwrite.dll", CharSet = CharSet.Unicode)] static extern int MFCreateSourceReaderFromURL(string url, IntPtr a, out ICueReader r);
    static Guid Major = new Guid("48eba18e-f8c9-4687-bf11-0a74c9f96a8f"), Sub = new Guid("f7e34c9a-42e8-4714-b74b-cb29d72c35e5"), Channels = new Guid("37e48bf5-645e-4c5b-89de-ada9e29b696a"),
      Speed = new Guid("5faeeae7-0290-4c31-9e8a-c534f68d9dba"), Depth = new Guid("f2deb57f-40fa-4764-aa33-ed4f2d1ff669"), Length = new Guid("6c990d33-bb8e-477a-8598-0d5d96fcd88a"),
      Audio = new Guid("73647561-0000-0010-8000-00AA00389B71"), Float = new Guid("00000003-0000-0010-8000-00AA00389B71"), Whole = new Guid("00000001-0000-0010-8000-00AA00389B71");
    const uint FIRST = 0xFFFFFFFD, ALL = 0xFFFFFFFE, FILE = 0xFFFFFFFF;
    static bool started;
    ICueReader r; int channels, bits; bool real;
    public Media(string path) {
      if (!started) { Say.Check(MFStartup(0x00020070, 1)); started = true; }
      Say.Check(MFCreateSourceReaderFromURL(path, IntPtr.Zero, out r));
      try {
        r.SetStreamSelection(ALL, false); Say.Check(r.SetStreamSelection(FIRST, true));
        ICueMediaType t; Say.Check(MFCreateMediaType(out t));
        t.SetGUID(ref Major, ref Audio); t.SetGUID(ref Sub, ref Float);
        if (r.SetCurrentMediaType(FIRST, IntPtr.Zero, t) < 0) { t.SetGUID(ref Sub, ref Whole); Say.Check(r.SetCurrentMediaType(FIRST, IntPtr.Zero, t)); }
        Shape();
        CUEPROP v; if (r.GetPresentationAttribute(FILE, ref Length, out v) >= 0) Seconds = v.v / 1e7;
      } catch { Dispose(); throw; }
    }
    void Shape() {
      ICueMediaType t; Say.Check(r.GetCurrentMediaType(FIRST, out t));
      Guid kind; int rate;
      t.GetGUID(ref Sub, out kind); t.GetUINT32(ref Channels, out channels); t.GetUINT32(ref Speed, out rate); t.GetUINT32(ref Depth, out bits);
      real = kind == Float; Rate = rate;
      if (rate <= 0 || channels <= 0 || bits < 8) throw new Trouble("no sound in it");
    }
    public unsafe override float[] Next() {
      for (;;) {
        uint a, flags; long time; ICueSample s;
        if (r.ReadSample(FIRST, 0, out a, out flags, out time, out s) < 0) return null;
        if ((flags & 0x20) != 0) { int had = Rate; Shape(); Rate = had; }
        if (s == null) { if ((flags & 3) != 0) return null; continue; }
        ICueBuffer b; IntPtr p; int max, n;
        if (s.ConvertToContiguousBuffer(out b) < 0 || b.Lock(out p, out max, out n) < 0) return null;
        int each = bits / 8, frames = n / (each * channels);
        var all = new float[frames * channels]; var to = new float[frames * 2]; byte* q = (byte*)p;
        for (int i = 0; i < all.Length; i++, q += each)
          all[i] = real ? *(float*)q : each == 2 ? *(short*)q / 32768f : each == 3 ? ((q[0] << 8 | q[1] << 16 | q[2] << 24) >> 8) / 8388608f : each == 4 ? *(int*)q / 2147483648f : (*q - 128) / 128f;
        b.Unlock(); Marshal.ReleaseComObject(b); Marshal.ReleaseComObject(s);
        Two(all, channels, frames, to);
        if (frames > 0) return to;
      }
    }
    public override void Dispose() { if (r != null) { Marshal.ReleaseComObject(r); r = null; } }
  }
  // AIFF, which Windows can't read but Macs and music programs make.
  class Aiff : Source {
    readonly FileStream f; readonly int channels, bits; readonly string kind = "NONE"; long left;
    public Aiff(string path) {
      f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
      try {
        long data = -1, frames = 0; var h = new byte[26];
        for (long at = 12; at + 8 <= f.Length;) {
          f.Position = at; Read(h, 8); string name = System.Text.Encoding.ASCII.GetString(h, 0, 4); long size = U32(h, 4);
          if (name == "COMM") {
            int n = Read(h, (int)Math.Min(size, 22)); if (n < 18) break;
            channels = h[0] << 8 | h[1]; frames = U32(h, 2); bits = h[6] << 8 | h[7];
            int e = ((h[8] & 0x7F) << 8 | h[9]) - 16383 - 31; Rate = (int)Math.Round(U32(h, 10) * Math.Pow(2, e)); // an 80-bit number
            if (n >= 22) kind = System.Text.Encoding.ASCII.GetString(h, 18, 4);
          } else if (name == "SSND") { Read(h, 8); data = at + 16 + U32(h, 0); }
          at += 8 + size + (size & 1);
        }
        bool ok = kind == "NONE" || kind == "twos" || kind == "sowt" || kind.ToLowerInvariant() == "fl32";
        if (data < 0 || !ok || frames <= 0 || channels <= 0 || Rate <= 0 || (bits != 8 && bits != 16 && bits != 24 && bits != 32)) throw new Trouble("not an AIFF this can read");
        left = frames; Seconds = frames / (double)Rate; f.Position = data;
      } catch { f.Dispose(); throw; }
    }
    static long U32(byte[] b, int i) { return (long)b[i] << 24 | (long)b[i + 1] << 16 | (long)b[i + 2] << 8 | b[i + 3]; }
    int Read(byte[] b, int n) { int got = 0; while (got < n) { int x = f.Read(b, got, n - got); if (x <= 0) break; got += x; } return got; }
    public unsafe override float[] Next() {
      int each = bits / 8, want = (int)Math.Min(left, 16384); if (want <= 0) return null;
      var raw = new byte[want * each * channels]; int frames = Read(raw, raw.Length) / (each * channels);
      left = frames < want ? 0 : left - frames; if (frames == 0) return null;
      var all = new float[frames * channels]; var to = new float[frames * 2];
      bool little = kind == "sowt", real = kind.ToLowerInvariant() == "fl32";
      for (int i = 0, a = 0; i < all.Length; i++, a += each) {
        int v = 0; for (int k = 0; k < each; k++) v |= raw[a + (little ? each - 1 - k : k)] << (24 - 8 * k);
        all[i] = real ? *(float*)&v : v / 2147483648f;
      }
      Two(all, channels, frames, to);
      return to;
    }
    public override void Dispose() { f.Dispose(); }
  }

  // A sound decoded to the mixing rate. That goes on in the background, far faster than it plays, so a long song starts
  // at once and any part of it can be jumped to.
  class Clip {
    const int BLOCK = 1 << 16;
    readonly short[][] blocks = new short[8192][]; // three hours
    readonly int expected; int ready; volatile bool done;
    public Clip(string path) {
      Source s = Source.Open(path);
      expected = (int)Math.Min(int.MaxValue / 4, s.Seconds * Mix.Rate);
      var t = new Thread(delegate() { try { using (s) Decode(s); } catch (Exception) { } done = true; }) { IsBackground = true };
      t.Start();
    }
    void Decode(Source s) {
      var rate = s.Rate == Mix.Rate ? null : new Resampler(s.Rate); int at = 0;
      for (;;) {
        var part = s.Next(); bool last = part == null;
        if (rate != null) part = rate.Convert(part ?? new float[0], last);
        if (part != null) for (int i = 0; i < part.Length; i += 2, at++) {
          int b = at / BLOCK, k = at % BLOCK * 2; if (b >= blocks.Length) return;
          if (blocks[b] == null) blocks[b] = new short[BLOCK * 2];
          blocks[b][k] = Short(part[i]); blocks[b][k + 1] = Short(part[i + 1]);
        }
        Volatile.Write(ref ready, at);
        if (last) return;
      }
    }
    static short Short(float v) { return (short)Math.Max(-32768, Math.Min(32767, Math.Round(v * 32767))); }
    public static double Length(string path) { try { using (var s = Source.Open(path)) return s.Seconds; } catch { return 0; } }
    public int Ready { get { return Volatile.Read(ref ready); } }
    public bool Done { get { return done; } }
    public int Frames { get { return done ? Ready : Math.Max(expected, Ready); } }
    public double Seconds { get { return Frames / (double)Mix.Rate; } }
    public unsafe void Add(float* to, int from, int frames, float g0, float g1) {
      float step = (g1 - g0) / frames;
      for (int i = 0; i < frames; i++) { int a = from + i, k = a % BLOCK * 2; var b = blocks[a / BLOCK]; float g = (g0 + step * i) / 32768f; to[i * 2] += b[k] * g; to[i * 2 + 1] += b[k + 1] * g; }
    }
  }

  // How loud a sound is to people, as broadcasters measure it (ITU-R BS.1770, in LUFS). Its highest sample says little: two
  // sounds that both touch the top can be far apart. This weighs the sound the way ears do, 0.4 seconds at a time, and
  // leaves out the silences. The same as native/cue/Loudness.swift.
  class Loudness {
    const int HOP = 4800, LONGEST = 300 * 48000; // 0.1 s; five minutes say enough about a song
    readonly double[] z = new double[8]; readonly List<double> hops = new List<double>(); double energy; int filled; public float Peak;
    double Weigh(double x, int i) {
      double a = x + 1.69065929318241 * z[i] - 0.73248077421585 * z[i + 1], y = 1.53512485958697 * a - 2.69169618940638 * z[i] + 1.19839281085285 * z[i + 1]; z[i + 1] = z[i]; z[i] = a;
      double b = y + 1.99004745483398 * z[i + 2] - 0.99007225036621 * z[i + 3], w = b - 2 * z[i + 2] + z[i + 3]; z[i + 3] = z[i + 2]; z[i + 2] = b;
      return w;
    }
    void Add(float[] s) {
      for (int i = 0; i + 1 < s.Length; i += 2) {
        Peak = Math.Max(Peak, Math.Max(Math.Abs(s[i]), Math.Abs(s[i + 1]))); double l = Weigh(s[i], 0), r = Weigh(s[i + 1], 4);
        energy += l * l + r * r; if (++filled == HOP) { hops.Add(energy); energy = 0; filled = 0; }
      }
    }
    static double Of(double power) { return -0.691 + 10 * Math.Log10(Math.Max(power, 1e-12)); }
    public double Lufs { get { // -70 for silence
      var all = hops.ToList(); if (filled > 0) all.Add(energy);
      var heard = new List<double>(); for (int i = 0; i <= Math.Max(0, all.Count - 4); i++) { double p = 0; for (int k = i; k < Math.Min(i + 4, all.Count); k++) p += all[k]; p /= 4 * HOP; if (Of(p) > -70) heard.Add(p); }
      if (heard.Count == 0) return -70;
      double gate = Of(heard.Average()) - 10; return Of(heard.Where(p => Of(p) > gate).Average());
    } }
    // Null if it can't be read.
    public static Loudness Measure(string path) {
      try { using (var s = Source.Open(path)) {
        var rate = s.Rate == Mix.Rate ? null : new Resampler(s.Rate); var found = new Loudness(); int read = 0;
        for (bool last = false; !last && read < LONGEST;) {
          var part = s.Next(); last = part == null; if (rate != null) part = rate.Convert(part ?? new float[0], last);
          if (part != null) { found.Add(part); read += part.Length / 2; }
        }
        return read > 0 ? found : null;
      } } catch (Exception) { return null; }
    }
  }

  // One press of a pad. The headphones and the call each run on their own clock, so each has its own place in it.
  unsafe class Voice {
    public readonly Clip Clip; public volatile bool Paused;
    readonly int[] frame = new int[2], asked = { -1, -1 }; readonly float[] fade = { 1, 1 };
    readonly float gain; // what evens this sound out with the others, as it was when the pad was pressed
    public Voice(Clip c, float g = 1) { Clip = c; gain = g; }
    public int At(int side) { int a = Volatile.Read(ref asked[side]); return a >= 0 ? a : Volatile.Read(ref frame[side]); }
    public void Move(int to, int side) { Volatile.Write(ref asked[side], Math.Max(0, to)); }
    public bool Ended(int side) { return Clip.Done && At(side) >= Clip.Ready; }
    // The sound's own thread. Pausing fades over one piece, so it doesn't click.
    public void Add(float* to, int frames, int side) {
      int a = Volatile.Read(ref asked[side]);
      if (a >= 0) { Volatile.Write(ref frame[side], a); Interlocked.CompareExchange(ref asked[side], -1, a); }
      float target = Paused ? 0 : 1, start = fade[side];
      if (start <= 0 && target <= 0) return;
      int at = frame[side], n = Math.Min(frames, Clip.Ready - at);
      if (n <= 0) return;
      Clip.Add(to, at, n, start * gain, target * gain);
      fade[side] = target; Volatile.Write(ref frame[side], at + n);
    }
  }

  // Adds up everything one output plays. It outlives the device it plays through, so swapping headphones never
  // touches the sounds.
  unsafe class Mixer {
    public const int PHONES = 0, CALL = 1, MOST = 8192;
    public readonly int Side; public readonly Strip Pads;
    readonly object gate = new object(); Voice[] voices = new Voice[0]; Ring[] rings = new Ring[0];
    readonly Dictionary<string, Ring> inputs = new Dictionary<string, Ring>(); readonly float[] scratch = new float[MOST * 2]; float gain = 1;
    public Mixer(int side, Strip pads) { Side = side; Pads = pads; }
    public void Voices(Voice[] v) { lock (gate) voices = v; }
    public void Input(string key, Ring r) { lock (gate) { if (r == null) inputs.Remove(key); else inputs[key] = r; rings = inputs.Values.ToArray(); } }
    // Rejoins long sounds where the other output has got to, after this one was away. One that only just started
    // plays from its beginning, so headphones that are slow to wake miss nothing.
    public void CatchUp() {
      int other = 1 - Side; Voice[] now; lock (gate) now = voices;
      foreach (var v in now) { int ahead = v.At(other); if (ahead > v.At(Side) && ahead > Mix.Rate * 3) v.Move(ahead, Side); }
    }
    public void Render(float* to, int frames) {
      for (int i = 0; i < frames * 2; i++) to[i] = 0;
      lock (gate) {
        float target = Pads.Gain;
        if (voices.Length == 0) { gain = target; Pads.Level *= 0.85f; }
        else fixed (float* s = scratch) {
          for (int i = 0; i < frames * 2; i++) s[i] = 0;
          foreach (var v in voices) v.Add(s, frames, Side);
          float step = (target - gain) / frames, peak = 0;
          for (int i = 0; i < frames; i++) { float g = gain + step * i, l = s[i * 2] * g, r = s[i * 2 + 1] * g; to[i * 2] = l; to[i * 2 + 1] = r; peak = Math.Max(peak, Math.Max(Math.Abs(l), Math.Abs(r))); }
          gain = target; Pads.Level = Math.Max(peak, Pads.Level * 0.85f);
        }
        foreach (var r in rings) r.Add(to, frames);
      }
      // Several loud sources at once round off instead of crackling. Quiet sound is untouched.
      for (int i = 0; i < frames * 2; i++) { float a = Math.Abs(to[i]); if (a > 0.85f) { float over = (a - 0.85f) / 0.15f; to[i] = (to[i] < 0 ? -1 : 1) * (0.85f + 0.15f * (over / (1 + over))); } }
    }
  }

  // Turns the microphone down while nobody is talking. Fully open from about -34 dB.
  unsafe class Hush {
    public volatile bool On = true; float envelope, gain = 1;
    public float Do(float* s, int frames, float peak) {
      if (!On) { gain = 1; return peak; }
      envelope += (peak - envelope) * (peak > envelope ? 0.45f : 0.08f);
      float at = Math.Min(Math.Max((envelope - 0.006f) / (0.02f - 0.006f), 0), 1), target = 0.06f + 0.94f * at * at, start = gain;
      gain += (target - gain) * (target > gain ? 0.5f : 0.15f);
      if (start >= 0.999f && gain >= 0.999f) return peak;
      float now = 0;
      for (int i = 0; i < frames; i++) { float g = start + (gain - start) * i / frames; s[i * 2] *= g; s[i * 2 + 1] *= g; now = Math.Max(now, Math.Max(Math.Abs(s[i * 2]), Math.Abs(s[i * 2 + 1]))); }
      return now;
    }
  }

  // ---------- open devices ----------
  // One open stream and the thread that feeds or empties it. `Beats` moves while it's alive.
  abstract class Stream {
    [DllImport("avrt.dll", CharSet = CharSet.Unicode)] static extern IntPtr AvSetMmThreadCharacteristicsW(string task, ref uint index);
    protected const uint EVENTS = 0x40000, LOOPBACK = 0x20000, CONVERT = 0x88000000; // Windows changes the rate and channels, well
    protected ICueClient client; protected readonly AutoResetEvent ring = new AutoResetEvent(false);
    Thread thread; volatile bool stop; int beats;
    public volatile bool Dead; public bool Running { get { return thread != null; } } public int Beats { get { return Volatile.Read(ref beats); } }
    static Guid clientId = typeof(ICueClient).GUID;
    protected static ICueClient Open(string id) {
      ICueDevice d; object o; Say.Check(Devices.All.GetDevice(id, out d));
      try { Say.Check(d.Activate(ref clientId, 23, IntPtr.Zero, out o)); return (ICueClient)o; } finally { Marshal.ReleaseComObject(d); }
    }
    protected void Prepare(uint flags, long length) { Say.Check(client.Initialize(0, flags | EVENTS, length, 0, Mix.Format, IntPtr.Zero)); Say.Check(client.SetEventHandle(ring.SafeWaitHandle.DangerousGetHandle())); }
    protected T Service<T>() where T : class { object o; Guid g = typeof(T).GUID; Say.Check(client.GetService(ref g, out o)); return (T)o; }
    protected abstract bool Step(); // false: the device is gone
    protected virtual void Before() { }
    public void Start() {
      if (thread != null) return;
      client.Reset(); Before(); Say.Check(client.Start());
      stop = false;
      thread = new Thread(delegate() {
        uint index = 0; AvSetMmThreadCharacteristicsW("Pro Audio", ref index);
        try { while (!stop) { if (!ring.WaitOne(500)) continue; if (stop) break; if (!Step()) { Dead = true; break; } Interlocked.Increment(ref beats); } } catch (Exception) { Dead = true; }
      }) { IsBackground = true, Priority = ThreadPriority.Highest };
      thread.Start();
    }
    public void Halt() { if (thread == null) return; stop = true; ring.Set(); thread.Join(2000); thread = null; client.Stop(); }
    public void Close() { try { Halt(); } catch { } if (client != null) { Marshal.ReleaseComObject(client); client = null; } }
  }

  unsafe class Output : Stream {
    public readonly string Id; readonly Mixer mixer; readonly ICueRender render; readonly uint size;
    static Guid sessionId = typeof(ICueSession).GUID, plainId = new Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD");
    public Output(string id, Mixer m) {
      Id = id; mixer = m; client = Open(id);
      try {
        Prepare(CONVERT, 300000); Say.Check(client.GetBufferSize(out size)); render = Service<ICueRender>();
        // Windows turns everything else down by 80% while you're in a call. Not this: it's part of the call.
        object s; if (client.GetService(ref plainId, out s) >= 0) { var c = s as ICueSession; if (c != null) c.SetDuckingPreference(1); }
      } catch { Close(); throw; }
    }
    protected override void Before() { Step(); }
    protected override bool Step() {
      uint queued; IntPtr p; if (client.GetCurrentPadding(out queued) < 0) return false;
      uint n = Math.Min(size - queued, (uint)Mixer.MOST); if (n == 0) return true;
      if (render.GetBuffer(n, out p) < 0) return false;
      mixer.Render((float*)p, (int)n);
      return render.ReleaseBuffer(n, 0) >= 0;
    }
  }

  // The microphone, or one app's own sound. What it hears goes into Ring.
  unsafe class Input : Stream {
    public readonly string Id; public readonly Ring Ring = new Ring(); readonly Strip strip; readonly Hush hush; readonly ICueCapture capture; readonly float[] work = new float[Mixer.MOST * 2];
    public Input(string id, Strip s, Hush h) {
      Id = id; strip = s; hush = h; client = Open(id);
      try { Prepare(CONVERT, 400000); capture = Service<ICueCapture>(); Start(); } catch { Close(); throw; }
    }
    public Input(uint pid, Strip s) {
      strip = s; client = Loopback(pid);
      try { Prepare(LOOPBACK | CONVERT, 400000); capture = Service<ICueCapture>(); Start(); } catch { Close(); throw; }
    }
    protected override bool Step() {
      for (;;) {
        uint next, n, flags; IntPtr p;
        if (capture.GetNextPacketSize(out next) < 0) return false;
        if (next == 0) return true;
        if (capture.GetBuffer(out p, out n, out flags, IntPtr.Zero, IntPtr.Zero) < 0) return false;
        int done = 0, all = (int)n;
        while (done < all) {
          int frames = Math.Min(all - done, Mixer.MOST); float gain = (flags & 2) != 0 ? 0 : strip.Gain, peak = 0; float* q = (float*)p + done * 2; // 2: silence, whatever's in it
          fixed (float* w = work) {
            for (int i = 0; i < frames * 2; i++) { float v = gain == 0 ? 0 : q[i] * gain; w[i] = v; peak = Math.Max(peak, Math.Abs(v)); }
            if (hush != null) peak = hush.Do(w, frames, peak);
            strip.Level = Math.Max(peak, strip.Level * 0.85f);
            Ring.Write(w, frames);
          }
          done += frames;
        }
        if (capture.ReleaseBuffer(n) < 0) return false;
      }
    }

    // One app's sound, and only its. Windows has had this since version 2004 of Windows 10.
    [DllImport("mmdevapi.dll", CharSet = CharSet.Unicode)] static extern int ActivateAudioInterfaceAsync(string path, ref Guid iid, ref CUEPROP how, ICueActivated done, out ICueActivation op);
    class Activated : ICueActivated, ICueAgile { public readonly ManualResetEvent Done = new ManualResetEvent(false); public void ActivateCompleted(ICueActivation op) { Done.Set(); } }
    static readonly int build = Build();
    static int Build() { int n; try { int.TryParse(Convert.ToString(Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion", "CurrentBuildNumber", "0")), out n); return n; } catch { return 0; } }
    static ICueClient Loopback(uint pid) {
      if (build < 19041) throw new Trouble("Sharing an app needs a newer Windows.");
      IntPtr p = Marshal.AllocHGlobal(12); var h = new Activated();
      try {
        Marshal.WriteInt32(p, 0, 1); Marshal.WriteInt32(p, 4, (int)pid); Marshal.WriteInt32(p, 8, 0); // that process, and the ones it started
        var how = new CUEPROP { vt = 65, size = 12, data = p }; Guid g = typeof(ICueClient).GUID; ICueActivation op;
        Say.Check(ActivateAudioInterfaceAsync("VAD\\Process_Loopback", ref g, ref how, h, out op));
        if (!h.Done.WaitOne(5000)) throw new Trouble("Windows took too long to answer.");
        int hr; object o; Say.Check(op.GetActivateResult(out hr, out o)); Say.Check(hr);
        return (ICueClient)o;
      } finally { Marshal.FreeHGlobal(p); }
    }
  }

  // ---------- what's plugged in ----------
  class Device { public string Id, Name, Label, Maker; }
  class Cable { public Device In, Out; } // Cue plays into In; the call listens to Out

  class Devices : ICueNotice {
    public static readonly ICueEnumerator All = (ICueEnumerator)new CueEnumerator();
    public List<Device> Outputs = new List<Device>(), Mics = new List<Device>(); public List<Cable> Cables = new List<Cable>();
    public bool Quiet; // the PC's own sound goes into a cable, where nobody hears it
    string output, mic; Action changed; Timer rest;
    // VB-CABLE and its A to D, Hi-Fi Cable, and Virtual Audio Cable. Not VoiceMeeter, which is a mixer of its own.
    static readonly Regex cable = new Regex(@"virtual (audio )?cable|hi-?fi cable|vb-audio.*cable", RegexOptions.IgnoreCase);
    public void Start(Action onChange) { changed = onChange; rest = new Timer(delegate { changed(); }); Read(); All.RegisterEndpointNotificationCallback(this); }
    static string Text(ICueProps p, string id, uint n) {
      var k = new CUEKEY { id = new Guid(id), n = n }; CUEPROP v;
      if (p.GetValue(ref k, out v) < 0 || v.vt != 31) return "";
      string s = Marshal.PtrToStringUni(v.p); Marshal.FreeCoTaskMem(v.p); return s ?? "";
    }
    static List<Device> List(int flow) {
      var all = new List<Device>(); ICueCollection c; uint n;
      if (All.EnumAudioEndpoints(flow, 1, out c) < 0 || c.GetCount(out n) < 0) return all;
      for (uint i = 0; i < n; i++) {
        ICueDevice d; ICueProps p; string id; if (c.Item(i, out d) < 0) continue;
        if (d.GetId(out id) >= 0 && d.OpenPropertyStore(0, out p) >= 0) {
          var x = new Device { Id = id, Name = Text(p, "a45c254e-df1c-4efd-8020-67d146a850e0", 14), Label = Text(p, "a45c254e-df1c-4efd-8020-67d146a850e0", 2), Maker = Text(p, "026e516e-b814-414b-83cd-856d6fef4822", 2) };
          if (x.Name == "") x.Name = "Unnamed"; all.Add(x); Marshal.ReleaseComObject(p);
        }
        Marshal.ReleaseComObject(d);
      }
      Marshal.ReleaseComObject(c);
      return all;
    }
    static string Usual(int flow, List<Device> from) {
      foreach (int role in new[] { 0, 2 }) { ICueDevice d; string id; if (All.GetDefaultAudioEndpoint(flow, role, out d) >= 0 && d.GetId(out id) >= 0 && from.Any(x => x.Id == id)) return id; }
      return null;
    }
    static bool IsCable(Device d) { return cable.IsMatch(d.Maker) || cable.IsMatch(d.Name); }
    // The two ends of each cable. They share a maker's name; where a maker has several, the same label too.
    public static List<Cable> Pair(List<Device> outs, List<Device> ins) {
      var all = new List<Cable>();
      foreach (var hear in ins.Where(IsCable)) {
        var ends = outs.Where(o => IsCable(o) && o.Maker == hear.Maker).ToList(); if (ends.Count == 0) continue;
        string want = Regex.Replace(hear.Label, "output", "Input", RegexOptions.IgnoreCase);
        all.Add(new Cable { Out = hear, In = ends.FirstOrDefault(o => string.Equals(o.Label, want, StringComparison.OrdinalIgnoreCase)) ?? ends[0] });
      }
      return all;
    }
    public void Read() {
      List<Device> outs = List(0), ins = List(1);
      Outputs = outs.Where(d => !IsCable(d)).ToList(); Mics = ins.Where(d => !IsCable(d)).ToList(); Cables = Pair(outs, ins);
      // A cable's installer often makes the cable the PC's own output. That isn't somewhere you'd hear anything.
      output = Usual(0, Outputs); mic = Usual(1, Mics);
      ICueDevice usual; string id; Quiet = All.GetDefaultAudioEndpoint(0, 0, out usual) >= 0 && usual.GetId(out id) >= 0 && outs.Any(o => o.Id == id && IsCable(o));
    }
    static Device Pick(string id, string or, List<Device> from) { return from.FirstOrDefault(d => d.Id == id) ?? from.FirstOrDefault(d => d.Id == or) ?? from.FirstOrDefault(); }
    public Device Output(string id) { return Pick(id, output, Outputs); }
    public Device Mic(string id) { return Pick(id, mic, Mics); }
    // One plug sends several of these at once.
    void Later() { rest.Change(150, Timeout.Infinite); }
    public void OnDeviceStateChanged(string id, uint s) { Later(); }
    public void OnDeviceAdded(string id) { Later(); }
    public void OnDeviceRemoved(string id) { Later(); }
    public void OnDefaultDeviceChanged(int f, int r, string id) { Later(); }
    public void OnPropertyValueChanged(string id, CUEKEY k) { }
  }

  // ---------- the apps with sound open ----------
  class SoundApp {
    public string Id, Name, Path; public List<uint> Pids = new List<uint>(); public bool Playing; public Dictionary<string, string> Inputs = new Dictionary<string, string>(); // what it's recording from
    public bool Hears(Cable c) { return c != null && Inputs.ContainsKey(c.Out.Id); }
    static readonly string[] calls = { "discord", "zoom", "teams", "slack", "skype", "telegram", "whatsapp", "vesktop" };
    public bool IsCall { get { return calls.Any(c => Id.Contains(c)); } }
    // Discord first, then by name. Who's playing is ignored, so rows never jump around.
    public static int Order(SoundApp a, SoundApp b) {
      bool x = a.Id.Contains("discord"), y = b.Id.Contains("discord"); if (x != y) return x ? -1 : 1;
      int n = string.Compare(a.Name, b.Name, StringComparison.CurrentCultureIgnoreCase); return n != 0 ? n : string.CompareOrdinal(a.Id, b.Id);
    }
  }
  static class Apps {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct ENTRY { public uint size, usage, pid; public IntPtr heap; public uint module, threads, parent; public int pri; public uint flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string exe; }
    [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint f, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr h, ref ENTRY e);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr h, ref ENTRY e);
    static readonly HashSet<string> system = new HashSet<string> { "explorer.exe", "svchost.exe", "audiodg.exe", "rundll32.exe", "systemsettings.exe", "shellexperiencehost.exe", "startmenuexperiencehost.exe", "searchhost.exe", "textinputhost.exe", "pane-cue.exe" };
    // Parts of an app that play its sound for it. The app is what started them.
    static readonly HashSet<string> parts = new HashSet<string> { "msedgewebview2.exe", "steamwebhelper.exe" };
    static readonly uint me = (uint)Process.GetCurrentProcess().Id;
    static string own;
    static Dictionary<uint, KeyValuePair<uint, string>> Tree() {
      var all = new Dictionary<uint, KeyValuePair<uint, string>>(); IntPtr h = CreateToolhelp32Snapshot(2, 0); if (h == new IntPtr(-1)) return all;
      var e = new ENTRY(); e.size = (uint)Marshal.SizeOf(typeof(ENTRY));
      for (bool ok = Process32FirstW(h, ref e); ok; ok = Process32NextW(h, ref e)) all[e.pid] = new KeyValuePair<uint, string>(e.parent, (e.exe ?? "").ToLowerInvariant());
      Win.CloseHandle(h); return all;
    }
    static Guid sessionsId = typeof(ICueSessions).GUID;
    static void Each(Device d, Action<uint, bool> found) {
      ICueDevice dev; object o; if (Devices.All.GetDevice(d.Id, out dev) < 0) return;
      try {
        if (dev.Activate(ref sessionsId, 23, IntPtr.Zero, out o) < 0) return;
        ICueSessionList e; int n; if (((ICueSessions)o).GetSessionEnumerator(out e) < 0) return;
        e.GetCount(out n);
        for (int i = 0; i < n; i++) {
          ICueSession s; uint pid; int state; if (e.GetSession(i, out s) < 0) continue;
          if (s.GetProcessId(out pid) >= 0 && pid != 0 && pid != me && s.GetState(out state) >= 0 && state != 2) found(pid, state == 1);
          Marshal.ReleaseComObject(s);
        }
        Marshal.ReleaseComObject(e); Marshal.ReleaseComObject(o);
      } finally { Marshal.ReleaseComObject(dev); }
    }
    public static List<SoundApp> Scan(List<Device> outputs, List<Device> inputs) {
      var tree = Tree(); var all = new Dictionary<string, SoundApp>();
      KeyValuePair<uint, string> at;
      if (own == null) own = tree.TryGetValue(me, out at) && tree.TryGetValue(at.Key, out at) ? at.Value : "";
      Func<uint, SoundApp> app = delegate(uint pid) {
        uint owner = pid; KeyValuePair<uint, string> p, up;
        for (int i = 0; i < 6 && tree.TryGetValue(owner, out p) && parts.Contains(p.Value) && tree.ContainsKey(p.Key); i++) owner = p.Key;
        if (!tree.TryGetValue(owner, out up) || up.Value == "" || system.Contains(up.Value) || (up.Value == own && own != "node.exe")) return null;
        SoundApp a; if (!all.TryGetValue(up.Value, out a)) { string path = Win.Exe(owner); all[up.Value] = a = new SoundApp { Id = up.Value, Path = path, Name = Win.AppName(path) ?? System.IO.Path.GetFileNameWithoutExtension(up.Value) }; }
        return a;
      };
      foreach (var d in outputs) Each(d, delegate(uint pid, bool on) { var a = app(pid); if (a == null) return; if (!a.Pids.Contains(pid)) a.Pids.Add(pid); a.Playing |= on; });
      foreach (var d in inputs) { var dev = d; Each(d, delegate(uint pid, bool on) { if (!on) return; var a = app(pid); if (a != null) a.Inputs[dev.Id] = dev.Name; }); }
      if (all.Count == 0) return new List<SoundApp>();

      // What has a window, and what it says: a game made with Java is "OpenJDK Platform binary" until you read it.
      var windows = new Dictionary<string, string>();
      Win.EnumWindows(delegate(IntPtr h, IntPtr l) { KeyValuePair<uint, string> p; if (Win.IsAppWindow(h) && tree.TryGetValue(Win.AppPid(h), out p) && !windows.ContainsKey(p.Value)) windows[p.Value] = Win.Title(h); return true; }, IntPtr.Zero);
      foreach (var a in all.Values) {
        string title; if ((a.Id == "javaw.exe" || a.Id == "java.exe") && windows.TryGetValue(a.Id, out title) && title.Length > 0) a.Name = title.Length > 40 ? title.Substring(0, 40).Trim() : title;
        // Windows listens to a process and everything it started, so one inside another would be heard twice.
        var had = new HashSet<uint>(a.Pids);
        a.Pids.RemoveAll(delegate(uint pid) { KeyValuePair<uint, string> p; uint x = pid; for (int i = 0; i < 12 && tree.TryGetValue(x, out p) && p.Key != x; i++) { x = p.Key; if (had.Contains(x)) return true; } return false; });
        a.Pids.Sort();
      }
      // Something in the background only matters while it makes a sound, or listens.
      var list = all.Values.Where(a => a.Playing || a.Inputs.Count > 0 || a.IsCall || windows.ContainsKey(a.Id)).ToList();
      list.Sort(SoundApp.Order);
      return list;
    }
  }

  // ---------- Alt+Shift+1 to 9, from any app ----------
  // Not Ctrl+Alt, as on a Mac: on many keyboards that's AltGr, which types { and @.
  static class NumberKeys {
    [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
    [DllImport("user32.dll")] static extern bool PostThreadMessageW(uint thread, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool PeekMessageW(out Hook.MSG m, IntPtr h, uint a, uint b, uint how);
    static uint thread; static bool has; public static int Got;
    public static void Set(bool on, Action<int> press, Action told) {
      if (on == has) return; has = on;
      if (thread == 0) {
        var ready = new ManualResetEvent(false);
        new Thread(delegate() {
          Hook.MSG m; PeekMessageW(out m, IntPtr.Zero, 0, 0, 0); thread = Win.GetCurrentThreadId(); ready.Set();
          while (Hook.GetMessageW(out m, IntPtr.Zero, 0, 0) > 0) {
            if (m.m == 0x312) press((int)m.w - 1);
            else if (m.m == 0x8001) { int n = 0; for (int i = 1; i <= 9; i++) if (m.w == IntPtr.Zero) UnregisterHotKey(IntPtr.Zero, i); else if (RegisterHotKey(IntPtr.Zero, i, 0x4005, (uint)('0' + i))) n++; Got = n; told(); } // Alt, Shift, once per press
          }
        }) { IsBackground = true }.Start();
        ready.WaitOne();
      }
      PostThreadMessageW(thread, 0x8001, new IntPtr(on ? 1 : 0), IntPtr.Zero);
    }
  }

  // ---------- opening and closing ----------
  class Target { public uint[] Pids; public Strip Strip; }
  class Plan { public Device Phones, Call, Mic; public bool PhonesRun, CallRuns; public Dictionary<string, Target> Apps = new Dictionary<string, Target>(); public bool Any { get { return PhonesRun || CallRuns || Mic != null || Apps.Count > 0; } } }
  class Report { public bool PhonesRun, CallRuns, MicLive; public string PhonesProblem, CallProblem, MicProblem; public HashSet<string> Live = new HashSet<string>(); public Dictionary<string, string> Failed = new Dictionary<string, string>(); }

  // Opens and closes devices until they match the latest plan. Unplugged headphones and a stalled microphone look the
  // same from here: what's open no longer matches, so it's opened again. Opening can take a second, and waking Bluetooth
  // headphones mustn't hold up what the call hears, so the headphones, the call and what goes in each have a thread.
  class Core {
    readonly Mixer phones, call; readonly Strip micStrip; readonly Hush hush; readonly Action<Report> said; readonly object gate = new object();
    readonly AutoResetEvent[] go = { new AutoResetEvent(false), new AutoResetEvent(false), new AutoResetEvent(false) };
    volatile Plan plan = new Plan(); Report report = new Report();
    public Core(Mixer p, Mixer c, Strip m, Hush h, Action<Report> f) {
      phones = p; call = c; micStrip = m; hush = h; said = f;
      Run(0, new Port(p).Match); Run(1, new Port(c).Match); Run(2, delegate(Plan x, bool check) { MatchIn(x, check); return null; });
    }
    void Run(int which, Func<Plan, bool, Port> match) {
      new Thread(delegate() {
        for (;;) {
          bool nudged = go[which].WaitOne(plan.Any ? 2000 : Timeout.Infinite); // every 2 s, a look for anything that stopped without saying so
          try {
            var port = match(plan, !nudged);
            if (port != null) Tell(delegate(Report r) { if (which == 0) { r.PhonesRun = port.Running; r.PhonesProblem = port.Problem; } else { r.CallRuns = port.Running; r.CallProblem = port.Problem; } });
          } catch (Exception e) { Console.Error.WriteLine("pane-cue: " + e); }
        }
      }) { IsBackground = true }.Start();
    }
    public void Apply(Plan p) { plan = p; foreach (var g in go) g.Set(); }
    public void Voices(Voice[] v) { phones.Voices(v); call.Voices(v); }
    void Tell(Action<Report> change) {
      Report next; lock (gate) { next = new Report { PhonesRun = report.PhonesRun, CallRuns = report.CallRuns, MicLive = report.MicLive, PhonesProblem = report.PhonesProblem, CallProblem = report.CallProblem, MicProblem = report.MicProblem, Live = report.Live, Failed = report.Failed }; change(next); report = next; }
      said(next);
    }

    class Port {
      readonly Mixer mixer; Output open; int last = -1; public string Problem; public bool Running { get { return open != null && open.Running; } }
      public Port(Mixer m) { mixer = m; }
      public Port Match(Plan p, bool check) {
        Device d = mixer.Side == Mixer.CALL ? p.Call : p.Phones; bool runs = mixer.Side == Mixer.CALL ? p.CallRuns : p.PhonesRun;
        if (open != null) {
          bool stale = d == null || open.Id != d.Id || open.Dead || (check && open.Running && open.Beats == last);
          last = open.Beats; if (stale) { open.Close(); open = null; }
        }
        Problem = null; if (d == null) return this;
        try {
          if (open == null) { open = new Output(d.Id, mixer); last = -1; }
          if (runs && !open.Running) { mixer.CatchUp(); last = -1; open.Start(); } else if (!runs) open.Halt();
        } catch (Exception e) { if (open != null) open.Close(); open = null; Problem = e is Trouble ? e.Message : "Windows couldn’t open it."; }
        return this;
      }
    }

    Input mic; int micLast; readonly Dictionary<string, Dictionary<uint, Input>> apps = new Dictionary<string, Dictionary<uint, Input>>();
    readonly Dictionary<string, KeyValuePair<string, DateTime>> failures = new Dictionary<string, KeyValuePair<string, DateTime>>();
    void MatchIn(Plan p, bool check) {
      if (mic != null) { bool stale = p.Mic == null || mic.Id != p.Mic.Id || mic.Dead || (check && mic.Beats == micLast); micLast = mic.Beats; if (stale) { call.Input("mic", null); mic.Close(); mic = null; micStrip.Level = 0; } }
      string problem = null;
      if (mic == null && p.Mic != null) try { mic = new Input(p.Mic.Id, micStrip, hush); micLast = -1; call.Input("mic", mic.Ring); } catch (Exception e) { problem = e is Trouble ? e.Message : "Windows couldn’t open it."; }
      Tell(delegate(Report r) { r.MicLive = mic != null; r.MicProblem = problem; });

      foreach (var id in apps.Keys.ToList()) {
        Target t; p.Apps.TryGetValue(id, out t);
        foreach (var pid in apps[id].Keys.ToList()) if (t == null || !t.Pids.Contains(pid) || apps[id][pid].Dead) { call.Input(id + ":" + pid, null); apps[id][pid].Close(); apps[id].Remove(pid); }
        if (apps[id].Count == 0) apps.Remove(id);
      }
      foreach (var id in failures.Keys.ToList()) if (!p.Apps.ContainsKey(id)) failures.Remove(id);
      foreach (var a in p.Apps) {
        KeyValuePair<string, DateTime> f; if (failures.TryGetValue(a.Key, out f) && DateTime.UtcNow < f.Value) continue;
        failures.Remove(a.Key);
        foreach (var pid in a.Value.Pids) {
          Dictionary<uint, Input> open; if (apps.TryGetValue(a.Key, out open) && open.ContainsKey(pid)) continue;
          try { var i = new Input(pid, a.Value.Strip); if (open == null) apps[a.Key] = open = new Dictionary<uint, Input>(); open[pid] = i; call.Input(a.Key + ":" + pid, i.Ring); }
          catch (Exception e) { failures[a.Key] = new KeyValuePair<string, DateTime>(e is Trouble ? e.Message : "Windows couldn’t open it.", DateTime.UtcNow.AddSeconds(10)); break; }
        }
      }
      var live = new HashSet<string>(apps.Keys); var failed = failures.Where(x => !live.Contains(x.Key)).ToDictionary(x => x.Key, x => x.Value.Key);
      Tell(delegate(Report r) { r.Live = live; r.Failed = failed; });
    }
  }

  // ---------- the board ----------
  class Choices {
    public double Phones, Call, Mic; public bool MicOn, Noise, Keys, AllApps; public string Output, Microphone; public HashSet<string> On, Off; public IDictionary<string, object> Volumes, Names; public Dictionary<string, float> Evens = new Dictionary<string, float>(); public HashSet<string> Unknown = new HashSet<string>(); public List<KeyValuePair<string, string>> Sounds = new List<KeyValuePair<string, string>>();
    static HashSet<string> Ids(object o) { return new HashSet<string>(((o as object[]) ?? new object[0]).Select(x => Convert.ToString(x))); }
    public Choices(IDictionary<string, object> c) {
      Phones = Json.N(c, "headphones", 1); Call = Json.N(c, "call", 1); Mic = Json.N(c, "mic", 1); MicOn = Json.N(c, "micOn") != 0; Noise = Json.N(c, "noise") != 0; Keys = Json.N(c, "keys") != 0; AllApps = Json.N(c, "allApps") != 0;
      Output = Json.S(c, "output"); Microphone = Json.S(c, "microphone"); On = Ids(Json.Get(c, "appsOn")); Off = Ids(Json.Get(c, "appsOff"));
      Volumes = Json.Get(c, "appVolumes") as IDictionary<string, object>; Names = Json.Get(c, "appNames") as IDictionary<string, object>;
      foreach (IDictionary<string, object> s in (Json.Get(c, "sounds") as object[]) ?? new object[0]) {
        string id = Json.S(s, "id"); Sounds.Add(new KeyValuePair<string, string>(id, Json.S(s, "path")));
        Evens[id] = (float)Math.Max(0, Math.Min(4, Json.N(s, "gain", 1))); if (Json.N(s, "measure") != 0) Unknown.Add(id);
      }
    }
    // A fader's place, 0 to 2, as what the samples are multiplied by. Ears hear ratios: halving the samples only sounds
    // a little quieter. Squared, halfway down sounds about half as loud and the top about twice.
    public static float Loud(double v) { v = Math.Max(0, Math.Min(2, v)); return (float)(v * v); }
  }

  // The whole board: what's playing, what goes into the call, and which devices are open for it. Everything here runs on
  // one thread; the others leave it things to do.
  class Board {
    class Item { public int V; public string Id; public Voice Voice; }
    readonly BlockingCollection<Action> todo = new BlockingCollection<Action>();
    readonly Devices devices = new Devices(); readonly Core core; readonly Hush hush = new Hush();
    readonly Strip phones = new Strip(), call = new Strip(), mic = new Strip(); readonly Dictionary<string, Strip> strips = new Dictionary<string, Strip>();
    readonly Dictionary<string, Clip> clips = new Dictionary<string, Clip>(); readonly HashSet<string> measured = new HashSet<string>(), weighed = new HashSet<string>();
    List<Item> playing = new List<Item>(); List<SoundApp> apps = new List<SoundApp>(); Report report = new Report(); Choices c;
    int last; bool watched, testing, scanning; DateTime restsAt = DateTime.MinValue, scanAt = DateTime.MinValue, tickAt = DateTime.MinValue, restCheck = DateTime.MaxValue; string lastState, lastTick, access = "granted";

    public Board() { core = new Core(new Mixer(Mixer.PHONES, phones), new Mixer(Mixer.CALL, call), mic, hush, delegate(Report r) { Do(delegate { report = r; State(); }); }); }
    public void Do(Action a) { todo.Add(a); }
    public void Run() {
      for (;;) {
        DateTime now = DateTime.UtcNow, next = DateTime.MaxValue; bool ticks = watched || playing.Count > 0;
        if (c != null && !scanning) next = scanAt;
        if (ticks && tickAt < next) next = tickAt;
        if (restCheck < next) next = restCheck;
        Action a = null; int wait = next == DateTime.MaxValue ? Timeout.Infinite : (int)Math.Max(0, Math.Min(60000, Math.Ceiling((next - now).TotalMilliseconds)));
        try {
          if (todo.TryTake(out a, wait)) a();
          now = DateTime.UtcNow;
          if (now >= restCheck) { restCheck = DateTime.MaxValue; Sync(); }
          if (ticks && now >= tickAt) { tickAt = now.AddMilliseconds(50); Tick(); }
          if (c != null && !scanning && now >= scanAt) Scan();
        } catch (Exception e) { Console.Error.WriteLine("pane-cue: " + e); }
      }
    }

    public void Hear(IDictionary<string, object> m) {
      int v = (int)Json.N(m, "v", -1); string id = Json.S(m, "id"); bool on = Json.N(m, "on") != 0;
      switch (Json.S(m, "op")) {
        case "config": Configure(new Choices(Json.Get(m, "config") as IDictionary<string, object>)); break;
        case "play": Play(id); break;
        case "stop": playing.RemoveAll(x => x.V == v); Changed(); break;
        case "stopAll": playing.RemoveAll(x => id == null || x.Id == id); Changed(); break;
        case "pause": foreach (var x in playing) if (x.V == v) x.Voice.Paused = on; SayPlaying(); break;
        case "seek": foreach (var x in playing) if (x.V == v) { int to = (int)(Math.Max(0, Math.Min(Json.N(m, "at"), x.Voice.Clip.Seconds)) * Mix.Rate); x.Voice.Move(to, 0); x.Voice.Move(to, 1); } SayPlaying(); break;
        case "watch": watched = on; lastTick = null; if (on) scanAt = DateTime.MinValue; break;
        case "test": testing = on; Allowed(); Sync(); break;
        case "refresh": Allowed(); Sync(); break;
        // For test/win-helpers.js: which number keys it holds, and one of them pressed.
        case "keys": if (Environment.GetEnvironmentVariable("PANE_DEBUG") != null) IO.Line(new Obj("ev", "keys", "got", NumberKeys.Got)); break;
        case "press": if (Environment.GetEnvironmentVariable("PANE_DEBUG") != null) Win.Send(Win.Key(0xA4, true), Win.Key(0xA0, true), Win.Key('0' + v, true), Win.Key('0' + v, false), Win.Key(0xA0, false), Win.Key(0xA4, false)); break;
      }
    }

    void Configure(Choices next) {
      bool first = c == null; c = next;
      phones.Gain = Choices.Loud(c.Phones); call.Gain = Choices.Loud(c.Call); mic.Gain = Choices.Loud(c.Mic); hush.On = c.Noise;
      foreach (var s in strips) s.Value.Gain = Choices.Loud(Json.N(c.Volumes, s.Key, 1));
      var ids = new HashSet<string>(c.Sounds.Select(s => s.Key));
      foreach (var id in clips.Keys.ToList()) if (!ids.Contains(id)) clips.Remove(id);
      if (playing.RemoveAll(x => !ids.Contains(x.Id)) > 0) Changed();
      Measure();
      if (first) { devices.Start(delegate { Do(delegate { devices.Read(); scanAt = DateTime.MinValue; Sync(); }); }); Allowed(); }
      NumberKeys.Set(c.Keys, delegate(int i) { Do(delegate { if (i < c.Sounds.Count) Play(c.Sounds[i].Key); }); }, delegate { });
      Sync();
    }
    void Measure() {
      var fresh = c.Sounds.Where(s => measured.Add(s.Key)).ToList(); var heavy = c.Sounds.Where(s => c.Unknown.Contains(s.Key) && weighed.Add(s.Key)).ToList(); if (fresh.Count == 0 && heavy.Count == 0) return;
      new Thread(delegate() {
        var l = new Obj(); foreach (var s in fresh) { double n = Clip.Length(s.Value); if (n > 0) l[s.Key] = Math.Round(n, 3); }
        if (fresh.Count > 0) IO.Line(new Obj("ev", "lengths", "lengths", l));
        foreach (var s in heavy) { var w = Loudness.Measure(s.Value); if (w != null) IO.Line(new Obj("ev", "loudness", "id", s.Key, "lufs", Math.Round(w.Lufs, 2), "peak", Math.Round(w.Peak, 3))); }
      }) { IsBackground = true, Priority = ThreadPriority.BelowNormal }.Start();
    }

    // ----- playing -----
    void Play(string id) {
      var s = c == null ? default(KeyValuePair<string, string>) : c.Sounds.FirstOrDefault(x => x.Key == id); if (s.Key == null) return;
      Clip clip; if (!clips.TryGetValue(id, out clip)) try { clip = new Clip(s.Value); } catch (Exception) { IO.Line(new Obj("ev", "failed", "id", id)); return; }
      if (clip.Seconds < 20) clips[id] = clip; // short ones stay in memory, to start at once next time
      playing.Add(new Item { V = ++last, Id = id, Voice = new Voice(clip, c.Evens[id]) });
      Changed();
    }
    void Changed() {
      core.Voices(playing.Select(x => x.Voice).ToArray());
      restsAt = DateTime.UtcNow.AddSeconds(30); restCheck = restsAt.AddMilliseconds(100); // awake a while, so the next pad starts at once
      Sync(); SayPlaying();
    }
    double At(Item x) { int n = Math.Max(report.PhonesRun ? x.Voice.At(0) : 0, report.CallRuns ? x.Voice.At(1) : 0); return Math.Round((report.PhonesRun || report.CallRuns ? n : x.Voice.At(0)) / (double)Mix.Rate, 2); }
    void SayPlaying() { IO.Line(new Obj("ev", "playing", "list", playing.Select(x => new Obj("v", x.V, "id", x.Id, "at", At(x), "length", Math.Round(x.Voice.Clip.Seconds, 3), "paused", x.Voice.Paused)).ToArray())); }
    static double Level(Strip s) { double l = Math.Sqrt(Math.Min(s.Level, 1)); return l < 0.04 ? 0 : Math.Round(l * 50) / 50; } // quiet sounds get more of the meter
    void Tick() {
      // A sound is over once it has ended everywhere it's heard.
      bool p = devices.Output(c == null ? null : c.Output) != null && report.PhonesProblem == null, q = Heard && report.CallProblem == null;
      if ((p || q) && playing.RemoveAll(x => (!p || x.Voice.Ended(0)) && (!q || x.Voice.Ended(1))) > 0) Changed();
      if (!watched) return;
      var at = new Obj(); foreach (var x in playing) at[x.V.ToString()] = At(x);
      var each = new Obj(); foreach (var s in strips) if (report.Live.Contains(s.Key)) each[s.Key] = Level(s.Value);
      string t = Json.Str(new Obj("ev", "tick", "at", at, "levels", new Obj("headphones", Level(phones), "call", Level(call), "mic", Level(mic), "apps", each)));
      if (t != lastTick) { lastTick = t; IO.Line(t); }
    }

    // ----- the call -----
    Cable Now { get { return devices.Cables.FirstOrDefault(x => apps.Any(a => a.Hears(x))) ?? devices.Cables.FirstOrDefault(); } }
    // Something is listening to the cable. Until then nothing that goes into a call is opened: the microphone stays off,
    // and Bluetooth headphones keep their good sound.
    bool Heard { get { var x = Now; return x != null && apps.Any(a => a.Hears(x)); } }
    static bool No(RegistryKey root, string end) { try { using (var k = root.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone" + end)) return k != null && Convert.ToString(k.GetValue("Value")) == "Deny"; } catch { return false; } }
    void Allowed() { access = No(Registry.LocalMachine, "") || No(Registry.CurrentUser, "") || No(Registry.CurrentUser, @"\NonPackaged") ? "denied" : "granted"; }
    void Scan() {
      scanning = true; bool busy = watched || Heard; var outs = devices.Outputs.Concat(devices.Cables.Select(x => x.In)).ToList(); var ins = devices.Mics.Concat(devices.Cables.Select(x => x.Out)).ToList();
      ThreadPool.QueueUserWorkItem(delegate {
        List<SoundApp> found = null; try { found = Apps.Scan(outs, ins); } catch (Exception e) { Console.Error.WriteLine("pane-cue: " + e); }
        Do(delegate { scanning = false; scanAt = DateTime.UtcNow.AddSeconds(busy ? 1.5 : 3); if (found != null) { apps = found; Allowed(); Sync(); } });
      });
    }
    // Every app that's open, and any that's on but closed, so it can still be turned off.
    List<SoundApp> Rows() {
      var l = apps.ToList(); if (c != null) foreach (var id in c.On) if (!apps.Any(a => a.Id == id)) l.Add(new SoundApp { Id = id, Name = Json.S(c.Names, id, id) });
      l.Sort(SoundApp.Order); return l;
    }
    // "All apps" leaves out the call that's listening, or everyone in it would hear themselves. It can still be turned on by hand.
    bool IsOn(SoundApp a) { return c.On.Contains(a.Id) || (c.AllApps && !c.Off.Contains(a.Id) && !a.Hears(Now)); }
    string StateOf(SoundApp a) {
      if (!IsOn(a)) return c.AllApps && a.Hears(Now) && !c.Off.Contains(a.Id) ? "held" : "off";
      if (report.Live.Contains(a.Id)) return "live";
      if (report.Failed.ContainsKey(a.Id)) return "failed";
      return a.Pids.Count == 0 || !Heard || (!c.On.Contains(a.Id) && !a.Playing) ? "waiting" : "connecting";
    }
    void Sync() {
      if (c == null) return;
      bool heard = Heard; var x = Now;
      var p = new Plan { Phones = devices.Output(c.Output), PhonesRun = playing.Count > 0 || restsAt > DateTime.UtcNow, Call = x == null ? null : x.In, CallRuns = heard };
      if (((heard && c.MicOn) || testing) && access == "granted") p.Mic = devices.Mic(c.Microphone);
      if (heard) foreach (var a in Rows()) {
        // With everything on, a quiet app waits until it first makes a sound.
        if (!IsOn(a) || a.Pids.Count == 0 || !(c.On.Contains(a.Id) || a.Playing || report.Live.Contains(a.Id))) continue;
        Strip s; if (!strips.TryGetValue(a.Id, out s)) strips[a.Id] = s = new Strip { Gain = Choices.Loud(Json.N(c.Volumes, a.Id, 1)) };
        p.Apps[a.Id] = new Target { Pids = a.Pids.ToArray(), Strip = s };
      }
      core.Apply(p); State();
    }
    static Obj Shown(Device d) { return d == null ? null : new Obj("uid", d.Id, "name", d.Name); }
    Obj Call(Cable x) {
      if (x == null) return new Obj("state", "none");
      var a = apps.FirstOrDefault(y => y.Hears(x)); if (a != null) return new Obj("state", "connected", "app", a.Name);
      a = apps.FirstOrDefault(y => y.IsCall && y.Inputs.Count > 0); if (a != null) return new Obj("state", "wrong", "app", a.Name, "device", a.Inputs.Values.First());
      return new Obj("state", "ready");
    }
    void State() {
      if (c == null) return; var x = Now; string problem;
      string s = Json.Str(new Obj("ev", "state", "outputs", devices.Outputs.Select(Shown).ToArray(), "microphones", devices.Mics.Select(Shown).ToArray(), "output", Shown(devices.Output(c.Output)), "microphone", Shown(devices.Mic(c.Microphone)),
        "cable", x == null ? null : new Obj("name", x.Out.Label != "" ? x.Out.Label : x.Out.Name, "ours", false, "quiet", devices.Quiet), "hasOurs", false, "call", Call(x),
        "apps", Rows().Select(a => new Obj("id", a.Id, "name", a.Name, "path", a.Path, "state", StateOf(a), "problem", report.Failed.TryGetValue(a.Id, out problem) ? problem : null, "open", a.Pids.Count > 0, "playing", a.Playing, "hears", a.Hears(x))).ToArray(),
        "micAccess", access, "appAccess", "granted", "micLive", report.MicLive, "micProblem", report.MicProblem, "outputProblem", report.PhonesProblem, "callProblem", report.CallProblem, "oldBoard", false));
      if (s != lastState) { lastState = s; IO.Line(s); }
    }
  }

  static unsafe class PaneCue {
    static int Main(string[] a) {
      System.Runtime.GCSettings.LatencyMode = System.Runtime.GCLatencyMode.SustainedLowLatency;
      if (a.Length > 1) { try { IO.Line(a[0] == "decode" ? Decode(a[1]) : a[0] == "mix" ? Mixed(a[1]) : a[0] == "hear" ? Heard(uint.Parse(a[1])) : a[0] == "pair" ? Pairs(a[1]) : new Obj("error", "what?")); } catch (Exception e) { IO.Line(new Obj("error", e.Message)); } return 0; }
      var board = new Board();
      new Thread(delegate() {
        var from = IO.In(); string line;
        while ((line = from.ReadLine()) != null) { var m = Json.Parse(line); if (m != null) board.Do(delegate { board.Hear(m); }); }
        Environment.Exit(0);
      }) { IsBackground = true }.Start();
      board.Run();
      return 0;
    }

    // ----- for the tests -----
    static Clip Whole(string f) { var c = new Clip(f); while (!c.Done) Thread.Sleep(5); return c; }
    // How strong one tone is in it, 0 to 1.
    static double Tone(float[] s, double hz) { double x = 0, y = 0; int n = s.Length / 2; for (int i = 0; i < n; i++) { double w = 2 * Math.PI * hz * i / Mix.Rate; x += s[i * 2] * Math.Cos(w); y += s[i * 2] * Math.Sin(w); } return Math.Round(2 * Math.Sqrt(x * x + y * y) / Math.Max(1, n), 4); }
    static Obj Decode(string f) {
      var c = Whole(f); var s = new float[c.Ready * 2]; fixed (float* p = s) if (c.Ready > 0) c.Add(p, 0, c.Ready, 1, 1);
      var w = Loudness.Measure(f);
      return new Obj("lufs", w == null ? 0 : Math.Round(w.Lufs, 2), "said", Math.Round(Clip.Length(f), 3), "seconds", Math.Round(c.Seconds, 3), "a440", Tone(s, 440), "a660", Tone(s, 660), "peak", s.Length == 0 ? 0 : Math.Round(s.Max(v => Math.Abs(v)), 4));
    }
    static Obj Mixed(string f) {
      var strip = new Strip { Gain = 0.5f }; var m = new Mixer(Mixer.CALL, strip); var ring = new Ring(); var v = new Voice(Whole(f)); m.Voices(new[] { v }); m.Input("mic", ring);
      var all = new float[48000 * 2]; var tone = new float[960]; int t = 0, over = 0;
      fixed (float* p = all) fixed (float* q = tone) for (int i = 0; i < 100; i++) {
        for (int k = 0; k < 480; k++, t++) q[k * 2] = q[k * 2 + 1] = (float)(0.2 * Math.Sin(2 * Math.PI * 660 * t / Mix.Rate));
        ring.Write(q, 480); m.Render(p + i * 960, 480);
      }
      double a = Tone(all, 440), b = Tone(all, 660), at = v.At(1) / (double)Mix.Rate;
      v.Paused = true; fixed (float* p = all) { m.Render(p, 480); int was = v.At(1); m.Render(p, 480); m.Input("mic", null); m.Render(p, 480); bool held = v.At(1) == was; double quiet = all.Take(960).Max(x => Math.Abs(x));
        v.Paused = false; strip.Gain = 2; m.Input("mic", null); v.Move(0, 1); m.Voices(Enumerable.Range(0, 6).Select(x => new Voice(v.Clip)).ToArray()); for (int i = 0; i < 20; i++) { m.Render(p, 480); for (int k = 0; k < 960; k++) if (Math.Abs(p[k]) > 1) over++; }
        return new Obj("pads", a, "mic", b, "at", at, "held", held, "quiet", quiet, "over", over, "faders", new[] { 0, 0.5, 1, 2, 9 }.Select(x => (double)Choices.Loud(x)).ToArray()); }
    }
    static Obj Heard(uint pid) { var s = new Strip(); var i = new Input(pid, s); float most = 0; for (int k = 0; k < 40; k++) { Thread.Sleep(25); most = Math.Max(most, s.Level); } var o = new Obj("beats", i.Beats, "peak", Math.Round(most, 3), "dead", i.Dead); i.Close(); return o; }
    // Pairs a made-up list of devices: [outs, ins], each [label, maker].
    static Obj Pairs(string json) {
      var l = Json.List(json).Select(x => ((object[])x).Select(y => { var d = (object[])y; return new Device { Id = Convert.ToString(d[0]), Label = Convert.ToString(d[0]), Maker = Convert.ToString(d[1]), Name = d[0] + " (" + d[1] + ")" }; }).ToList()).ToList();
      return new Obj("cables", Devices.Pair(l[0], l[1]).Select(x => new[] { x.In.Label, x.Out.Name }).ToArray());
    }
  }
}
