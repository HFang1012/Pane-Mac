// Runs all of Pane and looks at every window: any error on the way fails it, and pictures land in test/out/.
//   npx electron test/app.js                   on a Mac. Nothing shows, makes a sound or touches the pointer.
//   PANE_AS=win32 npx electron test/app.js     the same, with Windows' keys, words and looks
//   … test/app.js looks, or … test/app.js ways  only the windows, or only the ways each tool opens
//   … test/app.js squeeze                      only a video being compressed (PANE_TEST_CLIP: another video to use)
//   … test/app.js grab                         only Grab's wheel: its kinds and a file's details
//   … test/app.js zips                         only a JFIF picture, and ZIPs with the zip bomb check
//   … test/app.js jot                          only typing Jot's times
//   … test/app.js hide                         only Hide: its bar, drawing and page (test/hide.js looks at what shares see)
//   … test/app.js cue                          only Cue's board and page, on a sound engine that makes no sound.
//                                              PANE_CUE_NEW=1: as on a computer that has never had it
//   … test/app.js ways:jot,spin,wheels          only those, to run several at once (`wheels`: a wheel that stays, dots, the pages)
// On Windows (GitHub's; .github/workflows/windows.yml) it's all real: windows show, and files are really saved.
const electron = require('electron');
const { app, BrowserWindow, globalShortcut, systemPreferences } = electron;
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32', tag = WIN ? 'win' : process.env.PANE_AS === 'win32' ? 'as-win' : 'mac';
const [part, some] = (process.argv.slice(2).find((a) => /^(ways|looks|squeeze|zips|grab|jot|cue|hide|fail)/.test(a)) || '').split(':');
const out = path.join(__dirname, 'out', part && part !== "looks" ? `${tag}-${part}${some ? `-${some.replace(/\W/g, "-")}` : ""}` : tag), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pane-app-'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
Object.assign(process.env, { SCRAWL_TEST: '1', PANE_USER_DATA: path.join(dir, 'data'), PANE_NO_COUNT: '1' });
fs.mkdirSync(process.env.PANE_USER_DATA);

const wrong = [], said = new Set(), asked = [];
const bad = (s) => { if (!said.has(s)) { said.add(s); wrong.push(s); console.log(`FAIL  ${s}`); } };
process.on('uncaughtException', (e) => { bad(`main: ${e.stack}`); if (!app.isReady()) process.exit(1); });
process.on('unhandledRejection', (e) => bad(`main, a promise: ${e?.stack || e}`));
app.on('web-contents-created', (_e, wc) => {
  const who = () => { try { return path.basename(new URL(wc.getURL()).pathname); } catch { return '?'; } };
  wc.on('console-message', (e) => { if (e.level === 'error') bad(`${who()}: ${e.message} (${path.basename(e.sourceId || '')}:${e.lineNumber})`); });
  wc.on('render-process-gone', (_x, d) => { if (d.reason !== 'clean-exit') bad(`${who()} went away: ${d.reason}`); });
  wc.on('preload-error', (_x, p, e) => bad(`${path.basename(p)}: ${e.message}`));
});

// Cue's sound engine opens the microphone and the call's cable, or on GitHub's PCs finds neither: test/cue-engine.js
// answers for it. (test/win-helpers.js and test/cue.js try the real ones.)
{
  const cp = require('child_process'), { spawn } = cp;
  cp.spawn = (c, ...rest) => (path.basename(String(c)).replace(/\.exe$/i, '') === 'pane-cue' ? spawn(process.execPath, [path.join(__dirname, 'cue-engine.js')], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }) : spawn(c, ...rest));
}

if (!WIN) {
  // Someone may be using this Mac, maybe with their own Pane open.
  // So nothing makes a sound, hides or moves the real pointer, clicks, or tells their music player anything: the helpers
  // that would are swapped for one that only listens. This has to come before anything of Pane's is loaded.
  app.commandLine.appendSwitch('mute-audio');
  const cp = require('child_process'), { spawn, execFile } = cp, base = (c) => path.basename(String(c));
  const never = (c, args) => ['pane-pointer', 'pane-pulse', 'afplay', 'osascript'].includes(base(c)) || (base(c) === 'pane-grab' && args?.[0] === 'carry');
  // Hide's would cover parts of their screen: what it's told lands in a file instead.
  const hide = (c) => base(c) === 'pane-hide';
  cp.spawn = (c, args, ...rest) => (hide(c) && !process.env.HIDE_REAL ? spawn('/bin/sh', ['-c', `echo '{"ev":"ready"}'; exec cat >> '${path.join(dir, 'hide-told')}'`], ...rest) : never(c, args) ? spawn('/bin/sh', ['-c', 'cat > /dev/null'], ...rest) : spawn(c, args, ...rest));
  cp.execFile = (c, args, ...rest) => (never(c, args) ? execFile('/usr/bin/false', [], ...rest) : execFile(c, args, ...rest));
  for (const f of ['show', 'showInactive', 'focus', 'moveTop', 'maximize', 'restore', 'setFullScreen', 'setSimpleFullScreen']) BrowserWindow.prototype[f] = () => {};
  app.focus = () => {};
  app.dock.hide();
  globalShortcut.register = () => true;
  systemPreferences.isTrustedAccessibilityClient = () => true;
  // Nothing asks this Mac's owner for permission, opens System Settings or a website, or goes in their Trash.
  asked.length = 0;
  systemPreferences.askForMediaAccess = async (what) => { asked.push(what); process.env.PANE_CUE_MIC = 'granted'; return true; };
  electron.shell.openExternal = async (url) => { asked.push(url); };
  electron.shell.trashItem = async (f) => { fs.mkdirSync(path.join(dir, 'trash'), { recursive: true }); fs.renameSync(f, path.join(dir, 'trash', `${Date.now()} ${path.basename(f)}`)); };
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
// Buttons that lie where the window is dragged. macOS and Windows take a press there before the page hears of it, and
// sendInputEvent and click() skip that, so it's worked out here as Chromium does: in page order, the last thing over a
// spot decides, even a see-through one. Only visibility: hidden takes a thing out.
const DRAGS = `(() => {
  const areas = [];
  for (const e of document.querySelectorAll('*')) {
    const c = getComputedStyle(e), how = c.webkitAppRegion;
    if ((how !== 'drag' && how !== 'no-drag') || c.visibility !== 'visible' || !(e instanceof HTMLElement)) continue;
    const r = e.getBoundingClientRect();
    if (r.width && r.height) areas.push([how === 'drag', r, e]);
  }
  const out = [];
  for (const b of document.querySelectorAll('button, input, textarea, [role="button"], [role="switch"]')) {
    if (!b.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const q = b.getBoundingClientRect(), x = q.x + q.width / 2, y = q.y + q.height / 2;
    if (!b.contains(document.elementFromPoint(x, y))) continue;
    const top = areas.findLast(([, r]) => x >= r.left && x < r.right && y >= r.top && y < r.bottom);
    if (top?.[0]) out.push((b.id || b.textContent.trim().slice(0, 20) || b.className) + ' (under ' + (top[2].id || top[2].className || top[2].tagName) + ')');
  }
  return out;
})()`;
async function shot(w, name, settle = 500) {
  await loaded(w);
  await wait(settle);
  const img = await w.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
  if (img.isEmpty()) throw new Error(`${name} drew nothing`);
  fs.writeFileSync(path.join(out, `${name}.png`), img.toPNG());
  if (!w.isDestroyed()) { const stuck = await w.webContents.executeJavaScript(DRAGS).catch(() => []); if (stuck.length) bad(`${name}: these drag the window instead of being pressed: ${stuck.join(', ')}`); }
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
  fs.writeFileSync(at('photo.jfif'), electron.nativeImage.createFromPath(at('picture.png')).toJPEG(90));
  const Pack = require('../tweak-pack.js'), zeros = Buffer.alloc(110 * 1024 * 1024);
  await Pack.zip(at('things.zip'), [...['picture.png', 'note.txt', 'clip.mp4'].map((n) => ({ name: n, file: at(n) })), { name: 'Letters/2026/letter.docx', file: at('letter.docx') }], 6);
  await Pack.zip(at('bomb.zip'), Array.from({ length: 10 }, (_, i) => ({ name: `${i}.bin`, data: zeros })), 9);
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
  const did = {}, acts = new Map([...T.tools.live].map(([id, t]) => [id, t.act]));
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
  for (const [id, t] of T.tools.live) if (acts.has(id)) t.act = acts.get(id); // the steps after this open them for real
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
  if (part === 'jot') { await jotTimes(T); return; }
  if (part === 'grab') { await grabWheel(T, at, set); return; }
  if (part === 'zips') { await picturesAndZips(T, at); return; }
  if (part === 'squeeze') { await squeeze(T, at); return; }
  if (part === 'cue') { await cueBoard(T, at, set); return; }
  if (part === 'hide') { await hideThings(T, set); return; }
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
  await picturesAndZips(T, at);
  await squeeze(T, at);
  await grabWheel(T, at, set);
  await jotTimes(T);
  await cueBoard(T, at, set);
  await hideThings(T, set);
  const W = global.__scrawlTest.winUI;
  if (W) {
    await step('tray menu', async () => { W.test.openPop(); const p = await until(() => W.test.pop()?.open && W.test.pop(), 'the menu'); await shot(p.win, 'tray', 700); W.test.closePop(); });
    await step('tray note', async () => { await wait(400); W.test.openPop(true); const p = await until(() => W.test.pop()?.open && W.test.pop(), 'the note'); await shot(p.win, 'tray-note', 700); W.test.closePop(); });
  }
  await step('away', async () => { T.showAway(true); const w = await until(() => T.awayWins()[0], 'Away'); await shot(w.win || w, 'away', 2500); T.hideAway(); await wait(900); });
  for (const [id, w] of T.overlays) if (w?.webContents) await step(`overlay ${id}`, async () => { await loaded(w); });
}

// Jot's times, typed with real keys.
async function jotTimes(T) {
  const js = (w, code) => w.webContents.executeJavaScript(code, true);
  T.jot.close(); await until(() => !T.jot.composer(), 'the last note to go');
  T.jot.open();
  const w = (await until(() => T.jot.composer(), 'the note')).win;
  await until(() => js(w, "!!document.getElementById('atIn') && !!document.getElementById('when').textContent"), 'its page');
  await wait(700);
  const press = async (key, modifiers = []) => { for (const type of ['keyDown', 'keyUp']) w.webContents.sendInputEvent({ type, keyCode: key, modifiers }); await wait(30); };
  const type = async (id, text) => { await js(w, `document.getElementById('${id}').blur(); document.getElementById('${id}').focus()`); await wait(80); for (const c of text) w.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(120); };
  const see = () => js(w, "({ own: document.getElementById('own').value, at: document.getElementById('atIn').value, half: document.getElementById('half').textContent, h24: document.getElementById('half').hidden, day: document.getElementById('atDay').textContent, when: document.getElementById('when').textContent, focus: document.activeElement.id })");
  const must = (ok, what) => { if (!ok) throw new Error(what); };
  w.webContents.focus();
  await step('jot: a length you type', async () => {
    await js(w, "document.getElementById('modeIn').click()");
    await type('own', '1h 30m'); await shot(w, 'jot-length', 450);
    const comes = async (min) => { const { when } = await see(); return (await js(w, `[${min} - 1, ${min}].map((m) => 'at ' + clock(Date.now() + m * 60000))`)).includes(when); }; // the minute may have turned
    must(await comes(90), JSON.stringify(await see()));
    await press('Up'); must((await see()).own === '1h 35m', JSON.stringify(await see()));
    await press('Down', ['shift']); must((await see()).own === '1h 34m', JSON.stringify(await see()));
    await type('own', '1h x'); must(/^try/.test((await see()).when), JSON.stringify(await see()));
    await js(w, 'text.focus()').catch(() => js(w, "document.getElementById('text').focus()"));
    await wait(60);
    const r = await see(); must(r.own === '1h' && (await comes(60)), `after nonsense: ${JSON.stringify(r)}`);
    await type('own', '45'); await press('Return');
    const e = await see(); must(e.own === '45m' && e.focus === 'text', JSON.stringify(e));
    await shot(w, 'jot-length-set', 450);
    return e.when;
  });
  await step('jot: a time of day you type', async () => {
    await js(w, "document.getElementById('modeAt').click()"); await wait(150);
    const got = [];
    const says = async (text, at, half) => { await type('atIn', text); await press('Return'); const r = await see(); must(r.at === (r.h24 ? at[1] : at[0]) && (r.h24 || r.half === half) && r.focus === 'text', `${text}: ${JSON.stringify(r)}`); got.push(`${text} → ${r.at} ${r.half} ${r.day}`); };
    await says('430p', ['4:30', '16:30'], 'PM');
    await says('16:45', ['4:45', '16:45'], 'PM');
    await says('9am', ['9:00', '09:00'], 'AM');
    await says('tomorrow 8am', ['8:00', '08:00'], 'AM'); must((await see()).day === 'Tomorrow', 'not tomorrow');
    await type('atIn', '515pm'); await shot(w, 'jot-time-typing', 400);
    await press('Up'); must(/5:20$|17:20/.test((await see()).at), JSON.stringify(await see()));
    if (!(await see()).h24) { await js(w, "document.getElementById('half').click()"); must((await see()).half === 'AM', 'AM and PM didn’t swap'); }
    await js(w, "document.getElementById('atDay').click()"); await wait(400); await shot(w, 'jot-time', 200);
    await type('atIn', '99'); await js(w, "document.getElementById('text').value = 'Test'"); await press('Return', ['meta']); await wait(200);
    must(!!T.jot.composer() && !T.jot.notes().some((n) => n.text === 'Test'), 'it sent a time it couldn’t read');
    await js(w, "document.getElementById('text').blur(); document.getElementById('atIn').blur()"); await wait(60);
    const fits = await js(w, "(() => { const r = document.getElementById('atRow').getBoundingClientRect(); return [...document.querySelectorAll('#atRow *')].every((x) => x.getBoundingClientRect().right <= r.right + 0.5); })()"); must(fits, 'it doesn’t fit');
    return got.join(', ');
  });
  await step('jot: sent for tomorrow', async () => {
    await type('atIn', 'tomorrow 11:59pm'); const before = T.jot.notes().length;
    await press('Return', ['meta']);
    const n = await until(() => T.jot.notes().length > before && T.jot.notes().at(-1), 'the note');
    const d = new Date(n.due), t = new Date(Date.now() + 86400000);
    must(d.getDate() === t.getDate() && d.getHours() === 23 && d.getMinutes() === 59, d.toString());
    return d.toString().slice(0, 21);
  });
}

// Hide: its bar, everything you can do with a shape while drawing, and its page. On a Mac the helper is a file that
// keeps what it's told; on Windows it's the real one.
async function hideThings(T, set) {
  const ipc = electron.ipcMain, js = (w, code) => w.webContents.executeJavaScript(code, true), H = () => T.tools.live.get('hide');
  if (!H()) return;
  const find = (name) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes(`hide/${name}`));
  const told = () => (WIN ? [] : fs.readFileSync(path.join(dir, 'hide-told'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
  const send = (w, type, x, y, more = {}) => w.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...more });
  const drag = async (w, a, b, more = {}) => {
    const down = { button: 'left', clickCount: 1, ...more };
    send(w, 'mouseMove', ...a); send(w, 'mouseDown', ...a, down);
    for (let i = 1; i <= 8; i++) { send(w, 'mouseMove', a[0] + ((b[0] - a[0]) * i) / 8, a[1] + ((b[1] - a[1]) * i) / 8, { button: 'left', modifiers: ['leftButtonDown', ...(more.modifiers || [])] }); await wait(16); }
    send(w, 'mouseUp', ...b, down); await wait(120);
  };
  const shapes = () => H().test.shapes(), last = () => shapes().at(-1);
  const near = (s, x, y, w, h) => [s.x - x, s.y - y, s.w - w, s.h - h].every((d) => Math.abs(d) <= 1.5);
  const layer = async () => { const w = await until(() => find('draw.html'), 'somewhere to draw'); await until(() => js(w, 'document.getElementById("bar").style.left !== "" && document.querySelectorAll(".still").length === 0'), 'its bar'); await wait(450); return w; };
  const begin = async () => { ipc.emit('hide:try', { sender: set.webContents }); return layer(); };
  // The middle of something on the page, and a real click there: the pointer goes to it in steps first, as yours would.
  const mid = (w, q) => js(w, `(() => { const b = document.querySelector(${JSON.stringify(q)}).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
  let was = [600, 300];
  const press = async (w, q) => {
    const to = await mid(w, q);
    for (let i = 1; i <= 10; i++) { send(w, 'mouseMove', was[0] + ((to[0] - was[0]) * i) / 10, was[1] + ((to[1] - was[1]) * i) / 10); await wait(12); }
    was = to; send(w, 'mouseDown', ...to, { button: 'left', clickCount: 1 }); await wait(30); send(w, 'mouseUp', ...to, { button: 'left', clickCount: 1 }); await wait(120);
  };
  const pick = (id) => press(w, `#tools [data-v=${id}]`);
  let w;
  // HIDE_REAL=1: the real helper, started by Pane as it would be. A small box in a corner for a few seconds, and only what's inside it is captured.
  if (process.env.HIDE_REAL) {
    await step('hide: with its real helper', async () => {
      const d = electron.screen.getPrimaryDisplay(), box = { id: 'real', kind: 'box', x: 24, y: d.bounds.height - 260, w: 260, h: 120 }; let on = false;
      H().test.put(box, d); const hear = (b) => { if (/"live","on":true/.test(b)) on = true; }; await until(() => H().test.helper(), 'the helper'); H().test.helper().stdout.on('data', hear);
      await until(() => on, 'your picture of it'); await wait(700);
      const f = path.join(dir, 'real.png'); require('child_process').execFileSync('/usr/sbin/screencapture', ['-x', '-R', `${box.x + 8},${box.y + 8},${box.w - 16},${box.h - 16}`, f]);
      const i = electron.nativeImage.createFromPath(f), { width } = i.getSize(), px = i.toBitmap(); fs.unlinkSync(f); let most = 0;
      for (let k = 4; k < px.length; k += 4) if ((k / 4) % width) most = Math.max(most, Math.abs(px[k] - px[k - 4]));
      must(most <= 6, `something sharp is in a capture of it (a step of ${most})`);
    });
    return;
  }
  await step('hide: its bar, and Done', async () => {
    w = await begin(); must(H().test.hand() === 'box', 'no box in hand'); await shot(w, 'hide-bar', 100);
    const home = await mid(w, '#bar');
    await press(w, '#done'); await until(() => !find('draw.html') && !H().test.hand(), 'Done to finish');
    H().shortcut(); w = await layer(); must(H().test.hand() === 'box', 'its key didn’t start it'); H().shortcut(); await until(() => !find('draw.html'), 'its key to finish it');
    w = await begin(); const g = await mid(w, '#grip'); await drag(w, g, [g[0] - 100, g[1] - 400]); const moved = await mid(w, '#bar');
    must(Math.abs(moved[0] - home[0] + 100) < 4 && Math.abs(moved[1] - home[1] + 400) < 4, `the bar went from ${home} to ${moved}`); must(!shapes().length, 'moving the bar drew something');
    await shot(w, 'hide-bar-moved', 250); await press(w, '#done'); await until(() => !find('draw.html'), 'Done, once it’s moved');
    w = await begin(); const again = await mid(w, '#bar'); must(Math.abs(again[0] - moved[0]) < 4 && Math.abs(again[1] - moved[1]) < 4, 'it forgot where it was put');
    const g2 = await mid(w, '#grip'); await drag(w, g2, [-50, 20000]); const low = await js(w, '(() => { const b = document.getElementById("bar").getBoundingClientRect(); return [b.left, innerHeight - b.bottom]; })()'); must(low[0] >= 0 && low[1] >= 0, `it can be dragged off the screen: ${low}`);
    const g3 = await mid(w, '#grip'); await drag(w, g3, [g3[0] + (await js(w, 'innerWidth - document.getElementById("bar").offsetWidth')) / 2, g3[1] - 66]);
    for (const v of ['me', 'all', 'them']) { await press(w, `#who [data-v=${v}]`); must(T.settings().hide.who === v, `${v} wasn’t chosen`); }
    for (const v of ['blocks', 'solid']) { await press(w, `#looks [data-v=${v}]`); must(T.settings().hide.look === v, `${v} wasn’t chosen`); }
    await wait(350); await press(w, '#colors [data-v="#3A7BEA"]'); must(T.settings().hide.color === '#3A7BEA', 'no blue'); await shot(w, 'hide-bar-color', 300);
    await press(w, '#looks [data-v=blur]'); await press(w, '#done'); await until(() => !find('draw.html'), 'Done');
    H().held.open(); w = await layer(); await drag(w, [300, 200], [420, 290], { modifiers: ['shift'] }); must(near(last(), 300, 200, 120, 90), `held with ⇧: ${JSON.stringify(last())}`); H().held.close(true); await until(() => !find('draw.html'), 'letting go to finish'); ipc.emit('hide:clear', {}); must(!shapes().length, 'it didn’t clear');
  });
  await step('hide: a box, drawn, moved, pulled and removed', async () => {
    w = await begin();
    await drag(w, [300, 200], [520, 290]); must(shapes().length === 1 && near(last(), 300, 200, 220, 90), JSON.stringify(last()));
    await drag(w, [400, 240], [440, 300]); must(shapes().length === 1 && near(last(), 340, 260, 220, 90), `moved: ${JSON.stringify(last())}`);
    await drag(w, [560, 350], [600, 400]); must(near(last(), 340, 260, 260, 140), `pulled: ${JSON.stringify(last())}`);
    await drag(w, [340, 260], [620, 420]); must(near(last(), 600, 400, 20, 20), `pulled past itself: ${JSON.stringify(last())}`);
    await drag(w, [700, 200], [760, 330], { modifiers: ['shift'] }); must(Math.abs(last().w - last().h) < 1, `not square: ${JSON.stringify(last())}`);
    send(w, 'mouseMove', 730, 260); await shot(w, 'hide-draw', 400);
    send(w, 'mouseDown', 900, 500, { button: 'left', clickCount: 1 }); send(w, 'mouseUp', 900, 500, { button: 'left', clickCount: 1 }); await wait(120); must(shapes().length === 2, 'a click made a shape');
    const x = await js(w, '(() => { const b = document.querySelectorAll(".shape .x")[1].getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()');
    send(w, 'mouseMove', ...x); send(w, 'mouseDown', ...x, { button: 'left', clickCount: 1 }); send(w, 'mouseUp', ...x, { button: 'left', clickCount: 1 }); await wait(150); must(shapes().length === 1, 'its cross did nothing');
  });
  await step('hide: hidden from you, and from everyone', async () => {
    must(last().who === 'them', last().who); const at = last(), over = [at.x + at.w / 2, at.y + at.h / 2], q = `.shape[data-id="${at.id}"] .w`;
    for (const v of ['all', 'me', 'them']) { send(w, 'mouseMove', ...over); was = over; await wait(300); await press(w, q); must(shapes().find((s) => s.id === at.id).who === v, `it’s from ${last().who}, not ${v}`); if (v === 'all') await shot(w, 'hide-who', 250); }
    await press(w, '#who [data-v=me]'); must(shapes()[0].who === 'them', 'the one that was there changed too'); await shot(w, 'hide-who-next', 250);
    await drag(w, [900, 300], [1040, 380]); must(last().who === 'me', last().who); if (!WIN) { const t = told(); must(t.at(-1).shape.who === 'me', 'the helper wasn’t told'); must(tag !== 'mac' || t.some((m) => m.op === 'hand' && m.windows.length && m.windows.every((n) => n > 0)), 'the helper doesn’t know the window'); }
    await press(w, '#peek'); await shot(w, 'hide-peek', 300); must(H().test.hand(), 'looking put it down'); if (!WIN) must(told().at(-1).op === 'peek', 'the helper wasn’t asked');
    send(w, 'mouseMove', 970, 340); await wait(300); ipc.emit('hide:drop', { sender: w.webContents }, last().id); await wait(3600);
    await press(w, '#who [data-v=them]'); await js(w, `list = list.filter((s) => s.id === '${at.id}'); draw()`);
  });
  await step('hide: an oval, the brush, the eraser', async () => {
    await pick('oval'); await until(() => js(w, 'document.body.classList.contains("oval")'), 'the oval'); await drag(w, [200, 500], [320, 580]); must(last().kind === 'oval', last().kind);
    await pick('brush'); await until(() => js(w, 'document.body.classList.contains("brush")'), 'the brush'); await drag(w, [450, 600], [700, 640]); must(last().kind === 'brush' && last().pts.length > 6, JSON.stringify(last()));
    send(w, 'mouseWheel', 600, 640, { deltaX: 0, deltaY: 120, canScroll: true }); await wait(250); must(T.settings().hide.brush !== 44, 'scrolling left the brush as it was');
    await shot(w, 'hide-brush', 350);
    await wait(200); await pick('eraser'); await until(() => js(w, 'document.body.classList.contains("erase")'), 'the eraser');
    send(w, 'mouseMove', 260, 540); await shot(w, 'hide-erase', 300);
    await drag(w, [210, 505], [212, 506]); must(shapes().length === 3, 'it erased an oval from its empty corner');
    await drag(w, [260, 540], [580, 621]); must(shapes().length === 1, `${shapes().length} left`);
  });
  await step('hide: put down, checked, cleared', async () => {
    must(H().escape() && !H().test.hand(), 'Esc left it in hand'); await until(() => !find('draw.html'), 'it to go'); must(shapes().length === 1, 'Esc took a shape');
    await wait(500); must(JSON.parse(fs.readFileSync(path.join(process.env.PANE_USER_DATA, 'hide.json'))).length === 1, 'it wasn’t kept');
    ipc.emit('hide:peek', {}); if (!WIN) await until(() => told().some((m) => m.op === 'peek'), 'the helper to hear');
    if (!WIN) { const t = told(); must(t[0].op === 'look' && t[1].op === 'shapes' && t.some((m) => m.op === 'set') && t.some((m) => m.op === 'drop') && t.filter((m) => m.op === 'warm').at(-1).on === false, t.map((m) => m.op).join(' ').slice(0, 300)); }
    must(H().test.helper(), 'the helper isn’t running');
    H().test.helper().kill(); await wait(700); must(H().test.helper(), 'it didn’t come back after stopping');
    if (!WIN) { await until(() => told().at(-1).op === 'shapes', 'it to be told again'); must(told().at(-1).shapes.length === 1, 'the shape was lost'); }
  });
  await step('hide: its page', async () => {
    await js(set, "showPage('hide', false)"); await shot(set, 'hide-page', 900);
    must((await js(set, "document.getElementById('hideCount').textContent")) === '1 shape hiding things', await js(set, "document.getElementById('hideCount').textContent"));
    for (const l of ['blocks', 'solid']) { await js(set, `document.querySelector('.hlooks [data-v=${l}]').click()`); await until(() => T.settings().hide.look === l, l); await shot(set, `hide-page-${l}`, 500); }
    await js(set, "document.querySelectorAll('.hcolors button')[3].click()"); await until(() => T.settings().hide.color === '#E5484D', 'red'); if (!WIN) await until(() => told().some((m) => m.op === 'look' && m.color === '#E5484D'), 'the helper to hear');
    H().test.hear({ ev: 'trouble', why: 'stopped' }); await wait(80); must((await js(set, "document.getElementById('hideCountSay').textContent")).startsWith('You stopped the recording'), 'it doesn’t say the picture stopped');
    await js(set, "document.getElementById('hidePower').click()"); await until(() => T.settings().hide.enabled === false && !H().test.helper(), 'it off'); must(shapes().length === 1, 'turning it off lost the shape');
    await js(set, "document.getElementById('hidePower').click()"); await until(() => H().test.helper(), 'it on again');
    await js(set, "document.getElementById('hideClear').click()"); await until(() => !shapes().length, 'it cleared'); await shot(set, 'hide-page-none', 300);
    await js(set, "document.querySelector('.hlooks [data-v=blur]').click()");
    for (const v of ['me', 'all', 'them']) { await js(set, `document.querySelector('.hwho [data-v=${v}]').click()`); await until(() => T.settings().hide.who === v, v); await shot(set, `hide-page-${v}`, 500); }
  });
  await step('hide: Show me how', async () => {
    await js(set, "document.getElementById('hideDemo').click()");
    for (const [ms, n] of [[2450, 1], [2000, 2], [2300, 3]]) await shot(set, `hide-demo-${n}`, ms);
    await js(set, 'closeDemo()');
  });
}

// Cue's board and page, on sounds of its own and the stand-in engine: pads, keys, the display, the mixer, Undo.
async function cueBoard(T, at, set) {
  const ipc = electron.ipcMain, js = (w, code) => w.webContents.executeJavaScript(code, true);
  if (!T.tools.live.has('cue')) return;
  const find = () => BrowserWindow.getAllWindows().find((w) => /cue.*board\.html/.test(w.webContents.getURL()));
  const open = async () => {
    ipc.emit('cue:try', { sender: set.webContents });
    const w = await until(find, 'the board');
    await until(() => js(w, "typeof V !== 'undefined' && !!V?.up && strips.size > 2"), 'what it shows');
    await wait(600);
    return w;
  };
  const view = (w) => js(w, 'V');
  const middle = (w, code) => js(w, `(() => { const b = (${code}).getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
  const press = async (w, p) => { for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) w.webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 }); await wait(160); };
  const type = async (w, keyCode) => { for (const t of ['keyDown', 'keyUp']) w.webContents.sendInputEvent({ type: t, keyCode }); await wait(160); };
  const fits = (w) => js(w, "(() => { const c = document.getElementById('card').getBoundingClientRect(); return [...document.querySelectorAll('#card > *:not(#toast):not(#drop)')].every((x) => { const b = x.getBoundingClientRect(); return b.left >= c.left && b.right <= c.right + 0.5 && b.bottom <= c.bottom; }); })()");
  const names = ['Airhorn', 'Sad trombone', 'Drum roll, please', 'Bruh', 'A very long name that needs more than the two lines it gets on a pad, by far', 'Applause', 'Crickets', 'Level up', 'Vine boom', 'Dial-up modem', 'Rimshot'];
  fs.mkdirSync(at('sounds'), { recursive: true });
  // Half a second of nothing, as a WAV.
  const wav = Buffer.alloc(44 + 8000); wav.write('RIFF', 0); wav.writeUInt32LE(8036, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(8000, 40);
  for (const n of names) fs.writeFileSync(path.join(at('sounds'), `${n}.wav`), wav);
  let w;
  await step('cue: the board, empty', async () => { w = await open(); await shot(w, 'cue-empty', 300); must(await fits(w), 'it doesn’t fit'); });
  await step('cue: adding sounds', async () => {
    ipc.emit('cue:add', { sender: w.webContents }, [...names.map((n) => path.join(at('sounds'), `${n}.wav`)), at('note.txt')]);
    await until(async () => (await view(w)).sounds.length === names.length, 'them');
    must((await js(w, "document.querySelector('#toast span').textContent")).startsWith('Added 11 sounds. 1 file'), await js(w, "document.querySelector('#toast span').textContent"));
    await shot(w, 'cue-added', 500);
    await js(w, "document.getElementById('toast').classList.remove('show')");
    await shot(w, 'cue-board', 600);
    const kept = JSON.parse(fs.readFileSync(path.join(process.env.PANE_USER_DATA, 'cue', 'library.json'), 'utf8')); must(kept.length === 11 && kept.every((x) => x.lufs === -10 && x.peak === 0.9), 'how loud they are isn’t kept');
    must(await fits(w), 'it doesn’t fit');
  });
  await step('cue: pads and keys play', async () => {
    await press(w, await middle(w, "document.querySelectorAll('.pad')[1]"));
    must((await view(w)).playing.length === 1, 'the pad didn’t play');
    await type(w, '5'); await type(w, '5'); await wait(500);
    const v = await view(w);
    must(v.playing.length === 3 && v.playing[2].id === v.sounds[4].id, `${v.playing.length} playing`);
    must((await js(w, "document.querySelectorAll('.pad.playing').length")) === 2, 'the pads aren’t lit');
    await shot(w, 'cue-playing', 350);
    await press(w, await middle(w, "document.getElementById('more')")); await shot(w, 'cue-others', 350);
    await type(w, 'Escape'); must(!!find() && !(await js(w, '!!pop')), 'Esc should only close the list');
    await press(w, await middle(w, "document.getElementById('pause')")); must((await view(w)).playing.at(-1).paused, 'it didn’t pause');
    const at0 = await js(w, "at[V.playing.at(-1).v]"); await wait(300); must((await js(w, "at[V.playing.at(-1).v]")) === at0, 'it went on');
    const seek = await js(w, "(() => { const b = document.getElementById('seek').getBoundingClientRect(); return { x: Math.round(b.left + b.width * 0.5), y: Math.round(b.top + 7) }; })()");
    await press(w, seek); const p = (await view(w)).playing.at(-1); must(Math.abs(p.at / p.length - 0.5) < 0.05, `went to ${p.at} of ${p.length}`);
    await press(w, await middle(w, "document.getElementById('stop')")); must((await view(w)).playing.every((x) => x.v !== p.v), 'it didn’t stop');
    ipc.emit('cue:stop', { sender: w.webContents }, null); await until(async () => !(await view(w)).playing.length, 'quiet');
  });
  await step('cue: the mixer', async () => {
    const f = "strips.get('call').fader";
    await js(w, `${f}.focus()`); await type(w, 'Down'); await type(w, 'Down'); await wait(400);
    must(Math.abs(T.settings().cue.call - 0.8) < 0.001, `call is ${T.settings().cue.call}`);
    const b = await js(w, `(() => { const b = ${f}.getBoundingClientRect(); return { x: Math.round(b.x + 15), y: Math.round(b.y + 14) }; })()`);
    await press(w, b); await wait(500); must(T.settings().cue.call > 1.7, `a press near the top gave ${T.settings().cue.call}`);
    // Scrolling on a fader in steps as small as a trackpad's: past the catch at 100%, both ways, and it stays put after.
    const h = "strips.get('headphones')", over = await middle(w, `${h}.fader`), was = T.settings().cue.headphones;
    const scroll = async (deltaY) => { for (let i = 0; i < 30; i++) { w.webContents.sendInputEvent({ type: 'mouseWheel', ...over, deltaX: 0, deltaY, canScroll: true, hasPreciseScrollingDeltas: true }); await wait(16); } await wait(500); return T.settings().cue.headphones; };
    must(was === 1, `it began at ${was}`);
    const one = await scroll(4); must(Math.abs(one - 1) > 0.2, `scrolling left it at ${one}`);
    const back = await scroll(-4); must(Math.abs(back - 1) < 0.02, `scrolling back gave ${back}`);
    const other = await scroll(-4); must((other - 1) * (one - 1) < 0, `both ways went one way: ${one}, ${other}`);
    must((one > 1) === !(await view(w)).natural, `up went the wrong way: ${one}`); // 4 is up on a mouse, and down on a Mac that scrolls naturally
    await wait(1100); must(Math.abs((await js(w, `${h}.v`)) - other) < 0.011, 'the fader moved by itself');
    console.log(`      scrolling: ${one}, ${back}, ${other}`);
    await js(w, `${h}.fader.focus()`); await press(w, over); await js(w, `${h}.fader.dispatchEvent(new MouseEvent('dblclick'))`); await wait(400);
    if (process.env.PANE_CUE_NEW && tag === 'mac') { // the first press asks; the engine starts again to see the answer
      await shot(w, 'cue-new', 200);
      await press(w, await middle(w, "strips.get('mic').box.querySelector('.cut')")); must(asked.join() === 'microphone', `asked for ${asked}`);
      await until(async () => (await view(w)).mic.access === 'granted', 'the microphone', 4000); await wait(200);
    }
    await press(w, await middle(w, "strips.get('mic').box.querySelector('.cut')")); await wait(400); must(T.settings().cue.micOn === false, 'the microphone stayed on'); await shot(w, 'cue-muted', 300);
    await press(w, await middle(w, "strips.get('mic').box.querySelector('.cut')"));
    await press(w, await middle(w, "document.querySelector('.plus button')")); await shot(w, 'cue-apps', 450);
    await press(w, await middle(w, "pop.box.querySelectorAll('.list .item')[1]")); await wait(400); must(T.settings().cue.appsOn.join() === 'com.spotify.client', T.settings().cue.appsOn.join());
    await press(w, await middle(w, "pop.box.querySelectorAll('.list .item')[2]")); await wait(400); await shot(w, 'cue-apps-on', 300);
    await press(w, await middle(w, "document.getElementById('hint')")); must(!(await js(w, '!!pop')), 'a click away left the list open');
    await press(w, await middle(w, "strips.get('headphones').box.querySelector('.pick')")); await shot(w, 'cue-outputs', 400);
    await press(w, await middle(w, "pop.box.querySelectorAll('.item')[2]")); await wait(400); must(T.settings().cue.output === 'speakers', `${T.settings().cue.output}`);
    must(await fits(w), 'it doesn’t fit'); await shot(w, 'cue-mixer', 900);
  });
  await step('cue: rename, remove, undo', async () => {
    await js(w, "padMenu(V.sounds[0].id, pads.get(V.sounds[0].id))"); await shot(w, 'cue-menu', 400);
    await press(w, await middle(w, "pop.box.querySelectorAll('.item')[0]")); await js(w, "document.querySelector('.pad input').value = 'Horn'"); await type(w, 'Return');
    must((await view(w)).sounds[0].name === 'Horn', (await view(w)).sounds[0].name);
    ipc.emit('cue:remove', { sender: w.webContents }, (await view(w)).sounds[0].id); await until(async () => (await view(w)).sounds.length === 10, 'it to go'); await shot(w, 'cue-undo', 400);
    await press(w, await middle(w, "document.querySelector('#toast button')")); await until(async () => (await view(w)).sounds[0].name === 'Horn', 'it to come back');
  });
  // The pointer, pressed on one place and let go on another, with the places between.
  const drag = async (w, from, to, mid) => {
    const ev = (type, p) => w.webContents.sendInputEvent({ type, x: Math.round(p.x), y: Math.round(p.y), button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) });
    w.webContents.sendInputEvent({ type: 'mouseMove', ...from }); ev('mouseDown', from);
    for (let i = 1; i <= 12; i++) { ev('mouseMove', { x: from.x + (to.x - from.x) * i / 12, y: from.y + (to.y - from.y) * i / 12 }); await wait(16); }
    await wait(150); await mid?.(); ev('mouseUp', to); await wait(450);
  };
  const order = async (w) => (await view(w)).sounds.map((x) => x.name);
  const chord = async (w, keyCode, modifiers = []) => { for (const t of ['keyDown', 'keyUp']) w.webContents.sendInputEvent({ type: t, keyCode, modifiers }); await wait(250); };
  const plays = async (w, name) => { const v = await view(w), on = v.playing.map((p) => v.sounds.find((x) => x.id === p.id).name); ipc.emit('cue:stop', { sender: w.webContents }, null); await wait(200); must(on.join() === name, `“${on}” played, not “${name}”`); };
  await step('cue: pads dragged into order', async () => {
    const was = await order(w), pad = (i) => `document.querySelectorAll('.pad')[${i}]`, dots = (i) => `${pad(i)}.querySelector('.dots')`;
    await drag(w, await middle(w, dots(0)), await middle(w, dots(4)), () => shot(w, 'cue-drag', 100));
    const moved = [...was.slice(1, 5), was[0], ...was.slice(5)];
    must((await order(w)).join() === moved.join(), await order(w)); must(!(await view(w)).playing.length, 'dragging played it'); must(!(await js(w, '!!pop')), 'letting go opened its menu');
    must(JSON.parse(fs.readFileSync(path.join(process.env.PANE_USER_DATA, 'cue', 'library.json'), 'utf8')).map((x) => x.name).join() === moved.join(), 'the order isn’t kept');
    must((await js(w, `${pad(4)}.querySelector('.num').textContent`)) === '5', 'its number didn’t follow');
    await press(w, await middle(w, dots(4))); await shot(w, 'cue-menu-keys', 350); must(await js(w, '!!pop'), 'its dots no longer open its menu');
    await js(w, "[...pop.box.querySelectorAll('.item')].find((b) => b.textContent === 'Rearrange').click()"); await wait(200);
    await drag(w, await middle(w, pad(4)), await middle(w, pad(0)), () => shot(w, 'cue-arrange', 100));
    must((await order(w)).join() === was.join(), await order(w)); must(!(await view(w)).playing.length, 'arranging played it');
    // Esc puts one you're holding back, and then is done arranging.
    await drag(w, await middle(w, pad(1)), await middle(w, pad(5)), () => type(w, 'Escape')); must((await order(w)).join() === was.join(), 'Esc didn’t put it back');
    await type(w, 'Escape'); must(!!find() && !(await js(w, 'arranging')), 'Esc should only end arranging');
    await press(w, await middle(w, pad(1))); await plays(w, was[1]);
    // By the bottom edge, the pads roll along.
    const top = await js(w, "(() => { const b = document.getElementById('pads').getBoundingClientRect(); return { x: Math.round(b.x + 60), y: Math.round(b.bottom - 6) }; })()");
    await drag(w, await middle(w, dots(0)), top, async () => { await wait(900); must(await js(w, "document.getElementById('pads').scrollTop > 20"), 'it didn’t roll'); await type(w, 'Escape'); });
    await js(w, "document.getElementById('pads').scrollTop = 0"); must((await order(w)).join() === was.join(), 'rolling changed the order');
  });
  await step('cue: a sound’s own keys', async () => {
    const s = (await view(w)).sounds, ask = async (i) => { await js(w, `keysPop(V.sounds[${i}].id, pads.get(V.sounds[${i}].id))`); await wait(300); }, warn = () => js(w, "pop?.box.querySelector('.say.warn')?.textContent || ''");
    const both = WIN || process.env.PANE_AS === 'win32' ? 'Ctrl+Alt+' : '⌃⌥', acc = 'Control+Alt+B';
    await ask(1); await shot(w, 'cue-keys', 300);
    await chord(w, '3'); must((await warn()).startsWith('Numbers'), `3: ${await warn()}`);
    await chord(w, 'C', ['control']); must((await warn()).startsWith('Your apps'), `Ctrl+C: ${await warn()}`); await shot(w, 'cue-keys-no', 400);
    pressed.delete(acc); await chord(w, 'B', ['control', 'alt']);
    must(!(await js(w, '!!pop')) && (await view(w)).sounds[1].keys?.text === `${both}B`, `${await warn()} ${JSON.stringify((await view(w)).sounds[1].keys)}`);
    must(pressed.has(acc), 'it isn’t held from other apps'); pressed.get(acc)(); await wait(250); await plays(w, s[1].name); await shot(w, 'cue-own', 300);
    await ask(2); await chord(w, 'B', ['control', 'alt']); must((await warn()).includes(`plays “${s[1].name}”`), `twice: ${await warn()}`);
    await chord(w, 'Q'); must((await view(w)).sounds[2].keys?.text === 'Q' && !pressed.has('Q'), 'a letter by itself');
    await chord(w, 'Q'); await plays(w, s[2].name); await chord(w, '3'); await plays(w, s[2].name);
    // One another app has is given back.
    const real = globalShortcut.register; globalShortcut.register = (k, f) => (k === 'F9' ? false : real(k, f));
    try { await ask(2); await chord(w, 'F9'); must((await warn()).includes('another app'), `F9: ${await warn()}`); must((await view(w)).sounds[2].keys?.text === 'Q', 'its old keys went'); } finally { globalShortcut.register = real; }
    await js(w, "[...pop.box.querySelectorAll('.item')].find((b) => b.textContent === 'Remove keys').click()"); await wait(300); must(!(await view(w)).sounds[2].keys, 'they stayed'); await type(w, 'Q'); must(!(await view(w)).playing.length, 'it still plays');
    must(await fits(w), 'it doesn’t fit');
  });
  await step('cue: Esc closes it, and so does its shortcut', async () => {
    await type(w, 'Escape'); await until(() => !find(), 'it to go');
    // With sounds on it, losing the keyboard closes it: it mustn't do that by itself as it opens.
    const t0 = Date.now(), seen = [], note = (what) => (e, x) => seen.push(`${Date.now() - t0} ${what} ${path.basename(x.webContents.getURL().split('?')[0]) || x.id}`), got = note('focus'), lost = note('blur');
    app.on('browser-window-focus', got); app.on('browser-window-blur', lost);
    try {
      w = await open(); const { id } = w;
      await wait(400); must(find()?.id === id && !(await js(w, "document.body.classList.contains('leaving')")), `it closed by itself (${seen.join(', ')})`);
      pressed.get(T.settings().cue.keys.accelerator)(); await until(() => !find(), `it to go (${seen.join(', ')})`, 4000);
    } finally { app.off('browser-window-focus', got); app.off('browser-window-blur', lost); }
    return seen.join(', ');
  });
  await step('cue: its page', async () => {
    await js(set, "showPage('cue', false)"); await shot(set, 'cue-page', 900);
    const tall = [await js(set, 'document.scrollingElement.scrollHeight')];
    await until(() => js(set, "typeof cueSort === 'function'"), 'dragging');
    const row = (i, c) => `document.querySelectorAll('.cu-row')[${i}].querySelector('${c}')`, listed = () => js(set, "[...document.querySelectorAll('.cu-row')].map((r) => r.querySelector('input').value).join()"), before = await listed(), kept = () => JSON.parse(fs.readFileSync(path.join(process.env.PANE_USER_DATA, 'cue', 'library.json'), 'utf8'));
    await drag(set, await middle(set, row(0, '.cu-grip')), await middle(set, row(2, '.cu-grip')), () => shot(set, 'cue-page-drag', 100));
    const l = before.split(/,(?! )/), now = await listed(); must(now.startsWith(`${l[1]},${l[2]},${l[0]},`), `dragged: ${now}`); must(kept().map((x) => x.name).join() === now, 'the order isn’t kept');
    await js(set, `${row(2, '.cu-grip')}.focus()`); await type(set, 'Up'); await type(set, 'Up'); await wait(300); must((await listed()) === before, `by arrow keys: ${await listed()}`);
    const apart = await js(set, "[...document.querySelectorAll('.cu-row')].every((r) => { const b = [...r.children].map((c) => c.getBoundingClientRect()); return b[2].width > 90 && b.every((x, i) => !i || x.left >= b[i - 1].right - 9) && b.at(-1).right <= r.getBoundingClientRect().right; })"); must(apart, 'a row’s parts lie over each other');
    await press(set, await middle(set, row(0, '.own'))); await shot(set, 'cue-page-keys', 300);
    await chord(set, 'F8'); await wait(200); must(kept()[0].keys === 'F8' && (await js(set, `${row(0, '.own')}.textContent`)) === 'F8', `${await js(set, "document.getElementById('cuCount').textContent")} ${kept()[0].keys}`); await shot(set, 'cue-page-own', 300);
    await press(set, await middle(set, row(0, '.own'))); await type(set, 'Backspace'); await wait(200); must(!kept()[0].keys, 'they weren’t removed');
    for (const t of ['call', 'more']) { await js(set, `document.querySelector('#cuTabs [data-tab=${t}]').click()`); await shot(set, `cue-page-${t}`, 600); tall.push(await js(set, 'document.scrollingElement.scrollHeight')); must(await js(set, "(() => { const r = document.querySelector('#cuRoom > :not([hidden])'); return r.scrollHeight <= r.clientHeight + 1; })()"), `${t} doesn’t fit its card`); }
    must(new Set(tall).size === 1, `its height changes: ${tall}`);
    await js(set, "document.querySelector('.cu-pick[data-which=microphone]').click()"); await shot(set, 'cue-page-menu', 400);
    await js(set, "document.querySelector('.cu-menu button:last-child').click()"); await wait(500); must(T.settings().cue.microphone === 'usb', `${T.settings().cue.microphone}`);
    await js(set, "document.getElementById('cuTest').click()"); await shot(set, 'cue-page-test', 500); await js(set, "document.getElementById('cuTest').click()");
    // Its keys are saved from here with everything else: that mustn't undo what the board changed.
    await js(set, "document.querySelector('#cueMode [data-mode=double]').click()"); await until(() => T.settings().cue.mode === 'double', 'its double-tap'); must(T.settings().cue.output === 'speakers' && T.settings().cue.microphone === 'usb', 'saving its keys undid a choice'); await shot(set, 'cue-page-double', 500);
    await js(set, "document.querySelector('#cueMode [data-mode=shortcut]').click()"); await wait(200);
    return `${tall[0]} px`;
  });
  await step('cue: Show me how', async () => {
    await js(set, "document.getElementById('cueDemo').click()");
    for (const [ms, n] of [[2100, 1], [1700, 2], [4300, 3]]) await shot(set, `cue-demo-${n}`, ms);
    await js(set, 'closeDemo()');
  });
  await step('cue: turned off, its engine goes', async () => {
    await js(set, "document.getElementById('cuePower').click()"); await until(() => T.settings().cue.enabled === false, 'it off'); await shot(set, 'cue-page-off', 500);
    await js(set, "document.getElementById('cuePower').click()"); await until(() => T.settings().cue.enabled !== false, 'it on');
  });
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

// A picture ending in .jfif, and ZIPs: what's in them and whether they're bombs.
async function picturesAndZips(T, at) {
  const edit = async (f) => { const had = new Set(T.tweak.editors); T.tweak.open(Array.isArray(f) ? f : at(f)); const w = await until(() => [...T.tweak.editors].find((x) => !had.has(x)), 'the editor'); await loaded(w); return w; };
  await step('tweak photo.jfif, saved as .jpg', async () => {
    const w = await edit('photo.jfif'), was = fs.readFileSync(at('photo.jfif'));
    await until(() => js(w, 'F?.kind === "image" && !!K && $("ext").textContent === ".jpg"'), 'the picture');
    await shot(w, 'tweak-photo-jfif', 900);
    await js(w, 'save()');
    must(!fs.existsSync(at('photo.jfif')) && fs.readFileSync(at('photo.jpg')).equals(was), 'it wasn’t just renamed');
    w.destroy();
  });
  await step('tweak several .jfif, saved as JPEG', async () => {
    for (const n of ['a.jfif', 'b.jfif']) fs.copyFileSync(at('photo.jpg'), at(n));
    const w = await edit([at('a.jfif'), at('b.jfif')]);
    await until(() => js(w, 'F?.batch && !!K?.items?.length'), 'the pictures');
    await js(w, "setFormat('jpg')");
    await js(w, 'save()');
    await until(() => fs.existsSync(at('a.jpg')) && fs.existsSync(at('b.jpg')), 'the .jpg files');
    must(!fs.existsSync(at('a.jfif')), 'the .jfif stayed');
    w.destroy();
  });
  for (const [f, level] of [['things.zip', 'ok'], ['bomb.zip', 'bomb']]) {
    await step(`tweak ${f}`, async () => {
      const w = await edit(f), said = await until(() => js(w, 'document.querySelector("[data-level]:not([data-level=checking])")?.dataset.level'), 'the verdict');
      must(said === level, `it said ${said}`);
      if (level === 'ok') { must(await js(w, 'ZipKind.enter(ZipKind.rows[0]); ZipKind.enter(ZipKind.rows[0]); ZipKind.rows[0].name') === 'letter.docx', 'its folders didn’t open'); await shot(w, 'tweak-zip-inside', 900); await js(w, 'ZipKind.open(ZipKind.root)'); }
      await shot(w, `tweak-${f.replace('.', '-')}`, 900);
      w.destroy();
    });
  }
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
    return `${off.toFixed(2)} apart`;
  });
  // The whole clip, playing: both in step, on through its pieces and round again, and still there when a setting changes.
  const going = (what) => until(() => js(w, 'K.compare.playing()'), what, 20000).catch(async (err) => { throw new Error(`${err.message}: ${await js(w, 'JSON.stringify(K.compare.doing())')}`); });
  const apart = () => js(w, `(() => { const px = [...document.querySelectorAll('.cmp canvas')].map((i) => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; const x = c.getContext('2d'); x.drawImage(i, 0, 0, 64, 48); return x.getImageData(0, 0, 64, 48).data; }); let d = 0; for (let i = 0; i < px[0].length; i++) d += Math.abs(px[0][i] - px[1][i]); return d / px[0].length; })()`);
  // How many pixels the clip's moving white square is further along on the right than on the left: a frame is about 1.
  const slip = () => js(w, `(() => { const [a, b] = [...document.querySelectorAll('.cmp canvas')].map((i) => { const c = document.createElement('canvas'); c.width = 320; c.height = 24; const x = c.getContext('2d'); x.drawImage(i, 0, i.height * 0.45, i.width, i.height * 0.1, 0, 0, 320, 24); const d = x.getImageData(0, 0, 320, 24).data; let n = 0, s = 0; for (let k = 0; k < d.length; k += 4) { const m = Math.max(0, d[k + 1] - 170); n += m; s += m * ((k / 4) % 320); } return s / n; }); return b - a; })()`);
  const pick = (m) => js(w, `document.querySelector('.cmpbar [data-v=${m}]').click()`);
  await step('compress: the whole video, compared as it plays', async () => {
    const long = await js(w, "$('video').duration");
    if (long < 12) await js(w, `PIECE = ${long / 3}`);
    const t0 = Date.now();
    await js(w, 'K.tl.play()'); await going('it to play');
    const slips = [], leads = new Set(), began = Date.now() - t0, seen = new Set(), offs = [], diffs = [], held = [];
    let was = -1, round = false; // round again, or stopped at the end: which depends on whether the end or its last frame comes first
    for (let t = Date.now(); Date.now() - t < (long < 12 ? long * 1600 + 1500 : 23000);) {
      const p = await js(w, "({ ...K.compare.playing(), held: K.compare.held(), t: $('video').currentTime })");
      held.push(p.held);
      if (p.t < was - 0.5) round = true; was = p.t; if (await js(w, "$('video').ended")) round = true;
      if (p.piece != null) { seen.add(p.piece); offs.push(Math.abs(p.off)); leads.add(p.lead); diffs.push(await apart()); if (!process.env.PANE_TEST_CLIP) slips.push(await slip()); }
      await wait(90);
    }
    offs.sort((a, b) => a - b); diffs.sort((a, b) => a - b);
    const some = [...slips].sort((a, b) => a - b).slice(slips.length * 0.15, slips.length * 0.85); // not the moments it goes round
    const slipped = some.reduce((a, b) => a + b, 0) / (some.length || 1), mid = offs[offs.length >> 1], text = `began in ${began} ms, ${seen.size} pieces, ${(mid * 1000).toFixed(0)} ms apart (most ${(offs.at(-1) * 1000).toFixed(0)}), pictures ${diffs[diffs.length >> 1].toFixed(1)} apart (most ${diffs.at(-1).toFixed(1)}), waiting ${held.filter(Boolean).length} of ${held.length}, lead ${[...leads]}, slip ${slipped.toFixed(2)} px (${slips.slice(8, 20).map((x) => x.toFixed(1))})`;
    if (seen.size < (long < 12 ? 3 : Math.round(long / 10)) || mid > 0.03 || Math.abs(slipped) > 0.6 || diffs[diffs.length >> 1] > 14 || (long < 12 && !round)) throw new Error(`${text}, round: ${round}`);
    await shot(w, 'squeeze-playing', 0);
    return text;
  });
  await step('compress: side by side as it plays', async () => {
    if (await js(w, "$('video').paused")) { await js(w, 'K.tl.play()'); await going('it to play'); } // a long one has played to its end
    await pick('two'); await wait(300);
    if (!(await shown()).includes('two') || !(await js(w, 'K.compare.playing()'))) throw new Error(await shown());
    await shot(w, 'squeeze-two', 300);
    await drag(20); await until(() => js(w, "!document.querySelector('.cmp').classList.contains('busy') && !!K.compare.playing()"), 'the new setting to play', 20000);
    await js(w, 'K.tl.play()'); // stop
    await until(async () => (await shown()).split(' ').sort().join(' ') === 'cmp on two', 'the frame it stopped on', 20000);
    await shot(w, 'squeeze-two-paused', 300);
    await js(w, "commit({ ...state, rot: 90, crop: { x: 0, y: 0, w: Math.round(K.W / 2 / 2) * 2, h: K.H } })");
    await js(w, 'K.tl.play()'); await going('it to play turned'); await shot(w, 'squeeze-two-turned', 500);
    await js(w, 'K.tl.play()'); await js(w, "commit({ ...state, rot: 0, crop: null })");
    const box = await js(w, "(() => { const a = $('wrap').getBoundingClientRect(), b = document.querySelector('.cmp').getBoundingClientRect(); return b.left >= a.left && b.right <= a.right && b.top >= a.top && b.bottom <= a.bottom; })()");
    if (!box) throw new Error('it doesn’t fit');
  });
  await step('compress: just the video', async () => {
    await pick('off'); await js(w, 'K.tl.play()'); await wait(300);
    if ((await shown()).includes(' on') || (await js(w, "$('video').paused"))) throw new Error(await shown());
    await js(w, 'K.tl.play()'); await pick('line'); await drag(5); await settled('it to come back when paused');
    // Pressed again before it began: it never starts.
    await js(w, 'K.tl.play(); K.tl.play()'); await wait(400);
    if (await js(w, "K.compare.held() || !$('video').paused")) throw new Error('it played anyway');
  });
  if (process.env.PANE_TEST_CLIP && (await js(w, "codecList.includes('hevc-slow')"))) await step('compress: the slow type gets ready first', async () => {
    await js(w, "$('video').currentTime = 6; commit({ ...state, codec: 'hevc-slow', squeeze: 60 })"); await wait(600);
    const t = Date.now(); await js(w, 'K.tl.play()'); await wait(700); await shot(w, 'squeeze-making', 0);
    if (!(await js(w, 'K.compare.held()'))) throw new Error('it isn’t waiting');
    await going('it to play'); const ms = Date.now() - t;
    let held = 0; for (let i = 0; i < 60; i++) { if (await js(w, 'K.compare.held()')) held++; await wait(100); }
    await js(w, "$('video').pause(); commit({ ...state, codec: null, squeeze: 5 })"); await settled('the frame again');
    return `${ms} ms to begin, then waiting ${held} of 60`;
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
