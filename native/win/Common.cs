// What Pane's Windows helpers share: JSON lines in and out, and the Windows calls more than one of them makes.
// The helpers are built by scripts/native.js with the C# compiler that comes with Windows, so this is C# 5.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

namespace PaneApp {
  // Ordered, so what's printed reads the way it was written.
  class Obj : Dictionary<string, object> {
    public Obj(params object[] kv) { for (int i = 0; i + 1 < kv.Length; i += 2) this[(string)kv[i]] = kv[i + 1]; }
  }

  static class Json {
    static JavaScriptSerializer Make() { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 }; }
    public static string Str(object o) { return Make().Serialize(o); }
    public static IDictionary<string, object> Parse(string s) { return Make().DeserializeObject(s) as IDictionary<string, object>; }
    public static object[] List(string s) { return Make().DeserializeObject(s) as object[]; }
    public static object Get(IDictionary<string, object> d, string k) { object v; return d != null && d.TryGetValue(k, out v) ? v : null; }
    public static string S(IDictionary<string, object> d, string k, string or = null) { object v = Get(d, k); return v == null ? or : Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture); }
    public static double N(IDictionary<string, object> d, string k, double or = 0) {
      object v = Get(d, k);
      if (v == null) return or;
      if (v is bool) return (bool)v ? 1 : 0;
      try { return Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture); } catch { return or; }
    }
    public static bool B(IDictionary<string, object> d, string k, bool or = false) { object v = Get(d, k); return v is bool ? (bool)v : v == null ? or : N(d, k) != 0; }
    public static object[] A(IDictionary<string, object> d, string k) { object v = Get(d, k); return v as object[] ?? new object[0]; }
  }

  static class IO {
    static readonly object gate = new object();
    static StreamWriter w;
    public static void Line(string s) {
      lock (gate) {
        if (w == null) w = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = false, NewLine = "\n" };
        // Pane has gone: there's nobody to answer.
        try { w.WriteLine(s); w.Flush(); } catch { Environment.Exit(0); }
      }
    }
    public static void Line(object o) { Line(Json.Str(o)); }
    public static TextReader In() { return new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)); }
  }

  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x, y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; public int W { get { return r - l; } } public int H { get { return b - t; } } }

  static class Win {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int how);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int how);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr(IntPtr h, int i, IntPtr v);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
    [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowExW(IntPtr p, IntPtr after, string cls, string name);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT v, int n);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr h, uint f, StringBuilder s, ref uint n);

    public const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
    public const long WS_EX_TOOLWINDOW = 0x80, WS_EX_APPWINDOW = 0x40000, WS_EX_TRANSPARENT = 0x20, WS_EX_NOACTIVATE = 0x08000000;
    // Answers in real pixels on every screen, whatever each one's scaling is. Electron turns them into its own.
    public static void RealPixels() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { } }
    public static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowTextW(h, s, 512); return s.ToString(); }
    public static string Class(IntPtr h) { var s = new StringBuilder(256); GetClassNameW(h, s, 256); return s.ToString(); }
    public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
    public static long Ex(IntPtr h) { return GetWindowLongPtr(h, GWL_EXSTYLE).ToInt64(); }
    public static bool Cloaked(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; } // on another desktop, or a sleeping Store app
    // The part of a window you see: GetWindowRect counts its invisible resize border too.
    public static RECT Frame(IntPtr h) { RECT r; if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) GetWindowRect(h, out r); return r; }
    public static string Exe(uint pid) {
      IntPtr p = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
      if (p == IntPtr.Zero) return null;
      try { var s = new StringBuilder(1024); uint n = 1024; return QueryFullProcessImageNameW(p, 0, s, ref n) ? s.ToString() : null; } finally { CloseHandle(p); }
    }
    // A Store app's window belongs to ApplicationFrameHost; the app itself is a window inside it.
    public static uint AppPid(IntPtr h) {
      uint pid = Pid(h);
      if (Class(h) != "ApplicationFrameWindow") return pid;
      uint real = 0;
      EnumChildWindows(h, delegate(IntPtr c, IntPtr l) { uint q = Pid(c); if (q != pid && Class(c) == "Windows.UI.Core.CoreWindow") { real = q; return false; } return true; }, IntPtr.Zero);
      return real != 0 ? real : pid;
    }
    // A window you'd find on the taskbar.
    public static bool IsAppWindow(IntPtr h) {
      if (!IsWindowVisible(h) || h == GetShellWindow() || Cloaked(h)) return false;
      long ex = Ex(h);
      if ((ex & WS_EX_APPWINDOW) == 0 && ((ex & WS_EX_TOOLWINDOW) != 0 || GetWindow(h, 4) != IntPtr.Zero)) return false; // 4: its owner
      return Title(h).Length > 0;
    }
    static readonly Dictionary<string, string> names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    public static string AppName(string exe) {
      if (string.IsNullOrEmpty(exe)) return null;
      lock (names) { string had; if (names.TryGetValue(exe, out had)) return had; }
      string n = null;
      try { var v = FileVersionInfo.GetVersionInfo(exe); n = !string.IsNullOrWhiteSpace(v.FileDescription) ? v.FileDescription.Trim() : v.ProductName; } catch { }
      if (string.IsNullOrWhiteSpace(n)) n = Path.GetFileNameWithoutExtension(exe);
      if (n.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) n = n.Substring(0, n.Length - 4);
      lock (names) names[exe] = n;
      return n;
    }

    // ---------- pressing keys and buttons ----------
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MOUSEINPUT mi; [FieldOffset(8)] public KEYBDINPUT ki; }
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] a, int size);
    [DllImport("user32.dll")] static extern uint MapVirtualKeyW(uint code, uint type);
    public static readonly IntPtr OURS = new IntPtr(0x50414E45); // "PANE": marks what Pane pressed itself
    public static readonly int INPUT_SIZE = Marshal.SizeOf(typeof(INPUT));
    static bool Extended(int vk) {
      return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0xA3 || vk == 0xA5 || vk == 0x6F || vk == 0x90 || (vk >= 0xA6 && vk <= 0xB7);
    }
    public static INPUT Key(int vk, bool down) {
      var i = new INPUT { type = 1 };
      i.ki = new KEYBDINPUT { wVk = (ushort)vk, wScan = (ushort)MapVirtualKeyW((uint)vk, 0), dwFlags = (down ? 0u : 2u) | (Extended(vk) ? 1u : 0u), dwExtraInfo = OURS };
      return i;
    }
    public static INPUT Mouse(uint flags, uint data) { var i = new INPUT { type = 0 }; i.mi = new MOUSEINPUT { dwFlags = flags, mouseData = data, dwExtraInfo = OURS }; return i; }
    public static void Send(params INPUT[] a) { SendInput((uint)a.Length, a, INPUT_SIZE); }
    // Letting go of Alt or the Windows key on its own opens a menu or Start. A key that does nothing, pressed
    // while it's held, makes Windows see a key combination instead.
    public static void Mask() { Send(Key(0xE8, true), Key(0xE8, false)); }

    // Windows only lets the app in front hand the front over, or one that was just used. Try the plain way,
    // then as part of the front app's own input, then after a key that does nothing.
    public static bool Activate(IntPtr h) {
      if (!IsWindow(h)) return false;
      if (IsIconic(h)) ShowWindowAsync(h, 9);
      for (int i = 0; i < 3; i++) {
        if (GetForegroundWindow() == h) return true;
        if (i == 0) SetForegroundWindow(h);
        else {
          uint dummy, front = GetWindowThreadProcessId(GetForegroundWindow(), out dummy), me = GetCurrentThreadId();
          bool on = front != 0 && front != me && AttachThreadInput(me, front, true);
          if (i == 2) Mask();
          BringWindowToTop(h); SetForegroundWindow(h);
          if (on) AttachThreadInput(me, front, false);
        }
        System.Threading.Thread.Sleep(15);
      }
      return GetForegroundWindow() == h;
    }
  }

  // Sleeps to the millisecond. Thread.Sleep rounds up to about 16 ms unless the whole PC's clock is sped up.
  class Sleeper {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWaitableTimerExW(IntPtr a, string n, uint f, uint access);
    [DllImport("kernel32.dll")] static extern bool SetWaitableTimer(IntPtr t, ref long due, int period, IntPtr f, IntPtr a, bool resume);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
    readonly IntPtr t = CreateWaitableTimerExW(IntPtr.Zero, null, 2, 0x1F0003); // 2: high resolution
    public void Ms(double ms) {
      if (ms <= 0) return;
      long due = -(long)(ms * 10000);
      if (t == IntPtr.Zero || !SetWaitableTimer(t, ref due, 0, IntPtr.Zero, IntPtr.Zero, false)) System.Threading.Thread.Sleep((int)Math.Ceiling(ms));
      else WaitForSingleObject(t, (uint)ms + 1000);
    }
  }

  // Watching keys and clicks before any app gets them.
  static class Hook {
    public delegate IntPtr Proc(int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr SetWindowsHookExW(int id, Proc f, IntPtr mod, uint thread);
    [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr GetModuleHandleW(string n);
    [StructLayout(LayoutKind.Sequential)] public struct KEY { public uint vk, scan, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSE { public POINT at; public uint data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public POINT p; }
    [DllImport("user32.dll")] public static extern int GetMessageW(out MSG m, IntPtr h, uint a, uint b);
    [DllImport("user32.dll")] public static extern IntPtr DispatchMessageW(ref MSG m);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
    public static IntPtr Keys(Proc f) { return SetWindowsHookExW(13, f, GetModuleHandleW(null), 0); }
    public static IntPtr Mice(Proc f) { return SetWindowsHookExW(14, f, GetModuleHandleW(null), 0); }
    public static void Pump() { MSG m; while (GetMessageW(out m, IntPtr.Zero, 0, 0) > 0) DispatchMessageW(ref m); }
    public static bool Swapped { get { return GetSystemMetrics(23) != 0; } } // a left-handed mouse
  }

  // ---------- sound: each app's own volume, and the PC's ----------
  static class Audio {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
      [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection list);
      [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice dev);
    }
    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection { [PreserveSig] int GetCount(out uint n); [PreserveSig] int Item(uint i, out IMMDevice d); }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice { [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume {
      int RegisterControlChangeNotify(IntPtr p); int UnregisterControlChangeNotify(IntPtr p); int GetChannelCount(out uint n);
      int SetMasterVolumeLevel(float db, ref Guid ctx); int SetMasterVolumeLevelScalar(float v, ref Guid ctx);
      int GetMasterVolumeLevel(out float db); int GetMasterVolumeLevelScalar(out float v);
      int SetChannelVolumeLevel(uint c, float v, ref Guid ctx); int SetChannelVolumeLevelScalar(uint c, float v, ref Guid ctx);
      int GetChannelVolumeLevel(uint c, out float v); int GetChannelVolumeLevelScalar(uint c, out float v);
      int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid ctx); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m);
    }
    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2 {
      int GetAudioSessionControl(IntPtr g, uint f, out IntPtr c); int GetSimpleAudioVolume(IntPtr g, uint f, out IntPtr v);
      [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e);
    }
    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, out IAudioSessionControl2 s); }
    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2 {
      [PreserveSig] int GetState(out int s); int GetDisplayName(out IntPtr s); int SetDisplayName(IntPtr s, IntPtr g); int GetIconPath(out IntPtr s); int SetIconPath(IntPtr s, IntPtr g);
      int GetGroupingParam(out Guid g); int SetGroupingParam(ref Guid g, IntPtr c); int RegisterAudioSessionNotification(IntPtr p); int UnregisterAudioSessionNotification(IntPtr p);
      int GetSessionIdentifier(out IntPtr s); int GetSessionInstanceIdentifier(out IntPtr s); [PreserveSig] int GetProcessId(out uint pid);
    }
    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISimpleAudioVolume { int SetMasterVolume(float v, ref Guid ctx); int GetMasterVolume(out float v); int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid ctx); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m); }
    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float p); }

    static Guid none = Guid.Empty;
    static object Open(IMMDevice d, Type t) { object o; Guid g = t.GUID; return d.Activate(ref g, 23, IntPtr.Zero, out o) == 0 ? o : null; }
    static IMMDevice Default() { IMMDevice d; return ((IMMDeviceEnumerator)new MMDeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out d) == 0 ? d : null; }
    static IEnumerable<IMMDevice> Outputs() {
      IMMDeviceCollection list; uint n = 0;
      if (((IMMDeviceEnumerator)new MMDeviceEnumerator()).EnumAudioEndpoints(0, 1, out list) == 0) list.GetCount(out n); else yield break;
      for (uint i = 0; i < n; i++) { IMMDevice d; if (list.Item(i, out d) == 0) yield return d; }
    }
    // The PC's own volume, 0 to 100, or -1 with no sound output.
    public static int Master() { try { var v = (IAudioEndpointVolume)Open(Default(), typeof(IAudioEndpointVolume)); float f; v.GetMasterVolumeLevelScalar(out f); return (int)Math.Round(f * 100); } catch { return -1; } }
    public static bool SetMaster(double pct) { try { var v = (IAudioEndpointVolume)Open(Default(), typeof(IAudioEndpointVolume)); v.SetMasterVolumeLevelScalar((float)Clamp(pct / 100), ref none); if (pct > 0) v.SetMute(false, ref none); return true; } catch { return false; } }
    static double Clamp(double v) { return Math.Max(0, Math.Min(1, v)); }

    public class Session { public uint Pid; public bool Playing; public float Volume, Peak; internal ISimpleAudioVolume v; public void Set(double x) { v.SetMasterVolume((float)Clamp(x), ref none); } }
    // Every app with a sound channel open, on every output.
    public static List<Session> Sessions() {
      var all = new List<Session>();
      try {
        foreach (var d in Outputs()) {
          var m = Open(d, typeof(IAudioSessionManager2)) as IAudioSessionManager2;
          IAudioSessionEnumerator e; int n;
          if (m == null || m.GetSessionEnumerator(out e) != 0 || e.GetCount(out n) != 0) continue;
          for (int i = 0; i < n; i++) {
            IAudioSessionControl2 c; uint pid; int state;
            if (e.GetSession(i, out c) != 0 || c.GetProcessId(out pid) < 0 || pid == 0) continue;
            c.GetState(out state);
            var s = new Session { Pid = pid, Playing = state == 1, v = (ISimpleAudioVolume)c };
            s.v.GetMasterVolume(out s.Volume);
            try { ((IAudioMeterInformation)c).GetPeakValue(out s.Peak); } catch { }
            all.Add(s);
          }
        }
      } catch { }
      return all;
    }
  }
}
