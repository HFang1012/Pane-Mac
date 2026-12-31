// pane-desk: what Pane asks Windows while it runs. On a Mac those answers come from small command-line tools
// (lsappinfo, osascript, ps, pmset); Windows has none worth starting each time, so this one stays open.
//
// One JSON line in, { id, op, … }, and one line out, { id, … } or { id, error }. It ends when Pane does.
//   front                 the app in front: { pid, exe, name, hwnd, title }
//   activate { hwnd }     brings a window forward
//   polite { hwnd }       says a window that covers the screen isn't a full-screen game, so notifications still show
//   frames { pid }        what's on screen, front first, in real pixels: [{ x, y, w, h, title }] (not pid's own windows)
//   mask                  a key that does nothing, so letting go of Alt or Win doesn't open a menu or Start
//   apps                  apps with a window, and ones by the clock: [{ pid, exe, name, title, hwnd, kind }]
//   close { pid }         asks an app's windows to close, like clicking their X
//   stats { brief }       every process, and memory, disk, network and graphics totals (brief: only the processes)
//   line { pid }          how a program was started: its command line
//   slow                  battery, heat, what's playing sound, the processor's name
//   media { app }         what's playing; mediaDo { app, cmd }: toggle, next, prev, shuffle; volume { app, v }
//   recycle               empties the Recycle Bin
//   restart               Windows' own "shut down or restart" window
//   power { pids, how }   an app's turn at the processor: low, normal, high, or keep (never slowed for being behind)
//   cap { caps }          the most of the processor each may use: { pid: percent of the whole PC }, 0 for no limit
//   trim { pids }         hands back the memory an app holds but isn't using
//   sound { pids, v }     an app's own volume, 0 to 1
//   chime { name }        one of Windows' own sounds
//
// What power and cap changed is put back when this ends, however Pane went.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;
using Windows.Media.Control;

namespace PaneApp {
  static class Desk {
    static void Main() {
      Win.RealPixels();
      var input = IO.In();
      string line;
      while ((line = input.ReadLine()) != null) {
        IDictionary<string, object> q;
        try { q = Json.Parse(line); } catch { continue; }
        if (q == null) continue;
        string op = Json.S(q, "op");
        if (op == "mask") { Win.Mask(); if (Json.Get(q, "id") != null) IO.Line(new Obj("id", Json.Get(q, "id"), "ok", true)); continue; } // no waiting: the key is being held now
        if (op == "power" || op == "cap") { Answer(q, op); continue; } // in the order they were asked: "low" then "normal" must end up normal
        ThreadPool.QueueUserWorkItem(delegate { Answer(q, op); });
      }
      Power.PutBack();
    }
    static void Answer(IDictionary<string, object> q, string op) {
      object id = Json.Get(q, "id");
      try {
        Obj r = Do(op, q) ?? new Obj();
        r["id"] = id;
        IO.Line(r);
      } catch (Exception e) {
        if (e is AggregateException && e.InnerException != null) e = e.InnerException;
        IO.Line(new Obj("id", id, "error", e.Message));
      }
    }
    static Obj Do(string op, IDictionary<string, object> q) {
      switch (op) {
        case "front": return Front(Win.GetForegroundWindow());
        case "activate": return new Obj("ok", Win.Activate(new IntPtr((long)Json.N(q, "hwnd"))));
        case "polite": return new Obj("ok", SetPropW(new IntPtr((long)Json.N(q, "hwnd")), "NonRudeHWND", new IntPtr(1)));
        case "frames": return new Obj("frames", Frames((uint)Json.N(q, "pid")));
        case "apps": return new Obj("apps", Apps());
        case "close": return new Obj("n", Close((uint)Json.N(q, "pid")));
        case "stats": return Stats.Look(Json.B(q, "brief"));
        case "line": return new Obj("line", Stats.Line((uint)Json.N(q, "pid")));
        case "slow": return Stats.Slow();
        case "media": return Media.State(Json.S(q, "app"), Json.S(q, "have")).Result;
        case "mediaDo": return Media.Do(Json.S(q, "app"), Json.S(q, "cmd"), (int)Json.N(q, "times", 1)).Result;
        case "volume": return Media.Volume(Json.S(q, "app"), Json.N(q, "v"));
        case "recycle": return new Obj("ok", Recycle());
        case "restart": Restart(); return new Obj("ok", true);
        case "power": return new Obj("ok", Power.Set(Json.A(q, "pids"), Json.S(q, "how")));
        case "sound": return Sound(Json.A(q, "pids"), Json.Get(q, "v") == null ? -1 : Json.N(q, "v"));
        case "cap": return new Obj("ok", Power.Cap(Json.Get(q, "caps") as IDictionary<string, object>));
        case "trim": return new Obj("ok", Power.Trim(Json.A(q, "pids")));
        case "chime": return new Obj("ok", PlaySoundW(Json.S(q, "name", "Notification.Default"), IntPtr.Zero, 0x10001 | 2)); // an alias, without waiting, nothing if there's none
        default: throw new Exception("pane-desk doesn't know " + op);
      }
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool SetPropW(IntPtr h, string name, IntPtr v);
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern bool PlaySoundW(string name, IntPtr m, uint f);

    // ---------- apps ----------
    static List<object> Frames(uint not) {
      var all = new List<object>();
      Win.EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!Win.IsWindowVisible(h) || Win.IsIconic(h) || Win.Cloaked(h) || Win.Pid(h) == not || (Win.Ex(h) & Win.WS_EX_TRANSPARENT) != 0) return true;
        string c = Win.Class(h);
        if (c == "Progman" || c == "WorkerW") return true; // the desktop: that's the whole screen
        RECT r = Win.Frame(h);
        if (r.W >= 24 && r.H >= 24) all.Add(new Obj("x", r.l, "y", r.t, "w", r.W, "h", r.H, "title", Win.Title(h)));
        return true;
      }, IntPtr.Zero);
      return all;
    }
    static Obj Front(IntPtr h) {
      if (h == IntPtr.Zero) return new Obj("pid", 0);
      uint pid = Win.AppPid(h);
      string exe = Win.Exe(pid);
      return new Obj("pid", pid, "exe", exe, "name", Win.AppName(exe), "hwnd", h.ToInt64(), "title", Win.Title(h));
    }
    static List<object> Apps() {
      var list = new List<object>();
      var had = new HashSet<uint>();
      Win.EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!Win.IsAppWindow(h)) return true;
        uint pid = Win.AppPid(h);
        if (!had.Add(pid)) return true;
        string exe = Win.Exe(pid);
        if (exe == null) return true;
        list.Add(new Obj("pid", pid, "exe", exe, "name", Win.AppName(exe), "title", Win.Title(h), "hwnd", h.ToInt64(), "min", Win.IsIconic(h), "kind", "app"));
        return true;
      }, IntPtr.Zero);
      // Apps with only an icon by the clock. Windows 11 keeps a list of who has ever put one there.
      try {
        var tray = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using (var k = Registry.CurrentUser.OpenSubKey(@"Control Panel\NotifyIconSettings")) {
          if (k != null) foreach (string n in k.GetSubKeyNames()) using (var s = k.OpenSubKey(n)) { string exe = s == null ? null : s.GetValue("ExecutablePath") as string; if (exe != null) tray.Add(Known(exe)); }
        }
        string windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        var shown = new HashSet<string>(list.Select(delegate(object o) { return (string)((Obj)o)["exe"]; }), StringComparer.OrdinalIgnoreCase);
        if (tray.Count > 0) foreach (var p in Process.GetProcesses()) using (p) {
          string exe = Win.Exe((uint)p.Id);
          if (exe == null || shown.Contains(exe) || !tray.Contains(exe) || exe.StartsWith(windows, StringComparison.OrdinalIgnoreCase)) continue;
          shown.Add(exe);
          list.Add(new Obj("pid", (uint)p.Id, "exe", exe, "name", Win.AppName(exe), "title", "", "hwnd", 0, "min", false, "kind", "menubar"));
        }
      } catch { }
      return list;
    }
    // "{6D809377-…}\App\app.exe" is a known folder, written by its id.
    static string Known(string p) {
      Guid g;
      if (!p.StartsWith("{") || p.IndexOf('}') < 0 || !Guid.TryParse(p.Substring(0, p.IndexOf('}') + 1), out g)) return p;
      IntPtr s;
      if (SHGetKnownFolderPath(ref g, 0, IntPtr.Zero, out s) != 0) return p;
      string dir = Marshal.PtrToStringUni(s); Marshal.FreeCoTaskMem(s);
      return dir + p.Substring(p.IndexOf('}') + 1);
    }
    [DllImport("shell32.dll")] static extern int SHGetKnownFolderPath(ref Guid id, uint f, IntPtr t, out IntPtr s);
    static int Close(uint pid) {
      int n = 0;
      Win.EnumWindows(delegate(IntPtr h, IntPtr l) { if (Win.IsAppWindow(h) && Win.AppPid(h) == pid) { Win.PostMessageW(h, 0x10, IntPtr.Zero, IntPtr.Zero); n++; } return true; }, IntPtr.Zero);
      return n;
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHEmptyRecycleBinW(IntPtr h, string root, uint f);
    static bool Recycle() { int r = SHEmptyRecycleBinW(IntPtr.Zero, null, 7); return r == 0 || r == unchecked((int)0x8000FFFF); } // the second one: it was empty already
    static void Restart() {
      var t = new Thread(delegate() { dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application")); shell.ShutdownWindows(); });
      t.SetApartmentState(ApartmentState.STA); t.Start(); t.Join(4000);
    }
    static HashSet<uint> Pids(object[] a) { return new HashSet<uint>(a.Select(delegate(object o) { return Convert.ToUInt32(o); })); }
    static Obj Sound(object[] pids, double v) {
      var want = Pids(pids);
      int n = 0; float now = 1, peak = 0;
      foreach (var s in Audio.Sessions()) { if (!want.Contains(s.Pid)) continue; n++; if (v >= 0) s.Set(v); now = v >= 0 ? (float)v : s.Volume; peak = Math.Max(peak, s.Peak); }
      return new Obj("tapped", n, "v", now, "peak", peak);
    }
  }

  // ---------- an app's share of the processor ----------
  static class Power {
    [DllImport("kernel32.dll")] static extern bool SetPriorityClass(IntPtr p, uint c);
    [StructLayout(LayoutKind.Sequential)] struct THROTTLE { public uint Version, ControlMask, StateMask; }
    [DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr p, int cls, ref THROTTLE t, int n);
    [DllImport("kernel32.dll")] static extern uint GetPriorityClass(IntPtr p);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObjectW(IntPtr sec, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr p);
    [DllImport("kernel32.dll")] static extern bool IsProcessInJob(IntPtr p, IntPtr job, out bool within);
    [StructLayout(LayoutKind.Sequential)] struct RATE { public uint Flags, Rate; }
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int cls, ref RATE r, int n);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int cls, byte[] b, int n);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool DuplicateHandle(IntPtr from, IntPtr h, IntPtr to, out IntPtr copy, uint access, bool inherit, uint how);
    [DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr p, out long born, out long gone, out long kernel, out long user);
    [DllImport("psapi.dll")] static extern bool EmptyWorkingSet(IntPtr p);

    // Windows gives a program's number to another one once it has ended, so what's remembered goes by when it
    // started too.
    static long Born(IntPtr p) { long b, x, y, z; return GetProcessTimes(p, out b, out x, out y, out z) ? b : 0; }
    class Was { public long Born; public uint Class; }
    static readonly Dictionary<uint, Was> was = new Dictionary<uint, Was>(); // how each was before Pane changed it
    // "low" is what Task Manager calls efficiency mode: it runs last, and on the cores that use less power.
    // "keep" tells Windows not to do that by itself to an app that's behind others.
    public static int Set(object[] pids, string how) {
      int n = 0;
      foreach (object o in pids) {
        uint pid = Convert.ToUInt32(o);
        IntPtr p = Win.OpenProcess(0x0200 | 0x1000, false, pid);
        if (p == IntPtr.Zero) { was.Remove(pid); continue; }
        try {
          long born = Born(p);
          Was w;
          if (!was.TryGetValue(pid, out w) || w.Born != born) { w = new Was { Born = born, Class = GetPriorityClass(p) }; if (how != "normal") was[pid] = w; else w = null; }
          var t = new THROTTLE { Version = 1, ControlMask = how == "normal" ? 0u : 1u, StateMask = how == "low" ? 1u : 0u };
          SetProcessInformation(p, 4, ref t, Marshal.SizeOf(typeof(THROTTLE)));
          uint before = w == null || w.Class == 0 ? 0x20u : w.Class; // never seen before: normal, which is what a Pane that crashed would have left
          if (SetPriorityClass(p, how == "low" ? 0x40u : how == "high" ? 0x8000u : before)) n++; // idle, above normal, as it was
          if (how == "normal") was.Remove(pid);
        } finally { Win.CloseHandle(p); }
      }
      return n;
    }

    // A real limit, kept by Windows itself: each program goes in a job of its own that may use only so much of the
    // processor. A program can't leave its job, so "no limit" is the same job with its limit off. What the program
    // starts isn't in its job (it would share the limit), so Pane gives each of those its own. Some programs put
    // themselves and what they start in one job, though (Node does), and Windows then counts those in ours too.
    // So a job's limit is what everything held in it may use together, and a job inside another one is given its
    // part of that one's limit, which is how Windows reads it.
    //
    // A job is found again by its name, and the name goes when nobody holds the job open. So the program is given
    // a hold on its own job: if this ends without tidying up, the next one can still find the job and lift the limit.
    class Held { public IntPtr Job; public long Born; public double Pct, Now; public readonly List<Held> In = new List<Held>(); }
    static readonly Dictionary<uint, Held> held = new Dictionary<uint, Held>();
    static bool Limit(IntPtr job, double pct) {
      var r = new RATE { Flags = pct > 0 ? 5u : 0u, Rate = pct > 0 ? (uint)Math.Max(1, Math.Min(10000, Math.Round(pct * 100))) : 0u }; // on, and never over it
      return SetInformationJobObject(job, 15, ref r, Marshal.SizeOf(typeof(RATE)));
    }
    public static int Cap(IDictionary<string, object> caps) {
      int n = 0;
      if (caps == null) return 0;
      foreach (var c in caps) {
        uint pid; if (!uint.TryParse(c.Key, out pid)) continue;
        double pct = Convert.ToDouble(c.Value);
        IntPtr p = Win.OpenProcess(0x0100 | 0x0001 | 0x0040 | 0x1000, false, pid);
        Held h;
        if (p == IntPtr.Zero) { if (held.TryGetValue(pid, out h)) { Win.CloseHandle(h.Job); held.Remove(pid); } continue; }
        try {
          long born = Born(p);
          if (held.TryGetValue(pid, out h) && h.Born != born) { Win.CloseHandle(h.Job); held.Remove(pid); h = null; }
          if (h == null) {
            IntPtr job = CreateJobObjectW(IntPtr.Zero, "Local\\PanePlugin-" + pid + "-" + born); // or the one already there
            bool there = Marshal.GetLastWin32Error() == 183;
            if (job == IntPtr.Zero) continue;
            if (!there) {
              var rules = new byte[144]; rules[17] = 0x18; // JOBOBJECT_EXTENDED_LIMIT_INFORMATION: what it starts isn't in the job, or may leave it
              if (pct <= 0 || !SetInformationJobObject(job, 9, rules, rules.Length) || !AssignProcessToJobObject(job, p)) { Win.CloseHandle(job); if (pct <= 0) n++; continue; }
              IntPtr hold; DuplicateHandle(GetCurrentProcess(), job, p, out hold, 0, false, 2);
            }
            held[pid] = h = new Held { Job = job, Born = born };
          }
          h.Pct = pct; n++;
        } finally { Win.CloseHandle(p); }
      }
      foreach (var h in held.Values) { h.Now = h.Pct; h.In.Clear(); }
      foreach (var o in held) {
        IntPtr p = Win.OpenProcess(0x1000, false, o.Key);
        if (p == IntPtr.Zero) continue;
        bool within;
        foreach (var h in held) if (h.Key != o.Key && h.Value.Pct > 0 && IsProcessInJob(p, h.Value.Job, out within) && within) { h.Value.Now += o.Value.Pct; o.Value.In.Add(h.Value); }
        Win.CloseHandle(p);
      }
      foreach (var h in held.Values) Limit(h.Job, h.In.Count == 0 ? h.Now : Math.Min(100, h.Now / h.In.Min(delegate(Held o) { return o.Now; }) * 100)); // the smallest is the nearest one
      return n;
    }
    public static int Trim(object[] pids) {
      int n = 0;
      foreach (object o in pids) {
        IntPtr p = Win.OpenProcess(0x0100 | 0x1000, false, Convert.ToUInt32(o));
        if (p == IntPtr.Zero) continue;
        if (EmptyWorkingSet(p)) n++;
        Win.CloseHandle(p);
      }
      return n;
    }
    public static void PutBack() {
      foreach (var h in held.Values) Limit(h.Job, 0);
      Set(was.Keys.Select(delegate(uint pid) { return (object)pid; }).ToArray(), "normal");
    }
  }

  // ---------- music ----------
  // Whatever's playing, through the same controls as the media keys and the volume flyout. Nothing here ever
  // brings the music app forward.
  static class Media {
    static GlobalSystemMediaTransportControlsSessionManager mgr;
    static async Task<GlobalSystemMediaTransportControlsSession> Find(string app) {
      if (mgr == null) mgr = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
      if (app == "other") return mgr.GetCurrentSession();
      foreach (var s in mgr.GetSessions()) if (Is(app, s.SourceAppUserModelId)) return s;
      return null;
    }
    static bool Is(string app, string id) {
      id = (id ?? "").ToLowerInvariant();
      return app == "spotify" ? id.Contains("spotify") : app == "music" ? id.Contains("applemusic") || id.Contains("itunes") : false;
    }
    static readonly Dictionary<string, string[]> EXES = new Dictionary<string, string[]> { { "spotify", new[] { "Spotify" } }, { "music", new[] { "AppleMusic", "iTunes" } } };
    static HashSet<uint> Pids(string app) {
      var all = new HashSet<uint>();
      string[] names;
      if (EXES.TryGetValue(app, out names)) foreach (string n in names) foreach (var p in Process.GetProcessesByName(n)) using (p) all.Add((uint)p.Id);
      return all;
    }
    public static async Task<Obj> State(string app, string have) {
      var s = await Find(app);
      var pids = Pids(app);
      if (s == null) return new Obj("running", app == "other" || pids.Count > 0, "state", app == "other" ? "unknown" : "stopped", "volume", Level(app, pids));
      var info = s.GetPlaybackInfo();
      var r = new Obj("running", true, "state", info.PlaybackStatus.ToString().ToLowerInvariant(), "volume", Level(app, pids), "source", s.SourceAppUserModelId);
      if (info.IsShuffleActive != null) r["shuffle"] = info.IsShuffleActive.Value;
      if (info.AutoRepeatMode != null) r["repeat"] = info.AutoRepeatMode.Value.ToString() == "None" ? "off" : info.AutoRepeatMode.Value.ToString() == "Track" ? "one" : "all";
      try {
        var p = await s.TryGetMediaPropertiesAsync();
        if (p != null && !string.IsNullOrEmpty(p.Title)) {
          string id = p.Title + "\n" + p.Artist + "\n" + p.AlbumTitle;
          var t = new Obj("title", p.Title, "artist", p.Artist, "album", p.AlbumTitle, "id", id);
          if (id != have && p.Thumbnail != null) {
            using (var str = await p.Thumbnail.OpenReadAsync()) {
              var ms = new MemoryStream();
              await str.AsStreamForRead().CopyToAsync(ms);
              byte[] b = ms.ToArray();
              if (b.Length > 100 && b.Length < 3000000) t["art"] = "data:image/" + (b[0] == 0x89 ? "png" : "jpeg") + ";base64," + Convert.ToBase64String(b);
            }
          }
          r["track"] = t;
        }
      } catch { }
      return r;
    }
    static int Level(string app, HashSet<uint> pids) {
      if (app == "other") return Audio.Master();
      foreach (var s in Audio.Sessions()) if (pids.Contains(s.Pid)) return (int)Math.Round(s.Volume * 100);
      return 100;
    }
    public static Obj Volume(string app, double v) {
      if (app == "other") return new Obj("ok", Audio.SetMaster(v));
      var pids = Pids(app); int n = 0;
      foreach (var s in Audio.Sessions()) if (pids.Contains(s.Pid)) { s.Set(v / 100); n++; }
      return new Obj("ok", n > 0);
    }
    public static async Task<Obj> Do(string app, string cmd, int times) {
      var s = await Find(app);
      if (s == null) {
        if (app != "other") return new Obj("ok", false);
        int vk = cmd == "toggle" ? 0xB3 : cmd == "next" ? 0xB0 : cmd == "prev" ? 0xB1 : 0; // nothing says it's playing: press the media key anyway
        if (vk != 0) Win.Send(Win.Key(vk, true), Win.Key(vk, false));
        return new Obj("ok", vk != 0);
      }
      bool ok = true;
      for (int i = 0; i < Math.Max(1, Math.Min(60, times)); i++) {
        if (i > 0) await Task.Delay(120);
        if (cmd == "toggle") ok = await s.TryTogglePlayPauseAsync();
        else if (cmd == "next") ok = await s.TrySkipNextAsync();
        else if (cmd == "prev") ok = await s.TrySkipPreviousAsync();
        else if (cmd == "start") ok = await s.TryChangePlaybackPositionAsync(0);
        else ok = false;
      }
      return new Obj("ok", ok);
    }
  }

  // ---------- how busy the PC is ----------
  static class Stats {
    [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int cls, IntPtr buf, int len, out int need);
    [StructLayout(LayoutKind.Sequential)] class MEMX { public uint len = 64, load; public ulong total, avail, pageTotal, pageAvail, vTotal, vAvail, ext; }
    [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx([In, Out] MEMX m);
    [StructLayout(LayoutKind.Sequential)] struct PERF { public int cb; public UIntPtr CommitTotal, CommitLimit, CommitPeak, PhysicalTotal, PhysicalAvailable, SystemCache, KernelTotal, KernelPaged, KernelNonpaged, PageSize; public uint Handles, Processes, Threads; }
    [DllImport("psapi.dll")] static extern bool GetPerformanceInfo(out PERF p, int n);
    [StructLayout(LayoutKind.Sequential)] struct POWER { public byte ac, flag, pct, saver; public int left, full; }
    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out POWER p);
    [DllImport("kernel32.dll")] static extern bool GetLogicalProcessorInformationEx(int rel, IntPtr buf, ref int len);

    class Seen { public long Born; public string Exe; public bool Mine; public int Session; public string Part; }
    static readonly Dictionary<uint, Seen> seen = new Dictionary<uint, Seen>();
    static readonly int me = Process.GetCurrentProcess().SessionId;
    static readonly object gate = new object();

    // Every process in one call, the way Task Manager gets them: no permission needed, protected ones too.
    static List<object> Procs(out double read, out double write, out double squeezed) {
      read = write = squeezed = 0;
      int len = 1 << 20, need;
      IntPtr buf = Marshal.AllocHGlobal(len);
      try {
        while (NtQuerySystemInformation(5, buf, len, out need) == unchecked((int)0xC0000004)) { Marshal.FreeHGlobal(buf); len = Math.Max(len * 2, need + 65536); buf = Marshal.AllocHGlobal(len); }
        var list = new List<object>();
        var live = new HashSet<uint>();
        long at = buf.ToInt64();
        while (true) {
          IntPtr p = new IntPtr(at);
          uint pid = (uint)Marshal.ReadInt64(p, 0x50);
          long born = Marshal.ReadInt64(p, 0x20);
          int nameLen = (ushort)Marshal.ReadInt16(p, 0x38);
          IntPtr namePtr = Marshal.ReadIntPtr(p, 0x40);
          string name = namePtr == IntPtr.Zero ? "Idle" : Marshal.PtrToStringUni(namePtr, nameLen / 2);
          double rd = Marshal.ReadInt64(p, 0xE8), wr = Marshal.ReadInt64(p, 0xF0), mem = Marshal.ReadInt64(p, 8);
          read += rd; write += wr;
          if (name == "Memory Compression") squeezed = Marshal.ReadInt64(p, 0x90);
          if (pid != 0) {
            live.Add(pid);
            Seen s;
            if (!seen.TryGetValue(pid, out s) || s.Born != born) {
              int session = Marshal.ReadInt32(p, 0x64);
              s = seen[pid] = new Seen { Born = born, Exe = Win.Exe(pid) ?? name, Session = session, Mine = session == me && CanEnd(pid), Part = session == me ? Part(pid) : null };
            }
            list.Add(new object[] { pid, (uint)Marshal.ReadInt64(p, 0x58), s.Mine ? 1 : 0, Math.Round((Marshal.ReadInt64(p, 0x28) + Marshal.ReadInt64(p, 0x30)) / 1e7, 2), mem, rd, wr, s.Exe, Math.Round(born / 1e7), s.Part });
          }
          int next = Marshal.ReadInt32(p, 0);
          if (next == 0) break;
          at += next;
        }
        foreach (uint gone in seen.Keys.Where(delegate(uint k) { return !live.Contains(k); }).ToList()) seen.Remove(gone);
        return list;
      } finally { Marshal.FreeHGlobal(buf); }
    }
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr p, int cls, IntPtr buf, int len, out int need);
    // Browsers and Electron apps are one program running many times. The one drawing a page was started with
    // --type=renderer, the one for graphics with --type=gpu-process.
    static string Part(uint pid) {
      string line = Line(pid);
      int at = line == null ? -1 : line.IndexOf(" --type=", StringComparison.Ordinal);
      if (at < 0) return null;
      int end = line.IndexOf(' ', at + 8);
      string part = (end < 0 ? line.Substring(at + 8) : line.Substring(at + 8, end - at - 8)).Trim('"');
      return part.Length > 0 && part.Length < 40 ? part : null;
    }
    public static string Line(uint pid) {
      IntPtr h = Win.OpenProcess(0x1000, false, pid);
      if (h == IntPtr.Zero) return null;
      IntPtr b = IntPtr.Zero;
      try {
        int need; NtQueryInformationProcess(h, 60, IntPtr.Zero, 0, out need);
        if (need < 16 || need > 1 << 17) return null;
        b = Marshal.AllocHGlobal(need);
        if (NtQueryInformationProcess(h, 60, b, need, out need) != 0) return null;
        return Marshal.PtrToStringUni(Marshal.ReadIntPtr(b, 8), (ushort)Marshal.ReadInt16(b, 0) / 2);
      } catch { return null; }
      finally { if (b != IntPtr.Zero) Marshal.FreeHGlobal(b); Win.CloseHandle(h); }
    }
    static bool CanEnd(uint pid) { IntPtr h = Win.OpenProcess(1, false, pid); if (h == IntPtr.Zero) return false; Win.CloseHandle(h); return true; }

    // Graphics: Windows counts each process's time on each part of the chip. A part's total is its load, and the
    // busiest part is what Task Manager shows.
    static PerformanceCounterCategory gpuCat;
    static bool gpuTried;
    static Dictionary<string, CounterSample> gpuWas = new Dictionary<string, CounterSample>();
    static void Gpu(Obj r) {
      if (!gpuTried) { gpuTried = true; try { if (PerformanceCounterCategory.Exists("GPU Engine")) gpuCat = new PerformanceCounterCategory("GPU Engine"); } catch { } }
      if (gpuCat == null) return;
      try {
        var now = new Dictionary<string, CounterSample>();
        var per = new Dictionary<string, double>();
        var parts = new Dictionary<string, double>();
        var data = gpuCat.ReadCategory()["Utilization Percentage"];
        if (data == null) return;
        foreach (InstanceData d in data.Values) {
          now[d.InstanceName] = d.Sample;
          CounterSample was;
          if (!gpuWas.TryGetValue(d.InstanceName, out was)) continue;
          double v = CounterSample.Calculate(was, d.Sample);
          if (!(v > 0)) continue;
          int cut = d.InstanceName.IndexOf("_luid", StringComparison.Ordinal);
          if (cut < 5) continue;
          string pid = d.InstanceName.Substring(4, cut - 4), part = d.InstanceName.Substring(cut);
          double a; per.TryGetValue(pid, out a); per[pid] = Math.Max(a, v); // an app's own busiest part
          parts.TryGetValue(part, out a); parts[part] = a + v;
        }
        bool ready = gpuWas.Count > 0;
        gpuWas = now;
        if (ready) { r["gpu"] = Math.Min(100, Math.Round(parts.Count > 0 ? parts.Values.Max() : 0)); r["gpuPer"] = per.ToDictionary(delegate(KeyValuePair<string, double> k) { return k.Key; }, delegate(KeyValuePair<string, double> k) { return (object)Math.Round(k.Value, 1); }); }
      } catch { gpuCat = null; }
    }

    static PerformanceCounter diskRead, diskWrite;
    static bool diskTried;
    public static Obj Look(bool brief) {
      lock (gate) {
        double rd, wr, squeezed;
        var procs = Procs(out rd, out wr, out squeezed);
        if (brief) return new Obj("procs", procs);
        var m = new MEMX(); GlobalMemoryStatusEx(m);
        PERF p; GetPerformanceInfo(out p, Marshal.SizeOf(typeof(PERF)));
        double page = p.PageSize.ToUInt64();
        double swapUsed = 0, swapTotal = 0;
        IntPtr b = Marshal.AllocHGlobal(65536);
        try { int need; if (NtQuerySystemInformation(18, b, 65536, out need) == 0) for (int at = 0; ; ) { swapTotal += Marshal.ReadInt32(b, at + 4) * page; swapUsed += Marshal.ReadInt32(b, at + 8) * page; int next = Marshal.ReadInt32(b, at); if (next == 0) break; at += next; } } finally { Marshal.FreeHGlobal(b); }
        var r = new Obj("procs", procs, "mem", new Obj("total", m.total, "avail", m.avail, "cached", Math.Min(p.SystemCache.ToUInt64() * page, m.avail), "kernel", p.KernelTotal.ToUInt64() * page, "squeezed", squeezed, "swapUsed", swapUsed, "swapTotal", swapTotal, "commit", p.CommitTotal.ToUInt64() * page, "limit", p.CommitLimit.ToUInt64() * page));
        double rx = 0, tx = 0; bool net = false;
        try {
          foreach (var n in NetworkInterface.GetAllNetworkInterfaces()) {
            if (n.OperationalStatus != OperationalStatus.Up || n.NetworkInterfaceType == NetworkInterfaceType.Loopback || n.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
            var s = n.GetIPv4Statistics(); rx += s.BytesReceived; tx += s.BytesSent; net = true;
          }
        } catch { }
        if (net) { r["rx"] = rx; r["tx"] = tx; }
        if (!diskTried) { diskTried = true; try { diskRead = new PerformanceCounter("PhysicalDisk", "Disk Read Bytes/sec", "_Total"); diskWrite = new PerformanceCounter("PhysicalDisk", "Disk Write Bytes/sec", "_Total"); diskRead.NextSample(); } catch { diskRead = null; } }
        if (diskRead != null) try { r["rd"] = diskRead.NextSample().RawValue; r["wr"] = diskWrite.NextSample().RawValue; } catch { diskRead = null; }
        Gpu(r);
        return r;
      }
    }

    static Obj chip;
    static Obj Chip() {
      if (chip != null) return chip;
      string name = null, model = null; int fast = 0, slow = 0;
      try { using (var k = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0")) name = k.GetValue("ProcessorNameString") as string; } catch { }
      try { using (var k = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\BIOS")) model = k.GetValue("SystemProductName") as string; } catch { }
      try { // each core says how powerful it is: on chips with two kinds, the lower ones are the efficient cores
        int len = 0; GetLogicalProcessorInformationEx(0, IntPtr.Zero, ref len);
        IntPtr b = Marshal.AllocHGlobal(len);
        var kinds = new List<int>();
        if (GetLogicalProcessorInformationEx(0, b, ref len)) for (int at = 0; at < len; at += Marshal.ReadInt32(b, at + 4)) kinds.Add(Marshal.ReadByte(b, at + 9));
        Marshal.FreeHGlobal(b);
        if (kinds.Count > 0 && kinds.Max() > kinds.Min()) { fast = kinds.Count(delegate(int k) { return k == kinds.Max(); }); slow = kinds.Count - fast; }
      } catch { }
      return chip = new Obj("model", name == null ? null : name.Trim(), "fast", fast, "efficient", slow, "hw", model);
    }
    static bool wmiBattery = true, heatOk = true;
    static double design, full, cycles;
    static double Wmi(string cls, string prop) {
      try { using (var s = new ManagementObjectSearcher(@"root\wmi", "SELECT " + prop + " FROM " + cls)) foreach (ManagementObject o in s.Get()) using (o) return Convert.ToDouble(o[prop]); } catch { }
      return 0;
    }
    static List<PerformanceCounter> zones;
    public static Obj Slow() {
      var r = new Obj("chip", Chip());
      POWER p;
      if (GetSystemPowerStatus(out p) && (p.flag & 128) == 0 && p.pct <= 100) {
        if (wmiBattery) { wmiBattery = false; design = Wmi("BatteryStaticData", "DesignedCapacity"); full = Wmi("BatteryFullChargedCapacity", "FullChargedCapacity"); cycles = Wmi("BatteryCycleCount", "CycleCount"); }
        r["battery"] = new Obj("pct", (int)p.pct, "plugged", p.ac == 1, "charging", (p.flag & 8) != 0, "left", p.left, "health", design > 0 && full > 0 ? (object)Math.Min(100, Math.Round(full / design * 100)) : null, "cycles", cycles > 0 ? (object)cycles : null, "saver", p.saver == 1);
      }
      if (heatOk) try { // below 100% means Windows is slowing the processor down to cool it
        if (zones == null) { zones = new List<PerformanceCounter>(); if (PerformanceCounterCategory.Exists("Thermal Zone Information")) foreach (string n in new PerformanceCounterCategory("Thermal Zone Information").GetInstanceNames()) zones.Add(new PerformanceCounter("Thermal Zone Information", "% Passive Limit", n)); }
        if (zones.Count == 0) heatOk = false; else r["limit"] = zones.Min(delegate(PerformanceCounter z) { return z.NextValue(); });
      } catch { heatOk = false; }
      r["playing"] = Audio.Sessions().Where(delegate(Audio.Session s) { return s.Playing; }).Select(delegate(Audio.Session s) { return (object)s.Pid; }).Distinct().ToList();
      return r;
    }
  }
}
