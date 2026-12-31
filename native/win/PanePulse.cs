// pane-pulse on Windows: Pulse's helper (tools/pulse/), an auto clicker that runs for as long as Pulse is in Pane.
// The same words in and out as native/pane-pulse.m; that file lists them all. What differs: key codes are Windows'
// own (virtual keys), and spots and picks are in real pixels.
//
// The hooks sit ahead of every app, so a key bound here is Pulse's alone: binding plain F6 or Q never types into the
// app in front while Pulse is on. Off, only the master key is taken. Everything Pulse presses carries a mark of its
// own, so its own clicks and keys never set anything off.
//
// Each running profile has a thread of its own that sleeps to the next beat on a deadline. A press always gets its
// release, however a run ends. If Pane goes away (stdin closes), every run stops and lets go before this leaves.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

namespace PaneApp {
  class Runner {
    public string Id; public IDictionary<string, object> P; public double Delay; public string Same;
    public long Count, Reported; public volatile bool Halted; public volatile string Why;
    readonly ManualResetEvent wake = new ManualResetEvent(false);
    readonly Sleeper nap = new Sleeper();
    // 0 to 1, from the system's own randomness: worked out anew for every beat, never a sequence that could come round again.
    static readonly System.Security.Cryptography.RNGCryptoServiceProvider dice = new System.Security.Cryptography.RNGCryptoServiceProvider();
    static double Roll() { var b = new byte[4]; dice.GetBytes(b); return BitConverter.ToUInt32(b, 0) / 4294967296.0; }
    static readonly double TICK = 1000.0 / Stopwatch.Frequency;
    static double Now { get { return Stopwatch.GetTimestamp() * TICK; } }

    public void Stop(string why) { if (Why == null) Why = why; Halted = true; wake.Set(); }
    bool Until(double at) { // true when told to stop
      while (!Halted) {
        double left = at - Now;
        if (left <= 0) return false;
        if (left > 40) wake.WaitOne((int)(left - 20)); // stopping ends a long wait at once
        else if (left > 1.2) nap.Ms(left - 0.7);
        else Thread.SpinWait(40); // the last stretch, for an even beat at high rates
      }
      return true;
    }
    bool Sleep(double ms) { return ms > 0 ? Until(Now + ms) : Halted; }

    bool AtSpots { get { return Json.S(P, "where") == "spots" && Json.A(P, "spots").Length > 0; } }
    static void MoveTo(double x, double y) {
      int l = Hook.GetSystemMetrics(76), t = Hook.GetSystemMetrics(77), w = Hook.GetSystemMetrics(78), h = Hook.GetSystemMetrics(79); // every screen together
      var i = Win.Mouse(0x8000 | 0x4000 | 1, 0);
      i.mi.dx = (int)Math.Round((x - l) * 65535 / Math.Max(1, w - 1)); i.mi.dy = (int)Math.Round((y - t) * 65535 / Math.Max(1, h - 1));
      Win.Send(i);
    }
    void Act(long n) {
      var a = Json.Get(P, "action") as IDictionary<string, object>;
      string kind = Json.S(a, "kind", "click");
      double press = Json.N(P, "press"), every = Math.Max(1, Json.N(P, "every", 100));
      if (kind == "click" || kind == "scroll") {
        if (AtSpots) {
          var spots = Json.A(P, "spots");
          var s = (IDictionary<string, object>)spots[n % spots.Length];
          double x = Json.N(s, "x"), y = Json.N(s, "y"), w = Json.N(P, "wiggle");
          if (w > 0) { double turn = Roll() * 2 * Math.PI, r = w * Math.Sqrt(Roll()); x += r * Math.Cos(turn); y += r * Math.Sin(turn); }
          MoveTo(x, y);
        }
        if (kind == "scroll") {
          int amt = (int)Math.Max(1, Math.Min(50, Json.N(a, "amount", 3))) * 120;
          string dir = Json.S(a, "dir", "down");
          Win.Send(Win.Mouse(dir == "left" || dir == "right" ? 0x1000u : 0x800u, unchecked((uint)(dir == "up" || dir == "right" ? amt : -amt))));
          return;
        }
        string b = Json.S(a, "button", "left");
        bool right = (b == "right") != (Hook.Swapped && b != "middle");
        uint down = b == "middle" ? 0x20u : right ? 8u : 2u;
        int times = (int)Math.Max(1, Math.Min(3, Json.N(a, "times", 1)));
        double gap = Math.Min(25, every * 0.4 / times);
        for (int t = 1; t <= times; t++) {
          Win.Send(Win.Mouse(down, 0));
          if (press > 0) Sleep(press); // cut short by a stop, but the release still comes
          Win.Send(Win.Mouse(down << 1, 0));
          if (t < times && Sleep(gap)) break;
        }
        return;
      }
      if (kind == "key") {
        int code = (int)Json.N(a, "code", -1), mods = (int)Json.N(a, "mods");
        if (code <= 0) return;
        for (int i = 0; i < 4; i++) if ((mods & (1 << i)) != 0) Win.Send(Win.Key(MODS[i], true));
        Win.Send(Win.Key(code, true));
        if (press > 0) Sleep(press); else nap.Ms(Math.Min(8, every * 0.4)); // some apps miss a key that's up the instant it's down
        Win.Send(Win.Key(code, false));
        for (int i = 3; i >= 0; i--) if ((mods & (1 << i)) != 0) Win.Send(Win.Key(MODS[i], false));
        return;
      }
      if (kind == "type") {
        string text = Json.S(a, "text", "").Replace("\r\n", "\n");
        for (int i = 0; i < text.Length && !Halted; i++) {
          char c = text[i];
          if (c == '\n' || c == '\r') Win.Send(Win.Key(13, true), Win.Key(13, false));
          else if (c == '\t') Win.Send(Win.Key(9, true), Win.Key(9, false));
          else if (char.IsHighSurrogate(c) && i + 1 < text.Length) { Win.Send(Char(c, true), Char(text[i + 1], true), Char(c, false), Char(text[i + 1], false)); i++; }
          else Win.Send(Char(c, true), Char(c, false));
          nap.Ms(Math.Min(6, every * 0.5));
        }
      }
    }
    static readonly int[] MODS = { 0xA2, 0xA4, 0xA0, 0x5B };
    static Win.INPUT Char(char c, bool down) { return new Win.INPUT { type = 1, ki = new Win.KEYBDINPUT { wScan = c, dwFlags = down ? 4u : 6u, dwExtraInfo = Win.OURS } }; }

    public void Run() {
      if (Delay > 0) { IO.Line(new Obj("ev", "wait", "id", Id, "ms", Delay)); Sleep(Delay); }
      if (!Halted) {
        IO.Line(new Obj("ev", "run", "id", Id));
        double every = Math.Max(1, Json.N(P, "every", 100)), jitter = Math.Max(0, Math.Min(0.9, Json.N(P, "jitter")));
        var stop = Json.Get(P, "stop") as IDictionary<string, object>;
        string until = Json.S(stop, "kind", "never"); double n = Json.N(stop, "n");
        double t0 = Now, next = t0;
        for (long i = 0; !Halted; i++) {
          Act(i);
          long done = Interlocked.Increment(ref Count);
          if (until == "count" && done >= n) { Stop("done"); break; }
          next += Math.Max(1, every * (1 + jitter * (Roll() * 2 - 1)));
          double now = Now;
          if (next < now) next = now; // a slow app held us up: carry on from here, never in a burst to catch up
          if (until == "time" && next - t0 > n) { Until(t0 + n); Stop("done"); break; }
          if (Until(next)) break;
        }
      }
      lock (Pulse.gate) Pulse.runners.Remove(Id);
      IO.Line(new Obj("ev", "end", "id", Id, "n", Interlocked.Read(ref Count), "why", Why ?? "stopped"));
    }
  }

  static class Pulse {
    public static readonly object gate = new object();
    public static readonly Dictionary<string, Runner> runners = new Dictionary<string, Runner>();
    static List<IDictionary<string, object>> profiles = new List<IDictionary<string, object>>();
    static bool on, escStops = true, picking, leftTaken, rightTaken;
    static IDictionary<string, object> master;
    static string listening; // null, trigger or action
    static int held; // modifiers down now: 1 Ctrl, 2 Alt, 4 Shift, 8 Windows, 16 Fn
    static readonly HashSet<int> down = new HashSet<int>(), keysTaken = new HashSet<int>(), buttonsTaken = new HashSet<int>();

    [DllImport("user32.dll")] static extern uint MapVirtualKeyExW(uint code, uint type, IntPtr layout);
    [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);

    // ---------- what a key is called ----------
    static readonly Dictionary<int, string[]> SPECIAL = new Dictionary<int, string[]> {
      { 0x08, new[] { "Backspace", "Back" } }, { 0x09, new[] { "Tab", "Tab" } }, { 0x0D, new[] { "Enter", "Enter" } }, { 0x13, new[] { "Pause", "Pause" } }, { 0x14, new[] { "Caps Lock", "Caps" } }, { 0x1B, new[] { "Escape", "Esc" } },
      { 0x20, new[] { "Space", "Space" } }, { 0x21, new[] { "Page Up", "PgUp" } }, { 0x22, new[] { "Page Down", "PgDn" } }, { 0x23, new[] { "End", "End" } }, { 0x24, new[] { "Home", "Home" } }, { 0x25, new[] { "Left Arrow", "←" } },
      { 0x26, new[] { "Up Arrow", "↑" } }, { 0x27, new[] { "Right Arrow", "→" } }, { 0x28, new[] { "Down Arrow", "↓" } }, { 0x2C, new[] { "Print Screen", "PrtSc" } }, { 0x2D, new[] { "Insert", "Ins" } }, { 0x2E, new[] { "Delete", "Del" } }, { 0x5D, new[] { "Menu key", "Menu" } },
      { 0x6A, new[] { "Numpad *", "Num *" } }, { 0x6B, new[] { "Numpad +", "Num +" } }, { 0x6D, new[] { "Numpad -", "Num -" } }, { 0x6E, new[] { "Numpad .", "Num ." } }, { 0x6F, new[] { "Numpad /", "Num /" } }, { 0x90, new[] { "Num Lock", "Num" } }, { 0x91, new[] { "Scroll Lock", "ScrLk" } },
      { 0xAD, new[] { "Mute", "Mute" } }, { 0xAE, new[] { "Volume Down", "Vol −" } }, { 0xAF, new[] { "Volume Up", "Vol +" } }, { 0xB0, new[] { "Next Track", "Next" } }, { 0xB1, new[] { "Previous Track", "Prev" } }, { 0xB3, new[] { "Play or Pause", "Play" } },
    };
    static readonly string[] MODS = { "Ctrl", "Alt", "Shift", "Win", "Fn" }, MODNAMES = { "Ctrl", "Alt", "Shift", "Windows key", "Fn" };
    static List<object> Mods(int m, string[] names) { var l = new List<object>(); for (int i = 0; i < 5; i++) if ((m & (1 << i)) != 0) l.Add(names[i]); return l; }
    static Obj Describe(int vk, int mods) {
      string name, sym; string[] s;
      if (SPECIAL.TryGetValue(vk, out s)) { name = s[0]; sym = s[1]; }
      else if (vk >= 0x70 && vk <= 0x87) name = sym = "F" + (vk - 0x6F);
      else if (vk >= 0x60 && vk <= 0x69) { name = "Numpad " + (vk - 0x60); sym = "Num " + (vk - 0x60); }
      else {
        uint pid; uint c = MapVirtualKeyExW((uint)vk, 2, GetKeyboardLayout(Win.GetWindowThreadProcessId(Win.GetForegroundWindow(), out pid))) & 0xFFFF;
        name = sym = c > 32 ? ((char)c).ToString().ToUpperInvariant() : "Key " + vk;
      }
      var symbols = Mods(mods, MODS); symbols.Add(sym);
      var words = Mods(mods, MODNAMES); words.Add(name);
      return new Obj("ev", "key", "code", vk, "mods", mods, "symbols", symbols, "name", string.Join(" ", words));
    }
    static Obj DescribeButton(int b) {
      string s = b == 2 ? "Middle" : b == 3 ? "Back" : b == 4 ? "Forward" : "Button " + (b + 1);
      return new Obj("ev", "button", "button", b, "symbols", new List<object> { s }, "name", b <= 4 ? s + " mouse button" : "Mouse button " + (b + 1));
    }

    // ---------- starting and stopping ----------
    static IDictionary<string, object> Profile(string id) { return profiles.FirstOrDefault(delegate(IDictionary<string, object> p) { return Json.S(p, "id") == id; }); }
    static void Start(string id, double delay) {
      var p = Profile(id);
      if (p == null || runners.ContainsKey(id)) return;
      var r = new Runner { Id = id, P = p, Delay = delay, Same = Json.Str(p) };
      runners[id] = r;
      new Thread(r.Run) { IsBackground = true, Priority = ThreadPriority.Highest }.Start();
    }
    static void Stop(string id, string why) { Runner r; if (runners.TryGetValue(id, out r)) r.Stop(why); }
    static void StopAll(string why) { foreach (var r in runners.Values) r.Stop(why); }

    // ---------- the keys ----------
    static bool Matches(object t, bool key, int code, int mods) {
      var d = t as IDictionary<string, object>;
      if (d == null) return false;
      return key ? Json.S(d, "kind") == "key" && (int)Json.N(d, "code", -1) == code && (int)Json.N(d, "mods") == mods : Json.S(d, "kind") == "mouse" && (int)Json.N(d, "button", -1) == code;
    }
    static bool Pressed(bool key, int code, int mods, bool repeat) {
      if (Matches(master, key, code, mods)) { if (!repeat) IO.Line(new Obj("ev", "master")); return true; }
      if (!on) return false;
      foreach (var p in profiles) {
        if (!Json.B(p, "on") || !Matches(Json.Get(p, "trigger"), key, code, mods)) continue;
        if (repeat) return true;
        string id = Json.S(p, "id"); bool hold = Json.S(p, "mode") == "hold";
        if (runners.ContainsKey(id)) { if (!hold) Stop(id, "key"); } else Start(id, hold ? 0 : Json.N(p, "delay"));
        return true;
      }
      return false;
    }
    static void Released(bool key, int code) {
      foreach (var p in profiles) {
        var t = Json.Get(p, "trigger") as IDictionary<string, object>;
        if (Json.S(p, "mode") == "hold" && t != null && Matches(t, key, code, (int)Json.N(t, "mods"))) Stop(Json.S(p, "id"), "key");
      }
    }
    static int ModOf(int vk) { return vk == 0xA2 || vk == 0xA3 || vk == 0x11 ? 1 : vk == 0xA4 || vk == 0xA5 || vk == 0x12 ? 2 : vk == 0xA0 || vk == 0xA1 || vk == 0x10 ? 4 : vk == 0x5B || vk == 0x5C ? 8 : 0; }
    static readonly IntPtr TAKE = new IntPtr(1);

    static IntPtr OnKey(int code, IntPtr w, IntPtr l) {
      if (code != 0) return Hook.CallNextHookEx(IntPtr.Zero, code, w, l);
      var k = (Hook.KEY)Marshal.PtrToStructure(l, typeof(Hook.KEY));
      if (k.extra == Win.OURS) return Hook.CallNextHookEx(IntPtr.Zero, code, w, l);
      bool take = false, mask = false;
      lock (gate) {
        int vk = (int)k.vk, mod = ModOf(vk);
        // Most keyboards keep Fn to themselves. The ones that send it send this scan code, with no key of its own.
        if (vk == 0xFF && (k.scan & 0xFF) == 0x63 && (k.flags & 1) != 0) mod = 16;
        else if ((held & 16) != 0 && Win.GetAsyncKeyState(0xFF) >= 0) held &= ~16; // let go where Pane couldn't see
        bool up = (k.flags & 0x80) != 0, repeat = !up && !down.Add(vk);
        if (up) down.Remove(vk);
        if (mod != 0) {
          // AltGr arrives as a Ctrl nobody pressed, then Alt.
          if (k.scan != 0x21D) { if (up) held &= ~mod; else held |= mod; }
          if (listening != null) { if (!repeat) IO.Line(new Obj("ev", "mods", "symbols", Mods(held, MODS))); take = !up; }
        } else if (up) { if (keysTaken.Remove(vk)) { Released(true, vk); take = true; } }
        else if (listening != null) {
          take = true;
          if (!repeat) { keysTaken.Add(vk); IO.Line(vk == 0x1B && held == 0 ? new Obj("ev", "cancelled") : Describe(vk, listening == "action" ? held & 15 : held)); listening = null; }
        } else if (picking) { if (vk == 0x1B) { picking = false; keysTaken.Add(vk); IO.Line(new Obj("ev", "cancelled")); take = true; } }
        else if (Pressed(true, vk, held, repeat)) { keysTaken.Add(vk); take = true; mask = !repeat && (held & 10) != 0; }
        else if (vk == 0x1B && escStops && runners.Count > 0) { StopAll("esc"); keysTaken.Add(vk); take = true; }
      }
      if (mask) ThreadPool.QueueUserWorkItem(delegate { Win.Mask(); }); // apps never saw the key, so Alt or Windows on its own would open a menu
      return take ? TAKE : Hook.CallNextHookEx(IntPtr.Zero, code, w, l);
    }
    static IntPtr OnMouse(int code, IntPtr w, IntPtr l) {
      int m = w.ToInt32();
      if (code != 0 || m == 0x200 || m == 0x20A || m == 0x20E) return Hook.CallNextHookEx(IntPtr.Zero, code, w, l); // moving and scrolling, straight through
      var e = (Hook.MOUSE)Marshal.PtrToStructure(l, typeof(Hook.MOUSE));
      if (e.extra == Win.OURS) return Hook.CallNextHookEx(IntPtr.Zero, code, w, l);
      bool take = false;
      lock (gate) switch (m) {
        case 0x201: if (picking) { picking = false; leftTaken = take = true; IO.Line(new Obj("ev", "picked", "x", e.at.x, "y", e.at.y)); } break;
        case 0x202: take = leftTaken; leftTaken = false; break;
        case 0x204: if (picking) { picking = false; rightTaken = take = true; IO.Line(new Obj("ev", "cancelled")); } break;
        case 0x205: take = rightTaken; rightTaken = false; break;
        case 0x207: case 0x20B: {
          int b = m == 0x207 ? 2 : 2 + (int)(e.data >> 16);
          if (listening == "trigger") { buttonsTaken.Add(b); IO.Line(DescribeButton(b)); listening = null; take = true; }
          else if (listening == null && !picking && Pressed(false, b, 0, false)) { buttonsTaken.Add(b); take = true; }
          break;
        }
        case 0x208: case 0x20C: { int b = m == 0x208 ? 2 : 2 + (int)(e.data >> 16); if (buttonsTaken.Remove(b)) { Released(false, b); take = true; } break; }
      }
      return take ? TAKE : Hook.CallNextHookEx(IntPtr.Zero, code, w, l);
    }

    // ---------- commands from Pane ----------
    static void Command(IDictionary<string, object> c) {
      string op = Json.S(c, "op"), id = Json.S(c, "id", "");
      if (op == "config") {
        on = Json.B(c, "on"); escStops = Json.B(c, "esc", true); master = Json.Get(c, "master") as IDictionary<string, object>;
        profiles = Json.A(c, "profiles").OfType<IDictionary<string, object>>().Where(delegate(IDictionary<string, object> p) { return Json.S(p, "id") != null; }).ToList();
        foreach (var r in runners.Values.ToList()) { var now = Profile(r.Id); if (!on || now == null || !Json.B(now, "on") || Json.Str(now) != r.Same) r.Stop("stopped"); } // gone, turned off or changed
      } else if (op == "start") Start(id, Math.Max(0, Json.N(c, "delay")));
      else if (op == "stop") Stop(id, "stopped");
      else if (op == "stopAll") StopAll("stopped");
      else if (op == "listen") { picking = false; listening = Json.S(c, "for") == "action" ? "action" : "trigger"; }
      else if (op == "pick") { listening = null; picking = true; }
      else if (op == "cancel") { listening = null; picking = false; }
    }

    static Hook.Proc keys, mice; // kept, or they're collected while Windows still calls them
    static int Main(string[] a) {
      Win.RealPixels();
      if (a.Length > 0 && a[0] == "trusted") { IO.Line(new Obj("trusted", true)); return 0; }
      keys = OnKey; mice = OnMouse;
      bool ok = Hook.Keys(keys) != IntPtr.Zero && Hook.Mice(mice) != IntPtr.Zero;
      IO.Line(new Obj("ev", "ready", "tap", ok));
      var report = new Timer(delegate { // how many so far, for Pulse's page and badge
        List<Runner> now; lock (gate) { if (runners.Count == 0) return; now = runners.Values.ToList(); }
        foreach (var r in now) { long n = Interlocked.Read(ref r.Count); if (n != r.Reported) { r.Reported = n; IO.Line(new Obj("ev", "count", "id", r.Id, "n", n)); } }
      }, null, 100, 100);
      var reader = new Thread(delegate() {
        var input = IO.In(); string line;
        while ((line = input.ReadLine()) != null) { IDictionary<string, object> c = null; try { c = Json.Parse(line); } catch { } if (c != null) lock (gate) Command(c); }
        lock (gate) { StopAll("stopped"); listening = null; picking = false; on = false; }
        for (int i = 0; i < 40; i++) { lock (gate) if (runners.Count == 0) break; Thread.Sleep(25); } // every run lets go first
        GC.KeepAlive(report);
        Environment.Exit(0);
      });
      reader.IsBackground = true; reader.Start();
      Hook.Pump();
      return 0;
    }
  }
}
