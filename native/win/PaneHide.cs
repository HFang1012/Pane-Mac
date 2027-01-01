// pane-hide on Windows: Hide's helper (tools/hide/). The same words in and out as native/pane-hide.m, in real pixels.
//
// Each shape is two windows. The cover is an ordinary one, so shares, recordings and screenshots see it. Over it is
// a live picture of what's really underneath: Windows' own Magnifier, at 1x, told to leave these windows out, inside
// a window Windows keeps out of every capture (WDA_EXCLUDEFROMCAPTURE, Windows 10 2004 and later). On anything
// older there's no picture, and you see the cover too: it never shows what it's hiding.
//
// That's a shape for "them". One for "me" turns it round: its cover is what's kept out of captures, so they see what's
// really there. One for "all" has a cover everyone sees. Neither has a picture.
//
// Windows can't be asked what's under a window that's already there, so the blur is made from the screen as it was
// just before the cover went down, and stays as it is. It's the average color of big squares, never a blur of the text.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace PaneApp {
  static class Hider {
    [DllImport("Magnification.dll")] static extern bool MagInitialize();
    [DllImport("Magnification.dll")] static extern bool MagSetWindowSource(IntPtr h, RECT r);
    [DllImport("Magnification.dll")] static extern bool MagSetWindowFilterList(IntPtr h, uint mode, int n, IntPtr[] l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(int ex, string cls, string name, int style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr p);
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr h, uint a);
    [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint f);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
    [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr h, IntPtr rgn, bool draw);
    [DllImport("user32.dll")] static extern bool InvalidateRect(IntPtr h, IntPtr r, bool erase);
    [DllImport("user32.dll")] static extern bool UpdateWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref POINT at, ref Size size, IntPtr src, ref POINT from, int key, ref BLEND b, int f);
    [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
    [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr dc, int m);
    [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, int sw, int sh, uint rop);
    [DllImport("dwmapi.dll")] static extern int DwmFlush();
    [StructLayout(LayoutKind.Sequential, Pack = 1)] struct BLEND { public byte op, flags, alpha, format; }
    static readonly IntPtr TOP = new IntPtr(-1);
    const uint STILL = 0x13; // no size, no move, no activate
    const int EDGE = 2, LINE = 2, SMALL = 16, ROUND = 12; // the cover's rim, the colored line, how small the screen is kept for the blur, how its colors are rounded

    class Pane : NativeWindow {
      public Color back; public bool painted; public Bitmap face; // painted: filled with `back`, or with `face`
      public Pane() { CreateHandle(new CreateParams { Caption = "", X = 0, Y = 0, Width = 1, Height = 1, Style = unchecked((int)0x80000000), ExStyle = 0x80000 | 0x20 | 0x80 | 0x8 | 0x08000000 }); } // a popup that's layered, lets clicks through, isn't on the taskbar, stays on top and never takes the front
      protected override void WndProc(ref Message m) {
        if (m.Msg == 0x14 && painted) { using (var g = Graphics.FromHdc(m.WParam)) { if (face != null) g.DrawImageUnscaled(face, 0, 0); else g.Clear(back); } m.Result = new IntPtr(1); return; }
        if (m.Msg == 0x84) { m.Result = new IntPtr(-1); return; }
        base.WndProc(ref m);
      }
    }
    class Shape { public string kind, who; public Rectangle at; public float corner, size; public PointF[] pts; public Pane cover, picture; public IntPtr glass; public Color[] fog; public int nx, ny; }

    static readonly Dictionary<string, Shape> shapes = new Dictionary<string, Shape>();
    static string look = "blur"; static Color solid = Color.FromArgb(32, 36, 44), rim = Color.FromArgb(255, 216, 74);
    static bool seen, plain, can = true, live; static int peek; // for the tests: --seen, the pictures can be captured too; --plain, covers as they're made before Windows 11
    static volatile bool showing;
    static Control ui;

    static Color Hex(string s, Color or) { try { return s != null && s.Length == 7 ? ColorTranslator.FromHtml(s) : or; } catch { return or; } }

    // ---------- the screen, small, from before anything covered it ----------
    static int[] ground; static int gw, gh; static Rectangle virt; static DateTime groundAt;
    static void Ground() {
      var v = SystemInformation.VirtualScreen; int w = Math.Max(1, v.Width / SMALL), h = Math.Max(1, v.Height / SMALL);
      if (ground != null && v == virt && (DateTime.UtcNow - groundAt).TotalMilliseconds < 700) return;
      var px = new int[w * h];
      using (var b = new Bitmap(w, h, PixelFormat.Format32bppRgb)) {
        using (var g = Graphics.FromImage(b)) {
          IntPtr d = g.GetHdc(), s = GetDC(IntPtr.Zero);
          SetStretchBltMode(d, 4); // averages what it leaves out
          StretchBlt(d, 0, 0, w, h, s, v.X, v.Y, v.Width, v.Height, 0x00CC0020 | 0x40000000);
          ReleaseDC(IntPtr.Zero, s); g.ReleaseHdc(d);
        }
        var l = b.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        for (int y = 0; y < h; y++) Marshal.Copy(new IntPtr(l.Scan0.ToInt64() + (long)y * l.Stride), px, y * w, w);
        b.UnlockBits(l);
      }
      // Under a cover there's only the cover to see: keep what was there.
      if (ground != null && v == virt) foreach (var s in shapes.Values) {
        var r = Rectangle.Inflate(s.at, SMALL, SMALL);
        for (int y = Math.Max(0, (r.Top - v.Y) / SMALL); y < h && y * SMALL + v.Y < r.Bottom; y++) for (int x = Math.Max(0, (r.Left - v.X) / SMALL); x < w && x * SMALL + v.X < r.Right; x++) px[y * w + x] = ground[y * w + x];
      }
      ground = px; gw = w; gh = h; virt = v; groundAt = DateTime.UtcNow;
    }
    static void Fog(Shape s) {
      float cell = Math.Max(48 * Scale(s.at), Math.Min(s.at.Width, s.at.Height) / 4f);
      s.nx = Math.Max(1, (int)(s.at.Width / cell)); s.ny = Math.Max(1, (int)(s.at.Height / cell)); s.fog = new Color[s.nx * s.ny];
      for (int j = 0; j < s.ny; j++) for (int i = 0; i < s.nx; i++) {
        int r = 0, g = 0, b = 0, n = 0;
        for (int v = 0; v < 8; v++) for (int u = 0; u < 8; u++) {
          int x = (int)((s.at.X - virt.X + s.at.Width * (i + (u + 0.5f) / 8) / s.nx) / SMALL), y = (int)((s.at.Y - virt.Y + s.at.Height * (j + (v + 0.5f) / 8) / s.ny) / SMALL);
          int c = ground[Math.Max(0, Math.Min(gh - 1, y)) * gw + Math.Max(0, Math.Min(gw - 1, x))];
          r += c >> 16 & 255; g += c >> 8 & 255; b += c & 255; n++;
        }
        s.fog[j * s.nx + i] = Color.FromArgb(Near(r / n), Near(g / n), Near(b / n));
      }
    }
    static int Near(int v) { return Math.Min(255, (v + ROUND / 2) / ROUND * ROUND); }
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint f);
    [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr m, int t, out uint x, out uint y);
    static float Scale(Rectangle r) { uint x, y; try { return GetDpiForMonitor(MonitorFromPoint(new POINT { x = r.X + r.Width / 2, y = r.Y + r.Height / 2 }, 2), 0, out x, out y) == 0 ? x / 96f : 1; } catch { return 1; } }

    // ---------- one shape ----------
    // Its outline, inside its own window, `by` smaller on every side.
    static GraphicsPath Outline(Shape s, float by) {
      var p = new GraphicsPath(FillMode.Winding);
      if (s.kind == "brush") {
        var q = new List<PointF>(); foreach (var a in s.pts) q.Add(new PointF(a.X - s.at.X, a.Y - s.at.Y));
        if (q.Count == 0) return p;
        if (q.Count == 1) q.Add(new PointF(q[0].X + 0.1f, q[0].Y));
        PointF from = q[0];
        for (int i = 1; i < q.Count; i++) { // through the middles, the way Scrawl draws a line
          PointF b = q[i], to = i == q.Count - 1 ? b : new PointF((b.X + q[i + 1].X) / 2, (b.Y + q[i + 1].Y) / 2);
          p.AddBezier(from, new PointF(from.X + (b.X - from.X) * 2 / 3, from.Y + (b.Y - from.Y) * 2 / 3), new PointF(to.X + (b.X - to.X) * 2 / 3, to.Y + (b.Y - to.Y) * 2 / 3), to);
          from = to;
        }
        using (var pen = new Pen(Color.Black, Math.Max(2, s.size - by * 2)) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round }) try { p.Widen(pen, null, 0.5f); } catch { }
        return p;
      }
      var r = new RectangleF(by, by, Math.Max(1, s.at.Width - by * 2), Math.Max(1, s.at.Height - by * 2));
      if (s.kind == "oval") { p.AddEllipse(r); return p; }
      float c = Math.Max(0.5f, Math.Min(s.corner - by, Math.Min(r.Width, r.Height) / 2)) * 2;
      p.AddArc(r.X, r.Y, c, c, 180, 90); p.AddArc(r.Right - c, r.Y, c, c, 270, 90); p.AddArc(r.Right - c, r.Bottom - c, c, c, 0, 90); p.AddArc(r.X, r.Bottom - c, c, c, 90, 90); p.CloseFigure();
      return p;
    }
    static Bitmap FogImage(Shape s) {
      bool blocks = look == "blocks";
      int w = blocks ? s.nx : Math.Max(2, s.at.Width / 8), h = blocks ? s.ny : Math.Max(2, s.at.Height / 8);
      var px = new int[w * h];
      for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
        if (blocks) { px[y * w + x] = s.fog[y * s.nx + x].ToArgb(); continue; }
        float fx = Math.Max(0, Math.Min(s.nx - 1, (x + 0.5f) / w * s.nx - 0.5f)), fy = Math.Max(0, Math.Min(s.ny - 1, (y + 0.5f) / h * s.ny - 0.5f));
        int x0 = (int)fx, y0 = (int)fy, x1 = Math.Min(s.nx - 1, x0 + 1), y1 = Math.Min(s.ny - 1, y0 + 1);
        float tx = fx - x0, ty = fy - y0; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
        Color a = Mix(s.fog[y0 * s.nx + x0], s.fog[y0 * s.nx + x1], tx), b = Mix(s.fog[y1 * s.nx + x0], s.fog[y1 * s.nx + x1], tx);
        px[y * w + x] = Mix(a, b, ty).ToArgb();
      }
      var m = new Bitmap(w, h, PixelFormat.Format32bppArgb);
      var l = m.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
      for (int y = 0; y < h; y++) Marshal.Copy(px, y * w, new IntPtr(l.Scan0.ToInt64() + (long)y * l.Stride), w);
      m.UnlockBits(l);
      return m;
    }
    static Color Mix(Color a, Color b, float t) { return Color.FromArgb((int)(a.R + (b.R - a.R) * t), (int)(a.G + (b.G - a.G) * t), (int)(a.B + (b.B - a.B) * t)); }

    static void Draw(Shape s) {
      int w = s.at.Width, h = s.at.Height;
      bool flat = s.cover.painted; // all of it is filled then, and the window is cut to shape
      using (var b = new Bitmap(w, h, PixelFormat.Format32bppPArgb)) {
        using (var g = Graphics.FromImage(b)) using (var p = flat ? new GraphicsPath() : Outline(s, 0)) {
          if (flat) p.AddRectangle(new Rectangle(-1, -1, w + 2, h + 2));
          g.SmoothingMode = SmoothingMode.AntiAlias;
          if (look == "solid") using (var f = new SolidBrush(solid)) g.FillPath(f, p);
          else using (var fog = FogImage(s)) using (var big = new Bitmap(w, h, PixelFormat.Format32bppPArgb)) {
            using (var q = Graphics.FromImage(big)) {
              q.InterpolationMode = look == "blocks" ? InterpolationMode.NearestNeighbor : InterpolationMode.Bilinear; q.PixelOffsetMode = PixelOffsetMode.Half;
              using (var wrap = new ImageAttributes()) { wrap.SetWrapMode(WrapMode.TileFlipXY); q.DrawImage(fog, new Rectangle(0, 0, w, h), 0, 0, fog.Width, fog.Height, GraphicsUnit.Pixel, wrap); }
            }
            using (var f = new TextureBrush(big, WrapMode.Clamp)) g.FillPath(f, p);
          }
        }
        if (flat) {
          var was = s.cover.face; s.cover.face = b.Clone(new Rectangle(0, 0, w, h), PixelFormat.Format32bppRgb); if (was != null) was.Dispose();
          SetWindowPos(s.cover.Handle, IntPtr.Zero, s.at.X, s.at.Y, w, h, 0x14);
          Clip(s.cover.Handle, s, 0); InvalidateRect(s.cover.Handle, IntPtr.Zero, true); UpdateWindow(s.cover.Handle);
          return; // these have no picture
        }
        IntPtr screen = GetDC(IntPtr.Zero), dc = CreateCompatibleDC(screen), hb = b.GetHbitmap(Color.FromArgb(0)), old = SelectObject(dc, hb);
        var at = new POINT { x = s.at.X, y = s.at.Y }; var from = new POINT(); var size = new Size(w, h); var blend = new BLEND { alpha = 255, format = 1 };
        UpdateLayeredWindow(s.cover.Handle, screen, ref at, ref size, dc, ref from, 0, ref blend, 2);
        SelectObject(dc, old); DeleteObject(hb); DeleteDC(dc); ReleaseDC(IntPtr.Zero, screen);
      }
      if (s.picture == null) return;
      float k = Scale(s.at);
      int edge = (int)Math.Round(EDGE * k), line = edge + (int)Math.Round(LINE * k);
      SetWindowPos(s.picture.Handle, IntPtr.Zero, s.at.X, s.at.Y, w, h, 0x14); // keep its place in the stack
      SetWindowPos(s.glass, IntPtr.Zero, 0, 0, w, h, 0x14);
      Clip(s.picture.Handle, s, edge); Clip(s.glass, s, line);
      MagSetWindowSource(s.glass, new RECT { l = s.at.X, t = s.at.Y, r = s.at.Right, b = s.at.Bottom });
      InvalidateRect(s.picture.Handle, IntPtr.Zero, true); InvalidateRect(s.glass, IntPtr.Zero, false);
    }
    static void Clip(IntPtr h, Shape s, float by) {
      using (var p = Outline(s, by)) using (var r = new Region(p)) using (var g = Graphics.FromHwnd(IntPtr.Zero)) SetWindowRgn(h, r.GetHrgn(g), true); // the window owns it now
    }
    static void Stack() {
      foreach (var s in shapes.Values) SetWindowPos(s.cover.Handle, TOP, 0, 0, 0, 0, STILL);
      foreach (var s in shapes.Values) if (s.picture != null) SetWindowPos(s.picture.Handle, TOP, 0, 0, 0, 0, STILL);
      foreach (var s in shapes.Values) if (s.who != "them") SetWindowPos(s.cover.Handle, TOP, 0, 0, 0, 0, STILL); // you see these covers, over any picture
      IO.Line(new Obj("ev", "raised")); // Pane puts what you're drawing with back on top
    }
    static void Leave() { // no picture has any of these windows in it
      var all = new List<IntPtr>(); foreach (var s in shapes.Values) { all.Add(s.cover.Handle); if (s.picture != null) all.Add(s.picture.Handle); }
      foreach (var s in shapes.Values) if (s.picture != null) MagSetWindowFilterList(s.glass, 0, all.Count, all.ToArray());
    }
    static void Put(IDictionary<string, object> o) {
      string id = Json.S(o, "id"); if (string.IsNullOrEmpty(id)) return;
      string who = Json.S(o, "who", "them"); if (who != "me" && who != "all") who = "them";
      Shape s, old = null; bool fresh = !shapes.TryGetValue(id, out s);
      if (!fresh && s.who != who) { old = s; fresh = true; } // for someone else now: a new one goes up before this one comes down
      if (look != "solid" && fresh) Ground();
      if (fresh) s = new Shape { who = who };
      s.kind = Json.S(o, "kind", "box"); s.corner = (float)Json.N(o, "r", 10); s.size = (float)Json.N(o, "size", 40);
      s.at = new Rectangle((int)Math.Round(Json.N(o, "x")), (int)Math.Round(Json.N(o, "y")), Math.Max(1, (int)Math.Round(Json.N(o, "w", 1))), Math.Max(1, (int)Math.Round(Json.N(o, "h", 1))));
      var pts = Json.A(o, "pts"); s.pts = new PointF[pts.Length / 2];
      for (int i = 0; i < s.pts.Length; i++) s.pts[i] = new PointF(Convert.ToSingle(pts[i * 2]), Convert.ToSingle(pts[i * 2 + 1]));
      if (ground == null) Ground();
      Fog(s);
      if (fresh) {
        s.cover = new Pane();
        if (who == "me" && (plain || !SetWindowDisplayAffinity(s.cover.Handle, seen ? 0u : 0x11))) { // before Windows 11, a window with see-through edges can't be kept out of captures. One that's painted can, as the pictures are
          s.cover.DestroyHandle();
          s.cover = new Pane { painted = true }; SetLayeredWindowAttributes(s.cover.Handle, 0, 255, 2);
          if (!seen && !SetWindowDisplayAffinity(s.cover.Handle, 0x11)) IO.Line(new Obj("ev", "trouble", "why", "old", "say", "")); // older still: then they see it too
        }
        if (can && who == "them") {
          s.picture = new Pane { painted = true, back = rim };
          SetLayeredWindowAttributes(s.picture.Handle, 0, 0, 2);
          if (!seen && !SetWindowDisplayAffinity(s.picture.Handle, 0x11)) { // too old to keep it out of captures: then it mustn't be there
            s.picture.DestroyHandle(); s.picture = null; can = false; IO.Line(new Obj("ev", "trouble", "why", "old", "say", ""));
          } else {
            s.glass = CreateWindowExW(0, "Magnifier", "", 0x50000000, 0, 0, s.at.Width, s.at.Height, s.picture.Handle, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
            if (s.glass == IntPtr.Zero) { s.picture.DestroyHandle(); s.picture = null; can = false; IO.Line(new Obj("ev", "trouble", "why", "failed", "say", "Magnifier " + Marshal.GetLastWin32Error())); }
          }
        }
        shapes[id] = s;
      }
      Draw(s);
      if (fresh) {
        if (peek == 0 || who != "me") ShowNow(s.cover.Handle);
        Leave();
        if (s.picture != null) { ShowNow(s.picture.Handle); if (peek == 0) Fade(s, 0, 255, null); }
        Stack();
        if (old != null) Close(old);
      }
      Tell();
    }
    static void ShowNow(IntPtr h) { Win.ShowWindow(h, 4); }
    static void Fade(Shape s, int from, int to, Action done) {
      var clock = System.Diagnostics.Stopwatch.StartNew(); var t = new System.Windows.Forms.Timer { Interval = 15 };
      t.Tick += delegate { // by the clock: a busy PC lets few ticks through
        double k = Math.Min(1, clock.ElapsedMilliseconds / 120.0); byte a = (byte)(from + (to - from) * k);
        if (s.picture != null && s.picture.Handle != IntPtr.Zero) SetLayeredWindowAttributes(s.picture.Handle, 0, a, 2);
        if (k >= 1) { t.Stop(); t.Dispose(); if (done != null) done(); }
      };
      t.Start();
    }
    static void Drop(string id) {
      Shape s; if (id == null || !shapes.TryGetValue(id, out s)) return;
      shapes.Remove(id);
      Close(s);
      Leave(); Tell();
    }
    static void Close(Shape s) {
      if (s.picture != null) { if (s.glass != IntPtr.Zero) DestroyWindow(s.glass); s.picture.DestroyHandle(); s.picture = null; }
      s.cover.DestroyHandle(); if (s.cover.face != null) s.cover.face.Dispose();
    }
    // What they see: the pictures go, and so do the covers only you see.
    static void Yours(bool there) {
      foreach (var s in shapes.Values) { if (s.who == "me") Win.ShowWindow(s.cover.Handle, there ? 4 : 0); Fade(s, there ? 0 : 255, there ? 255 : 0, null); }
      if (there) Stack();
    }
    static void Tell() {
      bool on = false; foreach (var s in shapes.Values) if (s.picture != null) on = true;
      showing = on;
      if (on != live) { live = on; IO.Line(new Obj("ev", "live", "on", on)); }
    }

    // The taskbar and other always-on-top windows lift themselves now and then. A cover that ended up under one goes back over it.
    static void Watch() {
      uint me = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
      foreach (var s in shapes.Values) for (IntPtr h = Win.GetWindow(s.cover.Handle, 3); h != IntPtr.Zero; h = Win.GetWindow(h, 3)) {
        uint pid = Win.Pid(h);
        if (pid == me || pid == parent || !Win.IsWindowVisible(h) || Win.Cloaked(h) || (Win.Ex(h) & Win.WS_EX_TRANSPARENT) != 0) continue;
        RECT r = Win.Frame(h);
        if (r.W < 2 || r.H < 2 || !new Rectangle(r.l, r.t, r.W, r.H).IntersectsWith(s.at)) continue;
        Stack(); return;
      }
    }
    static uint parent;

    static void Hear(IDictionary<string, object> o) {
      switch (Json.S(o, "op", "")) {
        case "look": {
          look = Json.S(o, "look", look); solid = Hex(Json.S(o, "color"), solid); rim = Hex(Json.S(o, "rim"), rim);
          foreach (var s in shapes.Values) { if (s.picture != null) s.picture.back = rim; Draw(s); }
          break;
        }
        case "shapes": {
          var named = new HashSet<string>();
          foreach (object x in Json.A(o, "shapes")) { var s = x as IDictionary<string, object>; if (s != null) { named.Add(Json.S(s, "id")); Put(s); } }
          foreach (string k in new List<string>(shapes.Keys)) if (!named.Contains(k)) Drop(k);
          break;
        }
        case "set": { var s = Json.Get(o, "shape") as IDictionary<string, object>; if (s != null) Put(s); break; }
        case "drop": Drop(Json.S(o, "id")); break;
        case "warm": if (Json.B(o, "on") && look != "solid") Ground(); break;
        case "peek": {
          int mine = ++turn, ms = (int)Json.N(o, "ms", 3000), was = peek; peek = ms > 0 ? mine : 0;
          if (ms > 0) { if (was == 0) Yours(false); }
          else if (was != 0) Yours(true);
          if (ms > 0) { var t = new System.Windows.Forms.Timer { Interval = ms }; t.Tick += delegate { t.Stop(); t.Dispose(); if (peek == mine) { peek = 0; Yours(true); } }; t.Start(); }
          break;
        }
      }
    }
    static int turn;

    [STAThread] static int Main(string[] args) {
      Win.RealPixels();
      seen = Array.IndexOf(args, "--seen") >= 0; plain = Array.IndexOf(args, "--plain") >= 0;
      for (int i = 0; i + 1 < args.Length; i++) if (args[i] == "--pane") uint.TryParse(args[i + 1], out parent);
      can = MagInitialize();
      ui = new Control(); ui.CreateControl(); var made = ui.Handle;
      var queue = new Queue<IDictionary<string, object>>();
      Action next = delegate {
        while (true) {
          IDictionary<string, object> o;
          lock (queue) {
            if (queue.Count == 0) return;
            o = queue.Dequeue();
            // Dragging sends more than can be drawn: only the latest of a run counts.
            while (queue.Count > 0 && Same(o, queue.Peek())) o = queue.Dequeue();
          }
          try { Hear(o); } catch (Exception e) { IO.Line(new Obj("ev", "trouble", "why", "failed", "say", e.Message)); }
        }
      };
      new Thread(delegate() {
        var input = IO.In(); string line;
        while ((line = input.ReadLine()) != null) {
          IDictionary<string, object> o = null; try { o = Json.Parse(line); } catch { }
          if (o == null) continue;
          lock (queue) queue.Enqueue(o);
          ui.BeginInvoke(next);
        }
        Environment.Exit(0); // Pane has gone
      }) { IsBackground = true }.Start();
      // A new picture each time Windows draws the screen, and nothing at all while there's none to show.
      // It rests as long as the painting took: Windows runs timers last, and on a slow PC nothing would fade, or be lifted back on top.
      new Thread(delegate() {
        Action again = delegate { if (peek == 0) foreach (var s in shapes.Values) if (s.picture != null) { InvalidateRect(s.glass, IntPtr.Zero, false); UpdateWindow(s.glass); } };
        var took = new System.Diagnostics.Stopwatch();
        while (true) {
          if (!showing) { Thread.Sleep(60); continue; }
          if (DwmFlush() != 0) Thread.Sleep(16);
          took.Restart(); try { ui.EndInvoke(ui.BeginInvoke(again)); } catch { }
          if (took.ElapsedMilliseconds > 8) Thread.Sleep((int)Math.Min(200, took.ElapsedMilliseconds)); // as long again for everything else
        }
      }) { IsBackground = true }.Start();
      var w = new System.Windows.Forms.Timer { Interval = 700 }; w.Tick += delegate { if (shapes.Count > 0) Watch(); }; w.Start();
      IO.Line(new Obj("ev", "ready"));
      Application.Run();
      return 0;
    }
    static bool Same(IDictionary<string, object> a, IDictionary<string, object> b) {
      if (Json.S(a, "op") != "set" || Json.S(b, "op") != "set") return false;
      return Json.S(Json.Get(a, "shape") as IDictionary<string, object>, "id") == Json.S(Json.Get(b, "shape") as IDictionary<string, object>, "id");
    }
  }
}
