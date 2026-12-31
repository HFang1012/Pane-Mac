// Runs all of Pane and looks at every window: any error on the way fails it, and pictures land in test/out/.
//   npx electron test/app.js                   on a Mac. Nothing shows: no window, no Dock icon, no shortcut taken.
//   PANE_AS=win32 npx electron test/app.js     the same, with Windows' keys, words and looks
//   … test/app.js looks, or … test/app.js ways  only the windows, or only the ways each tool opens
//   … test/app.js ways:jot,spin,wheels          only those, to run several at once (`wheels`: a wheel that stays, dots, the pages)
// On Windows (GitHub's; .github/workflows/windows.yml) it's all real: windows show, and files are really saved.
const electron = require('electron');
const { app, BrowserWindow, globalShortcut, systemPreferences } = electron;
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32', tag = WIN ? 'win' : process.env.PANE_AS === 'win32' ? 'as-win' : 'mac';
const [part, some] = (process.argv.slice(2).find((a) => /^(ways|looks)/.test(a)) || '').split(':');
const out = path.join(__dirname, 'out', some ? `${tag}-${some.replace(/\W/g, '-')}` : tag), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pane-app-'));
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
  const W = global.__scrawlTest.winUI;
  if (W) {
    await step('tray menu', async () => { W.test.openPop(); const p = await until(() => W.test.pop()?.open && W.test.pop(), 'the menu'); await shot(p.win, 'tray', 700); W.test.closePop(); });
    await step('tray note', async () => { await wait(400); W.test.openPop(true); const p = await until(() => W.test.pop()?.open && W.test.pop(), 'the note'); await shot(p.win, 'tray-note', 700); W.test.closePop(); });
  }
  await step('away', async () => { T.showAway(true); const w = await until(() => T.awayWins()[0], 'Away'); await shot(w.win || w, 'away', 2500); T.hideAway(); await wait(900); });
  for (const [id, w] of T.overlays) if (w?.webContents) await step(`overlay ${id}`, async () => { await loaded(w); });
}

try { require('../main.js'); } catch (e) { bad(e.stack); process.exit(1); }
app.whenReady().then(async () => {
  try { await look(); } catch (e) { bad(e.stack); }
  const t = Date.now();
  process.on('exit', () => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    console.log(wrong.length ? `\n${wrong.length} wrong` : `ok    quit (${Date.now() - t} ms)\n\nall well`);
    if (wrong.length) process.exitCode = 1;
  });
  setTimeout(() => { bad('it didn’t quit'); process.exit(1); }, 6000);
  app.quit();
});
setTimeout(() => { bad('it never finished'); process.exit(2); }, 240000);
