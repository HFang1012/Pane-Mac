// Debug's Windows side, tried anywhere: made-up answers from Windows go in, and the panel's numbers come out.
//   node test/debug-win.js
const assert = require('assert');
const Module = require('module');
Object.defineProperty(process, 'platform', { value: 'win32' });
process.env.SystemRoot = 'C:\\Windows';

const GB = 1073741824;
const PF = 'C:\\Program Files';
const CHROME = `${PF}\\Google\\Chrome\\Application\\chrome.exe`, NOTE = 'C:\\Windows\\System32\\notepad.exe', PANE = 'C:\\Users\\me\\AppData\\Local\\Programs\\Pane\\Pane.exe';
let clock = 0; // seconds of processor time the busy tab has used
const answers = {
  stats: () => ({
    procs: [
      [4, 0, 0, 900, 0.1 * GB, 0, 0, 'System', 1, null],
      [8, 4, 0, 3, 5e6, 0, 0, 'C:\\Windows\\explorer.exe', 10, null],
      [100, 8, 1, 50, 0.4 * GB, 1000, 1000, CHROME, 20, null],
      [101, 100, 1, 10 + clock, 0.9 * GB, 5000 + clock * 1e6, 0, CHROME, 21, 'renderer'],
      [102, 100, 1, 5, 0.2 * GB, 0, 0, CHROME, 22, 'gpu-process'],
      [200, 8, 1, 1, 2e7, 0, 0, NOTE, 30, null],
      [201, 8, 1, 1, 2e7, 0, 0, NOTE, 31, null],
      [300, 8, 1, 2, 9e7, 0, 0, PANE, 40, null],
      [400, 8, 1, 2, 9e7, 0, 0, `${PF}\\Dropbox\\Client\\Dropbox.exe`, 50, null],
      [401, 100, 1, 2, 9e7, 0, 0, 'C:\\Tools\\old.exe', 5, null], // older than the Chrome its parent's number now belongs to
      [500, 4, 0, 40, 9e7, 0, 0, 'MsMpEng.exe', 3, null],
      [501, 4, 0, 40, 9e7, 0, 0, 'C:\\Windows\\System32\\svchost.exe', 3, null],
    ],
    mem: { total: 16 * GB, avail: 6 * GB, cached: 3 * GB, kernel: GB, squeezed: 0.5 * GB, swapUsed: 0, swapTotal: 2 * GB, commit: 12 * GB, limit: 20 * GB },
    rx: 1000 + clock * 1e6, tx: 500, rd: 100 + clock * 2e6, wr: 100, gpu: 37, gpuPer: { 102: 30, 101: 2 },
  }),
  apps: () => ({ apps: [
    { pid: 100, exe: CHROME, name: 'Google Chrome', title: 'x', hwnd: 1, kind: 'app' },
    { pid: 200, exe: NOTE, name: 'Notepad', title: 'a', hwnd: 2, kind: 'app' },
    { pid: 201, exe: NOTE, name: 'Notepad', title: 'b', hwnd: 3, kind: 'app' },
  ] }),
  slow: () => ({ chip: { model: '13th Gen Intel(R) Core(TM) i7-13700H CPU @ 2.40GHz', fast: 12, efficient: 8, hw: 'X' }, battery: { pct: 80, plugged: false, charging: false, left: 7200, health: 91, cycles: null, saver: false }, limit: 100, playing: [102] }),
  front: () => ({ pid: 200, exe: NOTE, name: 'Notepad', hwnd: 2 }),
};
const load = Module._load;
Module._load = function (id, ...rest) { return id === './system.js' ? { ask: async (op) => answers[op]() } : load.call(this, id, ...rest); };
const D = require('../debug-stats.js');
const W = require('../debug-win.js');

(async () => {
  await D.sample({ selfPid: 300 });
  await new Promise((r) => setTimeout(r, 400));
  clock = 0.4;
  const s = await D.sample({ selfPid: 300 });
  const by = (n) => s.apps.find((a) => a.name === n);
  const chrome = by('Google Chrome');
  assert.equal(chrome.procs, 3, 'Chrome’s three parts are one app');
  assert.equal(chrome.gpu, 0.2 * GB);
  assert.equal(chrome.live.gpu, 32, 'its share of the graphics chip');
  assert.equal(chrome.live.down, null, 'one app’s downloads aren’t known');
  assert(chrome.live.read > 5e5, `reads: ${chrome.live.read}`);
  assert(chrome.core > 70 && chrome.core < 105, `one busy core: ${chrome.core}`);
  assert.deepEqual(chrome.awake, ['playing sound']);
  assert.equal(s.apps.filter((a) => a.name === 'Notepad').length, 1, 'two Notepads are one app');
  assert.equal(by('Notepad').procs, 2);
  assert(by('Pane').self);
  assert.equal(s.frontKey, by('Notepad').key);
  const parts = Object.fromEntries(by('Background').parts.map((p) => [p.id, p]));
  assert.equal(parts.security.count, 1);
  assert.equal(parts.services.count, 1);
  assert.equal(parts.kernel.count, 1);
  assert.equal(parts.screen.top[0].name, 'explorer');
  assert.deepEqual(parts.helpers.top.map((t) => t.name).sort(), ['Dropbox', 'old']);
  const tab = s.procs.find((p) => p.pid === 101);
  assert.equal(tab.name, 'chrome (page)');
  assert.equal(tab.ownerName, 'Google Chrome');
  assert.equal(s.chip.model, 'Intel Core i7-13700H');
  assert.equal(s.battery.remaining, 120);
  assert.equal(s.mem.pressure, 'normal');
  assert.equal(s.load, null);
  assert(s.live.down > 5e5);
  assert.equal(W._test.cleanChip('AMD Ryzen 7 7840U w/ Radeon 780M Graphics'), 'AMD Ryzen 7 7840U');
  assert.equal(W._test.cleanChip('AMD Ryzen 9 5900X 12-Core Processor'), 'AMD Ryzen 9 5900X');
  assert.equal(W.folder('C:\\Users\\me\\Downloads\\tool.exe'), null);
  console.log('ok  Debug on Windows');
})().catch((e) => { console.error(e); process.exit(1); });
