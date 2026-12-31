// pane-grab on Windows: Grab's helper (tools/grab/). The same words in and out as native/pane-grab.m.
//
//   list '<json>'    Your recent files. "Added" is when Windows created the file where it is, which for a download or
//                    a copy is when it landed.
//   carry '<json>'   Puts files on the pointer: a real Windows drag, with no button held.
//   about <path>     How big a picture is: {"w","h"}, or {} when Windows can't read it.
//   trusted          Always yes: Windows has no permission for this.
//
// How carry works. Windows ends a drag when the button comes up, so Grab holds the button for you: it presses on a
// small window of its own under the pointer and starts an ordinary drag there. Until it's over, your next press is
// taken before any app sees it (the button is already down, as far as anyone knows) and its release goes through:
// that's the drop. Esc or a right-click puts the files back. However it ends, the button is always let go.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace PaneApp {
  static class Grab {
    [STAThread]
    static int Main(string[] a) {
      Win.RealPixels();
      string cmd = a.Length > 0 ? a[0] : "";
      if (cmd == "list" && a.Length > 1) { Find(Json.Parse(a[1])); return 0; }
      if (cmd == "carry" && a.Length > 1) return Carry.Run(Json.List(a[1]).Select(delegate(object o) { return (string)o; }).ToList());
      if (cmd == "about" && a.Length > 1) { About(a[1]); return 0; }
      if (cmd == "trusted") { IO.Line(new Obj("trusted", true)); return 0; }
      return 2;
    }

    // ---------- about ----------
    static void About(string path) {
      try {
        using (var s = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        using (var i = Image.FromStream(s, false, false)) {
          bool side = false; // a phone's photo, stored lying down
          try { side = BitConverter.ToUInt16(i.GetPropertyItem(0x112).Value, 0) > 4; } catch { }
          IO.Line(new Obj("w", side ? i.Height : i.Width, "h", side ? i.Width : i.Height));
        }
      } catch { IO.Line(new Obj()); }
    }

    // ---------- list ----------
    static readonly DateTime EPOCH = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    static double Ms(DateTime d) { return Math.Round((d - EPOCH).TotalMilliseconds); }
    static readonly HashSet<string> partial = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { ".crdownload", ".download", ".part", ".partial", ".opdownload", ".tmp" };
    static readonly HashSet<string> skip = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "node_modules", "AppData", "__pycache__", "venv", "$RECYCLE.BIN" };
    class Found { public string Path, Name; public double Size, Edited, Added; public bool Folder; }
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int StrCmpLogicalW(string a, string b);

    static void Find(IDictionary<string, object> o) {
      int depth = Math.Max(1, (int)Json.N(o, "depth", 1)), max = (int)Json.N(o, "max", 200);
      bool folders = Json.B(o, "folders");
      string order = Json.S(o, "order", "recent");
      var found = new Dictionary<string, Found>(StringComparer.OrdinalIgnoreCase);
      var unreadable = new List<object>();
      var clock = Stopwatch.StartNew(); // a huge folder never keeps the wheel waiting
      foreach (object d in Json.A(o, "dirs")) {
        string root = (string)d;
        int seen = 0;
        var next = new Queue<KeyValuePair<DirectoryInfo, int>>();
        try { new DirectoryInfo(root).EnumerateFileSystemInfos().FirstOrDefault(); if (!Directory.Exists(root)) throw new IOException(); } catch { unreadable.Add(root); continue; }
        next.Enqueue(new KeyValuePair<DirectoryInfo, int>(new DirectoryInfo(root), 1));
        while (next.Count > 0 && seen < 60000 && clock.ElapsedMilliseconds < 2500) {
          var at = next.Dequeue();
          IEnumerator<FileSystemInfo> en;
          try { en = at.Key.EnumerateFileSystemInfos().GetEnumerator(); } catch { continue; }
          using (en) while (true) {
            FileSystemInfo f;
            try { if (!en.MoveNext()) break; f = en.Current; } catch { break; }
            if (++seen > 60000 || (seen % 256 == 0 && clock.ElapsedMilliseconds > 2500)) break;
            try {
              if ((f.Attributes & (FileAttributes.Hidden | FileAttributes.System)) != 0 || f.Name.StartsWith(".")) continue;
              var dir = f as DirectoryInfo;
              if (dir != null) {
                bool code = skip.Contains(f.Name) || Directory.Exists(Path.Combine(f.FullName, ".git")) || File.Exists(Path.Combine(f.FullName, ".git"));
                if (at.Value < depth && !code && (f.Attributes & FileAttributes.ReparsePoint) == 0) next.Enqueue(new KeyValuePair<DirectoryInfo, int>(dir, at.Value + 1));
                if (!folders) continue;
              }
              if (partial.Contains(f.Extension) || f.Name.StartsWith("~$")) continue;
              found[f.FullName] = new Found { Path = f.FullName, Name = f.Name, Size = dir != null ? 0 : ((FileInfo)f).Length, Edited = Ms(f.LastWriteTimeUtc), Added = Ms(f.CreationTimeUtc), Folder = dir != null };
            } catch { }
          }
        }
      }
      Func<Found, double> rank = delegate(Found f) { return order == "edited" ? f.Edited : order == "added" ? f.Added : order == "size" ? f.Size : Math.Max(f.Edited, f.Added); };
      var all = found.Values.ToList();
      all.Sort(delegate(Found x, Found y) {
        if (order != "name") { int c = rank(y).CompareTo(rank(x)); if (c != 0) return c; }
        return StrCmpLogicalW(x.Name, y.Name);
      });
      IO.Line(new Obj("files", all.Take(max).Select(delegate(Found f) { return (object)new Obj("path", f.Path, "name", f.Name, "dir", Path.GetDirectoryName(f.Path), "size", f.Size, "edited", f.Edited, "added", f.Added, "folder", f.Folder); }).ToList(), "unreadable", unreadable));
    }
  }

  // ---------- carry ----------
  class Carry : Form {
    [ComImport, Guid("00000121-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDropSource { [PreserveSig] int QueryContinueDrag([MarshalAs(UnmanagedType.Bool)] bool esc, uint keys); [PreserveSig] int GiveFeedback(uint effect); }
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    class Source : IDropSource {
      public int QueryContinueDrag(bool esc, uint keys) { return esc || calledOff || (keys & 2) != 0 ? 0x40101 : (keys & 1) == 0 ? 0x40100 : 0; }
      public int GiveFeedback(uint effect) { return 0x40102; } // the usual pointers
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHParseDisplayName(string n, IntPtr b, out IntPtr pidl, uint f, out uint o);
    [DllImport("shell32.dll")] static extern int SHCreateShellItemArrayFromIDLists(uint n, IntPtr[] p, out IShellItemArray a);
    [DllImport("shell32.dll")] static extern int SHDoDragDrop(IntPtr h, IntPtr data, IDropSource s, uint allowed, out uint did);
    [ComImport, Guid("B63EA76D-1F85-456F-A19C-48159EFA858B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemArray { [PreserveSig] int BindToHandler(IntPtr ctx, ref Guid h, ref Guid iid, out IntPtr o); }

    static volatile bool calledOff, live, over, pressed;
    static List<string> paths;
    static Carry form;

    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x08000088 | 0x80000; p.Style = unchecked((int)0x80000000); return p; } } // never takes the focus, on top, not on the taskbar
    protected override bool ShowWithoutActivation { get { return true; } }
    Carry() { FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; Opacity = 0.01; TopMost = true; BackColor = Color.Black; Size = new Size(160, 160); }
    protected override void WndProc(ref Message m) { if (m.Msg == 0x21) { m.Result = new IntPtr(3); return; } base.WndProc(ref m); } // WM_MOUSEACTIVATE: don't

    static void Button(bool down) { pressed = down; Win.Send(Win.Mouse(Hook.Swapped ? (down ? 8u : 0x10u) : (down ? 2u : 4u), 0)); }
    static void Nudge() { Win.Send(new Win.INPUT { type = 0, mi = new Win.MOUSEINPUT { dx = 1, dwFlags = 1, dwExtraInfo = Win.OURS } }, new Win.INPUT { type = 0, mi = new Win.MOUSEINPUT { dx = -1, dwFlags = 1, dwExtraInfo = Win.OURS } }); }
    void Under() { POINT p; Win.GetCursorPos(out p); SetBounds(p.x - 80, p.y - 80, 160, 160); if (!Visible) Show(); TopMost = true; }
    static int End(string how, bool error) { over = true; if (pressed) { form.Under(); Button(false); Thread.Sleep(30); } IO.Line(error ? new Obj("error", how) : new Obj("end", how)); Environment.Exit(error ? 1 : 0); return 0; }
    // The drag asks whether to go on each time the pointer moves, so move it.
    static void CallOff() { if (over || calledOff) return; calledOff = true; if (!live) form.BeginInvoke(new MethodInvoker(delegate { if (!live) End("cancelled", false); })); else ThreadPool.QueueUserWorkItem(delegate { for (int i = 0; i < 40 && !over; i++) { Nudge(); Thread.Sleep(20); } }); }

    protected override void OnMouseDown(MouseEventArgs e) {
      base.OnMouseDown(e);
      if (live || calledOff || !pressed) return;
      var ids = new List<IntPtr>();
      foreach (string p in paths) { IntPtr id; uint o; if (SHParseDisplayName(p, IntPtr.Zero, out id, 0, out o) == 0) ids.Add(id); }
      IShellItemArray arr; IntPtr data;
      Guid h = new Guid("B8C0BD9F-ED24-455C-83E6-D5390C4FE8C4"), iid = new Guid("0000010E-0000-0000-C000-000000000046"); // BHID_DataObject, IDataObject
      if (ids.Count == 0 || SHCreateShellItemArrayFromIDLists((uint)ids.Count, ids.ToArray(), out arr) != 0 || arr.BindToHandler(IntPtr.Zero, ref h, ref iid, out data) != 0) { End("gone", true); return; }
      live = true;
      Hide(); // out of the way, so what's really under the pointer gets the drag
      IO.Line(new Obj("on", true));
      uint did;
      int r = SHDoDragDrop(Handle, data, new Source(), 7, out did); // copy, move or link, as File Explorer offers
      live = false;
      if (r == 0x40100) pressed = false; // let go by you
      End(r == 0x40100 && did != 0 ? "dropped" : "cancelled", false);
    }

    static Hook.Proc keys, mice; // kept, or they're collected while Windows still calls them
    static IntPtr OnKey(int code, IntPtr w, IntPtr l) {
      if (code == 0 && !over) {
        var k = (Hook.KEY)Marshal.PtrToStructure(l, typeof(Hook.KEY));
        if (k.vk == 0x1B && k.extra != Win.OURS) { if (((int)k.flags & 0x80) == 0) CallOff(); return new IntPtr(1); }
      }
      return Hook.CallNextHookEx(IntPtr.Zero, code, w, l);
    }
    static IntPtr OnMouse(int code, IntPtr w, IntPtr l) {
      if (code == 0 && live) {
        var m = (Hook.MOUSE)Marshal.PtrToStructure(l, typeof(Hook.MOUSE));
        if (m.extra != Win.OURS) switch (w.ToInt32()) {
          case 0x201: return new IntPtr(1); // your press: the button's already down
          case 0x202: if (calledOff) return new IntPtr(1); break; // your release: the drop
          case 0x204: CallOff(); return new IntPtr(1);
          case 0x205: return new IntPtr(1);
        }
      }
      return Hook.CallNextHookEx(IntPtr.Zero, code, w, l);
    }

    public static int Run(List<string> list) {
      paths = list.Where(delegate(string p) { return File.Exists(p) || Directory.Exists(p); }).ToList();
      if (paths.Count == 0) { IO.Line(new Obj("error", "gone")); return 1; }
      form = new Carry();
      IntPtr make = form.Handle;
      // On a thread of its own, so the pointer never waits for anything the drag is doing.
      var hooks = new Thread(delegate() { keys = OnKey; mice = OnMouse; Hook.Keys(keys); Hook.Mice(mice); Hook.Pump(); });
      hooks.IsBackground = true; hooks.Start();
      var reader = new Thread(delegate() { var input = IO.In(); string line; while ((line = input.ReadLine()) != null) if (line.StartsWith("cancel")) break; CallOff(); Thread.Sleep(2500); if (!over) { over = true; if (pressed) Button(false); IO.Line(new Obj("end", "cancelled")); Environment.Exit(0); } });
      reader.IsBackground = true; reader.Start();
      // Press, once the click that chose the files is fully let go. If it doesn't land, try again.
      int tries = 0;
      var t = new System.Windows.Forms.Timer { Interval = 40 };
      t.Tick += delegate {
        if (live || over) { t.Stop(); return; }
        if (tries++ > 40) { t.Stop(); End("stuck", true); return; }
        form.Under();
        if (tries % 4 != 2) return;
        if (pressed) { Button(false); return; }
        if (Win.GetAsyncKeyState(1) >= 0) Button(true);
      };
      t.Start();
      Application.Run();
      return 0;
    }
  }
}
