// Grab: your latest files on a wheel, and then on your pointer. This is the tool's main-process half; Pane
// (toolbox.js) downloads it, runs it, and hands start() the parts of Pane it may use.
//
// Press ⌃⌘G and a wheel of the files you last edited or downloaded opens at the pointer, and stays. Scroll
// through them, click the ones you want, and press the key under the wheel: the files sit on the pointer, and
// your next click drops them, like files dragged out of Finder. Or hold a key, pick, and let go.
//
// native/pane-grab does the two things Electron can't: finding files by when they arrived in their folder, and
// carrying them (a real macOS or Windows drag, with no button held).
const { app, dialog, nativeImage, screen, shell } = require('electron');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Platform = require('pane:platform');

const ORDERS = ['recent', 'edited', 'added', 'name', 'size'];
const COUNTS = [6, 8, 10];
const SIZES = [106, 126, 146]; // small, medium, large: the ring's outer radius, px. Bigger than Scrawl's and Spin's: there are pictures to make out
const DEPTH = 4; // how far "look inside folders" goes
const MOST = 240; // files on the wheel, at most

const home = (name) => { try { return app.getPath(name); } catch { return path.join(os.homedir(), name[0].toUpperCase() + name.slice(1)); } };
const START = ['downloads', 'desktop', 'documents'].map(home);
// Two modifiers on the left of the keyboard, held together (with uiohook's codes).
function both(...names) {
  const keys = names.map((n) => ({ codes: [{ Ctrl: 29, Alt: 56 }[n]], symbol: Platform.MODIFIERS[n][0], name: `Left ${Platform.MODIFIERS[n][1]}`, side: 'left' }));
  return { keys, codes: keys.flatMap((k) => k.codes), symbol: Platform.keys(keys.map((k) => k.symbol)), name: keys.map((k) => k.name).join(' + ') };
}
const defaults = {
  mode: 'shortcut', // 'shortcut': press, and the wheel stays until you're done. 'hold': it's up while the key is held
  keys: Platform.shortcut('G'), // ⌃⌘G, or Ctrl+Win+G
  key: both('Ctrl', 'Alt'), // left ⌃ and left ⌥ together
  places: START.map((p) => ({ path: p, on: true })), // where it looks
  inside: true, // folders inside those, too
  folders: false, // folders themselves can be grabbed
  order: 'recent', // ORDERS: newest first by edited or downloaded, only edited, only downloaded; A to Z; biggest first
  count: 8, // files on the wheel at once
  size: 126,
  enabled: true,
};
function clean(x) {
  const out = { ...defaults, ...x };
  if (!['shortcut', 'hold'].includes(out.mode)) out.mode = defaults.mode;
  if (!ORDERS.includes(out.order)) out.order = defaults.order;
  if (!COUNTS.includes(out.count)) out.count = defaults.count;
  if (!SIZES.includes(out.size)) out.size = defaults.size;
  if (!out.keys?.accelerator || !Array.isArray(out.keys.symbols)) out.keys = defaults.keys;
  if (!Array.isArray(out.key?.keys) || !out.key.keys.length || !Array.isArray(out.key.codes)) out.key = defaults.key;
  // Each folder once. The three it starts with can be turned off but not taken out.
  const seen = new Set();
  const given = (Array.isArray(out.places) ? out.places : []).filter((p) => typeof p?.path === 'string' && path.isAbsolute(p.path) && !seen.has(p.path) && seen.add(p.path))
    .map((p) => ({ path: p.path, on: p.on !== false }));
  out.places = [...START.map((p) => given.find((g) => g.path === p) || { path: p, on: true }), ...given.filter((g) => !START.includes(g.path))].slice(0, 12);
  out.inside = out.inside !== false;
  out.folders = !!out.folders;
  out.enabled = out.enabled !== false;
  return out;
}

function start(pane) {
  let gone = false; // taken out of Pane
  const S = () => pane.settings();
  let wheel = null; // { win, held, closing }
  let carrying = null; // the helper, while files are on the pointer
  let files = []; // what the last look found, so the wheel opens full
  let filesFor = ''; // the settings that look was made with

  // ---------- finding files ----------
  const lookKey = () => JSON.stringify([S().places, S().inside, S().folders, S().order]);
  let looking = null;
  function look() {
    const key = lookKey();
    if (looking?.key === key) return looking.done;
    const s = S();
    const ask = { dirs: s.places.filter((p) => p.on).map((p) => p.path), depth: s.inside ? DEPTH : 1, folders: s.folders, order: s.order, max: MOST };
    const done = new Promise((resolve) => {
      execFile(pane.helperPath('pane-grab'), ['list', JSON.stringify(ask)], { maxBuffer: 16 * 1024 * 1024, timeout: 12000, windowsHide: true }, (err, out) => {
        if (looking?.key === key) looking = null;
        let got = null;
        try { got = JSON.parse(out); } catch {}
        if (!got?.files) { console.warn('Grab couldn’t list files:', err?.message || 'no answer'); resolve(files); return; }
        if (key === lookKey()) { files = got.files; filesFor = key; }
        resolve(got.files);
      });
    });
    looking = { key, done };
    return done;
  }
  // What the page needs to show a file, and nothing else.
  const places = () => new Map(S().places.map((p) => [p.path, path.basename(p.path) || p.path]));
  const view = (list) => {
    const known = places();
    return list.map((f) => ({ path: f.path, name: f.name, where: known.get(f.dir) || path.basename(f.dir) || f.dir, downloads: f.dir === START[0] || f.dir.startsWith(START[0] + path.sep), size: f.size, edited: f.edited, added: f.added, folder: !!f.folder }));
  };

  // ---------- pictures ----------
  const thumbs = new Map(); // path + edited -> Promise of a data URL, the latest 400
  function thumb(p, edited) {
    const key = `${p}|${edited}`;
    if (thumbs.has(key)) return thumbs.get(key);
    const made = (async () => {
      try {
        const img = await nativeImage.createThumbnailFromPath(p, { width: 128, height: 128 });
        if (!img.isEmpty()) return img.toDataURL();
      } catch {}
      try { return (await app.getFileIcon(p, { size: 'normal' })).toDataURL(); } catch { return null; }
    })();
    thumbs.set(key, made);
    if (thumbs.size > 400) thumbs.delete(thumbs.keys().next().value);
    return made;
  }

  // ---------- the wheel ----------
  const { trusted } = pane;
  function box(size) {
    return { width: Math.max(size * 2 + 24, 290), height: 58 + size * 2 + 68, hub: 58 + size }; // the label, the ring, the key
  }
  function open(held = false) {
    if (gone || !S().enabled || wheel) return;
    if (carrying) { putBack(); return; }
    if (pane.busy()) return;
    pane.clearScreen();
    const s = S(), p = screen.getCursorScreenPoint(), area = screen.getDisplayNearestPoint(p).workArea, b = box(s.size);
    // The middle lands under the pointer, as far as the screen's edges let it.
    const keep = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, Math.max(lo, hi))));
    const at = { x: keep(p.x - b.width / 2, area.x, area.x + area.width - b.width), y: keep(p.y - b.hub, area.y, area.y + area.height - b.height) };
    const win = pane.panel({ ...at, width: b.width, height: b.height, focusable: false, movable: false, enableLargerThanScreen: true });
    const w = { win, held, closing: false };
    wheel = w;
    // Only the wheel takes clicks; the clear corners of its window let them through (the page says which is which).
    win.setIgnoreMouseEvents(true, { forward: true });
    win.loadURL(pane.page('wheel.html'));
    win.once('ready-to-show', () => { if (wheel === w && !win.isDestroyed()) { win.showInactive(); pane.joinSpaces(win); } });
    look().then((list) => { if (wheel === w && !win.isDestroyed()) win.webContents.send('grab:files', view(list)); });
    pane.menuChanged();
  }
  function close() {
    const w = wheel;
    if (!w) return;
    wheel = null;
    if (!w.win.isDestroyed()) {
      w.win.setIgnoreMouseEvents(true);
      w.win.webContents.send('grab:leave');
      setTimeout(() => { if (!w.win.isDestroyed()) w.win.destroy(); }, 200);
    }
    pane.menuChanged();
  }
  function toggle() {
    if (wheel) close();
    else open();
  }
  const mine = (e) => wheel && !wheel.win.isDestroyed() && e.sender === wheel.win.webContents;

  // ---------- carrying ----------
  function carry(paths) {
    const there = paths.filter((p) => fs.existsSync(p));
    if (!there.length || carrying) return;
    const c = spawn(pane.helperPath('pane-grab'), ['carry', JSON.stringify(there)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    carrying = c;
    c.stdin.on('error', () => {});
    let buf = '';
    c.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let got = null;
        try { got = JSON.parse(buf.slice(0, i)); } catch {}
        if (got?.error === 'access') shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
        else if (got?.error) console.warn('Grab couldn’t pick the files up:', got.error);
      }
    });
    const over = () => { if (carrying === c) { carrying = null; pane.menuChanged(); } };
    c.on('error', (err) => { console.warn('Grab’s helper didn’t start:', err.message); over(); });
    c.on('exit', over);
    pane.menuChanged();
  }
  function putBack() {
    try { carrying?.stdin.write('cancel\n'); } catch {}
  }

  pane.ipc.handle('grab:init', (e) => {
    if (!mine(e)) return null;
    const s = S();
    // What was found last time shows at once, while it looks again.
    return { size: s.size, count: s.count, order: s.order, held: wheel.held, trusted: trusted(), files: filesFor === lookKey() ? view(files) : null, anywhere: s.places.some((p) => p.on) };
  });
  pane.ipc.handle('grab:thumb', (e, p, edited) => (mine(e) && files.some((f) => f.path === p) ? thumb(p, edited) : null));
  pane.ipc.on('grab:solid', (e, on) => { if (mine(e)) wheel.win.setIgnoreMouseEvents(!on, { forward: true }); });
  pane.ipc.on('grab:exit', (e) => { if (mine(e)) close(); });
  pane.ipc.on('grab:finish', (e, paths) => {
    if (!mine(e) || !Array.isArray(paths)) return;
    const known = new Set(files.map((f) => f.path));
    const want = paths.filter((p) => known.has(p));
    close();
    if (want.length) carry(want);
  });
  // ---------- the settings page ----------
  pane.ipc.on('grab:try', () => open());
  pane.ipc.handle('grab:folder', async () => {
    const win = pane.window();
    const r = await dialog.showOpenDialog(...(win ? [win] : []), { properties: ['openDirectory', 'multiSelections', 'createDirectory'], buttonLabel: 'Add', title: 'Pick folders for Grab to look in', message: 'Pick folders for Grab to look in.' }); // Windows has a title, a Mac a message
    return r.canceled ? [] : r.filePaths;
  });
  // The newest few, for the page's little list: what the settings add up to.
  pane.ipc.handle('grab:peek', async () => {
    const list = view((await look()).slice(0, 4));
    return Promise.all(list.map(async (f) => ({ ...f, thumb: await thumb(f.path, f.edited) })));
  });

  return {
    shortcut: toggle,
    // Held like Scrawl's wheel key, when it's set to that (main.js listens for the key): letting go picks.
    held: {
      on: () => S().enabled && S().mode === 'hold',
      open: () => open(true),
      close: (pick) => {
        if (!wheel?.held) return;
        if (pick && !wheel.win.isDestroyed()) wheel.win.webContents.send('grab:release'); else close();
      },
    },
    busy: () => !!wheel || !!carrying,
    // With files on the pointer, ⌥ and ⌘ (Ctrl and Shift) are the drag's (copy, move), and no wheel of Pane's.
    ownsKeys: () => !!carrying,
    escape: () => { if (!wheel) return false; close(); return true; },
    changed: () => { if (!S().enabled) { close(); putBack(); } },
    menu: () => [carrying ? { label: 'Put Files Back', click: putBack } : { label: 'Grab Files…', enabled: S().enabled, click: () => open() }],
    stop: async () => { gone = true; close(); putBack(); thumbs.clear(); files = []; },
    quit: () => { putBack(); wheel = null; },
  };
}

module.exports = { clean, start };
