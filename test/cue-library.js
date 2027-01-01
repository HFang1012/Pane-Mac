// Cue's sounds on disk (tools/cue/library.js): added, renamed, taken off, brought back, and recovered when the list is damaged.
//   node test/cue-library.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { open, evener } = require('../tools/cue/library.js');

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-library-'));
const from = path.join(top, 'from'), bin = path.join(top, 'bin');
fs.mkdirSync(from);
fs.mkdirSync(bin);
const file = (name, text = name) => { const f = path.join(from, name); fs.writeFileSync(f, text); return f; };
// The Trash, a moment late, as macOS's is.
const trash = async (f) => { await new Promise((r) => setTimeout(r, 30)); let n = path.join(bin, path.basename(f)); while (fs.existsSync(n)) n += '+'; fs.renameSync(f, n); };
const inBin = () => fs.readdirSync(bin).map((f) => fs.readFileSync(path.join(bin, f), 'utf8')).sort();
const names = (l) => l.list().map((s) => s.name).join();
let ran = 0;
const it = async (what, fn) => { try { await fn(); ran++; } catch (e) { console.log(`FAIL  ${what}: ${e.stack}`); process.exitCode = 1; } };

(async () => {
  const dir = path.join(top, 'cue');
  let l = open(dir, { trash });
  await it('adds copies, in order, and leaves out what isn’t a sound', async () => {
    const r = await l.add([file('a.mp3'), file('B.WAV'), file('notes.txt'), path.join(from, 'gone.mp3'), from, file('c.m4a')]);
    assert.deepEqual(r, { added: 3, skipped: 3 });
    assert.equal(names(l), 'a,B,c');
    assert(fs.existsSync(path.join(from, 'a.mp3')), 'the original stays');
    assert.equal(fs.readFileSync(l.path(l.list()[1]), 'utf8'), 'B.WAV');
  });
  await it('is the same when opened again', () => { l = open(dir, { trash }); assert.equal(names(l), 'a,B,c'); });
  await it('renames, and refuses nothing at all as a name', () => {
    const { id } = l.list()[0];
    assert.equal(l.rename(id, '  Air\nhorn '), true);
    assert.equal(l.rename(id, '   '), false);
    assert.equal(l.rename('no such', 'x'), false);
    assert.equal(names(l), 'Air horn,B,c');
    l.rename(id, 'x'.repeat(200));
    assert.equal(l.list()[0].name.length, 80);
    l.rename(id, 'a');
  });
  await it('remembers how loud each is, and evens them out', () => {
    const { id } = l.list()[1];
    assert.equal(l.measured(id, -10, 0.9), true);
    assert.equal(l.measured('no such', -10, 1), false);
    assert.equal(l.measured(id, NaN, 1), false);
    l = open(dir, { trash });
    assert.equal(l.list()[1].lufs, -10);
    l.rename(id, 'B2'); l.rename(id, 'B');
    assert.equal(l.list()[1].peak, 0.9);
    const db = (lufs, peak) => Math.round(20 * Math.log10(evener({ lufs, peak })) * 10) / 10;
    assert.deepEqual([db(-16, 1), db(-7, 1), db(-24, 0.3), db(-24, 0.5), db(-24, 1), db(-40, 0.01), db(-70, 0), db(undefined, undefined)], [0, -9, 8, 6, 0, 12, 0, 0]);
  });
  await it('keeps an order, and each sound’s own keys', () => {
    const [a, b, c] = l.list().map((s) => s.id);
    assert.equal(l.order([c, a]), true); // one it isn't told about stays at the end
    assert.equal(names(l), 'c,a,B');
    assert.equal(l.order([c, a, b]), false);
    l.setKeys(b, 'ctrl+alt+KeyB');
    l.setKeys(a, 'KeyQ');
    l = open(dir, { trash });
    assert.deepEqual(l.list().map((s) => s.keys), [undefined, 'KeyQ', 'ctrl+alt+KeyB']);
    l.remove(b);
    l.setKeys(a, 'ctrl+alt+KeyB'); // taken while it was gone
    assert.equal(l.undo().keys, undefined);
    l.setKeys(a, null);
    assert(!('keys' in l.find(a)));
    l.order([a, b, c]);
    assert.equal(names(l), 'a,B,c');
  });
  await it('knows which keys a sound can have, on a Mac and on Windows', () => {
    const ask = (as) => {
      process.env.PANE_AS = as;
      for (const f of ['../platform.js', '../tools/cue/keys.js']) delete require.cache[require.resolve(f)];
      const K = require('../tools/cue/keys.js')(require('../platform.js'));
      const P = (code, mods = '') => { const r = K.pressed({ code, ctrlKey: mods.includes('c'), altKey: mods.includes('a'), shiftKey: mods.includes('s'), metaKey: mods.includes('m') }); return r.error ? 'no' : `${r.keys.text} ${r.keys.accelerator} ${r.keys.anywhere ? 'anywhere' : 'board'}`; };
      for (const bad of [null, 5, '', 'KeyBB', 'ctrl+ctrl+KeyB', 'hyper+KeyB', 'Numpadconstructor', 'toString', 'ctrl+', 'x'.repeat(99)]) assert.equal(K.read(bad), null, String(bad));
      return P;
    };
    const was = process.env.PANE_AS;
    let P = ask('darwin');
    assert.deepEqual([P('KeyB', 'ca'), P('KeyB'), P('KeyB', 's'), P('F13'), P('Numpad5'), P('NumpadAdd', 's'), P('ArrowUp', 'am')],
      ['⌃⌥B Control+Alt+B anywhere', 'B B board', '⇧B Shift+B board', 'F13 F13 anywhere', 'Num 5 num5 anywhere', '⇧Num + Shift+numadd anywhere', '⌥⌘↑ Alt+Command+Up anywhere']);
    assert.deepEqual([P('KeyC', 'm'), P('KeyC', 'c'), P('Digit3'), P('Digit3', 'ca'), P('Space'), P('Enter', 'ca'), P('Escape')], Array(7).fill('no'));
    assert.deepEqual([P('Digit3', 'cm'), P('Digit0')], ['⌃⌘3 Control+Command+3 anywhere', '0 0 board']);
    P = ask('win32');
    assert.deepEqual([P('KeyB', 'ca'), P('Digit3', 'ca'), P('F5', 'c')], ['Ctrl+Alt+B Control+Alt+B anywhere', 'Ctrl+Alt+3 Control+Alt+3 anywhere', 'Ctrl+F5 Control+F5 anywhere']);
    assert.deepEqual([P('KeyC', 'c'), P('Digit3', 'as'), P('Digit3')], ['no', 'no', 'no']);
    if (was === undefined) delete process.env.PANE_AS; else process.env.PANE_AS = was;
  });
  await it('takes one off and puts it back where it was', () => {
    const s = l.list()[1];
    l.remove(s.id);
    assert.equal(names(l), 'a,c');
    assert(l.waiting() && !fs.existsSync(path.join(dir, 'sounds', s.filename)));
    assert.equal(l.undo().name, 'B');
    assert.equal(names(l), 'a,B,c');
    assert(!l.missing(l.list()[1]) && !l.waiting() && l.undo() === null);
  });
  await it('two of one name, one after the other: both reach the Trash', async () => {
    await l.add([file('same.mp3', 'one')]);
    await l.add([file('same.mp3', 'two')]);
    const [one, two] = l.list().slice(-2);
    l.remove(one.id);
    l.remove(two.id);
    await l.finish();
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(inBin(), ['one', 'two']);
  });
  await it('a name can’t lead out of its folder', async () => {
    await l.add([file('d.mp3')]);
    const s = l.list().at(-1);
    l.rename(s.id, '../../..//etc:x');
    l.remove(s.id);
    assert.equal(fs.readdirSync(path.join(dir, 'removed')).length, 1);
    l.undo();
    l.rename(s.id, 'd');
  });
  await it('one removed as Pane closed goes to the Trash next time', async () => {
    l.remove(l.list().at(-1).id);
    l = open(dir, { trash });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(inBin().length, 3);
    assert.equal(names(l), 'a,B,c');
  });
  await it('a missing file stays on the board, marked', () => {
    fs.renameSync(l.path(l.list()[2]), path.join(top, 'kept.m4a'));
    assert(l.missing(l.list()[2]));
    fs.renameSync(path.join(top, 'kept.m4a'), l.path(l.list()[2]));
  });
  await it('a damaged list comes back from the one before it, with every file', async () => {
    await l.add([file('e.mp3')]); // so the one before knows three of the four
    fs.writeFileSync(path.join(dir, 'library.json'), '[{"id":');
    l = open(dir, { trash });
    assert.equal(l.list().length, 4);
    assert(/^a,B,c,Recovered \w{6}$/.test(names(l)), names(l));
    fs.writeFileSync(path.join(dir, 'library.json'), 'no');
    fs.writeFileSync(path.join(dir, 'library.previous.json'), 'no');
    l = open(dir, { trash });
    assert.equal(l.list().length, 4);
    assert(l.list().every((s) => !l.missing(s)));
    assert(fs.readdirSync(dir).filter((f) => f.startsWith('library.unreadable')).length >= 1);
  });
  await it('a list that points outside is not believed', () => {
    const d = path.join(top, 'odd');
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'library.json'), JSON.stringify([{ id: '1', name: 'x', filename: '../../secret.mp3' }, { id: '2', name: 'y', filename: 'y.sh' }, null, { id: '3', name: 'z', filename: 'z.mp3' }]));
    assert.equal(names(open(d, { trash })), 'z');
  });
  await it('brings Micro Sound Board’s in once, and leaves it as it was', async () => {
    const old = path.join(top, 'Micro Sound Board');
    fs.mkdirSync(path.join(old, 'sounds'), { recursive: true });
    fs.writeFileSync(path.join(old, 'sounds', 'P.mp3'), 'P');
    const list = JSON.stringify([{ id: 'P', name: 'Party', filename: 'P.mp3' }, { id: 'Q', name: 'Gone', filename: 'Q.mp3' }]);
    fs.writeFileSync(path.join(old, 'library.json'), list);
    const n = open(path.join(top, 'new'), { trash });
    assert.equal(n.others(old).length, 1);
    assert.equal(await n.bring(old), 1);
    assert.equal(names(n), 'Party');
    assert.equal(n.others(old).length, 0);
    assert.equal(await n.bring(old), 0);
    assert.equal(fs.readFileSync(path.join(old, 'library.json'), 'utf8'), list);
    assert(fs.existsSync(path.join(old, 'sounds', 'P.mp3')));
    assert.equal(n.others(path.join(top, 'nowhere')).length, 0);
  });
  fs.rmSync(top, { recursive: true, force: true });
  console.log(`${ran} right`);
})();
