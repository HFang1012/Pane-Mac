// Tweak's look inside a ZIP and its zip bomb check (tweak-zip.js). The bombs are made here, small, and never unpacked to disk.
//   node test/tweak-zip.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const Pack = require('../tweak-pack.js');
const Z = require('../tweak-zip.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pane-zips-')), at = (n) => path.join(dir, n), MB = 1024 * 1024, GB = 1024 * MB;
// A ZIP put together by hand, so it can say things that aren't so: [{ name, raw, how, size, packed, flags, start }].
function make(list) {
  const parts = [], cd = [];
  let off = 0;
  for (const e of list) {
    const name = Buffer.from(e.name), raw = e.raw || Buffer.alloc(0), how = e.how ?? 8, packed = e.packed ?? raw.length, size = e.size ?? raw.length;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(e.flags || 0, 6); l.writeUInt16LE(how, 8); l.writeUInt32LE(packed, 18); l.writeUInt32LE(size, 22); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 6); c.writeUInt16LE(e.flags || 0, 8); c.writeUInt16LE(how, 10); c.writeUInt32LE(packed, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(e.start ?? off, 42);
    cd.push(c, name);
    if (e.start == null) { parts.push(l, name, raw); off += 30 + name.length + raw.length; }
  }
  const dirs = Buffer.concat(cd), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length, 8); end.writeUInt16LE(list.length, 10); end.writeUInt32LE(dirs.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, dirs, end]);
}
const zeros = (mb) => zlib.deflateRawSync(Buffer.alloc(mb * MB), { level: 9 });
const put = (n, b) => { fs.writeFileSync(at(n), b); return at(n); };
const nest = (name, b, times = 1) => { const raw = zlib.deflateRawSync(b); return make(Array.from({ length: times }, (_, i) => ({ name: `${i}-${name}`, raw, size: b.length }))); };

const tests = {
  async 'an everyday ZIP'() {
    fs.mkdirSync(at('src/sub'), { recursive: true });
    fs.writeFileSync(at('src/naïve 日本.txt'), 'hello'); fs.writeFileSync(at('src/sub/b.bin'), require('crypto').randomBytes(3 * MB));
    await Pack.zip(at('ok.zip'), await Pack.under(at('src')), 6);
    const p = await Z.peek(at('ok.zip')), seen = [], r = await Z.check(at('ok.zip'), { onProgress: (v) => seen.push(v) });
    assert.deepEqual([p.files, p.folders, p.bytes, p.more], [2, 1, 3 * MB + 5, false]);
    assert(p.entries.some((e) => e.name === 'naïve 日本.txt'.normalize('NFC') && Math.abs(e.mtime - Date.now()) < 60_000));
    assert.equal(r.level, 'ok', JSON.stringify(r)); assert.equal(r.bytes, 3 * MB + 5); assert(seen.at(-1) > 0.9);
  },
  async 'an empty ZIP'() { const f = put('empty.zip', make([])); assert.equal((await Z.peek(f)).files, 0); assert.equal((await Z.check(f)).level, 'ok'); },
  async 'something in front of it'() { const f = put('sfx.zip', Buffer.concat([Buffer.alloc(5000, 7), make([{ name: 'a', raw: zlib.deflateRawSync(Buffer.from('hi')), size: 2 }])])); assert.equal((await Z.check(f)).level, 'ok'); },
  async 'not a ZIP'() { for (const b of ['nope', '', 'x'.repeat(99_999)]) await assert.rejects(Z.peek(put('no.zip', b)), /isn’t a ZIP/); },
  async 'documents and ZIPs inside'() {
    await Pack.writeWords(at('w.docx'), 'Some words. '.repeat(500), 'docx');
    const r = await Z.check(put('docs.zip', nest('w.docx', fs.readFileSync(at('w.docx')), 3)));
    assert.equal(r.level, 'ok', JSON.stringify(r)); assert(r.bytes > r.top);
  },
  async 'a flat bomb'() { const raw = zeros(200), r = await Z.check(put('flat.zip', make(Array.from({ length: 10 }, (_, i) => ({ name: `${i}`, raw, size: 200 * MB }))))); assert.equal(r.level, 'bomb'); assert.equal(r.bytes, 2000 * MB); },
  async 'a bomb of ZIPs in ZIPs'() {
    let b = make([{ name: 'zeros', raw: zeros(100), size: 100 * MB }]);
    for (let i = 0; i < 6; i++) b = nest('lib.zip', b, 16);
    const t = Date.now(), r = await Z.check(put('deep.zip', b));
    assert.equal(r.level, 'bomb'); assert(r.bytes > 1000 * 1024 * GB, `${r.bytes}`); assert(Date.now() - t < 5000);
  },
  async 'a bomb that lies about its size'() { const r = await Z.check(put('lie.zip', make([{ name: 'tiny.txt', raw: zeros(300), size: 10 }]))); assert.equal(r.level, 'bomb'); assert(/says it’s 10 bytes/.test(r.why[0]), r.why[0]); },
  async 'files sharing the same bytes'() { const raw = zeros(20), r = await Z.check(put('over.zip', make([{ name: 'a', raw, size: 20 * MB }, ...Array.from({ length: 30 }, (_, i) => ({ name: `b${i}`, start: 0, packed: raw.length, size: 20 * MB }))]))); assert.equal(r.level, 'bomb'); assert(/same bytes/.test(r.why[0])); },
  async 'one that holds itself'() {
    // Russ Cox's trick needs a fixed point of DEFLATE; a stretch of the file that reads as the whole file does the same here.
    const f = at('loop.zip'), inner = make([{ name: 'x', raw: zlib.deflateRawSync(Buffer.from('x')), size: 1 }]);
    fs.writeFileSync(f, nest('x.zip', inner));
    const real = require('crypto').createHash; // every ZIP looks the same to it, as a real one's copy would
    require('crypto').createHash = () => ({ update: () => ({ digest: () => 'same' }) });
    try { const r = await Z.check(f); assert.equal(r.level, 'bomb'); assert(/copy of itself/.test(r.why[0])); } finally { require('crypto').createHash = real; }
  },
  async 'dense, but not a bomb'() { assert.equal((await Z.check(put('dense.zip', make([{ name: 'log', raw: zeros(150), size: 150 * MB }])))).level, 'careful'); },
  async 'names that climb out'() { for (const name of ['../../evil', '/etc/x', 'C:\\x', 'a\\..\\..\\b']) { const r = await Z.check(put('slip.zip', make([{ name, raw: Buffer.from('hi'), how: 0 }]))); assert.equal(r.level, 'careful', name); } },
  async 'no room for it'() { assert.equal((await Z.check(at('ok.zip'), { free: 1000 })).level, 'careful'); },
  async 'locked, odd and damaged'() {
    const good = Buffer.from('hi there');
    for (const [e, said] of [[{ flags: 1, how: 0 }, /password/], [{ how: 14 }, /can’t unpack/], [{ how: 8, raw: Buffer.from([255, 255, 255, 1, 2]) }, /damaged/]]) {
      const r = await Z.check(put('odd.zip', make([{ name: 'a', raw: good, ...e }]))); assert.equal(r.level, 'unsure', JSON.stringify(r)); assert(said.test(r.why[0]), r.why[0]);
    }
  },
  async 'stopping it'() { const a = new AbortController(); a.abort(); await assert.rejects(Z.check(at('ok.zip'), { signal: a.signal })); },
  async 'out of time'() { assert.equal((await Z.check(at('ok.zip'), { ms: -1 })).level, 'unsure'); },
  async 'sizes in words'() { assert.deepEqual([10, 1536, 10 * MB, 1.5 * GB, 4.5e15].map(Z.size), ['10 bytes', '1.5 KB', '10 MB', '1.5 GB', '4 PB']); },
};
(async () => {
  let ok = true;
  for (const [name, fn] of Object.entries(tests)) try { await fn(); console.log(`ok    ${name}`); } catch (e) { ok = false; console.log(`FAIL  ${name}: ${e.message}`); }
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(ok ? 0 : 1);
})();
