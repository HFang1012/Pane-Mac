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
const MOST = 240; // files of one kind on the wheel, at most
// What a file is, by its ending. Anything else, and folders, is 'other'.
const KINDS = ['picture', 'video', 'sound', 'document', 'other'];
const ENDS = {
  picture: 'png jpg jpeg jpe gif webp heic heif avif tif tiff bmp svg ico icns psd ai raw dng cr2 cr3 nef arw jxl',
  video: 'mp4 mov m4v avi mkv webm mpg mpeg wmv flv 3gp mts m2ts',
  sound: 'mp3 wav m4a aac flac aif aiff caf ogg opus wma mid midi',
  document: 'pdf doc docx rtf rtfd odt txt md pages xls xlsx csv tsv numbers ods ppt pptx key odp epub html htm',
};
const KIND_OF = new Map(Object.entries(ENDS).flatMap(([k, l]) => l.split(' ').map((e) => [e, k])));
const kindOf = (f) => (!f.folder && KIND_OF.get(path.extname(f.name).slice(1).toLowerCase())) || 'other';

const home = (name) => { try { return app.getPath(name); } catch { return path.join(os.homedir(), name[0].toUpperCase() + name.slice(1)); } };
const START = ['downloads', 'desktop', 'documents'].map(home);
const defaults = {
  mode: 'shortcut', // 'shortcut' or 'double' (tapped twice): the wheel stays until you're done. 'hold': it's up while the key is held
  keys: Platform.shortcut('G'), // ⌃⌘G, or Ctrl+Win+G
  key: Platform.heldKey('Ctrl', 'Alt'), // left ⌃ and left ⌥ together
  places: START.map((p) => ({ path: p, on: true })), // where it looks
  inside: true, // folders inside those, too
  folders: false, // folders themselves can be grabbed
  hide: [], // KINDS that stay off the wheel
  order: 'recent', // ORDERS: newest first by edited or downloaded, only edited, only downloaded; A to Z; biggest first
  count: 8, // files on the wheel at once
  size: 126,
  enabled: true,
};
function clean(x) {
  const out = { ...defaults, ...x };
  if (!['shortcut', 'double', 'hold'].includes(out.mode)) out.mode = defaults.mode;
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
  out.hide = KINDS.filter((k) => Array.isArray(out.hide) && out.hide.includes(k));
  if (out.hide.length === KINDS.length) out.hide = [];
  out.enabled = out.enabled !== false;
  return out;
}

function start(pane) {
  let gone = false; // taken out of Pane
  const S = () => pane.settings();
  let wheel = null; // { win, held, closing, detail: a file's details are open }
  let carrying = null; // the helper, while files are on the pointer
  let files = []; // what the last look found, so the wheel opens full
  let filesFor = ''; // the settings that look was made with

  // ---------- finding files ----------
  const lookKey = () => JSON.stringify([S().places, S().inside, S().folders, S().order, S().hide]);
  let looking = null;
  function look() {
    const key = lookKey();
    if (looking?.key === key) return looking.done;
    const s = S();
    const ask = { dirs: s.places.filter((p) => p.on).map((p) => p.path), depth: s.inside ? DEPTH : 1, folders: s.folders, order: s.order, max: MOST * 20 };
    const done = new Promise((resolve) => {
      execFile(pane.helperPath('pane-grab'), ['list', JSON.stringify(ask)], { maxBuffer: 16 * 1024 * 1024, timeout: 12000, windowsHide: true }, (err, out) => {
        if (looking?.key === key) looking = null;
        let got = null;
        try { got = JSON.parse(out); } catch {}
        if (!got?.files) { console.warn('Grab couldn’t list files:', err?.message || 'no answer'); resolve(files); return; }
        // Counted by kind, so a hundred new documents don't push out the pictures you filter to.
        const count = {};
        const kept = got.files.filter((f) => { f.kind = kindOf(f); return !s.hide.includes(f.kind) && (count[f.kind] = (count[f.kind] || 0) + 1) <= MOST; });
        if (key === lookKey()) { files = kept; filesFor = key; }
        resolve(kept);
      });
    });
    looking = { key, done };
    return done;
  }
  // What the page needs to show a file, and nothing else.
  const places = () => new Map(S().places.map((p) => [p.path, path.basename(p.path) || p.path]));
  const view = (list) => {
    const known = places();
    return list.map((f) => ({ path: f.path, name: f.name, where: known.get(f.dir) || path.basename(f.dir) || f.dir, downloads: f.dir === START[0] || f.dir.startsWith(START[0] + path.sep), size: f.size, edited: f.edited, added: f.added, folder: !!f.folder, kind: f.kind }));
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

  // More about one file, for its details: a bigger picture, and how big, long or full it is.
  const ask = (helper, ...args) => new Promise((resolve) => execFile(pane.helperPath(helper), args, { timeout: 5000, windowsHide: true }, (_err, out) => { try { resolve(JSON.parse(String(out).trim().split('\n').pop())); } catch { resolve({}); } }));
  async function details(f) {
    const facts = f.folder ? fs.promises.readdir(f.path).then((l) => ({ items: l.filter((n) => !n.startsWith('.')).length }), () => ({}))
      : f.kind === 'video' || f.kind === 'sound' ? ask('pane-files', 'probe', f.path)
        : f.kind === 'picture' || /\.pdf$/i.test(f.name) ? ask('pane-grab', 'about', f.path) : {};
    const big = nativeImage.createThumbnailFromPath(f.path, { width: 480, height: 480 }).then((i) => (i.isEmpty() ? null : i.toDataURL()), () => null);
    const { w, h, duration, pages, items } = await facts;
    const dir = path.dirname(f.path), house = os.homedir();
    return { picture: (await big) || (await thumb(f.path, f.edited)), w, h, duration, pages, items, dir: !Platform.isWin && (dir === house || dir.startsWith(house + path.sep)) ? `~${dir.slice(house.length)}` : dir };
  }

  // ---------- the wheel ----------
  const { trusted } = pane;
  function box(size) {
    return { width: Math.max(size * 2 + 24, 290), height: 58 + size * 2 + 108, hub: 58 + size }; // the label, the ring, the key, the kinds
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
    const w = { win, held, closing: false, detail: false };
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
  const known = (e, p) => (mine(e) && files.find((f) => f.path === p)) || null;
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
    return { size: s.size, count: s.count, order: s.order, held: wheel.held, trusted: trusted(), kinds: KINDS.filter((k) => !s.hide.includes(k)), reveal: Platform.isWin ? 'Show in folder' : 'Show in Finder', files: filesFor === lookKey() ? view(files) : null, anywhere: s.places.some((p) => p.on) };
  });
  pane.ipc.handle('grab:thumb', (e, p, edited) => (mine(e) && files.some((f) => f.path === p) ? thumb(p, edited) : null));
  pane.ipc.handle('grab:details', (e, p) => { const f = known(e, p); return f && details(f); });
  pane.ipc.on('grab:detail', (e, on) => { if (mine(e)) wheel.detail = !!on; });
  // From a file's details: open it, or show it in its folder.
  pane.ipc.on('grab:go', (e, p, where) => {
    const f = known(e, p);
    if (!f) return;
    close();
    if (where === 'folder') shell.showItemInFolder(f.path); else shell.openPath(f.path).then((err) => { if (err) console.warn('Grab couldn’t open it:', err); });
  });
  pane.ipc.on('grab:solid', (e, on) => { if (mine(e)) wheel.win.setIgnoreMouseEvents(!on, { forward: true }); });
  pane.ipc.on('grab:exit', (e) => { if (mine(e)) close(); });
  pane.ipc.on('grab:finish', (e, paths) => {
    if (!mine(e) || !Array.isArray(paths)) return;
    const found = new Set(files.map((f) => f.path));
    const want = paths.filter((p) => found.has(p));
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
    escape: () => {
      if (!wheel) return false;
      if (wheel.detail && !wheel.win.isDestroyed()) { wheel.detail = false; wheel.win.webContents.send('grab:undetail'); } else close();
      return true;
    },
    changed: () => { if (!S().enabled) { close(); putBack(); } },
    menu: () => [carrying ? { label: 'Put Files Back', click: putBack } : { label: 'Grab Files…', enabled: S().enabled, click: () => open() }],
    stop: async () => { gone = true; close(); putBack(); thumbs.clear(); files = []; },
    quit: () => { putBack(); wheel = null; },
  };
}

module.exports = { clean, start };
