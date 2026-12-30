// The file formats Pane writes by itself (tweak-pack.js), checked against the tools that come with a Mac.
//   node test/tweak-pack.js     (on Windows, only the parts that need no Mac tool)
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const P = require('../tweak-pack.js');

const mac = process.platform === 'darwin', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pane-pack-')), at = (n) => path.join(dir, n);
const sh = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
// A plain square PNG, the kind a canvas writes.
function png(size, [r, g, b]) {
  const row = Buffer.concat([Buffer.from([0]), ...Array(size).fill(Buffer.from([r, g, b, 255]))]);
  const part = (t, d) => { const x = Buffer.alloc(12 + d.length); x.writeUInt32BE(d.length); x.write(t, 4); d.copy(x, 8); x.writeUInt32BE(zlib.crc32(x.subarray(4, 8 + d.length)), 8 + d.length); return x; };
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.concat(Array(size).fill(row)))), part('IEND', Buffer.alloc(0))]);
}
const tests = {
  async apng() {
    const b = P.apng([[255, 0, 0], [0, 255, 0], [0, 0, 255]].map((c, i) => ({ bytes: png(40, c), delay: 0.1 * (i + 1) })), 2);
    fs.writeFileSync(at('a.png'), b);
    assert(P.moves(b, 'png') && !P.moves(png(40, [1, 2, 3]), 'png'));
    if (!mac) return;
    fs.mkdirSync(at('fr'));
    const r = JSON.parse(sh(path.join(__dirname, '../native/pane-files'), 'frames', at('a.png'), at('fr')).trim().split('\n').pop());
    assert.equal(r.count, 3); assert.equal(r.loop, 2); assert(Math.abs(r.frames[1].delay - 0.2) < 0.001, JSON.stringify(r));
  },
  async icons() {
    fs.writeFileSync(at('i.ico'), P.ico([16, 32, 256].map((s) => png(s, [9, 9, 9]))));
    const icns = P.icns([{ bytes: png(16, [1, 1, 1]), dpi: 72 }, { bytes: png(32, [2, 2, 2]), dpi: 144 }, { bytes: png(512, [3, 3, 3]), dpi: 72 }, { bytes: png(50, [3, 3, 3]), dpi: 72 }]);
    fs.writeFileSync(at('i.icns'), icns);
    assert.deepEqual(P.icnsPictures(icns).map((p) => [p.w, p.dpi]), [[16, 72], [32, 144], [512, 72]]);
    if (!mac) return;
    assert(/pixelWidth: 256/.test(sh('/usr/bin/sips', '-g', 'pixelWidth', at('i.ico'))));
    assert(/pixelWidth: 512/.test(sh('/usr/bin/sips', '-g', 'pixelWidth', at('i.icns'))));
    assert.deepEqual(P.icnsPictures(fs.readFileSync(path.join(__dirname, '../assets/icon.icns'))).map((p) => p.w).slice(-1), [1024]);
  },
  async zip() {
    const src = at('Füllen & co 📁'), big = Buffer.alloc(5_000_000, 'pane pane pane ');
    fs.mkdirSync(path.join(src, 'inner', 'empty'), { recursive: true });
    fs.writeFileSync(path.join(src, 'naïve 日本.txt'), 'hello'); fs.writeFileSync(path.join(src, 'inner', 'big.bin'), big); fs.writeFileSync(path.join(src, 'zero'), ''); fs.writeFileSync(path.join(src, '.DS_Store'), 'x');
    const all = await P.under(src);
    assert.equal(all.length, 5);
    await P.zip(at('z.zip'), all, 6);
    assert(fs.statSync(at('z.zip')).size < 60_000);
    assert(P.unzip(fs.readFileSync(at('z.zip')), 'inner/big.bin').equals(big));
    if (mac) {
      assert(/No errors/.test(sh('/usr/bin/unzip', '-t', at('z.zip'))));
      sh('/usr/bin/ditto', '-x', '-k', at('z.zip'), at('back'));
    } else {
      // Explorer lists it, and .NET unpacks it.
      const seen = sh('powershell', '-NoProfile', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (New-Object -ComObject Shell.Application).NameSpace('${fs.realpathSync.native(at('z.zip'))}').Items() | ForEach-Object { Split-Path -Leaf $_.Path }`).split(/\r?\n/).filter(Boolean);
      assert.deepEqual(seen.map((n) => n.normalize('NFC')).sort(), ['inner', 'naïve 日本.txt', 'zero']);
      sh('powershell', '-NoProfile', '-Command', `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${at('z.zip')}', '${at('back')}')`);
    }
    assert.deepEqual(fs.readdirSync(at('back')).map((n) => n.normalize('NFC')).sort(), ['inner', 'naïve 日本.txt', 'zero']);
    assert.equal(fs.readFileSync(path.join(at('back'), 'naïve 日本.txt'), 'utf8'), 'hello');
    assert(fs.readFileSync(path.join(at('back'), 'inner', 'big.bin')).equals(big));
    assert(fs.statSync(path.join(at('back'), 'inner', 'empty')).isDirectory());
  },
  // Written here and read by the Mac; written by the Mac and read here.
  ...Object.fromEntries(['docx', 'odt', 'rtf', 'wordml'].map((ext) => [`words ${ext}`, async () => {
    const text = 'Dear “you”,\n\n\tA tab, {braces} \\ and <tags> & more — é ü 日本 😀.\n  Two spaces  inside\nThe end';
    if (ext !== 'wordml') {
      await P.writeWords(at(`w.${ext}`), text, ext);
      assert.equal(P.readWords(fs.readFileSync(at(`w.${ext}`)), ext), text, 'its own');
      if (mac) assert.equal(sh('/usr/bin/textutil', '-convert', 'txt', '-stdout', at(`w.${ext}`)).replace(/\n$/, ''), text, 'read by the Mac');
    }
    if (!mac) return;
    fs.writeFileSync(at('t.txt'), text);
    sh('/usr/bin/textutil', '-convert', ext, '-output', at(`m.${ext}`), at('t.txt'));
    assert.equal(P.readWords(fs.readFileSync(at(`m.${ext}`)), ext).replace(/\n$/, ''), text, 'written by the Mac');
    // With tables, lists and styles in it.
    fs.writeFileSync(at('h.html'), '<meta charset=utf-8><h1>Title</h1><p>One <b>bold</b> <i>word</i></p><ul><li>first</li><li>second</li></ul><p>a<br>b</p><p>Last é</p>');
    sh('/usr/bin/textutil', '-convert', ext, '-output', at(`h.${ext}`), at('h.html'));
    const said = P.readWords(fs.readFileSync(at(`h.${ext}`)), ext);
    for (const w of ['Title', 'One bold word', 'first', 'second', 'a\nb', 'Last é']) assert(said.includes(w), `${w} in ${JSON.stringify(said)}`);
  }])),
};
Promise.all(Object.entries(tests).map(async ([name, fn]) => {
  try { await fn(); console.log(`ok    ${name}`); return true; } catch (e) { console.log(`FAIL  ${name}: ${e.message}`); return false; }
})).then((r) => { fs.rmSync(dir, { recursive: true, force: true }); process.exit(r.every(Boolean) ? 0 : 1); });
