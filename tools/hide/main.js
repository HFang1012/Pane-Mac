// Hide: covers private things for whoever's watching your screen, and not for you. This is the tool's main-process
// half; Pane (toolbox.js) downloads it, runs it, and hands start() the parts of Pane it may use.
//
// Press ⌃⌘H and a wheel opens at the pointer: a box, an oval or a brush. Drag it over something, and a screen share
// of your whole screen gets a blur there while you still see what's underneath. The shapes stay, and let clicks
// through, until you take them away.
//
// native/pane-hide draws them (see there for how two people can see two things in one place). This half keeps the
// list, and tells the helper all of it each time it starts, so one that crashes comes back as it was.
const { screen, shell, systemPreferences } = require('electron');
const { spawn } = require('child_process');
const Platform = require('pane:platform');

const LOOKS = ['blur', 'blocks', 'solid'];
const COLORS = ['#20242C', '#FFFFFF', '#FFD93B', '#E5484D', '#3A7BEA', '#2FA36B'];
const BRUSHES = [24, 44, 72, 110];
const SIZES = [76, 92, 108]; // the wheel's outer radius
const TOOLS = ['box', 'oval', 'brush', 'eraser'];
const RIM = '#FFD93B', CORNER = 10, LEAST = 8; // the line you see around each one, a box's corners, the smallest that counts
const PEEK = 3500; // how long "What they see" lasts

const defaults = {
  mode: 'shortcut', // 'shortcut' or 'double' (tapped twice): the wheel stays until you've picked. 'hold': it's up while the key is held
  keys: Platform.shortcut('H'), // ⌃⌘H, or Ctrl+Win+H
  key: Platform.heldKey('Alt', 'Shift'), // left ⌥ and left ⇧ together
  look: 'blur', // LOOKS: what's seen by everyone else
  color: COLORS[0], // for 'solid'
  brush: 44,
  size: 92,
  enabled: true,
};
function clean(x) {
  const out = { ...defaults, ...x };
  if (!['shortcut', 'double', 'hold'].includes(out.mode)) out.mode = defaults.mode;
  if (!LOOKS.includes(out.look)) out.look = defaults.look;
  if (!COLORS.includes(out.color)) out.color = defaults.color;
  if (!BRUSHES.includes(out.brush)) out.brush = defaults.brush;
  if (!SIZES.includes(out.size)) out.size = defaults.size;
  if (!out.keys?.accelerator || !Array.isArray(out.keys.symbols)) out.keys = defaults.keys;
  if (!Array.isArray(out.key?.keys) || !out.key.keys.length || !Array.isArray(out.key.codes)) out.key = defaults.key;
  out.enabled = out.enabled !== false;
  return out;
}
// A shape from the drawing page or from disk, or null if it isn't one.
const num = (v) => typeof v === 'number' && Number.isFinite(v);
function shapeOf(s) {
  if (!s || typeof s.id !== 'string' || !/^[\w-]{1,40}$/.test(s.id) || !['box', 'oval', 'brush'].includes(s.kind) || ![s.x, s.y, s.w, s.h].every(num) || s.w < 1 || s.h < 1) return null;
  const out = { id: s.id, kind: s.kind, x: s.x, y: s.y, w: s.w, h: s.h };
  if (s.kind === 'brush') {
    if (!Array.isArray(s.pts) || s.pts.length < 2 || s.pts.length > 8000 || !s.pts.every(num) || !num(s.size)) return null;
    out.pts = s.pts; out.size = s.size;
  }
  return out;
}

function start(pane) {
  let gone = false; // taken out of Pane
  const S = () => pane.settings();
  // Each shape is kept by its screen, from that screen's corner, so moving a screen around takes its shapes along.
  let shapes = (() => { const l = pane.readJSON('hide.json', []); return (Array.isArray(l) ? l : []).map((s) => { const c = shapeOf(s); return c && { ...c, screen: s.screen || {} }; }).filter(Boolean); })();
  let saveTimer = null;
  const store = (now) => { clearTimeout(saveTimer); const w = () => { saveTimer = null; pane.writeJSON('hide.json', shapes); }; if (now) w(); else saveTimer = setTimeout(w, 400); };
  const nameOf = (d) => ({ id: d.id, label: d.label || '', w: d.bounds.width, h: d.bounds.height });
  // Its screen, even if the system gave that one a new number since. Null while it's unplugged.
  function screenOf(s, all = screen.getAllDisplays()) {
    const k = s.screen;
    return all.find((d) => d.id === k.id) || all.find((d) => (d.label || '') === k.label && d.bounds.width === k.w && d.bounds.height === k.h) || null;
  }

  // ---------- the helper ----------
  let helper = null, falls = 0, bornAt = 0, idle = null, again = null, trouble = '', live = false;
  const wanted = () => !gone && !pane.quitting() && S().enabled && (shapes.length > 0 || !!hand || !!wheel);
  const tell = (o) => { try { helper?.stdin.write(`${JSON.stringify(o)}\n`); } catch {} };
  const lookNow = () => ({ op: 'look', look: S().look, color: S().color, rim: RIM });
  // Where a shape is for the helper: points from the main screen's corner on a Mac, real pixels on Windows.
  function placed(s, all) {
    const d = screenOf(s, all);
    if (!d) return null;
    const b = d.bounds, r = typeof screen.dipToScreenRect === 'function' ? screen.dipToScreenRect(null, b) : b, k = r.width / b.width;
    const out = { id: s.id, kind: s.kind, display: d.id, x: r.x + s.x * k, y: r.y + s.y * k, w: s.w * k, h: s.h * k, r: CORNER * k };
    if (s.kind === 'brush') { out.size = s.size * k; out.pts = s.pts.map((v, i) => (i % 2 ? r.y : r.x) + v * k); }
    return out;
  }
  function everything() {
    const all = screen.getAllDisplays();
    tell({ op: 'shapes', shapes: shapes.map((s) => placed(s, all)).filter(Boolean) });
  }
  function wake() {
    clearTimeout(idle); idle = null;
    if (helper || !wanted()) return;
    clearTimeout(again); again = null;
    let p;
    try { p = spawn(pane.helperPath('pane-hide'), ['--pane', String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); } catch (err) { fell(err); return; }
    helper = p; bornAt = Date.now();
    p.stdin.on('error', () => {});
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { try { hear(JSON.parse(buf.slice(0, i))); } catch {} }
    });
    const over = (err) => { if (helper === p) { helper = null; live = false; fell(err); } };
    p.on('error', over);
    p.on('exit', (code) => over(code ? new Error(`it ended with ${code}`) : null));
    tell(lookNow());
    everything();
    if (wheel || hand) tell({ op: 'warm', on: true });
  }
  // It went while it was needed: back at once, and slower each time it keeps happening.
  function fell(err) {
    if (!wanted()) return;
    if (err) console.warn('Hide’s helper stopped:', err.message);
    falls = Date.now() - bornAt > 30000 ? 1 : falls + 1;
    if (falls > 3) { trouble = 'failed'; told(); }
    clearTimeout(again);
    again = setTimeout(wake, falls < 2 ? 0 : Math.min(300 * 2 ** (falls - 2), 15000));
  }
  function rest() { // nothing to cover: it leaves after a moment
    clearTimeout(idle); idle = null;
    if (!helper || wanted()) return;
    idle = setTimeout(() => { if (!wanted()) sleep(); }, 6000);
  }
  function sleep() {
    clearTimeout(idle); clearTimeout(again); idle = again = null;
    const p = helper;
    helper = null; live = false;
    try { p?.stdin.end(); } catch {}
  }
  function hear(m) {
    if (m.ev === 'live') { live = !!m.on; if (live) { trouble = ''; falls = 0; } told(); }
    else if (m.ev === 'trouble') { trouble = m.why; if (m.say) console.warn('Hide:', m.why, m.say); told(); }
    else if (m.ev === 'raised') { for (const w of layers.values()) if (!w.isDestroyed()) w.moveTop(); if (wheel && !wheel.win.isDestroyed()) wheel.win.moveTop(); } // Windows: what you draw with goes back over what you've drawn
  }
  // What the settings page shows.
  const canSee = () => Platform.isWin || systemPreferences.getMediaAccessStatus('screen') === 'granted';
  const state = () => ({ count: shapes.length, trouble, live, canSee: canSee(), brush: S().brush });
  function told() { pane.window()?.webContents.send('hide:state', state()); pane.menuChanged(); }

  // ---------- the shapes ----------
  function put(s, display, final) {
    const i = shapes.findIndex((x) => x.id === s.id), kept = { ...s, screen: nameOf(display) }, was = shapes.length;
    if (i < 0) shapes.push(kept); else shapes[i] = kept;
    wake();
    const p = placed(kept);
    if (p) tell({ op: 'set', shape: p });
    if (final) store();
    if (shapes.length !== was) told();
  }
  function drop(id) {
    const n = shapes.length;
    shapes = shapes.filter((s) => s.id !== id);
    if (shapes.length === n) return;
    tell({ op: 'drop', id });
    store(); told(); rest();
  }
  function clear() {
    if (!shapes.length) return;
    shapes = [];
    tell({ op: 'shapes', shapes: [] });
    store(true); told(); refresh(); rest();
  }
  function peek() {
    if (!shapes.length || !S().enabled) return;
    putDown();
    wake();
    tell({ op: 'peek', ms: PEEK });
  }

  // ---------- drawing ----------
  let hand = null; // which of TOOLS is in your hand
  const OVER = 2010; // on a Mac, how far above Pane's other layers (1000) this has to be: the covers are at 3000 (native/pane-hide.m). Windows has no levels
  const layers = new Map(); // display id -> its clear window, which takes the mouse while you draw
  function hold(tool) {
    if (gone || !S().enabled || !TOOLS.includes(tool)) return;
    hand = tool;
    wake();
    tell({ op: 'warm', on: true });
    if (!layers.size) spread();
    for (const w of layers.values()) if (!w.isDestroyed()) w.webContents.send('hide:hand', hand);
    pane.menuChanged();
  }
  function spread() {
    for (const d of screen.getAllDisplays()) {
      const w = pane.panel({ ...d.bounds, focusable: false, movable: false, enableLargerThanScreen: true });
      w.setAlwaysOnTop(true, pane.LEVEL, OVER); // over the covers, under the wheel
      w.setContentProtection(true); // nobody watching sees you drawing, only what's covered
      w.display = d;
      layers.set(d.id, w);
      w.loadURL(pane.page('draw.html'));
      w.once('ready-to-show', () => { if (layers.get(d.id) === w && !w.isDestroyed()) { w.setBounds(d.bounds); w.showInactive(); pane.joinSpaces(w); } });
      w.on('closed', () => { if (layers.get(d.id) === w) layers.delete(d.id); });
    }
  }
  function lift() {
    for (const w of layers.values()) {
      if (w.isDestroyed()) continue;
      w.setIgnoreMouseEvents(true);
      w.webContents.send('hide:leave');
      setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, 220);
    }
    layers.clear();
  }
  function putDown() {
    if (!hand) return false;
    hand = null;
    lift();
    tell({ op: 'warm', on: false });
    rest(); pane.menuChanged();
    return true;
  }
  const layerOf = (e) => [...layers.values()].find((w) => !w.isDestroyed() && w.webContents === e.sender) || null;
  const onScreen = (d) => shapes.filter((s) => screenOf(s)?.id === d.id).map(({ screen: _s, ...s }) => s);
  function refresh() { for (const w of layers.values()) if (!w.isDestroyed()) w.webContents.send('hide:shapes', onScreen(w.display)); }

  // ---------- the wheel ----------
  let wheel = null; // { win, held }
  const ROOM = 46; // under the wheel, for the name of what you're pointing at
  function open(held = false) {
    if (gone || !S().enabled || wheel) return;
    if (pane.busy()) return;
    pane.clearScreen();
    const s = S(), p = screen.getCursorScreenPoint(), area = screen.getDisplayNearestPoint(p).workArea;
    const width = s.size * 2 + 40, height = s.size * 2 + 24 + ROOM, keep = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, Math.max(lo, hi))));
    const at = { x: keep(p.x - width / 2, area.x, area.x + area.width - width), y: keep(p.y - s.size - 8, area.y, area.y + area.height - height) };
    const win = pane.panel({ ...at, width, height, focusable: false, movable: false, enableLargerThanScreen: true });
    const w = { win, held, mid: { x: at.x + width / 2, y: at.y + s.size + 8 }, R: s.size };
    wheel = w;
    win.setAlwaysOnTop(true, pane.LEVEL, OVER + 1);
    win.setContentProtection(true);
    win.setIgnoreMouseEvents(true, { forward: true }); // only the ring takes clicks (the page says when)
    win.loadURL(pane.page('wheel.html'));
    win.once('ready-to-show', () => { if (wheel === w && !win.isDestroyed()) { win.showInactive(); pane.joinSpaces(win); } });
    wake();
    tell({ op: 'warm', on: true });
    pane.menuChanged();
  }
  function close() {
    const w = wheel;
    if (!w) return;
    wheel = null;
    if (!w.win.isDestroyed()) {
      w.win.setIgnoreMouseEvents(true);
      w.win.webContents.send('hide:leave');
      setTimeout(() => { if (!w.win.isDestroyed()) w.win.destroy(); }, 200);
    }
    if (!hand) { tell({ op: 'warm', on: false }); rest(); }
    pane.menuChanged();
  }
  const mine = (e) => wheel && !wheel.win.isDestroyed() && e.sender === wheel.win.webContents;
  function pick(id) {
    close();
    if (TOOLS.includes(id)) hold(id);
    else if (id === 'peek') peek();
    else if (id === 'clear') { putDown(); clear(); }
    else if (id === 'middle') putDown(); // nothing in your hand. ('keep': the held key was let go before you chose)
  }
  function toggle() {
    if (wheel) close(); else open();
  }

  pane.ipc.handle('hide:wheel', (e) => (mine(e) ? { size: S().size, hand, any: shapes.length > 0, held: wheel.held } : null));
  pane.ipc.on('hide:solid', (e, on) => { if (mine(e)) wheel.win.setIgnoreMouseEvents(!on, { forward: true }); });
  pane.ipc.on('hide:pick', (e, id) => { if (mine(e)) pick(id); });

  pane.ipc.handle('hide:draw', (e) => { const w = layerOf(e); return w && { hand, brush: S().brush, shapes: onScreen(w.display) }; });
  pane.ipc.on('hide:put', (e, s, final) => {
    const w = layerOf(e), c = shapeOf(s);
    if (!w || !c) return;
    if (final && (c.w < LEAST || c.h < LEAST)) { drop(c.id); return; } // a click, not a shape
    put(c, w.display, !!final);
  });
  pane.ipc.on('hide:drop', (e, id) => { if (layerOf(e)) drop(String(id)); });
  pane.ipc.on('hide:done', (e) => { if (layerOf(e)) putDown(); });
  pane.ipc.on('hide:brush', (e, n) => { if (layerOf(e) && BRUSHES.includes(n)) { pane.save({ brush: n }); told(); } });

  // ---------- the settings page ----------
  pane.ipc.handle('hide:state', () => state());
  pane.ipc.on('hide:try', () => open());
  pane.ipc.on('hide:peek', () => peek());
  pane.ipc.on('hide:clear', () => clear());
  pane.ipc.on('hide:access', () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'));

  // ---------- screens come and go ----------
  let settle = null;
  const moved = () => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (gone) return;
      if (hand) { lift(); spread(); }
      if (helper) everything();
    }, 300);
  };
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, moved);

  if (shapes.length) wake();

  return {
    shortcut: toggle,
    held: {
      on: () => S().enabled && S().mode === 'hold',
      open: () => open(true),
      close: (picked) => {
        if (!wheel?.held) return;
        if (picked && !wheel.win.isDestroyed()) wheel.win.webContents.send('hide:release'); else close();
      },
    },
    // A click away from the wheel puts it away, and a right-click puts down what you're drawing with, as in Scrawl.
    click: (button) => {
      if (wheel) {
        const p = screen.getCursorScreenPoint();
        if (button !== 1 || Math.hypot(p.x - wheel.mid.x, p.y - wheel.mid.y) > wheel.R + 8) close();
        return true;
      }
      if (hand && button === 2) putDown();
      return !!hand;
    },
    // Nothing else of Pane's opens meanwhile. Hide's own key still does, to change what's in your hand.
    busy: () => !!wheel || !!hand,
    escape: () => { if (wheel) { close(); return true; } return putDown(); },
    changed: () => {
      if (!S().enabled) { close(); putDown(); sleep(); told(); return; }
      if (helper) tell(lookNow()); else wake();
      for (const w of layers.values()) if (!w.isDestroyed()) w.webContents.send('hide:size', S().brush);
      told();
    },
    menu: () => [
      { label: 'Hide Something…', enabled: S().enabled, click: () => open() },
      ...(shapes.length ? [{ label: 'What They See', enabled: S().enabled, click: peek }, { label: 'Show Everything Again', click: clear }] : []),
    ],
    stop: async () => {
      close(); putDown();
      gone = true;
      clearTimeout(settle);
      for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.off(ev, moved);
      if (saveTimer) store(true);
      sleep();
    },
    quit: () => { if (saveTimer) store(true); sleep(); },
    test: { shapes: () => shapes, hand: () => hand, helper: () => helper, hear, put: (s, d) => put(shapeOf(s), d, true) },
  };
}

module.exports = { clean, start };
