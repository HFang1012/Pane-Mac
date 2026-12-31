// Looking inside a ZIP without unpacking it, and telling whether it's a zip bomb: a small file made to fill a disk
// or choke whatever unpacks it. Nothing here writes to disk, and only Node is used, so a Mac and a PC do the same.
//   peek     what's in it, from its index
//   check    the verdict. Nothing the index says is taken on trust: each file is really unpacked, a piece at a time,
//            counted and thrown away, and so are the ZIPs inside it.
const fsp = require('fs').promises;
const crypto = require('crypto');
const path = require('path');
const zlib = require('zlib');

const MB = 1024 * 1024, GB = 1024 * MB;
const LIMITS = {
  entries: 300_000, // files read from one index
  index: 128 * MB, // how long that index may be
  hold: 64 * MB, // the biggest squeezed ZIP inside a ZIP that's kept in memory to look into
  holdAll: 256 * MB, // and all of them at once
  depth: 20, // ZIPs in ZIPs in ZIPs
  ms: 60_000, // how long a check may take
  lie: 256 * MB, // how far past its stated size a file is followed
};
const STEP = MB;

// ---------- reading ----------
// Something to read from: the file, a stretch of it (a ZIP kept unsqueezed in another), or bytes in memory.
const fromFile = (fh, size) => ({
  size,
  async read(at, n) {
    const b = Buffer.alloc(Math.max(0, Math.min(n, size - at)));
    let got = 0;
    while (got < b.length) { const { bytesRead } = await fh.read(b, got, b.length - got, at + got); if (!bytesRead) break; got += bytesRead; }
    return b.subarray(0, got);
  },
});
const fromBytes = (b) => ({ size: b.length, read: async (at, n) => b.subarray(at, at + n) });
const stretch = (src, from, size) => ({ size, read: (at, n) => src.read(from + at, Math.max(0, Math.min(n, size - at))) });

const utf8 = new TextDecoder('utf-8', { fatal: true });
const nameOf = (b) => { let s; try { s = utf8.decode(b); } catch { s = b.toString('latin1'); } return s.replace(/\\/g, '/').normalize('NFC'); }; // some old Windows apps write \
const when = (date, time) => (date ? new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime() : null);
const broken = () => new Error('This isn’t a ZIP, or it’s damaged.');

// The list at the end of a ZIP that says what's in it.
async function index(src) {
  const tailAt = Math.max(0, src.size - 65_557), tail = await src.read(tailAt, 65_557);
  let end = tail.length - 22;
  while (end >= 0 && !(tail.readUInt32LE(end) === 0x06054b50 && end + 22 + tail.readUInt16LE(end + 20) <= tail.length)) end--;
  if (end < 0) throw broken();
  let count = tail.readUInt16LE(end + 10), len = tail.readUInt32LE(end + 12), at = tail.readUInt32LE(end + 16), stop = tailAt + end;
  if (count === 0xffff || len === 0xffffffff || at === 0xffffffff) { // a big one keeps its numbers in a second place
    const where = await src.read(stop - 20, 20);
    if (where.length === 20 && where.readUInt32LE(0) === 0x07064b50) {
      const from = Number(where.readBigUInt64LE(8)), big = await src.read(from, 56);
      if (big.length < 56 || big.readUInt32LE(0) !== 0x06064b50) throw broken();
      count = Number(big.readBigUInt64LE(32)); len = Number(big.readBigUInt64LE(40)); at = Number(big.readBigUInt64LE(48)); stop = from;
    }
  }
  const shift = stop - len - at; // something may have been put in front of it (a ZIP that unpacks itself)
  if (shift < 0) throw broken();
  const b = await src.read(at + shift, Math.min(len, LIMITS.index)), entries = [];
  let p = 0;
  while (p + 46 <= b.length && entries.length < LIMITS.entries && b.readUInt32LE(p) === 0x02014b50) {
    const n = b.readUInt16LE(p + 28), x = b.readUInt16LE(p + 30), c = b.readUInt16LE(p + 32);
    if (p + 46 + n + x > b.length) break;
    const e = { name: nameOf(b.subarray(p + 46, p + 46 + n)), how: b.readUInt16LE(p + 10), locked: !!(b.readUInt16LE(p + 8) & 1), mtime: when(b.readUInt16LE(p + 14), b.readUInt16LE(p + 12)), packed: b.readUInt32LE(p + 20), size: b.readUInt32LE(p + 24), start: b.readUInt32LE(p + 42) };
    for (let q = p + 46 + n, to = q + x; q + 4 <= to;) { // sizes too big for their usual place
      const id = b.readUInt16LE(q), l = b.readUInt16LE(q + 2), last = Math.min(to, q + 4 + l);
      if (id === 1) { let v = q + 4; for (const k of ['size', 'packed', 'start']) if (e[k] === 0xffffffff && v + 8 <= last) { e[k] = Number(b.readBigUInt64LE(v)); v += 8; } }
      q += 4 + l;
    }
    e.start += shift;
    e.dir = e.name.endsWith('/');
    entries.push(e);
    p += 46 + n + x + c;
  }
  if (count && !entries.length) throw broken();
  return { entries, more: entries.length < count };
}

/** What's in a ZIP: { entries: [{ name, size, packed, mtime, dir, locked }], files, folders, bytes, more }. */
async function peek(file, { max = 20_000 } = {}) {
  const fh = await fsp.open(file, 'r');
  try {
    const { entries, more } = await index(fromFile(fh, (await fh.stat()).size)), files = entries.filter((e) => !e.dir);
    const folders = new Set();
    for (const e of entries) for (let i = e.name.indexOf('/'); i >= 0; i = e.name.indexOf('/', i + 1)) folders.add(e.name.slice(0, i));
    return {
      entries: entries.slice(0, max).map(({ name, size, packed, mtime, dir, locked }) => ({ name, size, packed, mtime, dir, locked })),
      files: files.length, folders: folders.size, bytes: files.reduce((a, e) => a + e.size, 0), more: more || entries.length > max,
    };
  } finally { await fh.close(); }
}

// ---------- the check ----------
// Squeezing alone rarely does better than 100 to 1 on real files, and can't pass 1,032 to 1.
const isBomb = (bytes, packed) => bytes >= GB && bytes / Math.max(1, packed) >= 250;
const isDense = (bytes, packed) => bytes >= 100 * MB && bytes / Math.max(1, packed) >= 100;
// A name that would land outside the folder it's unpacked into.
const strays = (name) => /^\/|^[a-z]:/i.test(name) || name.split('/').includes('..');
const isZip = (b) => b.length >= 4 && b.readUInt32LE(0) === 0x04034b50;

// The pieces of one squeezed file, as they come out.
async function* unpacked(src, from, packed, tick) {
  const inflate = zlib.createInflateRaw({ chunkSize: STEP, highWaterMark: STEP });
  const feed = require('stream').Readable.from((async function* () {
    for (let at = 0; at < packed; at += STEP) { const b = await src.read(from + at, Math.min(STEP, packed - at)); tick(b.length); if (b.length) yield b; }
  })(), { objectMode: false });
  feed.on('error', (e) => inflate.destroy(e));
  try { yield* feed.pipe(inflate); } finally { feed.destroy(); inflate.destroy(); }
}

async function look(src, c, depth) {
  const out = { files: 0, bytes: 0 };
  let key = null;
  if (src.size <= LIMITS.hold) {
    key = crypto.createHash('sha1').update(await src.read(0, src.size)).digest('hex');
    if (c.open.has(key)) { c.loop = true; return out; } // it holds itself, so there's no end to it
    if (c.known.has(key)) return c.known.get(key); // the same ZIP many times over is only looked at once
    c.open.add(key);
  }
  try {
    let list;
    try { list = await index(src); } catch (e) { if (!depth) throw e; c.damaged++; return out; }
    if (list.more) c.cut = true;
    const files = list.entries.filter((e) => !e.dir);
    out.files = files.length;
    out.bytes = files.reduce((a, e) => a + e.size, 0);
    if (!depth) c.top = out.bytes;
    if (list.entries.some((e) => strays(e.name))) c.strays = true;
    // Two files made of the same bytes: no app packs a ZIP that way, only someone multiplying what comes out.
    const order = list.entries.slice().sort((a, b) => a.start - b.start);
    if (order.some((e, i) => i && order[i - 1].start + 30 + order[i - 1].packed > e.start)) { c.overlap = true; return out; }
    if (isBomb(out.bytes, src.size)) return out; // its own numbers say so
    for (const e of files) {
      c.signal?.throwIfAborted();
      if (Date.now() > c.until) { c.cut = true; break; }
      const tick = (n) => { if (!depth) c.tick(n); };
      if (e.locked) { c.locked++; tick(e.packed); continue; }
      if (e.how !== 0 && e.how !== 8) { c.odd++; tick(e.packed); continue; }
      const head = await src.read(e.start, 30);
      if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50) { c.damaged++; continue; }
      const from = e.start + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      let inner = null, held = 0, real = 0;
      if (!e.how) { // kept as it is
        real = e.packed;
        if (from + real > src.size) { c.damaged++; continue; }
        tick(real);
        if (isZip(await src.read(from, 4))) inner = stretch(src, from, real);
      } else {
        let keep = null;
        try {
          for await (const b of unpacked(src, from, e.packed, tick)) {
            c.signal?.throwIfAborted();
            if (!real && isZip(b)) { if (e.size <= LIMITS.hold && c.held + e.size <= LIMITS.holdAll) keep = []; else c.deep = true; }
            real += b.length;
            if (keep) { keep.push(b); if (real > LIMITS.hold) { keep = null; c.deep = true; } }
            if (real > e.size + LIMITS.lie) break;
            if (Date.now() > c.until) { c.cut = true; break; }
          }
        } catch (err) { if (c.signal?.aborted) throw err; c.damaged++; keep = null; }
        if (keep) { const b = Buffer.concat(keep); held = b.length; inner = fromBytes(b); }
      }
      if (real > e.size) { // it said it was smaller
        out.bytes += real - e.size;
        if (!depth) c.top += real - e.size;
        if (real - e.size > 10 * MB && real > e.size * 10) c.lied = { said: e.size, real }; else c.damaged++;
      }
      if (inner) {
        if (depth >= LIMITS.depth) { c.deep = true; continue; }
        c.zips++;
        c.held += held;
        const r = await look(inner, c, depth + 1);
        c.held -= held;
        out.files += r.files; out.bytes += r.bytes;
      }
      if (c.lied || c.loop || c.overlap) break; // that settles it
    }
    if (key) c.known.set(key, out);
    return out;
  } finally { if (key) c.open.delete(key); }
}

const size = (n) => { let i = 0; while (n >= 1000 && i < 5) { n /= 1024; i++; } return `${i && n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n).toLocaleString('en-US')} ${['bytes', 'KB', 'MB', 'GB', 'TB', 'PB'][i]}`; };
const many = (n, one, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

/**
 * Whether a ZIP is a bomb: { level, why: [sentences], top, bytes, files, zips }.
 * `level` is bomb, careful (not one, but unpack it with care), unsure (part of it couldn't be checked) or ok.
 * `top` is what unpacking it makes; `bytes` and `files` also unpack every ZIP inside.
 */
async function check(file, { onProgress, signal, free = null, ms = LIMITS.ms } = {}) {
  const fh = await fsp.open(file, 'r');
  try {
    const total = (await fh.stat()).size;
    let done = 0;
    const c = { signal, until: Date.now() + ms, open: new Set(), known: new Map(), held: 0, top: 0, zips: 0, locked: 0, odd: 0, damaged: 0,
      tick: (n) => { done += n; onProgress?.(Math.min(1, done / Math.max(1, total))); } };
    const { files, bytes } = await look(fromFile(fh, total), c, 0);
    const bomb = [], care = [], unsure = [];
    if (c.loop) bomb.push('It has a copy of itself inside, so unpacking everything in it would never end.');
    if (c.overlap) bomb.push('Its files are made of the same bytes, used over and over. No normal ZIP is packed that way.');
    if (c.lied) bomb.push(`A file in it says it’s ${size(c.lied.said)}, but unpacks to ${c.lied.real > c.lied.said + LIMITS.lie ? 'more than ' : ''}${size(c.lied.real)}.`);
    if (isBomb(bytes, total)) bomb.push(`${size(total)} here would unpack to ${size(bytes)}${bytes > c.top * 1.5 ? ', counting the ZIPs inside it' : ''}.`);
    else if (isDense(bytes, total)) care.push(`It unpacks to ${size(bytes)}, ${Math.round(bytes / total).toLocaleString('en-US')} times its own size. That’s a lot for normal files.`);
    if (c.strays) care.push('Some files in it try to land outside the folder you unpack it into.');
    if (free != null && c.top > free) care.push(`It needs ${size(c.top)}, and this disk has ${size(free)} free.`);
    if (files > 1_000_000) care.push(`It holds ${many(files, 'file')}, enough to slow a computer down.`);
    if (c.locked) unsure.push(`${many(c.locked, 'file is', 'files are')} locked with a password, so Tweak can’t see inside.`);
    if (c.odd) unsure.push(`${many(c.odd, 'file is', 'files are')} packed in a way Tweak can’t unpack.`);
    if (c.damaged) unsure.push('Part of it is damaged.');
    if (c.deep) unsure.push('It has ZIPs inside that are too big or too deep to look into.');
    if (c.cut) unsure.push('It’s so big that Tweak only checked part of it.');
    const level = bomb.length ? 'bomb' : care.length ? 'careful' : unsure.length ? 'unsure' : 'ok';
    return { level, why: bomb.length ? bomb : [...care, ...unsure], top: c.top, bytes, files, zips: c.zips };
  } finally { await fh.close(); }
}

/** Room left on the disk a file is on, or null. */
async function freeBy(file) { try { const s = await fsp.statfs(path.dirname(file)); return s.bavail * s.bsize; } catch { return null; } }

module.exports = { peek, check, freeBy, size };
