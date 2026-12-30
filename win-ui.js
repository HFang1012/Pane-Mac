// The windows Pane only has on Windows: the menu by the clock, and taking a screenshot for Jot.
// (A Mac has a menu bar for the first, and its own tool for the second.)
const { app, BrowserWindow, Tray, desktopCapturer, globalShortcut, ipcMain, nativeImage, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const System = require('./system.js');

const TRAY_W = 376;

module.exports = function winUI(pane) {
  const { PANEL, asBackground, LEVEL } = pane;
  const page = (name) => path.join(__dirname, name);
  const prefs = { preload: page('preload.js'), backgroundThrottling: false };

  // ---------- the menu by the clock ----------
  let tray = null;
  let pop = null; // { win, h, open, note, shutAt, bye }

  // What the page draws: each tool, whether it's on, and what its menu offers. Submenus are laid out flat.
  const flat = (items) => items.flatMap((m, i) => (m.submenu ? m.submenu.map((s, j) => ({ ...s, at: [i, j] })) : [{ ...m, at: [i] }])).filter((m) => m.label && m.click);
  const state = () => ({
    version: app.getVersion(), note: !!pop?.note,
    tools: pane.tools().map((t) => ({ id: t.id, name: t.name, on: t.on, items: t.on ? flat(t.items).map((m) => ({ label: m.label, at: m.at, off: m.enabled === false, radio: m.type === 'radio', checked: !!m.checked })) : [] })),
  });
  function makePop() {
    const w = new BrowserWindow({
      width: TRAY_W, height: 480, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, show: false, ...PANEL, webPreferences: prefs,
    });
    pop = { win: w, h: 480, open: false, note: false, shutAt: 0, bye: null };
    asBackground(w);
    w.setAlwaysOnTop(true, LEVEL, 1);
    w.loadFile(page('tray.html'));
    w.on('blur', () => closePop());
    w.on('closed', () => { pop = null; });
    return pop;
  }
  // Just above the icon (or under it, with the taskbar on top), whole on its screen.
  function place() {
    const b = tray?.getBounds(), known = b && b.width > 0;
    const d = known ? screen.getDisplayNearestPoint({ x: b.x, y: b.y }) : screen.getPrimaryDisplay(), wa = d.workArea;
    const x = known ? b.x + b.width / 2 - TRAY_W / 2 : wa.x + wa.width - TRAY_W;
    const top = known && b.y < wa.y;
    const h = Math.min(pop.h, wa.height);
    pop.win.setBounds({ x: Math.round(Math.max(wa.x, Math.min(x, wa.x + wa.width - TRAY_W))), y: Math.round(top ? wa.y : wa.y + wa.height - h), width: TRAY_W, height: h });
  }
  function openPop(note = false) {
    const p = pop || makePop();
    p.note = note;
    const go = () => {
      if (pop !== p || p.win.isDestroyed()) return;
      p.open = true;
      clearTimeout(p.bye);
      place();
      p.win.webContents.send('tray:open', state());
      // A note comes by itself, so it doesn't take the keyboard, and it leaves by itself too.
      if (note) { p.win.showInactive(); p.bye = setTimeout(closePop, 9000); } else System.comeForward(p.win);
    };
    if (p.win.webContents.isLoading()) p.win.webContents.once('did-finish-load', () => setTimeout(go, 30)); else go();
  }
  function closePop() {
    const p = pop;
    if (!p?.open) return;
    p.open = false;
    p.shutAt = Date.now();
    clearTimeout(p.bye);
    p.win.webContents.send('tray:leave');
    p.bye = setTimeout(() => { if (!p.win.isDestroyed() && !p.open) p.win.hide(); }, 190);
  }
  const mine = (e) => pop && !pop.win.isDestroyed() && e.sender === pop.win.webContents;
  ipcMain.on('tray:fit', (e, h) => { if (mine(e) && h > 80) { pop.h = Math.ceil(h); if (pop.open) place(); } });
  ipcMain.on('tray:stay', (e) => { if (mine(e) && pop.note) clearTimeout(pop.bye); }); // the pointer's on it
  ipcMain.on('tray:close', (e) => { if (mine(e)) closePop(); });
  ipcMain.on('tray:on', (e, id, on) => { if (mine(e)) pane.setOn(String(id), !!on); });
  ipcMain.on('tray:do', (e, what, id, at, label) => {
    if (!mine(e)) return;
    const run = {
      settings: pane.settings, more: pane.more, update: pane.checkUpdate, quit: () => app.quit(),
      item: () => {
        const items = pane.tools().find((t) => t.id === id)?.items || [];
        const m = Array.isArray(at) ? (at.length > 1 ? items[at[0]]?.submenu?.[at[1]] : items[at[0]]) : null;
        if (m && m.label === label && m.enabled !== false) m.click(); // it may have changed since it was drawn
      },
    }[what];
    closePop();
    if (run) setTimeout(run, 210); // once the menu's out of the way
  });

  function addTray() {
    if (tray) return;
    tray = new Tray(nativeImage.createFromPath(page(process.platform === 'win32' ? 'assets/icon.ico' : 'assets/tray.png')));
    tray.setToolTip('Pane');
    // Pressing the icon takes the front from the menu, which shuts it; that same press shouldn't open it again.
    const press = () => { if (pop?.open) closePop(); else if (Date.now() - (pop?.shutAt || 0) > 260) openPop(); };
    tray.on('click', press);
    tray.on('right-click', press);
    setTimeout(() => { if (!pop) makePop(); }, 4000); // ready before it's first pressed
  }

  // ---------- a screenshot for Jot ----------
  // Every screen is photographed, and the photos are laid over the screens: drag over part of one, or click a
  // window. Esc or a right-click puts it all away. Resolves once `file` is written, or not.
  let snipping = null;
  async function photos(displays) {
    const out = new Map(), sizes = new Map();
    for (const d of displays) {
      const width = Math.round(d.size.width * d.scaleFactor), height = Math.round(d.size.height * d.scaleFactor);
      const key = `${width}x${height}`;
      if (!sizes.has(key)) sizes.set(key, { width, height, ds: [] });
      sizes.get(key).ds.push(d);
    }
    for (const s of sizes.values()) { // asked for at each screen's own size, so nothing's stretched
      const got = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: s.width, height: s.height } });
      for (const d of s.ds) {
        const src = got.find((g) => String(g.display_id) === String(d.id)) || (displays.length === 1 ? got[0] : null);
        if (src && !src.thumbnail.isEmpty()) out.set(d.id, src.thumbnail);
      }
    }
    return out;
  }
  async function snip(file) {
    if (snipping) return;
    const displays = screen.getAllDisplays();
    const [shots, seen] = await Promise.all([photos(displays).catch(() => new Map()), System.ask('frames', { pid: process.pid }, 1500)]);
    if (!shots.size) return;
    const frames = (seen.frames || []).map(System.fromReal);
    await new Promise((done) => {
      const s = snipping = { wins: new Map() };
      const finish = (id, r) => {
        if (snipping !== s) return;
        snipping = null;
        try { globalShortcut.unregister('Escape'); } catch {}
        const d = displays.find((x) => x.id === id), img = shots.get(id);
        if (r && d && img) {
          const size = img.getSize(), k = size.width / d.bounds.width;
          const x = Math.max(0, Math.round(r.x * k)), y = Math.max(0, Math.round(r.y * k));
          const box = { x, y, width: Math.min(size.width - x, Math.round(r.w * k)), height: Math.min(size.height - y, Math.round(r.h * k)) };
          if (box.width > 0 && box.height > 0) fs.writeFileSync(file, img.crop(box).toPNG());
        }
        for (const w of s.wins.values()) if (!w.isDestroyed()) w.webContents.send('snip:leave');
        setTimeout(() => { for (const w of s.wins.values()) if (!w.isDestroyed()) w.destroy(); done(); }, 150);
      };
      s.finish = finish;
      try { globalShortcut.register('Escape', () => finish(null, null)); } catch {}
      const here = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
      for (const d of displays) {
        if (!shots.has(d.id)) continue;
        const w = new BrowserWindow({
          ...d.bounds, frame: false, backgroundColor: '#000000', hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false,
          fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true, show: false, ...PANEL, webPreferences: prefs,
        });
        asBackground(w);
        w.setAlwaysOnTop(true, LEVEL, 2);
        s.wins.set(d.id, w);
        w.snip = { id: d.id, photo: `data:image/jpeg;base64,${shots.get(d.id).toJPEG(94).toString('base64')}`, frames: frames.map((f) => ({ x: f.x - d.bounds.x, y: f.y - d.bounds.y, w: f.w, h: f.h })) };
        w.loadFile(page('snip.html'));
        w.webContents.ipc.once('snip:ready', () => { // the photo is drawn, so the screen seems to freeze and nothing jumps
          if (snipping !== s || w.isDestroyed()) return;
          w.setBounds(d.bounds);
          if (d.id === here) System.comeForward(w); else w.showInactive();
          w.webContents.send('snip:go');
        });
      }
    });
  }
  const snipOf = (e) => snipping && [...snipping.wins.values()].find((w) => !w.isDestroyed() && w.webContents === e.sender);
  ipcMain.handle('snip:init', (e) => { const w = snipOf(e); return w ? { photo: w.snip.photo, frames: w.snip.frames } : null; });
  ipcMain.on('snip:done', (e, r) => { const w = snipOf(e); if (w) snipping.finish(w.snip.id, r && r.w >= 4 && r.h >= 4 ? r : null); });

  return {
    addTray, snip,
    menuChanged: () => { if (pop?.open) setTimeout(() => { if (pop?.open) pop.win.webContents.send('tray:state', state()); }, 0); },
    stillHere: () => { if (tray && !pane.seen.get()) { pane.seen.set(); openPop(true); } },
    test: { openPop, closePop, pop: () => pop, state },
  };
};
