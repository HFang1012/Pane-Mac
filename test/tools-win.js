// The parts of Plugin that only Windows uses (tools/plugin/win.js), tried anywhere: which programs belong to which
// app, how an app is known, and how its share of the processor is split. `node test/tools-win.js`
const Module = require('module');
const real = Module.prototype.require;
// Tools ask for Pane's own modules by name (toolbox.js). Nothing here reaches Windows.
Module.prototype.require = function (id) {
  if (id === 'pane:system') return { ask: async () => ({}) };
  if (id === 'pane:debug-win') return real.call(this, require.resolve('../debug-win.js'));
  if (id === 'pane:platform') return real.call(this, require.resolve('../platform.js'));
  if (id === 'electron') return { app: { isPackaged: true, getPath: () => '/tmp', getName: () => 'Pane' }, screen: {}, shell: {} };
  return real.call(this, id);
};
const assert = require('assert');
const W = require('../tools/plugin/win.js');
let n = 0;
const check = (name, fn) => { fn(); n++; console.log(`ok    ${name}`); };

check('an app is the same app after an update', () => {
  const a = 'C:\\Users\\Me\\AppData\\Local\\Discord\\app-1.0.9203\\Discord.exe', b = a.replace('9203', '9310');
  assert.equal(W.keyOf(a), W.keyOf(b));
  assert.equal(W.keyOf('C:\\Program Files\\WindowsApps\\SpotifyAB.SpotifyMusic_1.2.3.0_x64__zpdnekdrzrea0\\Spotify.exe'), W.keyOf('C:\\Program Files\\WindowsApps\\SpotifyAB.SpotifyMusic_1.9.0.0_x64__zpdnekdrzrea0\\Spotify.exe'));
  assert.notEqual(W.keyOf('C:\\A\\One.exe'), W.keyOf('C:\\A\\Two.exe'));
  for (const k of [W.keyOf(a), 'c:\\program files\\google\\chrome\\application\\chrome.exe']) assert.ok(W.okKey(k), k);
  for (const k of ['', 'chrome.exe', 'com.apple.finder', 'c:\\a|b.exe', null]) assert.ok(!W.okKey(k), String(k));
});
check('copies of an app count as one, known by the first', () => {
  const one = (pid, active, hidden) => ({ pid, name: 'Editor', path: 'C:\\Apps\\Editor\\Editor.exe', hwnd: pid * 10, active, hidden });
  const [a, ...rest] = W.apps([one(5, false, true), one(9, true, false)]);
  assert.equal(rest.length, 0);
  assert.deepEqual([a.pid, a.pids, a.active, a.hwnd, a.hidden], [5, [5, 9], true, 90, false]);
  assert.equal(W.apps([one(9, true), one(5)], [a])[0].pid, 5); // keeps the number it had
  assert.equal(W.apps([one(9, true)], [a])[0].pid, 9); // until that copy is closed
});
check('an app’s programs are its own, and Explorer’s aren’t', () => {
  const list = [
    { pid: 1, ppid: 0, exe: 'c:\\windows\\explorer.exe', born: 1 },
    { pid: 10, ppid: 1, exe: 'c:\\apps\\editor\\editor.exe', born: 2 },
    { pid: 11, ppid: 10, exe: 'c:\\program files\\git\\git.exe', born: 3 },
    { pid: 12, ppid: 999, exe: 'c:\\apps\\editor\\helper\\watch.exe', born: 3 },
    { pid: 13, ppid: 1, exe: 'c:\\tools\\other.exe', born: 3 },
    { pid: 14, ppid: 10, exe: 'c:\\tools\\older.exe', born: 1.5 }, // 10 is a number used again
  ];
  const all = new Map(list.map((p) => [p.pid, p])), app = { pid: 10, path: 'c:\\apps\\editor\\editor.exe' }, byPid = new Map([[10, app]]);
  const who = (pid) => W.owner(all.get(pid), all, byPid, [app])?.pid || null;
  assert.deepEqual([10, 11, 12, 13, 14, 1].map(who), [10, 10, 10, null, null, null]);
});
check('a share is split between the working ones, never past it', () => {
  for (const T of [0.5, 5, 20, 60]) for (const uses of [[3, 3, 3], [50, 0, 0], [0.2, 40, 1, 0], [0, 0], [90, 90, 90, 90]]) {
    let parts = uses.map((use, i) => ({ pid: i + 1, use, cap: 0 }));
    for (let i = 0; i < 6; i++) { // a few seconds of it
      const caps = W.split(T, parts), busy = parts.filter((p) => p.use >= 0.15);
      assert.equal(Object.keys(caps).length, parts.length);
      assert.ok(Object.values(caps).every((c) => c > 0 && c <= T + 0.01), JSON.stringify(caps));
      assert.ok(busy.reduce((s, p) => s + caps[p.pid], 0) <= T + 0.02 * parts.length, `${T}: ${JSON.stringify(caps)}`);
      parts = parts.map((p, k) => ({ ...p, cap: caps[p.pid], use: Math.min(uses[k], caps[p.pid]) }));
    }
    if (uses[0] === 50 && T < 50) assert.ok(parts[0].cap > T * 0.9, `one busy program gets it all: ${parts[0].cap} of ${T}`);
  }
});
check('what Pane leaves alone', () => {
  for (const f of ['C:\\Windows\\explorer.exe', 'C:\\Windows\\System32\\dwm.exe', 'C:\\Windows\\SystemApps\\ShellExperienceHost.exe']) assert.ok(W.isProtected(f), f);
  assert.ok(!W.isProtected('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'));
  assert.ok(W.isChromium('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'));
});
console.log(`\n${n} well`);
