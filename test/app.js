// Runs all of Pane and looks at every window: any error on the way fails it, and pictures land in test/out/.
//   npx electron test/app.js                   on a Mac. Nothing shows: no window, no Dock icon, no shortcut taken.
//   PANE_AS=win32 npx electron test/app.js     the same, with Windows' keys, words and looks
// On Windows (GitHub's; .github/workflows/windows.yml) it's all real: windows show, and files are really saved.
const electron = require('electron');
const { app, BrowserWindow, globalShortcut, systemPreferences } = electron;
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32', tag = WIN ? 'win' : process.env.PANE_AS === 'win32' ? 'as-win' : 'mac';
const out = path.join(__dirname, 'out', tag), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pane-app-'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
Object.assign(process.env, { SCRAWL_TEST: '1', PANE_USER_DATA: path.join(dir, 'data'), PANE_NO_COUNT: '1' });
fs.mkdirSync(process.env.PANE_USER_DATA);

const wrong = [], said = new Set();
const bad = (s) => { if (!said.has(s)) { said.add(s); wrong.push(s); console.log(`FAIL  ${s}`); } };
process.on('uncaughtException', (e) => bad(`main: ${e.stack}`));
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
setTimeout(() => { bad('it never finished'); process.exit(2); }, 150000);
