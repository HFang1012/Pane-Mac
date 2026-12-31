// Plugin: give an app more of your Mac, or less. This is the tool's main-process half; Pane (toolbox.js)
// downloads it, runs it, and hands start() the parts of Pane it may use.
//
// Press ⌃⌘P (Ctrl+Win+U on Windows) and the screen dims; point at any app's window (or pick it from the tray of open apps) and click.
// A plugin lands on it: a badge on its window's bottom-right corner, which opens the plugin's menu. What a
// plugin does lives in engine.js; this part is the picker, the badges and the menu.
const { app, BrowserWindow, screen, nativeImage, systemPreferences, shell, powerSaveBlocker, Notification } = require('electron');
const { execFile, spawn } = require('child_process');
const Platform = require('pane:platform');
const PluginEngine = require('./engine.js');
const WIN = process.platform === 'win32';

const defaults = {
  // Press its keys and pick an app: a plugin lands on it. (Windows keeps Ctrl+Win+P for itself.)
  mode: 'shortcut', // or 'double' (a key tapped twice) or 'hold'
  key: Platform.heldKey('ShiftRight'),
  keys: Platform.shortcut(Platform.isWin ? 'U' : 'P'),
  badge: 'always', // the badge on a plugged-in app's corner: 'always' (whenever its corner shows) | 'front' (only while you're in it)
  enabled: true,
};
function clean(x) {
  const out = { ...defaults, ...x };
  if (!['shortcut', 'double', 'hold'].includes(out.mode)) out.mode = defaults.mode;
  if (!out.key?.keys?.length) out.key = defaults.key;
  if (!['always', 'front'].includes(out.badge)) out.badge = defaults.badge;
  // Where each pod was dragged to: which corner of its app's window it's nearest, and how far in from it.
  const spots = {};
  for (const [id, sp] of Object.entries(out.spots && typeof out.spots === 'object' ? out.spots : {})) {
    // Negative: past that edge of the window (down to the bottom of the screen, say).
    if (['tl', 'tr', 'bl', 'br'].includes(sp?.c) && Number.isFinite(sp.dx) && Number.isFinite(sp.dy)) spots[id] = { c: sp.c, dx: Math.max(-4000, Math.round(sp.dx)), dy: Math.max(-4000, Math.round(sp.dy)) };
  }
  out.spots = spots;
  out.enabled = out.enabled !== false;
  return out;
}

function start(pane) {
  let gone = false; // taken out of Pane
  const on = () => !gone && pane.settings().enabled;
  let plug = null; // the engine
  let picker = null; // { wins: Map(displayId -> BrowserWindow), windows, apps, trays: Map(displayId -> tiles), hit, poll, refresh, closing }
  let pmenu = null; // { id, win, anchor: { x, y } (its bottom-right corner), shown, closing }
  const badges = new Map(); // plugin id -> { win, size, shown, first, at }
  const appIcons = new Map(); // .app path -> data URL
  async function appIconFor(p) {
    if (!p) return null;
    if (appIcons.has(p)) return appIcons.get(p);
    let url = null;
    try { const img = await nativeImage.createThumbnailFromPath(p, { width: 64, height: 64 }); if (!img.isEmpty()) url = img.toDataURL(); } catch {}
    if (!url) { try { url = (await app.getFileIcon(p, { size: 'normal' })).toDataURL(); } catch {} }
    appIcons.set(p, url);
    return url;
  }
  function pluginBlocked() {
    return !on() || !plug || pane.busy();
  }
  function startPlug() {
    plug = new PluginEngine.Engine({
      helperPath: pane.helperPath, selfPid: process.pid, power: powerSaveBlocker,
      notify: (title, body) => { try { if (Notification.isSupported()) new Notification({ title, body, silent: true }).show(); } catch {} },
      store: { get: () => pane.readJSON('plugins.json', []), set: (v) => pane.writeJSON('plugins.json', v) },
      safety: { get: () => pane.readJSON('plugin-safety.json', {}), set: (v) => pane.writeJSON('plugin-safety.json', v) },
      footprints: pane.footprints,
      onChange: pluginsChanged,
    });
    if (on()) plug.start(); else { plug.recover(); plug.suspend(true); }
  }
  // Once a second (and after every change): the badges, the open menu and the settings page hear about it.
  function pluginsChanged(list) {
    const ids = new Set(list.map((v) => v.id));
    for (const [id, b] of badges) {
      if (!ids.has(id)) continue;
      if (!b.win.isDestroyed()) b.win.webContents.send('badge:data', list.find((v) => v.id === id));
    }
    if (pmenu?.win && !pmenu.win.isDestroyed()) {
      const v = list.find((x) => x.id === pmenu.id);
      if (v) pmenu.win.webContents.send('pmenu:data', v); else closePluginMenu();
    }
    pane.window()?.webContents.send('plugin:list', list);
    ensureBadgeLoop();
    syncFocusBlur(list);
  }

  // ---------- Focus mode's blur ----------
  // While a plugin's Focus mode is on and you're in its app, everything but that app blurs over: its screen is
  // covered by four blurred panels laid around its window (above, below, left and right of it), and every other
  // screen by one. The panels follow the window as it moves. They sit just above ordinary windows and under the
  // menu bar and Dock, and clicks pass straight through them: click another app and it comes forward, and since
  // you've left the focused app, the blur eases away.
  const focusBlurs = new Map(); // key ('<displayId>:<part>') -> { win, kind }
  let focusApp = null; // the plugin id Focus is blurring for
  let lastWins = []; // the windows on screen, from the badges' last look
  const isOf = (v, w) => (v.pids || [v.pid]).includes(w.pid); // whether a window is that app's
  // The windows on screen, front first, in Pane's own measure (Windows answers in the screen's real pixels).
  async function windowsNow() {
    const r = await plug.eyes.ask('w');
    return r?.w ? r.w.map(pane.System.fromReal) : null;
  }
  // Brings an app back to the front: by its bundle id on a Mac, by its window on Windows.
  function bringBack(a) {
    if (WIN) { if (a?.hwnd) pane.System.ask('activate', { hwnd: a.hwnd }); return; }
    if (a?.bundle && /^[\w.-]+$/.test(a.bundle)) execFile('open', ['-b', a.bundle], () => {});
  }
  function focusPieces(v) {
    const out = new Map();
    const own = lastWins.find((w) => isOf(v, w) && w.w >= 160 && w.h >= 200) || lastWins.find((w) => isOf(v, w) && w.w >= 160 && w.h >= 100);
    const home = screen.getDisplayNearestPoint(own ? { x: Math.round(own.x + own.w / 2), y: Math.round(own.y + own.h / 2) } : screen.getCursorScreenPoint());
    for (const d of screen.getAllDisplays()) {
      const b = WIN ? d.workArea : d.bounds; // the taskbar stays clear, like the menu bar and Dock
      if (d.id !== home.id || !own) { out.set(`${d.id}:all`, { rect: b, kind: 'cover', d }); continue; }
      // Around the window, clipped to its screen. Pieces with nothing in them are left out.
      const L = Math.max(b.x, Math.round(own.x)), T = Math.max(b.y, Math.round(own.y));
      const R = Math.min(b.x + b.width, Math.round(own.x + own.w)), B = Math.min(b.y + b.height, Math.round(own.y + own.h));
      const parts = {
        top: { x: b.x, y: b.y, width: b.width, height: T - b.y },
        bottom: { x: b.x, y: B, width: b.width, height: b.y + b.height - B },
        left: { x: b.x, y: T, width: L - b.x, height: B - T },
        right: { x: R, y: T, width: b.x + b.width - R, height: B - T },
      };
      // All four are always there (one with nothing to cover is just hidden), so none is torn down and rebuilt,
      // which used to blink, as the window moves near a screen edge.
      for (const [k, r] of Object.entries(parts)) out.set(`${d.id}:${k}`, { rect: r, kind: 'around', d, empty: !(r.width > 0 && r.height > 0) });
    }
    return out;
  }
  function syncFocusBlur(list = plug?.lastList || []) {
    const v = on() ? list.find((x) => x.focusOn && x.running) : null;
    const want = v ? focusPieces(v) : new Map();
    if (focusApp !== (v?.id || null)) focusApp = v?.id || null;
    for (const [key, b] of focusBlurs) {
      if (want.has(key)) continue;
      focusBlurs.delete(key);
      if (!b.win.isDestroyed()) pane.fadeWindow(b.win, b.win.getOpacity(), 0, 240, () => { if (!b.win.isDestroyed()) b.win.destroy(); });
    }
    for (const [key, { rect: r0, kind, empty }] of want) {
      const rect = empty ? { x: r0.x, y: r0.y, width: Math.max(1, r0.width), height: Math.max(1, r0.height) } : r0;
      const have = focusBlurs.get(key);
      if (have && !have.win.isDestroyed()) {
        const cur = have.win.getBounds();
        have.rect = rect;
        if (cur.x !== rect.x || cur.y !== rect.y || cur.width !== rect.width || cur.height !== rect.height) have.win.setBounds(rect);
        if (empty && have.win.isVisible()) have.win.hide();
        // macOS can order a panel out (a Space change, Pane going to the background): put it back.
        if (!empty && !have.win.isVisible() && have.ready) { have.win.setOpacity(1); have.win.showInactive(); pane.joinSpaces(have.win); }
        continue;
      }
      const w = new BrowserWindow({
        // Windows can't blur what's behind a window that's this shape, so there the page dims it instead.
        ...rect, frame: false, transparent: true, backgroundColor: '#00000000', ...(WIN ? {} : { vibrancy: 'fullscreen-ui', visualEffectState: 'active' }),
        hasShadow: false, roundedCorners: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
        focusable: false, skipTaskbar: true, enableLargerThanScreen: true, ...pane.PANEL, alwaysOnTop: true, show: false,
        webPreferences: { preload: pane.preload, backgroundThrottling: false },
      });
      // It takes clicks, so one on the blur can't wander off into a window hidden behind it: the focused app just
      // comes back to the front. The menu bar and the Dock still switch apps.
      pane.asBackground(w);
      w.setAlwaysOnTop(true, 'floating', 0); // over other apps' windows, under the menu bar, the Dock and the pod
      w.webContents.ipc.on('blur:click', () => {
        const cur = plug?.plugins.get(focusApp);
        if (cur) bringBack(plug.match(cur) || cur);
      });
      w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      w.loadURL(pane.page('blur.html', { name: v.name, kind: kind === 'cover' ? 'cover' : 'around' }));
      const entry = { win: w, kind, rect, ready: false };
      w.once('ready-to-show', () => {
        if (w.isDestroyed() || focusBlurs.get(key) !== entry) return;
        entry.ready = true;
        w.setBounds(entry.rect);
        if (empty) return; // nothing to cover yet: it's shown once it has
        w.setOpacity(0); w.showInactive(); pane.fadeWindow(w, 0, 1, 380);
        if (WIN) podUp();
      });
      focusBlurs.set(key, entry);
    }
    // The focused app's pod stays on top of the blur.
    if (v && !WIN) { const b = badges.get(v.id); if (b && !b.win.isDestroyed()) b.win.setAlwaysOnTop(true, 'status', 1); }
  }
  // Windows has one layer for everything that stays on top, and the last one shown is over the rest.
  function podUp() {
    const b = badges.get(focusApp);
    if (b?.shown && !b.win.isDestroyed()) b.win.moveTop();
    if (pmenu?.shown && !pmenu.win.isDestroyed()) pmenu.win.moveTop();
  }
  const viewOf = (id) => plug?.lastList.find((v) => v.id === id) || (plug?.plugins.get(id) ? plug.view(plug.plugins.get(id)) : null);

  // ---------- the picker ----------
  function togglePicker() {
    if (picker) endPicker();
    else if (!pluginBlocked()) startPicker();
  }
  async function startPicker() {
    if (picker || !plug) return;
    if (pmenu) closePluginMenu();
    pane.clearScreen(); // Scrawl's and Spin's wheels, and Tweak's pointer
    const pk = { wins: new Map(), windows: [], apps: [], trays: new Map(), hit: null, poll: null, refresh: null, closing: false, key: '' };
    picker = pk;
    for (const id of badges.keys()) hideBadge(id);
    const [wr, ar] = await Promise.all([windowsNow(), plug.openApps()]);
    if (picker !== pk) return;
    if (!wr && !ar) { picker = null; console.warn('Plugin’s helper didn’t answer.'); return; }
    pk.windows = wr || [];
    pk.apps = (ar || []).filter((a) => a.pid !== process.pid && a.bundle !== 'com.pane.app');
    await Promise.all(pk.apps.map(async (a) => { a.icon = await appIconFor(a.path); a.plugged = !!plug.has(a); }));
    if (picker !== pk) return;
    const here = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    for (const d of screen.getAllDisplays()) {
      const w = new BrowserWindow({
        ...d.bounds, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, movable: false,
        minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true,
        enableLargerThanScreen: true, acceptFirstMouse: true, roundedCorners: false, ...pane.PANEL, show: false,
        webPreferences: { preload: pane.preload, backgroundThrottling: false },
      });
      w.displayId = String(d.id);
      w.primary = d.id === here.id;
      pane.asBackground(w);
      w.setAlwaysOnTop(true, pane.LEVEL, 1); // like Tweak's pointer: over Scrawl's layers, under Away's
      w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      w.loadURL(pane.page('pick.html', { primary: w.primary ? '1' : '0' }));
      w.once('ready-to-show', () => { if (picker !== pk || w.isDestroyed()) return; w.setBounds(d.bounds); w.showInactive(); pk.key = ''; });
      pk.wins.set(String(d.id), w);
    }
    pk.poll = setInterval(pickerTick, 16);
    // Windows move and open while you look: the list is read again a few times a second.
    pk.refresh = setInterval(() => refreshPickerWindows(pk), 250);
    pane.menuChanged();
  }
  async function refreshPickerWindows(pk, drop = false) {
    if (pk.reading) return;
    pk.reading = true;
    const r = await windowsNow();
    pk.reading = false;
    if (picker !== pk || !r) return;
    pk.windows = r;
    pk.key = '';
    if (drop) { pk.hit = null; sendPickerHit(); } // swiped: start fresh, so nothing is outlined where it used to be
    pickerTick();
  }
  // Swiping to another Space moves every window: the outline goes at once, and the windows are read again as
  // the swipe lands (and once more after its animation), instead of on the next regular look.
  let spaceWatch = null;
  {
    try {
      spaceWatch = systemPreferences.subscribeWorkspaceNotification('NSWorkspaceActiveSpaceDidChangeNotification', () => {
        const pk = picker;
        if (!pk) return;
        pk.hit = null;
        sendPickerHit();
        refreshPickerWindows(pk, true);
        setTimeout(() => { if (picker === pk) refreshPickerWindows(pk, true); }, 350);
      });
    } catch {}
  }
  const inside = (p, r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
  function pickerTick() {
    const pk = picker;
    if (!pk || pk.closing) return;
    const p = screen.getCursorScreenPoint();
    const key = `${p.x},${p.y}`;
    if (key === pk.key) return;
    pk.key = key;
    let hit = null;
    for (const tiles of pk.trays.values()) {
      const t = tiles.find((x) => inside(p, x));
      if (t) { const a = pk.apps.find((x) => x.pid === t.pid); if (a) hit = { kind: 'tray', app: a, rect: t }; break; }
    }
    if (!hit) {
      for (const w of pk.windows) {
        if (!inside(p, w)) continue;
        const a = pk.apps.find((x) => isOf(x, w));
        if (a) hit = { kind: 'window', app: a, rect: { x: w.x, y: w.y, w: w.w, h: w.h } };
        break; // the window in front is the one you mean, even if it isn't an app Pane can plug into
      }
    }
    const same = hit && pk.hit && hit.kind === pk.hit.kind && hit.app.pid === pk.hit.app.pid && hit.rect.x === pk.hit.rect.x && hit.rect.y === pk.hit.rect.y && hit.rect.w === pk.hit.rect.w && hit.rect.h === pk.hit.rect.h;
    if (same || (!hit && !pk.hit)) return;
    pk.hit = hit;
    sendPickerHit();
  }
  function sendPickerHit() {
    const pk = picker;
    if (!pk) return;
    const h = pk.hit;
    for (const w of pk.wins.values()) {
      if (w.isDestroyed()) continue;
      const b = w.getBounds();
      const r = h?.rect;
      const meets = r && r.x < b.x + b.width && r.x + r.w > b.x && r.y < b.y + b.height && r.y + r.h > b.y;
      if (!meets) { w.webContents.send('pick:hit', null); continue; }
      const flat = h.kind === 'window' && Math.abs(r.x - b.x) < 2 && Math.abs(r.y - b.y) < 2 && Math.abs(r.w - b.width) < 2 && Math.abs(r.h - b.height) < 2;
      w.webContents.send('pick:hit', {
        kind: h.kind, pid: h.app.pid, x: r.x - b.x, y: r.y - b.y, w: r.w, h: r.h, flat,
        name: h.app.name, icon: h.app.icon, plugged: !!plug.has(h.app),
      });
    }
  }
  function endPicker(opts = {}) {
    const pk = picker;
    if (!pk || pk.closing) return;
    pk.closing = true;
    picker = null;
    clearInterval(pk.poll);
    clearInterval(pk.refresh);
    for (const w of pk.wins.values()) {
      if (w.isDestroyed()) continue;
      const b = w.getBounds();
      const to = opts.to && opts.to.x < b.x + b.width && opts.to.x + opts.to.w > b.x && opts.to.y < b.y + b.height && opts.to.y + opts.to.h > b.y
        ? { x: opts.to.x - b.x, y: opts.to.y - b.y, w: opts.to.w, h: opts.to.h } : null;
      w.webContents.send('pick:leave', { to });
      setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, opts.to ? 720 : 280);
    }
    pane.menuChanged();
    ensureBadgeLoop();
  }
  function pickerClick(button) {
    const pk = picker;
    if (!pk) return;
    if (button !== 1) { endPicker(); return; } // a right-click puts it away
    const h = pk.hit;
    if (!h) { endPicker(); return; } // so does a click on nothing
    const had = plug.has(h.app);
    const p = had || plug.add({ bundle: h.app.bundle || null, name: h.app.name, path: h.app.path || null });
    // The ring draws itself into the window's bottom-right corner, where the badge lands.
    const r = h.rect;
    const to = h.kind === 'window' ? { x: r.x + r.w - 150, y: r.y + r.h - 46, w: 138, h: 34 } : { x: r.x, y: r.y, w: r.w, h: r.h };
    endPicker({ to });
    const b = badges.get(p.id);
    if (b) b.first = !had;
    // Already plugged in, or picked from the tray (its window may not be on screen to carry a badge): open the menu.
    if (had || h.kind === 'tray') setTimeout(() => openPluginMenu(p.id, h.kind === 'tray' ? { x: r.x + r.w / 2, y: r.y } : null), had ? 260 : 420);
  }
  pane.ipc.handle('pick:init', (e) => {
    const w = picker && [...picker.wins.values()].find((x) => !x.isDestroyed() && x.webContents === e.sender);
    if (!w) return { apps: [] };
    // The page is listening now: show it what's under the pointer (it may have been worked out before it loaded).
    const pk = picker;
    setTimeout(() => { if (picker === pk) { pk.key = ''; if (pk.hit) sendPickerHit(); else pickerTick(); } }, 60);
    return { apps: w.primary ? picker.apps.map(({ pid, name, icon, plugged }) => ({ pid, name, icon, plugged })) : [] };
  });
  pane.ipc.on('pick:tray', (e, tiles) => {
    if (!picker || !Array.isArray(tiles)) return;
    const w = [...picker.wins.values()].find((x) => !x.isDestroyed() && x.webContents === e.sender);
    if (!w) return;
    const b = w.getBounds();
    picker.trays.set(w.displayId, tiles.filter((t) => [t.pid, t.x, t.y, t.w, t.h].every(Number.isFinite)).map((t) => ({ pid: t.pid, x: t.x + b.x, y: t.y + b.y, w: t.w, h: t.h })));
    picker.key = '';
  });

  // ---------- badges ----------
  // Each plugged-in app that's open gets a badge on its front window's bottom-right corner, while that corner
  // is showing (not under another window) and the window is on the Space you're on. The windows are read a
  // few times a second, so the badge follows the window as it moves.
  let badgeTimer = null, badgeBusy = false;
  function ensureBadgeLoop() {
    const need = !!plug && on() && plug.lastList.some((v) => v.running);
    if (need && !badgeTimer) badgeTimer = setInterval(badgeTick, 150);
    if (!need && badgeTimer) { clearInterval(badgeTimer); badgeTimer = null; }
    if (!need) for (const id of badges.keys()) hideBadge(id);
    for (const id of [...badges.keys()]) if (!plug?.plugins.has(id)) dropBadge(id, false);
  }
  async function badgeTick() {
    if (badgeBusy || !plug) return;
    badgeBusy = true;
    try {
      const wins = await windowsNow();
      if (wins) { lastWins = wins; for (const v of plug.lastList) placeBadge(v, wins); if (focusApp || focusBlurs.size) syncFocusBlur(); }
    } catch {}
    badgeBusy = false;
  }
  function placeBadge(v, wins) {
    if (!v.running || picker || !on() || (pane.settings().badge === 'front' && !v.front)) { hideBadge(v.id); return; }
    // Its front window that's a real window: some apps float thin strips of their own (Chrome's toolbar in full
    // screen is one), which the pod shouldn't sit on. Any window will do if that's all there is.
    const whole = wins.find((w) => isOf(v, w) && w.w >= 160 && w.h >= 200) || wins.find((w) => isOf(v, w) && w.w >= 160 && w.h >= 100);
    if (!whole) { hideBadge(v.id); return; }
    // The part of it you can see: a window that runs behind the Dock (or the menu bar) has its corner hidden
    // there, so the pod takes the corner of what's left. In full screen that's the window's own corner.
    const wa = screen.getDisplayNearestPoint({ x: Math.round(whole.x + whole.w / 2), y: Math.round(whole.y + whole.h / 2) }).workArea;
    const vx = Math.max(whole.x, wa.x), vy = Math.max(whole.y, wa.y);
    const vr = Math.min(whole.x + whole.w, wa.x + wa.width), vb = Math.min(whole.y + whole.h, wa.y + wa.height);
    const own = vr - vx >= 120 && vb - vy >= 60 ? { ...whole, x: vx, y: vy, w: vr - vx, h: vb - vy } : whole;
    const b0 = badges.get(v.id);
    if (b0?.dragging) return; // you're moving it: it goes where you put it
    // The pill's spot: the corner you dragged it near (bottom-right, 3pt in, to start), and how far in from it.
    // Its window is the pill, 1pt above it and its 3pt lip below: nothing else.
    const dragged = pane.settings().spots?.[v.id];
    const sp = dragged || { c: 'br', dx: 3, dy: 3 };
    // Where you dragged it is measured on the whole window, so it can sit right down at the screen's bottom (behind
    // where the Dock shows). Its own corner, before you've moved it, stays in the part of the window you can see.
    const base = dragged ? whole : own;
    const pw = b0?.size.w || 100, ph = (b0?.size.h || 28) - 4;
    const dx = Math.min(sp.dx, Math.max(0, base.w - pw)), dy = Math.min(sp.dy, Math.max(0, base.h - ph));
    // Anywhere on the window's screen, including past the window's own edges (you can drag it down to the
    // screen's bottom), but never off the screen. (Windows' taskbar would cover it, so there it stays above that.)
    const scr = screen.getDisplayNearestPoint({ x: Math.round(whole.x + whole.w / 2), y: Math.round(whole.y + whole.h / 2) })[WIN ? 'workArea' : 'bounds'];
    const px = Math.min(Math.max(sp.c.endsWith('r') ? base.x + base.w - dx - pw : base.x + dx, scr.x), scr.x + scr.width - pw);
    const py = Math.min(Math.max(sp.c.startsWith('b') ? base.y + base.h - dy - ph : base.y + dy, scr.y), scr.y + scr.height - ph);
    // Whether its window is covered is checked at the point of the window nearest the pod (the pod may hang past it).
    const cx = Math.round(Math.min(Math.max(px + pw / 2, whole.x + 2), whole.x + whole.w - 2));
    const cy = Math.round(Math.min(Math.max(py + ph / 2, whole.y + 2), whole.y + whole.h - 2));
    const top = wins.find((w) => inside({ x: cx, y: cy }, w));
    if (!top || !isOf(v, top)) { hideBadge(v.id); return; }
    // Mid-swipe between Spaces (or in Mission Control) windows report frames off every screen. macOS would pull
    // the pod back onto a screen somewhere else, so it waits until the window's corner is really on one.
    if (!screen.getAllDisplays().some((d) => inside({ x: cx, y: cy }, { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height }))) { hideBadge(v.id); return; }
    const b = badgeFor(v);
    b.own = whole; // drags are measured against the whole window
    const x = Math.round(px), y = Math.round(py - 1);
    if (!b.at || b.at.x !== x || b.at.y !== y || b.at.w !== b.size.w || b.at.h !== b.size.h) {
      b.at = { x, y, w: b.size.w, h: b.size.h };
      b.win.setBounds({ x, y, width: b.size.w, height: b.size.h });
    }
    if (!b.shown && b.ready) {
      b.shown = true;
      clearTimeout(b.hideTimer);
      b.win.showInactive();
      pane.joinSpaces(b.win);
      b.win.webContents.send('badge:show', { first: b.first });
      b.first = false;
    }
  }
  function badgeFor(v) {
    let b = badges.get(v.id);
    if (b && !b.win.isDestroyed()) return b;
    // enableLargerThanScreen: macOS would otherwise keep it clear of screen edges, off the corner.
    const win = pane.panel({ width: 100, height: 28, focusable: false, enableLargerThanScreen: true });
    // Above the Dock (so it can sit at the very bottom of the screen), still under menus and pop-ups.
    win.setAlwaysOnTop(true, 'status');
    b = { win, size: { w: 100, h: 28 }, shown: false, first: !viewOf(v.id)?.seen, ready: false, at: null, hideTimer: null };
    badges.set(v.id, b);
    win.loadURL(pane.page('badge.html'));
    win.webContents.on('did-finish-load', () => { const cur = viewOf(v.id); if (cur) win.webContents.send('badge:data', cur); });
    win.webContents.ipc.on('badge:fit', (_e, s) => {
      if (!s || !(s.w > 20 && s.w < 400 && s.h > 12 && s.h < 120)) return;
      b.size = { w: Math.ceil(s.w), h: Math.ceil(s.h) };
      b.ready = true;
    });
    // Dragged: the window follows the pointer, and where it's dropped is remembered against its app's window.
    win.webContents.ipc.on('badge:drag', (_e, phase, p) => {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      if (phase === 'start') { const wb = win.getBounds(); b.dragging = { x: wb.x, y: wb.y, px: p.x, py: p.y }; if (pmenu?.id === v.id) closePluginMenu(); return; }
      const g = b.dragging;
      if (!g) return;
      if (phase === 'move') { win.setPosition(Math.round(g.x + p.x - g.px), Math.round(g.y + p.y - g.py)); return; }
      b.dragging = null;
      const own = b.own;
      if (!own) return;
      const wb = win.getBounds();
      const pill = { x: wb.x, y: wb.y + 1, w: wb.width, h: wb.height - 4 };
      const mx = pill.x + pill.w / 2, my = pill.y + pill.h / 2;
      const c = `${my > own.y + own.h / 2 ? 'b' : 't'}${mx > own.x + own.w / 2 ? 'r' : 'l'}`;
      const dx = c.endsWith('r') ? own.x + own.w - (pill.x + pill.w) : pill.x - own.x;
      const dy = c.startsWith('b') ? own.y + own.h - (pill.y + pill.h) : pill.y - own.y;
      pane.save({ spots: { ...pane.settings().spots, [v.id]: { c, dx, dy } } });
      b.at = null; // placed again on the next look, snapped inside the window
    });
    // The pod toggles its menu: open, or closed if it's already open.
    win.webContents.ipc.on('badge:click', () => { if (pmenu?.id === v.id) closePluginMenu({ handBack: true }); else openPluginMenu(v.id); });
    return b;
  }
  function hideBadge(id) {
    const b = badges.get(id);
    if (!b || !b.shown || b.win.isDestroyed()) return;
    b.shown = false;
    b.win.webContents.send('badge:hide');
    clearTimeout(b.hideTimer);
    b.hideTimer = setTimeout(() => { if (!b.shown && !b.win.isDestroyed()) b.win.hide(); }, 240);
  }
  // Unplugged: the badge yanks out of its corner and drops away.
  function dropBadge(id, yank) {
    const b = badges.get(id);
    badges.delete(id);
    if (!b || b.win.isDestroyed()) return;
    if (!yank || !b.at) { b.win.destroy(); return; }
    b.win.showInactive();
    b.win.webContents.send('badge:unplug');
    setTimeout(() => { if (!b.win.isDestroyed()) b.win.destroy(); }, 600);
  }

  // ---------- the menu ----------
  const PMENU_W = 352;
  async function openPluginMenu(id, near = null) {
    if (!plug?.plugins.has(id)) return;
    if (pmenu?.id === id) { if (!pmenu.win.isDestroyed()) pmenu.win.showInactive(); return; }
    if (pmenu) closePluginMenu();
    // It grows up out of the pod, just above it, lined up with its right edge, so the pod stays in view and a
    // second click on it closes the menu. With no pod showing, it opens by the pointer (or the spot it was asked from).
    // The anchor is the menu window's bottom-right (its top-right when it opens below); the window is just the card.
    const b = badges.get(id);
    let anchor;
    let below = false;
    if (b?.shown && b.at) {
      anchor = { x: b.at.x + b.at.w, y: b.at.y + 1 - 10 }; // right edges lined up, 10pt clear of the pod
      // A pod dragged up near the top: the menu opens below it instead. Then the anchor is the window's top.
      const waTop = screen.getDisplayNearestPoint({ x: b.at.x, y: b.at.y }).workArea.y;
      if (b.at.y - waTop < 360) { below = true; anchor = { x: anchor.x, y: b.at.y + b.at.h + 10 }; }
    }
    else {
      const p = near || screen.getCursorScreenPoint();
      anchor = { x: Math.round(p.x + PMENU_W / 2), y: Math.round(p.y - 12) };
    }
    const wa = screen.getDisplayNearestPoint({ x: anchor.x - 60, y: anchor.y - 60 }).workArea;
    anchor.x = Math.min(Math.max(anchor.x, wa.x + PMENU_W), wa.x + wa.width);
    if (!below) anchor.y = Math.min(Math.max(anchor.y, wa.y + 260), wa.y + wa.height);
    const H = Math.min(760, wa.height - 8);
    const m = { id, win: null, anchor, below, shown: false, closing: false, wa, netTimer: null };
    pmenu = m;
    plug.watch(id, true);
    if (!plug.plugins.get(id).seen) plug.update(id, { seen: true });
    const w = pane.panel({ x: anchor.x - PMENU_W, y: below ? anchor.y : Math.max(wa.y, anchor.y - H), width: PMENU_W, height: below ? Math.min(H, wa.y + wa.height - anchor.y) : H, focusable: true });
    m.win = w;
    w.loadURL(pane.page('menu.html'));
    w.once('ready-to-show', () => setTimeout(() => showPluginMenu(m), 900)); // in case its first fit never comes
    w.on('closed', () => { if (pmenu === m) { pmenu = null; plug?.watch(id, false); clearInterval(m.netTimer); } });
    m.netTimer = setInterval(async () => {
      if (pmenu !== m || w.isDestroyed()) return;
      w.webContents.send('pmenu:networks', await PluginEngine.networks().catch(() => []));
    }, 5000);
    pane.menuChanged();
  }
  function showPluginMenu(m) {
    if (m.shown || pmenu !== m || !m.win || m.win.isDestroyed()) return;
    m.shown = true;
    m.win.showInactive();
    pane.joinSpaces(m.win);
    m.win.webContents.send('pmenu:shown');
  }
  // `handBack`: you closed it yourself (its ✕, Esc, a click on its pod). If you'd clicked into it, Pane was
  // the app in front, and macOS would hand the front to whichever app came before, not the one you were in
  // (which also ended Focus mode). So the front goes back to the app you were in. Not after a click on another
  // app: that app is where you meant to go.
  function closePluginMenu({ handBack = false } = {}) {
    const m = pmenu;
    if (!m || m.closing) return;
    m.closing = true;
    pmenu = null;
    if (handBack && m.win && !m.win.isDestroyed() && m.win.isFocused()) bringBack(plug?.front);
    clearInterval(m.netTimer);
    plug?.watch(m.id, false);
    pane.menuChanged();
    const w = m.win;
    if (!w || w.isDestroyed()) return;
    const bye = () => { if (!w.isDestroyed()) w.destroy(); };
    if (!m.shown || pane.quitting()) { bye(); return; }
    w.setIgnoreMouseEvents(true);
    w.webContents.ipc.once('pmenu:gone', bye);
    w.webContents.send('pmenu:leave');
    setTimeout(bye, 450);
  }
  // A click anywhere but the menu (or its badge) puts it away, like any pop-up.
  function pluginMenuClickAway() {
    const m = pmenu;
    if (!m?.shown || m.win.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const b = m.win.getBounds();
    if (inside(p, { x: b.x, y: b.y, w: b.width, h: b.height })) return;
    // A click on its own pod: the pod toggles the menu itself (badge:click), so leave it to that.
    const pod = badges.get(m.id);
    if (pod?.shown && pod.at && inside(p, pod.at)) return;
    closePluginMenu();
  }
  const fromPMenu = (e) => pmenu?.win && !pmenu.win.isDestroyed() && e.sender === pmenu.win.webContents;
  pane.ipc.handle('pmenu:init', async (e) => {
    if (!fromPMenu(e)) return null;
    const v = viewOf(pmenu.id);
    return {
      plugin: v, caps: plug.caps(), networks: await PluginEngine.networks().catch(() => []),
      icon: await appIconFor(v?.path), below: !!pmenu.below, maxHeight: Math.min(740, (pmenu.below ? pmenu.wa.y + pmenu.wa.height - pmenu.anchor.y : pmenu.anchor.y - pmenu.wa.y) - 40), // never taller than the room above the pod
    };
  });
  pane.ipc.on('pmenu:fit', (e, size) => {
    if (!fromPMenu(e) || !size || !(size.w > 100 && size.w < 900 && size.h > 60 && size.h < 1600)) return;
    const m = pmenu, wa = m.wa;
    const room = m.below ? wa.y + wa.height - m.anchor.y : m.anchor.y - wa.y;
    const width = Math.ceil(size.w), height = Math.min(Math.ceil(size.h), room);
    const x = Math.round(Math.max(wa.x, Math.min(m.anchor.x - width, wa.x + wa.width - width)));
    const y = Math.round(m.below ? m.anchor.y : Math.max(wa.y, m.anchor.y - height));
    m.win.setBounds({ x, y, width, height });
    if (!m.shown && size.ready) setTimeout(() => showPluginMenu(m), 30);
  });
  // Only the settings a menu has: levels, on/off, memory's action, the route, Focus and Keep running.
  function pluginPatch(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const a of PluginEngine.ASPECTS) if (Number.isInteger(raw[a])) out[a] = raw[a];
    if (typeof raw.on === 'boolean') out.on = raw.on;
    if (raw.arm === true) out.arm = true;
    if (['warn', 'hide'].includes(raw.ramAct)) out.ramAct = raw.ramAct;
    if (raw.route && typeof raw.route === 'object') {
      out.route = {};
      if (raw.route.device === null || PluginEngine.okDevice(raw.route.device)) out.route.device = raw.route.device;
      if (typeof raw.route.fallback === 'boolean') out.route.fallback = raw.route.fallback;
    }
    if (raw.focus && typeof raw.focus === 'object') {
      out.focus = {};
      for (const k of ['on', 'blur', 'quiet', 'awake', 'music']) if (typeof raw.focus[k] === 'boolean') out.focus[k] = raw.focus[k];
    }
    if (raw.keep && typeof raw.keep === 'object') {
      out.keep = {};
      for (const k of ['on', 'screen']) if (typeof raw.keep[k] === 'boolean') out.keep[k] = raw.keep[k];
    }
    return out;
  }
  pane.ipc.handle('pmenu:set', async (e, patch) => {
    if (!fromPMenu(e)) return { ok: false };
    return plug.update(pmenu.id, pluginPatch(patch));
  });
  pane.ipc.handle('pmenu:reopen', async (e, routed) => {
    if (!fromPMenu(e)) return { ok: false };
    return plug.reopen(pmenu.id, !!routed);
  });
  // Reopen for Keep running: on whichever network it's on now.
  pane.ipc.handle('pmenu:reopenKeep', async (e) => (fromPMenu(e) ? plug.reopen(pmenu.id, !!plug.rt.get(pmenu.id)?.routed) : { ok: false }));
  // Wi-Fi: look for networks, and join one (Pane's helper, with CoreWLAN). The password goes to the helper on
  // its stdin, never on a command line where other programs could read it.
  function wifiHelper(args, input) {
    return new Promise((resolve) => {
      let out = '';
      let child;
      try { child = spawn(pane.helperPath(), ['wifi', ...args], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); } catch { resolve(null); return; }
      const timer = setTimeout(() => { try { child.kill(); } catch {} }, 40000);
      child.stdout.on('data', (d) => { out += d; });
      child.on('error', () => { clearTimeout(timer); resolve(null); });
      child.on('close', () => { clearTimeout(timer); try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve(null); } });
      child.stdin.on('error', () => {});
      if (input) child.stdin.write(`${JSON.stringify(input)}\n`);
      child.stdin.end();
    });
  }
  pane.ipc.handle('pmenu:wifiScan', async (e) => {
    if (!fromPMenu(e)) return null;
    const r = await wifiHelper(['scan']);
    return r || { error: 'Couldn’t look for networks.' };
  });
  pane.ipc.handle('pmenu:wifiJoin', async (e, j) => {
    if (!fromPMenu(e) || !j || typeof j.ssid !== 'string' || !j.ssid || j.ssid.length > 64) return { ok: false, message: 'Pick a network first.' };
    const r = await wifiHelper(['join'], { ssid: j.ssid, device: typeof j.device === 'string' && /^[\w{}-]+$/.test(j.device) ? j.device : null, password: typeof j.password === 'string' ? j.password.slice(0, 128) : '' });
    if (r?.ok) {
      setTimeout(async () => { if (pmenu?.win && !pmenu.win.isDestroyed()) pmenu.win.webContents.send('pmenu:networks', await PluginEngine.networks().catch(() => [])); }, 2500);
      return { ok: true, message: `Joined ${j.ssid}.` };
    }
    return { ok: false, message: r?.error || `Couldn’t join ${j.ssid}.` };
  });
  async function unplug(id) {
    const v = viewOf(id);
    if (!v) return { ok: true };
    // Routed through Pane: put it back on your usual network first, or it'd be cut off when the route closes.
    if (v.routed && v.running) {
      const r = await plug.reopen(id, false, { plain: true });
      if (!r.ok) return r;
    }
    if (pmenu?.id === id) closePluginMenu();
    await plug.remove(id);
    setTimeout(() => dropBadge(id, true), 120);
    return { ok: true };
  }
  pane.ipc.handle('pmenu:remove', async (e) => (fromPMenu(e) ? unplug(pmenu.id) : { ok: false }));
  pane.ipc.on('pmenu:close', (e) => { if (fromPMenu(e)) closePluginMenu({ handBack: true }); });
  pane.ipc.on('pmenu:key', (e) => { if (fromPMenu(e)) pane.System.comeForward(pmenu.win); });
  pane.ipc.on('pmenu:perm', (e, kind) => {
    if (!fromPMenu(e)) return;
    if (WIN) { if (kind === 'location') shell.openExternal('ms-settings:privacy-location'); return; }
    if (kind === 'location') shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices');
    if (kind === 'audio') shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture');
  });
  pane.ipc.on('pmenu:debug', (e) => {
    if (!fromPMenu(e) || !pane.canDebug()) return;
    const v = viewOf(pmenu.id);
    const b = pmenu.win.getBounds();
    closePluginMenu();
    if (v) pane.openDebug({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + 20) }, { pid: v.pid, bundle: WIN ? v.path : v.bundle, name: v.name, path: v.path }); // Debug knows an app on Windows by its file
  });
  // From Debug: open an app's plugin, or plug it in.
  function fromDebug(kind, a, near) {
    if (!plug || !on() || !a || typeof a.name !== 'string') return { ok: false };
    const app0 = { bundle: typeof a.bundle === 'string' && PluginEngine.safeId(a.bundle) ? a.bundle : null, name: a.name, path: typeof a.path === 'string' ? a.path : null };
    const p = plug.has(app0) || (kind === 'add' ? plug.add(app0) : null);
    if (!p) return { ok: false };
    openPluginMenu(p.id, near);
    return { ok: true };
  }
  // From the settings page.
  pane.ipc.handle('plugin:list', () => ({ list: plug?.lastList || [], caps: plug?.caps() || null }));
  pane.ipc.handle('plugin:set', (_e, id, patch) => (plug?.plugins.has(id) ? plug.update(id, pluginPatch(patch)) : { ok: false }));
  pane.ipc.handle('plugin:remove', (_e, id) => (plug?.plugins.has(id) ? unplug(id) : { ok: true }));
  pane.ipc.handle('plugin:icon', (_e, p) => (typeof p === 'string' && (WIN ? /\.exe$/i : /\.app$/).test(p) ? appIconFor(p) : null));
  pane.ipc.on('plugin:open', (_e, id) => {
    if (!plug?.plugins.has(id)) return;
    const b = pane.window()?.getBounds();
    openPluginMenu(id, b ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + 120) } : null);
  });
  pane.ipc.on('plugin:try', () => { if (on()) { pane.window()?.hide(); setTimeout(() => { if (!picker && !pluginBlocked()) startPicker(); }, 250); } });
  pane.ipc.on('plugin:perm', (_e, kind) => {
    const panes = WIN ? { notifications: 'ms-settings:notifications', location: 'ms-settings:privacy-location' } : {
      screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
      notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
      location: 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices',
      audio: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture',
    };
    if (panes[kind]) shell.openExternal(panes[kind]);
  });
  function pluginEnabledChanged() {
    if (!plug) return;
    if (!on()) { endPicker(); closePluginMenu(); plug.suspend(true); }
    else if (plug.suspended) { plug.suspend(false); if (!plug.timer) plug.start(); }
    ensureBadgeLoop();
  }

  // ---------- taken out of Pane ----------
  // Apps that go online through Pane would be cut off once it stops passing their traffic on: each one reopens
  // on your usual network first. If one won't (it's asking about unsaved work, say), Plugin stays.
  const routed = () => (plug?.lastList || []).filter((v) => v.routed && v.running);
  async function leave() {
    for (const v of routed()) {
      const r = await plug.reopen(v.id, false, { plain: true });
      if (!r.ok) return { ok: false, message: r.message || `${v.name} didn’t reopen, so Plugin is still here.` };
    }
    return { ok: true };
  }
  function letGo() {
    endPicker();
    closePluginMenu();
    for (const b of focusBlurs.values()) if (!b.win.isDestroyed()) b.win.destroy();
    focusBlurs.clear();
    plug?.releaseAll(); // nothing stays paused, quieted or turned down
  }
  async function stop() {
    gone = true;
    endPicker();
    closePluginMenu();
    if (badgeTimer) { clearInterval(badgeTimer); badgeTimer = null; }
    try { if (spaceWatch != null) systemPreferences.unsubscribeWorkspaceNotification(spaceWatch); } catch {}
    await plug?.suspend(true); // every app gets back what its plugin changed
    letGo();
    for (const id of [...badges.keys()]) dropBadge(id, false);
    appIcons.clear();
    plug = null;
  }

  startPlug();
  return {
    busy: () => !!picker,
    shortcut: togglePicker,
    // Keys and clicks from anywhere on the Mac. True means it was Plugin's, and nothing else should act on it.
    escape() {
      if (picker) { endPicker(); return true; }
      if (pmenu) closePluginMenu({ handBack: true });
      return false;
    },
    click(button) {
      if (picker) { pickerClick(button); return true; }
      if (pmenu) pluginMenuClickAway();
      return false;
    },
    menu: () => [{
      label: 'Plug Into an App…', enabled: on() && !picker, ...(on() && pane.settings().mode === 'shortcut' && !pane.settings().keys.fn ? { accelerator: pane.settings().keys.accelerator, registerAccelerator: false } : {}),
      click: () => setTimeout(() => { if (!pluginBlocked()) startPicker(); }, 200),
    }],
    changed: pluginEnabledChanged,
    debugList: () => (plug && on() ? plug.lastList.map((v) => (WIN ? { ...v, bundle: v.path } : v)) : []),
    fromDebug,
    // What to know before taking it out, if anything.
    note() {
      const r = routed().map((v) => v.name);
      return r.length ? `${r.join(', ')} will reopen on your usual network.` : plug?.plugins.size ? 'Every app goes back to normal. Your plugins are kept for next time.' : '';
    },
    leave,
    stop,
    quit: letGo,
    test: { blurs: () => [...focusBlurs].map(([k, b]) => ({ k, vis: !b.win.isDestroyed() && b.win.isVisible(), op: b.win.isDestroyed() ? 0 : b.win.getOpacity() })), engine: () => plug, hit: (h) => { if (picker) { picker.hit = h; sendPickerHit(); } }, start: startPicker, end: endPicker, picker: () => picker, click: pickerClick, menu: () => pmenu, open: openPluginMenu, close: closePluginMenu, badges },
  };
}

module.exports = { defaults, clean, start };
