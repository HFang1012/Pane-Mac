const { app, BrowserWindow, Menu, ipcMain, screen, systemPreferences, shell, globalShortcut, desktopCapturer, clipboard, ClipboardItem, nativeImage, dialog, powerMonitor, powerSaveBlocker, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { uIOhook, UiohookKey } = require('uiohook-napi');
const Platform = require('./platform.js'); // Mac or Windows: key names, symbols and words
const System = require('./system.js'); // what's asked differently on each: the app in front, the helpers, the chime
const Wheel = require('./wheel.js'); // same geometry the wheel is drawn with, for hit-testing
const Tools = require('./tools.js'); // Pane's tools and Away's moods
const Spin = require('./spin.js'); // Spin's music wheel: same geometry for drawing and hit-testing
const Music = require('./music.js'); // Spin's link to Spotify, Music or the media keys
const Toolbox = require('./toolbox.js'); // tools that aren't in the app: downloaded from GitHub, checked, run and unloaded
const Updater = require('./updater.js'); // checks GitHub for a newer Pane and offers to install it
const InstallCount = require('./install-count.js'); // counts each Mac once, anonymously, the first time Pane opens
const { execFile, spawn } = require('child_process');
const { pathToFileURL, fileURLToPath } = require('url');
const { WIN, helperPath, frontApp, giveFront, comeForward } = System;
const { say } = Platform; // a line of Pane's own text, in the words of the system it's on

// Keep Chromium off the Keychain. It keeps its own "Pane Safe Storage" key there for cookies, and since Pane
// is signed locally each build looks like a stranger to it, so macOS asked for your password at every launch.
// Pane keeps nothing secret in cookies, so a stand-in key is fine.
app.commandLine.appendSwitch('use-mock-keychain');
// A separate settings folder, for running a working copy beside the installed Pane.
if (process.env.PANE_USER_DATA) app.setPath('userData', process.env.PANE_USER_DATA);
if (WIN) {
  app.setAppUserModelId('com.pane.app'); // so the taskbar button, notifications and shortcut are all one app
  // One Pane at a time: opening it again brings up the one that's running (a Mac does this by itself).
  // --quit is how Pane's installer asks that one to close (native/win/Setup.cs).
  if (process.argv.includes('--quit')) { app.requestSingleInstanceLock(); app.exit(0); }
  if (!process.env.PANE_USER_DATA && !app.requestSingleInstanceLock()) app.exit(0);
}
// Showing Windows' wording and keys on a Mac (PANE_AS=win32): the pages go by the browser's name for itself.
if (Platform.isWin && !WIN) app.userAgentFallback = app.userAgentFallback.replace(/\(Macintosh[^)]*\)/, '(Windows NT 10.0; Win64; x64)');

// What Pane's layers and panels are made of. On a Mac, a panel sits over full-screen apps. On Windows, a tool
// window has no taskbar button and isn't in Alt+Tab.
const PANEL = WIN ? { type: 'toolbar', thickFrame: false, roundedCorners: false } : { type: 'panel' };
// Mark one as a background window, not one of Pane's real windows. On a Mac, a window on every Space (full-screen
// apps included) makes macOS treat Pane as present wherever you swipe: with Pane in front, swiping into a
// full-screen app bounced you straight back to Pane's window. Windows takes a window the size of the screen for
// a full-screen game, and holds back notifications and the taskbar for it.
function asBackground(w) {
  if (!WIN) w.setHiddenInMissionControl(true);
  else System.ask('polite', { hwnd: Number(w.getNativeWindowHandle().readBigUInt64LE()) });
}

// ---------- keys, by name ----------
const keyName = {};
for (const [k, v] of Object.entries(UiohookKey)) if (!(v in keyName)) keyName[v] = k;
const FN = 0x0E63; // the fn key, which only Pane's own build of the hook tells (scripts/uiohook.js)
keyName[FN] = 'Fn';
// A modifier counts only on the side it was pressed: left ⌥ and right ⌥ are different keys.
function keyInfo(code) {
  const n = keyName[code] || `Key ${code}`;
  const base = n.replace(/Right$/, '');
  const mod = Platform.MODIFIERS[base];
  if (code === FN) return { codes: [code], symbol: mod[0], name: mod[1] };
  if (mod) {
    const side = n.endsWith('Right') ? 'right' : 'left';
    return { codes: [code], symbol: mod[0], name: `${side === 'right' ? 'Right' : 'Left'} ${mod[1]}`, side };
  }
  const nice = n === 'CapsLock' ? 'Caps Lock' : n;
  return { codes: [code], symbol: Platform.SYMBOLS[n] || (n.length <= 3 ? n : n[0]), name: nice };
}

// ---------- persistence ----------
// Ring tools. Undo and redo are half-size and start out side by side, so together they fill one slot.
// Letting go in the middle of the wheel cancels.
const TOOL_IDS = ['pencil', 'eraser', 'clear', 'undo', 'redo', 'toggle'];
const DEFAULTS = {
  hotkey: keyInfo(UiohookKey.Alt),
  // Every tool opens one of three ways (WAYS). For a wheel: 'hold' keeps it up while the key is held, and letting go
  // picks. 'shortcut' opens it to stay, and a click picks. 'double' does either: tap twice and it stays, or keep
  // holding the second tap.
  wheelMode: 'hold',
  wheelKeys: Platform.shortcut('R'),
  // Held while a tool is in hand, it puts the pen down without clicking.
  drawKey: keyInfo(UiohookKey.Ctrl),
  tools: TOOL_IDS.map((id) => ({ id, on: true })),
  pencilColor: '#E5484D',
  pencilSize: 4,
  eraserSize: 28,
  wheelSize: 76,
  openAtLogin: false,
  // Which tools are in Pane (the More page). The ones that come with it are in unless they're in `removed`;
  // the ones you download are in when they're in `added`.
  removed: [],
  added: null, // null until this Mac has been asked which it already used (see startTools)
  enabled: true, // the on/off button: off means Scrawl ignores its keys and hides drawings (kept, not deleted)
  page: 'scrawl', // which tool the settings window shows
  away: {
    // A shortcut, not a held key: it toggles the Away screen. ⌃⌘A stays clear of Scrawl's ⌥ and of most apps.
    // Or double-tap a key (right ⇧ to start) instead.
    mode: 'shortcut',
    keys: Platform.shortcut('A'),
    key: keyInfo(UiohookKey.ShiftRight),
    message: Tools.DEFAULT_MESSAGE,
    mood: 'dusk', // colors the glow and the icon (Tools.MOODS)
    icon: 'cup', // Tools.AWAY_ICONS
    showTime: true, // "Away for 12 min"
    hidePointer: true,
    enabled: true,
  },
  spin: {
    // Held like Scrawl's wheel key. The right ⌘ alone, so it stays clear of ⌘-shortcuts made with the left one.
    // On Windows the right Ctrl: most PC keyboards have it, and few have a right Windows key.
    key: keyInfo(Platform.isWin ? UiohookKey.CtrlRight : UiohookKey.MetaRight),
    mode: 'hold',
    keys: Platform.shortcut('Y'),
    app: 'spotify', // 'spotify' | 'music' | 'other' (any player, through the media keys)
    count: 5, // songs shown each way
    size: 76, // the music wheel's own size, apart from Scrawl's (one of WHEEL_SIZES)
    // The music wheel's slices, top first and clockwise. Off ones keep their place for when they come back.
    wheel: [{ id: 'play', on: true }, { id: 'next', on: true }, { id: 'volume', on: true }, { id: 'prev', on: true }, { id: 'lists', on: true }],
    enabled: true,
  },
  jot: {
    // Double-tap a key (left ⌃ to start) or press a shortcut, and a note opens at the pointer.
    mode: 'double',
    key: keyInfo(UiohookKey.Ctrl),
    keys: Platform.shortcut('J'),
    snooze: 10, // minutes
    last: 15, // the timer the last note was sent with: the next one starts there
    sound: true,
    enabled: true,
  },
  tweak: {
    // Double-tap right ⌥ and the pointer picks out files on the desktop, in Finder and in Open/Save dialogs. Click one to edit it.
    // Or press a shortcut instead.
    mode: 'double',
    key: keyInfo(UiohookKey.AltRight),
    keys: Platform.shortcut(Platform.isWin ? 'W' : 'E'), // Windows keeps E
    copy: false, // save as a copy, keeping the original, unless you say otherwise in the editor
    trash: true, // the version you replaced goes to the Trash instead of being gone for good
    enabled: true,
  },
  debug: {
    // Press a shortcut (⌃⌘B to start), or double-tap or hold a key, and Debug's panel opens over everything.
    mode: 'shortcut',
    modeV: 2, // settings from before Debug started on its shortcut get moved over to it once
    key: keyInfo(UiohookKey.Shift),
    keys: Platform.shortcut('B'),
    size: 'medium', // 'small' | 'medium' | 'large' (DEBUG_ZOOM)
    refresh: 2, // seconds between looks (DEBUG_REFRESH)
    start: 'app', // opens on the app you're in, or on the whole Mac: 'app' | 'mac'
    place: 'pointer', // 'pointer' (by the pointer) | 'corner' (top right) | 'last' (where you left it)
    placeV: 2, // settings from before Debug opened by the pointer get moved over to it once
    at: null, // { x, y }: where it was last dragged
    confirm: true, // ask before quitting an app
    enabled: true,
  },
};
const WAYS = ['shortcut', 'double', 'hold']; // how a tool opens
const DEBUG_ZOOM = { small: 0.88, medium: 1, large: 1.15 };
const DEBUG_REFRESH = [1, 2, 5];
const SPIN_COUNTS = [3, 4, 5, 6];
const WHEEL_SIZES = [60, 76, 96]; // small, medium, large (outer radius, px)
// Every slice once, in the saved order (new ones go on the end), and at least one on.
function cleanSpinWheel(list) {
  const known = (Array.isArray(list) ? list : []).filter((x, i, a) => Spin.ALL_SLICES.includes(x?.id) && a.findIndex((y) => y?.id === x.id) === i)
    .map((x) => ({ id: x.id, on: x.on !== false }));
  const out = [...known, ...DEFAULTS.spin.wheel.filter((d) => !known.some((x) => x.id === d.id))];
  if (!out.some((x) => x.on)) out[0].on = true;
  return out;
}
const spinLayout = () => settings.spin.wheel.filter((x) => x.on).map((x) => x.id);

const file = (name) => path.join(app.getPath('userData'), name);

// Scrawl used to be the whole app. Its settings and drawings move into Pane the first time Pane opens.
function migrateFromScrawl() {
  const old = path.join(app.getPath('appData'), 'Scrawl');
  if (fs.existsSync(file('settings.json')) || !fs.existsSync(path.join(old, 'settings.json'))) return;
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  for (const name of ['settings.json', 'drawings.json']) {
    try { fs.copyFileSync(path.join(old, name), file(name)); } catch {}
  }
}
function readJSON(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; }
}
function writeJSON(name, data) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(file(name), JSON.stringify(data));
}

let settings;
let drawings; // { [displayId]: stroke[] }
let saveTimer = null;
function saveDrawingsSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJSON('drawings.json', drawings), 400);
}

// ---------- runtime state ----------
let activeTool = null; // 'pencil' | 'eraser' | 'picker' (taking a color from the screen) | null
let visible = true;
let holding = false;
let binding = false; // false, or which key is being chosen: 'hotkey' | 'drawKey'
let pen = null; // { displayId, by: 'key' | 'mouse' } while the draw key or the mouse button holds the pen down
let quitting = false;
const menu = { open: false, x: 0, y: 0, displayId: null, hover: -1, items: [], sticky: false, at: 0 };
// Spin's wheel. offUp / offBack scroll the coming and past songs; vol0 is the volume it opened at.
const spin = { open: false, x: 0, y: 0, displayId: null, hover: -1, offUp: 0, offBack: 0, offPl: 0, offPl0: 0, pl: null, vol0: null, vol: null, scroll: null, sticky: false, at: 0 };
// A wheel that stays open with no key held (from a shortcut or a quick double-tap): a click picks from it.
const stuck = () => (menu.open && menu.sticky) || (spin.open && spin.sticky);
const overlays = new Map(); // displayId -> BrowserWindow
let settingsWin = null;

const publicState = () => ({ activeTool, visible, settings });
function sendOverlays(channel, payload) {
  for (const w of overlays.values()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
}
function broadcast() {
  // Show any layer first, then send the new state, so fade-ins play on a window that's on screen.
  syncOverlays();
  sendOverlays('state', publicState());
  ensurePoll();
}

// ---------- overlay windows (one per display) ----------
// Above full-screen apps (and the menu bar) while in use; the layer is hidden the rest of the time.
const OVERLAY_LEVEL = 'screen-saver';

// Rebuild the layers only when screens really change (added, removed, moved, resized, rescaled).
// Switching Spaces or into a full-screen app changes each screen's *work area* (the menu bar and Dock
// hide), and rebuilding then used to tear the layers down mid-use.
const displaysKey = () => screen.getAllDisplays()
  .map((d) => `${d.id}:${d.bounds.x},${d.bounds.y},${d.bounds.width}x${d.bounds.height}@${d.scaleFactor}`)
  .sort().join('|');
let builtFor = '';
function refreshOverlays() {
  if (displaysKey() !== builtFor) createOverlays();
}

// Make sure a layer covers its whole screen, sits above full-screen apps, and joins every Space.
// Done each time it appears, because macOS can move or re-level a hidden panel.
function pinOverlay(w) {
  const d = screen.getAllDisplays().find((x) => String(x.id) === w.displayId);
  if (d) {
    const b = w.getBounds();
    if (b.x !== d.bounds.x || b.y !== d.bounds.y || b.width !== d.bounds.width || b.height !== d.bounds.height) w.setBounds(d.bounds);
  }
  w.setAlwaysOnTop(true, OVERLAY_LEVEL);
  joinSpaces(w);
}

// Every layer joins every Space, so drawings follow you around.
// Layers are panels, which can sit over full-screen apps on their own. So skipTransformProcessType, always:
// Electron's full-screen trick briefly turns Pane into a background app and back, and that flip used to
// drop Pane's settings window on top of whatever full-screen app you were in, instead of on a desktop.
function joinSpaces(w) {
  if (!w.isDestroyed()) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
}

// A screen point in a layer's own coordinates, from the window's real frame (not the display's),
// so the wheel and pen land under the cursor even if macOS nudged the window.
function toLocal(id, p) {
  const w = overlays.get(id);
  const b = w && !w.isDestroyed()
    ? w.getBounds()
    : (screen.getAllDisplays().find((d) => String(d.id) === id)?.bounds ?? { x: 0, y: 0 });
  return { x: p.x - b.x, y: p.y - b.y };
}

function createOverlays() {
  builtFor = displaysKey();
  for (const w of overlays.values()) if (!w.isDestroyed()) w.destroy();
  overlays.clear();
  if (!hasTool('scrawl') && !hasTool('spin')) return; // nothing draws on them
  for (const d of screen.getAllDisplays()) {
    const w = new BrowserWindow({
      ...d.bounds,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      acceptFirstMouse: true,
      ...PANEL,
      show: false,
      opacity: 0, // nothing to show yet (see showLayer)
      // The layer stays hidden most of the time; keep its page awake so the wheel appears instantly.
      webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
    });
    w.displayId = String(d.id);
    w.setIgnoreMouseEvents(true); // from the very start: an idle layer must never catch a click
    // Chromium still hands the layer every pointer move on its screen, even with clicks ignored, and each
    // one woke its page. Only a tool in hand or an open wheel needs them, so an idle layer's page never sees them.
    w.webContents.on('before-mouse-event', (event, m) => {
      if (m.type === 'mouseMove' && !activeTool && !menu.open && !spin.open) event.preventDefault();
    });
    asBackground(w);
    w.setAlwaysOnTop(true, OVERLAY_LEVEL);
    joinSpaces(w);
    w.loadFile(path.join(__dirname, 'overlay.html'), { query: { id: String(d.id) } });
    w.once('ready-to-show', () => { pinOverlay(w); w.ready = true; syncOverlays(); });
    overlays.set(String(d.id), w);
  }
}

// While Scrawl is on, each display's drawing layer stays on screen all the time: fully transparent and
// letting every click through when idle, so you can't see or touch it. It must never be hidden, because
// macOS drops a hidden window's "join every Space" setting and brings it back on Scrawl's own Space,
// not the one you're on. Turning Scrawl off is the only time the layers leave the screen.
function overlayNeeded() {
  return settings.enabled || settings.spin.enabled; // Spin's wheel opens on the same layers
}
// A layer with nothing on it is also made fully see-through. Letting clicks pass isn't enough: the layer is
// still the top window at every point of the screen, and an AI agent looks up whose window that is before it
// clicks. It found Pane everywhere, and refused to click at all. A window at zero opacity is left out.
const LAYER_LINGER = 1200; // longer than any wheel or drawing takes to leave the screen
function layerInUse(w) {
  return !!activeTool || menu.open || spin.open || Date.now() < (w.noteUntil || 0) ||
    (settings.enabled && visible && !!drawings[w.displayId]?.length);
}
function showLayer(w) {
  if (layerInUse(w)) {
    clearTimeout(w.clearTimer);
    w.clearTimer = null;
    if (w.getOpacity() !== 1) w.setOpacity(1);
  } else if (!w.clearTimer && w.getOpacity() !== 0) {
    w.clearTimer = setTimeout(() => {
      w.clearTimer = null;
      if (w.isDestroyed()) return;
      if (layerInUse(w)) showLayer(w); else w.setOpacity(0);
    }, Math.max(LAYER_LINGER, (w.noteUntil || 0) - Date.now()));
  }
}
function syncOverlays() {
  for (const [, w] of overlays) {
    if (w.isDestroyed() || !w.ready) continue;
    showLayer(w);
    // Clicks pass straight through unless a pencil or eraser is in hand, or a wheel is waiting for one. On picking one up, let go and
    // take hold again, so macOS really hands the clicks to the layer rather than to the app beneath.
    const catching = !!activeTool || stuck();
    if (catching && !w.catching) w.setIgnoreMouseEvents(true);
    w.setIgnoreMouseEvents(!catching);
    w.catching = catching;
    if (overlayNeeded()) {
      clearTimeout(w.hideTimer);
      w.hideTimer = null;
      if (!w.isVisible()) {
        pinOverlay(w);
        w.showInactive();
        joinSpaces(w);
      }
    } else if (w.isVisible() && !w.hideTimer) {
      // Turned off: let the drawings fade out first, then take the layer away.
      w.hideTimer = setTimeout(() => {
        w.hideTimer = null;
        if (!w.isDestroyed() && !overlayNeeded()) w.hide();
      }, 720);
    }
  }
}

// ---------- cursor polling (only while the wheel is open or a tool is held) ----------
let poll = null;
let lastCursorKey = '';
function ensurePoll() {
  const need = menu.open || spin.open || !!activeTool;
  if (need && !poll) poll = setInterval(tick, 8);
  if (!need && poll) {
    clearInterval(poll); poll = null; lastCursorKey = '';
    sendOverlays('cursor', null);
  }
}
// -1 is the middle (cancel), n a slice, Wheel.COLOR_HOVER + i the pencil in Wheel.COLORS[i].
function hoverIndex(dx, dy) {
  // One that stays open is picked with a click, so a click well clear of it means never mind.
  if (menu.sticky && Math.hypot(dx, dy) > settings.wheelSize + 76) return -1;
  return Wheel.hitTest(settings.wheelSize, menu.items, dx, dy, settings.pencilColor);
}
function tick() {
  const p = screen.getCursorScreenPoint();
  if (menu.open) {
    const h = hoverIndex(p.x - menu.x, p.y - menu.y);
    if (h !== menu.hover) {
      menu.hover = h;
      overlays.get(menu.displayId)?.webContents.send('menu:hover', h);
    }
  }
  if (spin.open) {
    const h = spinHit(p);
    if (h !== spin.hover) spinHover(h);
  }
  const d = screen.getDisplayNearestPoint(p);
  if (pen && pen.displayId !== String(d.id)) penUp(); // a stroke can't cross between screens
  const key = `${d.id}:${p.x}:${p.y}`;
  if (key === lastCursorKey) return;
  lastCursorKey = key;
  for (const [id, w] of overlays) {
    if (w.isDestroyed()) continue;
    w.webContents.send('cursor', id === String(d.id) ? toLocal(id, p) : null);
  }
}

// ---------- wheel ----------
function openMenu(sticky = false) {
  penUp();
  const items = settings.tools.filter((t) => t.on).map((t) => t.id);
  const p = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(p);
  Object.assign(menu, { open: true, x: p.x, y: p.y, displayId: String(d.id), hover: -1, items, sticky, at: Date.now() });
  syncOverlays(); // make sure the layer is up,
  const layer = overlays.get(menu.displayId);
  if (layer && !layer.isDestroyed()) pinOverlay(layer); // covering this screen, then measure the cursor on it
  overlays.get(menu.displayId)?.webContents.send('menu:open', { ...toLocal(menu.displayId, p), items, ...publicState() });
  ensurePoll();
}
function closeMenu(pick) {
  if (!menu.open) return;
  // Read the cursor at the moment of release so a quick flick still lands on the right slice.
  const p = screen.getCursorScreenPoint();
  const hover = hoverIndex(p.x - menu.x, p.y - menu.y);
  let choice = null; // letting go in the middle cancels
  if (pick && hover === Wheel.PICK_HOVER) choice = 'picker';
  else if (pick && hover >= Wheel.COLOR_HOVER) choice = { tool: 'pencil', color: Wheel.COLORS[hover - Wheel.COLOR_HOVER].hex };
  else if (pick && hover >= 0) choice = menu.items[hover];
  overlays.get(menu.displayId)?.webContents.send('menu:close', choice);
  menu.open = false;
  if (choice) applyTool(choice);
  else syncOverlays();
  ensurePoll();
}
function applyTool(id) {
  penUp();
  // A color from the ring beside the pencil: switch to it and pick up the pencil (never puts it down).
  if (id && typeof id === 'object') {
    settings = { ...settings, pencilColor: id.color };
    writeJSON('settings.json', settings);
    activeTool = 'pencil';
    visible = true;
    broadcast();
    settingsWin?.webContents.send('settings:changed', settings);
    return;
  }
  if (id === 'picker') {
    // Choosing the picker again while it's out puts it away, back to what you held before.
    if (activeTool === 'picker') { pickToken++; activeTool = pickFrom; broadcast(); }
    else startPick();
    return;
  }
  if (id === 'pencil' || id === 'eraser') {
    // Picking the tool you're already holding puts it down.
    activeTool = activeTool === id ? null : id;
    if (activeTool) visible = true;
  } else if (id === 'toggle') {
    activeTool = null;
    visible = !visible;
  } else if (id === 'clear') {
    activeTool = null;
    visible = true;
    if (Object.values(drawings).some((list) => list.length)) record({ type: 'clear', snapshot: drawings });
    drawings = {};
    writeJSON('drawings.json', drawings);
    sendOverlays('strokes:clear');
  } else if (id === 'undo' || id === 'redo') {
    // Keeps whatever tool you're holding, so you can undo and carry on drawing.
    step(id);
    return;
  }
  broadcast();
}

// ---------- color picker ----------
// Takes one color from the screen, then hands you the pencil in it. The screen is photographed once
// (after the wheel has shrunk away, so it isn't in the picture) and each layer samples its own photo,
// so the loupe beside the cursor is never in what it shows. Needs Screen Recording access.
let pickFrom = null; // the tool held before the picker, for putting it away again
let pickToken = 0; // a newer pick (or putting the picker away) cancels a photo still being taken
async function startPick() {
  pickFrom = activeTool;
  activeTool = 'picker'; // the layers catch clicks from now on, so nothing lands in the app beneath
  broadcast();
  const token = ++pickToken;
  const live = () => token === pickToken && activeTool === 'picker';
  await new Promise((r) => setTimeout(r, 260)); // the wheel's closing animation
  if (!live()) return;
  let shots = null;
  try { shots = await photographScreens(); } catch (err) { console.warn('Screen photo failed:', err.message); }
  if (!live()) return;
  const access = systemPreferences.getMediaAccessStatus('screen');
  if (access !== 'granted' || !shots?.size) {
    // Without access macOS hands back only the wallpaper, so don't pretend: say what's needed.
    activeTool = pickFrom;
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const layer = overlays.get(String(d.id));
    if (layer) layer.noteUntil = Date.now() + 3600; // the note stays up 3.2 s
    broadcast();
    layer?.webContents.send('pick:denied');
    if (access === 'denied' && !WIN) shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
    return;
  }
  for (const [id, shot] of shots) overlays.get(id)?.webContents.send('pick:image', shot);
}
// One full-resolution photo per screen, as raw BGRA pixels (exact colors, no PNG round trip).
async function photographScreens() {
  const out = new Map();
  const bySize = new Map();
  for (const d of screen.getAllDisplays()) {
    const size = { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) };
    const key = `${size.width}x${size.height}`;
    if (!bySize.has(key)) bySize.set(key, { size, ids: [] });
    bySize.get(key).ids.push(String(d.id));
  }
  for (const { size, ids } of bySize.values()) {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    for (const src of sources) {
      // Some Windows graphics drivers don't say which screen a photo is of. With one screen it can only be that one.
      const of = String(src.display_id || (screen.getAllDisplays().length === 1 ? ids[0] : ''));
      if (!ids.includes(of) || src.thumbnail.isEmpty()) continue;
      const data = src.thumbnail.toBitmap();
      const { width, height } = src.thumbnail.getSize();
      const k = Math.sqrt(data.length / 4 / (width * height)) || 1; // getSize can be in points
      out.set(of, { width: Math.round(width * k), height: Math.round(height * k), data });
    }
  }
  return out;
}
function pickAt() {
  const p = screen.getCursorScreenPoint();
  const id = String(screen.getDisplayNearestPoint(p).id);
  overlays.get(id)?.webContents.send('pick:click', toLocal(id, p));
}
ipcMain.on('pick:color', (_e, hex) => {
  if (activeTool !== 'picker' || !/^#[0-9A-F]{6}$/.test(hex)) return;
  pickToken++;
  settings = { ...settings, pencilColor: hex };
  writeJSON('settings.json', settings);
  activeTool = 'pencil';
  visible = true;
  broadcast();
  settingsWin?.webContents.send('settings:changed', settings);
});

// ---------- undo / redo ----------
// Every pencil or eraser stroke, and Clear all, is one step. Kept in memory for this session.
const history = { undo: [], redo: [] };
function record(action) {
  history.undo.push(action);
  if (history.undo.length > 300) history.undo.shift();
  history.redo = [];
}
function step(dir) {
  const from = dir === 'undo' ? history.undo : history.redo;
  const to = dir === 'undo' ? history.redo : history.undo;
  const action = from.pop();
  if (!action) return;
  to.push(action);
  if (!visible) visible = true; // you should see what you're undoing
  if (action.type === 'stroke') {
    const list = (drawings[action.id] ||= []);
    if (dir === 'undo') {
      const i = list.lastIndexOf(action.stroke);
      if (i >= 0) list.splice(i, 1);
    } else {
      list.push(action.stroke);
    }
    syncOverlays();
    overlays.get(action.id)?.webContents.send(dir === 'undo' ? 'stroke:undo' : 'stroke:redo', action.stroke);
  } else if (action.type === 'clear') {
    if (dir === 'undo') {
      drawings = action.snapshot;
      syncOverlays();
      for (const [id, w] of overlays) w.webContents.send('strokes:restore', drawings[id] || []);
    } else {
      drawings = {};
      sendOverlays('strokes:clear');
    }
  }
  saveDrawingsSoon();
  broadcast();
}
function dropTool() {
  penUp();
  if (!activeTool) return;
  activeTool = null;
  broadcast();
}

// ---------- pen down: the draw key, or the mouse button ----------
// Both come from the global hook, not from the layer's own clicks. A layer that has been on screen a
// long time (across Spaces, full-screen apps, sleep) can stop getting clicks from macOS even though it
// asked for them, and then clicking drew nothing while the draw key still worked. The hook always sees both.
function penDown(by) {
  if (!activeTool || menu.open || pen) return;
  if (activeTool === 'picker') { pickAt(); return; } // a click (or the draw key) takes the color
  const p = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(p);
  pen = { displayId: String(d.id), by };
  overlays.get(pen.displayId)?.webContents.send('pen:down', { ...toLocal(pen.displayId, p), by });
}
// With `by`, only lifts a pen that the same thing put down (letting go of ⌃ doesn't end a mouse stroke).
function penUp(by) {
  if (!pen || (by && pen.by !== by)) return;
  overlays.get(pen.displayId)?.webContents.send('pen:up');
  pen = null;
}
// On Windows, Ctrl is the draw key and also half of Ctrl+Z: the Ctrl that was the start of a shortcut draws nothing.
function penForget() {
  if (pen?.by !== 'key') return;
  overlays.get(pen.displayId)?.webContents.send('pen:cancel');
  pen = null;
}

// ---------- held keys: one key, or several held together ----------
// Each held key (Scrawl's wheel key and draw key, Spin's key) is a combo of one or more keys. Each key
// lists the codes that count for it: both sides of a modifier, or only one side for Spin's. `codes`,
// `symbol` and `name` describe the whole combo.
function combo(keys) {
  const c = { keys, codes: [...new Set(keys.flatMap((k) => k.codes))], symbol: Platform.keys(keys.map((k) => k.symbol)), name: keys.map((k) => k.name).join(' + ') };
  if (keys.length === 1 && keys[0].side) c.side = keys[0].side;
  return c;
}
// Settings saved before combos had a single key's fields at the top, and a modifier then counted on
// both sides. Now every modifier has a side: an old both-sides key becomes its left one.
function asCombo(k) {
  const keys = k?.keys?.length ? k.keys : [{ codes: k.codes, symbol: k.symbol, name: k.name, ...(k.side ? { side: k.side } : {}) }];
  return combo(keys.map((key) => (key.codes.length > 1 && MOD_CODES.has(key.codes[0]) ? keyInfo(key.codes[0]) : key)));
}
const KEY_LABEL = { hotkey: 'wheel key', drawKey: 'draw key', spinKey: 'Spin key', jotKey: 'Jot key', tweakKey: 'Tweak key', awayKey: 'Away key', debugKey: 'Debug key', grabKey: 'Grab key', mouseKey: 'Pointer key', pluginKey: 'Plugin key', pulseKey: 'Pulse key', cueKey: 'Cue key', hideKey: 'Hide key' };
// Every held key Pane listens for, by name. Spin's, Jot's, Tweak's and Away's live inside their own settings.
const OWN_KEY = { spinKey: 'spin', jotKey: 'jot', tweakKey: 'tweak', awayKey: 'away', debugKey: 'debug', grabKey: 'grab', mouseKey: 'mouse', pluginKey: 'plugin', pulseKey: 'pulse', cueKey: 'cue', hideKey: 'hide' };
const toolOf = (which) => OWN_KEY[which] || 'scrawl';
const keyOf = (which) => (OWN_KEY[which] ? settings[OWN_KEY[which]].key : settings[which]);
function setKey(which, info) {
  if (OWN_KEY[which]) settings = { ...settings, [OWN_KEY[which]]: { ...settings[OWN_KEY[which]], key: info } };
  else settings = { ...settings, [which]: info };
}
// A double-tap key (Jot's, Tweak's) may be the same key as Scrawl's draw key (left ⌃ for Jot, to start): the
// draw key only draws with a tool in hand, and neither opens then. Every other pair must differ.
const mayShare = (a, b) => ['drawKey,jotKey', 'drawKey,tweakKey'].includes([a, b].sort().join());
// How a tool opens and the shortcut it has for that. Scrawl's are at the top of the settings; the rest have their own.
const way = (tool) => (tool === 'scrawl' ? { enabled: settings.enabled, mode: settings.wheelMode, keys: settings.wheelKeys } : settings[tool]);
function setShortcut(tool, keys) {
  settings = tool === 'scrawl' ? { ...settings, wheelKeys: keys } : { ...settings, [tool]: { ...settings[tool], keys } };
}
// A key that's tapped twice, or held a moment, is one modifier on its own: a letter would go off while you type.
// Held for a wheel it can be any keys, since the wheel is up only as long as they are.
const WHEEL_KEYS = ['hotkey', 'spinKey', 'grabKey', 'hideKey'];
const tapped = (which) => which !== 'drawKey' && (!WHEEL_KEYS.includes(which) || way(toolOf(which)).mode === 'double');
const oneModifier = (k) => k.keys.length === 1 && MOD_CODES.has(k.keys[0].codes[0]);
// Each tool opens one way: held, double-tapped, or a shortcut. It keeps a key saved for its other ways,
// but only the way it's set to counts: a key a tool isn't using never blocks another tool.
const keyInUse = (which) => hasTool(toolOf(which)) && (which === 'drawKey' || way(toolOf(which)).mode !== 'shortcut');
// The key in use that `c` would overlap, if any (Scrawl's draw key may share with Jot's and Tweak's double-tap).
const keyClash = (which, c) => Object.keys(KEY_LABEL).find((o) => o !== which && keyInUse(o) && !mayShare(o, which) && sameCombo(c, keyOf(o)));
// After a tool switches how it opens, make its key fit: a tapped key is one modifier, and it mustn't overlap
// a key in use. If it does, it moves to a free one (keeping one of its own modifiers if it can), and the
// returned line says so.
function settleKey(which) {
  if (!keyInUse(which)) return null;
  const k = keyOf(which);
  const other = keyClash(which, k);
  if (!other && (!tapped(which) || oneModifier(k))) return null;
  const mine = k.keys.filter((x) => MOD_CODES.has(x.codes[0])).map((x) => x.codes[0]);
  // Last, the ones a keyboard may not have: right ⌃ on a MacBook, the right Windows key on a PC.
  const all = [UiohookKey.Alt, UiohookKey.AltRight, UiohookKey.Shift, UiohookKey.ShiftRight, UiohookKey.Ctrl, ...(Platform.isWin ? [UiohookKey.CtrlRight, UiohookKey.Meta, UiohookKey.MetaRight] : [UiohookKey.Meta, UiohookKey.MetaRight, UiohookKey.CtrlRight])];
  const pick = [...mine, ...all].map((c) => combo([keyInfo(c)])).find((c) => !keyClash(which, c));
  if (!pick) return null;
  setKey(which, pick);
  return other ? `${k.name} is your ${KEY_LABEL[other]}, so this now uses ${pick.name}. Click it to change.` : null;
}

// What's held right now. Modifiers follow the event's own flags, which macOS keeps accurate. Other keys
// repeat their key-down while held, so one not seen for a second counts as let go (macOS sometimes drops
// key-ups, and a stuck entry must never block a wheel for good).
const down = new Map(); // keycode -> last seen
const MOD_FLAGS = [
  ['altKey', [UiohookKey.Alt, UiohookKey.AltRight]],
  ['ctrlKey', [UiohookKey.Ctrl, UiohookKey.CtrlRight]],
  ['metaKey', [UiohookKey.Meta, UiohookKey.MetaRight]],
  ['shiftKey', [UiohookKey.Shift, UiohookKey.ShiftRight]],
  ['fnKey', [FN]],
];
const MOD_CODES = new Set(MOD_FLAGS.flatMap(([, codes]) => codes));
function noteKey(e, isDown) {
  if (isDown) down.set(e.keycode, Date.now());
  else down.delete(e.keycode);
  for (const [flag, codes] of MOD_FLAGS) {
    if (!e[flag]) for (const c of codes) if (c !== e.keycode) down.delete(c);
  }
  const now = Date.now();
  for (const [c, seen] of down) if (!MOD_CODES.has(c) && now - seen > 1000) down.delete(c);
}
const inCombo = (ch, code) => ch.codes.includes(code);
const comboHeld = (ch) => ch.keys.every((k) => k.codes.some((c) => down.has(c)));
// Anything held that isn't part of this combo means you're pressing a shortcut, not the combo. fn doesn't count: a
// MacBook only has F5 or Home with it held.
const othersHeld = (ch) => [...down.keys()].some((c) => c !== FN && !ch.codes.includes(c));

// Two combos clash when they're the same keys (a key counts as the same if any of its codes match).
const sameCombo = (a, b) => a.keys.length === b.keys.length && a.keys.every((k) => b.keys.some((j) => j.codes.some((c) => k.codes.includes(c))));

// Choosing a combo: hold the keys together; letting go of any of them sets the combo. Esc on its own cancels.
let bindKeys = [];
function bindKeyDown(e) {
  if (e.keycode === UiohookKey.Escape && !bindKeys.length) { finishBind(true); return; }
  const info = keyInfo(e.keycode);
  if (bindKeys.length >= 4 || bindKeys.some((k) => k.codes.some((c) => info.codes.includes(c)))) return;
  bindKeys.push(info);
  if (bindKeys.some((k) => Platform.needsFn(keyName[k.codes[0]]))) bindKeys = bindKeys.filter((k) => k.codes[0] !== FN);
  settingsWin?.webContents.send('bind:progress', { which: binding, keys: bindKeys });
}
function bindKeyUp(e) {
  if (bindKeys.some((k) => k.codes.includes(e.keycode))) finishBind(false);
}
function finishBind(cancel) {
  const which = binding;
  const keys = bindKeys;
  binding = false;
  bindKeys = [];
  let error = null;
  if (!cancel && keys.length) {
    const next = combo(keys);
    const other = keyClash(which, next);
    if (other) error = `${next.name} ${keys.length > 1 ? 'are' : 'is'} already your ${KEY_LABEL[other]}. Pick different keys.`;
    // Double-tapping a letter would happen all the time while typing ("ee"), so Jot takes one modifier.
    else if (tapped(which) && !oneModifier(next)) error = `${way(toolOf(which)).mode === 'hold' ? 'Holding' : 'Double-tap'} works with one of ${say('fn, ⌃, ⌥, ⇧ or ⌘')}. Pick just one.`;
    else {
      setKey(which, next);
      writeJSON('settings.json', settings);
    }
  }
  settingsWin?.webContents.send('bind:done', { settings, which, error });
}

// ---------- global input ----------
// A wheel opens only when its whole combo is held and nothing else. If anything else is already held
// (⌃, ⌘, ⇧, a letter…), you're pressing a shortcut, so the wheel stays shut until its keys are let go.
let hotkeyBlocked = false; // the wheel key went down mid-shortcut: ignore it until it's let go

// A combo that's part of a longer one (⌥ for one tool, ⌥⇧ for another) waits a moment before it acts,
// so pressing the longer one quickly never sets off the shorter one first. Others act at once.
const COMBO_WAIT = 110;
const coversKeys = (big, small) => big.keys.length > small.keys.length &&
  small.keys.every((k) => big.keys.some((j) => j.codes.some((c) => k.codes.includes(c))));
const partOfLonger = (which) => Object.keys(KEY_LABEL).some((k) => k !== which && keyInUse(k) && coversKeys(keyOf(k), keyOf(which)));
let wheelWait = null, drawWait = null;
function clearWaits(e, keyUp) {
  // Another key turns it into a different combo; letting go of one of its keys means it was a tap.
  const drop = (t, ch) => (t && (keyUp ? inCombo(ch, e.keycode) : !inCombo(ch, e.keycode)) ? (clearTimeout(t), null) : t);
  wheelWait = drop(wheelWait, settings.hotkey);
  drawWait = drop(drawWait, settings.drawKey);
}
// Letting go of Alt or the Windows key on its own opens a menu on Windows. Not when holding it opened a wheel.
// (Tapped twice, it opens that menu and shuts it again by itself.)
const quietRelease = (k) => { if (k.codes.some((c) => [UiohookKey.Alt, UiohookKey.AltRight, UiohookKey.Meta, UiohookKey.MetaRight].includes(c))) System.maskKey(); };
function openWheelSoon() {
  if (!partOfLonger('hotkey')) { holding = true; openMenu(); quietRelease(settings.hotkey); return; }
  clearTimeout(wheelWait);
  wheelWait = setTimeout(() => {
    wheelWait = null;
    if (menu.open || spin.open || spinTimer || !comboHeld(settings.hotkey) || othersHeld(settings.hotkey)) return;
    holding = true;
    openMenu();
    quietRelease(settings.hotkey);
  }, COMBO_WAIT);
}
function penDownSoon() {
  if (!partOfLonger('drawKey')) { penDown('key'); return; }
  clearTimeout(drawWait);
  drawWait = setTimeout(() => {
    drawWait = null;
    if (!menu.open && comboHeld(settings.drawKey)) penDown('key');
  }, COMBO_WAIT);
}

const debug = process.env.PANE_DEBUG ? (...a) => console.log('[pane]', ...a) : () => {};
uIOhook.on('keydown', (e) => {
  // Windows repeats a held ⌃, ⌥, ⇧ or ⌘ like any other key (at least twice a second); a Mac says it once.
  if (WIN && MOD_CODES.has(e.keycode) && Date.now() - (down.get(e.keycode) || 0) < 1100) { down.set(e.keycode, Date.now()); return; }
  const again = down.has(e.keycode); // held, and repeating itself
  noteKey(e, true);
  if (e.keycode === FN && choosingShortcut()) settingsWin?.webContents.send('fn', true);
  if (binding) { bindKeyDown(e); return; }
  if (fnShortcut(e, again)) return;
  if (target && e.keycode === UiohookKey.Escape) { endTarget(); return; } // Esc puts Tweak's pointer away
  // While Tweak's pointer is out, ⌘ and ⇧ pick more files: they don't open Spin, Scrawl's wheel or anything else.
  if (target) { tweakTap.feed(e, true); tweakHold.feed(e, true); clearWaits(e, false); return; }
  if (e.keycode === UiohookKey.Escape && [...live.values()].some((t) => t.escape?.())) return; // and a downloaded tool's
  if ([...live.values()].some((t) => t.ownsKeys?.())) { clearWaits(e, false); return; } // files are on the pointer (Grab): ⌥ and ⌘ are the drag's
  for (const t of tappers()) t.feed(e, true);
  clearWaits(e, false);
  if (away || awayBinding) return; // the Away screen is up (or its keys are being chosen): Scrawl sits still
  // A wheel that's staying open: Esc or typing puts it away. Its own shortcut does that by itself (toggleWheel, toggleSpin).
  if (stuck()) { if (!MOD_CODES.has(e.keycode) && !ownShortcut(e)) closeStuck(false); return; }
  if (heldKeyDown(e)) return; // a downloaded tool's held key (Grab's), or any key while it's held
  if (spinKeyDown(e)) return; // Spin's key, or any key while Spin's wheel is up or about to open
  if (!settings.enabled) return; // turned off: every key goes untouched to your apps
  // ⌘Z / ⌘⇧Z undo and redo, but only with a pencil or eraser in hand (Scrawl can't stop the app
  // underneath from getting the keys too, and with a tool in hand you're drawing, not editing it).
  if (e.keycode === UiohookKey.Z && Platform.cmd(e) && activeTool && !menu.open) {
    penForget();
    step(e.shiftKey ? 'redo' : 'undo');
    return;
  }
  const wheel = settings.hotkey, draw = settings.drawKey, wheelKey = settings.wheelMode !== 'shortcut' && inCombo(wheel, e.keycode);
  if (inCombo(draw, e.keycode) && comboHeld(draw) && !(wheelKey && comboHeld(wheel))) {
    if (menu.open) closeMenu(false);
    else penDownSoon();
    return;
  }
  if (wheelKey) {
    if (settings.wheelMode === 'double') return; // opened by its double-tap (wheelTap)
    // Open whenever the wheel isn't already up. Don't trust `holding` here: tapping fast can make macOS
    // drop a key-up, which used to leave `holding` stuck on and the wheel never opening again.
    if (menu.open) return;
    if (hotkeyBlocked) return; // still held from inside a shortcut
    if (!comboHeld(wheel)) return; // the rest of the combo is on its way
    if (othersHeld(wheel)) { hotkeyBlocked = true; return; }
    openWheelSoon();
    return;
  }
  if (inCombo(draw, e.keycode)) return; // part of the draw combo, the rest still to come
  // Any other key while the wheel is up means the user is typing a combo (⌥+letter) — get out of the way.
  if (menu.open) { closeMenu(false); return; }
  if (e.keycode === UiohookKey.Escape) dropTool();
});
uIOhook.on('keyup', (e) => {
  noteKey(e, false);
  for (const list of toolKeys.values()) for (const k of list) if (k.hook === e.keycode) k.held = false;
  if (e.keycode === FN) settingsWin?.webContents.send('fn', false);
  if (binding) { bindKeyUp(e); return; }
  for (const t of tappers()) t.feed(e, false);
  clearWaits(e, true);
  if (inCombo(settings.hotkey, e.keycode)) hotkeyBlocked = false;
  if (inCombo(settings.spin.key, e.keycode)) { spinBlocked = false; spinKeyUp(); }
  heldKeyUp(e);
  if (away || awayBinding || !settings.enabled) return;
  if (inCombo(settings.drawKey, e.keycode)) penUp('key'); // letting go of any key in the combo lifts the pen
  if (settings.wheelMode === 'shortcut' || !inCombo(settings.hotkey, e.keycode)) return;
  holding = false;
  if (menu.open && settings.wheelMode === 'double' && staysOpen(menu, hoverIndex)) return;
  closeMenu(true);
});
// Double-tapped, a wheel opens on the second press. Let go right away, still in the middle, and it stays for a click;
// keep holding, and letting go picks. True if it's staying.
function staysOpen(w, hover) {
  if (w.sticky) return true;
  const p = screen.getCursorScreenPoint();
  if (Date.now() - w.at > TAP_HOLD || hover(p.x - w.x, p.y - w.y) !== -1) return false;
  w.sticky = true;
  syncOverlays();
  return true;
}
// Picks what's under the pointer from a wheel that stayed open, or just closes it.
function closeStuck(pick) {
  if (menu.open) closeMenu(pick); else closeSpin(pick);
}
function ownShortcut(e) {
  const w = way(menu.open ? 'scrawl' : 'spin'), k = w.mode === 'shortcut' && hookKeys(w.keys);
  return !!k && k.code === e.keycode && k.mods === modsHeld(e);
}
// Pressed as a shortcut: open to stay, or put away.
function wheelBlocked() {
  return !!away || awayBinding || !!binding || choosingShortcut() || !!target || toolsBusy();
}
function toggleWheel() {
  if (menu.open) { closeMenu(false); return; }
  if (!settings.enabled || wheelBlocked()) return;
  if (!hookOn) { openPage('scrawl'); return; } // it can't hear a click yet: the page asks for access
  cancelSpin();
  openMenu(true);
}
function toggleSpin() {
  if (spin.open) { closeSpin(false); return; }
  if (!settings.spin.enabled || wheelBlocked()) return;
  if (!hookOn) { openPage('spin'); return; }
  if (menu.open) closeMenu(false);
  Music.refresh(settings.spin.app);
  openSpin(true);
}
// Mouse button 1 is left, 2 is right. Right-click puts the tool down.
let stuckPress = null; // the button that went down on a wheel that stayed open. It acts as it comes up, so the app beneath never gets half a click
uIOhook.on('mousedown', (e) => {
  for (const t of tappers()) t.reset(); // ⌃-click is a click, not half a double-tap
  if (target) { targetPress(e); return; }
  if (stuck()) { stuckPress = e.button; return; }
  if ([...live.values()].some((t) => t.click?.(e.button))) return; // a downloaded tool took it (Plugin picking an app)
  if (spin.open || spinTimer) { cancelSpin(); return; } // a click while the music wheel is up: leave it be
  if (away || awayBinding || !settings.enabled || !activeTool || menu.open) return;
  if (e.button === 1) penDown('mouse');
  else if (e.button === 2) dropTool();
});
uIOhook.on('mouseup', (e) => {
  if (target?.press && e.button === 1) { targetRelease(); return; }
  if (stuckPress != null) {
    const button = stuckPress;
    stuckPress = null;
    if (stuck()) { closeStuck(button === 1); return; }
  }
  if (e.button === 1) penUp('mouse');
});


// ---------- Spin: the music wheel ----------
// Hold the Spin key and the wheel opens at the pointer, after a moment (so a quick ⌘-shortcut made with
// that key never flashes it). Slide to a slice or a song and let go. Letting go in the middle does nothing.
const SPIN_DELAY = 110;
let spinTimer = null;
let spinBlocked = false; // the Spin key went down mid-shortcut: ignore it until it's let go

function spinKeyDown(e) {
  const key = settings.spin.key;
  if (settings.spin.mode !== 'shortcut' && inCombo(key, e.keycode)) {
    if (!settings.spin.enabled || binding) return false;
    if (settings.spin.mode === 'double') return spin.open; // opened by its double-tap (spinTap)
    if (spin.open || spinTimer || spinBlocked) return true; // a held key repeats
    if (!comboHeld(key)) return false; // the rest of the combo is on its way (and Scrawl may want this key)
    if (othersHeld(key)) { spinBlocked = true; return true; }
    if (menu.open) closeMenu(false);
    Music.refresh(settings.spin.app); // start looking now; the wheel opens with what's known
    spinTimer = setTimeout(() => { spinTimer = null; openSpin(); quietRelease(key); }, SPIN_DELAY);
    return true;
  }
  // Another key: a shortcut, or a longer combo (maybe Scrawl's). Get out of the way and let it through.
  if (spinTimer || spin.open) cancelSpin();
  return false;
}
function spinKeyUp() {
  if (spinTimer) { clearTimeout(spinTimer); spinTimer = null; return; } // a tap, not a hold
  if (!spin.open || spin.sticky) return;
  if (settings.spin.mode === 'double' && staysOpen(spin, () => spinHit(screen.getCursorScreenPoint()))) return;
  closeSpin(true);
}
// Double-tapped, it opens on the second press (staysOpen). Tapped twice again, it closes.
const spinTap = doubleTap({
  key: () => settings.spin.key,
  on: () => settings.spin.enabled && settings.spin.mode === 'double',
  hold: () => {
    if (spin.open) { if (spin.sticky) closeSpin(false); return; }
    if (away || awayBinding || binding || target) return;
    if (menu.open) closeMenu(false);
    Music.refresh(settings.spin.app);
    openSpin();
  },
});
// Scrawl's wheel the same way.
const wheelTap = doubleTap({
  key: () => settings.hotkey,
  on: () => settings.enabled && settings.wheelMode === 'double',
  hold: () => {
    if (menu.open) { if (menu.sticky) closeMenu(false); return; }
    if (away || awayBinding || binding || spin.open || spinTimer || target) return;
    holding = true;
    openMenu();
  },
});
// Every double-tap and hold Pane listens for. A downloaded tool's come and go with it (startTool).
const liveTaps = new Map(); // tool id -> its listeners
const tappers = () => [jotTapper, jotHold, tweakTap, tweakHold, awayTap, awayHold, spinTap, wheelTap, debugTap, debugHold, ...[...liveTaps.values()].flat()];

// ---------- a downloaded tool's held key ----------
// A tool that opens while a key is held gives main.js `held`: { on, open, close(pick) }, and has its key in
// KEY_LABEL. It works as Spin's does: a moment's wait, so a shortcut made with the same keys never flashes it;
// letting go picks; any other key means you're typing a shortcut, so it gets out of the way.
const heldState = new Map(); // tool id -> { timer, open, blocked }
const heldTools = () => [...live].filter(([, t]) => t.held).map(([id, t]) => {
  if (!heldState.has(id)) heldState.set(id, { timer: null, open: false, blocked: false });
  return { key: settings[id].key, held: t.held, st: heldState.get(id) };
});
function heldKeyDown(e) {
  for (const { key, held, st } of heldTools()) {
    if (!inCombo(key, e.keycode)) {
      if (st.timer) { clearTimeout(st.timer); st.timer = null; }
      if (st.open) { st.open = false; held.close(false); }
      continue;
    }
    if (!held.on() || binding || !comboHeld(key)) continue; // the rest of the combo may be on its way
    if (st.open || st.timer || st.blocked) return true; // a held key repeats
    if (othersHeld(key)) { st.blocked = true; return true; }
    st.timer = setTimeout(() => {
      st.timer = null;
      if (!comboHeld(key) || othersHeld(key)) return;
      st.open = true;
      held.open();
      quietRelease(key);
    }, SPIN_DELAY);
    return true;
  }
  return false;
}
function heldKeyUp(e) {
  for (const { key, held, st } of heldTools()) {
    if (!inCombo(key, e.keycode)) continue;
    st.blocked = false;
    if (st.timer) { clearTimeout(st.timer); st.timer = null; }
    if (st.open) { st.open = false; held.close(true); }
  }
}

function cancelSpin() {
  if (spinTimer) { clearTimeout(spinTimer); spinTimer = null; }
  closeSpin(false);
}

// The songs the wheel shows each way, from the app's list and how far you've scrolled.
// Your playlists as records: a window of `count` of them, from offPl.
function plView() {
  const n = settings.spin.count, P = spin.pl;
  const items = P?.items || [];
  const pl = items.slice(spin.offPl, spin.offPl + n).map((p, k) => ({ title: p.name, art: p.art, id: p.id, count: p.count ?? null, at: spin.offPl + k }));
  const note = !P ? 'loading' : P.error ? P.error : P.unsupported ? 'unsupported' : P.needsLink ? 'link' : P.running === false ? 'closed' : !items.length ? 'none' : null;
  return {
    pl, plMore: spin.offPl + n < items.length, plLess: spin.offPl > 0, plTotal: items.length,
    plCurrent: P?.current ?? null, plName: items.find((p) => p.id === P?.current)?.name || null, plNote: note,
  };
}
function spinView() {
  const L = Music.snapshot().list;
  const n = settings.spin.count;
  if (!L) return { up: [], back: [], upMore: false, upLess: false, backMore: false, backLess: false, total: 0, index: -1, offUp: 0, offBack: 0, ...plView() };
  const i = L.index;
  const up = [], back = [];
  for (let k = 0; k < n; k++) {
    const u = i + 1 + spin.offUp + k;
    if (u < L.items.length) up.push({ ...L.items[u], at: u });
    const b = i - 1 - spin.offBack - k;
    if (b >= 0) back.push({ ...L.items[b], at: b });
  }
  return {
    up, back,
    upMore: i + 1 + spin.offUp + n < L.items.length, upLess: spin.offUp > 0,
    backMore: i - 1 - spin.offBack - n >= 0, backLess: spin.offBack > 0,
    total: L.items.length, index: i, offUp: spin.offUp, offBack: spin.offBack, source: L.source, name: L.name || null,
    ...plView(),
  };
}
function spinCtx(view = spinView()) {
  return {
    prev: spin.hover, layout: spinLayout(), up: view.up.length, back: view.back.length, pl: view.pl.length,
    upMore: view.upMore, upLess: view.upLess, backMore: view.backMore, backLess: view.backLess, plMore: view.plMore, plLess: view.plLess,
  };
}
function spinHit(p) {
  if (spin.sticky && Math.hypot(p.x - spin.x, p.y - spin.y) > Spin.metrics(settings.spin.size).rc + 70) return -1; // well clear of it: never mind
  return Spin.hitTest(settings.spin.size, settings.spin.count, p.x - spin.x, p.y - spin.y, spinCtx());
}
const spinLayer = () => overlays.get(spin.displayId)?.webContents;
function spinPayload() {
  const snap = Music.snapshot();
  return { np: snap.np, error: snap.error, app: settings.spin.app, linked: Music.spotifyAccount().connected, view: spinView(), volume: spin.vol ?? snap.np?.volume ?? null, layout: spinLayout() };
}

function openSpin(sticky = false) {
  if (spin.open || !settings.spin.enabled) return;
  penUp();
  const p = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(p);
  const np = Music.snapshot().np;
  Object.assign(spin, { open: true, sticky, at: Date.now(), x: p.x, y: p.y, displayId: String(d.id), hover: -1, offUp: 0, offBack: 0, offPl: 0, offPl0: 0, pl: null, vol0: np?.volume ?? null, vol: null });
  if (spinLayout().includes('lists')) loadSpinPlaylists();
  syncOverlays();
  const layer = overlays.get(spin.displayId);
  if (layer && !layer.isDestroyed()) pinOverlay(layer);
  spinLayer()?.send('spin:open', { ...toLocal(spin.displayId, p), size: settings.spin.size, count: settings.spin.count, ...spinPayload() });
  ensurePoll();
}
// The playlists come in after the wheel opens (kept a minute in music.js, so usually at once).
// The list starts around the one that's playing, so it's in view.
let spinOpenCount = 0;
function loadSpinPlaylists() {
  const opened = ++spinOpenCount;
  Music.playlists(settings.spin.app).then((P) => {
    if (!spin.open || opened !== spinOpenCount) return;
    spin.pl = P;
    const at = (P.items || []).findIndex((x) => x.id === P.current);
    spin.offPl = at >= settings.spin.count ? at - Math.floor(settings.spin.count / 2) : 0;
    clampSpinOffsets();
    spin.offPl0 = spin.offPl;
    spinLayer()?.send('spin:data', spinPayload());
  }).catch(() => {});
}
// Fresh news from the music app while the wheel is up: show it (keeping your place in the list).
Music.onChange(() => {
  if (!spin.open) return;
  if (spin.vol0 == null) spin.vol0 = Music.snapshot().np?.volume ?? null;
  clampSpinOffsets();
  spinLayer()?.send('spin:data', spinPayload());
});
function clampSpinOffsets() {
  const L = Music.snapshot().list;
  const n = settings.spin.count;
  spin.offPl = Math.max(0, Math.min(spin.offPl, (spin.pl?.items?.length || 0) - n));
  if (!L) { spin.offUp = spin.offBack = 0; return; }
  spin.offUp = Math.max(0, Math.min(spin.offUp, L.items.length - L.index - 1 - n));
  spin.offBack = Math.max(0, Math.min(spin.offBack, L.index - n));
}

function spinHover(h) {
  const prev = spin.hover;
  spin.hover = h;
  // Back in the middle: let go of everything, back to the song that's on and the volume you had.
  if (h === -1) {
    stopSpinScroll();
    const moved = spin.offUp || spin.offBack || spin.offPl !== spin.offPl0;
    spin.offUp = spin.offBack = 0;
    spin.offPl = spin.offPl0;
    if (spin.vol != null && spin.vol0 != null && spin.vol !== spin.vol0) Music.act(settings.spin.app, 'volume', spin.vol0);
    spin.vol = null;
    if (moved) spinLayer()?.send('spin:view', { view: spinView() });
  }
  if (Spin.isVol(h)) {
    spin.vol = h - Spin.VOL;
    Music.act(settings.spin.app, 'volume', spin.vol); // you hear it change as you slide
  }
  // Resting on an edge scrolls the list, faster the longer you stay.
  const edge = { [Spin.UP_MORE]: ['up', 1], [Spin.UP_LESS]: ['up', -1], [Spin.BACK_MORE]: ['back', 1], [Spin.BACK_LESS]: ['back', -1], [Spin.PL_MORE]: ['pl', 1], [Spin.PL_LESS]: ['pl', -1] }[h];
  if (edge) startSpinScroll(...edge);
  else if (spin.scroll && h !== prev) stopSpinScroll();
  spinLayer()?.send('spin:hover', { hover: h, volume: spin.vol ?? spin.vol0 });
}
function startSpinScroll(side, dir) {
  if (spin.scroll?.side === side && spin.scroll?.dir === dir) return;
  stopSpinScroll();
  const s = { side, dir, n: 0, timer: null };
  const tick = () => {
    const key = { up: 'offUp', back: 'offBack', pl: 'offPl' }[side];
    const before = spin[key];
    spin[key] += dir;
    clampSpinOffsets();
    if (spin[key] === before) { stopSpinScroll(); return; } // reached the end of the list
    s.n++;
    const view = spinView();
    spinLayer()?.send('spin:view', { view, shift: { side, dir } });
    // The edge may have gone (no more songs that way): look again at what's under the pointer.
    const h = spinHit(screen.getCursorScreenPoint());
    if (h !== spin.hover) { spinHover(h); if (spin.scroll !== s) return; }
    s.timer = setTimeout(tick, Math.max(60, 170 - s.n * 12));
  };
  s.timer = setTimeout(tick, 260);
  spin.scroll = s;
}
function stopSpinScroll() {
  if (spin.scroll) clearTimeout(spin.scroll.timer);
  spin.scroll = null;
}

function closeSpin(pick) {
  if (!spin.open) return;
  stopSpinScroll();
  const p = screen.getCursorScreenPoint();
  const h = spinHit(p);
  const view = spinView();
  const appId = settings.spin.app;
  let choice = null;
  if (pick) {
    if (h === Spin.SLICE.play) choice = { cmd: 'toggle' };
    else if (h === Spin.SLICE.next) choice = { cmd: 'next' };
    else if (h === Spin.SLICE.prev) choice = { cmd: 'prev' };
    else if (Spin.isVol(h)) choice = { cmd: 'volume', value: h - Spin.VOL };
    else if (Spin.isPl(h) && Spin.isBead(h)) {
      const item = view.pl[h - Spin.PL];
      if (item) choice = { cmd: 'playlist', id: item.id, side: 'pl', k: h - Spin.PL };
    } else if (Spin.isBead(h)) {
      const item = Spin.isUp(h) ? view.up[h - Spin.UP] : view.back[h - Spin.BACK];
      if (item) choice = { cmd: 'play', at: item.at, side: Spin.isUp(h) ? 'up' : 'back', k: h - (Spin.isUp(h) ? Spin.UP : Spin.BACK) };
    }
  }
  // Cancelled (or let go in the middle) after sliding the volume: put it back.
  if (spin.vol != null && spin.vol0 != null && (!choice || choice.cmd !== 'volume') && h !== Spin.SLICE.volume) Music.act(appId, 'volume', spin.vol0);
  spinLayer()?.send('spin:close', choice);
  spin.open = false;
  if (choice) {
    if (choice.cmd === 'play') Music.playAt(appId, Music.snapshot().list, choice.at);
    else if (choice.cmd === 'playlist') Music.playPlaylist(appId, choice.id);
    else if (choice.cmd === 'volume') Music.act(appId, 'volume', choice.value);
    else Music.act(appId, choice.cmd);
  }
  syncOverlays();
  ensurePoll();
}

ipcMain.handle('spin:status', async () => {
  const snap = await Music.refresh(settings.spin.app);
  return { ...snap, spotify: Music.spotifyAccount(), redirect: Music.REDIRECT };
});
ipcMain.handle('spotify:connect', async (_e, clientId) => {
  const result = await Music.connectSpotify(clientId);
  if (settingsWin) comeForward(settingsWin, false); // back from the browser
  if (result.ok) Music.refresh(settings.spin.app);
  return result;
});
ipcMain.handle('spin:playlists', (_e, opts) => Music.playlists(settings.spin.app, { fresh: !!opts?.fresh }));
ipcMain.handle('spin:playlist', (_e, id) => Music.playPlaylist(settings.spin.app, id));
ipcMain.on('spin:automation', () => { if (!WIN) shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation'); });
ipcMain.on('spin:dashboard', () => shell.openExternal('https://developer.spotify.com/dashboard'));
ipcMain.on('clipboard:write', (_e, text) => { if (typeof text === 'string' && text.length < 200) clipboard.writeText(text); });
ipcMain.handle('spotify:disconnect', () => { Music.disconnectSpotify(); return Music.spotifyAccount(); });

// ---------- Away: blur every screen, hide the pointer, leave a note ----------
// One window per screen, above everything (Scrawl's layers included). macOS blurs what's behind it
// (vibrancy), so Away needs no screen-recording access. The page adds the drifting color and the note.
let away = null; // { since, preview, wins, closing, front }
let awayBinding = false; // the settings window is listening for new Away keys
let awayKeyOn = false; // the Away shortcut is registered
let awakeId = null; // power assertion while Away is up, so the screen stays on and the note stays visible

// The blur is the whole point of stepping away, so the display must not sleep out from under it.
// Closing the lid still sleeps the Mac. The assertion ends as soon as Away does.
function stayAwake() {
  if (awakeId != null && powerSaveBlocker.isStarted(awakeId)) return;
  awakeId = powerSaveBlocker.start('prevent-display-sleep');
}
function letSleep() {
  if (awakeId != null && powerSaveBlocker.isStarted(awakeId)) powerSaveBlocker.stop(awakeId);
  awakeId = null;
}

// ---------- shortcuts: for each tool that's set to one, rather than a double-tap or a held key ----------
// All set together, because the only way to drop one is to drop them all. Off while any are being chosen.
// A downloaded tool with a shortcut joins these while it's in Pane (see startTool).
const SHORTCUT_NAME = { scrawl: 'Scrawl', spin: 'Spin', away: 'Away', jot: 'Jot', tweak: 'Tweak', debug: 'Debug' };
const shortcutOn = { scrawl: false, spin: false, away: false, jot: false, tweak: false, debug: false };
const shortcutBinding = { scrawl: false, spin: false, away: false, jot: false, tweak: false, debug: false };
const choosingShortcut = () => Object.values(shortcutBinding).some(Boolean);
const usesShortcut = (tool) => hasTool(tool) && way(tool).enabled && way(tool).mode === 'shortcut';
// A tool set to a shortcut holds its keys even while it's turned off, so turning it on never clashes. Taken
// out of Pane, it gives them up.
const sameShortcut = (a, b) => a.accelerator === b.accelerator && !a.fn === !b.fn;
const shortcutClash = (tool, keys) => Object.keys(SHORTCUT_NAME).find((t) => t !== tool && hasTool(t) && way(t).mode === 'shortcut' && sameShortcut(way(t).keys, keys));
// Shortcuts with fn. The system's own list of shortcuts can't hold one, so the key hook hears them, and keeps the key
// from the app you're in (uiohook.js, take).
let fnShortcuts = []; // { code, mods, act }
const takeKeys = (() => { try { return require('node-gyp-build')(path.dirname(require.resolve('uiohook-napi/package.json'))).take; } catch { return null; } })();
const modsHeld = (e) => (e.ctrlKey ? 1 : 0) | (e.altKey ? 2 : 0) | (e.shiftKey ? 4 : 0) | (e.metaKey ? 8 : 0);
const FN_MODS = { Control: 1, Alt: 2, Shift: 4, Command: 8, Super: 8 };
// A shortcut as the hook hears it: a key and its modifiers.
function hookKeys({ accelerator, code }) {
  const name = String(code || accelerator.split('+').pop()).replace(/^(Key|Digit)/, '');
  return name in UiohookKey ? { code: UiohookKey[name], mods: accelerator.split('+').slice(0, -1).reduce((m, k) => m | (FN_MODS[k] || 0), 0) } : null;
}
function fnShortcut(e, again) {
  if (!e.fnKey) return false;
  const s = fnShortcuts.find((x) => x.code === e.keycode && x.mods === modsHeld(e));
  if (!s) return false;
  clearWaits(e, false);
  for (const t of tappers()) t.reset();
  if (!again) s.act();
  return true;
}
// After a tool switches to a shortcut that another tool's shortcut already uses: move it to a free
// ⌃⌘ letter (Ctrl+Win on Windows; its own name's letters first) and say so.
function settleShortcut(tool) {
  if (!(tool in SHORTCUT_NAME) || way(tool).mode !== 'shortcut') return null;
  const before = way(tool).keys;
  const other = shortcutClash(tool, before);
  if (!other) return null;
  const letters = [...new Set(`${SHORTCUT_NAME[tool]}ABCDEFGHIJKLMNOPQRSTUVWXYZ`.toUpperCase().replace(/[^A-Z]/g, ''))];
  const L = letters.find((l) => !Platform.TAKEN.includes(l) && !shortcutClash(tool, Platform.shortcut(l)) && !toolKeyOf(Platform.shortcut(l)));
  if (!L) return null;
  const keys = Platform.shortcut(L);
  setShortcut(tool, keys);
  return `${Platform.keys(before.symbols)} are your ${SHORTCUT_NAME[other]} keys, so this now uses ${Platform.keys(keys.symbols)}. Click them to change.`;
}
// Keys a downloaded tool holds besides its shortcut: one for each of Cue's sounds.
const toolKeys = new Map(); // id -> [{ id, accelerator, code, does, act, on }]
const toolKeyOf = (keys) => [...toolKeys.values()].flat().find((k) => !keys.fn && k.accelerator === keys.accelerator);
function holdToolKeys() {
  for (const [id, list] of toolKeys) for (const k of list) {
    k.on = false;
    if (!settings[id]?.enabled) continue;
    const hook = WIN && hookKeys(k);
    k.hook = hook ? hook.code : null;
    // Windows says a held key again and again: it counts once, until it's let go.
    const act = () => { if (k.hook != null && k.held && down.has(k.hook)) return; k.held = true; k.act(); };
    try { k.on = globalShortcut.register(k.accelerator, act); } catch {}
  }
}
function registerShortcuts() {
  globalShortcut.unregisterAll();
  for (const t in shortcutOn) shortcutOn[t] = false;
  fnShortcuts = [];
  takeKeys?.([]);
  awayBinding = shortcutBinding.away;
  jotBinding = shortcutBinding.jot;
  tweakBinding = shortcutBinding.tweak;
  debugBinding = shortcutBinding.debug;
  if (choosingShortcut()) { awayKeyOn = jotKeyOn = false; return; }
  const acts = { scrawl: toggleWheel, spin: toggleSpin, away: toggleAway, jot: () => { toggleComposer(); }, tweak: toggleTarget, debug: toggleDebug };
  for (const [id, t] of live) if (t.shortcut) acts[id] = () => t.act();
  for (const t in acts) {
    if (!usesShortcut(t)) continue;
    if (way(t).keys.fn) {
      const k = hookKeys(way(t).keys);
      if (k) { fnShortcuts.push({ ...k, act: acts[t] }); shortcutOn[t] = true; }
      continue;
    }
    try { shortcutOn[t] = globalShortcut.register(way(t).keys.accelerator, acts[t]); } catch { shortcutOn[t] = false; }
  }
  holdToolKeys();
  takeKeys?.(fnShortcuts.map((s) => s.code | s.mods << 16));
  awayKeyOn = shortcutOn.away;
  jotKeyOn = shortcutOn.jot;
}
const chooseShortcut = (tool, on) => {
  if (!(tool in shortcutBinding)) return;
  shortcutBinding[tool] = !!on;
  if (on) { binding = false; if (menu.open) closeMenu(false); cancelSpin(); }
  registerShortcuts(); // off while listening, so the current keys reach the settings window too
};
ipcMain.on('shortcut:bind', (_e, tool, on) => chooseShortcut(tool, on));
ipcMain.handle('shortcut:keys', (_e, tool, keys) => {
  if (!(tool in shortcutBinding)) return { settings, error: null };
  shortcutBinding[tool] = false;
  const before = way(tool).keys;
  const taken = shortcutClash(tool, keys), other = toolKeyOf(keys);
  let error = null;
  if (taken) error = `${Platform.keys(keys.symbols)} is already your ${SHORTCUT_NAME[taken]} keys. Pick other keys.`;
  else if (other) error = `${Platform.keys(keys.symbols)} ${other.does}. Pick other keys.`;
  else {
    setShortcut(tool, keys);
    registerShortcuts();
    if (usesShortcut(tool) && !shortcutOn[tool]) {
      error = `${Platform.keys(keys.symbols)} is taken by another app. Pick other keys.`;
      setShortcut(tool, before);
    }
  }
  registerShortcuts();
  writeJSON('settings.json', settings);
  buildMenu();
  return { settings, error };
});

function toggleAway() {
  if (away) hideAway();
  else showAway(false);
}
// Or double-tap or hold the Away key, when Away is set to that. It works while Away is up, to come back.
const awayBy = (mode) => ({
  key: () => settings.away.key,
  on: () => settings.away.enabled && settings.away.mode === mode && !awayBinding && !binding,
  fire: () => { if (away?.preview) return; toggleAway(); },
});
const awayTap = doubleTap(awayBy('double')), awayHold = holdKey(awayBy('hold'));

// Step a window's opacity (vibrancy can't be faded with CSS, so the whole window fades).
function fadeWindow(w, from, to, ms, done) {
  const t0 = Date.now();
  w.setOpacity(from);
  const id = setInterval(() => {
    if (w.isDestroyed()) { clearInterval(id); done?.(); return; }
    const k = Math.min(1, (Date.now() - t0) / ms);
    const e = to > from ? 1 - (1 - k) ** 3 : k * k; // ease out on the way in, ease in on the way out
    w.setOpacity(from + (to - from) * e);
    if (k >= 1) { clearInterval(id); done?.(); }
  }, 16);
}

// The pointer can only be hidden by the app in front, so Away comes to the front while it's up.
// Note which app that was (System.frontApp), so it can be put back afterwards.
// Windows has no blur that reaches this far behind a window, so there each screen is photographed first, small,
// and the page blurs that. It stays in memory, and goes when Away does.
async function awayPhotos() {
  const all = screen.getAllDisplays(), out = new Map();
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 480, height: 480 } });
  for (const s of sources) {
    const id = s.display_id || (all.length === 1 ? all[0].id : null);
    if (id && !s.thumbnail.isEmpty()) out.set(String(id), `data:image/jpeg;base64,${s.thumbnail.toJPEG(82).toString('base64')}`);
  }
  return out;
}

function showAway(preview = false) {
  if (away) return;
  if (menu.open) closeMenu(false);
  cancelSpin();
  endTarget();
  penUp();
  if (activeTool) { activeTool = null; broadcast(); }
  binding = false;
  const cursor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const a = { since: Date.now(), preview, wins: [], closing: false, front: null, photos: WIN ? awayPhotos().catch(() => new Map()) : null };
  away = a;
  stayAwake();
  if (!preview) frontApp().then((front) => { a.front = front; });
  // Bringing Pane forward (to hide the pointer) and closing Away later both make macOS look for another
  // Pane window to focus. If the settings window is open on a different Space, macOS would jump there.
  // So tuck it away first; it opens again from the Dock or the Pane menu.
  if (!WIN && !preview && settingsWin?.isVisible() && !settingsWin.isFocused()) settingsWin.hide();
  // Only the app in front can hide the pointer, so Away comes forward only when it needs to.
  const takeFocus = preview || settings.away.hidePointer;

  for (const d of screen.getAllDisplays()) {
    const w = new BrowserWindow({
      ...d.bounds,
      frame: false,
      ...(WIN ? { backgroundColor: '#3A3444' } : {
        transparent: true,
        backgroundColor: '#00000000',
        vibrancy: 'fullscreen-ui',
        visualEffectState: 'active', // stay blurred even though nothing here is clicked
      }),
      hasShadow: false,
      // macOS rounds a frameless window's corners, and the blur with them. Screens with square corners
      // (most external displays) then show four sharp, unblurred slivers. Away covers the screen edge to edge.
      roundedCorners: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      ...PANEL,
      show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
    });
    w.displayId = String(d.id);
    const primary = d.id === cursor.id;
    asBackground(w);
    w.setAlwaysOnTop(true, OVERLAY_LEVEL, 2); // above Scrawl's layers, so drawings blur too
    // Panels sit over full-screen apps without Electron's full-screen trick (see joinSpaces).
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    w.loadFile(path.join(__dirname, 'away.html'), { query: { primary: primary ? '1' : '0' } });
    w.once('ready-to-show', async () => {
      if (WIN) { await a.photos; await new Promise((r) => setTimeout(r, 60)); } // the photo's in the page, before anything covers the screen
      if (away !== a || a.closing || w.isDestroyed()) return;
      w.setBounds(d.bounds);
      w.setOpacity(0);
      if (primary && takeFocus) comeForward(w);
      else w.showInactive();
      if (WIN) w.moveTop(); // Windows has one level for "on top": the newest wins
      fadeWindow(w, 0, 1, 360);
    });
    a.wins.push(w);
  }
  buildMenu();
}

function hideAway() {
  const a = away;
  if (!a || a.closing) return;
  a.closing = true;
  letSleep();
  for (const w of a.wins) if (!w.isDestroyed()) w.webContents.send('away:leave');
  // Hand the keyboard back *before* the Away windows close: to the app you were in, or to the settings
  // window after a preview (it's on the Space you're looking at). Otherwise macOS picks a Pane window
  // to focus by itself, and can jump to another Space to reach it.
  const close = () => {
    for (const w of a.wins) if (!w.isDestroyed()) fadeWindow(w, w.getOpacity(), 0, 260, () => { if (!w.isDestroyed()) w.destroy(); });
    setTimeout(() => { if (away === a) away = null; buildMenu(); }, 280);
  };
  if (a.preview) { settingsWin?.show(); settingsWin?.focus(); close(); }
  else if (a.front) giveFront(a.front, () => setTimeout(close, 60));
  else close();
}

ipcMain.handle('away:init', async (e) => ({
  ...settings.away,
  photo: (await away?.photos)?.get(BrowserWindow.fromWebContents(e.sender)?.displayId) || null,
  mood: Tools.mood(settings.away.mood),
  since: away?.since ?? Date.now(),
  preview: !!away?.preview,
}));
ipcMain.on('away:show', () => showAway(true));
// The page asks to close only for a preview: the real thing ends with the shortcut.
ipcMain.on('away:dismiss', () => { if (away?.preview) hideAway(); });
// ---------- Jot: a quick note that comes back when its time is up ----------
// Double-tap the Jot key (or press its shortcut) and a note opens at the pointer. Write, maybe add a
// screenshot (and take it off again), pick a timer and send it off. When the time's up it comes back in the
// top-left corner of the main screen, where you can snooze it or be done with it.
// Never while Scrawl has a tool in hand, a wheel is up, Away is up or keys are being chosen.
let notes = []; // { id, text, image (a file in userData/jot), made, due, snoozed, showing }
let composer = null; // { win, front, shots: screenshots taken while it was open }
let jotBinding = false; // the settings window is listening for Jot's shortcut
let jotKeyOn = false; // Jot's shortcut is registered (shortcut mode only)
const toasts = new Map(); // note id -> { win, h }
const JOT_W = 380; // the note's window: its card plus room for the shadow
const TOAST_W = 352;
const jotDir = () => path.join(app.getPath('userData'), 'jot');
const saveNotes = () => writeJSON('jot.json', notes.map(({ showing, ...n }) => n));

function cleanAway(a) {
  const out = { ...DEFAULTS.away, ...a };
  if (!WAYS.includes(out.mode)) out.mode = DEFAULTS.away.mode;
  if (!Tools.MOODS.some((m) => m.id === out.mood)) out.mood = DEFAULTS.away.mood;
  if (!Tools.AWAY_ICONS.some((i) => i.id === out.icon)) out.icon = DEFAULTS.away.icon;
  out.key = asCombo(out.key);
  return out;
}
function cleanJot(j) {
  const out = { ...DEFAULTS.jot, ...j };
  if (!WAYS.includes(out.mode)) out.mode = DEFAULTS.jot.mode;
  out.snooze = Math.max(1, Math.min(720, Math.round(Number(out.snooze)) || DEFAULTS.jot.snooze)); // any whole minute, up to 12 hours
  out.last = Math.max(1, Math.min(1440, Math.round(Number(out.last)) || DEFAULTS.jot.last));
  out.key = asCombo(out.key);
  return out;
}
function jotBlocked() {
  return !settings.jot.enabled || !!activeTool || !!pen || menu.open || spin.open || !!spinTimer || !!away ||
    !!binding || choosingShortcut() || toolsBusy();
}

// ---------- double-tap ----------
// Two quick taps of the key with nothing else pressed: each down and up within TAP_HOLD, the second
// pressed within TAP_GAP of the first being let go. Any other key (⌃C), a click, or a long hold starts over.
// Jot, Tweak and Away each have one, on their own key. With `hold` instead of `fire`, the second press
// acts the moment it goes down and the key stays held (Scrawl's and Spin's wheels): letting go is up to them.
const TAP_HOLD = 280, TAP_GAP = 400;
function doubleTap({ key, on, fire, hold }) {
  const tap = { downAt: 0, lastUp: 0 };
  const reset = () => { tap.downAt = 0; tap.lastUp = 0; };
  function feed(e, isDown) {
    if (!on()) return;
    const k = key();
    const mine = inCombo(k, e.keycode);
    if (mine) debug('tap', isDown ? 'down' : 'up', { downAt: tap.downAt, lastUp: tap.lastUp, others: isDown && othersHeld(k), held: [...down.keys()] });
    if (isDown) {
      if (!mine) { reset(); return; }
      if (tap.downAt) return; // still held
      if (othersHeld(k)) { reset(); return; }
      tap.downAt = Date.now();
      if (hold && tap.lastUp && tap.downAt - tap.lastUp < TAP_GAP) { tap.downAt = 0; tap.lastUp = 0; hold(); }
      return;
    }
    if (!mine || !tap.downAt) return;
    const now = Date.now(), began = tap.downAt, quick = now - began < TAP_HOLD;
    tap.downAt = 0;
    if (!quick) { tap.lastUp = 0; return; }
    if (tap.lastUp && began - tap.lastUp < TAP_GAP) { tap.lastUp = 0; fire(); } else tap.lastUp = now;
  }
  return { feed, reset };
}
// Or hold the key down on its own for a moment. Pressing anything else, or a click, while it's held
// means it's part of a shortcut (⇧-click, ⇧A): then nothing happens.
const KEY_HOLD = 650;
function holdKey({ key, on, fire }) {
  let timer = null, fired = false;
  const reset = () => { clearTimeout(timer); timer = null; };
  function feed(e, isDown) {
    if (!on()) { reset(); return; }
    const k = key();
    const mine = inCombo(k, e.keycode);
    if (!isDown) { if (mine) { reset(); fired = false; } return; }
    if (!mine) { reset(); return; }
    if (timer || fired) return; // a held key repeats
    if (!comboHeld(k) || othersHeld(k)) return;
    timer = setTimeout(() => {
      timer = null;
      if (comboHeld(k) && !othersHeld(k)) { fired = true; fire(); quietRelease(k); }
    }, KEY_HOLD);
  }
  return { feed, reset };
}
const jotBy = (mode) => ({
  key: () => settings.jot.key,
  on: () => settings.jot.mode === mode && settings.jot.enabled,
  fire: () => { if (!jotBlocked()) openComposer(); },
});
const jotTapper = doubleTap(jotBy('double')), jotHold = holdKey(jotBy('hold'));

// ---------- the note you write ----------
function jotPanel(opts) {
  const w = new BrowserWindow({
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    ...PANEL, show: false, acceptFirstMouse: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
    ...opts,
  });
  asBackground(w);
  w.setAlwaysOnTop(true, OVERLAY_LEVEL, 1); // over Scrawl's layers, under Away's
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  return w;
}

// The Jot key opens a note, and pressing it again while one is open puts it away (same as its ✕).
function toggleComposer() {
  if (composer) closeComposer();
  else if (!jotBlocked()) openComposer();
}

function openComposer(at) {
  if (composer) { // already writing one: bring it back
    if (!composer.win.isDestroyed()) comeForward(composer.win);
    return;
  }
  const p = at || screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(p);
  const wa = d.workArea, H = 360;
  // The card's top-left corner lands just by the pointer (it grows out of there), kept on the screen.
  const x = Math.round(Math.min(Math.max(p.x - 34, wa.x + 4), wa.x + wa.width - JOT_W - 4));
  const y = Math.round(Math.min(Math.max(p.y - 26, wa.y + 4), wa.y + wa.height - H - 4));
  const c = { win: null, front: null, shots: new Set() };
  composer = c;
  frontApp().then((front) => { c.front = front; });
  // Like Away: a settings window on another Space would pull macOS over there when the note takes focus.
  if (!WIN && settingsWin?.isVisible() && !settingsWin.isFocused()) settingsWin.hide();
  const w = jotPanel({ x, y, width: JOT_W, height: H });
  c.win = w;
  w.loadFile(path.join(__dirname, 'jot.html'), { query: { mode: 'compose' } });
  w.once('ready-to-show', () => {
    if (composer !== c || w.isDestroyed()) return;
    comeForward(w);
  });
  // Screenshots taken but never sent (removed, retaken, or the note thrown away) leave with the window.
  w.on('closed', () => { if (composer === c) composer = null; for (const f of c.shots) dropShotFile(f); });
}
// A picture file goes once no note still points at it.
function dropShotFile(file) {
  if (typeof file !== 'string' || path.dirname(file) !== jotDir() || notes.some((n) => n.image === file)) return;
  fs.rm(file, { force: true }, () => {});
}
// Close the note and hand the keyboard back to the app you were in.
function closeComposer() {
  const c = composer;
  if (!c) return;
  composer = null;
  const w = c.win;
  const bye = () => { if (!w.isDestroyed()) w.destroy(); };
  if (c.front) giveFront(c.front, () => setTimeout(bye, 40));
  else bye();
}
const fromComposer = (e) => composer && !composer.win.isDestroyed() && e.sender === composer.win.webContents;

ipcMain.handle('jot:init', () => ({ last: settings.jot.last, lastMode: settings.jot.lastMode, lastAt: settings.jot.lastAt }));
ipcMain.on('jot:fit', (e, h) => {
  if (!fromComposer(e) || !(h > 100 && h < 900)) return;
  const w = composer.win, b = w.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  const height = Math.ceil(h);
  const y = Math.max(wa.y + 4, Math.min(b.y, wa.y + wa.height - height - 4)); // grow upward if it would leave the screen
  w.setBounds({ x: b.x, y, width: JOT_W, height });
});
ipcMain.on('jot:cancel', (e) => { if (fromComposer(e)) closeComposer(); });
ipcMain.handle('jot:send', (e, { text, minutes, at, atText, image }) => {
  if (!fromComposer(e)) return false;
  // A time of day ("at 4:30 PM"), today or tomorrow; or a number of minutes.
  const now0 = Date.now();
  const byClock = Number.isFinite(at) && at > now0 && at <= now0 + 2881 * 60000;
  const m = byClock ? Math.max(1, Math.round((at - now0) / 60000)) : Math.max(1, Math.min(1440, Math.round(Number(minutes)) || 15));
  const shot = typeof image === 'string' && path.dirname(image) === jotDir() && fs.existsSync(image) ? image : null;
  composer.shots.delete(shot);
  const now = Date.now();
  notes.push({ id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: String(text || '').slice(0, 1000), image: shot, made: now, due: byClock ? at : now + m * 60000, minutes: m });
  saveNotes();
  // The next note starts the way this one was sent: the same minutes, or the same time of day.
  const remember = byClock
    ? { lastMode: 'at', lastAt: /^\d\d:\d\d$/.test(atText || '') ? atText : settings.jot.lastAt }
    : { lastMode: 'in', last: m };
  if (Object.entries(remember).some(([k, v]) => settings.jot[k] !== v)) { settings = { ...settings, jot: { ...settings.jot, ...remember } }; writeJSON('settings.json', settings); }
  closeComposer();
  jotChanged();
  return true;
});

const thumb = (img, w) => (img.getSize().width > w ? img.resize({ width: w, quality: 'good' }) : img).toDataURL();

// A screenshot. On a Mac with macOS's own tool: drag over part of the screen, or press Space and click a window.
// Windows' own can't hand its picture over, so there Pane has its own (snip.html): drag, or click a window.
// The note steps aside while you choose, and comes back with the picture.
ipcMain.handle('jot:shot', async (e) => {
  if (!fromComposer(e)) return null;
  const w = composer.win;
  if (systemPreferences.getMediaAccessStatus('screen') === 'denied') {
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
    return { denied: true };
  }
  fs.mkdirSync(jotDir(), { recursive: true });
  const file = path.join(jotDir(), `${Date.now().toString(36)}.png`);
  w.setOpacity(0);
  w.hide();
  await new Promise((r) => setTimeout(r, 120));
  if (WIN) await snip(file);
  else await new Promise((r) => execFile('screencapture', ['-i', '-x', '-o', file], () => r()));
  if (w.isDestroyed()) return null;
  w.setOpacity(1);
  comeForward(w);
  if (!fs.existsSync(file)) return null; // Esc: nothing taken
  const img = nativeImage.createFromPath(file);
  if (img.isEmpty()) { fs.rm(file, { force: true }, () => {}); return null; }
  composer?.shots.add(file);
  return { image: { path: file, url: thumb(img, 640) } };
});
// Taking a screenshot off the note you're writing: its file goes right away.
ipcMain.on('jot:dropShot', (e, file) => {
  if (!fromComposer(e) || !composer.shots.has(file)) return;
  composer.shots.delete(file);
  dropShotFile(file);
});

// ---------- reminders ----------
function checkNotes() {
  const now = Date.now();
  for (const n of notes) if (!n.showing && n.due <= now) showToast(n);
}
function showToast(n) {
  n.showing = true;
  const w = jotPanel({ width: TOAST_W, height: 200, focusable: false });
  toasts.set(n.id, { win: w, h: 200 });
  layoutToasts(false);
  w.loadFile(path.join(__dirname, 'jot.html'), { query: { mode: 'toast', id: n.id } });
  w.once('ready-to-show', () => { if (!w.isDestroyed()) { layoutToasts(false); w.showInactive(); } });
  w.on('closed', () => { toasts.delete(n.id); layoutToasts(true); });
  if (settings.jot.sound) System.chime();
  jotChanged();
}
// Top left of the main screen, newest at the bottom of the stack. Closing one slides the rest up.
function layoutToasts(animate) {
  const wa = screen.getPrimaryDisplay().workArea;
  let y = wa.y + 2;
  for (const t of toasts.values()) {
    if (t.win.isDestroyed()) continue;
    const b = { x: wa.x + 2, y, width: TOAST_W, height: t.h };
    if (y + t.h > wa.y + wa.height) b.y = Math.max(wa.y, wa.y + wa.height - t.h); // pile up at the bottom
    t.win.setBounds(b, animate && t.win.isVisible());
    y += t.h - 22; // the windows overlap by their shadow room
  }
}
const toastFor = (e) => [...toasts].find(([, t]) => !t.win.isDestroyed() && t.win.webContents === e.sender)?.[0];
const noteFor = (e) => notes.find((n) => n.id === toastFor(e));
function dropToast(id) {
  const t = toasts.get(id);
  if (t && !t.win.isDestroyed()) t.win.destroy();
}
function forget(n) {
  notes = notes.filter((x) => x !== n);
  if (n.image && !notes.some((x) => x.image === n.image)) fs.rm(n.image, { force: true }, () => {});
  saveNotes();
  jotChanged();
}

ipcMain.handle('jot:note', (e, id) => {
  const n = notes.find((x) => x.id === id);
  if (!n) return null;
  let image = null;
  if (n.image) { const img = nativeImage.createFromPath(n.image); if (!img.isEmpty()) image = thumb(img, 640); }
  return { text: n.text, made: n.made, minutes: n.minutes, snoozed: !!n.snoozed, image, snoozeFor: settings.jot.snooze };
});
ipcMain.on('jot:toastFit', (e, h) => {
  const id = toastFor(e);
  if (!id || !(h > 60 && h < 700)) return;
  toasts.get(id).h = Math.ceil(h);
  layoutToasts(false);
});
ipcMain.on('jot:done', (e) => { const n = noteFor(e); if (n) { dropToast(n.id); forget(n); } });
ipcMain.on('jot:gone', (e) => { const id = toastFor(e); if (id) dropToast(id); });
ipcMain.on('jot:snooze', (e) => {
  const n = noteFor(e);
  if (!n) return;
  dropToast(n.id);
  Object.assign(n, { showing: false, snoozed: true, due: Date.now() + settings.jot.snooze * 60000 });
  saveNotes();
  jotChanged();
});
ipcMain.on('jot:copy', (e) => { const n = noteFor(e); if (n?.text) clipboard.writeText(n.text); });
// Taking the screenshot off a reminder that came back: the note keeps its text.
ipcMain.on('jot:removeShot', (e) => {
  const n = noteFor(e);
  if (!n?.image) return;
  const file = n.image;
  n.image = null;
  saveNotes();
  dropShotFile(file);
  jotChanged();
});
ipcMain.on('jot:openShot', (e) => { const n = noteFor(e); if (n?.image) shell.openPath(n.image); });

// ---------- the settings page ----------
function jotList() {
  return notes.map((n) => ({ id: n.id, text: n.text, due: n.due, image: !!n.image, showing: !!n.showing, snoozed: !!n.snoozed }))
    .sort((a, b) => a.due - b.due);
}
function jotChanged() { settingsWin?.webContents.send('jot:changed', jotList()); }
ipcMain.handle('jot:list', () => jotList());
ipcMain.on('jot:cancel-note', (_e, id) => {
  const n = notes.find((x) => x.id === id);
  if (!n) return;
  dropToast(n.id);
  forget(n);
});
// Try it: a note opens in the middle of the settings window.
ipcMain.on('jot:try', () => {
  if (!settings.jot.enabled) return;
  const b = settingsWin?.getBounds();
  openComposer(b ? { x: Math.round(b.x + b.width / 2 - 150), y: Math.round(b.y + b.height / 2 - 150) } : undefined);
});
function setJotEnabled(on) {
  settings = { ...settings, jot: { ...settings.jot, enabled: !!on } };
  if (!on) closeComposer();
  writeJSON('settings.json', settings);
  registerShortcuts();
  buildMenu();
  settingsWin?.webContents.send('settings:changed', settings);
}

// ---------- Tweak: point at a file, click it, edit it ----------
// Double-tap the Tweak key (right ⌥, or right Alt, to start) and a layer covers every screen. As the pointer moves, the file
// under it on the desktop, in a Finder window or in an app's Open/Save dialog lights up, with its name and type beside it. Click one and
// it opens in Tweak's editor. Esc, a right-click, a click on nothing or the key twice again puts it away.
// Several at once work as in Finder: drag a box around them, ⌘-click to add or remove one, ⇧-click for a run of
// them, ⌘A for all; files already selected in Finder come along. Return, or a click on one of them, opens them together.
// The file under the pointer comes from native/pane-files, which reads Finder through Accessibility.
const TweakFiles = require('./tweak-files.js');
const TweakZip = require('./tweak-zip.js');
const Movie = require('./movie.js');
let target = null; // { wins: Map(displayId -> BrowserWindow), helper, hit, asks, poll, picks, press }
const editors = new Set(); // Tweak's editor windows

function cleanTweak(t) {
  const out = { ...DEFAULTS.tweak, ...t };
  if (!WAYS.includes(out.mode)) out.mode = DEFAULTS.tweak.mode;
  out.key = asCombo(out.key);
  out.copy = !!out.copy;
  out.trash = out.trash !== false;
  return out;
}
let tweakBinding = false; // the settings window is listening for Tweak's shortcut
function tweakBlocked() {
  return !settings.tweak.enabled || !!activeTool || !!pen || menu.open || spin.open || !!spinTimer || !!away ||
    !!binding || choosingShortcut() || toolsBusy();
}
function toggleTarget() {
  debug('tweak', { target: !!target, blocked: tweakBlocked() });
  if (target) endTarget(); else if (!tweakBlocked()) startTarget();
}
const tweakBy = (mode) => ({
  key: () => settings.tweak.key,
  on: () => settings.tweak.enabled && settings.tweak.mode === mode,
  fire: toggleTarget,
});
const tweakTap = doubleTap(tweakBy('double')), tweakHold = holdKey(tweakBy('hold'));

function startTarget() {
  if (target) return;
  if (menu.open) closeMenu(false);
  cancelSpin();
  const t = {
    wins: new Map(), helper: null, hit: null, key: '', poll: null, closing: false,
    asks: [], // what to do with each answer still to come from the helper, in order
    picks: new Map(), // the files picked so far: path -> { path, dir, box } (no box when it's scrolled out of sight)
    anchor: null, // where a ⇧-click's run starts
    band: null, // the box being dragged, as it's drawn
    press: null, // the mouse button is down: { x, y, hit, add, range, band, items }
    touched: false, looked: new Set(), // whether you've picked by hand, and which places' own selection was looked at
    pill: null, // the "Edit 5 files" button on screen
    returnKey: false,
  };
  target = t;
  const here = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  for (const d of screen.getAllDisplays()) {
    const w = new BrowserWindow({
      ...d.bounds, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true,
      enableLargerThanScreen: true, acceptFirstMouse: true, ...PANEL, show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
    });
    w.displayId = String(d.id);
    asBackground(w);
    w.setAlwaysOnTop(true, OVERLAY_LEVEL, 1); // over Scrawl's layers, under Away's
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    w.loadFile(path.join(__dirname, 'target.html'), { query: { primary: d.id === here.id ? '1' : '0' } });
    w.once('ready-to-show', () => {
      if (target !== t || w.isDestroyed()) return;
      w.setBounds(d.bounds);
      w.showInactive();
      sendTargetHit(); // whatever is already under the pointer
      sendPicks();
    });
    t.wins.set(String(d.id), w);
  }
  // One helper for as long as the pointer is out; it answers one line at a time, in order.
  try {
    t.helper = spawn(helperPath(), ['hover', String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    t.helper.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let got = null;
        try { got = JSON.parse(line); } catch {}
        debug('hover', line);
        const answer = t.asks.shift();
        if (target === t) answer?.(got);
      }
    });
    debug('helper', helperPath());
    t.helper.on('error', (err) => { console.warn('Tweak’s helper didn’t start:', err.message); t.helper = null; t.asks = []; });
    t.helper.stdin.on('error', () => {});
  } catch (err) { console.warn('Tweak’s helper didn’t start:', err.message); }
  t.poll = setInterval(() => {
    if (!t.helper || t.asks.length || t.press) return;
    const p = screen.getCursorScreenPoint();
    const key = `${p.x},${p.y}`;
    // Ask again now and then even when still, since Finder may scroll or the window move under the pointer.
    if (key === t.key && Date.now() - (t.askedAt || 0) < 400) return;
    t.key = key;
    t.askedAt = Date.now();
    const at = System.toReal(p);
    askHelper(t, `${at.x} ${at.y}`, (hit) => onTargetHit(hit?.path ? System.fromReal(hit) : null));
  }, 30);
  try { globalShortcut.register(ALL_KEYS, pickAll); } catch {}
  buildMenu();
}

const ALL_KEYS = WIN ? 'Control+A' : 'Command+A';
function askHelper(t, line, answer) {
  if (!t.helper) { answer(null); return; }
  t.asks.push(answer);
  t.helper.stdin.write(`${line}\n`);
}
// Every file showing in the list under a point (a Finder window, one column, the desktop), and what's selected there.
function askItems(t, p, answer) {
  const at = System.toReal(p);
  askHelper(t, `items ${Math.round(at.x)} ${Math.round(at.y)}`, (r) => answer(
    (r?.items || []).map((i) => ({ path: i.path, dir: !!i.dir, box: hitBox(System.fromReal(i), r.desktop) })), r?.selected || []));
}
// Desktop icons: just around the picture itself (not its name). List rows: the row.
const hitBox = (h, desktop) => (desktop ? { x: h.x - 2, y: h.y - 2, w: h.w + 4, h: h.h + 4 } : { x: h.x, y: h.y, w: h.w, h: h.h });

// Size, type and whether Tweak can open it. A file is looked at once per targeting.
const kindCache = new Map();
function onTargetHit(hit) {
  const t = target;
  if (!t) return;
  if (!hit) { if (t.hit) { t.hit = null; sendTargetHit(); } return; }
  const same = t.hit && t.hit.path === hit.path && t.hit.x === hit.x && t.hit.y === hit.y && t.hit.w === hit.w;
  if (same) return;
  let info = kindCache.get(hit.path);
  if (!info) {
    const k = TweakFiles.kindOf(hit.path, { dir: !!hit.dir });
    let size = null;
    try { if (!hit.dir) size = fs.statSync(hit.path).size; } catch {}
    info = { ...k, size, name: path.basename(hit.path) };
    kindCache.set(hit.path, info);
  }
  t.hit = { ...hit, box: hitBox(hit, hit.desktop), info };
  sendTargetHit();
  // Two or more files already selected here, in Finder itself: they start out picked.
  const place = hit.desktop ? 'desktop' : path.dirname(hit.path);
  if (t.touched || t.picks.size || t.looked.has(place)) return;
  t.looked.add(place);
  askItems(t, { x: hit.x + hit.w / 2, y: hit.y + hit.h / 2 }, (items, selected) => {
    if (t.touched || t.picks.size || selected.length < 2) return;
    setPicks(selected.map((p) => items.find((i) => i.path === p) || { path: p, box: null }));
  });
}
function sendTargetHit() {
  const t = target;
  if (!t) return;
  const h = t.hit;
  const d = h ? screen.getDisplayNearestPoint({ x: Math.round(h.box.x + h.box.w / 2), y: Math.round(h.box.y + h.box.h / 2) }) : null;
  for (const [id, w] of t.wins) {
    if (w.isDestroyed()) continue;
    if (!h || String(d.id) !== id) { w.webContents.send('target:hit', null); continue; }
    const b = w.getBounds();
    w.webContents.send('target:hit', {
      x: h.box.x - b.x, y: h.box.y - b.y, w: h.box.w, h: h.box.h, desktop: !!h.desktop,
      picked: t.picks.has(h.path) && t.picks.size > 1 ? t.picks.size : 0,
      name: h.info.name, label: h.info.label, size: h.info.size, ok: h.info.ok, why: h.info.why || null, kind: h.info.kind,
    });
  }
}
function endTarget(opening = false) {
  const t = target;
  if (!t || t.closing) return;
  t.closing = true;
  target = null;
  clearInterval(t.poll);
  clearInterval(t.press?.tick);
  for (const k of [ALL_KEYS, ...(t.returnKey ? ['Return', 'Enter'] : [])]) { try { globalShortcut.unregister(k); } catch {} }
  try { t.helper?.stdin.end(); t.helper?.kill(); } catch {}
  kindCache.clear();
  for (const w of t.wins.values()) {
    if (w.isDestroyed()) continue;
    w.webContents.send('target:leave', { open: opening });
    setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, 360); // after the marks have moved and faded
  }
  buildMenu();
}
// What's picked, drawn on every screen, with a button that opens it all.
function setPicks(list) {
  const t = target;
  if (!t) return;
  t.picks = new Map(list.map((i) => [i.path, i]));
  // Return opens them. It's taken as a shortcut while there are any, or Finder would get it too and start a rename.
  const want = t.picks.size > 0;
  if (want !== t.returnKey) {
    t.returnKey = want;
    for (const k of ['Return', 'Enter']) { try { if (want) globalShortcut.register(k, openPicks); else globalShortcut.unregister(k); } catch {} }
  }
  sendPicks();
  sendTargetHit();
}
function sendPicks() {
  const t = target, band = t?.band;
  if (!t) return;
  for (const w of t.wins.values()) {
    if (w.isDestroyed()) continue;
    const b = w.getBounds(), on = (r) => ({ x: r.x - b.x, y: r.y - b.y, w: r.w, h: r.h });
    w.webContents.send('target:picks', {
      count: t.picks.size, band: band && on(band),
      boxes: [...t.picks.values()].filter((i) => i.box).map((i) => on(i.box)).filter((r) => r.x < b.width && r.y < b.height && r.x + r.w > 0 && r.y + r.h > 0),
    });
  }
}
// Where that button is on screen: clicks are read from the global hook, so the page says where it drew it.
ipcMain.on('target:pill', (e, r) => {
  const w = target && [...target.wins.values()].find((x) => !x.isDestroyed() && x.webContents === e.sender);
  if (!w) return;
  const b = w.getBounds();
  target.pill = r && { x: r.x + b.x, y: r.y + b.y, w: r.w, h: r.h };
});
function openPicks() {
  const t = target;
  if (!t?.picks.size) return;
  const files = [...t.picks.keys()];
  const from = t.hit && t.picks.has(t.hit.path) ? t.hit.box : [...t.picks.values()].find((i) => i.box)?.box || null;
  endTarget(true);
  openEditor(files, from);
}
// ⌘A: the whole folder under the pointer, also the files scrolled out of sight.
function pickAll() {
  const t = target;
  if (!t || t.press) return;
  askItems(t, screen.getCursorScreenPoint(), async (items) => {
    if (!items.length) return;
    let all = items;
    const dirs = new Set(items.map((i) => path.dirname(i.path)));
    if (dirs.size === 1) {
      try {
        const seen = new Map(items.map((i) => [i.path, i]));
        const { entries } = await TweakFiles.list([...dirs][0]);
        for (const e of entries) if (!seen.has(e.path)) seen.set(e.path, { path: e.path, dir: e.dir, box: null });
        all = [...seen.values()];
      } catch {}
    }
    if (target !== t) return;
    t.touched = true;
    setPicks(all);
  });
}

// Clicks come from the global hook (like Scrawl's pen): the layer itself is faintly tinted so it takes the
// click and nothing lands in Finder or the app beneath. A press that moves becomes a box; one that doesn't is
// a click, and counts when it's let go.
const BAND_FROM = 5;
function targetPress(e) {
  const t = target;
  if (!t) return;
  if (e.button !== 1) { endTarget(); return; } // a right-click puts it away
  if (t.press) return;
  const p = screen.getCursorScreenPoint(), b = t.pill;
  if (b && t.picks.size && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) { openPicks(); return; }
  const press = t.press = { x: p.x, y: p.y, hit: t.hit, add: !!Platform.cmd(e), range: !!e.shiftKey, band: false, up: false, items: null, base: new Map(t.picks), tick: null };
  askItems(t, p, (items) => {
    press.items = items;
    if (press.up) finishPress(t, press); else if (press.band) drawBand(t, press);
  });
  press.tick = setInterval(() => {
    if (target !== t || t.press !== press) { clearInterval(press.tick); return; }
    const q = screen.getCursorScreenPoint();
    if (!press.band && Math.hypot(q.x - press.x, q.y - press.y) < BAND_FROM) return;
    if (press.band && q.x === press.qx && q.y === press.qy) return;
    press.band = true; press.qx = q.x; press.qy = q.y;
    drawBand(t, press);
  }, 16);
}
function drawBand(t, press) {
  const box = { x: Math.min(press.x, press.qx), y: Math.min(press.y, press.qy), w: Math.abs(press.qx - press.x), h: Math.abs(press.qy - press.y) };
  press.box = box;
  if (t.hit) { t.hit = null; sendTargetHit(); }
  const next = press.add || press.range ? new Map(press.base) : new Map();
  for (const i of press.items || []) {
    const r = i.box;
    if (r.x >= box.x + box.w || r.x + r.w <= box.x || r.y >= box.y + box.h || r.y + r.h <= box.y) continue;
    if (press.add && press.base.has(i.path)) next.delete(i.path); else next.set(i.path, i); // ⌘ flips them, ⇧ adds them
  }
  t.touched = true;
  t.band = box;
  setPicks([...next.values()]);
}
function targetRelease() {
  const t = target, press = t?.press;
  if (!press || press.up) return;
  press.up = true;
  clearInterval(press.tick);
  // A box and a ⇧-click need the list of files, which may still be on its way.
  if (press.items || !(press.band || press.range)) finishPress(t, press);
}
function finishPress(t, press) {
  if (target !== t || t.press !== press) return;
  if (press.band) drawBand(t, press);
  t.press = null;
  t.key = ''; // look under the pointer again
  if (press.band) { t.band = null; sendPicks(); return; }
  const h = press.hit, picks = [...t.picks.values()];
  if (!h) { // a click on nothing lets go of what's picked, and with nothing picked puts the pointer away
    if (press.add || press.range) return;
    if (picks.length) { t.touched = true; setPicks([]); } else endTarget();
    return;
  }
  const me = { path: h.path, dir: !!h.dir, box: h.box };
  if (press.range) {
    t.touched = true;
    // A run, where files sit one under another (a list, a column). Among icons ⇧ just adds, as in Finder.
    const items = press.items || [], a = items.findIndex((i) => i.path === t.anchor), z = items.findIndex((i) => i.path === h.path);
    const run = a >= 0 && z >= 0 && Math.abs(items[a].box.x - items[z].box.x) < 4 && items[z].box.w > items[z].box.h * 2;
    if (!run) t.anchor = h.path;
    setPicks([...picks, ...(run ? items.slice(Math.min(a, z), Math.max(a, z) + 1) : [me])]);
    return;
  }
  if (press.add) {
    t.touched = true;
    t.anchor = h.path;
    setPicks(t.picks.has(h.path) ? picks.filter((i) => i.path !== h.path) : [...picks, me]);
    return;
  }
  if (picks.length > 1 && t.picks.has(h.path)) { openPicks(); return; }
  if (!h.info.ok) { for (const w of t.wins.values()) if (!w.isDestroyed()) w.webContents.send('target:nope'); return; }
  endTarget(true);
  openEditor(h.path, h.box);
}

// ---------- the editor ----------
// One file, or several to edit together (batch.js in the editor).
function openEditor(file, from = null) {
  const files = [].concat(file);
  file = files[0];
  // Already open: bring that window forward instead of a second one.
  if (files.length === 1) for (const w of editors) if (!w.isDestroyed() && !w.files && w.filePath === file) { comeForward(w); return w; }
  const p = from ? { x: Math.round(from.x + from.w / 2), y: Math.round(from.y + from.h / 2) } : screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(p), wa = display.workArea;
  const W = Math.min(1180, wa.width - 40), H = Math.min(780, wa.height - 40);
  const bounds = { x: Math.round(wa.x + (wa.width - W) / 2), y: Math.round(wa.y + (wa.height - H) / 2), width: W, height: H };
  const w = new BrowserWindow({
    ...bounds, minWidth: 880, minHeight: 580,
    // No title bar or traffic lights: the editor draws its own close and hide buttons in its bar.
    // Still resizable, rounded and shadowed like any window; ⌘W and ⌘M (Ctrl on Windows) work from the Window menu.
    frame: false, backgroundColor: '#E4E5F3', show: false,
    // A panel, like Away's and Scrawl's windows: only panels can sit over another app's full-screen Space.
    // An ordinary window there makes macOS swipe you off to a desktop to show it. Windows has no such Spaces, so
    // there it's an ordinary window, with a taskbar button.
    ...(WIN ? {} : { type: 'panel' }), fullscreenable: false, title: path.basename(file),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  setFiles(w, files);
  w.front = null; // the app you were in, to hand the front back to when the editor goes (see editorAway)
  frontApp().then((id) => { w.front = id; });
  editors.add(w);
  // A pop-up over whatever you're in, even a full-screen app: it floats above other apps' windows and stays on
  // the Space you're looking at. (Turning that off later would make macOS carry it, and you, off a full-screen
  // app to a desktop Space.)
  if (!WIN) {
    w.setAlwaysOnTop(true, 'floating');
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }
  w.loadFile(path.join(__dirname, 'edit.html'));
  // Opened from a file on screen: a stand-in grows out of it first, and the window appears where it lands.
  const ghost = from ? growGhost(display, from, bounds) : null;
  let ready = false, landed = !ghost;
  const reveal = () => {
    if (!ready || !landed || w.isDestroyed()) return;
    // Pane coming forward would also take you to the settings window's Space, if it's open on another one
    // (see showAway). Tuck it away; it opens again from the Dock or the Pane menu.
    if (!WIN && settingsWin?.isVisible() && !settingsWin.isFocused()) settingsWin.hide();
    if (ghost) w.setOpacity(0);
    comeForward(w);
    if (ghost) fadeWindow(w, 0, 1, 110, () => { if (!ghost.isDestroyed()) ghost.destroy(); });
  };
  w.once('ready-to-show', () => { ready = true; reveal(); });
  if (ghost) {
    const land = () => { if (!landed) { landed = true; reveal(); } };
    ghost.once('ready-to-show', () => setTimeout(land, 360)); // once the stand-in has finished growing
    setTimeout(land, 1500); // or regardless, if it's slow to appear
  }
  w.on('closed', () => { editors.delete(w); if (ghost && !ghost.isDestroyed()) ghost.destroy(); });
  // Closing (⌘W, its × button) hands the front back first, then closes for real.
  w.on('close', (e) => {
    if (quitting || w.handedBack) return;
    e.preventDefault();
    editorAway(w, () => { if (!w.isDestroyed()) w.destroy(); });
  });
  // Floating only while you're using it: once another app (Finder, say) comes forward, the editor drops to an
  // ordinary window's level so that app can sit over it, and it floats again when you click back into it.
  // Note that app too: it's the one you'd expect to land in when the editor goes.
  w.on('blur', () => {
    if (w.isDestroyed()) return;
    if (!WIN) w.setAlwaysOnTop(false);
    setTimeout(() => frontApp().then((id) => { if (id && !w.isDestroyed()) w.front = id; }), 120);
  });
  if (!WIN) w.on('focus', () => { if (!w.isDestroyed()) w.setAlwaysOnTop(true, 'floating'); });
  return w;
}
// A see-through layer over the screen, where a stand-in of the editor springs out of the file (grow.html).
function growGhost(display, from, to) {
  const d = display.bounds;
  const g = new BrowserWindow({
    ...d, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, show: false, ...PANEL, enableLargerThanScreen: true,
    webPreferences: { backgroundThrottling: false },
  });
  g.setIgnoreMouseEvents(true);
  asBackground(g);
  g.setAlwaysOnTop(true, OVERLAY_LEVEL, 1);
  g.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  const r = (a) => a.map((n) => Math.round(n)).join(',');
  g.loadFile(path.join(__dirname, 'grow.html'), { query: { from: r([from.x - d.x, from.y - d.y, from.w, from.h]), to: r([to.x - d.x, to.y - d.y, to.width, to.height]) } });
  g.once('ready-to-show', () => { if (!g.isDestroyed()) g.showInactive(); });
  setTimeout(() => { if (!g.isDestroyed()) g.destroy(); }, 3000); // never left behind
  return g;
}
// What a window is editing: `filePath`, or with several `files` (and filePath is the first of them).
function setFiles(w, files) {
  const list = [...new Set(files)];
  w.files = list.length > 1 ? list : null;
  w.filePath = list[0];
}
// The file a message is about: one of the window's several, if it names it, or the window's own.
const fileOf = (w, p) => (p == null ? w.filePath : w.files?.includes(p) ? p : null);
// A window's name is its file's. A Mac also keeps the file itself with the window (⌘-click its title).
function nameWindow(w, title, file) {
  w.setTitle(title);
  if (!WIN) w.setRepresentedFilename(file);
}
// It was saved or renamed: the window follows it.
function movedTo(w, src, dest) {
  if (w.files) { w.files = w.files.map((f) => (f === src ? dest : f)); w.filePath = w.files[0]; return; }
  w.filePath = dest; nameWindow(w, path.basename(dest), dest);
}
const editorFor = (e) => [...editors].find((w) => !w.isDestroyed() && w.webContents === e.sender);
// An editor closing or hiding while Pane is in front leaves Pane active with nothing to show, and macOS then
// goes looking for a Pane window: the settings window on another Space, or Pane itself on your next swipe
// between Spaces. Like Jot and Away, hand the front to the app you were in *before* the window goes.
// (Another editor still up takes it instead: it's on every Space, so focusing it moves nothing.)
function editorAway(w, go) {
  w.handedBack = true;
  const other = [...editors].find((o) => o !== w && !o.isDestroyed() && o.isVisible());
  if (!w.isFocused()) return go(); // you're already somewhere else
  if (other) { go(); other.focus(); return; }
  if (!w.front) return go();
  if (WIN) return giveFront(w.front, () => setTimeout(go, 40));
  // Through AppKit, not `tell … to activate`, which needs permission to control that app and fails silently.
  Music.giveFront(w.front).catch(() => {}).finally(() => setTimeout(go, 40));
}
// Spin: Spotify took the front while Pane had it. Pane takes it back only if an editor is up to receive it.
Music.onSelfFront(() => {
  const w = [...editors].find((o) => !o.isDestroyed() && o.isVisible());
  if (!w) return false;
  comeForward(w);
  return true;
});

ipcMain.handle('tweak:load', async (e) => {
  const w = editorFor(e);
  if (!w) return null;
  if (w.files) {
    nameWindow(w, `${w.files.length} files`, '');
    return { batch: true, files: await TweakFiles.meta(w.files, { helper: helperPath() }), formats: TweakFiles.FORMATS, prefs: { copy: settings.tweak.copy, trash: settings.tweak.trash } };
  }
  try {
    const info = await TweakFiles.load(w.filePath, { helper: helperPath() });
    nameWindow(w, info.name, w.filePath);
    return { ...info, prefs: { copy: settings.tweak.copy, trash: settings.tweak.trash } };
  } catch (err) {
    return { error: err.code === 'ENOENT' ? 'That file isn’t there anymore.' : err.message, name: path.basename(w.filePath), path: w.filePath };
  }
});
// Text as a PDF: a hidden page prints it.
async function printPdf(html) {
  const pw = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  try {
    await pw.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await pw.webContents.printToPDF({ pageSize: 'Letter', margins: { marginType: 'custom', top: 0.8, bottom: 0.8, left: 0.8, right: 0.8 } });
  } finally { pw.destroy(); }
}
// Pictures as a PDF, one a page, each page its picture's size: the same way, for Windows.
async function printPictures(list) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pane-tweak-pdf-'));
  const pw = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  try {
    const pages = await Promise.all(list.map(async (p, i) => {
      const { width, height } = nativeImage.createFromBuffer(Buffer.from(p.bytes)).getSize(), k = 72 / (p.dpi || 72);
      await fs.promises.writeFile(path.join(dir, `${i}.png`), Buffer.from(p.bytes));
      return { w: width * k, h: height * k };
    }));
    await fs.promises.writeFile(path.join(dir, 'all.html'), `<!doctype html><style>*{margin:0}img{display:block;width:100%;height:100%}section{overflow:hidden;break-after:page}section:last-child{break-after:auto}${pages.map((p, i) => `@page p${i}{size:${p.w}pt ${p.h}pt;margin:0}#s${i}{page:p${i};width:${p.w}pt;height:${p.h}pt}`).join('')}</style>${pages.map((p, i) => `<section id="s${i}"><img src="${i}.png"></section>`).join('')}`);
    await pw.loadFile(path.join(dir, 'all.html'));
    return await pw.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true, margins: { marginType: 'none' } });
  } finally { pw.destroy(); fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
ipcMain.handle('tweak:save', async (e, job) => {
  const w = editorFor(e);
  if (!w || !job || typeof job.ext !== 'string' || !/^[a-z0-9]{1,10}$/.test(job.ext)) return { error: 'Nothing to save.' };
  // A typed ending (Other…) names the file; `ext` is still the type it's written as.
  // (Among several files, one that had no ending keeps having none.)
  if (job.ending != null && !(job.ending === '' && w.files) && !TweakFiles.ENDING.test(job.ending)) return { error: 'An ending is letters and numbers, up to 15.' };
  const src = fileOf(w, job.path);
  if (!src) return { error: 'That file isn’t open here.' };
  const p = TweakFiles.plan(src, { stem: job.stem, ext: job.ending === '' && w.files ? '' : job.ending || job.ext, copy: !!job.copy });
  const opts = {
    onlyIfSmaller: !!job.onlyIfSmaller,
    trash: settings.tweak.trash, trashItem: (f) => shell.trashItem(f), printPdf, printPictures, helper: helperPath(),
    progress: (v) => { if (!w.isDestroyed()) w.webContents.send('tweak:progress', v); },
  };
  try {
    let dest;
    if (job.kind === 'image') dest = await TweakFiles.saveImage(src, job, p, opts);
    else if (job.kind === 'text') dest = await TweakFiles.saveText(src, job, p, opts);
    else if (job.kind === 'media') { startTrying(w, 'measure'); startTrying(w, 'sample'); dest = await TweakFiles.saveMedia(src, job, p, opts); }
    else if (job.kind === 'zip') dest = await TweakFiles.saveZip(src, job, p, opts);
    else return { error: 'Nothing to save.' };
    if (!dest) return { ok: true, kept: true, path: src, name: path.basename(src), size: fs.statSync(src).size }; // squeezing it didn't help
    // Saved over (or replaced): the window now edits the new file. A copy keeps editing the original.
    if (p.replace) movedTo(w, src, dest);
    if (settings.tweak.copy !== !!job.copy) { settings = { ...settings, tweak: { ...settings.tweak, copy: !!job.copy } }; writeJSON('settings.json', settings); }
    let size = null;
    try { size = fs.statSync(dest).size; } catch {}
    return { ok: true, path: dest, name: path.basename(dest), size, replaced: p.replace, trashed: p.replace && settings.tweak.trash };
  } catch (err) {
    return { error: err.message || 'Saving didn’t work.' };
  }
});
// How big a save would come out, for the Compress card. Pictures are encoded for real (in a temp file) and measured.
ipcMain.handle('tweak:estimate', async (e, job) => {
  if (!editorFor(e) || !job || typeof job.ext !== 'string' || !/^[a-z0-9]{1,10}$/.test(job.ext)) return null;
  try { return { size: await TweakFiles.estimateImage(job, { helper: helperPath(), printPictures }) }; } catch (err) { return { error: err.message }; }
});
// A ZIP's size: of the text as it is now (`text`), or of the file on disk.
ipcMain.handle('tweak:zipEstimate', async (e, { text, level, name } = {}) => {
  const w = editorFor(e);
  if (!w) return null;
  try {
    if (typeof text === 'string') return { size: TweakFiles.zipEstimate(Buffer.from(text, 'utf8'), String(name || 'file'), level) };
    const st = fs.statSync(w.filePath);
    if (!st.isFile()) return null;
    const fd = fs.openSync(w.filePath, 'r');
    const buf = Buffer.alloc(Math.min(st.size, 16 * 1024 * 1024));
    try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    return { size: TweakFiles.zipEstimate(buf, path.basename(w.filePath), level, st.size) };
  } catch (err) { return { error: err.message }; }
});
// A ZIP of the file as it is, beside it (the original stays).
ipcMain.handle('tweak:zip', async (e, { level } = {}) => {
  const w = editorFor(e);
  if (!w) return { error: 'Nothing to zip.' };
  try {
    const dest = TweakFiles.freeName(path.dirname(w.filePath), path.basename(w.filePath), 'zip');
    await TweakFiles.zipInto(dest, w.filePath, level);
    return { ok: true, path: dest, name: path.basename(dest), size: fs.statSync(dest).size };
  } catch (err) { return { error: err.message || 'Couldn’t zip it.' }; }
});
// A video's or song's frame rate and bit rates, for guessing how big a squeezed copy comes out.
ipcMain.handle('tweak:probe', async (e, file) => {
  const w = editorFor(e), src = w && fileOf(w, file);
  if (!src) return null;
  try { return JSON.parse(String(await TweakFiles.run(helperPath(), ['probe', src])).trim().split('\n').pop()); } catch { return null; }
});
// ---------- video compression (movie.js): the types this computer writes, what a setting comes to, a frame of it ----------
// A Mac writes them all. A PC writes H.264, and HEVC and AV1 if its graphics card does: that's found out by making a
// moment of one and reading it back.
let codecs = WIN ? null : Promise.resolve(['hevc', 'hevc-slow', 'h264']);
const codecsWith = (src) => (codecs ??= Promise.all(['hevc', 'av1'].map((codec) =>
  Movie.sample(helperPath(), { input: src, codec, videoBits: 1500000, maxSide: 1280 }, 0.02, { fps: 30 }).then(() => codec, () => null)))
  .then((l) => ['h264', ...l.filter(Boolean)]));
ipcMain.handle('tweak:codecs', (e) => { const w = editorFor(e); return w ? codecsWith(w.filePath) : ['h264']; });
// Each window runs one of each at a time: a new one, a save or closing the window stops the last.
const trying = new WeakMap(); // window -> { measure, sample, piece }: what stops them
function startTrying(w, what) {
  let on = trying.get(w);
  if (!on) { trying.set(w, on = {}); w.once('closed', () => { for (const x of Object.values(on)) x.abort(); }); }
  on[what]?.abort();
  return (on[what] = new AbortController()).signal;
}
ipcMain.handle('tweak:measure', async (e, job) => {
  const w = editorFor(e);
  if (!w) return;
  const signal = startTrying(w, 'measure');
  if (!job) return;
  const { key, base, steps, fps, quick } = job;
  try {
    await Movie.measure(helperPath(), { ...base, input: w.filePath }, steps, { fps, quick, signal, tell: (m) => { if (!signal.aborted && !w.isDestroyed()) w.webContents.send('tweak:measured', { key, ...m }); } });
  } catch (err) { if (!signal.aborted) console.warn('Measuring failed:', err.message); }
});
// Whether the ZIP in this window is a zip bomb. It's unpacked in memory, counted and thrown away; closing the window stops it.
ipcMain.handle('tweak:zipCheck', async (e) => {
  const w = editorFor(e);
  if (!w) return null;
  const signal = startTrying(w, 'zip'), file = w.filePath;
  let told = 0;
  const onProgress = (v) => { if (Date.now() - told < 60 || w.isDestroyed()) return; told = Date.now(); w.webContents.send('tweak:zipChecking', v); };
  try { return await TweakZip.check(file, { signal, onProgress, free: await TweakZip.freeBy(file) }); } catch (err) { return signal.aborted ? null : { error: err.message }; }
});
ipcMain.handle('tweak:sample', async (e, job) => {
  const w = editorFor(e);
  if (!w) return null;
  const signal = startTrying(w, 'sample');
  if (!job) return null;
  try { return await Movie.sample(helperPath(), { ...job.ops, input: w.filePath }, job.at, { fps: job.fps, before: job.before, short: job.short, signal }); } catch (err) { return signal.aborted ? null : { error: err.message }; }
});
ipcMain.handle('tweak:piece', async (e, job) => {
  const w = editorFor(e);
  if (!w) return null;
  const signal = startTrying(w, 'piece');
  if (!job) return null;
  const line = (v) => { if (!signal.aborted && !w.isDestroyed()) w.webContents.send('tweak:piecing', { id: job.id, v }); };
  try { return { bytes: await Movie.piece(helperPath(), { ...job.ops, start: job.start, end: job.end, input: w.filePath }, { signal, line }) }; } catch (err) { return signal.aborted ? null : { error: err.message }; }
});
// A picked part of a picture onto the clipboard (Copy and Cut in the editor).
// (This Electron's clipboard is the async one, in ClipboardItems like the web's: there's no writeImage.)
ipcMain.handle('tweak:copyImage', async (e, bytes) => {
  if (!editorFor(e) || !bytes) return false;
  const png = Buffer.from(bytes);
  if (nativeImage.createFromBuffer(png).isEmpty()) return false;
  try { await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]); return true; } catch (err) { console.warn('Copy failed:', err.message); return false; }
});
// What's on the clipboard, as a PNG, for Paste in the editor: a picture, or a picture file copied in Finder.
ipcMain.handle('tweak:pasteImage', async (e) => {
  if (!editorFor(e)) return null;
  try {
    for (const item of await clipboard.read()) {
      if (item.types.includes('image/png')) return Buffer.from(await (await item.getType('image/png')).arrayBuffer());
      const ft = item.types.find((t) => t === 'text/uri-list' || t.includes('public.file-url'));
      if (ft) {
        const url = String(await (await item.getType(ft)).text()).split(/\r?\n/).find((l) => l.startsWith('file://'));
        const img = url ? nativeImage.createFromPath(fileURLToPath(url)) : null;
        if (img && !img.isEmpty()) return img.toPNG();
      }
    }
  } catch (err) { console.warn('Paste failed:', err.message); }
  return null;
});
// A new name (and maybe ending) for the file or folder in this window, straight away: nothing inside changes.
ipcMain.handle('tweak:rename', async (e, job) => {
  const w = editorFor(e);
  if (!w || !job || typeof job.stem !== 'string') return { error: 'Nothing to rename.' };
  try {
    const dest = await TweakFiles.rename(w.filePath, { stem: job.stem, ext: typeof job.ext === 'string' ? job.ext : undefined });
    w.filePath = dest; nameWindow(w, path.basename(dest), dest);
    return { ok: true, path: dest, name: path.basename(dest) };
  } catch (err) { return { error: err.message || 'Couldn’t rename it.' }; }
});
// "Save a copy" with nothing inside changed: a plain copy, not a rebuilt file. On APFS it's a clone, so even
// a huge video copies at once (and takes no extra space until one of them changes).
ipcMain.handle('tweak:copy', async (e, job) => {
  const w = editorFor(e);
  if (!w || !job || typeof job.ext !== 'string' || !(TweakFiles.ENDING.test(job.ext) || (w.files && !job.ext))) return { error: 'Nothing to copy.' };
  try {
    const src = fileOf(w, job.path);
    if (!src) return { error: 'That file isn’t open here.' };
    const { dest } = TweakFiles.plan(src, { stem: job.stem, ext: job.ext, copy: true });
    await fs.promises.copyFile(src, dest, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
    return { ok: true, path: dest, name: path.basename(dest), size: fs.statSync(dest).size };
  } catch (err) { return { error: err.message || 'Couldn’t copy it.' }; }
});
// A folder's contents, its totals, and Finder's own thumbnails, for the editor's folder views.
const okDir = (p) => typeof p === 'string' && path.isAbsolute(p);
ipcMain.handle('tweak:list', async (e, dir) => {
  if (!editorFor(e) || !okDir(dir)) return { error: 'Not a folder.' };
  try { return await TweakFiles.list(dir); } catch (err) { return { error: err.code === 'EACCES' || err.code === 'EPERM' ? 'Pane isn’t allowed to look in here.' : err.message }; }
});
ipcMain.handle('tweak:stats', async (e, dir) => {
  if (!editorFor(e) || !okDir(dir)) return null;
  try { return await TweakFiles.dirStats(dir); } catch { return null; }
});
ipcMain.handle('tweak:thumb', async (e, file, size = 256) => {
  if (!editorFor(e) || !okDir(file)) return null;
  const px = Math.max(32, Math.min(1024, Math.round(+size || 256)));
  try {
    const img = await nativeImage.createThumbnailFromPath(file, { width: px, height: px });
    if (!img.isEmpty()) return img.toDataURL();
  } catch {}
  try { return (await app.getFileIcon(file, { size: 'large' })).toDataURL(); } catch { return null; }
});
// A song's bytes, for drawing its waveform (decoded in the editor). Long files are skipped.
ipcMain.handle('tweak:bytes', async (e) => {
  const w = editorFor(e);
  if (!w) return null;
  try {
    if (fs.statSync(w.filePath).size > 80 * 1024 * 1024) return null;
    const b = await fs.promises.readFile(w.filePath);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  } catch { return null; }
});
// One frame of a video, saved as a picture beside it.
ipcMain.handle('tweak:frame', async (e, at, file) => {
  const w = editorFor(e), src = w && fileOf(w, file);
  if (!src) return null;
  const sec = Math.max(0, Number(at) || 0);
  const mm = `${Math.floor(sec / 60)}m${String(Math.floor(sec % 60)).padStart(2, '0')}s`;
  const dest = TweakFiles.freeName(path.dirname(src), `${TweakFiles.stem(src)} frame ${mm}`, 'png');
  try {
    const out = await TweakFiles.run(helperPath(), ['frame', src, String(sec), dest]);
    if (!String(out).includes('"ok"')) throw new Error('Couldn’t grab that frame.');
    return { ok: true, path: dest, name: path.basename(dest) };
  } catch (err) { return { error: err.message }; }
});
// ---------- several files in one window (batch.js) ----------
// One of them, read for the editor the way a window of its own would get it.
ipcMain.handle('tweak:read', async (e, file) => {
  const w = editorFor(e), src = w && file && fileOf(w, file);
  if (!src) return { error: 'That file isn’t open here.' };
  try { return await TweakFiles.load(src, { helper: helperPath() }); } catch (err) { return { error: err.code === 'ENOENT' ? 'That file isn’t there anymore.' : err.message }; }
});
// New names for many at once: [{ path, stem, ext }]. Answers with where each one ended up.
ipcMain.handle('tweak:renameAll', async (e, list) => {
  const w = editorFor(e);
  if (!w?.files || !Array.isArray(list)) return [];
  const out = await TweakFiles.renameAll(list.filter((j) => j && w.files.includes(j.path) && typeof j.stem === 'string'));
  const to = new Map(out.filter((r) => r.ok).map((r) => [r.from, r.path])); // all together: names may have traded places
  w.files = w.files.map((f) => to.get(f) || f);
  w.filePath = w.files[0];
  return out;
});
// Everything in one ZIP, or a ZIP of each, beside the files. The files stay as they are.
ipcMain.handle('tweak:zipAll', async (e, { level, each } = {}) => {
  const w = editorFor(e);
  if (!w?.files) return { error: 'Nothing to zip.' };
  try {
    if (!each) {
      const dest = TweakFiles.freeName(path.dirname(w.files[0]), 'Archive', 'zip');
      await TweakFiles.zipMany(dest, w.files, level);
      return { ok: true, path: dest, name: path.basename(dest), size: fs.statSync(dest).size, count: 1 };
    }
    let last = null, size = 0;
    for (const [i, f] of w.files.entries()) {
      last = TweakFiles.freeName(path.dirname(f), path.basename(f), 'zip');
      await TweakFiles.zipMany(last, [f], level);
      size += fs.statSync(last).size;
      if (!w.isDestroyed()) w.webContents.send('tweak:progress', (i + 1) / w.files.length);
    }
    return { ok: true, path: last, name: path.basename(last), size, count: w.files.length };
  } catch (err) { return { error: err.message || 'Couldn’t zip them.' }; }
});
// Taking some out of the window (they stay on disk), or opening one in a window of its own.
ipcMain.on('tweak:drop', (e, gone) => {
  const w = editorFor(e);
  if (!w?.files || !Array.isArray(gone)) return;
  const left = w.files.filter((f) => !gone.includes(f));
  if (left.length) { w.files = left; w.filePath = left[0]; }
});
ipcMain.on('tweak:openOne', (e, file) => { const w = editorFor(e); if (w?.files?.includes(file)) openEditor(file); });

// The editor's own window buttons (it has no title bar).
ipcMain.on('tweak:window', (e, what) => {
  const w = editorFor(e);
  if (!w) return;
  if (what === 'close') w.close();
  else if (what === 'hide' && WIN) w.minimize();
  else if (what === 'hide') editorAway(w, () => { w.handedBack = false; if (!w.isDestroyed()) w.hide(); }); // a panel can't go to the Dock; clicking Pane's Dock icon brings it back
});
ipcMain.on('tweak:reveal', (e, file) => {
  const w = editorFor(e);
  if (!w || typeof file !== 'string' || !path.isAbsolute(file)) return;
  if (!WIN) w.setAlwaysOnTop(false); // so the Finder window opens over the editor, not behind it
  shell.showItemInFolder(file);
});
// The bar's Delete button: the file (or folder) goes to the Trash, after asking. It can be put back from there.
ipcMain.handle('tweak:trash', async (e) => {
  const w = editorFor(e);
  if (!w) return { error: 'Nothing to delete.' };
  const many = w.files?.length, name = many ? `${many} files` : path.basename(w.filePath);
  const r = await dialog.showMessageBox(w, { type: 'warning', buttons: [say('Move to Trash'), 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, title: 'Tweak',
    message: `Move ${many ? `all ${name}` : `“${name}”`} to ${say('the Trash')}?`, detail: `You can put ${many ? 'them' : 'it'} back from ${WIN ? 'the Recycle Bin' : 'the Trash in the Dock'}.` });
  if (r.response !== 0) return { canceled: true };
  if (many) {
    const left = [];
    let why = '';
    for (const f of w.files) { try { await shell.trashItem(f); } catch (err) { left.push(f); why = err.message; } }
    if (left.length) { w.files = left; w.filePath = left[0]; return { error: `${left.length} of ${name} couldn’t be moved to ${say('the Trash')}. ${why}`, reload: true }; }
    return { ok: true, name };
  }
  try { await shell.trashItem(w.filePath); return { ok: true, name }; } catch (err) { return { error: err.message || say('Couldn’t move it to the Trash.') }; }
});
// Open a different file in this window (from the editor's Open button or a file dropped on it).
ipcMain.handle('tweak:swap', async (e, file) => {
  const w = editorFor(e);
  if (!w) return false;
  let next = [].concat(file ?? []).filter((f) => typeof f === 'string' && path.isAbsolute(f) && fs.existsSync(f));
  if (!next.length) {
    const r = await dialog.showOpenDialog(w, { properties: PICK });
    if (r.canceled || !r.filePaths[0]) return false;
    next = r.filePaths;
  }
  setFiles(w, next);
  return true;
});
// Windows' own window for this takes files or folders, not both. (A folder can still be pointed at, or dropped in.)
const PICK = WIN ? ['openFile', 'multiSelections'] : ['openFile', 'openDirectory', 'multiSelections'];
async function chooseAndEdit(parent) {
  const r = await dialog.showOpenDialog(parent && !parent.isDestroyed() ? parent : undefined, { properties: PICK, title: 'Pick files to tweak', message: 'Pick files or a folder to tweak' });
  if (!r.canceled && r.filePaths[0]) openEditor(r.filePaths);
}
ipcMain.on('tweak:choose', () => chooseAndEdit(settingsWin));
ipcMain.on('tweak:try', () => { if (settings.tweak.enabled && !target) startTarget(); });
ipcMain.on('tweak:prefs', (e, patch) => {
  if (!editorFor(e) || !patch) return;
  const next = { ...settings.tweak };
  if ('copy' in patch) next.copy = !!patch.copy;
  settings = { ...settings, tweak: cleanTweak(next) };
  writeJSON('settings.json', settings);
  settingsWin?.webContents.send('settings:changed', settings);
});
function setTweakEnabled(on) {
  settings = { ...settings, tweak: { ...settings.tweak, enabled: !!on } };
  if (!on) endTarget();
  writeJSON('settings.json', settings);
  buildMenu();
  settingsWin?.webContents.send('settings:changed', settings);
}

// ---------- Debug: what's slowing your Mac down, and fixes you can click ----------
// Press Debug's shortcut (⌃⌘B to start), or double-tap or hold its key, and a small panel opens over
// everything, on the app you were in. It shows how busy the Mac is (CPU, memory, battery, storage), which
// apps are behind it, and fixes for what it finds. Its − folds it into a little pill that keeps watching.
// It never takes the keyboard when it opens, so the app you're looking at stays the one in front.
const DebugStats = require('./debug-stats.js');
DebugStats.setIconLoader(async (p) => {
  try {
    const img = await nativeImage.createThumbnailFromPath(p, { width: 64, height: 64 });
    if (!img.isEmpty()) return img.toDataURL();
  } catch {}
  return (await app.getFileIcon(p, { size: 'normal' })).toDataURL();
});
// Per-app disk numbers come from Tweak's helper (proc_pid_rusage). Found once, built once while working on Pane.
let debugHelper;
DebugStats.setHelper(() => {
  if (debugHelper === undefined) { const p = helperPath(); debugHelper = fs.existsSync(p) ? p : null; }
  return debugHelper;
});
let dbg = null; // { win, front, mini, timer, busy, closing }
let debugBinding = false; // the settings window is listening for Debug's shortcut
const DEBUG_W = 372; // the panel's width at medium size (its card plus room for the shadow), before zoom

function cleanDebug(d) {
  const out = { ...DEFAULTS.debug, ...d };
  if (!WAYS.includes(out.mode)) out.mode = DEFAULTS.debug.mode;
  if (!DEBUG_ZOOM[out.size]) out.size = DEFAULTS.debug.size;
  out.refresh = Number(out.refresh);
  if (!DEBUG_REFRESH.includes(out.refresh)) out.refresh = DEFAULTS.debug.refresh;
  if (!['app', 'mac'].includes(out.start)) out.start = DEFAULTS.debug.start;
  if (!['corner', 'pointer', 'last'].includes(out.place)) out.place = DEFAULTS.debug.place;
  if (d?.placeV !== 2) { out.place = 'pointer'; out.placeV = 2; } // it used to open in the corner
  if (d?.modeV !== 2) { out.mode = 'shortcut'; out.modeV = 2; } // it used to start on a double-tap
  if (!(out.at && Number.isFinite(out.at.x) && Number.isFinite(out.at.y))) out.at = null;
  out.confirm = out.confirm !== false;
  out.key = asCombo(out.key);
  return out;
}
function debugBlocked() {
  return !settings.debug.enabled || !!activeTool || !!pen || menu.open || spin.open || !!spinTimer || !!away || !!target ||
    !!binding || choosingShortcut() || toolsBusy();
}
function toggleDebug() {
  if (dbg) closeDebug();
  else if (!debugBlocked()) openDebug();
}
const debugBy = (mode) => ({
  key: () => settings.debug.key,
  on: () => settings.debug.enabled && settings.debug.mode === mode,
  fire: toggleDebug,
});
const debugTap = doubleTap(debugBy('double')), debugHold = holdKey(debugBy('hold'));

// Where it opens: the top-right corner of the screen you're on, by the pointer, or where you left it.
function debugSpot(w, h, near) {
  const p = near || screen.getCursorScreenPoint();
  const at = settings.debug.at;
  if (!near && settings.debug.place === 'last' && at) {
    const d = screen.getDisplayNearestPoint(at);
    const wa = d.workArea;
    return { x: Math.round(Math.min(Math.max(at.x, wa.x), wa.x + wa.width - w)), y: Math.round(Math.min(Math.max(at.y, wa.y), wa.y + wa.height - 120)) };
  }
  const wa = screen.getDisplayNearestPoint(p).workArea;
  if (near || settings.debug.place === 'pointer') {
    return { x: Math.round(Math.min(Math.max(p.x - w / 2, wa.x + 4), wa.x + wa.width - w - 4)), y: Math.round(Math.min(Math.max(p.y + 14, wa.y + 4), wa.y + wa.height - h - 4)) };
  }
  return { x: wa.x + wa.width - w - 6, y: wa.y + 6 };
}

async function openDebug(near, focusApp = null) {
  if (dbg) {
    if (!dbg.win.isDestroyed()) { dbg.win.showInactive(); if (focusApp) dbg.win.webContents.send('debug:focus', focusApp.bundle || focusApp.name); }
    return;
  }
  const zoom = DEBUG_ZOOM[settings.debug.size];
  const w0 = Math.round(DEBUG_W * zoom), h0 = Math.round(460 * zoom);
  const d = { win: null, front: null, mini: false, timer: null, busy: false, closing: false, shown: false };
  dbg = d;
  buildMenu();
  DebugStats.warm(); // per-app memory takes a moment to read: start now, while the panel loads
  const front = focusApp || await DebugStats.frontApp().catch(() => null);
  if (dbg !== d) return;
  d.front = front && front.pid !== process.pid ? front : null;
  const { x, y } = debugSpot(w0, h0, near);
  const w = jotPanel({ x, y, width: w0, height: h0, focusable: true });
  d.win = w;
  w.setAlwaysOnTop(true, OVERLAY_LEVEL, 1);
  w.loadFile(path.join(__dirname, 'debug.html'));
  w.webContents.on('did-finish-load', () => { if (!w.isDestroyed()) w.webContents.setZoomFactor(DEBUG_ZOOM[settings.debug.size]); });
  // It shows once the page has measured itself (debug:fit), so it never appears at a guessed size with its
  // bottom cut off. A moment later regardless, in case that never comes.
  w.once('ready-to-show', () => setTimeout(() => showDebug(d), 1200));
  // Dragged somewhere: remember it, for "where you left it".
  w.on('moved', () => {
    if (w.isDestroyed()) return;
    const b = w.getBounds();
    settings = { ...settings, debug: { ...settings.debug, at: { x: b.x, y: b.y } } };
    writeJSON('settings.json', settings);
  });
  w.on('closed', () => { if (dbg === d) { clearTimeout(d.timer); dbg = null; buildMenu(); } });
  // Hidden by macOS (not by closing it): bring it straight back.
  w.on('hide', () => setTimeout(() => { if (dbg === d && !d.closing) keepDebugAround(d); }, 60));
  w.on('blur', () => keepDebugAround(d));
  debugTick();
}
// Close it: the panel shrinks and fades, then goes. (It never hands the keyboard back to another app on its
// way out, since bringing that app forward made macOS slide over to its Space.)
function closeDebug() {
  const d = dbg;
  if (!d) return;
  dbg = null;
  clearTimeout(d.timer);
  buildMenu();
  const w = d.win;
  if (!w || w.isDestroyed()) return;
  const bye = () => { if (!w.isDestroyed()) w.destroy(); };
  // Not on screen yet, or Pane is quitting: just go. Otherwise it plays its way out first.
  if (!d.shown || quitting) { bye(); return; }
  w.setIgnoreMouseEvents(true);
  w.webContents.ipc.once('debug:gone', bye);
  w.webContents.send('debug:leave');
  setTimeout(bye, 500);
}
// How hot macOS says the Mac is ('nominal' | 'fair' | 'serious' | 'critical'). The only reading that works
// on Apple silicon, where pmset has nothing to say.
const thermalState = () => { try { return powerMonitor.getCurrentThermalState?.() || null; } catch { return null; } };
// The screen the panel is on: its refresh rate (what FPS is measured against) and size.
function debugDisplay(w) {
  try {
    const s = w && !w.isDestroyed() ? screen.getDisplayMatching(w.getBounds()) : screen.getPrimaryDisplay();
    return { hz: Math.round(s.displayFrequency) || null, width: Math.round(s.size.width * s.scaleFactor), height: Math.round(s.size.height * s.scaleFactor), count: screen.getAllDisplays().length };
  } catch { return null; }
}
// One look, sent to the panel, then the next one after the chosen pause (slower while folded up).
async function debugTick() {
  const d = dbg;
  if (!d || d.busy) return;
  clearTimeout(d.timer);
  d.busy = true;
  try {
    const snap = await DebugStats.sample({ selfPid: process.pid, thermal: thermalState(), display: debugDisplay(d.win) });
    const plugin = live.get('plugin');
    snap.plugins = plugin?.debugList() || []; // Debug shows what each plugin is doing
    snap.pluginOn = !!plugin && settings.plugin.enabled;
    if (dbg === d && d.win && !d.win.isDestroyed()) d.win.webContents.send('debug:data', snap);
  } catch (err) {
    console.warn('Debug sample failed:', err.message);
  }
  d.busy = false;
  if (dbg !== d) return;
  d.timer = setTimeout(debugTick, (d.mini ? Math.max(5, settings.debug.refresh) : settings.debug.refresh) * 1000);
}
function showDebug(d) {
  if (d.shown || dbg !== d || !d.win || d.win.isDestroyed()) return;
  d.shown = true;
  d.win.showInactive();
  keepDebugAround(d);
  d.win.webContents.send('debug:shown');
}
// Debug (panel or pill) stays put while you swipe between Spaces and full-screen apps. Joining every Space
// once isn't enough: macOS can drop a panel from the other Spaces once it's been shown or clicked, and orders
// it out when Pane stops being the active app. So it joins again each time it's shown, and after every Space
// change it's put back (without taking the keyboard) if macOS hid it.
function keepDebugAround(d) {
  const w = d?.win;
  if (!w || w.isDestroyed() || dbg !== d || !d.shown) return;
  joinSpaces(w);
  w.setAlwaysOnTop(true, OVERLAY_LEVEL, 1);
  if (!w.isVisible()) w.showInactive();
}
if (process.platform === 'darwin') {
  try {
    systemPreferences.subscribeWorkspaceNotification('NSWorkspaceActiveSpaceDidChangeNotification', () => {
      keepDebugAround(dbg);
      setTimeout(() => keepDebugAround(dbg), 250); // the swipe's animation can hide it again on its way
    });
  } catch {}
}
function debugSettingsChanged() {
  if (!dbg?.win || dbg.win.isDestroyed()) return;
  dbg.win.webContents.setZoomFactor(DEBUG_ZOOM[settings.debug.size]);
  dbg.win.webContents.send('debug:settings', settings.debug);
  debugTick();
}
function setDebugEnabled(on) {
  settings = { ...settings, debug: { ...settings.debug, enabled: !!on } };
  if (!on) closeDebug();
  writeJSON('settings.json', settings);
  registerShortcuts();
  buildMenu();
  settingsWin?.webContents.send('settings:changed', settings);
}
const fromDebug = (e) => dbg?.win && !dbg.win.isDestroyed() && e.sender === dbg.win.webContents;

ipcMain.handle('debug:init', () => ({ settings: settings.debug, front: dbg?.front || null, self: process.pid }));
// The panel's size, in page pixels. It stays pinned by the edge nearest the screen's side, so folding it
// up in the top-right corner leaves the pill in the corner.
ipcMain.on('debug:fit', (e, size) => {
  if (!fromDebug(e) || !size || !(size.w > 40 && size.w < 900 && size.h > 30 && size.h < 1400)) return;
  const w = dbg.win, b = w.getBounds();
  const zoom = DEBUG_ZOOM[settings.debug.size];
  const wa = screen.getDisplayMatching(b).workArea;
  const width = Math.ceil(size.w * zoom), height = Math.min(Math.ceil(size.h * zoom), wa.height - 8);
  const right = b.x + b.width / 2 > wa.x + wa.width / 2;
  const x = Math.round(Math.max(wa.x, Math.min(right ? b.x + b.width - width : b.x, wa.x + wa.width - width)));
  const y = Math.round(Math.max(wa.y, Math.min(b.y, wa.y + wa.height - height)));
  w.setBounds({ x, y, width, height });
  if (!dbg.shown && size.ready) setTimeout(() => dbg && showDebug(dbg), 30); // its first look is drawn and sized: now it can appear
});
ipcMain.on('debug:mini', (e, on) => { if (fromDebug(e)) { dbg.mini = !!on; keepDebugAround(dbg); if (!on) debugTick(); } });
// The pill is dragged by the page itself (anywhere on it, not just its handle): it sends where the
// pointer is on screen, and the window follows, kept on a screen. Where it ends up is remembered.
ipcMain.on('debug:drag', (e, phase, p) => {
  if (!fromDebug(e)) return;
  const w = dbg.win;
  if (phase === 'start') { const b = w.getBounds(); dbg.drag = { x: b.x, y: b.y, px: p?.x, py: p?.y }; return; }
  const g = dbg.drag;
  if (!g || !p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
  if (phase === 'move') {
    const b = w.getBounds();
    const x = Math.round(g.x + p.x - g.px), y = Math.round(g.y + p.y - g.py);
    const wa = screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea;
    w.setPosition(Math.max(wa.x - b.width + 40, Math.min(x, wa.x + wa.width - 40)), Math.max(wa.y, Math.min(y, wa.y + wa.height - 30)));
  } else if (phase === 'end') {
    dbg.drag = null;
    const b = w.getBounds();
    settings = { ...settings, debug: { ...settings.debug, at: { x: b.x, y: b.y } } };
    writeJSON('settings.json', settings);
  }
});
ipcMain.on('debug:close', (e) => { if (fromDebug(e)) closeDebug(); });
ipcMain.on('debug:refresh', (e) => { if (fromDebug(e)) debugTick(); });
ipcMain.on('debug:openSettings', (e) => {
  if (!fromDebug(e) || !settingsWin) return;
  openPage('debug');
});
ipcMain.handle('debug:fix', async (e, kind, target) => {
  if (!fromDebug(e) || typeof kind !== 'string') return { ok: false, message: 'Couldn’t run that.' };
  const app0 = target && Number.isInteger(target.pid) ? { pid: target.pid, exe: typeof target.exe === 'string' ? target.exe : null } : null;
  const result = await DebugStats.fix(kind, app0, { shell, selfPid: process.pid }).catch((err) => ({ ok: false, message: err.message }));
  setTimeout(debugTick, 600); // show what changed
  return result;
});
// The settings page's "Right now" line: one look at the whole Mac, boiled down.
ipcMain.handle('debug:health', async () => {
  try { return (await DebugStats.sample({ selfPid: process.pid, thermal: thermalState() })).health; } catch { return null; }
});
ipcMain.on('debug:try', () => {
  if (!settings.debug.enabled) return;
  if (dbg) { closeDebug(); return; }
  const b = settingsWin?.getBounds();
  openDebug(b ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + 60) } : undefined);
});

// ---------- which tools are in Pane ----------
// Six come with Pane, and more can be downloaded (toolbox.js). Any of them can be taken out on the More page,
// and put back from there.
//
// Out means unloaded. A tool that comes with Pane lets go of its keys, windows, timers and menu items, and
// takes nothing until it's back (its code is part of the app, so adding it again needs no download). A
// downloaded one also leaves memory and the disk. Settings, notes and drawings are kept either way.
const live = new Map(); // downloaded tools that are running: id -> what its start() returned, plus `clean` and `drop`
const getting = new Map(); // id -> { progress, error } while one is being downloaded, or after it failed
const leaving = new Set(); // on their way out
const hasTool = (id) => (Tools.find(id)?.builtin ? !settings.removed.includes(id) : live.has(id));
const toolsBusy = () => [...live.values()].some((t) => t.busy?.());
const firstPage = () => Tools.TOOLS.find((t) => hasTool(t.id))?.id || 'more';

const toolOn = (id) => (id === 'scrawl' ? settings.enabled : settings[id]?.enabled !== false);
function setToolOn(id, on) {
  const set = { scrawl: setEnabled, spin: setSpinEnabled, jot: setJotEnabled, tweak: setTweakEnabled, debug: setDebugEnabled }[id];
  if (set) { set(on); return; }
  settings = { ...settings, [id]: { ...settings[id], enabled: !!on } };
  if (id === 'away' && !on && away) hideAway();
  live.get(id)?.changed?.();
  writeJSON('settings.json', settings);
  registerShortcuts();
  buildMenu();
  settingsWin?.webContents.send('settings:changed', settings);
}

// For the settings window: where every tool stands.
function toolList() {
  return Tools.TOOLS.map((t) => {
    const g = getting.get(t.id);
    const here = hasTool(t.id);
    const waiting = here && t.id === 'jot' ? notes.length : 0;
    return {
      id: t.id,
      state: leaving.has(t.id) ? 'leaving' : here ? 'in' : g && !g.error ? 'getting' : 'out',
      on: here && toolOn(t.id),
      progress: g?.progress || 0,
      error: g?.error || '',
      size: t.builtin ? 0 : Toolbox.sizeOf(t.id),
      note: waiting ? `${waiting === 1 ? 'Your reminder waits' : `Your ${waiting} reminders wait`} until Jot is back.` : live.get(t.id)?.note?.() || '',
    };
  });
}
function toolsChanged() {
  writeJSON('settings.json', settings);
  registerShortcuts();
  buildMenu();
  broadcast();
  settingsWin?.webContents.send('settings:changed', settings);
  settingsWin?.webContents.send('tools:changed', toolList());
}
function openPage(id) {
  if (!settingsWin) return;
  settingsWin.webContents.send('page:show', id);
  comeForward(settingsWin);
}

// What a downloaded tool may use from Pane. `drop` takes back everything it was given.
function paneFor(id, clean) {
  const handles = [], listens = [];
  return {
    api: {
      settings: () => settings[id],
      save: (patch) => { settings = { ...settings, [id]: clean({ ...settings[id], ...patch }) }; writeJSON('settings.json', settings); },
      readJSON, writeJSON,
      ipc: {
        handle: (ch, fn) => { ipcMain.handle(ch, fn); handles.push(ch); },
        on: (ch, fn) => { ipcMain.on(ch, fn); listens.push([ch, fn]); },
      },
      page: (name, query) => Toolbox.pageUrl(id, name, query),
      files: (fn) => Toolbox.provide(id, fn), // answers for pane://<id>/… addresses that aren't files of the tool itself
      preload: path.join(__dirname, 'preload.js'),
      LEVEL: OVERLAY_LEVEL,
      PANEL, asBackground, trusted, // what a window that isn't one of Pane's real ones is made of; whether Pane can hear keys
      panel: jotPanel, joinSpaces, fadeWindow, helperPath,
      Platform, System, // Mac or Windows: the words and keys, and what's asked of each
      footprints: DebugStats.footprints,
      // Something else is in hand: another tool is open, or a key is being chosen.
      busy: () => !!activeTool || !!pen || menu.open || spin.open || !!spinTimer || !!away || !!target || !!binding || choosingShortcut(),
      clearScreen: () => { if (menu.open) closeMenu(false); cancelSpin(); endTarget(); },
      menuChanged: buildMenu,
      window: () => (settingsWin && !settingsWin.isDestroyed() ? settingsWin : null),
      // Keys it holds from every app, beside its shortcut. Answers with the ids of any another app already has.
      shortcuts: (list) => { toolKeys.set(id, list); registerShortcuts(); return choosingShortcut() || !settings[id].enabled ? [] : list.filter((k) => !k.on).map((k) => k.id); },
      shortcutOf: (accelerator) => SHORTCUT_NAME[shortcutClash('', { accelerator })], // the tool whose shortcut it is
      choosing: (on) => chooseShortcut(id, on), // keys are being chosen in one of its windows
      canDebug: () => hasTool('debug') && settings.debug.enabled,
      openDebug,
      openPage: () => openPage(id), // its page in the settings window
      quitting: () => quitting,
      // Turns the tool itself on or off, the way its page's button does (Pulse's own key does this).
      setOn: (on) => { if (hasTool(id)) { setToolOn(id, !!on); settingsWin?.webContents.send('tools:changed', toolList()); } },
    },
    drop: () => {
      toolKeys.delete(id);
      for (const ch of handles) ipcMain.removeHandler(ch);
      for (const [ch, fn] of listens) ipcMain.removeListener(ch, fn);
    },
  };
}
// Runs a tool whose files are on this Mac and check out. False if they aren't, or don't.
function startTool(id) {
  if (live.has(id)) return true;
  const bytes = Toolbox.read(id);
  if (!bytes) return false;
  let pane = null;
  try {
    const tool = Toolbox.load(id, bytes);
    settings = { ...settings, [id]: tool.clean(settings[id]) };
    pane = paneFor(id, tool.clean);
    const t = tool.start(pane.api);
    // `shortcut` opens it (or whatever it does) from its keys, a double-tap or a held key. `toggle` is the same for a tool
    // that hears its own shortcut and can turn itself back on (Pulse).
    const act = t.shortcut || t.toggle;
    live.set(id, { ...t, act, clean: tool.clean, drop: pane.drop });
    const by = (mode) => ({
      key: () => settings[id].key,
      on: () => (!!t.toggle || settings[id].enabled) && settings[id].mode === mode && !binding && !choosingShortcut() && !away && !target && !activeTool,
      fire: () => live.get(id)?.act(),
    });
    if (act) liveTaps.set(id, [doubleTap(by('double')), ...(t.held ? [] : [holdKey(by('hold'))])]);
    if (t.shortcut) { SHORTCUT_NAME[id] = Tools.find(id).name; shortcutOn[id] = shortcutBinding[id] = false; }
    return true;
  } catch (err) {
    console.warn(`${id} didn’t start:`, err);
    pane?.drop();
    Toolbox.unload(id);
    return false;
  }
}
// As Pane opens: every downloaded tool that's meant to be here. One whose files are missing, or changed with
// an update of Pane, is downloaded again first.
function startTools() {
  if (!Array.isArray(settings.added)) {
    // Plugin used to come with Pane. If you've plugged into an app, it stays in Pane (and gets downloaded).
    const safety = readJSON('plugin-safety.json', {}) || {};
    settings.added = (readJSON('plugins.json', []) || []).length || safety.cont?.length || safety.unbg?.length ? ['plugin'] : [];
  }
  settings.added = settings.added.filter((id) => Tools.find(id) && !Tools.find(id).builtin);
  for (const id of settings.added) { if (startTool(id)) { settleKey(`${id}Key`); settleShortcut(id); } else bringBack(id); }
}
// Keeps trying, less and less often, until the download works or you take the tool out.
async function bringBack(id, wait = 30000) {
  if (!settings.added.includes(id) || live.has(id) || quitting) return;
  const r = await addTool(id, settings[id]?.enabled !== false);
  if (!r.ok) setTimeout(() => bringBack(id, Math.min(wait * 2, 30 * 60000)), wait);
}

async function addTool(id, on = true) {
  const t = Tools.find(id);
  if (!t || leaving.has(id)) return { ok: false };
  if (hasTool(id)) return { ok: true };
  if (t.builtin) {
    settings = { ...settings, removed: settings.removed.filter((x) => x !== id) };
    if (id === 'scrawl' || id === 'spin') createOverlays();
  } else {
    if (getting.has(id) && !getting.get(id).error) return { ok: false }; // already on its way
    getting.set(id, { progress: 0, error: '' });
    settingsWin?.webContents.send('tools:changed', toolList());
    let sent = 0;
    try {
      await Toolbox.download(id, (p) => {
        getting.set(id, { progress: p, error: '' });
        if (Date.now() - sent > 60) { sent = Date.now(); settingsWin?.webContents.send('tools:changed', toolList()); }
      });
      if (!startTool(id)) throw new Error(`${t.name} downloaded but didn’t start. Reopen Pane and try again.`);
      getting.delete(id);
    } catch (err) {
      getting.set(id, { progress: 0, error: err.message });
      settingsWin?.webContents.send('tools:changed', toolList());
      return { ok: false, message: err.message };
    }
    settings = { ...settings, added: [...new Set([...settings.added, id])] };
  }
  // It comes in turned on (or, downloaded again by itself, the way you had it). If another tool took one of its keys meanwhile, it moves to a free one and says so.
  const moved = [];
  for (const which of Object.keys(KEY_LABEL)) {
    if (toolOf(which) !== id) continue;
    const line = settleKey(which);
    if (line) moved.push([{ hotkey: 'keycaption', drawKey: 'keycaption' }[which] || `${id}Caption`, line]);
  }
  const line = settleShortcut(id);
  if (line) moved.push([id === 'scrawl' ? 'keycaption' : `${id}Caption`, line]);
  setToolOn(id, on);
  toolsChanged();
  if (moved.length) setTimeout(() => settingsWin?.webContents.send('keys:moved', moved), 300);
  return { ok: true };
}

async function removeTool(id) {
  const t = Tools.find(id);
  if (!t || leaving.has(id)) return { ok: false };
  // One that's still trying to download: stop wanting it.
  if (!hasTool(id)) {
    if (!t.builtin) { settings = { ...settings, added: settings.added.filter((x) => x !== id) }; toolsChanged(); }
    return { ok: true };
  }
  const tool = live.get(id);
  if (tool) {
    leaving.add(id);
    settingsWin?.webContents.send('tools:changed', toolList());
    const r = await tool.leave?.().catch((err) => ({ ok: false, message: err.message }));
    if (r && !r.ok) { leaving.delete(id); settingsWin?.webContents.send('tools:changed', toolList()); return r; }
    try { await tool.stop?.(); } catch (err) { console.warn(`${id} didn’t stop cleanly:`, err); }
    tool.drop();
    live.delete(id);
    liveTaps.delete(id);
    delete SHORTCUT_NAME[id]; delete shortcutOn[id]; delete shortcutBinding[id];
    Toolbox.unload(id);
    Toolbox.remove(id);
    leaving.delete(id);
    settings = { ...settings, added: settings.added.filter((x) => x !== id) };
  } else {
    setToolOn(id, false); // puts away whatever it had open
    if (id === 'jot') for (const [nid] of [...toasts]) { const n = notes.find((x) => x.id === nid); if (n) n.showing = false; dropToast(nid); }
    settings = { ...settings, removed: [...settings.removed, id] };
    if (!hasTool('scrawl') && !hasTool('spin')) createOverlays(); // takes the drawing layers down
  }
  if (settings.page === id) settings = { ...settings, page: 'more' };
  toolsChanged();
  return { ok: true };
}
ipcMain.handle('tools:list', () => toolList());
ipcMain.handle('tools:add', (_e, id) => addTool(String(id)));
ipcMain.handle('tools:remove', (_e, id) => removeTool(id));
ipcMain.handle('tools:on', (_e, id, on) => { if (hasTool(id)) setToolOn(id, !!on); settingsWin?.webContents.send('tools:changed', toolList()); });
// A downloaded tool's page for the settings window. Its script is loaded from pane://<id>/page.js.
ipcMain.handle('tools:page', (_e, id) => (live.has(id) ? { html: Toolbox.text(id, 'page.html'), css: Toolbox.text(id, 'page.css'), script: Toolbox.pageUrl(id, 'page.js') } : null));
ipcMain.on('tools:source', (_e, id) => {
  const t = Tools.find(id);
  if (t) shell.openExternal(`https://github.com/${Toolbox.REPO}/${t.source.endsWith('/') ? 'tree' : 'blob'}/main/${t.source.replace(/\/$/, '')}`);
});
// From Debug: open an app's plugin, or plug it in.
ipcMain.handle('debug:plugin', (e, kind, a) => {
  const plugin = live.get('plugin');
  if (!fromDebug(e) || !plugin) return { ok: false };
  const b = dbg?.win?.getBounds();
  return plugin.fromDebug(kind, a, b ? { x: b.x - 20, y: b.y + 80 } : null);
});

// ---------- Windows: by the clock ----------
// Where a Mac has a menu bar and a Dock icon, Windows has a small icon by the clock with a menu of Pane's own,
// and no picture-taking tool that hands its picture over, so Pane brings one (win-ui.js).
const AT_LOGIN = '--at-login';
const WinUI = Platform.isWin ? require('./win-ui.js')({
  tools: toolMenus,
  setOn: (id, on) => { if (hasTool(id)) { setToolOn(id, on); settingsWin?.webContents.send('tools:changed', toolList()); } },
  settings: () => showSettings(),
  more: () => openPage('more'),
  checkUpdate: () => Updater.check({ manual: true }),
  seen: { get: () => !!settings.trayTold, set: () => { settings = { ...settings, trayTold: true }; writeJSON('settings.json', settings); } },
  PANEL, asBackground, LEVEL: OVERLAY_LEVEL,
}) : null;
const snip = (file) => WinUI.snip(file);

// ---------- settings window ----------
function createSettings() {
  settingsWin = new BrowserWindow({
    width: 900,
    height: 640,
    useContentSize: true,
    // Every edge and corner can be dragged. It never gets narrower than the 900pt the pages are laid
    // out for; wider, the page stays centred. On a short screen the content scrolls instead of hiding under the menu bar.
    resizable: true,
    minWidth: 900,
    minHeight: 360,
    maximizable: false,
    fullscreenable: false,
    // Windows' own title bar would sit on top of the page, so there the page draws its two buttons itself.
    ...(Platform.isWin ? { frame: false } : { titleBarStyle: 'hiddenInset' }),
    backgroundColor: '#E3E8EF',
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  settingsWin.loadFile(path.join(__dirname, 'settings.html'));
  // Not when trying Tweak from a terminal (PANE_TWEAK_OPEN): just the editor, on the Space you're on.
  // Nor when Windows started Pane as you signed in: it waits by the clock.
  settingsWin.once('ready-to-show', () => { if (!process.env.PANE_TWEAK_OPEN && !process.argv.includes(AT_LOGIN)) settingsWin.show(); });
  settingsWin.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    binding = false;
    settingsWin.hide();
    WinUI?.stillHere(); // no Dock on Windows: the first time, say where Pane went
  });
}
// Windows' settings window buttons (it has no title bar).
ipcMain.on('window:do', (e, what) => {
  if (e.sender !== settingsWin?.webContents) return;
  if (what === 'close') settingsWin.close(); else if (what === 'minimize') settingsWin.minimize();
});
const trusted = () => WIN || systemPreferences.isTrustedAccessibilityClient(false); // Windows lets any app hear keys

// ---------- IPC ----------
ipcMain.handle('settings:get', () => ({ settings, trusted: trusted(), version: app.getVersion() }));
ipcMain.handle('settings:set', (_e, patch) => {
  delete patch.removed; delete patch.added; // only addTool and removeTool change these
  if ('enabled' in patch) { setEnabled(patch.enabled); delete patch.enabled; }
  settings = { ...settings, ...patch };
  writeJSON('settings.json', settings);
  if ('openAtLogin' in patch) app.setLoginItemSettings({ openAtLogin: settings.openAtLogin, ...(WIN ? { args: [AT_LOGIN] } : {}) });
  const moved = []; // keys that had to move to stay clear of another tool's: [caption, line]
  const settle = (which, tool, caption) => {
    const line = settleKey(which) || (tool && settleShortcut(tool));
    if (line) moved.push([caption, line]);
  };
  if ('away' in patch) { settings.away = cleanAway(settings.away); settle('awayKey', 'away', 'awayCaption'); registerShortcuts(); buildMenu(); }
  if ('wheelMode' in patch) {
    if (!WAYS.includes(settings.wheelMode)) settings.wheelMode = DEFAULTS.wheelMode;
    if (menu.open) closeMenu(false);
    settle('hotkey', 'scrawl', 'keycaption');
    registerShortcuts();
  }
  if ('spin' in patch) {
    if (!settings.spin.enabled) cancelSpin();
    if (!SPIN_COUNTS.includes(settings.spin.count)) settings.spin.count = DEFAULTS.spin.count;
    if (!WHEEL_SIZES.includes(settings.spin.size)) settings.spin.size = DEFAULTS.spin.size;
    settings.spin.wheel = cleanSpinWheel(settings.spin.wheel);
    if (!WAYS.includes(settings.spin.mode)) settings.spin.mode = DEFAULTS.spin.mode;
    settle('spinKey', 'spin', 'spinCaption');
    registerShortcuts();
    buildMenu();
  }
  if ('jot' in patch) {
    settings.jot = cleanJot(settings.jot);
    if (!settings.jot.enabled) closeComposer();
    settle('jotKey', 'jot', 'jotCaption');
    registerShortcuts();
    buildMenu();
  }
  if ('tweak' in patch) {
    settings.tweak = cleanTweak(settings.tweak);
    if (!settings.tweak.enabled) endTarget();
    settle('tweakKey', 'tweak', 'tweakCaption');
    registerShortcuts();
    buildMenu();
  }
  if ('debug' in patch) {
    settings.debug = cleanDebug(settings.debug);
    if (!settings.debug.enabled) closeDebug();
    settle('debugKey', 'debug', 'debugCaption');
    registerShortcuts();
    buildMenu();
    debugSettingsChanged();
  }
  for (const [id, t] of live) {
    if (!(id in patch)) continue;
    settings[id] = t.clean(settings[id]);
    const line = settleKey(`${id}Key`) || settleShortcut(id);
    if (line) moved.push([`${id}Caption`, line]);
    t.changed?.();
    registerShortcuts();
    buildMenu();
  }
  writeJSON('settings.json', settings);
  broadcast();
  // Told a moment later, after the page has redrawn its captions for the new way.
  if (moved.length) setTimeout(() => settingsWin?.webContents.send('keys:moved', moved), 300);
  return settings;
});

// Turning Scrawl off puts everything down: closes the wheel, lifts the pen, drops the tool,
// and fades the drawings away. They're kept and come back when it's turned on again.
function setEnabled(on) {
  on = !!on;
  if (settings.enabled === on) return;
  if (!on) {
    closeMenu(false);
    penUp();
    activeTool = null;
    holding = false;
  }
  settings = { ...settings, enabled: on };
  writeJSON('settings.json', settings);
  registerShortcuts();
  broadcast();
  buildMenu();
  settingsWin?.webContents.send('settings:changed', settings);
}
function setSpinEnabled(on) {
  settings = { ...settings, spin: { ...settings.spin, enabled: !!on } };
  if (!on) cancelSpin();
  writeJSON('settings.json', settings);
  registerShortcuts();
  broadcast();
  buildMenu();
  settingsWin?.webContents.send('settings:changed', settings);
}
ipcMain.handle('bind:start', (_e, which) => {
  if (!hookOn) return false; // can't hear keys yet: the settings screen explains why
  binding = which in KEY_LABEL ? which : 'hotkey';
  bindKeys = [];
  penUp();
  if (menu.open) closeMenu(false);
  cancelSpin();
  endTarget();
  return true;
});
// The settings page measures its tallest page, and the fixed-width window takes that height.
// The window's own color (seen for a moment while it resizes) follows the tool's theme.
ipcMain.on('window:bg', (_e, color) => { if (/^#[0-9a-f]{6}$/i.test(color)) settingsWin?.setBackgroundColor(color); });
// It never grows past the screen it's on: the window is kept inside the work area (below the menu bar,
// above the Dock), and anything taller scrolls.
ipcMain.on('window:fit', (_e, h, animate) => {
  if (!settingsWin || !(h > 300)) return; // no upper cap: the work area is the cap
  const area = screen.getDisplayMatching(settingsWin.getBounds()).workArea;
  const frame = settingsWin.getSize()[1] - settingsWin.getContentSize()[1]; // title bar, if any
  const height = Math.min(Math.ceil(h), area.height - frame);
  const b = settingsWin.getBounds();
  const y = Math.max(area.y, Math.min(b.y, area.y + area.height - (height + frame)));
  settingsWin.setContentBounds({ x: b.x, y: y + frame, width: settingsWin.getContentSize()[0], height }, !!animate && settingsWin.isVisible());
});
// Dragging the settings window's edges and corners by the grab strips (switcher.js).
// edge is 'top', 'bottom', 'left', 'right' or a corner like 'top-left'; x and y are the pointer's screen point.
let edgeDrag = null;
ipcMain.on('window:edge', (_e, phase, edge, x, y) => {
  if (!settingsWin) return;
  if (phase === 'start') { edgeDrag = { edge: String(edge), x0: x, y0: y, b: settingsWin.getBounds() }; return; }
  if (phase === 'end' || !edgeDrag) { edgeDrag = null; return; }
  const { b, x0, y0, edge: ed } = edgeDrag;
  const area = screen.getDisplayMatching(b).workArea;
  const [minW, minH] = settingsWin.getMinimumSize();
  const dx = Math.round(x - x0), dy = Math.round(y - y0);
  let { x: left, y: top } = b;
  let right = b.x + b.width, bottom = b.y + b.height;
  if (ed.includes('bottom')) bottom = Math.max(top + (minH || 360), Math.min(b.y + b.height + dy, area.y + area.height));
  if (ed.includes('top')) top = Math.max(area.y, Math.min(b.y + dy, bottom - (minH || 360)));
  if (ed.includes('right')) right = Math.max(left + (minW || 900), Math.min(right + dx, area.x + area.width));
  if (ed.includes('left')) left = Math.max(area.x, Math.min(b.x + dx, right - (minW || 900)));
  settingsWin.setBounds({ x: left, y: top, width: right - left, height: bottom - top });
});
ipcMain.on('bind:cancel', () => { binding = false; });
// Pane's own update sheet in the settings window (see updater.js).
ipcMain.handle('update:get', () => Updater.get());
ipcMain.on('update:open', () => Updater.open());
ipcMain.on('update:later', () => Updater.later());
ipcMain.on('update:skip', () => Updater.skip());
ipcMain.on('update:install', () => Updater.install());
ipcMain.on('update:check', () => Updater.check({ manual: true }));
ipcMain.handle('perm:check', () => ({ trusted: trusted(), listening: hookOn, ...Object.fromEntries(Object.entries(shortcutOn).map(([t, on]) => [`${t}Key`, on])), screen: systemPreferences.getMediaAccessStatus('screen') }));
ipcMain.on('perm:open', () => {
  if (WIN) return;
  systemPreferences.isTrustedAccessibilityClient(true);
  shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
});
ipcMain.on('app:relaunch', () => { app.relaunch(); app.exit(0); });

ipcMain.handle('overlay:init', (_e, id) => ({ strokes: drawings[id] || [], state: publicState() }));
ipcMain.on('stroke:add', (_e, id, stroke) => {
  (drawings[id] ||= []).push(stroke);
  record({ type: 'stroke', id, stroke });
  saveDrawingsSoon();
  syncOverlays();
});
ipcMain.on('tool:drop', dropTool);

// ---------- lifecycle ----------
app.whenReady().then(() => {
  System.warm();
  // Checked before the move from Scrawl, which would make settings appear.
  const fresh = !fs.existsSync(file('settings.json')) && !fs.existsSync(path.join(app.getPath('appData'), 'Scrawl', 'settings.json'));
  migrateFromScrawl();
  settings = { ...DEFAULTS, ...readJSON('settings.json', {}) };
  settings.away = cleanAway(settings.away);
  if (!WAYS.includes(settings.wheelMode)) settings.wheelMode = DEFAULTS.wheelMode;
  const firstSpin = !settings.spin;
  // Spin's wheel used to share Scrawl's size: start it at that size, then they're set apart.
  const spinSize = settings.spin?.size ?? settings.wheelSize;
  settings.spin = { ...DEFAULTS.spin, ...settings.spin, size: spinSize };
  if (firstSpin) {
    // Spotify if it's here, else Apple Music (always there on a Mac), else whatever's playing.
    settings.spin.app = System.hasMusicApp('spotify') ? 'spotify' : !WIN || System.hasMusicApp('music') ? 'music' : 'other';
  }
  if (!['spotify', 'music', 'other'].includes(settings.spin.app)) settings.spin.app = DEFAULTS.spin.app;
  if (!SPIN_COUNTS.includes(settings.spin.count)) settings.spin.count = DEFAULTS.spin.count;
  // Held keys are combos now; settings from before hold a single key.
  settings.hotkey = asCombo(settings.hotkey);
  settings.drawKey = asCombo(settings.drawKey);
  settings.spin.key = asCombo(settings.spin.key);
  if (!WAYS.includes(settings.spin.mode)) settings.spin.mode = DEFAULTS.spin.mode;
  settings.jot = cleanJot({ ...DEFAULTS.jot, ...settings.jot });
  settings.tweak = cleanTweak(settings.tweak);
  settings.debug = cleanDebug(settings.debug);
  settings.removed = (Array.isArray(settings.removed) ? settings.removed : []).filter((id) => Tools.find(id)?.builtin);
  // Spin's key can't be exactly one of Scrawl's (sharing some keys is fine): take a free right-hand modifier.
  if (sameCombo(settings.spin.key, settings.hotkey) || sameCombo(settings.spin.key, settings.drawKey)) {
    const free = [...(Platform.isWin ? [] : [UiohookKey.MetaRight]), UiohookKey.AltRight, UiohookKey.CtrlRight, UiohookKey.ShiftRight]
      .map((c) => combo([keyInfo(c)])).find((c) => !sameCombo(c, settings.hotkey) && !sameCombo(c, settings.drawKey));
    if (free) settings.spin.key = free;
  }
  if (!WHEEL_SIZES.includes(settings.wheelSize)) settings.wheelSize = DEFAULTS.wheelSize;
  if (!WHEEL_SIZES.includes(settings.spin.size)) settings.spin.size = DEFAULTS.spin.size;
  settings.spin.wheel = cleanSpinWheel(settings.spin.wheel);
  for (const which of Object.keys(KEY_LABEL)) settleKey(which);
  for (const tool of Object.keys(SHORTCUT_NAME)) settleShortcut(tool);
  // Keep the saved order, but make sure every built-in tool is present exactly once.
  const known = settings.tools.filter((t) => TOOL_IDS.includes(t.id));
  settings.tools = [...known, ...TOOL_IDS.filter((id) => !known.some((t) => t.id === id)).map((id) => ({ id, on: true }))];
  writeJSON('settings.json', settings); // save the migrated list (e.g. show/hide moved to the middle, undo/redo added)
  drawings = readJSON('drawings.json', {});
  // Spulses from a click or a draw-key tap that never moved. They used to be saved and sit on the overlay.
  {
    let changed = false;
    const kept = {};
    for (const [id, list] of Object.entries(drawings)) {
      if (!Array.isArray(list)) continue;
      const next = list.filter((s) => {
        const p = s?.points;
        if (s?.dot && p?.length) return true; // a click's dot, which is meant to be there
        if (!Array.isArray(p) || p.length < 2) return false;
        let d = 0;
        for (let i = 1; i < p.length; i++) d += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
        return d >= 2;
      });
      if (next.length !== list.length) changed = true;
      if (next.length) kept[id] = next;
    }
    drawings = kept;
    if (changed) writeJSON('drawings.json', drawings);
  }
  notes = (readJSON('jot.json', []) || []).filter((n) => n && n.id && n.due);
  // One timer for everything that looks once a second: Jot's notes (cheap, and right after sleep too) and
  // Debug's CPU reading for its graph (only while Debug is on).
  setInterval(() => { if (hasTool('jot')) checkNotes(); if (settings.debug.enabled) DebugStats.tickCpu(); }, 1000);

  Toolbox.serve();
  startTools();
  if (settings.page !== 'more' && !hasTool(settings.page)) settings.page = firstPage();
  createOverlays();
  createSettings();
  InstallCount.countOnce({ dir: app.getPath('userData'), fresh, packaged: app.isPackaged }).catch(() => {});
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(ev, refreshOverlays);
  }
  registerShortcuts();
  WinUI?.addTray();
  buildMenu();
  askForAccess();
  // Without Accessibility access the hook can't start. Keep trying, so granting access
  // in System Settings takes effect without a restart.
  startHook();
  hookTimer = setInterval(startHook, 1500);
  for (const ev of ['resume', 'unlock-screen']) powerMonitor.on(ev, () => freshAfterWake(ev));
  // For trying Tweak from a terminal: PANE_TWEAK_OPEN=<file> opens it in the editor (several, one a line, open together), PANE_TWEAK_TARGET=1 points.
  if (process.env.PANE_TWEAK_OPEN) setTimeout(() => openEditor(process.env.PANE_TWEAK_OPEN.split('\n')), 800);
  if (process.env.PANE_TWEAK_TARGET) setTimeout(startTarget, 1200);
  Updater.start({
    store: { get: () => readJSON('update.json', {}), set: (v) => writeJSON('update.json', v) },
    onState: (s) => settingsWin?.webContents.send('update:state', s),
    // Asked for (menu, button): come forward. Found in the background: appear without taking the keyboard,
    // so a key meant for another app can't press anything in the update sheet.
    reveal: (asked) => {
      if (!settingsWin) return;
      if (asked) comeForward(settingsWin); else if (!settingsWin.isVisible()) settingsWin.showInactive();
    },
  });
});

// Ask for everything Pane needs as it opens, rather than the first time a tool needs it:
// Accessibility (Scrawl's and Spin's keys) and Screen Recording (the color picker).
// macOS shows each prompt only once, so this never nags; the settings page still helps if one was declined.
function askForAccess() {
  if (process.env.SCRAWL_TEST) return;
  if (!trusted()) systemPreferences.isTrustedAccessibilityClient(true);
  if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
    // Asking for a tiny screen photo is what makes macOS put up its Screen Recording prompt
    // (and adds Pane to the list in Privacy & Security). The photo itself is thrown away.
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
      .catch((err) => console.warn('Screen Recording request failed:', err.message));
  }
}

let hookOn = false;
let hookTimer = null;
let hookWarned = false;
function startHook() {
  if (!trusted() && !hookWarned && !app.isPackaged) { hookWarned = true; console.warn('Pane can’t hear keys: the app that started it (Terminal?) needs Accessibility access.'); }
  if (hookOn || !trusted()) return;
  try {
    uIOhook.start();
    hookOn = true;
    debug('key hook on');
    clearInterval(hookTimer);
  } catch (err) {
    console.warn('Key hook not started:', err.message);
  }
}

// After the Mac sleeps or locks, macOS can quietly switch off Pane's key tap (the lock screen takes
// secure input, and the tap isn't always handed back), and a key let go while asleep never sends its
// key-up. So on wake and unlock: forget what was held, and start the tap and the shortcuts fresh.
let wakeTimer = null;
function freshAfterWake(why) {
  clearTimeout(wakeTimer);
  wakeTimer = setTimeout(() => {
    debug('fresh keys after', why);
    down.clear();
    hotkeyBlocked = spinBlocked = holding = false;
    stuckPress = null;
    clearTimeout(wheelWait); clearTimeout(drawWait); wheelWait = drawWait = null;
    for (const t of tappers()) t.reset();
    if (hookOn) {
      try { uIOhook.stop(); } catch {}
      hookOn = false;
    }
    startHook();
    if (!hookOn) { clearInterval(hookTimer); hookTimer = setInterval(startHook, 1500); }
    registerShortcuts();
  }, 1000); // give the session a moment to come back before tapping it again
}

const showSettings = () => { if (settingsWin) comeForward(settingsWin, false); };
// Each tool's part of the menu: turning it on or off, and what else it offers.
function toolMenus() {
  const EXTRAS = {
    away: () => [away
      ? { label: 'Come Back', click: hideAway }
      : { label: 'Step Away', ...(settings.away.mode === 'shortcut' && !settings.away.keys.fn ? { accelerator: settings.away.keys.accelerator, registerAccelerator: false } : {}), click: () => showAway(false) }],
    jot: () => [{ label: 'New Note', enabled: settings.jot.enabled, click: () => openComposer() }],
    tweak: () => [{ label: 'Tweak a File…', accelerator: 'CmdOrCtrl+O', click: () => chooseAndEdit(BrowserWindow.getFocusedWindow()) }],
    debug: () => [{ label: dbg ? 'Close Debug' : 'Open Debug', enabled: settings.debug.enabled, click: () => (dbg ? closeDebug() : openDebug()) }],
  };
  return Tools.TOOLS.filter((t) => hasTool(t.id)).map((t) => ({ id: t.id, name: t.name, on: toolOn(t.id), items: EXTRAS[t.id]?.() || live.get(t.id)?.menu?.() || [] }));
}
function buildMenu() {
  const tools = toolMenus();
  const mac = process.platform === 'darwin';
  WinUI?.menuChanged(); // Windows shows it by the clock; the one here is only for its keys, like Ctrl+W
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        ...(mac ? [{ role: 'about' }] : []),
        { label: 'Check for Updates…', click: () => Updater.check({ manual: true }) },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: showSettings },
        { label: 'More Tools…', click: () => openPage('more') },
        { type: 'separator' },
        ...tools.flatMap((t) => [
          { label: `Turn ${t.name} ${t.on ? 'Off' : 'On'}`, click: () => setToolOn(t.id, !toolOn(t.id)) },
          ...t.items,
        ]),
        { type: 'separator' },
        ...(mac ? [{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }] : []),
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'close' },
        { type: 'separator' },
        { label: 'Pane', accelerator: 'CmdOrCtrl+0', click: showSettings },
      ],
    },
  ]));
}

// Windows: opening Pane again while it's running.
app.on('second-instance', (_e, argv) => { if (argv.includes('--quit')) app.quit(); else showSettings(); });
app.on('activate', () => {
  // Pane's Dock icon: a Tweak editor that was hidden comes back first, otherwise the settings window.
  const hidden = [...editors].filter((w) => !w.isDestroyed() && !w.isVisible());
  if (hidden.length) for (const w of hidden) { w.show(); w.focus(); }
  else settingsWin?.show();
});
app.on('window-all-closed', () => { /* stay running: the overlay is the app */ });
app.on('before-quit', () => {
  quitting = true;
  letSleep();
  clearTimeout(saveTimer);
  if (drawings) writeJSON('drawings.json', drawings);
  globalShortcut.unregisterAll();
  uIOhook.stop();
  if (notes) saveNotes();
  endTarget();
  closeDebug();
  for (const t of live.values()) t.quit?.(); // nothing a tool changed stays that way after Pane quits
});

// Test hook: only present when SCRAWL_TEST is set (used by automated checks, never in normal runs).
if (process.env.SCRAWL_TEST) {
  global.__scrawlTest = { closeMenu, hoverIndex, startBind: (w) => { binding = w; bindKeys = []; }, settings: () => settings, spin, openSpin, closeSpin, spinHover, spinView, Music, applyTool, step, setEnabled, overlays, menu, showAway, hideAway, awayWins: () => away?.wins ?? [], jot: { open: openComposer, close: closeComposer, composer: () => composer, notes: () => notes, toasts, check: checkNotes, tap: jotTapper.feed, hold: jotHold.feed, blocked: jotBlocked }, tweak: { start: startTarget, end: endTarget, target: () => target, open: openEditor, editors, tap: tweakTap, files: TweakFiles }, debug: { open: openDebug, close: closeDebug, state: () => dbg, tap: debugTap.feed, hold: debugHold.feed, stats: DebugStats }, plugin: () => live.get('plugin')?.test, tools: { live, add: addTool, remove: removeTool, list: toolList }, settingsWin: () => settingsWin, winUI: WinUI, peek: () => ({ away: !!away, awayKey: awayKeyOn, activeTool, visible, menuOpen: menu.open, pencilColor: settings.pencilColor, enabled: settings.enabled, drawings, undo: history.undo.length, redo: history.redo.length }) };
}
