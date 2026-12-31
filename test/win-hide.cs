// What a screen share gets, for test/win-helpers.js hide: a window of moving stripes, and what a capture of the screen
// has in one part of it. "look x y w h file" answers with how often it goes light to dark and back within 16 pixels
// (the stripes, and nothing Hide draws), how bright its brightest and darkest are, and which window is on top there.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

static class Eye {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr w);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr w, IntPtr dc);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr to, int x, int y, int w, int h, IntPtr from, int fx, int fy, uint how);
  class Stripes : Form {
    int shift;
    public Stripes() {
      FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; DoubleBuffered = true;
      Bounds = new Rectangle(200, 150, 480, 320);
      var t = new System.Windows.Forms.Timer { Interval = 40 }; t.Tick += delegate { shift = (shift + 1) % 8; Invalidate(); }; t.Start();
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x08000008; return p; } } // on top, so nothing on GitHub's desktop is over it
    protected override void OnPaint(PaintEventArgs e) { e.Graphics.Clear(Color.White); for (int x = -8 + shift; x < Width; x += 8) e.Graphics.FillRectangle(Brushes.Black, x, 0, 4, Height); }
  }
  static string Look(Rectangle r, string file, IntPtr mine) {
    using (var b = new Bitmap(r.Width, r.Height, PixelFormat.Format32bppRgb)) {
      using (var g = Graphics.FromImage(b)) {
        IntPtr screen = GetDC(IntPtr.Zero), to = g.GetHdc();
        bool ok = BitBlt(to, 0, 0, r.Width, r.Height, screen, r.X, r.Y, 0x40CC0020); // SRCCOPY with CAPTUREBLT, so layered windows are in it
        g.ReleaseHdc(to); ReleaseDC(IntPtr.Zero, screen); if (!ok) throw new Exception("no capture");
      }
      if (file != "") b.Save(file, ImageFormat.Png);
      int most = 0, light = 0, dark = 255;
      for (int y = 1; y < r.Height; y += 7) {
        var turns = new List<int>(); int last = -1, way = 0;
        for (int x = 0; x < r.Width; x++) {
          Color c = b.GetPixel(x, y); int v = (c.R + c.G + c.B) / 3; light = Math.Max(light, v); dark = Math.Min(dark, v);
          if (last < 0) { last = v; continue; }
          int d = v - last; if (Math.Abs(d) < 20) continue;
          int now = d > 0 ? 1 : -1; if (now != way) { turns.Add(x); way = now; } last = v;
        }
        for (int i = 0, j = 0; i < turns.Count; i++) { while (turns[i] - turns[j] > 16) j++; most = Math.Max(most, i - j + 1); }
      }
      bool through = WindowFromPoint(new Point(r.X + r.Width / 2, r.Y + r.Height / 2)) == mine;
      return "{\"turns\":" + most + ",\"light\":" + light + ",\"dark\":" + dark + ",\"through\":" + (through ? "true" : "false") + "}";
    }
  }
  [STAThread] static void Main() {
    SetProcessDPIAware();
    var f = new Stripes(); f.Show(); IntPtr mine = f.Handle;
    new Thread(delegate() {
      string line;
      while ((line = Console.In.ReadLine()) != null) {
        string say; try { var a = line.Split(new[] { ' ' }, 6); say = Look(new Rectangle(int.Parse(a[1]), int.Parse(a[2]), int.Parse(a[3]), int.Parse(a[4])), a.Length > 5 ? a[5] : "", mine); } catch (Exception e) { say = "{\"error\":\"" + e.GetType().Name + "\"}"; }
        Console.Out.WriteLine(say); Console.Out.Flush();
      }
      Environment.Exit(0);
    }) { IsBackground = true }.Start();
    Console.Out.WriteLine("\"ready\""); Console.Out.Flush();
    Application.Run();
  }
}
