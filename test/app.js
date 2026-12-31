// Runs all of Pane and looks at every window: any error on the way fails it, and pictures land in test/out/.
//   npx electron test/app.js                   on a Mac. Nothing shows: no window, no Dock icon, no shortcut taken.
//   PANE_AS=win32 npx electron test/app.js     the same, with Windows' keys, words and looks
//   … test/app.js looks, or … test/app.js ways  only the windows, or only the ways each tool opens
//   … test/app.js squeeze                      only a video being compressed (PANE_TEST_CLIP: another video to use)
//   … test/app.js grab                         only Grab's wheel: its kinds and a file's details
//   … test/app.js ways:jot,spin,wheels          only those, to run several at once (`wheels`: a wheel that stays, dots, the pages)
// On Windows (GitHub's; .github/workflows/windows.yml) it's all real: windows show, and files are really saved.
const electron = require('electron');
const { app, BrowserWindow, globalShortcut, systemPreferences } = electron;
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32', tag = WIN ? 'win' : process.env.PANE_AS === 'win32' ? 'as-win' : 'mac';
const [part, some] = (process.argv.slice(2).find((a) => /^(ways|looks|squeeze|grab|fail)/.test(a)) || '').split(':');
const out = path.join(__dirname, 'out', part && part !== "looks" ? `${tag}-${part}${some ? `-${some.replace(/\W/g, "-")}` : ""}` : tag), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pane-app-'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
Object.assign(process.env, { SCRAWL_TEST: '1', PANE_USER_DATA: path.join(dir, 'data'), PANE_NO_COUNT: '1' });
fs.mkdirSync(process.env.PANE_USER_DATA);

const wrong = [], said = new Set();
const bad = (s) => { if (!said.has(s)) { said.add(s); wrong.push(s); console.log(`FAIL  ${s}`); } };
process.on('uncaughtException', (e) => { bad(`main: ${e.stack}`); if (!app.isReady()) process.exit(1); });
process.on('unhandledRejection', (e) => bad(`main, a promise: ${e?.stack || e}`));
app.on('web-contents-created', (_e, wc) => {
  const who = () => { try { return path.basename(new URL(wc.getURL()).pathname); } catch { return '?'; } };
  wc.on('console-message', (e) => { if (e.level === 'error') bad(`${who()}: ${e.message} (${path.basename(e.sourceId || '')}:${e.lineNumber})`); });
  wc.on('render-process-gone', (_x, d) => { if (d.reason !== 'clean-exit') bad(`${who()} went away: ${d.reason}`); });
  wc.on('preload-error', (_x, p, e) => bad(`${path.basename(p)}: ${e.message}`));
});

if (!WIN) {
  // Someone may be using this Mac, maybe with their own Pane open.
  for (const f of ['show', 'showInactive', 'focus', 'moveTop', 'maximize', 'restore', 'setFullScreen', 'setSimpleFullScreen']) BrowserWindow.prototype[f] = () => {};
  app.focus = () => {};
  app.dock.hide();
  globalShortcut.register = () => true;
  systemPreferences.isTrustedAccessibilityClient = () => true;
  const { uIOhook } = require('uiohook-napi');
  uIOhook.start = () => {};
  class Tray { setToolTip() {} on() {} getBounds() { return { x: 0, y: 0, width: 0, height: 0 }; } destroy() {} }
  const real = require('module').prototype.require; // win-ui.js's own icon by the clock
  require('module').prototype.require = function (id) { return id === 'electron' ? new Proxy(electron, { get: (t, k) => (k === 'Tray' ? Tray : t[k]) }) : real.call(this, id); };
}

// The pointer sits where the test puts it, and shortcuts can be pressed from here.
const spot = { x: 500, y: 400 }, pressed = new Map(), reallyRegister = globalShortcut.register;
app.on('ready', () => { electron.screen.getCursorScreenPoint = () => ({ ...spot }); });
globalShortcut.register = (keys, fn) => { pressed.set(keys, fn); return reallyRegister.call(globalShortcut, keys, fn); };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, what, ms = 12000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(60)) { const r = await ok(); if (r) return r; } throw new Error(`waited too long for ${what}`); };
const loaded = async (w) => { if (w.webContents.isLoading()) await new Promise((r) => w.webContents.once('did-finish-load', r)); };
async function shot(w, name, settle = 500) {
  await loaded(w);
  await wait(settle);
  const img = await w.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
  if (img.isEmpty()) throw new Error(`${name} drew nothing`);
  fs.writeFileSync(path.join(out, `${name}.png`), img.toPNG());
}
const js = (w, code) => w.webContents.executeJavaScript(code);
async function step(name, fn) {
  const t = Date.now();
  try { const r = await Promise.race([fn(), wait(45000).then(() => { throw new Error('took over 45 s'); })]); console.log(`ok    ${name} (${Date.now() - t} ms)${r ? `  ${r}` : ''}`); }
  catch (e) { bad(`${name}: ${e.message}`); }
}

const at = (n) => path.join(dir, 'files', n);
async function sample() {
  fs.mkdirSync(at('A folder'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'docs', 'icon.png'), at('picture.png'));
  fs.writeFileSync(at('note.txt'), 'A few words.\nAnd “some” more — é 日本.\n');
  fs.copyFileSync(path.join(__dirname, 'clip.mp4'), at('clip.mp4'));
  fs.writeFileSync(at('A folder/inside.txt'), 'x');
  await require('../tweak-pack.js').writeWords(at('letter.docx'), 'Dear you,\nA letter.', 'docx');
}

// ---------- every tool, all three ways ----------
const { uIOhook, UiohookKey: K } = require('uiohook-napi');
const FLAG = { ctrlKey: [K.Ctrl, K.CtrlRight], altKey: [K.Alt, K.AltRight], shiftKey: [K.Shift, K.ShiftRight], metaKey: [K.Meta, K.MetaRight] };
const held = new Set();
function key(code, isDown) {
  if (isDown) held.add(code); else held.delete(code);
  uIOhook.emit(isDown ? 'keydown' : 'keyup', { keycode: code, ...Object.fromEntries(Object.entries(FLAG).map(([f, l]) => [f, l.some((c) => held.has(c))])) });
}
const click = async (button = 1) => { for (const type of ['mousedown', 'mouseup']) { uIOhook.emit(type, { button, ...spot }); await wait(40); } };
const codes = (k) => k.keys.map((x) => x.codes[0]);
const press = (k, isDown) => { for (const c of codes(k)) key(c, isDown); };
const must = (ok, what) => { if (!ok) throw new Error(what); };
async function tap(k, ms = 60) { press(k, true); await wait(ms); press(k, false); await wait(80); }

async function ways(T, set) {
  const S = () => T.settings(), way = (t) => (t === 'scrawl' ? { mode: S().wheelMode, keys: S().wheelKeys, key: S().hotkey } : { ...S()[t] });
  const mode = async (t, m) => { await js(set, `save(${t === 'scrawl' ? `{ wheelMode: '${m}' }` : `{ ${t}: { ...S.${t}, mode: '${m}' } }`}).then(() => 1)`); await wait(60); must(way(t).mode === m, `${m} wasn’t kept`); };
  const all = T.tools.list().map((t) => t.id);
  const did = {};
  for (const [id, t] of T.tools.live) { did[id] = 0; t.act = () => { did[id]++; }; } // counted, not done: Pointer would change this computer's pointer
  const UP = {
    scrawl: () => T.menu.open, spin: () => T.spin.open, away: () => T.peek().away, jot: () => !!T.jot.composer(), tweak: () => !!T.tweak.target(), debug: () => !!T.debug.state(),
  };
  const PUT = { scrawl: () => T.closeMenu(false), spin: () => T.closeSpin(false), away: () => T.hideAway(), jot: () => T.jot.close(), tweak: () => T.tweak.end(), debug: () => T.debug.close() };
  const opened = (t) => (UP[t] ? UP[t]() : did[t] > 0);
  const put = async (t) => { if (UP[t]) { if (UP[t]()) PUT[t](); await until(() => !UP[t](), `${t} to go`, 4000); await wait(t === 'away' ? 900 : 120); } else did[t] = 0; };
  for (const t of all) await mode(t, 'shortcut');
  for (const t of all.filter((x) => !some || some.split(',').includes(x))) {
    await step(`${t}: shortcut`, async () => {
      if (t === 'pulse') return 'heard by its helper';
      must(!opened(t), 'already open');
      const f = pressed.get(way(t).keys.accelerator);
      must(f, `${way(t).keys.accelerator} was never registered`);
      f();
      await until(() => opened(t), 'it to open', 3000);
      await put(t);
      press(way(t).key, true); await wait(800); press(way(t).key, false); await tap(way(t).key); await tap(way(t).key);
      must(!opened(t), 'its key opened it too');
      return way(t).keys.accelerator;
    });
    await put(t);
    await step(`${t}: double-tap`, async () => {
      await mode(t, 'double');
      const k = way(t).key;
      must(k.keys.length === 1, `${k.name} is more than one key`);
      await tap(k); await wait(500);
      must(!opened(t), 'one tap opened it');
      await wait(100); await tap(k); await tap(k);
      await until(() => opened(t), 'it to open', 3000);
      return k.name;
    });
    await put(t);
    await mode(t, 'shortcut');
    await step(`${t}: hold`, async () => {
      await mode(t, 'hold');
      const k = way(t).key, live = T.tools.live.get(t);
      if (live?.held) return 'its own wheel';
      await tap(k);
      await wait(200);
      must(!opened(t), 'a tap opened it');
      press(k, true);
      await until(() => opened(t), 'it to open', 3000);
      press(k, false);
      if (t === 'scrawl' || t === 'spin') { await wait(200); must(!opened(t), 'letting go left it open'); }
      return k.name;
    });
    await put(t);
    await mode(t, 'shortcut');
  }
  if (some && !some.includes('wheels')) return;
  await step('a wheel that stays: click picks, Esc and a click away close it', async () => {
    const open = () => pressed.get(way('scrawl').keys.accelerator)();
    open(); await wait(150);
    // Look round the wheel for the pencil's slice.
    const r = S().wheelSize, want = T.menu.items.indexOf('pencil');
    find: for (let turn = 0; turn < 6.28; turn += 0.1) {
      for (let d = 20; d < r + 60; d += 5) {
        const x = Math.round(d * Math.cos(turn)), y = Math.round(d * Math.sin(turn));
        if (T.hoverIndex(x, y) === want) { spot.x = T.menu.x + x; spot.y = T.menu.y + y; break find; }
      }
    }
    await click();
    must(!T.menu.open, 'the click left it open');
    const picked = T.peek().activeTool;
    must(picked === 'pencil', `it picked ${picked}`);
    key(K.Escape, true); key(K.Escape, false); must(!T.peek().activeTool, 'Esc kept the pencil');
    spot.x = 500; spot.y = 400;
    open(); await wait(100); key(K.Escape, true); key(K.Escape, false); must(!T.menu.open, 'Esc left it open');
    open(); await wait(100); spot.x += 600; const before = T.peek().activeTool; await click(); must(!T.menu.open && T.peek().activeTool === before, 'a click far away picked something');
    spot.x = 500;
    open(); await wait(100); open(); must(!T.menu.open, 'its shortcut again left it open');
    return `picked ${picked}`;
  });
  await step('Spin stays the same way', async () => {
    const open = () => pressed.get(way('spin').keys.accelerator)();
    open(); await wait(150); must(T.spin.open && T.spin.sticky, 'it didn’t stay');
    await click(3); must(!T.spin.open, 'right-click left it open');
    open(); await wait(100); open(); must(!T.spin.open, 'its shortcut again left it open');
  });
  await step('a click draws a dot', async () => {
    T.applyTool('pencil'); await wait(200);
    await click(); await wait(200);
    const dots = Object.values(T.peek().drawings).flat();
    must(dots.length === 1 && dots[0].points.length === 1 && dots[0].dot, `drew ${JSON.stringify(dots).slice(0, 200)}`);
    T.step('undo'); await wait(500); must(!Object.values(T.peek().drawings).flat().length, 'undo left it');
    T.step('redo'); await wait(500); must(Object.values(T.peek().drawings).flat().length === 1, 'redo didn’t bring it back');
    T.step('undo'); key(K.Escape, true); key(K.Escape, false);
  });
  await step('settings, each way', async () => {
    for (const m of ['shortcut', 'double', 'hold']) {
      for (const t of all) {
        await js(set, `showPage('${t}', false); document.querySelector('#${t === 'scrawl' ? 'wheel' : t}Mode [data-mode="${m}"]').click()`);
        await until(() => way(t).mode === m, `${t}’s ${m} button`, 2000);
        await shot(set, `ways-${m}-${t}`, 420);
      }
    }
  });
}

async function look() {
  const T = global.__scrawlTest, set = await until(() => T.settingsWin(), 'the settings window');
  await sample();
  await loaded(set);
  await step('tools download', async () => {
    const got = [];
    for (const t of T.tools.list().filter((x) => !x.builtin && !x.added)) { const r = await T.tools.add(t.id); if (!r?.ok) throw new Error(`${t.id}: ${r?.message}`); got.push(t.id); }
    await wait(800);
    return got.join(' ');
  });
  if (part === 'grab') { await grabWheel(T, at, set); return; }
  if (part === 'squeeze') { await squeeze(T, at); return; }
  if (part !== 'looks') await ways(T, set);
  if (part === 'ways') return;
  for (const id of await js(set, '[...document.querySelectorAll("[data-tool]")].map((x) => x.dataset.tool)').then((l) => [...new Set(['more', ...T.tools.list().map((t) => t.id), ...l])])) {
    await step(`settings ${id}`, async () => { await js(set, `showPage(${JSON.stringify(id)}, false)`); await shot(set, `settings-${id}`, 700); });
  }
  await step('settings, scrolled', async () => {
    const long = await js(set, 'document.scrollingElement.scrollHeight');
    return `${long} px`;
  });
  await step('jot', async () => { T.jot.open(); const w = await until(() => T.jot.composer(), 'the note'); await shot(w.win || w, 'jot', 900); });
  await step('debug', async () => { await T.debug.open(); const w = await until(() => T.debug.state()?.win, 'Debug'); await shot(w, 'debug', 5000); T.debug.close(); });
  for (const f of ['picture.png', 'note.txt', 'letter.docx', 'clip.mp4', 'A folder']) {
    await step(`tweak ${f}`, async () => {
      const had = new Set(T.tweak.editors.keys ? T.tweak.editors.keys() : T.tweak.editors);
      T.tweak.open(at(f));
      const w = await until(() => [...(T.tweak.editors.keys ? T.tweak.editors.keys() : T.tweak.editors)].find((x) => !had.has(x)), 'the editor');
      const win = w.webContents ? w : w.win || T.tweak.editors.get(w)?.win || BrowserWindow.fromId(w);
      await shot(win, `tweak-${f.replace(/\W+/g, '-')}`, 1800);
      win.destroy();
    });
  }
  await squeeze(T, at);
  await grabWheel(T, at, set);
  const W = global.__scrawlTest.winUI;
  if (W) {
    await step('tray menu', async () => { W.test.openPop(); const p = await until(() => W.test.pop()?.open && W.test.pop(), 'the menu'); await shot(p.win, 'tray', 700); W.test.closePop(); });
    await step('tray note', async () => { await wait(400); W.test.openPop(true); const p = await until(() => W.test.pop()?.open && W.test.pop(), 'the note'); await shot(p.win, 'tray-note', 700); W.test.closePop(); });
  }
  await step('away', async () => { T.showAway(true); const w = await until(() => T.awayWins()[0], 'Away'); await shot(w.win || w, 'away', 2500); T.hideAway(); await wait(900); });
  for (const [id, w] of T.overlays) if (w?.webContents) await step(`overlay ${id}`, async () => { await loaded(w); });
}

// Grab's wheel, on a folder of its own: only one kind at a time, and a double-click for a file's details.
async function grabWheel(T, at, set) {
  const js = (w, code) => w.webContents.executeJavaScript(code, true);
  const dir = at('Grab these'), ipc = electron.ipcMain;
  fs.mkdirSync(path.join(dir, 'Trip'), { recursive: true });
  for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(dir, `note ${i}.txt`), `Note ${i}\n`.repeat(20));
  fs.copyFileSync(path.join(__dirname, '..', 'docs', 'icon.png'), path.join(dir, 'A picture with quite a long name, longer than one line of it.png'));
  fs.copyFileSync(path.join(__dirname, 'clip.mp4'), path.join(dir, 'clip.mp4'));
  fs.writeFileSync(path.join(dir, 'Trip', 'inside.zip'), 'x');
  await js(set, `saveGrabTest = (p) => save({ grab: { ...S.grab, ...p } }), saveGrabTest({ mode: 'shortcut', folders: true, places: [...S.grab.places.map((p) => ({ ...p, on: false })), { path: ${JSON.stringify(dir)}, on: true }] }).then(() => 1)`);
  const find = () => BrowserWindow.getAllWindows().find((w) => /grab.*wheel\.html/.test(w.webContents.getURL()));
  const open = async () => {
    ipc.emit('grab:try', { sender: set.webContents });
    const w = await until(find, 'the wheel');
    await until(() => js(w, "!!window.document && typeof files !== 'undefined' && !!files?.length"), 'its files');
    await wait(500);
    return w;
  };
  // Real presses, at the middle of file `name`'s slice.
  const spotOf = (w, name) => js(w, `(() => { const i = files.findIndex((f) => f.name.includes(${JSON.stringify(name)})), b = ring.getBoundingClientRect(), a = (i - pos) * step; return { x: Math.round(b.left + R + mid * Math.sin(a)), y: Math.round(b.top + R - mid * Math.cos(a)) }; })()`);
  const press = async (w, p, times = 1) => {
    w.webContents.sendInputEvent({ type: 'mouseMove', ...p });
    for (let n = 1; n <= times; n++) { for (const type of ['mouseDown', 'mouseUp']) w.webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: n }); await wait(60); }
    await wait(250);
  };
  const isOpen = (w) => js(w, "document.body.classList.contains('info')");
  let w;
  await step('grab: only one kind', async () => {
    w = await open();
    await shot(w, 'grab', 300);
    const all = await js(w, 'files.length');
    must(all === 14, `${all} files`);
    const at2 = await js(w, "(() => { const b = document.querySelector('#kinds [data-kind=document]').getBoundingClientRect(); return { x: Math.round(b.x + 16), y: Math.round(b.y + 12) }; })()");
    await press(w, at2);
    const docs = await js(w, "files.every((f) => f.kind === 'document') && files.length");
    must(docs === 10, `${docs} documents`);
    await shot(w, 'grab-documents', 500);
    const off = await js(w, "[...document.querySelectorAll('#kinds button:disabled')].map((b) => b.dataset.kind).join()");
    must(off === 'sound', `off: ${off}`);
    await js(w, "only('picture')"); await shot(w, 'grab-one', 600); await js(w, "only('document')"); await wait(300);
    await press(w, await spotOf(w, 'note'));
    await press(w, at2);
    must((await js(w, 'files.length')) === 14 && (await js(w, 'picked.size')) === 1, 'the same key again should show all, and keep what’s picked');
    return `${all}, ${docs}`;
  });
  await step('grab: a double-click shows details', async () => {
    const got = [];
    for (const [name, want] of [['picture', /PNG picture, .+, 256 × 256/], ['clip', /MP4 video, .+, 320 × 240, 0:02/], ['Trip', /Folder, 1 item$/], ['note 9', /TXT document, .+/]]) {
      await js(w, `turn(files.findIndex((f) => f.name.includes('${name}')) - 2)`); await wait(700);
      await press(w, await spotOf(w, name), 2);
      must(await isOpen(w), `${name}: no details`);
      await until(() => js(w, "!!document.querySelector('#more-info dd').title.includes('Grab these') && !!document.querySelector('#more-info .shot img')"), `${name}’s facts`);
      const p = await js(w, "document.querySelector('#more-info p').textContent");
      must(want.test(p), `${name}: ${p}`);
      const fits = await js(w, "(() => { const b = card.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth && [...document.querySelectorAll('#more-info .acts button')].every((x) => x.scrollWidth <= x.clientWidth && x.getBoundingClientRect().right < b.right - 6); })()");
      must(fits, `${name}: it doesn’t fit`);
      await shot(w, `grab-details-${name.replace(/\W/g, '')}`, 450);
      must((await js(w, 'picked.size')) === 1, 'it changed what’s picked');
      if (name === 'Trip') { key(K.Escape, true); key(K.Escape, false); await wait(250); must(!w.isDestroyed() && !(await isOpen(w)), 'Esc should only close the details'); }
      else { await press(w, { x: 8, y: 200 }); must(!(await isOpen(w)), 'a click left them open'); must((await js(w, 'picked.size')) === 1, 'that click did something else too'); }
      got.push(p);
    }
    return got.join(' | ');
  });
  await step('grab: Esc closes the wheel, and a kind can be left off it', async () => {
    key(K.Escape, true); key(K.Escape, false);
    await until(() => !find(), 'the wheel to go');
    await js(set, "saveGrabTest({ hide: ['document'] }).then(() => 1)");
    w = await open();
    must((await js(w, 'files.length')) === 4 && !(await js(w, "!!document.querySelector('#kinds [data-kind=document]')")), 'documents still there');
    key(K.Escape, true); key(K.Escape, false);
    await until(() => !find(), 'the wheel to go');
    await js(set, "showPage('grab', false)"); await shot(set, 'grab-page', 900);
    await js(set, "saveGrabTest({ hide: [] }).then(() => 1)");
  });
}

// A video being compressed: the size follows the slider, the types, a size you type, before and after on the picture,
// and what's saved is what was said.
async function squeeze(T, at) {
  const js = (w, code) => w.webContents.executeJavaScript(code, true);
  const size = (f) => fs.statSync(f).size, MB = 1048576;
  fs.copyFileSync(process.env.PANE_TEST_CLIP || path.join(__dirname, 'clip.mp4'), at('squeeze.mp4'));
  const had = new Set(T.tweak.editors);
  T.tweak.open(at('squeeze.mp4'));
  const w = await until(() => [...T.tweak.editors].find((x) => !had.has(x)), 'the editor');
  const wasSize = size(at('squeeze.mp4'));
  const drag = (v) => js(w, `(() => { const i = document.querySelector('.compress input[type=range]'); i.value = ${v}; i.dispatchEvent(new Event('input')); const n = $('ctype').value; i.dispatchEvent(new Event('change')); return n; })()`);
  const shown = () => js(w, "document.querySelector('.cmp').className.replace('hello', '').trim()");
  const settled = (what) => until(async () => (await shown()) === 'cmp on', what, 20000);
  const bytes = (t) => { const m = /([\d.]+) (MB|KB|bytes)/.exec(t); return m[1] * { MB, KB: 1024, bytes: 1 }[m[2]]; };
  await step('compress: the size follows the slider at once', async () => {
    await loaded(w);
    await until(() => js(w, "!!document.querySelector('.compress .typing') && document.querySelectorAll('.compress .seg button').length > 2 && !!$('ctype').value && $('video').readyState >= 2"), 'the card');
    const got = []; for (const v of [80, 60, 59.5, 40, 20, 0]) got.push(await drag(v));
    if (new Set(got).size !== got.length) throw new Error(`some sizes didn’t change: ${got}`);
    if (got.map(bytes).some((n, i, l) => i && n >= l[i - 1])) throw new Error(`not smaller and smaller: ${got}`);
    return got.join(', ');
  });
  await step('compress: before and after on the video', async () => {
    await drag(5); await settled('the frame, compressed');
    const r = await js(w, "[...document.querySelectorAll('.cmp img')].map((i) => [i.naturalWidth, i.naturalHeight, i.src.slice(0, 5)])");
    if (r.some((x) => !x[0] || x[2] !== 'blob:')) throw new Error(JSON.stringify(r));
    // Both are the same moment and the same way up: close to each other, but not the same.
    const off = await js(w, `(() => { const px = [...document.querySelectorAll('.cmp img')].map((i) => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; const x = c.getContext('2d'); x.drawImage(i, 0, 0, 64, 48); return x.getImageData(0, 0, 64, 48).data; }); let d = 0; for (let i = 0; i < px[0].length; i++) d += Math.abs(px[0][i] - px[1][i]); return d / px[0].length; })()`);
    if (off > 12) throw new Error(`they’re ${off.toFixed(1)} apart`);
    await shot(w, 'squeeze-compare', 1300);
    await js(w, "document.querySelector('.cmp .closer').click(); document.querySelector('.cmp .closer').click()"); await shot(w, 'squeeze-closer', 600); await js(w, "document.querySelector('.cmp .closer').click()");
    const go = await js(w, "$('video').play().then(() => new Promise((r) => setTimeout(() => { const c = document.querySelector('.cmp').className; $('video').pause(); r(c); }, 200)))");
    if (go.includes(' on')) throw new Error('it should be gone while playing');
    await settled('it to come back when paused');
    return `${off.toFixed(2)} apart`;
  });
  await step('compress: turned and cropped', async () => {
    await js(w, "commit({ ...state, rot: 90, crop: { x: 0, y: 0, w: Math.round(K.W / 2 / 2) * 2, h: K.H } })"); await settled('the turned frame');
    await shot(w, 'squeeze-turned', 700);
    const p = await js(w, 'JSON.stringify(K.sizeUI.plan())');
    await js(w, "commit({ ...state, rot: 0, crop: null })"); await settled('the frame again');
    return p;
  });
  const save = async (name) => {
    const before = new Set(fs.readdirSync(path.dirname(at('x'))));
    await js(w, "document.querySelector('[data-mode=copy]').click()");
    const said = await js(w, "$('ctype').value"), note = await js(w, "document.querySelector('.compress .note').textContent"), t = Date.now();
    await js(w, 'save()');
    const made = fs.readdirSync(path.dirname(at('x'))).find((f) => !before.has(f) && /mp4$/.test(f) && !f.startsWith('.'));
    if (!made) throw new Error(`nothing saved: ${await js(w, "$('toastMsg').textContent")}`);
    const n = size(at(made));
    return { n, said, text: `${name}: said ${said}, came to ${(n / MB).toFixed(2)} MB in ${((Date.now() - t) / 1000).toFixed(1)} s. ${note}` };
  };
  for (const [codec, name] of (await js(w, 'codecList.map((c) => [c, CODECS[c].name])')).filter(([c]) => c !== 'hevc-slow' || !process.env.PANE_TEST_CLIP)) {
    await step(`compress: saved as ${name}`, async () => {
      await js(w, `[...document.querySelectorAll('.compress .seg button')].find((b) => b.dataset.v === '${codec}').click()`);
      await drag(35);
      await js(w, "new Promise((r) => { let n = 0; scrawl.on('tweak:measured', () => { if (++n === 2) r(); }); setTimeout(r, 9000); })");
      const r = await save(name), off = r.n / bytes(r.said) - 1;
      if (Math.abs(off) > (process.env.PANE_TEST_CLIP ? 0.1 : 0.25)) throw new Error(`${Math.round(off * 100)}% off. ${r.text}`);
      return r.text;
    });
  }
  await step('compress: a size you type', async () => {
    const want = Math.round(wasSize * (process.env.PANE_TEST_CLIP ? 0.4 : 0.8) / 1024);
    if (!process.env.PANE_TEST_CLIP) await js(w, 'commit({ ...state, mute: true })'); // its sound alone is bigger
    await js(w, `(() => { const b = $('ctype'); b.focus(); b.value = '${want} kb'; b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); b.blur(); b.dispatchEvent(new FocusEvent('blur')); })()`);
    if (!(await js(w, 'state.target'))) throw new Error('the size wasn’t taken');
    await settled('the frame at that size');
    await shot(w, 'squeeze-target', 500);
    const r = await save(`${want} KB`);
    if (r.n > want * 1024 || (process.env.PANE_TEST_CLIP && r.n < want * 1024 * 0.7)) throw new Error(r.text);
    return r.text;
  });
  await step('compress: several at once', async () => {
    fs.copyFileSync(path.join(__dirname, 'clip.mp4'), at('squeeze2.mp4'));
    const before = new Set(T.tweak.editors);
    T.tweak.open([at('squeeze.mp4'), at('squeeze2.mp4')]);
    const b = await until(() => [...T.tweak.editors].find((x) => !before.has(x)), 'the editor');
    await loaded(b);
    await until(() => js(b, "document.querySelectorAll('.compress .seg button').length > 1"), 'the types');
    await js(b, "[...document.querySelectorAll('.compress .seg button')].at(-1).click()");
    await until(() => js(b, "/\\d/.test($('cest').textContent)"), 'a size');
    await shot(b, 'squeeze-several', 900);
    const got = await js(b, "$('cest').textContent + ' ' + document.querySelector('.compress .note').textContent");
    // A video's picture can come before its size does.
    const drew = await until(() => js(b, "(() => { const it = K.items.find((i) => i.img && i.w); if (!it) return null; const w = it.w, tag = () => it.cell.firstChild.firstChild.tagName; it.w = 0; it.cell.firstChild.replaceChildren(); K.paintOne(it); const a = tag(); it.w = w; K.paintOne(it); return `${a} then ${tag()}`; })()"), 'its picture');
    if (drew !== 'IMG then CANVAS') throw new Error(drew);
    b.destroy();
    return got;
  });
  await step('compress: Original puts it all back', async () => {
    await js(w, "document.querySelector('.compress .seg button').click()");
    if (!process.env.PANE_TEST_CLIP) await js(w, 'commit({ ...state, mute: false })');
    if (await js(w, 'isDirty()')) throw new Error('still changed');
    await until(async () => (await shown()) !== 'cmp on', 'the comparison to go');
  });
  w.destroy();
}

try { require('../main.js'); } catch (e) { bad(e.stack); process.exit(1); }
app.whenReady().then(async () => {
  if (part === 'fail') bad('on purpose'); // proves that something wrong ends in an error
  else try { await look(); } catch (e) { bad(e.stack); }
  const t = Date.now();
  process.on('exit', () => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    console.log(wrong.length ? `\n${wrong.length} wrong` : `ok    quit (${Date.now() - t} ms)\n\nall well`);
    if (wrong.length) process.reallyExit(1); // Electron has settled its own exit code by now
  });
  setTimeout(() => { bad('it didn’t quit'); process.exit(1); }, 6000);
  app.quit();
});
setTimeout(() => { bad('it never finished'); process.exit(2); }, 240000);
