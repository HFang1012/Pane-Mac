// Cue: a soundboard for your calls. This is the tool's main-process half; Pane (toolbox.js) downloads it, runs it, and
// hands start() the parts of Pane it may use.
//
// Press ⌃⌘C and the board opens at the pointer: your sounds on pads, and a small mixer under them. A pad plays in
// your headphones and into your call, with your microphone and any apps you pick mixed in. ⌃⌥1 to 9 play the first
// nine from any app. The call hears it all through a virtual audio cable, which it uses as its microphone: Pane's own
// (cable.js), or BlackHole if you have that. Windows only takes drivers signed by Microsoft, so there it's one you
// install yourself: VB-CABLE, or another like it. The keys there are Ctrl+Win+X, and Alt+Shift+1 to 9.
//
// Any sound can have keys of its own as well (keys.js says which). Pane holds those, along with its tools' shortcuts.
//
// native/pane-cue does the sound (native/cue/, and native/win/PaneCue.cs on Windows). It runs while Cue is on, but opens the microphone, your apps and the
// cable only while a call is listening. This file keeps it told what you've chosen, keeps the sounds (library.js),
// and tells the board and the settings page what's going on, in words.
const { app, dialog, screen, shell, systemPreferences } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const Platform = require('pane:platform');
const Cable = require('./cable.js');
const Keys = require('./keys.js')(Platform);
const Library = require('./library.js');

const LOUDEST = 2; // twice as loud as it came
const UNDO = 9000; // how long a removed sound can come back
const CARD = { width: 408, height: 566, edge: 14 }; // the board, and the clear room around it for its shadow
const SETTINGS = Platform.isWin ? { mic: 'ms-settings:privacy-microphone', sound: 'ms-settings:sound' }
  : { mic: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone', apps: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture' };
const VB_CABLE = 'https://vb-audio.com/Cable/'; // Windows

const defaults = {
  mode: 'shortcut', // 'shortcut' or 'double' (tapped twice): the board stays until you're done. 'hold': it's up while the key is held
  keys: Platform.shortcut(Platform.isWin ? 'X' : 'C'), // ⌃⌘C. Windows keeps Ctrl+Win+C for color filters
  key: Platform.heldKey('Ctrl', 'Shift'), // left ⌃ and left ⇧ together
  headphones: 1, call: 1, mic: 1, // how loud, 0 to 2: sounds in your headphones, sounds in the call, your voice in the call
  micOn: true,
  noise: true, // takes the hiss and hum out between your words
  even: true, // quiet sounds come up and loud ones come down, to match
  anywhere: true, // ⌃⌥1 to 9 play from any app (Alt+Shift on Windows)
  output: null, microphone: null, // the devices you picked, or whatever the Mac uses
  allApps: false, appsOn: [], appsOff: [], appVolumes: {}, appNames: {}, // which apps the call hears
  pinned: false, // the board stays open while you use other apps
  brought: false, // the sounds from Micro Sound Board are already here
  enabled: true,
};
const FLAGS = ['micOn', 'noise', 'even', 'anywhere', 'allApps', 'pinned', 'brought'];
const loud = (v, or = 1) => (Number.isFinite(v) ? Math.round(Math.max(0, Math.min(LOUDEST, v)) * 100) / 100 : or);
function clean(x) {
  const out = { ...defaults, ...x };
  if (!['shortcut', 'double', 'hold'].includes(out.mode)) out.mode = defaults.mode;
  if (!out.keys?.accelerator || !Array.isArray(out.keys.symbols)) out.keys = defaults.keys;
  if (!Array.isArray(out.key?.keys) || !out.key.keys.length || !Array.isArray(out.key.codes)) out.key = defaults.key;
  for (const k of ['headphones', 'call', 'mic']) out[k] = loud(out[k]);
  for (const k of FLAGS) out[k] = typeof out[k] === 'boolean' ? out[k] : defaults[k];
  for (const k of ['output', 'microphone']) out[k] = typeof out[k] === 'string' && out[k] ? out[k] : null;
  const ids = (l) => [...new Set((Array.isArray(l) ? l : []).filter((i) => typeof i === 'string' && i && i.length < 200))].slice(0, 200);
  out.appsOn = ids(out.appsOn);
  out.appsOff = ids(out.appsOff).filter((i) => !out.appsOn.includes(i));
  const pairs = (o, ok, to) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => k.length < 200 && ok(v)).slice(-200).map(([k, v]) => [k, to(v)]));
  out.appVolumes = pairs(out.appVolumes, Number.isFinite, loud);
  out.appNames = pairs(out.appNames, (v) => typeof v === 'string', (v) => v.slice(0, 80));
  out.enabled = out.enabled !== false;
  return out;
}

function start(pane) {
  let gone = false;
  // A volume being dragged changes many times a second: the sound follows at once, the settings file when it rests.
  let draft = null, draftTimer = null;
  const S = () => (draft ? { ...pane.settings(), ...draft } : pane.settings());
  function set(patch) {
    draft = { ...draft, ...patch };
    clearTimeout(draftTimer);
    draftTimer = setTimeout(keep, 300);
    configure();
    push();
  }
  function keep() {
    clearTimeout(draftTimer);
    const d = draft;
    draft = null;
    if (d) pane.save(d);
  }

  const home = path.join(app.getPath('userData'), 'cue');
  const library = Library.open(home, { trash: (f) => shell.trashItem(f) });
  const older = path.join(app.getPath('appData'), 'Micro Sound Board');

  // ---------- the sound engine ----------
  let engine = null, fails = 0, again = null;
  let st = null; // what it last said (State in native/cue/Board.swift)
  let playing = []; // { v, id, at, length, paused }
  let lengths = {}; // seconds, by sound
  let testing = false, testTimer = null;
  function tell(c) {
    try { engine?.stdin.write(`${JSON.stringify(c)}\n`); } catch {}
  }
  function configure() {
    const s = S();
    tell({ op: 'config', config: {
      headphones: s.headphones, call: s.call, mic: s.mic, micOn: s.micOn, noise: s.noise, keys: s.anywhere && !choosing, output: s.output, microphone: s.microphone,
      allApps: s.allApps, appsOn: s.appsOn, appsOff: s.appsOff, appVolumes: s.appVolumes, appNames: s.appNames,
      sounds: library.list().map((x) => ({ id: x.id, path: library.path(x), gain: s.even ? Library.evener(x) : 1, measure: !Number.isFinite(x.lufs) })),
    } });
  }
  // ---------- a sound's own keys ----------
  let choosing = null; // the window that's listening for new ones: until it's done, no keys are taken from it
  let lost = new Set(); // sounds whose keys another app has
  function holdKeys() {
    const list = library.list().map((x) => ({ x, k: Keys.read(x.keys) })).filter(({ k }) => k?.anywhere);
    lost = new Set(pane.shortcuts(list.map(({ x, k }) => ({ id: x.id, accelerator: k.accelerator, code: k.code, does: `plays “${x.name}” in Cue`, act: () => tell({ op: 'play', id: x.id }) }))));
  }
  function choose(by) {
    if (choosing === by) return;
    choosing?.off('destroyed', chosen);
    choosing = by;
    by?.once('destroyed', chosen);
    pane.choosing(!!by);
    if (!by) holdKeys();
    configure();
  }
  const chosen = () => { if (!gone) choose(null); };
  pane.ipc.on('cue:listen', (e, on) => { if (on) choose(e.sender); else if (choosing === e.sender) choose(null); });
  // Keys pressed for a sound, or null to take its keys away. Answers { error } if it can't have them.
  pane.ipc.handle('cue:keys', (e, id, press) => {
    const s = library.find(String(id));
    if (!s) return { error: 'That sound is gone.' };
    if (!press) { library.setKeys(s.id, null); choose(null); holdKeys(); push(); return {}; }
    const { keys: k, error } = Keys.pressed({ ...press, code: String(press.code) });
    if (error) return { error };
    const other = library.list().find((x) => x.id !== s.id && x.keys === k.kept), tool = k.anywhere && pane.shortcutOf(k.accelerator);
    if (other) return { error: `${k.text} plays “${other.name}”. Pick other keys.` };
    if (tool) return { error: `${k.text} is already your ${tool} keys. Pick other keys.` };
    library.setKeys(s.id, k.kept);
    choose(null);
    holdKeys();
    if (lost.has(s.id)) {
      library.setKeys(s.id, s.keys);
      choose(e.sender);
      return { error: `${k.text} is taken by another app. Pick other keys.` };
    }
    push();
    say(k.anywhere ? `${k.text} plays “${s.name}” in any app.` : `${k.text} plays “${s.name}” while the board is open.`);
    return {};
  });
  function keysOf(x) {
    const k = Keys.read(x.keys);
    return k && { symbols: k.symbols, text: k.text, code: k.code, mods: k.mods, anywhere: k.anywhere, lost: lost.has(x.id) };
  }

  function ensure() {
    if (engine || gone || !S().enabled) return;
    clearTimeout(again);
    const h = spawn(pane.helperPath('pane-cue'), [], { stdio: ['pipe', 'pipe', 'ignore'] });
    engine = h;
    h.stdin.on('error', () => {});
    h.stdout.setEncoding('utf8');
    let buf = '';
    h.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let ev = null;
        try { ev = JSON.parse(buf.slice(0, i)); } catch {}
        if (ev && engine === h) heard(ev);
      }
    });
    const over = (err) => {
      if (engine !== h) return;
      forget();
      if (err) console.warn('Cue’s sound engine didn’t start:', err.message);
      // Gone by itself (or macOS's audio started over): back in a moment, less often each time it keeps going.
      if (!gone && S().enabled) again = setTimeout(ensure, Math.min(30000, 500 * 2 ** fails++));
      push();
    };
    h.on('error', over);
    h.on('exit', () => over());
    configure();
    if (board) tell({ op: 'watch', on: true });
  }
  function forget() {
    engine = null;
    st = null;
    playing = [];
    lengths = {};
    clearTimeout(testTimer);
    testing = false;
  }
  function letGo() {
    clearTimeout(again);
    const h = engine;
    if (!h) return;
    forget();
    try { h.stdin.end(); } catch {} // it lets go of every device, and leaves
    setTimeout(() => { try { h.kill(); } catch {} }, 1500);
  }
  function restart() { letGo(); fails = 0; ensure(); push(); }

  function heard(ev) {
    switch (ev.ev) {
      case 'state': st = ev; fails = 0; push(); break;
      case 'playing': playing = ev.list; push(); break;
      case 'loudness': if (library.measured(ev.id, ev.lufs, ev.peak)) configure(); break;
      case 'lengths': lengths = { ...lengths, ...ev.lengths }; push(); break;
      case 'failed': { const s = library.find(ev.id); if (s) say(`“${s.name}” can’t be read. Its file may be missing.`); push(); break; }
      case 'tick': send('cue:tick', ev); break;
    }
  }

  // ---------- what the board and the page show ----------
  let work = null; // the cable is being put in or taken out: 'install' | 'remove'
  let trouble = ''; // what went wrong with it
  const cableAt = () => pane.helperPath('PaneCable.driver');
  let newest = null; // the version that comes with this Pane
  // "Hears sounds, voice and Spotify."
  function hearsWords() {
    const s = S(), live = st.apps.filter((a) => a.state === 'live');
    const l = [s.call && 'sounds', s.micOn && st.micAccess === 'granted' && 'voice', live.length === 1 ? live[0].name : live.length && `${live.length} apps`].filter(Boolean);
    return l.length ? `Hears ${l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]}.` : 'You’ve turned everything off, so it hears nothing.';
  }
  function callWords() {
    if (!S().enabled) return { state: 'off', title: 'Cue is off', say: 'Turn it on to play into a call.' };
    if (!st) return { state: 'wait', title: 'Starting…', say: '' };
    const { state, app: name } = st.call, cable = st.cable?.name;
    if (state === 'none') return { state, title: 'Only you hear this', say: Platform.isWin ? 'Add an audio cable to play into calls.' : 'Add Pane Cable to play into calls.' };
    if (state === 'connected') return { state, title: `${name} can hear you`, say: hearsWords() };
    if (state === 'wrong') return { state, title: `${name} can’t hear this`, say: `Change its input to ${cable}.` };
    return { state, title: 'Ready for a call', say: `Set its input to ${cable}.` };
  }
  function appWords(a) {
    switch (a.state) {
      case 'held': return 'Left out to avoid an echo';
      case 'waiting': return !a.open ? 'Not open' : st.call.state === 'connected' ? 'Waiting for sound' : 'Ready for a call';
      case 'connecting': return 'Connecting';
      case 'live': return a.hears ? 'Friends may hear an echo' : 'In the call';
      case 'failed': return a.problem || 'Couldn’t connect. Trying again shortly.';
      default: return a.playing ? 'Playing' : '';
    }
  }
  function view() {
    const s = S(), have = Platform.isWin ? '' : Cable.installed();
    if (!Platform.isWin) newest ??= Cable.versionOf(cableAt());
    const { keys, key, mode, enabled, ...choices } = s;
    return {
      on: enabled, up: !!st, choices,
      sounds: library.list().map((x) => ({ id: x.id, name: x.name, missing: library.missing(x), keys: keysOf(x), length: lengths[x.id] || 0 })),
      playing, testing,
      call: callWords(),
      devices: st && { outputs: st.outputs, microphones: st.microphones, output: st.output || null, microphone: st.microphone || null },
      apps: (st?.apps || []).map((a) => ({ id: a.id, name: a.name, state: a.state, on: !['off', 'held'].includes(a.state), open: a.open, volume: s.appVolumes[a.id] ?? 1, note: appWords(a) })),
      mic: { access: st?.micAccess || 'undecided', live: !!st?.micLive, problem: st?.micProblem || '' },
      appAccess: st?.appAccess || 'undecided',
      problem: st?.outputProblem || st?.callProblem || '',
      cable: { have, old: !!have && have < newest, name: st?.cable?.name || '', heard: !!st?.hasOurs, quiet: !!st?.cable?.quiet, work, trouble },
      others: s.brought ? 0 : library.others(older).length,
      oldBoard: !!st?.oldBoard,
      undo: library.waiting(),
      // Fingers up scrolls down, as Macs come. It's only written down once it's been changed.
      natural: !Platform.isWin && systemPreferences.getUserDefault('com.apple.swipescrolldirection', 'string') !== '0',
    };
  }
  const windows = () => [pane.window(), board?.win].filter((w) => w && !w.isDestroyed());
  const send = (ch, ...args) => { for (const w of windows()) w.webContents.send(ch, ...args); };
  let pushTimer = null;
  function push() { pushTimer ??= setTimeout(() => { pushTimer = null; if (!gone) send('cue:state', view()); }, 30); }
  const say = (line, undo = false) => send('cue:say', { line, undo });

  // ---------- the board ----------
  let board = null; // { win, held, choosing }
  function open(held = false) {
    if (gone || !S().enabled || board || pane.busy()) return;
    pane.clearScreen();
    const p = screen.getCursorScreenPoint(), area = screen.getDisplayNearestPoint(p).workArea;
    const width = CARD.width + CARD.edge * 2, height = CARD.height + CARD.edge * 2;
    // The pads land under the pointer, as far as the screen's edges let them.
    const within = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, Math.max(lo, hi))));
    const win = pane.panel({
      x: within(p.x - width / 2, area.x, area.x + area.width - width), y: within(p.y - 230, area.y, area.y + area.height - height), width, height, enableLargerThanScreen: true,
    });
    const b = { win, held, choosing: false };
    board = b;
    win.loadURL(pane.page('board.html'));
    // It takes the keyboard (1 to 9 play) without making Pane the app you're in.
    win.once('ready-to-show', () => { if (board === b && !win.isDestroyed()) { pane.System.comeForward(win, false); pane.joinSpaces(win); } });
    win.on('blur', () => { if (board === b && !b.choosing && !S().pinned && library.list().length) close(); }); // a click anywhere else puts it away (an empty one waits, so you can drag sounds in)
    win.on('closed', () => { if (board === b) { board = null; tell({ op: 'watch', on: testing }); pane.menuChanged(); } });
    ensure();
    tell({ op: 'watch', on: true });
    pane.menuChanged();
  }
  function close() {
    const b = board;
    if (!b) return;
    board = null;
    tell({ op: 'watch', on: testing });
    if (!b.win.isDestroyed()) {
      b.win.setIgnoreMouseEvents(true);
      b.win.webContents.send('cue:leave');
      setTimeout(() => { if (!b.win.isDestroyed()) b.win.destroy(); }, 220);
    }
    pane.menuChanged();
  }
  const toggle = () => (board ? close() : open());
  const mine = (e) => board && !board.win.isDestroyed() && e.sender === board.win.webContents;

  // ---------- its sounds ----------
  let undoTimer = null;
  const changed = () => { holdKeys(); configure(); push(); };
  function addedWords({ added, skipped }) {
    const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const no = skipped ? `${many(skipped, 'file')} ${skipped === 1 ? 'isn’t' : 'aren’t'} supported audio.` : '';
    return [added ? `Added ${many(added, 'sound')}.` : '', no].filter(Boolean).join(' ');
  }
  async function add(files) {
    const list = (Array.isArray(files) ? files : []).filter((f) => typeof f === 'string' && path.isAbsolute(f)).slice(0, 200);
    if (!list.length) return;
    const r = await library.add(list);
    if (gone) return;
    changed();
    say(addedWords(r));
  }
  pane.ipc.handle('cue:state', () => view());
  pane.ipc.on('cue:add', (_e, files) => { add(files).catch((err) => say(`Those couldn’t be added: ${err.message}`)); });
  pane.ipc.on('cue:choose', async (e) => {
    const b = mine(e) ? board : null, win = b ? b.win : pane.window();
    if (b) b.choosing = true; // the panel for picking files takes the keyboard: the board stays
    try {
      const r = await dialog.showOpenDialog(...(win ? [win] : []), { properties: ['openFile', 'multiSelections'], buttonLabel: 'Add', message: 'Pick sounds for your board.', filters: [{ name: 'Sounds', extensions: Library.TYPES }] });
      if (!r.canceled) await add(r.filePaths);
    } catch (err) { say(`Those couldn’t be added: ${err.message}`); }
    if (b) { b.choosing = false; if (board === b && !b.win.isDestroyed()) pane.System.comeForward(b.win, false); }
  });
  pane.ipc.on('cue:rename', (_e, id, name) => { if (library.rename(String(id), String(name))) { holdKeys(); push(); } });
  pane.ipc.on('cue:order', (_e, ids) => { if (Array.isArray(ids) && library.order(ids.map(String))) { configure(); push(); } });
  pane.ipc.on('cue:remove', (_e, id) => {
    try {
      const s = library.remove(String(id));
      if (!s) return;
      changed();
      say(`Moved “${s.name}” to the ${Platform.say('Trash')}.`, true);
      clearTimeout(undoTimer);
      undoTimer = setTimeout(() => { library.finish(); push(); }, UNDO);
    } catch (err) { say(`That couldn’t be removed: ${err.message}`); }
  });
  pane.ipc.on('cue:undo', () => {
    clearTimeout(undoTimer);
    try { const s = library.undo(); if (s) { changed(); say(`“${s.name}” is back.`); } } catch { say('It’s no longer there to bring back.'); push(); }
  });
  pane.ipc.on('cue:bring', async () => {
    const n = await library.bring(older).catch(() => 0);
    if (gone) return;
    set({ brought: true });
    say(n ? addedWords({ added: n, skipped: 0 }) : 'Those sounds couldn’t be copied.');
  });

  // ---------- playing ----------
  pane.ipc.on('cue:play', (_e, id) => tell({ op: 'play', id: String(id) }));
  pane.ipc.on('cue:stop', (_e, v) => tell(Number.isInteger(v) ? { op: 'stop', v } : { op: 'stopAll', ...(typeof v === 'string' ? { id: v } : {}) }));
  pane.ipc.on('cue:pause', (_e, v, on) => { if (Number.isInteger(v)) tell({ op: 'pause', v, on: !!on }); });
  pane.ipc.on('cue:seek', (_e, v, at) => { if (Number.isInteger(v) && Number.isFinite(at)) tell({ op: 'seek', v, at }); });

  // ---------- the mixer ----------
  pane.ipc.on('cue:set', (_e, patch) => {
    const ok = {};
    for (const [k, v] of Object.entries(patch && typeof patch === 'object' ? patch : {})) {
      if (['headphones', 'call', 'mic'].includes(k) && Number.isFinite(v)) ok[k] = loud(v);
      else if (FLAGS.includes(k) && k !== 'brought') ok[k] = !!v;
      else if (['output', 'microphone'].includes(k) && (v === null || typeof v === 'string')) ok[k] = v;
    }
    if (!Object.keys(ok).length) return;
    set(ok);
    if (ok.micOn) allowMic();
    if (ok.allApps) allowApps();
  });
  pane.ipc.on('cue:app', (_e, id, change) => {
    const s = S(), a = st?.apps.find((x) => x.id === id);
    if (typeof id !== 'string' || !change) return;
    if (Number.isFinite(change.volume)) set({ appVolumes: { ...s.appVolumes, [id]: loud(change.volume) } });
    if (typeof change.on !== 'boolean') return;
    set({
      appsOn: change.on ? [...s.appsOn, id] : s.appsOn.filter((x) => x !== id),
      // Only "all apps" has anything to leave out.
      appsOff: change.on ? s.appsOff.filter((x) => x !== id) : s.allApps ? [...s.appsOff, id] : s.appsOff,
      ...(a ? { appNames: { ...s.appNames, [id]: a.name } } : {}),
    });
    if (change.on) allowApps();
  });
  // An app's icon, as the system draws it. Kept, since the list is drawn often.
  const icons = new Map();
  pane.ipc.handle('cue:icon', async (_e, id) => {
    const file = st?.apps.find((x) => x.id === id)?.path;
    if (!file) return null;
    if (!icons.has(id)) icons.set(id, app.getFileIcon(file, { size: 'normal' }).then((i) => i.toDataURL(), () => null));
    return icons.get(id);
  });

  // ---------- what macOS asks about ----------
  // Only ever from something you clicked. Once you've said no, it's a switch in System Settings.
  async function allowMic(ask = false) {
    if (!st || st.micAccess === 'granted') return;
    if (st.micAccess === 'denied') { if (ask) shell.openExternal(SETTINGS.mic); return; }
    if (Platform.isWin) return; // it doesn't ask: it's a switch in Settings, on to start with
    if (!(await systemPreferences.askForMediaAccess('microphone').catch(() => false)) || gone) { tell({ op: 'refresh' }); return; }
    tell({ op: 'refresh' });
    setTimeout(() => { if (st && st.micAccess !== 'granted') restart(); }, 1200); // it still remembers the old answer
  }
  function allowApps(ask = false) {
    if (!st || st.appAccess === 'granted') return;
    if (st.appAccess === 'denied') { if (ask) shell.openExternal(SETTINGS.apps); return; }
    tell({ op: 'askApps' });
  }
  pane.ipc.on('cue:allow', (_e, what) => (what === 'mic' ? allowMic(true) : allowApps(true)));
  // Your microphone's meter, without a call.
  function test(on) {
    clearTimeout(testTimer);
    testing = !!on && !!st;
    tell({ op: 'test', on: testing });
    tell({ op: 'watch', on: testing || !!board });
    if (testing) testTimer = setTimeout(() => test(false), 20000);
    push();
  }
  pane.ipc.on('cue:test', (_e, on) => test(on));

  // ---------- the cable ----------
  pane.ipc.on('cue:cable', async (_e, what) => {
    if (Platform.isWin) { shell.openExternal(what === 'sound' ? SETTINGS.sound : VB_CABLE); return; }
    if (work || !['install', 'remove'].includes(what)) return;
    work = what;
    trouble = '';
    push();
    const r = what === 'install' ? await Cable.install(cableAt()) : await Cable.remove();
    if (gone) return;
    if (r.ok) {
      restart();
      // macOS takes a few seconds to bring its audio back with the cable in it.
      const t = Date.now(), want = what === 'install';
      while (!gone && Date.now() - t < 15000 && !(st && !!st.hasOurs === want)) await new Promise((d) => setTimeout(d, 200));
      if (!gone && want && !st?.hasOurs) trouble = 'It’s in place, but macOS hasn’t picked it up. Restart your Mac, or remove it.';
    } else if (!r.cancelled) trouble = `That didn’t work. ${r.error}`;
    work = null;
    if (!gone) push();
  });

  // ---------- from the board and the page ----------
  pane.ipc.on('cue:exit', (e) => { if (mine(e)) close(); });
  pane.ipc.on('cue:try', () => open());
  pane.ipc.on('cue:settings', (e, tab) => { if (!mine(e)) return; close(); pane.openPage(); pane.window()?.webContents.send('cue:tab', tab === 'call' ? 'call' : 'sounds'); });

  holdKeys();
  ensure();

  return {
    shortcut: toggle,
    held: {
      on: () => S().enabled && S().mode === 'hold',
      open: () => open(true),
      close: () => { if (board?.held) close(); },
    },
    // Kept open while you use other apps, it's no reason for Pane's other tools to wait.
    busy: () => (!!board && !S().pinned) || !!work,
    escape: () => {
      if (!board) return false;
      if (!board.win.isDestroyed() && board.win.isFocused()) return true; // the board hears it too, and closes what's on top first
      if (S().pinned) return false;
      close();
      return true;
    },
    changed: () => { if (S().enabled) { ensure(); configure(); } else { close(); letGo(); } holdKeys(); push(); },
    menu: () => [{ label: board ? 'Close Board' : 'Open Board…', enabled: S().enabled, click: toggle }, ...(playing.length ? [{ label: 'Stop Sounds', click: () => tell({ op: 'stopAll' }) }] : [])],
    note: () => (!Platform.isWin && Cable.installed() ? 'Pane Cable stays on your Mac. To take it out too, remove it on Cue’s page first.' : ''),
    stop: async () => { gone = true; choose(null); keep(); clearTimeout(undoTimer); close(); letGo(); await library.finish(); icons.clear(); },
    quit: () => { gone = true; keep(); letGo(); board = null; },
  };
}

module.exports = { clean, start };
