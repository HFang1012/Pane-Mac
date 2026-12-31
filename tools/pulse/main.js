// Pulse: an auto clicker with as many profiles as you like. This is the tool's main-process half; Pane (toolbox.js)
// downloads it, runs it, and hands start() the parts of Pane it may use.
//
// Each profile does one thing over and over: a click (or double, triple), a key, some scrolling, or a line of text,
// at a rate you set, at the pointer or at spots you pick. Its key starts and stops it (or runs it while held), or it
// has no key and starts from the menu or the page. The Pulse key turns the whole tool on and off, so a profile can
// sit on a plain key like Q and give it back when you're done. Esc stops everything.
//
// native/pane-pulse does the clicking and owns those keys (see its header); this file keeps it told what the
// settings say, and passes on what it reports.
const { screen } = require('electron');
const { spawn } = require('child_process');
const Platform = require('pane:platform');

const WIN = process.platform === 'win32';

const UNITS = ['sec', 'min', 'ms', 's', 'm']; // so many a second, a minute; or one every so many ms, seconds, minutes
const ACTIONS = ['click', 'key', 'scroll', 'type'];
const BUTTONS = ['left', 'right', 'middle'];
const DIRS = ['up', 'down', 'left', 'right'];
const MOST = 12; // profiles
const SPOTS = 20; // per profile
const READY = 3000; // started from the page or the menu: time to get to where it should click

// One every `ms`, from a profile's rate and unit. Never faster than a thousand a second, never slower than a day.
const PER = { sec: 1000, min: 60000 }, EVERY = { ms: 1, s: 1000, m: 60000 };
function interval(p) {
  const v = Math.max(0.0001, Number(p.rate) || 1);
  const ms = p.unit in PER ? PER[p.unit] / v : v * EVERY[p.unit];
  return Math.min(86400000, Math.max(1, ms));
}

// A key or mouse button, as native/pane-pulse reports it (with its keycaps and name for the page). A key's code is
// the system's own number for it.
const CODES = WIN ? 255 : 128;
function cleanKey(k, { mouse = true } = {}) {
  if (!k || typeof k !== 'object') return null;
  const symbols = Array.isArray(k.symbols) ? k.symbols.filter((s) => typeof s === 'string').slice(0, 5) : [];
  const name = typeof k.name === 'string' ? k.name.slice(0, 60) : '';
  if (!symbols.length || !name) return null;
  if (k.kind === 'key' && Number.isInteger(k.code) && k.code >= 0 && k.code < CODES) return { kind: 'key', code: k.code, mods: Number.isInteger(k.mods) ? k.mods & 31 : 0, symbols, name };
  if (mouse && k.kind === 'mouse' && Number.isInteger(k.button) && k.button >= 2 && k.button < 32) return { kind: 'mouse', button: k.button, symbols, name };
  return null;
}
const F6 = { kind: 'key', code: WIN ? 0x75 : 97, mods: 0, symbols: ['F6'], name: 'F6' };
const newId = () => Math.random().toString(36).slice(2, 9);
function profile(x = {}) {
  const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
  const a = x.action && typeof x.action === 'object' ? x.action : {};
  const p = {
    id: typeof x.id === 'string' && /^[a-z0-9]{1,16}$/.test(x.id) ? x.id : newId(),
    name: typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 32) : 'Clicker',
    on: x.on !== false,
    trigger: 'trigger' in x ? cleanKey(x.trigger) : F6,
    mode: x.mode === 'hold' ? 'hold' : 'toggle',
    action: {
      kind: ACTIONS.includes(a.kind) ? a.kind : 'click',
      button: BUTTONS.includes(a.button) ? a.button : 'left',
      times: num(a.times, 1, 3, 1) | 0,
      key: cleanKey(a.key, { mouse: false }),
      dir: DIRS.includes(a.dir) ? a.dir : 'down',
      amount: num(a.amount, 1, 50, 3) | 0,
      text: typeof a.text === 'string' ? a.text.slice(0, 500) : '',
    },
    rate: num(x.rate, 0.001, 1000000, 10),
    unit: UNITS.includes(x.unit) ? x.unit : 'sec',
    jitter: num(x.jitter, 0, 50, 0) | 0, // ± this many percent on every gap
    press: num(x.press, 0, 60000, 0) | 0, // how long each click or key stays down, ms
    where: x.where === 'spots' ? 'spots' : 'pointer',
    spots: (Array.isArray(x.spots) ? x.spots : []).filter((s) => Number.isFinite(s?.x) && Number.isFinite(s?.y)).slice(0, SPOTS).map((s) => ({ x: Math.round(s.x), y: Math.round(s.y) })),
    wiggle: num(x.wiggle, 0, 200, 0) | 0, // px around each spot
    delay: num(x.delay, 0, 3600000, 0) | 0, // after its key, before the first click
    stop: { kind: ['never', 'count', 'time'].includes(x.stop?.kind) ? x.stop.kind : 'never', count: num(x.stop?.count, 1, 1e9, 100) | 0, secs: num(x.stop?.secs, 1, 86400 * 7, 60) },
  };
  // A key profile with no key chosen yet does nothing, and spots with none picked yet click at the pointer: the
  // page shows both as waiting for you, rather than snapping back while you're choosing.
  return p;
}

const defaults = {
  enabled: true,
  // What turns Pulse on and off: the Pulse key (any key at all, which the helper hears), or a modifier tapped twice or held.
  mode: 'shortcut', // 'shortcut' | 'double' | 'hold'
  master: null, // the Pulse key
  key: Platform.heldKey('ShiftRight'),
  esc: true, // Esc stops every profile that's running
  badge: true, // a little label at the top of the screen while something runs
  profiles: [profile({ id: 'first', name: 'Clicker' })],
};
function clean(x) {
  const out = { ...defaults, ...x };
  out.enabled = out.enabled !== false;
  out.esc = out.esc !== false;
  out.badge = out.badge !== false;
  out.master = cleanKey(out.master);
  if (!['shortcut', 'double', 'hold'].includes(out.mode)) out.mode = defaults.mode;
  if (!out.key?.keys?.length) out.key = defaults.key;
  const seen = new Set();
  out.profiles = (Array.isArray(out.profiles) ? out.profiles : defaults.profiles).map(profile).filter((p) => !seen.has(p.id) && seen.add(p.id)).slice(0, MOST);
  return out;
}

// What the helper needs of a profile.
function forHelper(p) {
  const a = p.action;
  const action = a.kind === 'key' ? (a.key ? { kind: 'key', code: a.key.code, mods: a.key.mods } : { kind: 'none' })
    : a.kind === 'scroll' ? { kind: 'scroll', dir: a.dir, amount: a.amount }
      : a.kind === 'type' ? { kind: 'type', text: a.text }
        : { kind: 'click', button: a.button, times: a.times };
  const t = p.trigger && (p.trigger.kind === 'key' ? { kind: 'key', code: p.trigger.code, mods: p.trigger.mods } : { kind: 'mouse', button: p.trigger.button });
  return {
    id: p.id, on: p.on, trigger: t || null, mode: p.mode, action, every: interval(p), jitter: p.jitter / 100, press: p.press,
    delay: p.delay, where: p.where, spots: p.spots, wiggle: p.wiggle,
    stop: { kind: p.stop.kind, n: p.stop.kind === 'count' ? p.stop.count : p.stop.secs * 1000 },
  };
}
const masterFor = (m) => (m ? (m.kind === 'key' ? { kind: 'key', code: m.code, mods: m.mods } : { kind: 'mouse', button: m.button }) : null);

function start(pane) {
  let gone = false;
  const S = () => pane.settings();
  const master = () => (S().mode === 'shortcut' ? S().master : null);
  const byId = (id) => S().profiles.find((p) => p.id === id);

  // ---------- the helper ----------
  let helper = null; // the process, while it runs
  let tap = false; // it holds the keys (it has Accessibility)
  let fails = 0;
  let ask = null; // { kind: 'listen'|'pick', done(result) }: waiting on the next key, button or click
  const wanted = () => !gone && (S().enabled || !!master() || !!ask);
  function tell(c) {
    if (!helper) return;
    try { helper.stdin.write(`${JSON.stringify(c)}\n`); } catch {}
  }
  const configure = () => tell({ op: 'config', on: S().enabled, esc: S().esc, master: masterFor(master()), profiles: S().profiles.map(forHelper) });
  function ensure() {
    if (helper || !wanted()) return;
    const h = spawn(pane.helperPath('pane-pulse'), [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    helper = h;
    h.stdin.on('error', () => {});
    let buf = '';
    h.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let ev = null;
        try { ev = JSON.parse(buf.slice(0, i)); } catch {}
        if (ev && helper === h) heard(ev);
      }
    });
    const over = (err) => {
      if (helper !== h) return;
      helper = null;
      tap = false;
      if (err) console.warn('Pulse’s helper didn’t start:', err.message);
      if (runs.size) { runs.clear(); changedRuns(); }
      answer(null);
      // Gone by itself: back in a moment, less often each time it keeps going.
      if (wanted()) setTimeout(ensure, Math.min(30000, 500 * 2 ** fails++));
      pushStatus();
    };
    h.on('error', over);
    h.on('exit', () => over());
    configure();
  }
  function letGo() {
    const h = helper;
    if (!h) return;
    helper = null;
    tap = false;
    try { h.stdin.end(); } catch {} // it stops every run, lets go of anything held, and leaves
    setTimeout(() => { try { h.kill(); } catch {} }, 1500);
  }
  const settle = () => { if (wanted()) { ensure(); configure(); } else letGo(); };

  // ---------- what's running ----------
  const runs = new Map(); // id -> { state: 'wait'|'run', n, at, ms }
  const last = new Map(); // id -> { n, why }: how its last run ended
  let runKey = '';
  function changedRuns() {
    const key = [...runs.keys()].join();
    if (key !== runKey) { runKey = key; pane.menuChanged(); }
    pushLive();
    badge();
  }
  let liveTimer = null;
  function pushLive() {
    if (liveTimer) return;
    liveTimer = setTimeout(() => {
      liveTimer = null;
      pane.window()?.webContents.send('pulse:live', { runs: Object.fromEntries(runs), last: Object.fromEntries(last) });
    }, 60);
  }
  const { trusted } = pane;
  const pushStatus = () => pane.window()?.webContents.send('pulse:status', status());
  const status = () => ({ trusted: trusted(), tap, helper: !!helper });

  function flip() {
    if (ask) return; // a key is being chosen
    pane.setOn(!S().enabled);
    flash(S().enabled ? 'on' : 'off');
  }
  function heard(ev) {
    switch (ev.ev) {
      case 'ready': tap = !!ev.tap; if (tap) fails = 0; pushStatus(); break;
      case 'master': flip(); break;
      case 'wait': runs.set(ev.id, { state: 'wait', n: 0, at: Date.now(), ms: ev.ms }); changedRuns(); break;
      case 'run': runs.set(ev.id, { state: 'run', n: 0, at: Date.now() }); changedRuns(); break;
      case 'count': { const r = runs.get(ev.id); if (r) { r.n = ev.n; pushLive(); badge(); } break; }
      case 'end': runs.delete(ev.id); last.set(ev.id, { n: ev.n, why: ev.why }); changedRuns(); break;
      case 'mods': pane.window()?.webContents.send('pulse:mods', ev.symbols); break;
      case 'key': case 'button':
        answer(ev.ev === 'key' ? { kind: 'key', code: ev.code, mods: ev.mods, symbols: ev.symbols, name: ev.name } : { kind: 'mouse', button: ev.button, symbols: ev.symbols, name: ev.name });
        break;
      case 'picked': answer({ x: ev.x, y: ev.y }); break;
      case 'cancelled': answer(null); break;
    }
  }
  // Ends the wait for a key, button or spot, with what came (or null).
  function answer(result) {
    const a = ask;
    if (!a) return;
    ask = null;
    a.done(result);
    settle();
  }
  function waitFor(kind, cmd) {
    answer(null);
    return new Promise((done) => {
      ask = { kind, done };
      ensure();
      if (!helper) { answer(null); return; }
      tell(cmd);
    });
  }

  // ---------- the badge: what's going on, at the top of the screen ----------
  let badgeWin = null, badgeShown = null, flashTimer = null, flashing = null, picking = false;
  function badgeState() {
    if (picking) return { kind: 'pick' };
    const list = [...runs].map(([id, r]) => {
      const p = byId(id);
      return p && { id, name: p.name, state: r.state, n: r.n, at: r.at, ms: r.ms, rate: interval(p) };
    }).filter(Boolean);
    if (list.length && S().badge) return { kind: 'runs', list, esc: S().esc };
    if (flashing) return { kind: 'power', on: flashing === 'on', master: S().mode === 'shortcut' ? S().master?.symbols || [] : [S().key.symbol] };
    return null;
  }
  function flash(which) {
    flashing = which;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flashing = null; badge(); }, 1400);
    badge();
  }
  function badge() {
    const st = badgeState();
    if (!st) {
      if (badgeWin && !badgeWin.isDestroyed()) badgeWin.webContents.send('pulse:badge', null);
      const w = badgeWin;
      badgeShown = null;
      setTimeout(() => { if (w && !w.isDestroyed() && badgeWin === w && !badgeShown) { w.destroy(); badgeWin = null; } }, 400);
      return;
    }
    badgeShown = st;
    if (!badgeWin || badgeWin.isDestroyed()) {
      const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, width = 460, height = 150;
      const w = pane.panel({ x: Math.round(area.x + (area.width - width) / 2), y: area.y + 6, width, height, focusable: false, movable: false });
      badgeWin = w;
      w.setIgnoreMouseEvents(true);
      w.loadURL(pane.page('badge.html'));
      w.webContents.once('did-finish-load', () => {
        if (badgeWin !== w || w.isDestroyed()) return;
        w.webContents.send('pulse:badge', badgeShown);
        w.showInactive();
        pane.joinSpaces(w);
      });
      return;
    }
    badgeWin.webContents.send('pulse:badge', st);
  }

  // ---------- starting and stopping ----------
  function run(id, wait = READY) {
    const p = byId(id);
    if (!p || !S().enabled || runs.has(id)) return;
    ensure();
    tell({ op: 'start', id, delay: Math.max(wait, p.delay) });
  }
  const stop = (id) => tell({ op: 'stop', id });
  const stopAll = () => tell({ op: 'stopAll' });

  // ---------- the settings page ----------
  pane.ipc.handle('pulse:status', () => ({ ...status(), live: { runs: Object.fromEntries(runs), last: Object.fromEntries(last) } }));
  // The next key (or mouse button, for a trigger) you press. Pulse takes it, so it doesn't land anywhere.
  pane.ipc.handle('pulse:listen', async (_e, what) => {
    if (!trusted()) return { error: 'access' };
    const got = await waitFor('listen', { op: 'listen', for: what === 'action' ? 'action' : 'trigger' });
    return got ? { key: got } : { cancelled: true };
  });
  // The next click's spot. The settings window steps aside so you can reach what's under it.
  pane.ipc.handle('pulse:pick', async () => {
    if (!trusted()) return { error: 'access' };
    const win = pane.window();
    const wasShown = !!win?.isVisible();
    win?.hide();
    picking = true;
    badge();
    const got = await waitFor('pick', { op: 'pick' });
    picking = false;
    badge();
    if (wasShown && win && !win.isDestroyed()) pane.System.comeForward(win, false);
    return got ? { spot: got } : { cancelled: true };
  });
  pane.ipc.on('pulse:cancel', () => { tell({ op: 'cancel' }); answer(null); });
  pane.ipc.on('pulse:run', (_e, id) => run(String(id)));
  pane.ipc.on('pulse:stop', (_e, id) => (id ? stop(String(id)) : stopAll()));

  settle();

  return {
    toggle: flip, // tapped twice or held: Pane hears those
    busy: () => !!ask, // choosing a key or spot: Pane's other tools wait
    changed: () => { settle(); badge(); },
    menu: () => {
      if (runs.size) return [{ label: runs.size > 1 ? 'Stop Clicking (All)' : 'Stop Clicking', click: stopAll }];
      return S().profiles.filter((p) => p.on).slice(0, 6).map((p) => ({ label: `Start ${p.name} in 3 Seconds`, enabled: S().enabled, click: () => run(p.id) }));
    },
    stop: async () => {
      gone = true;
      answer(null);
      letGo();
      clearTimeout(flashTimer);
      clearTimeout(liveTimer);
      if (badgeWin && !badgeWin.isDestroyed()) badgeWin.destroy();
      badgeWin = null;
    },
    quit: () => { gone = true; letGo(); },
  };
}

module.exports = { defaults, clean, start, interval };
