// What a plugin does on Windows. The engine (engine.js) decides; this asks Windows for it, through Pane's helper
// that stays open (native/win/PaneDesk.cs). Where Windows and a Mac differ:
//
//   a limit            Windows holds an app to its share itself (a job's CPU rate), so nothing is ever paused. An app
//                      is many programs, and each has a limit of its own: split() shares the app's out between them.
//   the background     efficiency mode: last in line, and on the cores that use less power
//   memory             past its line, the app is minimized and hands back what it holds but isn't using
//   its own volume     the app's place in Windows' volume mixer, so 100% is the most
//   its own network    the same proxy as on a Mac. Windows doesn't say what each app moves unless Pane runs as
//                      administrator, so a speed limit needs the proxy too
//   Keep running       Windows told not to slow the app for being behind others
//
// The helper puts all of it back when it ends, however Pane went.
const fs = require('fs');
const { win32: path } = require('path');
const { spawn } = require('child_process');
const { ask } = require('pane:system');
const Debug = require('pane:debug-win');

const { base, folder, startsAll } = Debug;
// Parts of Windows itself, on top of the ones Debug won't end: never limited or put in the background.
const SHELL = /^(StartMenuExperienceHost|ShellExperienceHost|ShellHost|SearchHost|SearchApp|TextInputHost|ctfmon|audiodg|RuntimeBroker|ApplicationFrameHost|LockApp|taskhostw|conhost|smartscreen)$/i;
const isProtected = (exe) => { const b = base(exe); return Debug.PROTECTED.test(b) || SHELL.test(b); };

const fromStore = (exe) => /\\WindowsApps\\/i.test(exe || ''); // from Microsoft's store: these can't be opened by their file
// An app is known by its file. Some move with every update ("app-1.0.9203\Discord.exe", a store app's version), so
// the part that changes is left out.
const keyOf = (exe) => String(exe || '').toLowerCase().replace(/\\app-[\d.]+\\/, '\\app-*\\').replace(/(\\windowsapps\\[^\\_]+)_[^\\]+\\/, '$1_*\\');
const okKey = (s) => typeof s === 'string' && s.length < 400 && /^[a-z]:\\[^"<>|?]+\.exe$/i.test(s);

/** Every program: pid -> { pid, ppid, uid, time, rss, exe, born }. uid is -1 for your own (as on a Mac without one). */
async function procs() {
  const st = await ask('stats', { brief: true }, 4000);
  const out = new Map();
  for (const [pid, ppid, mine, time, mem, , , exe, born] of st.procs || []) out.set(pid, { pid, ppid, uid: mine ? -1 : -2, time, rss: mem, exe, born });
  return out;
}

/**
 * The open apps, one for each file however many copies are open: { pid, pids, bundle, name, path, hwnd, active }.
 * `was` is the last answer: an app keeps the pid it's known by while that copy is open.
 */
function apps(list, was = []) {
  const by = new Map();
  for (const a of list) {
    const key = keyOf(a.path), have = by.get(key);
    if (!have) { by.set(key, { ...a, bundle: key, pids: [a.pid] }); continue; }
    have.pids.push(a.pid);
    if (a.active) Object.assign(have, { active: true, hwnd: a.hwnd });
    have.hidden = have.hidden && a.hidden;
  }
  for (const a of by.values()) {
    const old = was.find((x) => x.bundle === a.bundle);
    if (old && a.pids.includes(old.pid)) a.pid = old.pid;
  }
  return [...by.values()];
}

/** Whose program this is: an app's own copy, one in the app's folder, or one the app started. */
function owner(p, all, byPid, roots) {
  const own = byPid.get(p.pid) || roots.find((r) => (r.dir === undefined ? (r.dir = folder(r.path)) : r.dir) && p.exe.startsWith(r.dir));
  if (own) return own;
  for (let q = p, i = 0; i < 8; i++) {
    const up = all.get(q.ppid);
    if (!up || up.born > q.born || startsAll(up.exe)) return null; // that number is another program's by now, or it's Explorer, which starts everything
    q = up;
    if (byPid.has(q.pid)) return byPid.get(q.pid);
  }
  return null;
}

/**
 * An app's share of the processor (T, % of the whole PC) split between its programs, once a second.
 * The ones that are working share T: each gets what it's using and room to grow, and one that's right up against
 * its limit wants more, and gets it from the ones that aren't. The ones doing nothing (most of a browser) aren't
 * counted, so they don't take from the others: each has a fifth of T, enough to answer until the next look.
 *   parts: [{ pid, use, cap }], cap being the one it has now. Returns { pid: % }; the working ones add up to T at most.
 */
const IDLE = 0.15;
function split(T, parts) {
  const busy = parts.filter((p) => p.use >= IDLE);
  const out = Object.fromEntries(parts.map((p) => [p.pid, round(busy.length ? T / 5 : T)]));
  if (!busy.length) return out;
  const floor = Math.min(0.25, T / (2 * busy.length)); // nothing working gets so little that it can't answer
  const want = busy.map((p) => Math.max(floor, p.cap && p.use > p.cap * 0.85 ? p.use * 2 + 1 : p.use * 1.25));
  const sum = want.reduce((a, b) => a + b, 0);
  const k = sum > T ? (T - floor * busy.length) / (sum - floor * busy.length) : 1, spare = Math.max(0, T - sum) / busy.length;
  busy.forEach((p, i) => { out[p.pid] = round(floor + (want[i] - floor) * k + spare); });
  return out;
}
const round = (v) => Math.max(0.01, Math.floor(v * 100) / 100);

const chromium = new Map();
/** Whether an app is built on Chromium, so it can be sent through Pane's proxy. */
function isChromium(exe) {
  if (!exe || fromStore(exe)) return false;
  if (!chromium.has(exe)) {
    let yes = /^(chrome|msedge|brave|vivaldi|opera|arc|thorium|chromium)$/i.test(base(exe));
    if (!yes) try { yes = fs.readdirSync(path.dirname(exe)).some((f) => /^(chrome_100_percent\.pak|libcef\.dll)$/i.test(f)); } catch {}
    chromium.set(exe, yes);
  }
  return chromium.get(exe);
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** Closes an app the way its X does, and waits for it to end. One that stays by the clock with no window is ended. */
async function quit(app) {
  const pids = app.pids || [app.pid];
  for (const pid of pids) await ask('close', { pid });
  let bare = 0;
  for (let i = 0; i < 60; i++) {
    if (!pids.some(alive)) return true;
    await pause(250);
    if (i % 4 !== 3) continue;
    const open = ((await ask('apps')).apps || []).some((a) => a.kind === 'app' && pids.includes(a.pid));
    bare = open ? 0 : bare + 1;
    if (bare >= 4) { for (const pid of pids) try { process.kill(pid); } catch {} await pause(600); return !pids.some(alive); } // four seconds without a window: nothing's being saved
  }
  return false;
}
/** Opens an app by its file, or by the newest one if an update has moved it. */
function open(exe, args) {
  const [, root, rest] = /^(.*\\)app-[\d.]+(\\.+)$/i.exec(exe) || [];
  if (root && !fs.existsSync(exe)) try {
    const dirs = fs.readdirSync(root).filter((d) => /^app-[\d.]+$/i.test(d) && fs.existsSync(root + d + rest));
    exe = root + dirs.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop() + rest;
  } catch {}
  return new Promise((done) => {
    const c = spawn(exe, args, { cwd: path.dirname(exe), detached: true, stdio: 'ignore' });
    c.on('error', () => done(false));
    c.on('spawn', () => { c.unref(); done(true); });
  });
}

/** One of the players Focus can pause: 'spotify' or 'music'. */
const isPlayer = (exe, which) => (which === 'spotify' ? /^spotify$/i : /^(applemusic|itunes)$/i).test(base(exe));
const PLAYERS = ['spotify', 'music'];
module.exports = {
  ask, procs, apps, owner, split, isChromium, isProtected, isPlayer, PLAYERS, keyOf, okKey, quit, open, fromStore, base,
  uncap: (pids) => (pids.length ? ask('cap', { caps: Object.fromEntries(pids.map((pid) => [pid, 0])) }) : null),
  line: async (pid) => (await ask('line', { pid })).line || '',
};
