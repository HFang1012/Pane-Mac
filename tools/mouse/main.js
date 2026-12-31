// Pointer: your own mouse pointer, and how your mouse behaves. This is the tool's main-process half; Pane
// (toolbox.js) downloads it, runs it, and hands start() the parts of Pane it may use.
//
// The pointer. native/pane-pointer hides the Mac's pointer and says where it is and what it would look like right
// now. state.js turns that into one of five states, and a see-through window over each display (overlay.html)
// draws that state's picture there. The Mac's own pointer comes back the moment anything isn't right: the pictures
// haven't loaded, a window or the helper stops answering, the Mac locks, or an app shows a pointer of its own.
//
// On Windows it's the same, with Windows' own pointers. The Mac's mouse settings, or Windows', are system.js.
const { app, BrowserWindow, dialog, powerMonitor, screen, shell } = require('electron');
const { spawn, execFile } = require('child_process');
const path = require('path');
const Platform = require('pane:platform');
const { Library, PLAIN, EXTENSIONS } = require('./library.js');
const { System } = require('./system.js');
const { STATES, Brain } = require('./state.js');

const WIN = process.platform === 'win32';
const SCALES = [50, 75, 100, 125, 150, 200, 300];
const defaults = {
  // Swaps between your pointer and the Mac's, wherever you are.
  mode: 'shortcut', // or 'double' (a key tapped twice) or 'hold'
  key: Platform.heldKey('ShiftRight'),
  keys: Platform.shortcut(Platform.isWin ? 'I' : 'M'), // Ctrl+Win+M is Windows' Magnifier
  showing: true, // your pointer, rather than the Mac's
  scale: 100, // every picture's size, together
  typing: true, // hide it while you type, as macOS does
  shake: true, // shake the mouse to find it
  enabled: true,
};
function clean(x) {
  const out = { ...defaults, ...x };
  if (!['shortcut', 'double', 'hold'].includes(out.mode)) out.mode = defaults.mode;
  if (!out.key?.keys?.length) out.key = defaults.key;
  if (!SCALES.includes(out.scale)) out.scale = defaults.scale;
  for (const k of ['showing', 'typing', 'shake', 'enabled']) out[k] = out[k] !== false;
  return out;
}

function start(pane) {
  let gone = false; // taken out of Pane, or Pane is quitting
  const S = () => pane.settings();
  const on = () => !gone && S().enabled && S().showing;
  const dir = path.join(app.getPath('userData'), 'mouse-pointers');
  const lib = new Library({ dir, read: () => pane.readJSON('mouse-pointers.json', null), write: (v) => pane.writeJSON('mouse-pointers.json', v), files: () => pane.helperPath('pane-files') });
  const system = new System({ bin: () => pane.helperPath('pane-pointer'), read: () => pane.readJSON('mouse-before.json', null), write: (v) => pane.writeJSON('mouse-before.json', v) });
  pane.files((name) => lib.bytes(name)); // pane://mouse/art/… and the pictures you added

  // ---------- what each state looks like ----------
  const urlOf = (file) => (file ? pane.page(file) : null);
  // A state that uses the Normal picture uses all of it: its size, spot and motion too.
  function lookFor(set, st) {
    const v = set.states[st];
    if (v.use === 'normal') return st === 'normal' ? null : lookFor(set, 'normal');
    return v.use === 'own' && v.file ? { url: urlOf(v.file), kind: v.kind, s: st === 'resize' ? v.s : { ...v.s, turn: true } } : null;
  }
  let looks = {}; // state -> { url, kind, s }, or null for the Mac's own
  let looksKey = 0;
  function sendLooks() {
    const set = lib.current();
    looks = Object.fromEntries(STATES.map((st) => [st, lookFor(set, st)]));
    // Sharing Normal's picture: it doesn't turn with the edge, or lie down for sideways text.
    for (const st of STATES) if (set.states[st].use === 'normal' && looks[st]) looks[st] = { ...looks[st], s: { ...looks[st].s, turn: false } };
    looksKey++;
    for (const w of covers.values()) tellLooks(w);
    evaluate();
  }
  const alive = (c) => !c.win.isDestroyed() && !c.win.webContents.isCrashed();
  function tellLooks(w) {
    if (alive(w)) w.win.webContents.send('look', { key: looksKey, looks, scale: S().scale / 100, shake: S().shake });
  }

  // ---------- the layer over each display ----------
  const covers = new Map(); // display id -> { win, bounds, loaded: { state: ok } | null, pictures, heard, showing, near }
  let problem = '';
  // The helper on Windows counts in the screen's real pixels, and Pane in scaled ones, each screen by its own
  // amount. Worked out here rather than asked for each time, so the pointer can sit between two of Pane's pixels.
  let areas = [];
  const measure = () => { areas = WIN ? screen.getAllDisplays().map((d) => { const r = screen.dipToScreenRect(null, d.bounds); return { r, b: d.bounds, k: r.width / d.bounds.width }; }) : []; };
  function place(x, y) {
    if (!areas.length) return { x, y };
    const a = areas.find(({ r }) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height) || areas[0];
    return { x: a.b.x + (x - a.r.x) / a.k, y: a.b.y + (y - a.r.y) / a.k };
  }
  function cover(d) {
    const win = new BrowserWindow({
      ...d.bounds, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, roundedCorners: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, enableLargerThanScreen: true, ...pane.PANEL, show: false,
      webPreferences: { preload: pane.preload, backgroundThrottling: false },
    });
    const c = { win, bounds: d.bounds, loaded: null, heard: Date.now(), showing: false, near: false };
    win.setIgnoreMouseEvents(true);
    pane.asBackground(win);
    win.setAlwaysOnTop(true, pane.LEVEL, 4); // the pointer goes over everything, Away's screen included
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.webContents.on('did-finish-load', () => {
      if (win.isDestroyed()) return;
      win.setBounds(d.bounds);
      win.showInactive();
      c.heard = Date.now();
      c.near = false;
      tellLooks(c);
    });
    win.webContents.on('render-process-gone', () => {
      c.loaded = null;
      evaluate();
      setTimeout(() => { if (!gone && !win.isDestroyed()) win.reload(); }, 400);
    });
    win.loadURL(pane.page('overlay.html'));
    covers.set(d.id, c);
  }
  function uncover() {
    for (const c of covers.values()) if (!c.win.isDestroyed()) c.win.destroy();
    covers.clear();
  }
  function recover() {
    uncover();
    measure();
    if (on()) screen.getAllDisplays().forEach(cover);
    evaluate();
  }
  // Displays come and go in bursts (plugging in a dock, waking up): wait for it to settle.
  let settling = null;
  const displaysChanged = () => {
    if (!on()) return;
    clearTimeout(settling);
    for (const c of covers.values()) c.loaded = null; // the Mac's pointer until then
    evaluate();
    settling = setTimeout(recover, 300);
  };
  const coverOf = (e) => [...covers.values()].find((c) => !c.win.isDestroyed() && c.win.webContents === e.sender);
  pane.ipc.on('mouse:ready', (e, key, loaded) => {
    const c = coverOf(e);
    if (!c || !loaded || typeof loaded !== 'object') return;
    c.loaded = { key, ok: loaded };
    evaluate();
  });
  pane.ipc.on('mouse:alive', (e) => { const c = coverOf(e); if (c) c.heard = Date.now(); });

  // ---------- the helper ----------
  const at = { x: 0, y: 0, buttons: 0, flags: 0, cursor: 'arrow' };
  const brain = new Brain();
  let now = { state: 'normal', angle: 0, badge: null };
  let helper = null, hidden = false;
  let falls = []; // when it last stopped by itself
  function startHelper() {
    if (helper || gone) return;
    let child;
    try { child = spawn(pane.helperPath('pane-pointer'), ['watch'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); } catch { child = null; }
    if (!child) { trouble(); return; }
    helper = child;
    hidden = false;
    let rest = '';
    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk) => {
      if (helper !== child) return;
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      if (!lines.length) return;
      for (const l of lines) {
        const [x, y, buttons, flags, cursor] = l.split(' ');
        Object.assign(at, place(Number(x), Number(y)), { buttons: Number(buttons), flags: Number(flags), cursor });
        now = brain.next(at);
        if (at.buttons && lines.length > 1) { evaluate(); tell(); } // a quick click mustn't get lost in a batch
      }
      evaluate();
      tell();
    });
    const fell = () => {
      if (helper !== child) return;
      helper = null;
      hidden = false;
      evaluate();
      if (gone || !on()) return;
      falls = [...falls.filter((t) => Date.now() - t < 60000), Date.now()];
      if (falls.length > 4) trouble(); else setTimeout(() => { if (on()) startHelper(); }, 300);
    };
    child.on('error', fell);
    child.on('exit', fell);
  }
  function trouble() {
    problem = Platform.say('Pointer couldn’t keep your picture on screen, so the Mac’s own pointer is showing. Turn Pointer off and on to try again.');
    tellPage();
  }
  // Closing its input makes it put the pointer back and quit.
  function stopHelper() {
    const h = helper;
    helper = null;
    hidden = false;
    if (!h) return;
    h.stdin.end();
    setTimeout(() => { if (h.exitCode === null && !h.killed) h.kill(); }, 800);
  }

  // ---------- which pointer is on screen ----------
  let editing = false; // the editor is open on the page: the Mac's pointer is easier to place things with
  let locked = false;
  function overPage() {
    const w = pane.window();
    if (!w || !w.isVisible() || !w.isFocused()) return false;
    const b = w.getBounds();
    return at.x >= b.x && at.x < b.x + b.width && at.y >= b.y && at.y < b.y + b.height;
  }
  let overEditor = false;
  const answering = (c) => !c.win.isDestroyed() && Date.now() - c.heard < 4000 && c.loaded?.key === looksKey;
  // Whether this state's picture can be drawn right now, on every display.
  const drawable = (st) => !!looks[st] && covers.size > 0 && [...covers.values()].every((c) => answering(c) && c.loaded.ok[st]);
  let shows = false;
  function evaluate() {
    if (!at.buttons) overEditor = editing && overPage(); // held through a drag, so a handle doesn't vanish halfway
    const mine = on() && !!helper && !locked && !overEditor && now.state !== 'special' && drawable(now.state);
    // Typing, or a film, hides the Mac's pointer. Yours goes the same way.
    shows = mine && !(S().typing && at.flags & 1 && now.state === 'text') && !(at.flags & 2);
    if (mine !== hidden) { hidden = mine; say(); }
    if ([...covers.values()].some((c) => c.showing !== (shows && c.near))) tell();
  }
  const say = () => { if (helper?.stdin.writable) helper.stdin.write(hidden ? 'hide\n' : 'show\n'); };
  // Only the display the pointer's on (or close to, so it can hang over the edge) hears about every move.
  function tell() {
    const reach = 60 + Math.max(0, ...Object.values(looks).map((l) => (l ? Math.hypot(l.s.width, l.s.height) / 2 + Math.hypot(l.s.x, l.s.y) : 0))) * (S().scale / 100);
    for (const c of covers.values()) {
      if (!alive(c)) continue;
      const { x, y, width, height } = c.bounds;
      const near = at.x > x - reach && at.x < x + width + reach && at.y > y - reach && at.y < y + height + reach;
      const show = shows && near;
      if (!near && !c.near && !c.showing) continue;
      c.near = near;
      c.showing = show;
      c.win.webContents.send('at', at.x - x, at.y - y, !!at.buttons, now.state === 'special' ? null : now.state, now.angle, now.badge, show);
    }
  }
  // Once a second: the helper hears again what's wanted (if Pane froze, it would stop hearing and give the pointer
  // back), and each layer is asked whether it's still drawing.
  let beat = null;
  function heartbeat() {
    say();
    for (const c of covers.values()) if (alive(c)) c.win.webContents.send('ping');
    evaluate();
  }

  let running = false;
  function sync() {
    const want = on();
    if (want && !running) {
      running = true;
      problem = '';
      falls = [];
      startHelper();
      recover();
      sendLooks();
      beat = setInterval(heartbeat, 1000);
    } else if (!want && running) {
      running = false;
      clearInterval(beat);
      clearTimeout(settling);
      stopHelper();
      uncover();
      shows = false;
    } else if (want) sendLooks();
  }

  // The lock screen has no layer of ours on it, so it gets the Mac's pointer.
  const lock = () => { locked = true; evaluate(); };
  const unlock = () => { locked = false; if (running) { displaysChanged(); } };
  const POWER = { 'lock-screen': lock, suspend: lock, 'user-did-resign-active': lock, 'unlock-screen': unlock, resume: unlock, 'user-did-become-active': unlock };
  for (const [ev, fn] of Object.entries(POWER)) powerMonitor.on(ev, fn);
  const SCREEN = ['display-added', 'display-removed', 'display-metrics-changed'];
  for (const ev of SCREEN) screen.on(ev, displaysChanged);

  // ---------- the page ----------
  let rival = false; // Mouse Lay is open: it would draw a second pointer
  const lookRival = () => WIN || new Promise((done) => execFile('/usr/bin/pgrep', ['-x', 'Mouse Lay'], (err) => { rival = !err; done(); }));
  function pageState() {
    return {
      active: lib.active, problem, rival, plain: PLAIN,
      sets: lib.list().map((x) => ({
        ...x,
        states: Object.fromEntries(STATES.map((st) => [st, { ...x.states[st], url: urlOf(x.states[st].file), original: lib.original(x.id, st) }])),
      })),
    };
  }
  const tellPage = () => pane.window()?.webContents.send('mouse:state', pageState());
  function changedSet() { if (running) sendLooks(); tellPage(); pane.menuChanged(); }
  function show() { // picking a pointer means you want to see it
    if (!S().showing) { pane.save({ showing: true }); pane.window()?.webContents.send('mouse:showing', true); sync(); }
  }
  function use(id) { if (lib.use(String(id))) { show(); changedSet(); } }
  function swap() {
    if (gone) return;
    pane.save({ showing: !S().showing });
    sync();
    pane.window()?.webContents.send('mouse:showing', S().showing);
    pane.menuChanged();
  }

  const handle = (ch, fn) => pane.ipc.handle(`mouse:${ch}`, async (_e, ...args) => { try { return await fn(...args); } catch (err) { return { message: err.message }; } });
  handle('get', async () => { await lookRival(); return pageState(); });
  handle('use', use);
  handle('put', (id, st, value) => { if (lib.put(id, st, value)) { if (lib.active === id && running) sendLooks(); tellPage(); } });
  handle('create', (m) => { const id = lib.create(m || {}); show(); changedSet(); return id; });
  handle('duplicate', (id) => { const n = lib.duplicate(id); if (n) { show(); changedSet(); } return n; });
  handle('rename', (id, name) => { const n = lib.rename(id, name); changedSet(); return n; });
  handle('remove', (id) => { if (lib.remove(id)) changedSet(); });
  handle('reset', (id) => { if (lib.reset(id)) changedSet(); });
  handle('choose', async (many) => {
    const r = await dialog.showOpenDialog(pane.window(), {
      properties: many ? ['openFile', 'multiSelections'] : ['openFile'], filters: [{ name: 'Pictures and videos', extensions: EXTENSIONS }], title: 'Pick a picture for your pointer',
      message: many ? 'Pick a picture for your pointer, or several: one for each state.' : 'Pick a picture for this pointer.',
    });
    return r.filePaths;
  });
  handle('add', async (f) => { const r = await lib.add(f || {}); return { ...r, url: urlOf(r.file) }; });
  pane.ipc.on('mouse:editing', (_e, yes) => { editing = !!yes; evaluate(); });
  handle('system', () => system.get());
  handle('system:set', (patch) => system.set(patch));
  handle('system:reset', () => system.resetAll());
  handle('system:restore', () => system.restore());
  pane.ipc.on('mouse:system:open', (_e, which) => shell.openExternal(WIN ? `ms-settings:${which === 'trackpad' ? 'devices-touchpad' : 'mousetouchpad'}` : `x-apple.systempreferences:com.apple.${which === 'trackpad' ? 'Trackpad' : 'Mouse'}-Settings.extension`));

  // ---------- taken out of Pane, or Pane quits ----------
  function letGo() {
    gone = true;
    clearInterval(beat);
    clearTimeout(settling);
    stopHelper();
    uncover();
    for (const [ev, fn] of Object.entries(POWER)) powerMonitor.removeListener(ev, fn);
    for (const ev of SCREEN) screen.removeListener(ev, displaysChanged);
  }

  system.wake(); // the pointer's size, which macOS forgets
  sync();
  return {
    shortcut: swap,
    changed: () => { sync(); tellPage(); },
    menu: () => [{
      label: 'Pointer', enabled: S().enabled,
      submenu: [
        { label: Platform.say('Mac’s Own'), type: 'radio', checked: !S().showing, ...(S().mode !== 'shortcut' || S().keys.fn ? {} : { accelerator: S().keys.accelerator, registerAccelerator: false }), click: () => { if (S().showing) swap(); } },
        ...lib.list().map((x) => ({ label: x.name, type: 'radio', checked: S().showing && x.id === lib.active, click: () => use(x.id) })),
      ],
    }],
    note: () => (Object.keys(system.before).length ? 'Your mouse settings go back to how they were before Pointer. Your pointers are kept.' : Platform.say('The Mac’s own pointer comes back. Yours are kept for next time.')),
    // The Mac's settings first: if they won't go back, say so rather than leave them changed with nothing to fix them.
    async leave() {
      const r = await system.restore({ onlyMine: true });
      return r || !Object.keys(system.before).length ? { ok: true } : { ok: false, message: 'Your mouse settings couldn’t be put back, so Pointer is still here. Try again.' };
    },
    stop: letGo,
    quit: letGo,
    test: { lib, system, at, covers, peek: () => ({ running, hidden, shows, now, editing, locked, looksKey, helper: helper?.pid || null, problem }), feed: (l) => { Object.assign(at, l); now = brain.next(at); evaluate(); tell(); }, kill: () => helper?.kill('SIGKILL'), lock, unlock, swap },
  };
}

module.exports = { defaults, clean, start };
