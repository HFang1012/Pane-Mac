// Your pointers: the three Pointer comes with (art.js), what you've changed about them, and the ones you made.
// Kept in mouse-pointers.json, with the pictures you added in mouse-pointers/. Both stay if you remove Pointer.
//
// A pointer has a name and a look for each state (state.js):
//   { use, file, kind, ratio, s }
//     use    'own' its picture · 'normal' the same as the Normal one · 'mac' the Mac's own pointer
//     file   art/<pointer>-<state>.svg, or a file in mouse-pointers/. Kept while `use` is something else, so
//            switching back brings the picture back.
//     kind   'image' or 'video'        ratio  its width over its height
//     s      how it's placed, drawn and moved (PLAIN, below)
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { execFile } = require('child_process');
const { SETS } = require('./art.js');
const { STATES } = require('./state.js');

const IMAGES = ['png', 'apng', 'gif', 'jpg', 'jpeg', 'webp', 'avif', 'svg', 'bmp', 'ico', 'cur'];
const VIDEOS = ['mp4', 'webm', 'mov', 'm4v'];
// Pictures Pane's windows can't show but macOS (or Windows) can read: they become PNGs on the way in.
const WIN = process.platform === 'win32';
const CONVERTED = WIN ? ['heic', 'heif', 'tif', 'tiff'] : ['heic', 'heif', 'tif', 'tiff', 'icns', 'psd', 'pdf', 'jp2', 'tga'];
const toPng = (files, from, to) => new Promise((done) => execFile(...(WIN
  ? [files(), ['image', JSON.stringify({ input: from, output: to, type: 'png' })], { windowsHide: true, timeout: 20000 }]
  : ['/usr/bin/sips', ['-s', 'format', 'png', '-Z', '1024', from, '--out', to]]), (err) => done(!err)));
const BIGGEST = 40e6; // bytes
const MIN_SIZE = 8, MAX_SIZE = 600;

// x and y: from the spot that clicks to the middle of the picture, in points.
const PLAIN = {
  x: 0, y: 0, width: 48, height: 48, rotation: 0, flipX: false, flipY: false, turn: true,
  opacity: 100, brightness: 100, saturation: 100, hue: 0, outline: 0, shadow: 0, radius: 0, pixelated: false,
  delay: 0, lean: 0, spin: 0, squeeze: 12,
};
const RANGE = {
  x: [-MAX_SIZE, MAX_SIZE], y: [-MAX_SIZE, MAX_SIZE], width: [MIN_SIZE, MAX_SIZE], height: [MIN_SIZE, MAX_SIZE], rotation: [-180, 180],
  opacity: [10, 100], brightness: [0, 200], saturation: [0, 300], hue: [-180, 180], outline: [0, 12], shadow: [0, 100], radius: [0, 100],
  delay: [0, 100], lean: [0, 100], spin: [-720, 720], squeeze: [0, 60],
};
function cleanLook(s) {
  const out = { ...PLAIN };
  for (const k of Object.keys(PLAIN)) {
    const v = s?.[k];
    if (k in RANGE) { if (Number.isFinite(v)) out[k] = Math.min(RANGE[k][1], Math.max(RANGE[k][0], v)); } else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

// The built-in pictures, by the name they're asked for.
const ART = new Map();
const ORIGINALS = SETS.map((set) => {
  const states = {};
  for (const st of STATES) {
    const a = set.states[st], file = `art/${set.id}-${st}.svg`;
    ART.set(file, Buffer.from(a.svg));
    const k = a.size / a.box, at = (n) => Math.round((a.box / 2 - n) * k * 100) / 100;
    states[st] = { use: 'own', file, kind: 'image', ratio: 1, s: { ...PLAIN, width: a.size, height: a.size, x: at(a.hot[0]), y: at(a.hot[1]) } };
  }
  return { id: set.id, name: set.name, blurb: set.blurb, builtin: true, states };
});
const copy = (x) => JSON.parse(JSON.stringify(x));

// A Windows pointer says which of its pixels clicks. Its biggest picture is the one that shows.
function cursorHotspot(buf) {
  if (buf.length < 22 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 2) return null;
  let best = null;
  for (let i = 0, n = buf.readUInt16LE(4); i < n && 22 + i * 16 <= buf.length; i++) {
    const o = 6 + i * 16, w = buf[o] || 256, h = buf[o + 1] || 256;
    if (!best || w > best.w) best = { w, hot: [Math.min(1, buf.readUInt16LE(o + 4) / w), Math.min(1, buf.readUInt16LE(o + 6) / h)] };
  }
  return best?.hot || null;
}

class Library {
  constructor({ dir, read, write, files }) {
    this.dir = dir; // where added pictures go
    this.files = files; // where Windows' picture reader is
    this.write = write;
    const saved = read() || {};
    // Only what's different about a built-in one is kept, so it can always go back to how it came.
    this.changed = {};
    for (const o of ORIGINALS) {
      const mine = saved.changed?.[o.id];
      if (!mine || typeof mine !== 'object') continue;
      const states = {};
      for (const st of STATES) if (mine[st]) states[st] = this.cleanState(mine[st], st, o.states[st]);
      if (Object.keys(states).length) this.changed[o.id] = states;
    }
    this.made = (Array.isArray(saved.made) ? saved.made : []).filter((m) => m && typeof m.id === 'string' && /^[\w-]{8,}$/.test(m.id)).map((m) => this.cleanSet(m));
    this.active = this.find(saved.active) ? saved.active : ORIGINALS[0].id;
    this.tidy();
  }
  save() { this.write({ v: 1, active: this.active, changed: this.changed, made: this.made }); }

  list() {
    return [...ORIGINALS.map((o) => ({ ...o, states: { ...o.states, ...this.changed[o.id] }, edited: !!this.changed[o.id] })), ...this.made.map((m) => ({ ...m, builtin: false }))];
  }
  find(id) { return this.list().find((x) => x.id === id) || null; }
  current() { return this.find(this.active) || this.find(ORIGINALS[0].id); }
  original(id, st) { const o = ORIGINALS.find((x) => x.id === id); return o ? copy(o.states[st]) : null; }

  // ---------- checking what comes in ----------
  has(file) {
    if (typeof file !== 'string') return false;
    return ART.has(file) || (path.basename(file) === file && /^[\w-]+\.\w+$/.test(file) && fs.existsSync(path.join(this.dir, file)));
  }
  cleanState(v, st, fallback = null) {
    const file = this.has(v?.file) ? v.file : null;
    const uses = st === 'normal' ? ['own', 'mac'] : ['own', 'normal', 'mac'];
    let use = uses.includes(v?.use) ? v.use : 'own';
    if (use === 'own' && !file) { // its picture is gone from the disk
      if (fallback) return copy(fallback);
      use = st === 'normal' ? 'mac' : 'normal';
    }
    return { use, file, kind: v?.kind === 'video' ? 'video' : 'image', ratio: Number.isFinite(v?.ratio) && v.ratio > 0 ? v.ratio : 1, s: cleanLook(v?.s) };
  }
  cleanSet(m) {
    const states = {};
    for (const st of STATES) states[st] = this.cleanState(m.states?.[st] || { use: st === 'normal' ? 'mac' : 'normal' }, st);
    return { id: m.id, name: this.cleanName(m.name), states };
  }
  cleanName(n) { return (typeof n === 'string' ? n.replace(/\s+/g, ' ').trim().slice(0, 30) : '') || 'My pointer'; }

  // ---------- changes ----------
  use(id) { if (!this.find(id)) return false; this.active = id; this.save(); return true; }
  put(id, st, value) {
    if (!STATES.includes(st)) return false;
    const o = ORIGINALS.find((x) => x.id === id);
    if (o) {
      const next = this.cleanState(value, st, o.states[st]);
      const states = { ...this.changed[id], [st]: next };
      if (JSON.stringify(next) === JSON.stringify(this.cleanState(o.states[st], st))) delete states[st];
      if (Object.keys(states).length) this.changed[id] = states; else delete this.changed[id];
    } else {
      const m = this.made.find((x) => x.id === id);
      if (!m) return false;
      m.states[st] = this.cleanState(value, st);
    }
    this.save();
    return true;
  }
  create({ name, states }) {
    const m = this.cleanSet({ id: randomUUID(), name, states });
    this.made.push(m);
    this.active = m.id;
    this.save();
    return m.id;
  }
  duplicate(id) {
    const from = this.find(id);
    if (!from) return null;
    const names = new Set(this.list().map((x) => x.name));
    const base = `${from.name.replace(/ copy( \d+)?$/, '').slice(0, 22)} copy`;
    let name = base;
    for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
    return this.create({ name, states: copy(from.states) });
  }
  rename(id, name) {
    const m = this.made.find((x) => x.id === id);
    if (!m) return null;
    if (typeof name === 'string' && name.trim()) { m.name = this.cleanName(name); this.save(); }
    return m.name;
  }
  remove(id) {
    const i = this.made.findIndex((x) => x.id === id);
    if (i < 0) return false;
    this.made.splice(i, 1);
    if (this.active === id) this.active = (this.made[i] || this.made[i - 1] || ORIGINALS[0]).id;
    this.save();
    return true;
  }
  reset(id) { if (!this.changed[id]) return false; delete this.changed[id]; this.save(); return true; }

  // ---------- pictures ----------
  bytes(file) {
    if (ART.has(file)) return ART.get(file);
    if (!this.has(file)) return null;
    try { return fs.readFileSync(path.join(this.dir, file)); } catch { return null; }
  }
  // Copies a picture in: from a path, or bytes that were pasted. It isn't part of a pointer until it's put there.
  async add({ path: from, name, bytes }) {
    const label = path.basename(String(from || name || 'Pasted.png'));
    const ext = path.extname(label).slice(1).toLowerCase();
    if (ext === 'ani') throw new Error('Animated Windows pointers (.ani) can’t be opened. Save it as a GIF and add that.');
    if (![...IMAGES, ...VIDEOS, ...CONVERTED].includes(ext)) throw new Error(`${label} isn’t a picture Pointer can open. Try a PNG, GIF, SVG, CUR, HEIC or MP4.`);
    const size = from ? (await fs.promises.stat(from).catch(() => null))?.size : bytes?.byteLength;
    if (size == null) throw new Error(`${label} couldn’t be read. Check that it’s still there.`);
    if (!size) throw new Error(`${label} is empty.`);
    if (size > BIGGEST) throw new Error(`${label} is ${Math.round(size / 1e6)} MB. A pointer’s picture can be up to ${BIGGEST / 1e6} MB.`);
    fs.mkdirSync(this.dir, { recursive: true });
    const id = randomUUID();
    let file = `${id}.${ext}`;
    const at = path.join(this.dir, file);
    if (from) await fs.promises.copyFile(from, at);
    else await fs.promises.writeFile(at, Buffer.from(bytes));
    if (CONVERTED.includes(ext)) {
      file = `${id}.png`;
      const ok = await toPng(this.files, at, path.join(this.dir, file));
      await fs.promises.rm(at, { force: true });
      if (!ok || !fs.existsSync(path.join(this.dir, file))) throw new Error(`${WIN ? 'Windows' : 'macOS'} couldn’t read ${label}. Export it as a PNG and add that.`);
    }
    const hot = ext === 'cur' ? cursorHotspot(fs.readFileSync(path.join(this.dir, file))) : null;
    return { file, kind: VIDEOS.includes(ext) ? 'video' : 'image', name: path.basename(label, path.extname(label)).slice(0, 30) || 'My pointer', hot };
  }
  // Throws away pictures no pointer uses any more. Only when Pointer starts, so Undo can always find its picture.
  tidy() {
    const used = new Set([...this.made.map((m) => m.states), ...Object.values(this.changed)].flatMap((states) => Object.values(states).map((v) => v.file)));
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch { return; }
    for (const n of names) if (/^[\w-]{36}\.\w+$/.test(n) && !used.has(n)) fs.rmSync(path.join(this.dir, n), { force: true });
  }
}

module.exports = { Library, PLAIN, RANGE, EXTENSIONS: [...IMAGES, ...VIDEOS, ...CONVERTED], cursorHotspot };
