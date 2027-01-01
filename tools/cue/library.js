// Cue's sounds: a folder with a copy of every file, and a list of them in order (library.json beside it).
// Nothing here touches Electron, so test/cue-library.js can run it anywhere.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// What the engine on each can read.
const TYPES = ['mp3', 'wav', 'wave', 'm4a', 'aac', 'aiff', 'aif', 'mp4', ...(process.platform === 'win32' ? ['flac', 'wma'] : ['caf'])];
const typeOf = (f) => path.extname(f).slice(1).toLowerCase();
const LONGEST = 80; // a name
const tidy = (name) => String(name).replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, LONGEST);
const isSound = (s) => s && typeof s.id === 'string' && typeof s.name === 'string' && typeof s.filename === 'string'
  && s.filename === path.basename(s.filename) && !s.filename.startsWith('.') && TYPES.includes(typeOf(s.filename));

// What a sound is multiplied by so that it's as loud as the others: all of them come to -16 LUFS, about what music
// services play at. A quiet one is raised by 12 dB at most, and never so far that its own peaks would be squashed.
const EVEN = -16;
const evener = ({ lufs, peak }) => (!(lufs > -60) ? 1 : Math.round(Math.min(10 ** ((EVEN - lufs) / 20), 4, Math.max(1, 1 / peak)) * 1000) / 1000);

// `trash(file)` puts a file in the Trash.
function open(dir, { trash }) {
  const files = path.join(dir, 'sounds'), held = path.join(dir, 'removed');
  const index = path.join(dir, 'library.json'), previous = path.join(dir, 'library.previous.json');
  let sounds = [];
  let removed = null; // { sound, at, file }: the last one taken out, while it can still come back

  const read = (f) => {
    const list = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!Array.isArray(list)) throw new Error('not a list');
    return list.filter(isSound).map(({ id, name, filename, keys, lufs, peak }) => ({ id, name, filename, ...(typeof keys === 'string' && keys && keys.length <= 60 ? { keys } : {}), ...(Number.isFinite(lufs) && Number.isFinite(peak) ? { lufs, peak } : {}) }));
  };
  // Written beside its place and moved in, with the last good one kept.
  function save() {
    fs.mkdirSync(files, { recursive: true });
    const tmp = `${index}.new`;
    fs.writeFileSync(tmp, JSON.stringify(sounds, null, 1));
    try { fs.copyFileSync(index, previous); } catch {}
    fs.renameSync(tmp, index);
  }
  function load() {
    fs.mkdirSync(files, { recursive: true });
    if (fs.existsSync(index)) {
      try { sounds = read(index); } catch {
        // The list is damaged. Keep it aside, then use the one before it, or make a new one from the files themselves.
        try { fs.copyFileSync(index, path.join(dir, `library.unreadable-${Date.now()}.json`)); } catch {}
        try { sounds = read(previous); } catch { sounds = []; }
        const known = new Set(sounds.map((s) => s.filename));
        for (const f of fs.readdirSync(files).sort()) {
          if (known.has(f) || f.startsWith('.') || !TYPES.includes(typeOf(f))) continue;
          const id = path.basename(f, path.extname(f));
          sounds.push({ id, name: `Recovered ${id.slice(0, 6)}`, filename: f });
        }
        fs.rmSync(index, { force: true });
        save();
      }
    }
    // Taken out just before Pane closed: on to the Trash.
    let left = [];
    try { left = fs.readdirSync(held).filter((f) => !f.startsWith('.')); } catch {}
    for (const f of left) Promise.resolve(trash(path.join(held, f))).catch(() => {});
  }
  load();

  const find = (id) => sounds.find((s) => s.id === id);
  const at = (s) => path.join(files, s.filename);

  // Copies files in, at the end of the board. Says how many made it.
  async function add(list) {
    const come = [];
    let skipped = 0;
    for (const f of list) {
      const type = typeOf(f), id = crypto.randomUUID().toUpperCase();
      const s = { id, name: tidy(path.basename(f, path.extname(f))) || 'Sound', filename: `${id}.${type}` };
      try {
        if (!TYPES.includes(type) || !(await fs.promises.stat(f)).isFile()) throw new Error('not a sound');
        await fs.promises.copyFile(f, at(s), fs.constants.COPYFILE_FICLONE);
        come.push(s);
      } catch { skipped++; }
    }
    if (come.length) { sounds = [...sounds, ...come]; save(); }
    return { added: come.length, skipped };
  }
  function rename(id, name) {
    const s = find(id), to = tidy(name);
    if (!s || !to || to === s.name) return false;
    sounds = sounds.map((x) => (x.id === id ? { ...x, name: to } : x));
    save();
    return true;
  }
  // Its own keys, as keys.js keeps them, or none.
  function setKeys(id, keys) {
    if (!find(id)) return false;
    sounds = sounds.map(({ keys: old, ...x }) => (x.id === id ? { ...x, ...(keys ? { keys } : {}) } : old ? { ...x, keys: old } : x));
    save();
    return true;
  }
  // The order they're in. Any that aren't named (added meanwhile) stay at the end.
  function order(ids) {
    const at = new Map(ids.map((id, i) => [id, i])), to = [...sounds].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || 0);
    if (to.every((s, i) => s === sounds[i])) return false;
    sounds = to;
    save();
    return true;
  }
  // How loud it is, which only has to be worked out once: its file never changes.
  function measured(id, lufs, peak) {
    if (!find(id) || !Number.isFinite(lufs) || !Number.isFinite(peak)) return false;
    sounds = sounds.map((x) => (x.id === id ? { ...x, lufs, peak } : x));
    save();
    return true;
  }
  // Off the board. Its file waits, under its own name, until finish() sends it to the Trash or undo() brings it back.
  function remove(id) {
    const s = find(id);
    if (!s) return null;
    finish();
    let file = null;
    if (fs.existsSync(at(s))) {
      fs.mkdirSync(held, { recursive: true });
      // Another of the same name may still be on its way to the Trash: never over that one.
      const name = s.name.replace(/[/:]/g, '-').replace(/^\.+/, '') || 'Sound';
      for (let n = 1; !file || fs.existsSync(file); n++) file = path.join(held, `${name}${n > 1 ? ` ${n}` : ''}.${typeOf(s.filename)}`);
      fs.renameSync(at(s), file);
    }
    removed = { sound: s, at: sounds.indexOf(s), file };
    sounds = sounds.filter((x) => x !== s);
    save();
    return s;
  }
  function undo() {
    const r = removed;
    if (!r) return null;
    removed = null;
    if (r.file) fs.renameSync(r.file, at(r.sound));
    const { keys, ...bare } = r.sound, s = keys && sounds.some((x) => x.keys === keys) ? bare : r.sound; // another sound has its keys now
    sounds = [...sounds.slice(0, r.at), s, ...sounds.slice(r.at)];
    save();
    return s;
  }
  function finish() {
    const r = removed;
    removed = null;
    return r?.file ? Promise.resolve(trash(r.file)).catch(() => {}) : Promise.resolve();
  }

  // ---------- another board's sounds ----------
  // Micro Sound Board keeps its library the same way. Its sounds are copied, and it keeps its own.
  function others(from) {
    try { return read(path.join(from, 'library.json')).filter((s) => !find(s.id) && fs.existsSync(path.join(from, 'sounds', s.filename))); } catch { return []; }
  }
  async function bring(from) {
    const come = [];
    for (const s of others(from)) {
      try { await fs.promises.copyFile(path.join(from, 'sounds', s.filename), at(s), fs.constants.COPYFILE_FICLONE); come.push({ id: s.id, filename: s.filename, name: tidy(s.name) || 'Sound' }); } catch {}
    }
    if (come.length) { sounds = [...sounds, ...come]; save(); }
    return come.length;
  }

  return { list: () => sounds, find, path: at, missing: (s) => !fs.existsSync(at(s)), add, rename, setKeys, order, measured, remove, undo, finish, waiting: () => !!removed, others, bring };
}

module.exports = { open, evener, TYPES };
