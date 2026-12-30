// Pane-Setup.exe: puts Pane on a PC, updates it, and takes it out again. scripts/package.js makes it: this program,
// with Pane itself (a zip) stuck on the end. Pane goes in your own folder (%LOCALAPPDATA%\Programs\Pane), so nothing
// asks for an administrator. The same program without the zip is in that folder as "Uninstall Pane.exe".
//
//   (nothing)                 a window with an Install button; for "Uninstall Pane.exe", one that asks first
//   --quiet [--open]          installs without a window (docs/install.ps1), and opens Pane
//   --update <pid>            from Pane's updater: waits for that Pane to end, swaps itself in, opens it again
//   --swap <pid>              the same, with the new Pane already unpacked beside the old one (a small update)
//   --uninstall [--quiet] [--everything]     takes Pane out; --everything takes your settings too
//   --extract <folder>        only unpacks Pane there
//   --pack <folder> <file>    makes a Pane-Setup.exe out of this program and a built Pane
//   --pictures <folder>       draws each of its windows to a file, for looking at them
//
// What goes wrong is written to %TEMP%\Pane-Setup.log. PANE_SETUP_DIR installs somewhere else, for trying it out.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Win32;
using TextElement = System.Windows.Documents.TextElement;
using Path = System.IO.Path;

[assembly: AssemblyTitle("Pane Setup")]
[assembly: AssemblyProduct("Pane")]
[assembly: AssemblyCompany("hucklberi")]
[assembly: AssemblyDescription("Pane Setup")]
// Its version is Pane's: scripts/native.js adds that when it builds this. Said to be for 4.7.2, WPF keeps to each screen's own scaling.
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.7.2")]

namespace PaneApp {
  // ---------- the zip on the end ----------
  // …program… | …zip… | where the zip starts (8 bytes) | how long it is (8 bytes) | PANEZIP1
  static class Pack {
    static readonly byte[] MARK = Encoding.ASCII.GetBytes("PANEZIP1");
    public static string Me { get { return Process.GetCurrentProcess().MainModule.FileName; } }

    static bool Find(FileStream f, out long start, out long length) {
      start = length = 0;
      if (f.Length < 24) return false;
      var end = new byte[24];
      f.Seek(-24, SeekOrigin.End);
      for (int n = 0; n < 24; ) { int got = f.Read(end, n, 24 - n); if (got <= 0) return false; n += got; }
      if (!end.Skip(16).SequenceEqual(MARK)) return false;
      start = BitConverter.ToInt64(end, 0); length = BitConverter.ToInt64(end, 8);
      return start > 0 && length > 0 && start + length + 24 == f.Length;
    }
    public static bool Full { get { long a, b; using (var f = File.Open(Me, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) return Find(f, out a, out b); } }

    public static void Extract(string to, Action<double> progress) {
      using (var f = File.Open(Me, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
        long start, length;
        if (!Find(f, out start, out length)) throw new Exception("This copy of Pane Setup is incomplete. Download it again.");
        string root = Path.GetFullPath(to).TrimEnd('\\') + "\\";
        Directory.CreateDirectory(root);
        using (var zip = new ZipArchive(new Part(f, start, length), ZipArchiveMode.Read)) {
          long all = zip.Entries.Sum(delegate(ZipArchiveEntry e) { return e.Length; }), done = 0;
          var buf = new byte[1 << 20];
          foreach (var e in zip.Entries) {
            string at = Path.GetFullPath(Path.Combine(root, e.FullName));
            if (!at.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new Exception("This copy of Pane Setup is damaged. Download it again.");
            Directory.CreateDirectory(Path.GetDirectoryName(at));
            using (var from = e.Open()) using (var file = File.Create(at)) {
              for (int n; (n = from.Read(buf, 0, buf.Length)) > 0; ) { file.Write(buf, 0, n); done += n; if (progress != null) progress(all == 0 ? 1 : (double)done / all); }
              if (file.Length != e.Length) throw new Exception("This copy of Pane Setup is damaged. Download it again.");
            }
          }
        }
      }
    }

    public static void Make(string folder, string to) {
      string root = Path.GetFullPath(folder).TrimEnd('\\') + "\\";
      File.Copy(Me, to, true);
      using (var f = File.Open(to, FileMode.Open, FileAccess.ReadWrite)) {
        long start = f.Length;
        f.Seek(0, SeekOrigin.End);
        using (var zip = new ZipArchive(new Part(f, start, 0), ZipArchiveMode.Create, true))
          foreach (string p in Directory.GetFiles(root, "*", SearchOption.AllDirectories).OrderBy(delegate(string s) { return s; }, StringComparer.Ordinal)) {
            var e = zip.CreateEntry(p.Substring(root.Length).Replace('\\', '/'), CompressionLevel.Optimal);
            e.LastWriteTime = new DateTimeOffset(2020, 1, 1, 0, 0, 0, TimeSpan.Zero);
            using (var s = e.Open()) using (var r = File.OpenRead(p)) r.CopyTo(s);
          }
        long length = f.Length - start;
        f.Seek(0, SeekOrigin.End);
        f.Write(BitConverter.GetBytes(start), 0, 8); f.Write(BitConverter.GetBytes(length), 0, 8); f.Write(MARK, 0, 8);
      }
    }

    // Part of a file, as if it were a file of its own.
    class Part : Stream {
      readonly Stream f; readonly long start; long length, at;
      public Part(Stream f, long start, long length) { this.f = f; this.start = start; this.length = length; }
      public override bool CanRead { get { return true; } }
      public override bool CanSeek { get { return true; } }
      public override bool CanWrite { get { return f.CanWrite; } }
      public override long Length { get { return length; } }
      public override long Position { get { return at; } set { at = value; } }
      public override void Flush() { f.Flush(); }
      public override long Seek(long n, SeekOrigin from) { return at = from == SeekOrigin.Begin ? n : from == SeekOrigin.Current ? at + n : length + n; }
      public override void SetLength(long n) { f.SetLength(start + n); length = n; }
      public override int Read(byte[] b, int o, int n) { n = (int)Math.Min(n, length - at); if (n <= 0) return 0; f.Position = start + at; int got = f.Read(b, o, n); at += got; return got; }
      public override void Write(byte[] b, int o, int n) { f.Position = start + at; f.Write(b, o, n); at += n; if (at > length) length = at; }
    }
  }

  // ---------- putting it in place ----------
  static class Work {
    public const string ID = "com.pane.app"; // main.js gives the running app the same one
    const string UNINSTALL = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Pane";
    const string RUN = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string APPROVED = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    static readonly bool trial = !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("PANE_SETUP_DIR"));
    public static readonly string Home = trial ? Path.GetFullPath(Environment.GetEnvironmentVariable("PANE_SETUP_DIR")) : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Pane");
    public static string Exe { get { return Path.Combine(Home, "Pane.exe"); } }
    public static string New { get { return Home + ".new"; } }
    static string Old { get { return Home + ".old"; } }
    static string Shortcut { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Pane.lnk"); } }
    public static string Data { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Pane"); } }
    public static bool Here { get { return File.Exists(Exe); } }
    public static string Version(string exe) { try { return FileVersionInfo.GetVersionInfo(exe).ProductVersion.Trim(); } catch { return ""; } }

    public static void Log(string s) { try { File.AppendAllText(Path.Combine(Path.GetTempPath(), "Pane-Setup.log"), DateTime.Now.ToString("s") + "  " + s + Environment.NewLine); } catch { } }
    static bool Try(Action a) { try { a(); return true; } catch (Exception e) { Log(e.Message); return false; } }

    /// <summary>Unpacks this file's Pane and puts it in place.</summary>
    public static void Install(Action<double> progress) {
      Drop(New);
      try { Pack.Extract(New, progress); } catch { Drop(New); throw; }
      Place();
    }
    /// <summary>Puts the Pane that's unpacked beside the old one in its place.</summary>
    public static void Place() {
      if (!File.Exists(Path.Combine(New, "Pane.exe"))) throw new Exception("The new Pane isn't where it should be.");
      Close();
      Drop(Old);
      bool had = Here; // a folder that's there without Pane in it is only added to
      // A folder can't be moved while a program is standing in it, but the files in it can.
      if (had && !Soon(delegate { Directory.Move(Home, Old); }, 12)) Files(Home, Old);
      try {
        if (!Directory.Exists(Home)) { Directory.CreateDirectory(Path.GetDirectoryName(Home)); if (!Soon(delegate { Directory.Move(New, Home); }, 12)) Files(New, Home); }
        else Files(New, Home);
      } catch (Exception e) {
        Log("putting the old one back: " + e);
        if (had) Try(delegate { Drop(Home); if (Directory.Exists(Home)) Files(Old, Home); else Directory.Move(Old, Home); });
        throw new Exception("Something is holding on to Pane's files. Close anything using them and try again.");
      }
      Drop(New);
      Drop(Old); // what's still open goes the next time
      Register();
    }
    static bool Soon(Action a, int tries) {
      for (int i = 0; i < tries; i++) { try { a(); return true; } catch (Exception e) { if (i == tries - 1) Log(e.Message); else Thread.Sleep(250); } }
      return false;
    }
    static void Files(string from, string to) {
      foreach (string p in Directory.GetFiles(from, "*", SearchOption.AllDirectories)) {
        string at = Path.Combine(to, p.Substring(from.Length + 1));
        Directory.CreateDirectory(Path.GetDirectoryName(at));
        if (File.Exists(at)) File.Delete(at);
        File.Move(p, at);
      }
    }
    static void Drop(string dir) { if (Directory.Exists(dir) && !Try(delegate { Directory.Delete(dir, true); })) { Thread.Sleep(300); Try(delegate { Directory.Delete(dir, true); }); } }

    static List<Process> Running() {
      string root = Home.TrimEnd('\\') + "\\"; int me = Process.GetCurrentProcess().Id;
      return Process.GetProcesses().Where(delegate(Process p) {
        if (p.Id == me || p.Id < 5) return false;
        string exe = null; try { exe = Win.Exe((uint)p.Id); } catch { }
        return exe != null && exe.StartsWith(root, StringComparison.OrdinalIgnoreCase);
      }).ToList();
    }
    /// <summary>Asks Pane to quit, so everything it holds goes back to normal, and waits. Whatever is left after that is ended.</summary>
    public static void Close() {
      if (Running().Count == 0) return;
      if (Here) Try(delegate { using (var p = Process.Start(new ProcessStartInfo(Exe, "--quit") { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() })) p.WaitForExit(6000); });
      for (int i = 0; i < 40 && Running().Count > 0; i++) Thread.Sleep(200);
      foreach (var p in Running()) Try(delegate { p.Kill(); p.WaitForExit(3000); });
    }
    public static void WaitFor(int pid) { try { Process.GetProcessById(pid).WaitForExit(20000); } catch { } }

    /// <summary>The Start menu, and Windows' list of installed apps.</summary>
    static void Register() {
      if (trial) return;
      Try(delegate { Link.Make(Shortcut, Exe, ID); });
      Try(delegate {
        long size = Directory.GetFiles(Home, "*", SearchOption.AllDirectories).Sum(delegate(string f) { return new FileInfo(f).Length; });
        string un = "\"" + Path.Combine(Home, "Uninstall Pane.exe") + "\"";
        using (var k = Registry.CurrentUser.CreateSubKey(UNINSTALL)) {
          k.SetValue("DisplayName", "Pane"); k.SetValue("DisplayVersion", Version(Exe)); k.SetValue("DisplayIcon", Exe); k.SetValue("Publisher", "hucklberi");
          k.SetValue("InstallLocation", Home); k.SetValue("UninstallString", un + " --uninstall"); k.SetValue("QuietUninstallString", un + " --uninstall --quiet");
          k.SetValue("URLInfoAbout", "https://hfang1012.github.io/Pane-Mac/"); k.SetValue("EstimatedSize", (int)(size / 1024), RegistryValueKind.DWord);
          k.SetValue("NoModify", 1, RegistryValueKind.DWord); k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
      });
    }

    public static void Open(string args = "") {
      if (!Here) return;
      // Setup may have been run as administrator. Pane shouldn't be, so Explorer opens it then.
      bool admin = new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator) && trial == false;
      Try(delegate { Process.Start(admin ? new ProcessStartInfo("explorer.exe", "\"" + Exe + "\"") : new ProcessStartInfo(Exe, args) { WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) }); });
    }

    public static void Remove(bool everything) {
      if (trial && !Here) return;
      Close();
      if (!trial) {
        Try(delegate { if (File.Exists(Shortcut)) File.Delete(Shortcut); });
        Try(delegate { Registry.CurrentUser.DeleteSubKeyTree(UNINSTALL, false); });
        foreach (string at in new[] { RUN, APPROVED }) Try(delegate { using (var k = Registry.CurrentUser.OpenSubKey(at, true)) if (k != null) foreach (string n in new[] { ID, "Pane", "electron.app.Pane" }) k.DeleteValue(n, false); });
        if (everything && File.Exists(Path.Combine(Data, "settings.json"))) Drop(Data);
      }
      Drop(Old); Drop(New);
      if (!Soon(delegate { if (Directory.Exists(Home)) Directory.Delete(Home, true); }, 12)) throw new Exception("Something is holding on to Pane's files. Close anything using them and try again.");
    }
    /// <summary>This program can't delete the folder it's running from, so a copy in the temporary folder does, once this one has ended.</summary>
    public static bool FromCopy(string[] args) {
      string me = Pack.Me;
      if (!me.StartsWith(Home + "\\", StringComparison.OrdinalIgnoreCase)) return false;
      string copy = Path.Combine(Path.GetTempPath(), "Pane-Setup-" + Process.GetCurrentProcess().Id + ".exe");
      File.Copy(me, copy, true);
      Process.Start(new ProcessStartInfo(copy, string.Join(" ", args) + " --after " + Process.GetCurrentProcess().Id) { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() }).Dispose();
      return true;
    }
    /// <summary>The copy goes too, a moment after it ends. So does the one the updater downloads (updater.js). Both go by
    /// name: the temporary folder's own path can come in a short form ("RUNNER~1") that doesn't match this one's.</summary>
    public static void Tidy() {
      string me = Pack.Me;
      if (!Path.GetFileName(me).StartsWith("Pane-Setup-")) return;
      Try(delegate { Process.Start(new ProcessStartInfo("cmd.exe", "/d /c ping -n 4 127.0.0.1 >nul & del /q \"" + me + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath() }); });
    }
  }

  // ---------- a Start menu shortcut that says which app it's for ----------
  // Windows only shows an app's notifications under its own name and picture when its shortcut carries its id.
  static class Link {
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    interface IShellLinkW {
      void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int n, IntPtr fd, uint f); void GetIDList(out IntPtr p); void SetIDList(IntPtr p);
      void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int n); void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string s);
      void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int n); void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string s);
      void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int n); void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string s);
      void GetHotkey(out short k); void SetHotkey(short k); void GetShowCmd(out int c); void SetShowCmd(int c);
      void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder s, int n, out int i); void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string s, int i);
      void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string s, uint r); void Resolve(IntPtr h, uint f); void SetPath([MarshalAs(UnmanagedType.LPWStr)] string s);
    }
    [StructLayout(LayoutKind.Sequential, Pack = 4)] struct PROPERTYKEY { public Guid id; public uint pid; }
    [StructLayout(LayoutKind.Explicit, Size = 24)] struct PROPVARIANT { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr p; }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    interface IPropertyStore { void GetCount(out uint n); void GetAt(uint i, out PROPERTYKEY k); void GetValue(ref PROPERTYKEY k, out PROPVARIANT v); void SetValue(ref PROPERTYKEY k, ref PROPVARIANT v); void Commit(); }
    [DllImport("shell32.dll")] static extern void SHChangeNotify(int what, uint flags, IntPtr a, IntPtr b);

    public static void Make(string file, string exe, string id) {
      var l = (IShellLinkW)new ShellLink();
      l.SetPath(exe);
      l.SetIconLocation(exe, 0);
      l.SetDescription("Small tools that sit on top of your screen");
      l.SetWorkingDirectory(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)); // not Pane's own folder, which an update moves
      var key = new PROPERTYKEY { id = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
      var v = new PROPVARIANT { vt = 31, p = Marshal.StringToCoTaskMemUni(id) };
      try { var s = (IPropertyStore)l; s.SetValue(ref key, ref v); s.Commit(); } finally { Marshal.FreeCoTaskMem(v.p); }
      Directory.CreateDirectory(Path.GetDirectoryName(file));
      ((System.Runtime.InteropServices.ComTypes.IPersistFile)l).Save(file, true);
      SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
    }
  }

  // ---------- the window ----------
  // Pane's own look: warm paper, plum ink, lilac buttons with a darker lip under them.
  class Card : Window {
    static Brush B(string hex) { var b = (Brush)new BrushConverter().ConvertFromString(hex); b.Freeze(); return b; }
    static readonly Brush CARD = B("#FBF8F3"), CARD_LIP = B("#D9CEBF"), WELL = B("#F2EDE5"), INK = B("#2B2733"), INK2 = B("#6F6777"), ACCENT = B("#B9A5F4"), LIP = B("#8E76DC");
    static readonly FontFamily FONT = new FontFamily("Segoe UI Variable Display, Segoe UI");
    static readonly IEasingFunction BOUNCY = new BackEase { Amplitude = 0.5, EasingMode = EasingMode.EaseOut }, SMOOTH = new CubicEase { EasingMode = EasingMode.EaseOut };
    static bool Calm { get { return !SystemParameters.ClientAreaAnimation; } } // animations are off in Windows' settings

    readonly StackPanel body = new StackPanel { Margin = new Thickness(34, 30, 34, 30) };
    readonly Grid all = new Grid();
    readonly TextBlock title, about;
    readonly Grid stage = new Grid { Margin = new Thickness(0, 24, 0, 0), Height = 56 };
    readonly StackPanel more = new StackPanel { Margin = new Thickness(0, 14, 0, 0) };
    readonly FrameworkElement icon;
    ScaleTransform fill;
    TextBlock barText;
    bool working;

    public Card(string heading, string line, bool small) {
      Title = "Pane Setup"; WindowStyle = WindowStyle.None; AllowsTransparency = true; Background = Brushes.Transparent; ResizeMode = ResizeMode.NoResize;
      WindowStartupLocation = WindowStartupLocation.CenterScreen; SizeToContent = SizeToContent.Height; Width = small ? 380 : 440; FontFamily = FONT; Foreground = INK; UseLayoutRounding = true;
      TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal);
      Icon = Picture();

      icon = new Image { Source = Picture(), Width = small ? 64 : 104, Height = small ? 64 : 104, HorizontalAlignment = HorizontalAlignment.Center, RenderTransformOrigin = new Point(0.5, 0.6), RenderTransform = new ScaleTransform(1, 1) };
      RenderOptions.SetBitmapScalingMode(icon, BitmapScalingMode.HighQuality);
      title = new TextBlock { Text = heading, FontSize = small ? 21 : 29, FontWeight = FontWeights.Bold, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, small ? 10 : 14, 0, 0) };
      about = new TextBlock { Text = line, FontSize = 14.5, Foreground = INK2, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap, LineHeight = 21, Margin = new Thickness(0, 6, 0, 0) };
      foreach (var e in new UIElement[] { icon, title, about, stage, more }) body.Children.Add(e);
      if (small) { body.Margin = new Thickness(28, 22, 28, 20); stage.Margin = new Thickness(0, 14, 0, 0); }

      // The card, its lip, and a soft shadow with room around it.
      all.Margin = new Thickness(26, 20, 26, 34);
      all.Children.Add(new Border { CornerRadius = new CornerRadius(34), Background = CARD_LIP, Margin = new Thickness(0, 8, 0, -6), Effect = new DropShadowEffect { BlurRadius = 26, ShadowDepth = 8, Direction = 270, Opacity = 0.24, Color = Color.FromRgb(43, 39, 51) } });
      all.Children.Add(new Border { CornerRadius = new CornerRadius(34), Background = CARD, Child = body });
      if (!small) all.Children.Add(CloseButton());
      all.RenderTransformOrigin = new Point(0.5, 0.5);
      Content = all;
      MouseLeftButtonDown += delegate { try { DragMove(); } catch { } };
      KeyDown += delegate(object o, KeyEventArgs e) { if (e.Key == Key.Escape && !working) Leave(); };
      Closing += delegate(object o, System.ComponentModel.CancelEventArgs e) { if (working) e.Cancel = true; };
      Loaded += delegate { Enter(); };
    }
    static BitmapSource Picture() {
      using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("icon.ico"))
        return BitmapDecoder.Create(s, BitmapCreateOptions.None, BitmapCacheOption.OnLoad).Frames.OrderByDescending(delegate(BitmapFrame f) { return f.PixelWidth; }).First();
    }

    static void To(Animatable what, DependencyProperty p, double v, int ms, IEasingFunction ease, Action then = null) {
      if (Calm) ms = 1;
      var a = new DoubleAnimation(v, TimeSpan.FromMilliseconds(ms)) { EasingFunction = ease };
      if (then != null) a.Completed += delegate { then(); };
      what.BeginAnimation(p, a);
    }
    static void Fade(UIElement e, double v, int ms, Action then = null) {
      var a = new DoubleAnimation(v, TimeSpan.FromMilliseconds(Calm ? 1 : ms));
      if (then != null) a.Completed += delegate { then(); };
      e.BeginAnimation(OpacityProperty, a);
    }
    static void Pop(UIElement e, double from, int ms) {
      var s = new ScaleTransform(from, from); e.RenderTransform = s;
      To(s, ScaleTransform.ScaleXProperty, 1, ms, BOUNCY); To(s, ScaleTransform.ScaleYProperty, 1, ms, BOUNCY);
    }
    void Enter() { if (Calm) return; all.Opacity = 0; Fade(all, 1, 160); Pop(all, 0.94, 380); Pop(icon, 0.6, 620); }
    public void Leave() {
      if (Calm) { working = false; Close(); return; }
      var s = new ScaleTransform(1, 1); all.RenderTransform = s;
      To(s, ScaleTransform.ScaleXProperty, 0.96, 150, SMOOTH); To(s, ScaleTransform.ScaleYProperty, 0.96, 150, SMOOTH);
      Fade(all, 0, 150, delegate { working = false; Close(); });
    }

    // A button that sits on its lip, and goes down onto it when it's pressed.
    static FrameworkElement Button(string text, Brush face, Brush lip, Action click) {
      var move = new TranslateTransform();
      var top = new Border { CornerRadius = new CornerRadius(20), Background = face, Margin = new Thickness(0, 0, 0, 5), RenderTransform = move, Child = new TextBlock { Text = text, FontSize = 16, FontWeight = FontWeights.Bold, Foreground = INK, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(18, 0, 18, 2) } };
      var g = new Grid { Height = 54, Cursor = Cursors.Hand, Background = Brushes.Transparent, Focusable = true, FocusVisualStyle = null };
      g.Children.Add(new Border { CornerRadius = new CornerRadius(20), Background = lip, Margin = new Thickness(0, 5, 0, 0) });
      g.Children.Add(top);
      Action<double> y = delegate(double v) { To(move, TranslateTransform.YProperty, v, v > 0 ? 60 : 220, v > 0 ? SMOOTH : BOUNCY); };
      var ring = new Border { CornerRadius = new CornerRadius(24), BorderBrush = LIP, BorderThickness = new Thickness(2), Margin = new Thickness(-4, -4, -4, -4), Visibility = Visibility.Collapsed, IsHitTestVisible = false };
      g.Children.Add(ring);
      g.GotKeyboardFocus += delegate { if (InputManager.Current.MostRecentInputDevice is KeyboardDevice) ring.Visibility = Visibility.Visible; };
      g.LostKeyboardFocus += delegate { ring.Visibility = Visibility.Collapsed; };
      g.MouseEnter += delegate { y(-2); };
      g.MouseLeave += delegate { y(0); };
      g.MouseLeftButtonDown += delegate(object o, MouseButtonEventArgs e) { e.Handled = true; g.CaptureMouse(); y(4); };
      g.MouseLeftButtonUp += delegate(object o, MouseButtonEventArgs e) { bool on = g.IsMouseCaptured && g.IsMouseOver; g.ReleaseMouseCapture(); y(on ? -2 : 0); if (on) click(); };
      g.KeyDown += delegate(object o, KeyEventArgs e) { if (e.Key == Key.Enter || e.Key == Key.Space) { e.Handled = true; click(); } };
      System.Windows.Automation.AutomationProperties.SetName(g, text);
      return g;
    }
    FrameworkElement CloseButton() {
      var x = new System.Windows.Shapes.Path { Data = Geometry.Parse("M0,0 L10,10 M10,0 L0,10"), Stroke = INK2, StrokeThickness = 2.2, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
      var b = new Border { Width = 34, Height = 34, CornerRadius = new CornerRadius(17), Background = Brushes.Transparent, HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 14, 14, 0), Child = x, Cursor = Cursors.Hand };
      b.MouseEnter += delegate { b.Background = WELL; }; b.MouseLeave += delegate { b.Background = Brushes.Transparent; };
      b.MouseLeftButtonDown += delegate(object o, MouseButtonEventArgs e) { e.Handled = true; };
      b.MouseLeftButtonUp += delegate { if (!working) Leave(); };
      System.Windows.Automation.AutomationProperties.SetName(b, "Close");
      return b;
    }
    // Swaps what's on the stage, one fading out as the next pops in.
    void Show(FrameworkElement e) {
      foreach (UIElement was in stage.Children.Cast<UIElement>().ToList()) { var w = was; w.IsHitTestVisible = false; Fade(w, 0, 110, delegate { stage.Children.Remove(w); }); }
      e.RenderTransformOrigin = new Point(0.5, 0.5);
      stage.Children.Add(e);
      if (!Calm) { e.Opacity = 0; Fade(e, 1, 160); Pop(e, 0.92, 340); }
    }
    void Say(string heading, string line) { title.Text = heading; about.Text = line; }
    public void Note(string s) { more.Children.Clear(); if (s != null) more.Children.Add(new TextBlock { Text = s, FontSize = 12.5, Foreground = INK2, TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap, LineHeight = 18 }); }
    public void Ask(params object[] pairs) { // text, primary?, action…
      var g = new Grid();
      for (int i = 0; i < pairs.Length; i += 3) {
        g.ColumnDefinitions.Add(new ColumnDefinition());
        bool main = (bool)pairs[i + 1];
        var b = Button((string)pairs[i], main ? ACCENT : WELL, main ? LIP : CARD_LIP, (Action)pairs[i + 2]);
        if (i > 0) b.Margin = new Thickness(12, 0, 0, 0);
        Grid.SetColumn(b, i / 3);
        g.Children.Add(b);
      }
      Show(g);
    }
    public void Bar(string text) {
      fill = new ScaleTransform(0, 1);
      var g = new Grid { Height = 54 };
      g.Children.Add(new Border { CornerRadius = new CornerRadius(20), Background = CARD_LIP, Margin = new Thickness(0, 5, 0, 0) });
      var clip = new Grid { Margin = new Thickness(0, 0, 0, 5), Background = WELL };
      clip.SizeChanged += delegate { clip.Clip = new RectangleGeometry(new Rect(0, 0, clip.ActualWidth, clip.ActualHeight), 20, 20); };
      clip.Children.Add(new Border { Background = ACCENT, RenderTransform = fill, RenderTransformOrigin = new Point(0, 0.5) });
      barText = new TextBlock { Text = text, FontSize = 15, FontWeight = FontWeights.SemiBold, Foreground = INK, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 0, 2) };
      clip.Children.Add(barText);
      g.Children.Add(clip);
      Show(g);
      working = true;
    }
    public void At(double v, string text = null) { To(fill, ScaleTransform.ScaleXProperty, Math.Max(0.03, Math.Min(1, v)), 260, SMOOTH); if (text != null) barText.Text = text; }

    // Does something slow away from the window, telling it how far it's got.
    void Do(Action<Action<double>> work, Action done, Action<string> bad) {
      double last = 0;
      var t = new Thread(delegate() {
        try {
          work(delegate(double v) { if (v - last < 0.01 && v < 1) return; last = v; Dispatcher.BeginInvoke((Action)delegate { At(v * 0.9, v >= 1 ? "Putting it in place…" : null); }); });
          Dispatcher.BeginInvoke((Action)delegate { At(1); working = false; done(); });
        } catch (Exception e) {
          Work.Log(e.ToString());
          string why = e is UnauthorizedAccessException || e is IOException ? "Pane's folder couldn't be written to. Check that the disk isn't full, and try again." : e.Message;
          Dispatcher.BeginInvoke((Action)delegate { working = false; bad(why); });
        }
      });
      t.SetApartmentState(ApartmentState.STA); t.IsBackground = true; t.Start();
    }

    // ---------- the pages ----------
    public static Card Installer() {
      string had = Work.Here ? Work.Version(Work.Exe) : null;
      var c = new Card("Pane", "Small tools that sit on top of your screen.\nDraw on it, run your music, jot a note, and more.", false);
      Action go = null;
      go = delegate {
        c.Note(null);
        c.Bar("Unpacking…");
        c.Do(Work.Install, delegate { c.Installed(); }, delegate(string why) {
          c.Say("That didn’t work", why);
          c.Ask("Try again", true, go);
        });
      };
      c.Ask(had == null ? "Install" : "Install again", true, go);
      c.Note(had == null ? "Goes in your own folder, so Windows won’t ask for an administrator." : "Pane " + had + " is here now. Your settings and drawings stay.");
      return c;
    }
    void Installed() {
      Say("Pane is ready", "Open it from the Start menu, or from its icon by the clock.");
      Pop(icon, 0.8, 560);
      Ask("Open Pane", true, (Action)delegate { Work.Open(); Leave(); });
    }
    public static Card Updater(int pid, bool unpacked) {
      var c = new Card("Updating Pane", "It opens again by itself.", true);
      c.ShowActivated = false; c.Topmost = true; // over what you're doing, without taking your typing
      c.Bar("One moment…");
      c.Loaded += delegate {
        c.Do(delegate(Action<double> p) { Work.WaitFor(pid); if (unpacked) { p(1); Work.Place(); } else Work.Install(p); }, delegate { Work.Open(); c.Leave(); }, delegate(string why) {
          c.Say("The update didn’t finish", why + "\nPane is still the version you had.");
          c.Ask("Open Pane", true, (Action)delegate { Work.Open(); c.Leave(); });
        });
      };
      return c;
    }
    public static Card Remover() {
      var c = new Card("Remove Pane?", "Everything Pane changed goes back to how it was.", false);
      bool everything = false;
      // Settings and drawings stay, unless this is on.
      var knob = new Ellipse { Width = 20, Height = 20, Fill = Brushes.White, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(4, 0, 0, 0), RenderTransform = new TranslateTransform() };
      var track = new Border { Width = 48, Height = 28, CornerRadius = new CornerRadius(14), Background = CARD_LIP, Child = knob };
      var row = new DockPanel { Cursor = Cursors.Hand, Background = Brushes.Transparent, Margin = new Thickness(4, 4, 4, 0), Focusable = true, FocusVisualStyle = null };
      DockPanel.SetDock(track, Dock.Right);
      row.Children.Add(track);
      row.Children.Add(new TextBlock { Text = "Delete my settings and notes too", FontSize = 14, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
      Action flip = delegate { everything = !everything; track.Background = everything ? ACCENT : CARD_LIP; To(knob.RenderTransform, TranslateTransform.XProperty, everything ? 20 : 0, 260, BOUNCY); };
      row.MouseLeftButtonDown += delegate(object o, MouseButtonEventArgs e) { e.Handled = true; flip(); };
      row.KeyDown += delegate(object o, KeyEventArgs e) { if (e.Key == Key.Space || e.Key == Key.Enter) { e.Handled = true; flip(); } };
      Action go = null, ask = null;
      ask = delegate { c.Ask("Keep it", false, (Action)c.Leave, "Remove", true, go); c.more.Children.Clear(); c.more.Children.Add(row); };
      go = delegate {
        c.Note(null);
        c.Bar("Removing…");
        c.At(0.4);
        c.Do(delegate(Action<double> p) { Work.Remove(everything); }, delegate {
          c.Say("Pane is gone", everything ? "Your settings and notes went with it." : "Your settings and notes are kept, in case you come back.");
          c.Ask("Done", true, (Action)c.Leave);
        }, delegate(string why) { c.Say("That didn’t work", why); ask(); });
      };
      ask();
      return c;
    }

    // Each page as a picture, twice its size.
    public static void Pictures(string dir) {
      Directory.CreateDirectory(dir);
      var pages = new Dictionary<string, Func<Card>> {
        { "install", Installer }, { "remove", Remover },
        { "bar", delegate { var c = Installer(); c.stage.Children.Clear(); c.Note(null); c.Bar("Unpacking…"); c.fill.ScaleX = 0.45; return c; } },
        { "done", delegate { var c = Installer(); c.stage.Children.Clear(); c.Note(null); c.Installed(); return c; } },
        { "update", delegate { var c = new Card("Updating Pane", "It opens again by itself.", true); c.Bar("Putting it in place…"); c.fill.ScaleX = 0.7; return c; } },
      };
      foreach (var p in pages) {
        var c = p.Value();
        var root = (FrameworkElement)c.Content; c.Content = null; c.working = false;
        foreach (UIElement e in c.stage.Children) { e.BeginAnimation(OpacityProperty, null); e.Opacity = 1; e.RenderTransform = null; }
        c.icon.RenderTransform = null;
        TextElement.SetFontFamily(root, FONT); TextElement.SetForeground(root, INK);
        var back = new Border { Background = B("#5C7A99"), Child = root };
        back.Measure(new Size(c.Width, double.PositiveInfinity)); back.Arrange(new Rect(back.DesiredSize)); back.UpdateLayout();
        var r = new RenderTargetBitmap((int)(back.ActualWidth * 2), (int)(back.ActualHeight * 2), 192, 192, PixelFormats.Pbgra32);
        r.Render(back);
        var png = new PngBitmapEncoder(); png.Frames.Add(BitmapFrame.Create(r));
        using (var f = File.Create(Path.Combine(dir, "setup-" + p.Key + ".png"))) png.Save(f);
      }
    }
  }

  static class Setup {
    static int After(string[] a, string flag) { int i = Array.IndexOf(a, flag), pid; return i >= 0 && i + 1 < a.Length && int.TryParse(a[i + 1], out pid) ? pid : 0; }
    static int Window(Func<Card> card) {
      var app = new Application { ShutdownMode = ShutdownMode.OnLastWindowClose };
      app.DispatcherUnhandledException += delegate(object o, DispatcherUnhandledExceptionEventArgs e) { Work.Log(e.Exception.ToString()); };
      app.Run(card());
      return 0;
    }

    [STAThread]
    static int Main(string[] a) {
      bool quiet = a.Contains("--quiet");
      try {
        int i;
        if ((i = Array.IndexOf(a, "--pack")) >= 0) { Pack.Make(a[i + 1], a[i + 2]); return 0; }
        if ((i = Array.IndexOf(a, "--extract")) >= 0) { Pack.Extract(a[i + 1], null); return 0; }
        if ((i = Array.IndexOf(a, "--pictures")) >= 0) { Card.Pictures(a[i + 1]); return 0; }
        bool remove = a.Contains("--uninstall") || Path.GetFileName(Pack.Me).Equals("Uninstall Pane.exe", StringComparison.OrdinalIgnoreCase);
        if (remove && Work.FromCopy(a.Contains("--uninstall") ? a : a.Concat(new[] { "--uninstall" }).ToArray())) return 0;
        if (a.Contains("--after")) Work.WaitFor(After(a, "--after"));
        // One at a time: opened twice, the second leaves it to the first.
        var one = new Mutex(false, "Local\\Pane-Setup");
        try { if (!one.WaitOne(quiet || a.Contains("--update") || a.Contains("--swap") ? 120000 : 0)) return 2; } catch (AbandonedMutexException) { }
        if (remove) {
          if (quiet) Work.Remove(a.Contains("--everything")); else Window(Card.Remover);
          Work.Tidy();
          return 0;
        }
        if (a.Contains("--update") || a.Contains("--swap")) {
          bool unpacked = a.Contains("--swap"); int pid = After(a, unpacked ? "--swap" : "--update");
          if (quiet) { Work.WaitFor(pid); if (unpacked) Work.Place(); else Work.Install(null); Work.Open(); } else Window(delegate { return Card.Updater(pid, unpacked); });
          Work.Tidy();
          return 0;
        }
        if (quiet) { Work.Install(null); if (a.Contains("--open")) Work.Open(); return 0; }
        return Window(Card.Installer);
      } catch (Exception e) {
        Work.Log(e.ToString());
        return 1;
      }
    }
  }
}
