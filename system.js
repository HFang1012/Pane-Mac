// What Pane asks the computer it's on, where a Mac and Windows need different questions: which app is in
// front and putting it back, the chime, and where Pane's own little helpers are.
//
// On Windows most answers come from pane-desk.exe (native/win/PaneDesk.cs). Starting a program there is slow, so
// it's started once, the first time something's asked, and stays open. It ends when Pane does.
const { app, screen } = require('electron');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const WIN = process.platform === 'win32'; // the real system, whatever Platform is pretending to be

// ---------- the helpers ----------
// They sit inside app.asar's unpacked twin in the built app. While working on Pane they're built on first use.
function helperPath(name = 'pane-files') {
  const p = path.join(__dirname, 'native', WIN ? `${name}.exe` : name).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  if (!app.isPackaged) {
    try { require('./scripts/native.js').buildOne(name, { quiet: true }); } catch (err) { console.warn(`Couldn’t build ${name}:`, err.message); }
  }
  return p;
}

// ---------- Windows: one question, one answer ----------
const desk = { proc: null, n: 0, waiting: new Map(), rest: '', fails: 0 };
function deskProc() {
  if (desk.proc || desk.fails > 5) return desk.proc;
  let p;
  try { p = spawn(helperPath('pane-desk'), [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); } catch { desk.fails++; return null; }
  desk.proc = p;
  desk.rest = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    const lines = (desk.rest + d).split('\n');
    desk.rest = lines.pop();
    for (const line of lines) {
      let a;
      try { a = JSON.parse(line); } catch { continue; }
      const w = desk.waiting.get(a.id);
      if (!w) continue;
      desk.waiting.delete(a.id);
      clearTimeout(w.timer);
      w.done(a);
    }
  });
  p.stdin.on('error', () => {});
  const gone = () => {
    if (desk.proc !== p) return;
    desk.proc = null;
    desk.fails++; // one that can't stay up isn't started forever
    for (const w of desk.waiting.values()) { clearTimeout(w.timer); w.done({ error: 'gone' }); }
    desk.waiting.clear();
  };
  p.on('error', gone);
  p.on('exit', gone);
  return p;
}
/** Asks pane-desk. Never throws: no answer is { error }. */
function ask(op, more = {}, timeout = 8000) {
  if (!WIN) return Promise.resolve({ error: 'not Windows' });
  return new Promise((done) => {
    const p = deskProc();
    if (!p) return done({ error: 'no helper' });
    const id = ++desk.n;
    desk.waiting.set(id, { done: (a) => { if (!a.error) desk.fails = 0; done(a); }, timer: setTimeout(() => { desk.waiting.delete(id); done({ error: 'timed out' }); }, timeout) });
    p.stdin.write(`${JSON.stringify({ ...more, id, op })}\n`);
  });
}
/** Ready before it's needed, so the first wheel doesn't wait for it to start. */
const warm = () => { if (WIN) deskProc(); };
/**
 * Windows opens a menu when Alt is let go on its own, and Start when the Windows key is. A press of a key that
 * does nothing in between stops both. Called when holding one of them has opened something of Pane's.
 */
function maskKey() {
  if (WIN) deskProc()?.stdin.write('{"op":"mask"}\n');
}

// ---------- the app in front ----------
// On a Mac a bundle id (lsappinfo needs no permission); on Windows, its window. Null when that's Pane itself.
async function frontApp() {
  if (WIN) {
    const f = await ask('front', {}, 1500);
    return f.hwnd && f.pid !== process.pid ? { hwnd: f.hwnd, pid: f.pid, exe: f.exe, name: f.name } : null;
  }
  const id = await new Promise((resolve) => {
    execFile('lsappinfo', ['front'], (err, asn) => {
      if (err || !asn.trim()) return resolve(null);
      execFile('lsappinfo', ['info', '-only', 'bundleid', asn.trim()], (err2, out) => {
        resolve((!err2 && /"CFBundleIdentifier"="([^"]+)"/.exec(out)?.[1]) || null);
      });
    });
  });
  return id && id !== 'com.pane.app' && !id.startsWith('com.github.Electron') ? id : null;
}
/** Puts that app in front again, then calls back. */
function giveFront(front, then = () => {}) {
  if (!front) return then();
  if (WIN) return void ask('activate', { hwnd: front.hwnd }, 1000).then(then);
  execFile('osascript', ['-e', `tell application id "${front.replace(/"/g, '')}" to activate`], then);
}
/**
 * Brings one of Pane's own windows to the front, ready for typing. Windows only lets the program you're using
 * decide what comes forward, and a key Pane heard from another app doesn't count, so there the helper asks.
 * `steal: false` leaves a Mac's app in front if it doesn't want to give way.
 */
function comeForward(w, steal = true) {
  w.show();
  w.focus();
  if (!WIN) { if (steal) app.focus({ steal: true }); return; }
  const hwnd = Number(w.getNativeWindowHandle().readBigUInt64LE());
  ask('activate', { hwnd }, 1000).then(() => { if (!w.isDestroyed() && w.isVisible()) w.webContents.focus(); });
}

// ---------- places on screen ----------
// Windows' own numbers are the screen's real pixels. Pane's are scaled ("150%"), each screen by its own amount.
// On a Mac both are the same.
const toReal = (p) => (WIN ? screen.dipToScreenPoint({ x: Math.round(p.x), y: Math.round(p.y) }) : p);
const fromReal = (r) => {
  if (!WIN) return r;
  const b = screen.screenToDipRect(null, { x: Math.round(r.x), y: Math.round(r.y), width: Math.max(1, Math.round(r.w || 1)), height: Math.max(1, Math.round(r.h || 1)) });
  return { ...r, x: b.x, y: b.y, w: b.width, h: b.height };
};

// ---------- sound ----------
function chime() {
  if (WIN) ask('chime', { name: 'Notification.Reminder' });
  else execFile('afplay', ['-v', '0.6', '/System/Library/Sounds/Glass.aiff'], () => {});
}

// ---------- which music apps are here ----------
function hasMusicApp(id) {
  const spots = WIN
    ? { spotify: [['APPDATA', 'Spotify\\Spotify.exe'], ['LOCALAPPDATA', 'Microsoft\\WindowsApps\\Spotify.exe']], music: [['LOCALAPPDATA', 'Microsoft\\WindowsApps\\AppleMusic.exe']] }[id]
      .map(([v, rest]) => process.env[v] && path.join(process.env[v], rest))
    : id === 'spotify' ? ['/Applications/Spotify.app', path.join(app.getPath('home'), 'Applications/Spotify.app')] : ['/System/Applications/Music.app'];
  // lstat: the ones from Microsoft's store are links that can't be followed.
  return spots.some((p) => { try { return !!p && !!fs.lstatSync(p); } catch { return false; } });
}

module.exports = { WIN, helperPath, ask, warm, maskKey, frontApp, giveFront, comeForward, toReal, fromReal, chime, hasMusicApp };
