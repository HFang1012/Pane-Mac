// pane-files on Windows: Tweak's (and Plugin's) helper. It answers the same questions, in the same words, as
// native/pane-files.swift does on a Mac; the notes at the top of that file describe each one. What differs:
//
//   hover <panePid>    File Explorer, the desktop and Open/Save dialogs, through UI Automation and the Shell.
//                      Points and frames are real pixels; Pane turns them into its own (screen.screenToDipRect).
//   media '<json>'     Windows' own media tools. Video comes out as H.264. AIFF and CAF are written here.
//   image '<json>'     { input, output, type: png|jpg|tiff|gif|bmp, quality }: pictures the editor can't write.
//   sizes <file>…      One line a picture: "w h", or "" for one Windows can't read.
//   frames, assemble   GIF, TIFF and ICO. APNG, ICNS, ICO and PDF are put together in tweak-pack.js.
//   tap                Each app has its own volume in Windows, so this only turns that down. 1 is the most.
//   windows <panePid>  "Hidden" means minimized.
//
// Built by scripts/native.js with the C# compiler that comes with Windows, so this is C# 5.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Windows.Media.Editing;
using Windows.Media.MediaProperties;
using Windows.Media.Transcoding;
using Windows.Storage;

namespace PaneApp {
  class Stop : Exception { public Stop(string m) : base(m) { } }

  static class Files {
    static int Main(string[] a) {
      Win.RealPixels();
      string cmd = a.Length > 0 ? a[0] : "";
      try {
        switch (cmd) {
          case "hover": { uint p = a.Length > 1 ? uint.Parse(a[1]) : 0; var t = new Thread(delegate() { Hover.Serve(p); }); t.SetApartmentState(ApartmentState.STA); t.Start(); t.Join(); return 0; }
          case "media": Media.Run(Json.Parse(a[1])); IO.Line(new Obj("ok", true)); return 0;
          case "frame": Media.Frame(a[1], double.Parse(a[2], System.Globalization.CultureInfo.InvariantCulture), a[3]).Wait(); IO.Line(new Obj("ok", true)); return 0;
          case "probe": IO.Line(Media.Probe(a[1]).Result); return 0;
          case "frames": IO.Line(Pictures.Frames(a[1], a[2])); return 0;
          case "assemble": Pictures.Assemble(Json.Parse(a[1])); IO.Line(new Obj("ok", true)); return 0;
          case "image": Pictures.Convert(Json.Parse(a[1])); IO.Line(new Obj("ok", true)); return 0;
          case "sizes": foreach (string f in a.Skip(1)) IO.Line(Pictures.Size(f)); return 0;
          case "tap": Tap(); return 0;
          case "windows": Apps.Serve(a.Length > 1 ? uint.Parse(a[1]) : 0); return 0;
          case "wifi": Wifi.Run(a.Length > 1 ? a[1] : "scan").Wait(); return 0;
          default: IO.Line(new Obj("error", "pane-files doesn't know " + cmd)); return 1;
        }
      } catch (Exception e) {
        while (e is AggregateException && e.InnerException != null) e = e.InnerException;
        IO.Line(new Obj("error", e is Stop ? e.Message : Plain(cmd, e)));
        return 1;
      }
    }
    static string Plain(string cmd, Exception e) {
      if (Environment.GetEnvironmentVariable("PANE_DEBUG") != null) return e.ToString();
      return cmd == "media" || cmd == "probe" || cmd == "frame" ? "Windows can't work with this file." : cmd == "image" || cmd == "frames" ? "Windows can't read this picture." : e.Message;
    }

    // ---------- tap: one app's own volume ----------
    static void Tap() {
      var pids = new HashSet<uint>();
      double gain = 1;
      var was = new Dictionary<uint, float>();
      object gate = new object();
      Action set = delegate {
        int n = 0; float peak = 0;
        lock (gate) {
          foreach (var s in Audio.Sessions()) {
            if (!pids.Contains(s.Pid)) continue;
            n++;
            if (!was.ContainsKey(s.Pid)) was[s.Pid] = s.Volume;
            if (Math.Abs(s.Volume - gain) > 0.004) s.Set(gain);
            peak = Math.Max(peak, s.Peak);
          }
        }
        IO.Line(new Obj("tapped", n, "peak", Math.Round(peak, 3)));
      };
      var tick = new Timer(delegate { try { set(); } catch { } }, null, 1000, 1000);
      var input = IO.In();
      string line;
      while ((line = input.ReadLine()) != null) {
        var p = line.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
        if (p.Length == 0) continue;
        lock (gate) {
          if (p[0] == "pids") pids = new HashSet<uint>(p.Skip(1).Select(delegate(string s) { return uint.Parse(s); }));
          else if (p[0] == "gain" && p.Length > 1) gain = Math.Max(0, Math.Min(1, double.Parse(p[1], System.Globalization.CultureInfo.InvariantCulture)));
        }
        set();
      }
      tick.Dispose(); // Windows remembers an app's volume, so it's put back
      lock (gate) foreach (var s in Audio.Sessions()) { float v; if (was.TryGetValue(s.Pid, out v)) s.Set(v); }
    }
  }

  // ---------- hover: the file under the pointer ----------
  static class Hover {
    [ComImport, Guid("9BA05972-F6A8-11CF-A442-00A0C90A8F39")] class ShellWindowsClass { }
    [ComImport, Guid("85CB6900-4D95-11CF-960C-0080C7F4EE85"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    interface IShellWindows { // in the order Windows keeps them; only Count, Item and FindWindowSW are used
      int Count { get; }
      [return: MarshalAs(UnmanagedType.IDispatch)] object Item([MarshalAs(UnmanagedType.Struct)] object i);
      [return: MarshalAs(UnmanagedType.IUnknown)] object NewEnum();
      void Register([MarshalAs(UnmanagedType.IDispatch)] object d, int hwnd, int cls, out int cookie);
      void RegisterPending(int thread, [In] ref object loc, [In] ref object root, int cls, out int cookie);
      void Revoke(int cookie);
      void OnNavigate(int cookie, [In] ref object loc);
      void OnActivated(int cookie, short on);
      [return: MarshalAs(UnmanagedType.IDispatch)] object FindWindowSW([In] ref object loc, [In] ref object root, int cls, out int hwnd, int opts);
    }
    [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IServiceProvider { [PreserveSig] int QueryService(ref Guid sid, ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
    [ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellBrowser {
      [PreserveSig] int GetWindow(out IntPtr h);
      void ContextSensitiveHelp(bool f); void InsertMenusSB(IntPtr a, IntPtr b); void SetMenuSB(IntPtr a, IntPtr b, IntPtr c); void RemoveMenusSB(IntPtr a); void SetStatusTextSB(IntPtr a);
      void EnableModelessSB(bool f); void TranslateAcceleratorSB(IntPtr m, ushort w); void BrowseObject(IntPtr p, uint f); void GetViewStateStream(uint g, IntPtr s); void GetControlWindow(uint id, out IntPtr h);
      void SendControlMsg(uint id, uint m, IntPtr w, IntPtr l, IntPtr r);
      [PreserveSig] int QueryActiveShellView([MarshalAs(UnmanagedType.IUnknown)] out object v);
    }
    [ComImport, Guid("CDE725B0-CCC9-4519-917E-325D72FAB4CE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFolderView {
      [PreserveSig] int GetCurrentViewMode(out uint m); [PreserveSig] int SetCurrentViewMode(uint m); [PreserveSig] int GetFolder(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o);
      [PreserveSig] int Item(int i, out IntPtr pidl); [PreserveSig] int ItemCount(uint f, out int n); [PreserveSig] int Items(uint f, ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    }
    [ComImport, Guid("B63EA76D-1F85-456F-A19C-48159EFA858B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemArray {
      void BindToHandler(IntPtr a, ref Guid b, ref Guid c, out IntPtr d); void GetPropertyStore(int f, ref Guid i, out IntPtr p); void GetPropertyDescriptionList(IntPtr k, ref Guid i, out IntPtr p);
      void GetAttributes(int f, uint m, out uint a); [PreserveSig] int GetCount(out uint n); [PreserveSig] int GetItemAt(uint i, out IShellItem s);
    }
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem { void BindToHandler(IntPtr a, ref Guid b, ref Guid c, out IntPtr d); void GetParent(out IShellItem p); [PreserveSig] int GetDisplayName(uint k, out IntPtr s); }

    static string Name(IShellItem s, uint kind) { IntPtr p; if (s.GetDisplayName(kind, out p) != 0 || p == IntPtr.Zero) return null; string r = Marshal.PtrToStringUni(p); Marshal.FreeCoTaskMem(p); return r; }

    class Item { public string Name, Path; }
    class Hit { public string Path; public Rect At; public bool Selected; }
    class Seen { public IntPtr View; public long At; public List<Hit> Hits; }
    static Seen last;
    static readonly bool onlyDesktop = Environment.GetEnvironmentVariable("PANE_HOVER_DESKTOP") != null;

    // The files a Shell view shows, in the order it shows them.
    static List<Item> ItemsOf(object browser) {
      var list = new List<Item>();
      object v;
      if (((IShellBrowser)browser).QueryActiveShellView(out v) != 0) return list;
      var fv = v as IFolderView;
      Guid iid = typeof(IShellItemArray).GUID; object o;
      if (fv == null || fv.Items(0x80000002, ref iid, out o) != 0) return list; // everything, in view order
      var arr = (IShellItemArray)o; uint n; arr.GetCount(out n);
      for (uint i = 0; i < n && i < 5000; i++) { IShellItem s; if (arr.GetItemAt(i, out s) != 0) continue; list.Add(new Item { Name = Name(s, 0), Path = Name(s, 0x80058000) }); }
      return list;
    }
    static object BrowserOf(object window) {
      var sp = window as IServiceProvider;
      Guid sid = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"), iid = typeof(IShellBrowser).GUID; object b;
      return sp != null && sp.QueryService(ref sid, ref iid, out b) == 0 ? b : null;
    }
    static List<Item> DesktopItems() {
      var all = (IShellWindows)new ShellWindowsClass();
      object loc = 0, root = null; int h; // 0: the desktop
      return ItemsOf(BrowserOf(all.FindWindowSW(ref loc, ref root, 8, out h, 1)));
    }
    static List<Item> ExplorerItems(IntPtr top, IntPtr tab) {
      var all = (IShellWindows)new ShellWindowsClass();
      for (int i = 0, n = all.Count; i < n; i++) {
        object w = null, b = null;
        try { w = all.Item(i); if (w != null) b = BrowserOf(w); } catch { }
        IntPtr h;
        if (b == null || ((IShellBrowser)b).GetWindow(out h) != 0) continue;
        if (h == tab || (tab == IntPtr.Zero && Win.GetAncestor(h, 2) == top)) return ItemsOf(b);
      }
      return new List<Item>();
    }
    // An Open/Save dialog belongs to another app, which won't hand its view over. Its address bar says which
    // folder it shows, and the names in the list say which files.
    static List<Item> DialogItems(IntPtr dlg) {
      string where = null;
      Win.EnumChildWindows(dlg, delegate(IntPtr c, IntPtr l) {
        if (Win.Class(c) != "ToolbarWindow32" || Win.Class(Win.GetAncestor(c, 1)) != "Breadcrumb Parent") return true;
        string t = Win.Title(c); int cut = t.IndexOf(": ", StringComparison.Ordinal);
        where = cut >= 0 ? t.Substring(cut + 2) : t;
        return false;
      }, IntPtr.Zero);
      string dir = Folder(where);
      var list = new List<Item>();
      if (dir == null) return list;
      try { foreach (string f in Directory.EnumerateFileSystemEntries(dir)) { list.Add(new Item { Name = Path.GetFileName(f), Path = f }); if (list.Count > 5000) break; } } catch { }
      return list;
    }
    static string Folder(string s) {
      if (string.IsNullOrEmpty(s)) return null;
      try { if (Path.IsPathRooted(s) && Directory.Exists(s)) return s; } catch { return null; }
      foreach (var k in new[] { Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.MyDocuments, Environment.SpecialFolder.MyPictures, Environment.SpecialFolder.MyMusic, Environment.SpecialFolder.MyVideos }) {
        string p = Environment.GetFolderPath(k);
        if (string.Equals(Path.GetFileName(p), s, StringComparison.CurrentCultureIgnoreCase)) return p;
      }
      string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), s);
      return Directory.Exists(home) ? home : null;
    }

    static IntPtr FindView(IntPtr h) {
      IntPtr v = IntPtr.Zero;
      Win.EnumChildWindows(h, delegate(IntPtr c, IntPtr l) { if (Win.Class(c) == "SHELLDLL_DefView" && Win.IsWindowVisible(c)) { v = c; return false; } return true; }, IntPtr.Zero);
      return v;
    }
    static bool Holds(RECT r, int x, int y) { return x >= r.l && x < r.r && y >= r.t && y < r.b; }
    static IntPtr DesktopWindow() {
      IntPtr found = IntPtr.Zero;
      Win.EnumWindows(delegate(IntPtr h, IntPtr l) { string c = Win.Class(h); if ((c == "Progman" || c == "WorkerW") && FindView(h) != IntPtr.Zero) { found = h; return false; } return true; }, IntPtr.Zero);
      return found;
    }
    // What's in front at this point that isn't Pane. Things that float over everything (the taskbar, widgets,
    // screen recorders' see-through sheets) are looked through: files live in ordinary windows.
    static IntPtr WindowAt(int x, int y, uint pane) {
      if (onlyDesktop) return DesktopWindow();
      IntPtr found = IntPtr.Zero;
      Win.EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!Win.IsWindowVisible(h) || Win.IsIconic(h) || Win.Cloaked(h) || Win.Pid(h) == pane) return true;
        long ex = Win.Ex(h);
        if ((ex & Win.WS_EX_TRANSPARENT) != 0 || ((ex & 8) != 0 && (ex & (Win.WS_EX_TOOLWINDOW | Win.WS_EX_NOACTIVATE)) != 0)) return true;
        string c = Win.Class(h);
        if (c == "Progman" || c == "WorkerW") { if (FindView(h) == IntPtr.Zero) return true; found = h; return false; }
        if (!Holds(Win.Frame(h), x, y)) return true;
        found = h; return false;
      }, IntPtr.Zero);
      return found;
    }

    static readonly CacheRequest ask = Ask();
    static CacheRequest Ask() {
      var c = new CacheRequest { AutomationElementMode = AutomationElementMode.None, TreeScope = TreeScope.Element };
      c.Add(AutomationElement.NameProperty); c.Add(AutomationElement.BoundingRectangleProperty); c.Add(AutomationElement.AutomationIdProperty); c.Add(SelectionItemPattern.IsSelectedProperty);
      return c;
    }
    static readonly Condition rows = new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.DataItem));

    static List<Hit> Look(IntPtr top, out bool desktop, bool fresh) {
      string cls = Win.Class(top);
      desktop = cls == "Progman" || cls == "WorkerW";
      IntPtr tab = IntPtr.Zero;
      if (cls == "CabinetWClass") for (IntPtr c = IntPtr.Zero; (c = Win.FindWindowExW(top, c, "ShellTabWindowClass", null)) != IntPtr.Zero; ) if (Win.IsWindowVisible(c)) { tab = c; break; }
      IntPtr view = desktop || cls == "CabinetWClass" || cls == "#32770" ? FindView(tab != IntPtr.Zero ? tab : top) : IntPtr.Zero;
      if (view == IntPtr.Zero) return new List<Hit>();
      long now = Stopwatch.GetTimestamp();
      if (!fresh && last != null && last.View == view && now - last.At < Stopwatch.Frequency * 3 / 10) return last.Hits;
      var hits = new List<Hit>();
      var items = desktop ? DesktopItems() : cls == "CabinetWClass" ? ExplorerItems(top, tab) : DialogItems(top);
      var byName = new Dictionary<string, List<int>>(StringComparer.CurrentCultureIgnoreCase);
      for (int i = 0; i < items.Count; i++) {
        string p = items[i].Path;
        if (items[i].Name == null || p == null || p.StartsWith("::") || p.IndexOf('\\') < 0) continue;
        foreach (string n in new[] { items[i].Name, Path.GetFileNameWithoutExtension(p) }.Distinct()) { List<int> l; if (!byName.TryGetValue(n, out l)) byName[n] = l = new List<int>(); l.Add(i); }
      }
      RECT vr; Win.GetWindowRect(view, out vr);
      var clip = new Rect(vr.l, vr.t, Math.Max(0, vr.W), Math.Max(0, vr.H));
      AutomationElementCollection found;
      var root = AutomationElement.FromHandle(view); // before asking for bare facts only: this one has to stay a live thing to ask
      using (ask.Activate()) found = root.FindAll(TreeScope.Descendants, rows);
      foreach (AutomationElement e in found) {
        Rect r = e.Cached.BoundingRectangle;
        List<int> l;
        if (r.IsEmpty || !r.IntersectsWith(clip) || !byName.TryGetValue(e.Cached.Name ?? "", out l)) continue;
        int at = l[0], want;
        // Two files that read the same (a.png and a.jpg with endings hidden): the row's own number tells them apart.
        if (l.Count > 1 && int.TryParse(e.Cached.AutomationId, out want) && l.Contains(want)) at = want;
        else if (l.Count > 1) l.RemoveAt(0);
        object sel = e.GetCachedPropertyValue(SelectionItemPattern.IsSelectedProperty, true);
        hits.Add(new Hit { Path = items[at].Path, At = Rect.Intersect(r, clip), Selected = sel is bool && (bool)sel });
      }
      last = new Seen { View = view, At = now, Hits = hits };
      return hits;
    }
    static Obj Frame(Hit h) { return new Obj("path", h.Path, "x", h.At.X, "y", h.At.Y, "w", h.At.Width, "h", h.At.Height, "dir", Directory.Exists(h.Path)); }

    public static void Serve(uint pane) {
      var input = IO.In();
      string line;
      while ((line = input.ReadLine()) != null) {
        Obj answer = new Obj();
        try {
          bool many = line.StartsWith("items ");
          var p = (many ? line.Substring(6) : line).Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries).Select(delegate(string s) { return double.Parse(s, System.Globalization.CultureInfo.InvariantCulture); }).ToArray();
          if (p.Length >= 2) {
            IntPtr top = WindowAt((int)p[0], (int)p[1], pane);
            bool desktop = false;
            var hits = top == IntPtr.Zero ? new List<Hit>() : Look(top, out desktop, many);
            if (many) answer = new Obj("desktop", desktop, "selected", hits.Where(delegate(Hit h) { return h.Selected; }).Select(delegate(Hit h) { return (object)h.Path; }).ToList(), "items", hits.Select(delegate(Hit h) { return (object)Frame(h); }).ToList());
            else {
              var hit = hits.LastOrDefault(delegate(Hit h) { return h.At.Contains(p[0], p[1]); });
              if (hit != null) { answer = Frame(hit); answer["desktop"] = desktop; }
            }
          }
        } catch (Exception e) { if (Environment.GetEnvironmentVariable("PANE_DEBUG") != null) answer = new Obj("error", e.ToString()); }
        IO.Line(answer);
      }
    }
  }

  // ---------- windows: Plugin's eyes ----------
  static class Apps {
    static readonly Dictionary<IntPtr, uint> down = new Dictionary<IntPtr, uint>(); // windows minimized from here
    static List<KeyValuePair<IntPtr, uint>> All(uint pane) {
      var l = new List<KeyValuePair<IntPtr, uint>>();
      Win.EnumWindows(delegate(IntPtr h, IntPtr p) { if (Win.IsAppWindow(h)) { uint pid = Win.AppPid(h); if (pid != pane) l.Add(new KeyValuePair<IntPtr, uint>(h, pid)); } return true; }, IntPtr.Zero);
      return l;
    }
    static void Hide(IntPtr h, uint pid) { if (Win.IsIconic(h)) return; down[h] = pid; Win.ShowWindowAsync(h, 7); } // minimized, and nothing else comes forward
    public static void Serve(uint pane) {
      var input = IO.In();
      string line;
      while ((line = input.ReadLine()) != null) {
        var parts = line.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries).ToList();
        int n = 0;
        if (parts.Count > 0 && int.TryParse(parts[0], out n)) parts.RemoveAt(0);
        if (parts.Count == 0) continue;
        string cmd = parts[0];
        var pids = new HashSet<uint>(parts.Skip(1).Select(delegate(string s) { uint v; uint.TryParse(s, out v); return v; }));
        Obj r;
        try {
          if (cmd == "w") {
            var w = new List<object>();
            foreach (var k in All(pane)) {
              RECT f = Win.Frame(k.Key);
              if (Win.IsIconic(k.Key) || f.W < 60 || f.H < 40) continue;
              w.Add(new Obj("pid", k.Value, "x", f.l, "y", f.t, "w", f.W, "h", f.H, "title", Win.Title(k.Key), "owner", Win.AppName(Win.Exe(k.Value)) ?? ""));
            }
            r = new Obj("w", w);
          } else if (cmd == "a") {
            var a = new List<object>();
            uint front = Win.AppPid(Win.GetForegroundWindow());
            foreach (var g in All(pane).GroupBy(delegate(KeyValuePair<IntPtr, uint> k) { return k.Value; })) {
              string exe = Win.Exe(g.Key);
              if (exe == null) continue;
              a.Add(new Obj("pid", g.Key, "bundle", exe.ToLowerInvariant(), "name", Win.AppName(exe), "path", exe, "active", g.Key == front, "hwnd", g.First().Key.ToInt64(), "hidden", g.All(delegate(KeyValuePair<IntPtr, uint> k) { return Win.IsIconic(k.Key); })));
            }
            r = new Obj("a", a);
          } else if (cmd == "hide") {
            foreach (var k in All(pane)) if (pids.Contains(k.Value)) Hide(k.Key, k.Value);
            r = new Obj("ok", true);
          } else if (cmd == "unhide") {
            foreach (var k in down.Where(delegate(KeyValuePair<IntPtr, uint> d) { return pids.Contains(d.Value); }).ToList()) { if (Win.IsIconic(k.Key)) Win.ShowWindowAsync(k.Key, 4); down.Remove(k.Key); } // back as it was, without the focus
            r = new Obj("ok", true);
          } else if (cmd == "only") {
            var hid = new HashSet<uint>();
            foreach (var k in All(pane)) if (!pids.Contains(k.Value) && !Win.IsIconic(k.Key)) { Hide(k.Key, k.Value); hid.Add(k.Value); }
            r = new Obj("hid", hid.Select(delegate(uint u) { return (object)u; }).ToList());
          } else r = new Obj("error", "unknown command");
        } catch (Exception e) { r = new Obj("error", e.Message); }
        r["n"] = n;
        IO.Line(r);
      }
    }
  }

  // ---------- wifi: Plugin's "join a network" ----------
  static class Wifi {
    public static async Task Run(string what) {
      // With nobody signed in to say yes, Windows can leave this question open for good.
      var asked = Windows.Devices.WiFi.WiFiAdapter.RequestAccessAsync().AsTask();
      await Task.WhenAny(asked, Task.Delay(6000));
      bool named = asked.IsCompleted && asked.Result == Windows.Devices.WiFi.WiFiAccessStatus.Allowed; // Windows 11 asks for Location first, like a Mac
      var ifs = new List<object>(); var nets = new List<object>(); var seen = new HashSet<string>();
      var all = named ? (await Windows.Devices.WiFi.WiFiAdapter.FindAllAdaptersAsync()).ToList() : new List<Windows.Devices.WiFi.WiFiAdapter>();
      if (what == "join") {
        var q = Json.Parse(IO.In().ReadLine() ?? "{}");
        string ssid = Json.S(q, "ssid"), dev = Json.S(q, "device"), pw = Json.S(q, "password");
        var a = all.FirstOrDefault(delegate(Windows.Devices.WiFi.WiFiAdapter x) { return x.NetworkAdapter.NetworkAdapterId.ToString() == dev; }) ?? all.FirstOrDefault();
        if (a == null) throw new Stop(named ? "This PC has no Wi-Fi." : "Windows won't let Pane see Wi-Fi. Turn on Location for desktop apps in Settings.");
        await a.ScanAsync();
        var net = a.NetworkReport.AvailableNetworks.Where(delegate(Windows.Devices.WiFi.WiFiAvailableNetwork x) { return x.Ssid == ssid; }).OrderByDescending(delegate(Windows.Devices.WiFi.WiFiAvailableNetwork x) { return x.NetworkRssiInDecibelMilliwatts; }).FirstOrDefault();
        if (net == null) throw new Stop("Couldn’t find " + ssid + ". Move closer, or check the name.");
        Windows.Devices.WiFi.WiFiConnectionResult r;
        if (string.IsNullOrEmpty(pw)) r = await a.ConnectAsync(net, Windows.Devices.WiFi.WiFiReconnectionKind.Automatic);
        else r = await a.ConnectAsync(net, Windows.Devices.WiFi.WiFiReconnectionKind.Automatic, new Windows.Security.Credentials.PasswordCredential { Password = pw });
        if (r.ConnectionStatus == Windows.Devices.WiFi.WiFiConnectionStatus.InvalidCredential) throw new Stop("Wrong password for " + ssid + ".");
        if (r.ConnectionStatus != Windows.Devices.WiFi.WiFiConnectionStatus.Success) throw new Stop("Couldn’t join " + ssid + ".");
        IO.Line(new Obj("ok", true, "ssid", ssid, "device", a.NetworkAdapter.NetworkAdapterId.ToString()));
        return;
      }
      foreach (var a in all) {
        string id = a.NetworkAdapter.NetworkAdapterId.ToString(), on = "";
        try { var p = await a.NetworkAdapter.GetConnectedProfileAsync(); if (p != null && p.IsWlanConnectionProfile) on = p.WlanConnectionProfileDetails.GetConnectedSsid(); } catch { }
        ifs.Add(new Obj("device", id, "ssid", on, "on", true));
        try { await a.ScanAsync(); } catch { }
        foreach (var n in a.NetworkReport.AvailableNetworks.OrderByDescending(delegate(Windows.Devices.WiFi.WiFiAvailableNetwork x) { return x.NetworkRssiInDecibelMilliwatts; })) {
          if (n.Ssid.Length > 0 && !seen.Add(n.Ssid)) continue;
          var auth = n.SecuritySettings.NetworkAuthenticationType;
          nets.Add(new Obj("ssid", n.Ssid, "rssi", Math.Round(n.NetworkRssiInDecibelMilliwatts), "secure", auth != Windows.Networking.Connectivity.NetworkAuthenticationType.Open80211 && auth != Windows.Networking.Connectivity.NetworkAuthenticationType.None, "device", id));
        }
      }
      IO.Line(new Obj("wifi", ifs, "networks", nets, "named", named));
    }
  }

  // ---------- media: video and sound ----------
  static class Media {
    static async Task<StorageFile> Open(string p) { return await StorageFile.GetFileFromPathAsync(Path.GetFullPath(p)); }
    static async Task<StorageFile> Fresh(string p) { File.WriteAllBytes(p, new byte[0]); return await Open(p); }
    static string Temp(string ext) { return Path.Combine(Path.GetTempPath(), "pane-" + Guid.NewGuid().ToString("N") + "." + ext); }
    static uint Even(double v) { return (uint)Math.Max(2, Math.Floor(v / 2) * 2); }
    static double Progressed = -1;
    static IProgress<double> Report(double from, double share) {
      return new Direct(delegate(double p) { double v = from + share * Math.Max(0, Math.Min(100, p)) / 100; if (v - Progressed >= 0.01 || v < Progressed) { Progressed = v; IO.Line(new Obj("progress", Math.Round(v, 3))); } });
    }
    class Direct : IProgress<double> { readonly Action<double> f; public Direct(Action<double> f) { this.f = f; } public void Report(double v) { f(v); } }

    class Info { public double Duration, Fps; public int W, H, Turn; public double VRate, ARate; public uint Rate, Channels; public bool Video, Audio; }
    static async Task<Info> Look(StorageFile f) {
      var i = new Info();
      var p = await MediaEncodingProfile.CreateFromFileAsync(f);
      if (p.Video != null && p.Video.Width > 0) {
        i.Video = true; i.W = (int)p.Video.Width; i.H = (int)p.Video.Height; i.VRate = p.Video.Bitrate;
        i.Fps = p.Video.FrameRate != null && p.Video.FrameRate.Denominator > 0 ? (double)p.Video.FrameRate.Numerator / p.Video.FrameRate.Denominator : 0;
        if (!(i.Fps > 1 && i.Fps < 1000)) i.Fps = 30;
        var v = await f.Properties.GetVideoPropertiesAsync();
        i.Duration = v.Duration.TotalSeconds; i.Turn = (int)v.Orientation;
        if (i.VRate <= 0 && v.Bitrate > 0) i.VRate = v.Bitrate;
      }
      if (p.Audio != null && p.Audio.SampleRate > 0) { i.Audio = true; i.ARate = p.Audio.Bitrate; i.Rate = p.Audio.SampleRate; i.Channels = p.Audio.ChannelCount; }
      if (i.Duration <= 0) i.Duration = (await f.Properties.GetMusicPropertiesAsync()).Duration.TotalSeconds;
      return i;
    }
    // Windows has no reader for AIFF or CAF; both are plain samples with a different front page.
    static string Readable(string path) {
      string e = Path.GetExtension(path).ToLowerInvariant();
      if (e != ".aiff" && e != ".aif" && e != ".caf") return path;
      string tmp = Temp("wav");
      Pcm.Read(path).Save(tmp, "wav");
      return tmp;
    }
    public static async Task<Obj> Probe(string input) {
      string src = Readable(input);
      try {
        var i = await Look(await Open(src));
        var o = new Obj("duration", i.Duration);
        if (i.Video) { bool side = i.Turn == 90 || i.Turn == 270; o["w"] = side ? i.H : i.W; o["h"] = side ? i.W : i.H; o["fps"] = Math.Round(i.Fps, 3); o["vRate"] = i.VRate; }
        if (i.Audio) { o["aRate"] = i.ARate; o["sampleRate"] = i.Rate; o["channels"] = i.Channels; }
        return o;
      } finally { if (src != input) File.Delete(src); }
    }

    static double LongSide(double q) { return q < 0.2 ? 960 : q < 0.45 ? 1280 : q < 0.7 ? 1920 : 0; }
    static uint AudioRate(double q) { return q < 0.25 ? 64000u : q < 0.5 ? 96000u : q < 0.75 ? 128000u : 160000u; }

    public static void Run(IDictionary<string, object> o) {
      string input = Json.S(o, "input"), src = Readable(input);
      try { Work(o, src).Wait(); } finally { if (src != input) try { File.Delete(src); } catch { } }
    }
    static async Task Work(IDictionary<string, object> o, string input) {
      string output = Json.S(o, "output"), format = Json.S(o, "format");
      string size = Json.S(o, "size");
      double q = Json.N(o, "quality", size == "smallest" ? 0.15 : size == "smaller" ? 0.55 : 1), vol = Json.N(o, "volume", 1);
      // Worked out by the editor (edit.js, mediaPlan), so its estimate and what comes out are the same sum.
      double asked = Json.N(o, "videoBits"), side0 = Json.N(o, "maxSide"), soundAsked = Json.N(o, "audioBits");
      string codec = Json.S(o, "codec"); if (codec != "hevc" && codec != "av1") codec = "h264";
      bool squeezed = asked > 0 || q < 0.999, mute = Json.B(o, "mute");
      bool audioOut = format == "m4a" || format == "wav" || format == "aiff" || format == "caf";
      var file = await Open(input);
      Info i;
      try { i = await Look(file); } catch { throw new Stop("Windows can't read this file."); }
      if (i.Duration <= 0) throw new Stop("Pane can't read this file.");
      double s = Math.Max(0, Json.N(o, "start")), e = Math.Min(i.Duration, Json.N(o, "end", i.Duration));
      if (e - s <= 0.05) throw new Stop("The clip is too short.");
      if (audioOut && !i.Audio) throw new Stop("This file has no sound.");
      if (!audioOut && !i.Video) throw new Stop("This file has no picture.");
      if (File.Exists(output)) File.Delete(output);
      if (audioOut) { await Sound(file, i, output, format, s, e, vol, squeezed, q); return; }

      bool side = i.Turn == 90 || i.Turn == 270;
      double W = side ? i.H : i.W, H = side ? i.W : i.H; // upright, as you see it
      var c = Json.A(o, "crop").Select(delegate(object v) { return System.Convert.ToDouble(v); }).ToArray();
      double cx = 0, cy = 0, cw = W, ch = H;
      bool cropped = c.Length == 4 && c[2] > 4 && c[3] > 4;
      if (cropped) { cx = Math.Max(0, Math.Min(c[0], W - 4)); cy = Math.Max(0, Math.Min(c[1], H - 4)); cw = Math.Min(c[2], W - cx); ch = Math.Min(c[3], H - cy); cropped = cw < W || ch < H; }
      int turn = (((int)Json.N(o, "rotate") % 360) + 360) % 360;
      bool fh = Json.B(o, "flipH"), fv = Json.B(o, "flipV");
      double ow = turn % 180 == 0 ? cw : ch, oh = turn % 180 == 0 ? ch : cw;

      if (format == "gif") { await Gif(input, file, i, W, H, cx, cy, cw, ch, turn, fh, fv, s, e, Json.N(o, "gifFps"), Json.N(o, "gifWidth", 1920), output); return; }

      bool drawn = cropped || turn != 0 || fh || fv || squeezed;
      if (!drawn && (vol >= 0.999 || mute || !i.Audio)) {
        // Only trimmed, muted or moved to another kind of file: the picture is copied as it is where it can be.
        try {
          var same = await MediaEncodingProfile.CreateFromFileAsync(file);
          same.Container = MediaEncodingProfile.CreateMp4(VideoEncodingQuality.Auto).Container;
          if (mute) same.Audio = null;
          var t = new MediaTranscoder { TrimStartTime = TimeSpan.FromSeconds(s), TrimStopTime = e < i.Duration - 0.01 ? TimeSpan.FromSeconds(e) : TimeSpan.Zero };
          var ready = await t.PrepareFileTranscodeAsync(file, await Fresh(output), same);
          if (ready.CanTranscode) { await ready.TranscodeAsync().AsTask(Report(0, 1)); if (new FileInfo(output).Length > 1000) { Brand(output, format); return; } }
        } catch { }
      }
      double cap = asked > 0 ? side0 : squeezed ? LongSide(q) : 0;
      if (cap > 0) {
        double k = Math.Min(1, Math.Min(cap / Math.Max(ow, oh), cap * 9 / 16 / Math.Min(ow, oh)));
        ow *= k; oh *= k;
      }
      uint rw = Even(ow), rh = Even(oh);
      if (rw < 48 || rh < 48) throw new Stop("That’s too small for a video. Make the crop bigger.");
      uint fps = (uint)Math.Max(1, Math.Round(i.Fps));
      double bits = squeezed ? Math.Max(300000, (double)rw * rh * fps * (0.025 + 0.2 * q)) : Math.Max(2000000, (double)rw * rh * fps * 0.2);
      if (squeezed && i.VRate > 0) bits = Math.Min(bits, Math.Max(300000, i.VRate * 0.95));
      if (asked > 0) bits = Math.Max(20000, asked);
      uint ar = squeezed ? AudioRate(q) : 192000;
      if (squeezed && i.ARate > 64000) ar = Math.Min(ar, (uint)Math.Max(64000, Math.Floor(i.ARate / 32000) * 32000));
      if (asked > 0 && soundAsked > 0) ar = (uint)soundAsked;
      Pcm sound = null;
      if (!mute && i.Audio) {
        // The sound first, as plain samples: trimmed, at its volume, and at a speed the AAC encoder takes.
        string wav = Temp("wav");
        try {
          var w = MediaEncodingProfile.CreateWav(AudioEncodingQuality.High);
          w.Audio = AudioEncodingProperties.CreatePcm(i.Rate == 48000 ? 48000u : 44100u, i.Channels == 1 ? 1u : 2u, 16);
          await Convert(file, wav, w, s, e < i.Duration - 0.01 ? e : 0, 0, 0);
          sound = Pcm.Read(wav);
          if (vol < 0.999) sound.Gain(Math.Max(0, vol));
        } finally { try { File.Delete(wav); } catch { } }
      }
      var shape = new Shape { W = i.W, H = i.H, Upright = i.Turn, Turn = turn, Cx = cx, Cy = cy, Cw = cw, Ch = ch, FlipH = fh, FlipV = fv, OutW = (int)rw, OutH = (int)rh };
      // The graphics card's encoder is many times faster. Where it won't take a size or a speed, Windows' own does.
      // One that doesn't know the finer settings is asked again without them.
      for (int go = 0; ; go++) {
        try { Movie.Save(input, output, shape, s, e, (int)fps, (uint)Math.Min(bits, 100000000), sound, Aac(ar), go % 2 == 0, codec, squeezed && go < 2); break; }
        catch (Exception x) {
          if (!(x is COMException || x is ArgumentException || x is NotSupportedException || x is NotImplementedException || x is InvalidCastException) || go == 3) throw;
          if (go == 1 && !squeezed) throw;
          if (Environment.GetEnvironmentVariable("PANE_DEBUG") != null) Console.Error.WriteLine("try " + go + ": " + x.Message);
          File.Delete(output);
        }
      }
      Brand(output, format);
    }
    // The AAC encoder takes four speeds only.
    static uint Aac(uint want) { return want <= 96000 ? 96000u : want <= 128000 ? 128000u : want <= 160000 ? 160000u : 192000u; }
    // MOV and M4V are the same kind of file as MP4; the first page says which it is.
    static void Brand(string path, string format) {
      if (format != "mov" && format != "m4v") return;
      using (var f = new FileStream(path, FileMode.Open, FileAccess.ReadWrite)) {
        var b = new byte[8]; f.Read(b, 0, 8);
        if (Encoding.ASCII.GetString(b, 4, 4) == "ftyp") f.Write(Encoding.ASCII.GetBytes(format == "mov" ? "qt  " : "M4V "), 0, 4);
      }
    }

    static async Task Sound(StorageFile file, Info i, string output, string format, double s, double e, double vol, bool squeezed, double q) {
      bool quiet = vol < 0.999;
      uint rate = i.Rate >= 8000 && i.Rate <= 192000 ? i.Rate : 44100, ch = i.Channels == 1 ? 1u : 2u;
      if (format == "m4a" && !quiet) { await Aac(file, output, s, e < i.Duration - 0.01 ? e : 0, squeezed ? AudioRate(q) : 192000, i, squeezed, 0, 1); return; }
      string wav = Temp("wav");
      try {
        var p = MediaEncodingProfile.CreateWav(AudioEncodingQuality.High);
        p.Audio = AudioEncodingProperties.CreatePcm(rate, ch, 16);
        await Convert(file, wav, p, s, e < i.Duration - 0.01 ? e : 0, 0, 0.7);
        var pcm = Pcm.Read(wav);
        if (quiet) pcm.Gain(vol);
        if (format != "m4a") { pcm.Save(output, format); return; }
        pcm.Save(wav, "wav");
        await Aac(await Open(wav), output, 0, 0, squeezed ? AudioRate(q) : 192000, i, squeezed, 0.7, 0.3);
      } finally { try { File.Delete(wav); } catch { } }
    }
    static async Task Aac(StorageFile file, string output, double s, double e, uint want, Info i, bool squeezed, double from, double share) {
      if (squeezed && i.ARate > 64000) want = Math.Min(want, (uint)Math.Max(64000, Math.Floor(i.ARate / 32000) * 32000));
      var p = MediaEncodingProfile.CreateM4a(AudioEncodingQuality.High);
      p.Audio = AudioEncodingProperties.CreateAac(i.Rate == 48000 ? 48000u : 44100u, 2, Aac(want));
      await Convert(file, output, p, s, e, from, share);
    }
    static async Task Convert(StorageFile file, string output, MediaEncodingProfile p, double s, double e, double from, double share) {
      var t = new MediaTranscoder { TrimStartTime = TimeSpan.FromSeconds(s), TrimStopTime = TimeSpan.FromSeconds(e), AlwaysReencode = true };
      var ready = await t.PrepareFileTranscodeAsync(file, await Fresh(output), p);
      if (!ready.CanTranscode) throw new Stop("Windows couldn't save this sound (" + ready.FailureReason + ").");
      await ready.TranscodeAsync().AsTask(Report(from, share));
    }

    static async Task<BitmapSource> Picture(Windows.Graphics.Imaging.ImageStream st) {
      using (st) {
        var ms = new MemoryStream(); st.Seek(0); await st.AsStreamForRead().CopyToAsync(ms); ms.Position = 0;
        try { return BitmapDecoder.Create(ms, BitmapCreateOptions.None, BitmapCacheOption.OnLoad).Frames[0]; }
        catch (NotSupportedException) { throw new NotSupportedException("Windows gave " + ms.Length + " bytes of " + st.ContentType + " for a frame of the video."); }
      }
    }
    static async Task<MediaComposition> Whole(StorageFile file) { var comp = new MediaComposition(); comp.Clips.Add(await MediaClip.CreateFromFileAsync(file)); return comp; }
    public static async Task Frame(string input, double at, string output) {
      var file = await Open(input);
      var i = await Look(file);
      bool side = i.Turn == 90 || i.Turn == 270;
      var comp = await Whole(file);
      double end = Math.Max(0, comp.Duration.TotalSeconds - 0.5 / i.Fps);
      Pictures.Save(await Picture(await comp.GetThumbnailAsync(TimeSpan.FromSeconds(Math.Min(at + Movie.Late(input), end)), side ? i.H : i.W, side ? i.W : i.H, VideoFramePrecision.NearestFrame)), output, "png", 1);
    }

    static async Task Gif(string input, StorageFile file, Info i, double W, double H, double cx, double cy, double cw, double ch, int turn, bool fh, bool fv, double s, double e, double fps, double maxW, string output) {
      fps = Math.Max(4, Math.Min(50, fps > 0 ? fps : i.Fps));
      double total = e - s;
      int count = Math.Max(1, (int)Math.Round(total * fps));
      if (count > 6000) throw new Stop("That clip is too long for a GIF. Trim it to under two minutes.");
      double ow = turn % 180 == 0 ? cw : ch, k = Math.Min(1, maxW / ow);
      // Asked for at the size it ends up, then cropped, turned and flipped here.
      int tw = Math.Max(1, (int)Math.Round(W * k)), th = Math.Max(1, (int)Math.Round(H * k));
      int x = Math.Min(tw - 1, (int)Math.Round(cx * k)), y = Math.Min(th - 1, (int)Math.Round(cy * k));
      int w = Math.Max(1, Math.Min(tw - x, (int)Math.Round(cw * k))), h = Math.Max(1, Math.Min(th - y, (int)Math.Round(ch * k)));
      int gw = turn % 180 == 0 ? w : h, gh = turn % 180 == 0 ? h : w;
      var comp = await Whole(file);
      double end = Math.Max(0, comp.Duration.TotalSeconds - 0.5 / i.Fps), late = Movie.Late(input);
      var m = Matrix.Identity; m.Rotate(turn); m.Scale(fh ? -1 : 1, fv ? -1 : 1);
      using (var gif = new GifWriter(output, gw, gh, 0, false)) {
        var px = new byte[gw * gh * 4];
        for (int at = 0; at < count; at += 12) {
          var times = new List<TimeSpan>();
          for (int j = at; j < Math.Min(count, at + 12); j++) times.Add(TimeSpan.FromSeconds(Math.Min(end, s + late + j / fps)));
          var shots = await comp.GetThumbnailsAsync(times, tw, th, VideoFramePrecision.NearestFrame);
          for (int j = 0; j < shots.Count; j++) {
            BitmapSource b = null;
            // Asked for many at once, Windows now and then leaves one empty. Asked again for just that one, it's there.
            for (int go = 0; b == null; go++) {
              try { b = await Picture(go == 0 ? shots[j] : await comp.GetThumbnailAsync(times[j], tw, th, VideoFramePrecision.NearestFrame)); }
              catch (NotSupportedException) { if (go == 3) throw; }
            }
            if (b.PixelWidth != tw || b.PixelHeight != th) b = new TransformedBitmap(b, new ScaleTransform((double)tw / b.PixelWidth, (double)th / b.PixelHeight));
            if (x != 0 || y != 0 || w != b.PixelWidth || h != b.PixelHeight) b = new CroppedBitmap(b, new Int32Rect(x, y, Math.Min(w, b.PixelWidth - x), Math.Min(h, b.PixelHeight - y)));
            if (!m.IsIdentity) b = new TransformedBitmap(b, new MatrixTransform(m));
            Pictures.Bgra(b, px, gw, gh);
            int n = at + j;
            gif.Add(px, (int)Math.Round((n + 1) * 100 / fps) - (int)Math.Round(n * 100 / fps));
          }
          IO.Line(new Obj("progress", Math.Round((double)Math.Min(count, at + 12) / count, 3)));
        }
      }
    }
  }

  // Plain samples, and the three kinds of file they come in.
  class Pcm {
    public int Rate, Channels; public byte[] Data; // 16-bit, little end first
    static uint BE(byte[] b, int i) { return (uint)(b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]); }
    static ulong BE8(byte[] b, int i) { return (ulong)BE(b, i) << 32 | BE(b, i + 4); }
    static double Extended(byte[] b, int i) { int ex = (b[i] & 127) << 8 | b[i + 1]; return BE8(b, i + 2) * Math.Pow(2, ex - 16383 - 63); }
    public static Pcm Read(string path) {
      var b = File.ReadAllBytes(path);
      string kind = Encoding.ASCII.GetString(b, 0, 4);
      int bits = 16, at = 0, len = 0, rate = 44100, ch = 2; bool big = false, flt = false;
      if (kind == "RIFF") {
        for (int i = 12; i + 8 <= b.Length; ) {
          string id = Encoding.ASCII.GetString(b, i, 4); int n = (int)Math.Min(BitConverter.ToUInt32(b, i + 4), (uint)(b.Length - i - 8));
          if (id == "fmt ") { ch = BitConverter.ToUInt16(b, i + 10); rate = BitConverter.ToInt32(b, i + 12); bits = BitConverter.ToUInt16(b, i + 22); flt = BitConverter.ToUInt16(b, i + 8) == 3; }
          if (id == "data") { at = i + 8; len = n; break; }
          i += 8 + n + (n & 1);
        }
      } else if (kind == "FORM") {
        big = true;
        for (int i = 12; i + 8 <= b.Length; ) {
          string id = Encoding.ASCII.GetString(b, i, 4); int n = (int)Math.Min(BE(b, i + 4), (uint)(b.Length - i - 8));
          if (id == "COMM") {
            ch = b[i + 8] << 8 | b[i + 9]; bits = b[i + 14] << 8 | b[i + 15]; rate = (int)Math.Round(Extended(b, i + 16));
            string c = n >= 22 ? Encoding.ASCII.GetString(b, i + 26, 4) : "NONE";
            if (c == "sowt") big = false; else if (c == "fl32" || c == "FL32") flt = true; else if (c != "NONE" && c != "twos") throw new Stop("Windows can't read this kind of AIFF.");
          }
          if (id == "SSND") { at = i + 16 + (int)BE(b, i + 8); len = n - 8; }
          i += 8 + n + (n & 1);
        }
      } else if (kind == "caff") {
        for (int i = 8; i + 12 <= b.Length; ) {
          string id = Encoding.ASCII.GetString(b, i, 4); long n = (long)BE8(b, i + 4); if (n < 0 || n > b.Length - i - 12) n = b.Length - i - 12;
          if (id == "desc") {
            if (Encoding.ASCII.GetString(b, i + 20, 4) != "lpcm") throw new Stop("Windows can't read this kind of CAF.");
            rate = (int)BitConverter.Int64BitsToDouble((long)BE8(b, i + 12)); uint f = BE(b, i + 24); flt = (f & 1) != 0; big = (f & 2) == 0; ch = (int)BE(b, i + 36); bits = (int)BE(b, i + 40);
          }
          if (id == "data") { at = i + 16; len = (int)n - 4; break; }
          i += 12 + (int)n;
        }
      }
      if (len <= 0 || ch < 1 || bits < 8) throw new Stop("This file has no sound.");
      int by = bits / 8, count = Math.Min(len, b.Length - at) / by;
      var d = new byte[count * 2];
      for (int i = 0; i < count; i++) {
        int p = at + i * by, v;
        if (flt && by == 4) { var x = new[] { b[p], b[p + 1], b[p + 2], b[p + 3] }; if (big) Array.Reverse(x); v = (int)(Math.Max(-1, Math.Min(1, BitConverter.ToSingle(x, 0))) * 32767); }
        else if (by == 1) v = (kind == "RIFF" ? b[p] - 128 : (sbyte)b[p]) << 8;
        else { int hi = big ? p : p + by - 1, lo = big ? p + 1 : p + by - 2; v = (short)(b[hi] << 8 | b[lo]); }
        d[i * 2] = (byte)v; d[i * 2 + 1] = (byte)(v >> 8);
      }
      return new Pcm { Rate = rate, Channels = ch, Data = d };
    }
    public void Gain(double g) { for (int i = 0; i + 1 < Data.Length; i += 2) { int v = (int)Math.Round((short)(Data[i] | Data[i + 1] << 8) * g); v = Math.Max(-32768, Math.Min(32767, v)); Data[i] = (byte)v; Data[i + 1] = (byte)(v >> 8); } }
    public void Save(string path, string format) {
      using (var f = new BinaryWriter(File.Create(path))) {
        Action<string> tag = delegate(string s) { f.Write(Encoding.ASCII.GetBytes(s)); };
        Action<long, int> be = delegate(long v, int n) { for (int i = n - 1; i >= 0; i--) f.Write((byte)(v >> (8 * i))); };
        int block = Channels * 2, n2 = Data.Length;
        if (format == "wav") {
          tag("RIFF"); f.Write(36 + n2); tag("WAVEfmt "); f.Write(16); f.Write((short)1); f.Write((short)Channels); f.Write(Rate); f.Write(Rate * block); f.Write((short)block); f.Write((short)16); tag("data"); f.Write(n2); f.Write(Data);
        } else if (format == "caf") {
          tag("caff"); be(1, 2); be(0, 2); tag("desc"); be(32, 8); be(BitConverter.DoubleToInt64Bits(Rate), 8); tag("lpcm"); be(2, 4); be(block, 4); be(1, 4); be(Channels, 4); be(16, 4); tag("data"); be(n2 + 4, 8); be(0, 4); f.Write(Data);
        } else {
          tag("FORM"); be(46 + n2, 4); tag("AIFFCOMM"); be(18, 4); be(Channels, 2); be(n2 / block, 4); be(16, 2);
          int ex = (int)Math.Floor(Math.Log(Rate, 2)); be(16383 + ex, 2); be((long)(ulong)(Rate * Math.Pow(2, 63 - ex)), 8);
          tag("SSND"); be(n2 + 8, 4); be(0, 8);
          var d = new byte[n2]; for (int i = 0; i + 1 < n2; i += 2) { d[i] = Data[i + 1]; d[i + 1] = Data[i]; }
          f.Write(d);
        }
      }
    }
  }

  // ---------- pictures ----------
  static class Pictures {
    static BitmapDecoder Read(string path) {
      using (var f = File.OpenRead(path)) return BitmapDecoder.Create(new MemoryStream(ReadAll(f)), BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
    }
    static byte[] ReadAll(Stream s) { var ms = new MemoryStream(); s.CopyTo(ms); return ms.ToArray(); }
    public static string Size(string path) {
      try { using (var f = File.OpenRead(path)) { var d = BitmapDecoder.Create(f, BitmapCreateOptions.DelayCreation | BitmapCreateOptions.IgnoreColorProfile, BitmapCacheOption.None); var b = d.Frames.OrderByDescending(delegate(BitmapFrame x) { return x.PixelWidth; }).First(); int o = Orientation(b); return o >= 5 ? b.PixelHeight + " " + b.PixelWidth : b.PixelWidth + " " + b.PixelHeight; } } catch { return ""; }
    }
    static int Orientation(BitmapFrame b) {
      try { var m = b.Metadata as BitmapMetadata; object v = m == null ? null : m.GetQuery("System.Photo.Orientation"); return v is ushort ? (ushort)v : 1; } catch { return 1; }
    }
    static BitmapSource Upright(BitmapFrame b) {
      Matrix m = Matrix.Identity;
      switch (Orientation(b)) { case 2: m.Scale(-1, 1); break; case 3: m.Rotate(180); break; case 4: m.Scale(1, -1); break; case 5: m.Rotate(90); m.Scale(-1, 1); break; case 6: m.Rotate(90); break; case 7: m.Rotate(270); m.Scale(-1, 1); break; case 8: m.Rotate(270); break; default: return b; }
      return new TransformedBitmap(b, new MatrixTransform(m));
    }
    public static byte[] Bgra(BitmapSource b) { var px = new byte[b.PixelWidth * b.PixelHeight * 4]; Bgra(b, px, b.PixelWidth, b.PixelHeight); return px; }
    public static void Bgra(BitmapSource b, byte[] px, int w, int h) {
      if (b.Format != PixelFormats.Bgra32) b = new FormatConvertedBitmap(b, PixelFormats.Bgra32, null, 0);
      b.CopyPixels(new Int32Rect(0, 0, Math.Min(w, b.PixelWidth), Math.Min(h, b.PixelHeight)), px, w * 4, 0);
    }
    public static void Save(BitmapSource b, string path, string type, double quality) {
      BitmapEncoder e;
      if (type == "gif") { using (var g = new GifWriter(path, b.PixelWidth, b.PixelHeight, -1, true)) g.Add(Bgra(b), 0); return; }
      if (type == "jpg" || type == "bmp") b = OnWhite(b);
      if (type == "jpg") e = new JpegBitmapEncoder { QualityLevel = (int)Math.Round(Math.Max(0.01, Math.Min(1, quality)) * 100) };
      else if (type == "tiff") e = new TiffBitmapEncoder { Compression = TiffCompressOption.Lzw };
      else if (type == "bmp") e = new BmpBitmapEncoder();
      else if (type == "png") e = new PngBitmapEncoder();
      else throw new Stop("Windows can't write that kind of picture.");
      e.Frames.Add(BitmapFrame.Create(b));
      using (var f = File.Create(path)) e.Save(f);
    }
    static BitmapSource OnWhite(BitmapSource b) {
      var px = Bgra(b);
      for (int i = 0; i < px.Length; i += 4) { int a = px[i + 3]; for (int c = 0; c < 3; c++) px[i + c] = (byte)((px[i + c] * a + 255 * (255 - a) + 127) / 255); px[i + 3] = 255; }
      return new FormatConvertedBitmap(BitmapSource.Create(b.PixelWidth, b.PixelHeight, b.DpiX, b.DpiY, PixelFormats.Bgra32, null, px, b.PixelWidth * 4), PixelFormats.Bgr24, null, 0);
    }
    public static void Convert(IDictionary<string, object> o) {
      string input = Json.S(o, "input");
      BitmapDecoder d;
      try { d = Read(input); } catch {
        string ext = Path.GetExtension(input).ToLowerInvariant();
        throw new Stop(ext == ".heic" || ext == ".heif" ? "Windows needs its free HEIF Image Extensions to open HEIC photos. Get them from the Microsoft Store." : ext == ".avif" ? "Windows needs its free AV1 Video Extension to open this." : "Windows can't read this picture.");
      }
      var b = d.Frames.OrderByDescending(delegate(BitmapFrame x) { return x.PixelWidth; }).First();
      Save(Upright(b), Json.S(o, "output"), Json.S(o, "type"), Json.N(o, "quality", 0.92));
    }

    static object Ask(BitmapFrame f, string q) { try { var m = f.Metadata as BitmapMetadata; return m == null ? null : m.GetQuery(q); } catch { return null; } }
    static int Num(object v) { try { return v == null ? 0 : System.Convert.ToInt32(v); } catch { return 0; } }
    public static Obj Frames(string input, string dir) {
      BitmapDecoder d;
      try { d = Read(input); } catch { throw new Stop("Windows can't read this picture."); }
      int n = d.Frames.Count, max = Math.Min(n, 600);
      if (n <= 1) return new Obj("count", n);
      var list = new List<object>();
      bool gif = d is GifBitmapDecoder;
      int W = 0, H = 0, loop = 0;
      byte[] canvas = null, before = null;
      if (gif) {
        try { var m = d.Metadata; W = Num(m.GetQuery("/logscrdesc/Width")); H = Num(m.GetQuery("/logscrdesc/Height")); var app = m.GetQuery("/appext/Data") as byte[]; if (app != null && app.Length >= 4) loop = app[2] | app[3] << 8; } catch { }
        if (W <= 0 || H <= 0) { W = d.Frames.Max(delegate(BitmapFrame f) { return f.PixelWidth; }); H = d.Frames.Max(delegate(BitmapFrame f) { return f.PixelHeight; }); }
        canvas = new byte[W * H * 4];
      }
      for (int i = 0; i < max; i++) {
        var f = d.Frames[i];
        BitmapSource b = f;
        double delay = 0;
        if (gif) { // each frame only holds what changed: draw it over what was there, the way a browser does
          int x = Num(Ask(f, "/imgdesc/Left")), y = Num(Ask(f, "/imgdesc/Top")), how = Num(Ask(f, "/grctlext/Disposal"));
          delay = Num(Ask(f, "/grctlext/Delay")) / 100.0;
          if (how == 3) before = (byte[])canvas.Clone();
          var px = Bgra(f); int w = f.PixelWidth, h = f.PixelHeight;
          for (int r = 0; r < h && r + y < H; r++) for (int c = 0; c < w && c + x < W; c++) { int p = (r * w + c) * 4; if (px[p + 3] > 0) Buffer.BlockCopy(px, p, canvas, ((r + y) * W + c + x) * 4, 4); }
          b = BitmapSource.Create(W, H, 96, 96, PixelFormats.Bgra32, null, (byte[])canvas.Clone(), W * 4);
          if (how == 2) for (int r = 0; r < h && r + y < H; r++) Array.Clear(canvas, ((r + y) * W + x) * 4, Math.Min(w, W - x) * 4);
          else if (how == 3) canvas = before;
        }
        string path = Path.Combine(dir, i + ".png");
        Save(b, path, "png", 1);
        list.Add(new Obj("path", path, "w", b.PixelWidth, "h", b.PixelHeight, "delay", delay, "dpi", gif ? 72 : Math.Round(b.DpiX)));
      }
      return new Obj("count", n, "frames", list, "loop", loop, "partial", n > max);
    }

    public static void Assemble(IDictionary<string, object> o) {
      string type = Json.S(o, "type"), output = Json.S(o, "output");
      var frames = Json.A(o, "frames").Cast<IDictionary<string, object>>().ToList();
      if (frames.Count == 0) throw new Stop("Bad options.");
      if (File.Exists(output)) File.Delete(output);
      if (type == "tiff") {
        var e = new TiffBitmapEncoder { Compression = TiffCompressOption.Lzw };
        foreach (var f in frames) {
          BitmapSource b = Read(Json.S(f, "path")).Frames[0];
          double dpi = Json.N(f, "dpi", 72); if (dpi > 0 && Math.Abs(dpi - b.DpiX) > 0.5) b = BitmapSource.Create(b.PixelWidth, b.PixelHeight, dpi, dpi, PixelFormats.Bgra32, null, Bgra(b), b.PixelWidth * 4);
          e.Frames.Add(BitmapFrame.Create(b));
        }
        using (var s = File.Create(output)) e.Save(s);
      } else if (type == "gif") {
        var all = frames.Select(delegate(IDictionary<string, object> f) { return Json.S(f, "path"); }).ToList();
        int w = 0, h = 0; bool clear = false;
        foreach (string p in all) { var b = Read(p).Frames[0]; w = Math.Max(w, b.PixelWidth); h = Math.Max(h, b.PixelHeight); if (!clear) { var px = Bgra(b); for (int i = 3; i < px.Length; i += 4) if (px[i] < 128) { clear = true; break; } } }
        using (var g = new GifWriter(output, w, h, (int)Json.N(o, "loop"), clear)) for (int i = 0; i < all.Count; i++) { var px = new byte[w * h * 4]; Bgra(Read(all[i]).Frames[0], px, w, h); g.Add(px, (int)Math.Round(Math.Max(0.02, Json.N(frames[i], "delay", 0.1)) * 100)); }
      } else throw new Stop("Pane can't write that kind of picture with frames.");
    }
  }

  // GIF89a, one frame at a time, from BGRA pixels: the same writer as the Mac's, line for line where it matters.
  // Each frame gets its own 255 colors with dithering, and pixels that didn't change are left see-through. A GIF
  // that's see-through itself can't work that way: there, every frame is drawn whole and cleared after.
  class GifWriter : IDisposable {
    readonly FileStream file; readonly int w, h; readonly bool clear;
    byte[] shown; byte[] waiting; int held;
    public GifWriter(string path, int width, int height, int loop, bool clear) { // loop: 0 forever, -1 a still picture
      if (width > 65535 || height > 65535) throw new Stop("That's too big for a GIF.");
      file = File.Create(path); w = width; h = height; this.clear = clear;
      Put(Encoding.ASCII.GetBytes("GIF89a")); Put(Le(w)); Put(Le(h)); Put(0x70, 0, 0);
      if (loop >= 0) { Put(0x21, 0xFF, 11); Put(Encoding.ASCII.GetBytes("NETSCAPE2.0")); Put(3, 1); Put(Le(loop)); Put(0); }
    }
    static byte[] Le(int v) { return new[] { (byte)v, (byte)(v >> 8) }; }
    void Put(params byte[] b) { file.Write(b, 0, b.Length); }
    public void Dispose() { Flush(); Put(0x3B); file.Dispose(); }
    void Flush() { // a frame waits until the next one comes, in case it only has to stay up longer
      if (waiting == null) return;
      waiting[4] = (byte)held; waiting[5] = (byte)(held >> 8);
      Put(waiting); waiting = null;
    }
    public void Add(byte[] px, int delay) {
      bool first = shown == null;
      var changed = new bool[w * h];
      int x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
        int i = y * w + x, p = i * 4;
        if (clear) { if (px[p + 3] < 128) continue; }
        else if (!first && Math.Abs(px[p] - shown[p]) <= 2 && Math.Abs(px[p + 1] - shown[p + 1]) <= 2 && Math.Abs(px[p + 2] - shown[p + 2]) <= 2) continue; // video noise, not movement
        changed[i] = true;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 < 0 && !clear && held + delay <= 65535) { held += delay; return; }
      if (x1 < 0) { x0 = y0 = x1 = y1 = 0; }
      Flush();
      if (first) shown = (byte[])px.Clone();
      int bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      var pal = Palette(px, changed, x0, y0, bw, bh);
      int colors = pal.Length / 3;
      var cache = new short[1 << 18]; for (int i = 0; i < cache.Length; i++) cache[i] = -1;
      var o = new byte[bw * bh]; for (int i = 0; i < o.Length; i++) o[i] = 255; // 255 is see-through
      int[] cur = new int[(bw + 2) * 3], next = new int[(bw + 2) * 3];
      for (int y = 0; y < bh; y++) {
        for (int x = 0; x < bw; x++) {
          int i = (y + y0) * w + x + x0, p = i * 4;
          if (!changed[i]) continue;
          shown[p] = px[p]; shown[p + 1] = px[p + 1]; shown[p + 2] = px[p + 2];
          int e = (x + 1) * 3;
          int r = Fit(px[p + 2] + cur[e] / 16), g = Fit(px[p + 1] + cur[e + 1] / 16), b = Fit(px[p] + cur[e + 2] / 16);
          int key = (r >> 2) << 12 | (g >> 2) << 6 | b >> 2, n = cache[key];
          if (n < 0) {
            int best = int.MaxValue;
            for (int c = 0; c < colors; c++) { int dr = r - pal[c * 3], dg = g - pal[c * 3 + 1], db = b - pal[c * 3 + 2], d = 2 * dr * dr + 4 * dg * dg + 3 * db * db; if (d < best) { best = d; n = c; } }
            cache[key] = (short)n;
          }
          o[y * bw + x] = (byte)n;
          for (int c = 0; c < 3; c++) { int v = ((c == 0 ? r : c == 1 ? g : b) - pal[n * 3 + c]) * 7 / 8; cur[e + 3 + c] += v * 7; next[e - 3 + c] += v * 3; next[e + c] += v * 5; next[e + 3 + c] += v; }
        }
        var t = cur; cur = next; next = t; Array.Clear(next, 0, next.Length);
      }
      var m = new MemoryStream();
      Action<byte[]> add = delegate(byte[] b) { m.Write(b, 0, b.Length); };
      add(new byte[] { 0x21, 0xF9, 4, (byte)(clear ? 0x09 : 0x05), 0, 0, 255, 0, 0x2C }); add(Le(x0)); add(Le(y0)); add(Le(bw)); add(Le(bh)); add(new byte[] { 0x87 }); add(pal); add(new byte[768 - pal.Length]); Lzw(o, m);
      waiting = m.ToArray(); held = delay;
    }
    static int Fit(int v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

    struct Bin { public int N; public double R, G, B; public double At(int a) { return a == 0 ? R : a == 1 ? G : B; } }
    class Box { public int Lo, Hi, Axis; public double Score; }
    static Box Measure(Bin[] u, int lo, int hi) {
      double n = 0; var sum = new double[3]; var sq = new double[3];
      for (int i = lo; i < hi; i++) { double m = u[i].N; n += m; for (int a = 0; a < 3; a++) { double c = u[i].At(a); sum[a] += c * m; sq[a] += c * c * m; } }
      int axis = 0; double best = -1;
      for (int a = 0; a < 3; a++) { double s = sq[a] - sum[a] * sum[a] / n; if (s > best) { best = s; axis = a; } }
      return new Box { Lo = lo, Hi = hi, Axis = axis, Score = hi - lo > 1 ? best : -1 };
    }
    byte[] Palette(byte[] px, bool[] changed, int x0, int y0, int bw, int bh) {
      var bins = new Bin[1 << 18];
      for (int y = y0; y < y0 + bh; y++) for (int x = x0; x < x0 + bw; x++) {
        if (!changed[y * w + x]) continue;
        int p = (y * w + x) * 4, key = (px[p + 2] >> 2) << 12 | (px[p + 1] >> 2) << 6 | px[p] >> 2;
        bins[key].N++; bins[key].R += px[p + 2]; bins[key].G += px[p + 1]; bins[key].B += px[p];
      }
      var u = bins.Where(delegate(Bin b) { return b.N > 0; }).Select(delegate(Bin b) { return new Bin { N = b.N, R = b.R / b.N, G = b.G / b.N, B = b.B / b.N }; }).ToArray();
      if (u.Length == 0) return new byte[3];
      var boxes = new List<Box> { Measure(u, 0, u.Length) };
      while (boxes.Count < 255) {
        int k = 0; for (int i = 1; i < boxes.Count; i++) if (boxes[i].Score > boxes[k].Score) k = i;
        var box = boxes[k];
        if (box.Score <= 0) break;
        int axis = box.Axis;
        Array.Sort(u, box.Lo, box.Hi - box.Lo, Comparer<Bin>.Create(delegate(Bin a, Bin b) { return a.At(axis).CompareTo(b.At(axis)); }));
        long half = 0, seen = 0; for (int i = box.Lo; i < box.Hi; i++) half += u[i].N; half /= 2;
        int cut = box.Lo; while (cut < box.Hi - 1 && seen < half) { seen += u[cut].N; cut++; }
        cut = Math.Max(box.Lo + 1, cut);
        boxes[k] = Measure(u, box.Lo, cut); boxes.Add(Measure(u, cut, box.Hi));
      }
      var col = new double[boxes.Count][];
      for (int i = 0; i < col.Length; i++) { double n = 0; var s = new double[3]; for (int j = boxes[i].Lo; j < boxes[i].Hi; j++) { n += u[j].N; for (int a = 0; a < 3; a++) s[a] += u[j].At(a) * u[j].N; } col[i] = new[] { s[0] / n, s[1] / n, s[2] / n }; }
      for (int round = 0; round < 2; round++) {
        var n = new double[col.Length]; var s = new double[col.Length * 3];
        foreach (var b in u) {
          double best = double.MaxValue; int at = 0;
          for (int i = 0; i < col.Length; i++) { double dr = b.R - col[i][0], dg = b.G - col[i][1], db = b.B - col[i][2], d = 2 * dr * dr + 4 * dg * dg + 3 * db * db; if (d < best) { best = d; at = i; } }
          n[at] += b.N; for (int a = 0; a < 3; a++) s[at * 3 + a] += b.At(a) * b.N;
        }
        for (int i = 0; i < col.Length; i++) if (n[i] > 0) for (int a = 0; a < 3; a++) col[i][a] = s[i * 3 + a] / n[i];
      }
      return col.SelectMany(delegate(double[] c) { return c.Select(delegate(double v) { return (byte)Fit((int)Math.Round(v)); }); }).ToArray();
    }
    static void Lzw(byte[] px, Stream s) {
      var o = new List<byte>(px.Length / 2);
      int acc = 0, bits = 0, size = 9, next = 258;
      var table = new Dictionary<int, int>(4096);
      Action<int> put = delegate(int code) { acc |= code << bits; bits += size; while (bits >= 8) { o.Add((byte)acc); acc >>= 8; bits -= 8; } };
      put(256);
      int prefix = px[0];
      for (int i = 1; i < px.Length; i++) {
        int key = prefix << 8 | px[i], code;
        if (table.TryGetValue(key, out code)) { prefix = code; continue; }
        put(prefix); table[key] = next;
        if (next == 1 << size && size < 12) size++;
        next++;
        if (next == 4096) { put(256); table.Clear(); size = 9; next = 258; }
        prefix = px[i];
      }
      put(prefix);
      if (next == 1 << size && size < 12) size++;
      put(257);
      if (bits > 0) o.Add((byte)acc);
      s.WriteByte(8);
      for (int i = 0; i < o.Count; i += 255) { int n = Math.Min(255, o.Count - i); s.WriteByte((byte)n); s.Write(o.GetRange(i, n).ToArray(), 0, n); }
      s.WriteByte(0);
    }
  }
}
