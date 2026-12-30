// pane-pointer on Windows: Pointer's helper (tools/mouse/). The same words in and out as native/pane-pointer.m.
//
//   watch     Streams "x y buttons flags cursor" (x and y in real pixels). "hide" on stdin swaps Windows' own
//             pointers for empty ones, "show" brings them back. An app that draws a pointer of its own keeps it, and
//             flag 2 tells Pane to leave that one alone, just as when an app has hidden the pointer.
//   get, set  Windows' mouse settings: speed, linear (no "Enhance pointer precision"), scroll (lines a notch),
//             dbl, size. track, natural and jump have no setting an app may change, and say so (can: false).
//   guard     Waits for the process it's given to end, then brings the pointers back.
//
// It can't leave you without a pointer: Pane repeats "hide" about once a second and the pointers come back when it
// stops, and a second copy of this program (guard) brings them back should this one be killed.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32;

namespace PaneApp {
  static class Pointer {
    [StructLayout(LayoutKind.Sequential)] struct CURSORINFO { public int cb, flags; public IntPtr cursor; public POINT at; }
    [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CURSORINFO i);
    [DllImport("user32.dll", EntryPoint = "LoadCursorW")] static extern IntPtr LoadCursor(IntPtr m, IntPtr id);
    [DllImport("user32.dll")] static extern IntPtr CreateCursor(IntPtr m, int hx, int hy, int w, int h, byte[] and, byte[] xor);
    [DllImport("user32.dll")] static extern IntPtr CopyIcon(IntPtr c);
    [DllImport("user32.dll")] static extern bool SetSystemCursor(IntPtr c, uint id);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool Spi(uint a, uint p, IntPtr v, uint f);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool SpiInt(uint a, uint p, ref int v, uint f);
    [DllImport("user32.dll", EntryPoint = "SystemParametersInfoW")] static extern bool SpiArr(uint a, uint p, int[] v, uint f);
    [DllImport("user32.dll")] static extern uint GetDoubleClickTime();

    static readonly uint[] IDS = { 32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651 };
    static readonly string[] NAMES = { "arrow", "text", "other", "other", "other", "resize-nwse", "resize-nesw", "resize-ew", "resize-ns", "grab", "no", "hand", "arrow", "other" };
    static readonly Dictionary<IntPtr, string> known = new Dictionary<IntPtr, string>();
    static bool blank;
    static void Blank() {
      var and = new byte[128]; for (int i = 0; i < 128; i++) and[i] = 255;
      IntPtr none = CreateCursor(IntPtr.Zero, 0, 0, 32, 32, and, new byte[128]);
      foreach (uint id in IDS) SetSystemCursor(CopyIcon(none), id); // each one is Windows' to keep
      blank = true;
    }
    static void Back() { Spi(0x57, 0, IntPtr.Zero, 0); blank = false; } // SPI_SETCURSORS: the ones you chose in Settings
    static void Hide() {
      if (guard == null || guard.HasExited) try { guard = Process.Start(new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName, "guard " + Process.GetCurrentProcess().Id) { UseShellExecute = false, CreateNoWindow = true }); } catch { }
      Blank();
    }
    static Process guard;

    static int Watch() {
      foreach (uint id in IDS) { IntPtr c = LoadCursor(IntPtr.Zero, new IntPtr(id)); if (!known.ContainsKey(c)) known[c] = NAMES[Array.IndexOf(IDS, id)]; }
      var clock = Stopwatch.StartNew();
      double heard = 0, movedAt = 0; int repeats = 0; bool quit = false;
      object gate = new object();
      var reader = new Thread(delegate() {
        var input = IO.In(); string line;
        while ((line = input.ReadLine()) != null) lock (gate) {
          heard = clock.Elapsed.TotalSeconds;
          if (line == "hide") { if (!blank) { repeats = 0; Hide(); } else if (++repeats % 15 == 0) Blank(); } // again now and then: a new theme brings its own
          else if (line == "show" && blank) Back();
        }
        quit = true;
      });
      reader.IsBackground = true; reader.Start();
      var nap = new Sleeper();
      int lx = int.MinValue, ly = 0, lb = -1, lf = -1; string lc = "";
      while (!quit) {
        double now = clock.Elapsed.TotalSeconds;
        lock (gate) if (blank && now - heard > 4) Back(); // Pane has stopped repeating itself: it's stuck
        var i = new CURSORINFO { cb = Marshal.SizeOf(typeof(CURSORINFO)) };
        POINT p;
        if (!GetCursorInfo(ref i) || !Win.GetCursorPos(out p)) { nap.Ms(50); continue; } // the lock screen, or an admin prompt
        int left = Win.GetAsyncKeyState(1) < 0 ? 1 : 0, right = Win.GetAsyncKeyState(2) < 0 ? 1 : 0;
        if (Hook.Swapped) { int t = left; left = right; right = t; }
        int b = left | right << 1 | (Win.GetAsyncKeyState(4) < 0 ? 4 : 0);
        string c; bool ours = known.TryGetValue(i.cursor, out c);
        if (!ours) c = "other";
        int f = i.flags != 1 || !ours ? 2 : 0;
        bool moved = p.x != lx || p.y != ly;
        if (moved || b != 0) movedAt = now;
        if (moved || b != lb || f != lf || c != lc) { IO.Line(p.x + " " + p.y + " " + b + " " + f + " " + c); lx = p.x; ly = p.y; lb = b; lf = f; lc = c; }
        nap.Ms(now - movedAt < 1 ? 4 : 12);
      }
      if (blank) Back();
      return 0;
    }

    // ---------- settings ----------
    class Setting { public double Usual, Low, High; public Func<double> Get; public Action<double> Set; }
    static readonly Dictionary<string, Setting> SETTINGS = new Dictionary<string, Setting> {
      { "speed", new Setting { Usual = 10, Low = 1, High = 20, Get = delegate { int v = 10; SpiInt(0x70, 0, ref v, 0); return v; }, Set = delegate(double v) { Spi(0x71, 0, new IntPtr((int)Math.Round(v)), 3); } } },
      { "track", null },
      { "scroll", new Setting { Usual = 3, Low = 1, High = 20, Get = delegate { int v = 3; SpiInt(0x68, 0, ref v, 0); return v < 0 ? 20 : v; }, Set = delegate(double v) { Spi(0x69, (uint)Math.Round(v), IntPtr.Zero, 3); } } },
      { "linear", new Setting { Usual = 0, Low = 0, High = 1, Get = delegate { var m = new int[3]; SpiArr(3, 0, m, 0); return m[2] == 0 ? 1 : 0; }, Set = delegate(double v) { SpiArr(4, 0, v > 0 ? new[] { 0, 0, 0 } : new[] { 6, 10, 1 }, 3); } } },
      { "natural", null },
      { "dbl", new Setting { Usual = 0.5, Low = 0.2, High = 0.9, Get = delegate { return GetDoubleClickTime() / 1000.0; }, Set = delegate(double v) { Spi(0x20, (uint)Math.Round(v * 1000), IntPtr.Zero, 3); } } },
      { "jump", null },
      { "size", new Setting { Usual = 1, Low = 1, High = 4, Get = delegate { using (var k = Registry.CurrentUser.OpenSubKey(@"Control Panel\Cursors")) return Math.Max(32, Convert.ToInt32(k == null ? 32 : k.GetValue("CursorBaseSize", 32))) / 32.0; }, Set = delegate(double v) {
        int px = (int)Math.Round(v * 32);
        using (var k = Registry.CurrentUser.CreateSubKey(@"Control Panel\Cursors")) k.SetValue("CursorBaseSize", px, RegistryValueKind.DWord);
        Spi(0x2029, 0, new IntPtr(px), 1); } } }, // what the slider in Settings does
    };
    static int Settings(string change) {
      if (change != null) {
        var want = Json.Parse(change);
        if (want == null) { IO.Line(new Obj("error", "That isn't a list of settings.")); return 1; }
        foreach (var k in want) { Setting s; if (SETTINGS.TryGetValue(k.Key, out s) && s != null) s.Set(k.Value == null ? s.Usual : Math.Max(s.Low, Math.Min(s.High, Convert.ToDouble(k.Value, CultureInfo.InvariantCulture)))); }
      }
      var o = new Obj();
      foreach (var k in SETTINGS) {
        if (k.Value == null) { o[k.Key] = new Obj("v", 0, "set", false, "usual", 0, "can", false); continue; }
        double v = Math.Round(k.Value.Get(), 3);
        o[k.Key] = new Obj("v", v, "set", Math.Abs(v - k.Value.Usual) > 0.001, "usual", k.Value.Usual, "can", true);
      }
      IO.Line(o);
      return 0;
    }

    static int Main(string[] a) {
      Win.RealPixels();
      string cmd = a.Length > 0 ? a[0] : "";
      if (cmd == "watch") return Watch();
      if (cmd == "get") return Settings(null);
      if (cmd == "set" && a.Length > 1) return Settings(a[1]);
      if (cmd == "guard" && a.Length > 1) { try { Process.GetProcessById(int.Parse(a[1])).WaitForExit(); } catch { } Back(); return 0; }
      return 2;
    }
  }
}
