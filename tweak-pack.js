// File formats Pane puts together and takes apart by itself. A Mac has tools for these (sips, textutil, zip);
// Windows doesn't, so there Tweak uses this. Only Node: nothing here asks the system anything.
//   apng, ico, icns   pictures with several frames or sizes, from finished PNGs
//   icnsPictures      the PNGs inside a Mac icon
//   zip, unzip        ZIP files, any size
//   readWords         the text of a Word (.docx, .wordml), OpenDocument (.odt) or rich text (.rtf) file
//   writeWords        plain text as one of those
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---------- PNG pieces ----------
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function chunks(png) {
  const b = Buffer.from(png);
  if (!b.subarray(0, 8).equals(PNG)) throw new Error('That isn’t a PNG.');
  const out = [];
  for (let at = 8; at + 12 <= b.length;) {
    const n = b.readUInt32BE(at), type = b.toString('latin1', at + 4, at + 8);
    out.push({ type, data: b.subarray(at + 8, at + 8 + n) });
    at += 12 + n;
  }
  return out;
}
function chunk(type, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, 'latin1');
  data.copy(b, 8);
  b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
}
const sizeOf = (png) => { const b = Buffer.from(png); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };
/** Whether a picture file moves, from its bytes: an animated PNG, WebP or AVIF. */
function moves(b, ext) {
  const head = b.subarray(0, 4096).toString('latin1');
  if (ext === 'png') { const a = head.indexOf('acTL'), d = head.indexOf('IDAT'); return a > 0 && (d < 0 || a < d); }
  if (ext === 'webp') return head.startsWith('RIFF') && head.includes('ANIM');
  return ext === 'avif' && /^....ftyp(.{0,60})/s.test(head) && RegExp.$1.includes('avis');
}

/** Frames ([{ bytes: PNG, delay }]) as one animated PNG. They must all be the same kind of PNG, as a canvas writes them. */
function apng(frames, loop = 0) {
  const all = frames.map((f) => chunks(f.bytes)), first = all[0].find((c) => c.type === 'IHDR').data;
  const W = first.readUInt32BE(0), H = first.readUInt32BE(4), out = [PNG, chunk('IHDR', first)];
  const act = Buffer.alloc(8);
  act.writeUInt32BE(frames.length, 0); act.writeUInt32BE(loop, 4);
  out.push(chunk('acTL', act));
  let seq = 0;
  all.forEach((cs, i) => {
    const h = cs.find((c) => c.type === 'IHDR').data, w = h.readUInt32BE(0), ht = h.readUInt32BE(4);
    if (!h.subarray(8).equals(first.subarray(8)) || w > W || ht > H) throw new Error('Those frames don’t fit in one PNG.');
    const ctl = Buffer.alloc(26);
    ctl.writeUInt32BE(seq++, 0); ctl.writeUInt32BE(w, 4); ctl.writeUInt32BE(ht, 8);
    ctl.writeUInt16BE(Math.min(65535, Math.round(Math.max(0.02, frames[i].delay || 0.1) * 1000)), 20); ctl.writeUInt16BE(1000, 22);
    ctl[24] = 1; // clear it before the next one, which is drawn whole
    out.push(chunk('fcTL', ctl));
    for (const c of cs) {
      if (c.type !== 'IDAT') continue;
      if (!i) { out.push(chunk('IDAT', c.data)); continue; }
      const n = Buffer.alloc(4);
      n.writeUInt32BE(seq++, 0);
      out.push(chunk('fdAT', Buffer.concat([n, c.data])));
    }
  });
  return Buffer.concat([...out, chunk('IEND', Buffer.alloc(0))]);
}

// A PNG's pixels, top row first, as red green blue alpha. Only the plain kinds a canvas and Electron write; null for others.
function pixels(png) {
  const cs = chunks(png), h = cs[0].data, w = h.readUInt32BE(0), ht = h.readUInt32BE(4), by = { 2: 3, 6: 4 }[h[9]];
  if (h[8] !== 8 || !by || h[12]) return null;
  const raw = zlib.inflateSync(Buffer.concat(cs.filter((c) => c.type === 'IDAT').map((c) => c.data))), row = w * by;
  const out = Buffer.alloc(w * ht * 4, 255);
  let last = Buffer.alloc(row);
  for (let y = 0; y < ht; y++) {
    const how = raw[y * (row + 1)], line = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    for (let x = 0; x < row; x++) {
      const a = x >= by ? line[x - by] : 0, b = last[x], c = x >= by ? last[x - by] : 0;
      if (how === 1) line[x] += a; else if (how === 2) line[x] += b; else if (how === 3) line[x] += (a + b) >> 1;
      else if (how === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); line[x] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    }
    for (let x = 0; x < w; x++) for (let i = 0; i < by; i++) out[(y * w + x) * 4 + i] = line[x * by + i];
    last = line;
  }
  return { w, h: ht, rgba: out };
}
// One of an icon's smaller sizes the way Windows has always kept them. Many programs can't read a small PNG in an icon.
function dib(png) {
  const p = pixels(png);
  if (!p) return Buffer.from(png);
  const maskRow = ((p.w + 31) >> 5) * 4, b = Buffer.alloc(40 + p.w * p.h * 4 + maskRow * p.h);
  b.writeUInt32LE(40, 0); b.writeInt32LE(p.w, 4); b.writeInt32LE(p.h * 2, 8); b.writeUInt16LE(1, 12); b.writeUInt16LE(32, 14); b.writeUInt32LE(b.length - 40, 20); // twice as tall: the picture, then its mask
  for (let y = 0; y < p.h; y++) {
    const up = p.h - 1 - y;
    for (let x = 0; x < p.w; x++) {
      const from = (y * p.w + x) * 4, to = 40 + (up * p.w + x) * 4;
      b[to] = p.rgba[from + 2]; b[to + 1] = p.rgba[from + 1]; b[to + 2] = p.rgba[from]; b[to + 3] = p.rgba[from + 3];
      if (!p.rgba[from + 3]) b[40 + p.w * p.h * 4 + up * maskRow + (x >> 3)] |= 128 >> (x & 7);
    }
  }
  return b;
}
/** PNGs (up to 256 pixels a side) as a Windows icon. */
function ico(pngs) {
  const sizes = pngs.map(sizeOf);
  pngs = pngs.map((p, i) => (sizes[i].w < 256 && sizes[i].h < 256 ? dib(p) : Buffer.from(p)));
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let at = head.length;
  pngs.forEach((p, i) => {
    const { w, h } = sizes[i], e = 6 + i * 16;
    if (w > 256 || h > 256) throw new Error('An icon’s sizes go up to 256 pixels.');
    head[e] = w & 255; head[e + 1] = h & 255; // 0 means 256
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(p.length, e + 8); head.writeUInt32LE(at, e + 12);
    at += p.length;
  });
  return Buffer.concat([head, ...pngs]);
}
// A Mac icon's sizes, each under its own name. Twice as sharp ones (@2x) have names of their own.
const ICNS = { 16: 'icp4', 32: 'icp5', 64: 'icp6', 128: 'ic07', 256: 'ic08', 512: 'ic09', 1024: 'ic10' };
const ICNS2 = { 32: 'ic11', 64: 'ic12', 256: 'ic13', 512: 'ic14', 1024: 'ic10' };
const ICNS_SIZES = Object.keys(ICNS).map(Number);
/** [{ bytes: PNG, dpi }] as a Mac icon. Sizes it has no place for are left out. */
function icns(frames) {
  const parts = [];
  for (const f of frames) {
    const { w, h } = sizeOf(f.bytes), name = w === h && ((f.dpi > 100 && ICNS2[w]) || ICNS[w]);
    if (!name || parts.some((p) => p.name === name)) continue;
    parts.push({ name, bytes: Buffer.from(f.bytes) });
  }
  if (!parts.length) throw new Error('A Mac icon needs a square picture of 16, 32, 64, 128, 256, 512 or 1024 pixels.');
  const block = (name, data) => { const b = Buffer.alloc(8); b.write(name, 0, 'latin1'); b.writeUInt32BE(data.length + 8, 4); return Buffer.concat([b, data]); };
  return block('icns', Buffer.concat(parts.map((p) => block(p.name, p.bytes))));
}
function icnsPictures(b) {
  if (b.toString('latin1', 0, 4) !== 'icns') throw new Error('That isn’t a Mac icon.');
  const out = [];
  for (let at = 8; at + 8 <= b.length;) {
    const name = b.toString('latin1', at, at + 4), n = b.readUInt32BE(at + 4);
    if (n < 8) break;
    const data = b.subarray(at + 8, at + n);
    if (data.subarray(0, 8).equals(PNG)) { const { w, h } = sizeOf(data); out.push({ bytes: data, w, h, dpi: /^ic1[1-4]$/.test(name) || (name === 'ic10') ? 144 : 72 }); }
    at += n;
  }
  if (!out.length) throw new Error('This Mac icon is an older kind Pane can’t read on Windows.');
  return out.sort((x, y) => x.w - y.w);
}

// ---------- ZIP ----------
const BIG = 0xffffffff;
const dosTime = (ms) => {
  const d = new Date(ms || Date.now()), y = Math.max(1980, Math.min(2107, d.getFullYear()));
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
};
/**
 * Writes a ZIP: [{ name, file } | { name, data } | { name, dir: true }], names with / between folders.
 * Files are read and squeezed a piece at a time, so their size doesn't matter. `store` packs one without squeezing.
 */
async function zip(out, entries, level = 6) {
  const fh = await fs.promises.open(out, 'w');
  let at = 0;
  const put = async (b) => { for (let n = 0; n < b.length;) n += (await fh.write(b, n, b.length - n, at + n)).bytesWritten; at += b.length; };
  try {
    const index = [];
    for (const e of entries) {
      const st = e.file ? await fs.promises.stat(e.file) : null, name = Buffer.from(e.dir ? `${e.name}/` : e.name, 'utf8');
      const how = e.dir || e.store ? 0 : 8, big = (st?.size ?? 0) > 0xf0000000, start = at, { time, date } = dosTime(st?.mtimeMs ?? e.mtime);
      const head = Buffer.alloc(30 + name.length + (big ? 20 : 0));
      const fill = (crc, packed, size) => {
        head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(big ? 45 : 20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(how, 8); // 0x800: names in UTF-8
        head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12); head.writeUInt32LE(crc, 14);
        head.writeUInt32LE(big ? BIG : packed, 18); head.writeUInt32LE(big ? BIG : size, 22); head.writeUInt16LE(name.length, 26); head.writeUInt16LE(big ? 20 : 0, 28);
        name.copy(head, 30);
        if (big) { const x = 30 + name.length; head.writeUInt16LE(1, x); head.writeUInt16LE(16, x + 2); head.writeBigUInt64LE(BigInt(size), x + 4); head.writeBigUInt64LE(BigInt(packed), x + 12); }
      };
      fill(0, 0, 0);
      await put(head);
      let crc = 0, size = 0, packed = 0;
      const data = async (b) => { packed += b.length; await put(b); };
      if (!e.dir) {
        const src = e.file ? fs.createReadStream(e.file, { highWaterMark: 1 << 20 }) : [Buffer.from(e.data)];
        const count = async function* () { for await (const b of src) { crc = zlib.crc32(b, crc); size += b.length; yield b; } };
        if (how) for await (const b of require('stream').Readable.from(count()).compose(zlib.createDeflateRaw({ level }))) await data(b);
        else for await (const b of count()) await data(b);
      }
      fill(crc, packed, size); // now that they're known
      await fh.write(head, 0, head.length, start);
      index.push({ name, how, crc, packed, size, start, time, date, dir: !!e.dir });
    }
    const from = at;
    for (const e of index) {
      const wide = [e.size, e.packed, e.start].map((v) => v >= BIG), n = wide.filter(Boolean).length * 8;
      const b = Buffer.alloc(46 + e.name.length + (n ? n + 4 : 0));
      b.writeUInt32LE(0x02014b50, 0); b.writeUInt16LE(n ? 45 : 20, 4); b.writeUInt16LE(n ? 45 : 20, 6); b.writeUInt16LE(0x800, 8); b.writeUInt16LE(e.how, 10);
      b.writeUInt16LE(e.time, 12); b.writeUInt16LE(e.date, 14); b.writeUInt32LE(e.crc, 16);
      b.writeUInt32LE(Math.min(BIG, e.packed), 20); b.writeUInt32LE(Math.min(BIG, e.size), 24); b.writeUInt16LE(e.name.length, 28); b.writeUInt16LE(n ? n + 4 : 0, 30);
      b.writeUInt32LE(e.dir ? 0x10 : 0x20, 38); b.writeUInt32LE(Math.min(BIG, e.start), 42);
      e.name.copy(b, 46);
      if (n) { let x = 46 + e.name.length; b.writeUInt16LE(1, x); b.writeUInt16LE(n, x + 2); x += 4; [e.size, e.packed, e.start].forEach((v, i) => { if (wide[i]) { b.writeBigUInt64LE(BigInt(v), x); x += 8; } }); }
      await put(b);
    }
    const len = at - from, many = index.length >= 0xffff || from >= BIG || len >= BIG;
    if (many) {
      const z = Buffer.alloc(76), end = at;
      z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE(45, 12); z.writeUInt16LE(45, 14);
      z.writeBigUInt64LE(BigInt(index.length), 24); z.writeBigUInt64LE(BigInt(index.length), 32); z.writeBigUInt64LE(BigInt(len), 40); z.writeBigUInt64LE(BigInt(from), 48);
      z.writeUInt32LE(0x07064b50, 56); z.writeBigUInt64LE(BigInt(end), 64); z.writeUInt32LE(1, 72);
      await put(z);
    }
    const tail = Buffer.alloc(22);
    tail.writeUInt32LE(0x06054b50, 0); tail.writeUInt16LE(Math.min(0xffff, index.length), 8); tail.writeUInt16LE(Math.min(0xffff, index.length), 10);
    tail.writeUInt32LE(Math.min(BIG, len), 12); tail.writeUInt32LE(Math.min(BIG, from), 16);
    await put(tail);
  } finally { await fh.close(); }
}
/** Everything under a folder, for zip(). Files computers leave behind for themselves are left out. */
async function under(dir, at = '') {
  const out = [];
  for (const d of await fs.promises.readdir(dir, { withFileTypes: true })) {
    if (/^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(d.name) || d.isSymbolicLink()) continue;
    const file = path.join(dir, d.name), name = `${at}${d.name}`;
    if (d.isDirectory()) out.push({ name, dir: true }, ...(await under(file, `${name}/`))); else if (d.isFile()) out.push({ name, file });
  }
  return out;
}
/** One small file out of a ZIP already in memory (a Word document's words), or null. */
function unzip(b, want) {
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('This file is damaged.');
  let at = b.readUInt32LE(end + 16);
  for (let i = b.readUInt16LE(end + 10); i > 0 && at + 46 <= b.length; i--) {
    const how = b.readUInt16LE(at + 10), packed = b.readUInt32LE(at + 20), n = b.readUInt16LE(at + 28), x = b.readUInt16LE(at + 30), c = b.readUInt16LE(at + 32), start = b.readUInt32LE(at + 42);
    if (b.toString('utf8', at + 46, at + 46 + n) === want) {
      const from = start + 30 + b.readUInt16LE(start + 26) + b.readUInt16LE(start + 28), data = b.subarray(from, from + packed);
      return how ? zlib.inflateRawSync(data) : data;
    }
    at += 46 + n + x + c;
  }
  return null;
}

// ---------- words ----------
const unxml = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(+dec) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name] ?? all));
const toxml = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
// Each tag, with the text before it. Enough for documents, which are always well formed.
function tags(xml, on) {
  const re = /<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|<[!?][^>]*>/g;
  let m, at = 0;
  while ((m = re.exec(xml))) { on({ text: xml.slice(at, m.index), close: !!m[1], name: m[2] || '', attrs: m[3] || '', empty: !!m[4] }); at = re.lastIndex; }
}
function wordsFromWord(xml) {
  let out = '', inText = false, skip = 0;
  tags(xml, ({ text, close, name, attrs, empty }) => {
    if (inText && !skip) out += unxml(text);
    const n = name.replace(/^w:/, '');
    if (/^(delText|instrText)$/.test(n)) return;
    // The same picture or box is often written twice, the second time for old versions of Word.
    if (name === 'mc:Fallback' && !empty) { skip += close ? -1 : 1; return; }
    if (n === 't') inText = !close && !empty;
    else if (skip) return;
    else if (n === 'tab' && !close && !/w:(val|pos)=/.test(attrs)) out += '\t'; // one with a place is a tab stop's setting
    else if ((n === 'br' || n === 'cr') && !close) out += '\n';
    else if (n === 'noBreakHyphen' && !close) out += '-';
    else if (n === 'p' && (close || empty)) out += '\n';
  });
  return out.replace(/\n$/, '');
}
function wordsFromOdt(xml) {
  const body = /<office:text[\s>][\s\S]*<\/office:text>/.exec(xml)?.[0] || xml;
  let out = '', deep = 0, skip = 0;
  tags(body, ({ text, close, name, attrs, empty }) => {
    if (deep && !skip) out += unxml(text.replace(/\s+/g, ' '));
    if (/^(text:tracked-changes|office:annotation|text:note-citation)$/.test(name) && !empty) { skip += close ? -1 : 1; return; }
    if (skip) return;
    if (name === 'text:p' || name === 'text:h') {
      if (empty) out += '\n'; else if (close) { deep--; out += '\n'; } else deep++;
    } else if (name === 'text:s' && !close) out += ' '.repeat(Math.min(1000, +(/text:c="(\d+)"/.exec(attrs)?.[1] || 1)));
    else if (name === 'text:tab' && !close) out += '\t';
    else if (name === 'text:line-break' && !close) out += '\n';
  });
  return out.replace(/\n$/, '');
}
// Parts of a rich text file that aren't its words.
const ASIDE = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'footnote', 'annotation', 'fldinst', 'listtable', 'listoverridetable', 'generator', 'themedata', 'xmlnstbl', 'filetbl', 'revtbl', 'NeXTGraphic']);
const SAYS = { par: '\n', line: '\n', sect: '\n', page: '\n', tab: '\t', emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', emspace: '\u2003', enspace: '\u2002', cell: '\t', row: '\n' };
function wordsFromRtf(b) {
  const s = b.toString('latin1');
  if (!s.startsWith('{\\rtf')) throw new Error('This file is damaged.');
  // Node's own Windows-1252 leaves out its curly quotes and dashes (0x80 to 0x9f), so those are here.
  const CURLY = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';
  const western = { decode: (b) => Array.from(b, (c) => (c >= 0x80 && c < 0xa0 ? CURLY[c - 0x80] : String.fromCharCode(c))).join('') };
  const page = (n) => { if (n === 1252) return western; try { return new TextDecoder(n === 10000 ? 'macintosh' : `windows-${n}`); } catch { return western; } };
  let dec = page(1252), out = '', bytes = [], left = 0;
  const flush = () => { if (bytes.length) { out += dec.decode(Uint8Array.from(bytes)); bytes = []; } };
  const stack = [{ skip: false, uc: 1 }];
  const top = () => stack[stack.length - 1];
  const re = /\\(?:([a-zA-Z]+)(-?\d+)? ?|'([\da-fA-F]{2})|([^a-zA-Z]))|([{}])|[\r\n]+|([^\\{}\r\n]+)/g;
  let m, fresh = false;
  while ((m = re.exec(s))) {
    const [, word, num, hex, sign, brace, plain] = m, t = top(), begins = fresh;
    fresh = false;
    if (brace === '{') { flush(); stack.push({ ...t }); fresh = true; left = 0; continue; }
    if (brace === '}') { flush(); if (stack.length > 1) stack.pop(); left = 0; continue; }
    if (sign === '*') { t.skip = true; continue; }
    if (word) {
      if (word === 'bin') { re.lastIndex += Math.max(0, +num || 0); continue; }
      if (begins && ASIDE.has(word)) { t.skip = true; continue; }
      if (word === 'ansicpg') { flush(); dec = page(+num); } else if (word === 'mac') dec = page(10000); else if (word === 'uc') t.uc = +num || 0;
      if (t.skip) continue;
      if (word === 'u') { flush(); out += String.fromCharCode((+num + 65536) % 65536); left = t.uc; } else if (word in SAYS) { flush(); out += SAYS[word]; left = 0; }
      continue;
    }
    if (t.skip) continue;
    if (hex) { if (left > 0) left--; else bytes.push(parseInt(hex, 16)); continue; }
    if (sign) { flush(); out += { '~': '\u00a0', _: '\u2011', '-': '' }[sign] ?? (/[\r\n]/.test(sign) ? '\n' : sign); continue; }
    if (plain) { const p = left > 0 ? plain.slice(left) : plain; left = Math.max(0, left - plain.length); for (let i = 0; i < p.length; i++) bytes.push(p.charCodeAt(i)); }
  }
  flush();
  return out.replace(/[\u2028\u2029]/g, '\n').replace(/\n$/, ''); // a Mac writes its line breaks as these
}
/** What a document says, as plain text. `ext` is docx, wordml, odt or rtf. */
function readWords(b, ext) {
  if (ext === 'rtf') return wordsFromRtf(b);
  if (ext === 'wordml') return wordsFromWord(/<w:body>[\s\S]*<\/w:body>/.exec(b.toString('utf8'))?.[0] || '');
  const xml = unzip(b, ext === 'odt' ? 'content.xml' : 'word/document.xml')?.toString('utf8');
  if (xml == null) throw new Error('There are no words in this file Pane can read.');
  return ext === 'odt' ? wordsFromOdt(xml) : wordsFromWord(xml);
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const lines = (text) => text.replace(/\r\n?/g, '\n').split('\n');
/** Plain text as a document, written to `out`. */
async function writeWords(out, text, ext) {
  if (ext === 'rtf') {
    const esc = (s) => s.replace(/[\\{}]/g, '\\$&').replace(/\t/g, '\\tab ').replace(/[^\x20-\x7e]/g, (c) => { const n = c.charCodeAt(0); return `\\u${n > 32767 ? n - 65536 : n}?`; }); // each half of an emoji on its own, as RTF does
    // The tabs are turned into words first, so what's left outside plain letters is all written by number.
    await fs.promises.writeFile(out, `{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss Segoe UI;}}\\uc1\\pard\\f0\\fs22\n${lines(text).map(esc).join('\\par\n')}}`, 'latin1');
    return;
  }
  if (ext === 'docx') {
    const run = (s) => s.split('\t').map((p) => (p ? `<w:r><w:t xml:space="preserve">${toxml(p)}</w:t></w:r>` : '')).join('<w:r><w:tab/></w:r>');
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', T = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
    await zip(out, [
      { name: '[Content_Types].xml', data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${T}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${T}.styles+xml"/></Types>` },
      { name: '_rels/.rels', data: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>` },
      { name: 'word/_rels/document.xml.rels', data: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'word/styles.xml', data: `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>` },
      { name: 'word/document.xml', data: `${HEAD}<w:document ${W}><w:body>${lines(text).map((l) => (l ? `<w:p>${run(l)}</w:p>` : '<w:p/>')).join('')}<w:sectPr/></w:body></w:document>` },
    ]);
    return;
  }
  if (ext === 'odt') {
    const N = 'urn:oasis:names:tc:opendocument:xmlns:';
    const run = (s) => toxml(s).replace(/\t/g, '<text:tab/>').replace(/^ | {2,}/g, (sp) => `<text:s text:c="${sp.length}"/>`);
    await zip(out, [
      { name: 'mimetype', data: 'application/vnd.oasis.opendocument.text', store: true }, // first, and not squeezed: how apps tell what it is
      { name: 'META-INF/manifest.xml', data: `${HEAD}<manifest:manifest xmlns:manifest="${N}manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>` },
      { name: 'content.xml', data: `${HEAD}<office:document-content xmlns:office="${N}office:1.0" xmlns:text="${N}text:1.0" office:version="1.2"><office:body><office:text>${lines(text).map((l) => `<text:p>${run(l)}</text:p>`).join('')}</office:text></office:body></office:document-content>` },
    ]);
    return;
  }
  throw new Error(`Pane can’t write .${ext} documents.`);
}

module.exports = { apng, ico, icns, icnsPictures, ICNS_SIZES, moves, sizeOf, zip, unzip, under, readWords, writeWords };
