// Tweak's file work, apart from its windows: what kind of file something is, reading it for the editor,
// and writing the edited version back (in place, renamed to a new type, or as a copy).
//
// Windows has none of the Mac's tools below. There, pictures go through Pane's helper (pane-files.exe, which asks
// Windows' own imaging) and words and ZIPs through tweak-pack.js.
//
// Pictures are drawn and encoded in the editor (a canvas); macOS's sips turns them into types a canvas
// can't write (HEIC, TIFF, GIF…). Words go through textutil for Word, RTF and OpenDocument files.
// Video and sound go through native/pane-files (AVFoundation).
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { pipeline } = require('stream/promises');

const Pack = require('./tweak-pack.js');
const Movie = require('./movie.js');
const Zip = require('./tweak-zip.js');
const WIN = process.platform === 'win32';
// What Windows can't open or write. (HEIC opens with Microsoft's free extension, but nothing free writes it.)
const only = (list, not) => (WIN ? list.filter((x) => !not.includes(x)) : list);

const JPEG = ['jpg', 'jpeg', 'jfif', 'jpe', 'pjpeg', 'pjp']; // one kind of picture under many endings
const IMAGE = only(['png', ...JPEG, 'gif', 'webp', 'bmp', 'heic', 'heif', 'tif', 'tiff', 'avif', 'ico', 'icns', 'psd', 'tga', 'jp2'], ['psd', 'tga', 'jp2']);
const BROWSER_IMAGE = ['png', ...JPEG, 'gif', 'webp', 'bmp', 'avif', 'ico']; // the editor can read these as they are
const VIDEO = ['mp4', 'mov', 'm4v', '3gp'];
const AUDIO = ['mp3', 'm4a', 'wav', 'aiff', 'aif', 'caf', 'aac', 'flac'];
const RICH = only(['rtf', 'doc', 'docx', 'odt', 'webarchive', 'wordml'], ['doc', 'webarchive']);
const TEXT = ['txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'html', 'htm', 'css', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs',
  'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'zsh', 'bash', 'xml', 'svg', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf',
  'log', 'sql', 'env', 'gitignore', 'plist', 'tex', 'srt', 'vtt', 'lua', 'r', 'dart', 'vue', 'svelte', 'scss', 'less'];
const NOT_YET = { webm: 'WebM video', mkv: 'MKV video', avi: 'AVI video', pdf: 'PDF', dmg: 'disk image', pages: 'Pages document', key: 'Keynote deck', numbers: 'Numbers sheet',
  ...(WIN ? { doc: 'Word 97 document', webarchive: 'web archive', psd: 'Photoshop file', tga: 'TGA picture', jp2: 'JPEG 2000 picture' } : {}) };

// What the "Save as" menu offers for each kind. Video can also become just its sound.
const FORMATS = {
  image: only(['png', 'jpg', 'webp', 'heic', 'avif', 'tiff', 'gif', 'bmp', 'ico', 'pdf'], ['heic', 'avif']),
  video: ['mp4', 'mov', 'm4v', 'gif', 'm4a', 'wav', 'aiff', 'caf'],
  audio: ['m4a', 'wav', 'aiff', 'caf'],
  text: ['txt', 'md', 'json', 'csv', 'html', 'xml', 'yaml', 'js', 'css', 'py', 'rtf', 'docx', 'odt', 'pdf', 'zip'],
};
const TEXTUTIL_OUT = WIN ? { rtf: 'rtf', docx: 'docx', odt: 'odt' } : { rtf: 'rtf', docx: 'docx', doc: 'doc', odt: 'odt', webarchive: 'webarchive', wordml: 'wordml' };
const SIPS_OUT = WIN ? { icns: 'icns', tiff: 'tiff', tif: 'tiff', gif: 'gif', bmp: 'bmp', ico: 'ico', pdf: 'pdf' } : { icns: 'icns', heic: 'heic', avif: 'avif', tiff: 'tiff', tif: 'tiff', gif: 'gif', bmp: 'bmp', ico: 'ico', pdf: 'pdf', jp2: 'jp2', psd: 'psd', tga: 'tga' };
const LABEL = {
  png: 'PNG image', ...Object.fromEntries(JPEG.map((e) => [e, 'JPEG image'])), webp: 'WebP image', heic: 'HEIC photo', heif: 'HEIF photo', avif: 'AVIF image',
  tiff: 'TIFF image', tif: 'TIFF image', gif: 'GIF', bmp: 'Bitmap', ico: 'Icon', icns: 'Mac icon', psd: 'Photoshop file', pdf: 'PDF',
  mp4: 'MP4 video', mov: 'QuickTime movie', m4v: 'M4V video', '3gp': '3GP video',
  mp3: 'MP3 audio', m4a: 'M4A audio', wav: 'WAV audio', aiff: 'AIFF audio', aif: 'AIFF audio', caf: 'CAF audio', aac: 'AAC audio', flac: 'FLAC audio',
  txt: 'Plain text', md: 'Markdown', markdown: 'Markdown', json: 'JSON', csv: 'CSV table', tsv: 'TSV table', html: 'Web page', htm: 'Web page',
  css: 'Stylesheet', js: 'JavaScript', ts: 'TypeScript', py: 'Python', xml: 'XML', svg: 'SVG drawing', yaml: 'YAML', yml: 'YAML',
  rtf: 'Rich text', doc: 'Word 97 document', docx: 'Word document', odt: 'OpenDocument text', webarchive: 'Web archive', zip: 'ZIP archive',
};
// The type a file is saved as when it stays what it is.
const ownOf = (ext) => (JPEG.includes(ext) ? 'jpg' : ext === 'tif' ? 'tiff' : ext);

// Files a folder keeps for the computer, not for you.
const isHidden = (name) => name.startsWith('.') || (WIN && /^(desktop\.ini|thumbs\.db|\$.*|ntuser.*)$/i.test(name));

const extOf = (file) => {
  const base = path.basename(file);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : base.startsWith('.') ? base.slice(1).toLowerCase() : '';
};
const stem = (file) => {
  const base = path.basename(file);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
};

// Plain text if the start of the file has no zero bytes and reads as UTF-8.
function looksLikeText(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fd, buf, 0, 4096, 0);
    fs.closeSync(fd);
    const b = buf.subarray(0, n);
    if (b.includes(0)) return false;
    return !new TextDecoder('utf-8', { fatal: false }).decode(b).includes('�');
  } catch { return false; }
}

// What an ending alone says a file is, or null.
function byExt(ext) {
  if (IMAGE.includes(ext)) return { kind: 'image', ext, label: LABEL[ext] || `${ext.toUpperCase()} image`, ok: true };
  if (VIDEO.includes(ext)) return { kind: 'video', ext, label: LABEL[ext] || 'Video', ok: true };
  if (AUDIO.includes(ext)) return { kind: 'audio', ext, label: LABEL[ext] || 'Audio', ok: true };
  if (RICH.includes(ext)) return { kind: 'rich', ext, label: LABEL[ext] || 'Document', ok: true };
  if (ext === 'zip') return { kind: 'zip', ext, label: LABEL.zip, ok: true };
  if (NOT_YET[ext]) return { kind: 'other', ext, label: NOT_YET[ext], ok: false, why: `Tweak can’t edit a ${NOT_YET[ext]} yet` };
  if (TEXT.includes(ext)) return { kind: 'text', ext, label: LABEL[ext] || `${ext.toUpperCase()} file`, ok: true };
  return null;
}
// { kind: image|video|audio|text|rich|zip|dir|other, label, ok, why }
function kindOf(file, { dir = false } = {}) {
  const ext = extOf(file);
  if (dir) return { kind: 'dir', ext: '', label: 'Folder', ok: true };
  const known = byExt(ext);
  if (known) return known;
  try { if (fs.statSync(file).size > 20 * 1024 * 1024) return { kind: 'other', ext, label: 'File', ok: false, why: 'Too big to open as text' }; } catch {}
  if (looksLikeText(file)) return { kind: 'text', ext, label: ext ? `${ext.toUpperCase()} file` : 'Text', ok: true };
  return { kind: 'other', ext, label: ext ? `${ext.toUpperCase()} file` : 'File', ok: false, why: 'Tweak can’t edit this kind of file' };
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...opts }, (err, stdout, stderr) => {
      let said = null; // Pane's own helper says what went wrong
      if (err && WIN) try { said = JSON.parse(String(stdout).trim().split('\n').pop()).error; } catch {}
      if (said) reject(new Error(said));
      else if (err) reject(new Error((stderr || err.message || '').toString().trim().split('\n').pop() || 'Failed'));
      else resolve(stdout);
    });
  });
}
const tmpFile = (ext) => path.join(os.tmpdir(), `pane-tweak-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`);

const MIME = { png: 'image/png', ...Object.fromEntries(JPEG.map((e) => [e, 'image/jpeg'])), gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon' };

// Pictures that can hold more than one frame: an animation's frames, an icon's sizes, a TIFF's pages.
const MULTI_READ = ['gif', 'png', 'webp', 'tif', 'tiff', 'icns', 'ico', 'heic', 'heif', 'avif'];
async function readFrames(file, helper) {
  if (WIN && extOf(file) === 'icns') {
    const all = Pack.icnsPictures(await fsp.readFile(file));
    return all.length > 1 ? { frames: all.map((p) => ({ ...p, bytes: Uint8Array.from(p.bytes).buffer, delay: 0 })), loop: 0, partial: false, count: all.length } : null;
  }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pane-tweak-frames-'));
  try {
    const r = JSON.parse(String(await run(helper, ['frames', file, dir])).trim().split('\n').pop());
    if (!(r.count > 1) || !r.frames?.length) return null;
    const frames = await Promise.all(r.frames.map(async (f) => {
      const b = await fsp.readFile(f.path);
      return { bytes: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), w: f.w, h: f.h, delay: f.delay || 0, dpi: f.dpi || 72 };
    }));
    return { frames, loop: r.loop || 0, partial: !!r.partial, count: r.count };
  } catch { return null; } finally { fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

// Kinds as they're counted: documents are text, and what Tweak can't edit is "other".
const groupOf = (kind) => (kind === 'rich' ? 'text' : ['image', 'video', 'audio', 'text'].includes(kind) ? kind : 'other');

// Everything the editor needs to show a file.
async function load(file, { helper } = {}) {
  const st = await fsp.stat(file);
  const k = kindOf(file, { dir: st.isDirectory() });
  const info = {
    path: file, dir: path.dirname(file), name: path.basename(file), stem: k.kind === 'dir' ? path.basename(file) : stem(file), ext: k.ext, kind: k.kind, label: k.label,
    ok: k.ok, why: k.why || null, size: st.size, mtime: st.mtimeMs, ctime: st.birthtimeMs, url: require('url').pathToFileURL(file).href,
  };
  if (!k.ok || k.kind === 'dir') return info;
  if (k.kind === 'zip') {
    info.zip = await Zip.peek(file);
    for (const e of info.zip.entries) { const t = e.dir ? null : byExt(extOf(e.name)); e.kind = groupOf(t?.kind); e.label = t?.label || (extOf(e.name) ? `${extOf(e.name).toUpperCase()} file` : 'File'); }
    return info;
  }
  if (k.kind === 'image' && WIN && k.ext === 'icns') {
    info.image = `data:image/png;base64,${Pack.icnsPictures(await fsp.readFile(file)).pop().bytes.toString('base64')}`;
    Object.assign(info, await readFrames(file).then((m) => (m ? { frames: m.frames, loop: 0, partialFrames: false, frameCount: m.count } : null)));
  } else if (k.kind === 'image') {
    let src = file, mime = MIME[k.ext];
    if (!BROWSER_IMAGE.includes(k.ext)) { // HEIC, TIFF, PSD…: sips makes a PNG the editor can draw
      src = tmpFile('png');
      if (WIN) await run(helper, ['image', JSON.stringify({ input: file, output: src, type: 'png' })]);
      else await run('/usr/bin/sips', ['-s', 'format', 'png', file, '--out', src]);
      mime = 'image/png';
    }
    const bytes = await fsp.readFile(src);
    info.image = `data:${mime};base64,${bytes.toString('base64')}`;
    if (src !== file) fsp.rm(src, { force: true }).catch(() => {});
    // Windows can't take apart moving PNG, WebP and AVIF pictures, but the editor can (edit.js, movingFrames).
    if (WIN && ['png', 'webp', 'avif'].includes(k.ext)) info.moving = Pack.moves(bytes, k.ext) ? mime : null;
    else if (helper && MULTI_READ.includes(k.ext)) {
      const m = await readFrames(file, helper);
      if (m) Object.assign(info, { frames: m.frames, loop: m.loop, partialFrames: m.partial, frameCount: m.count });
    }
  } else if (k.kind === 'text') {
    info.text = await fsp.readFile(file, 'utf8');
  } else if (k.kind === 'rich') {
    info.text = WIN ? Pack.readWords(await fsp.readFile(file), k.ext) : (await run('/usr/bin/textutil', ['-convert', 'txt', '-stdout', file])).toString();
  }
  info.formats = FORMATS[k.kind === 'rich' ? 'text' : k.kind].slice();
  // The file's own type is always offered (a .ts stays a .ts), first among its kind.
  const own = ownOf(k.ext);
  if (own && !info.formats.includes(own) && (k.kind === 'text' || k.kind === 'rich' || SIPS_OUT[own] || ['png', 'jpg', 'webp'].includes(own))) info.formats.unshift(own);
  info.own = own;
  return info;
}

// What the editor needs to list several files: no contents yet, only what each one is, and how big pictures are.
async function meta(files, { helper } = {}) {
  const list = await Promise.all(files.map(async (file) => {
    let st = null;
    try { st = await fsp.stat(file); } catch { return { path: file, name: path.basename(file), stem: stem(file), end: '', kind: 'other', label: 'Missing', missing: true, size: 0 }; }
    const isDir = st.isDirectory(), k = kindOf(file, { dir: isDir }), base = path.basename(file);
    const own = ownOf(k.ext);
    const kind = groupOf(k.kind);
    const canWrite = kind === 'text' || (FORMATS[kind] || []).includes(own) || (kind === 'image' && !!SIPS_OUT[own]);
    return {
      path: file, mtime: st.mtimeMs, name: base, stem: isDir ? base : stem(file), end: isDir ? '' : extOfName(base), ext: k.ext, own, kind, rich: k.kind === 'rich', dir: isDir,
      def: canWrite ? own : FORMATS[kind]?.[0] || own, label: k.label, size: isDir ? null : st.size, // a type Pane can't write (MP3) becomes one it can
    };
  }));
  const pics = list.filter((f) => f.kind === 'image');
  if (WIN) {
    for (let i = 0; i < pics.length; i += 60) {
      const some = pics.slice(i, i + 60), said = await run(helper, ['sizes', ...some.map((f) => f.path)]).catch(() => '');
      String(said).split(/\r?\n/).forEach((line, j) => { const m = /^(\d+) (\d+)$/.exec(line.replace(/"/g, '')); if (m && some[j]) { some[j].w = +m[1]; some[j].h = +m[2]; } });
    }
    return list;
  }
  for (let i = 0; i < pics.length; i += 60) {
    const some = pics.slice(i, i + 60);
    // sips carries on past a file it can't read, so what it did say is used even when it ends in an error.
    const text = await new Promise((r) => execFile('/usr/bin/sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', ...some.map((f) => f.path)], { maxBuffer: 8 * 1024 * 1024 }, (_e, so) => r(String(so || ''))));
    let cur = null;
    for (const line of text.split('\n')) {
      const m = /^\s+pixel(Width|Height): (\d+)/.exec(line);
      if (!m) { cur = some.find((f) => line === f.path || line === fs.realpathSync.native(f.path)) || (line.startsWith('/') ? null : cur); continue; }
      if (cur) cur[m[1] === 'Width' ? 'w' : 'h'] = +m[2];
    }
  }
  return list;
}

// ---------- names ----------
// A new name, and for a file maybe a new ending, with nothing inside changed. `ext` undefined keeps the ending.
// A folder's whole name is its name (no ending). A change of case alone is allowed on macOS's disks.
async function rename(src, { stem: newStem, ext }) {
  const st = await fsp.stat(src);
  const isDir = st.isDirectory();
  const keepExt = isDir ? '' : extOfName(path.basename(src));
  const end = isDir ? '' : ext === undefined ? keepExt : String(ext || '');
  if (end && !ENDING.test(end)) throw new Error('An ending is letters and numbers, up to 15.');
  const base = cleanStem(newStem, isDir ? path.basename(src) : stem(src));
  const dest = path.join(path.dirname(src), `${base}${end ? `.${end}` : ''}`);
  if (dest === src) return src;
  try {
    const there = await fsp.stat(dest);
    if (there.ino !== st.ino) throw Object.assign(new Error(`There’s already a ${path.basename(dest)} there.`), { taken: true });
  } catch (err) { if (err.taken) throw err; }
  await fsp.rename(src, dest);
  return dest;
}
// The ending as written (not lowercased), so a rename keeps "Photo.JPG" as it was.
const extOfName = (base) => { const dot = base.lastIndexOf('.'); return dot > 0 ? base.slice(dot + 1) : ''; };
const ENDING = /^[A-Za-z0-9_-]{1,15}$/;

// Many at once: [{ path, stem, ext }]. They all step aside to a name of their own first, then take their new ones,
// so "1" can become "2" while "2" becomes "3". A name that's taken gets a number; nothing is written over.
async function renameAll(jobs) {
  const out = [];
  const aside = [];
  for (const j of jobs) {
    try {
      const isDir = (await fsp.stat(j.path)).isDirectory();
      const end = isDir ? '' : j.ext === undefined ? extOfName(path.basename(j.path)) : String(j.ext || '');
      if (end && !ENDING.test(end)) throw new Error('An ending is letters and numbers, up to 15.');
      const was = isDir ? path.basename(j.path) : stem(j.path);
      const tmp = sideTmp(j.path, 'rename');
      await fsp.rename(j.path, tmp);
      aside.push({ from: j.path, tmp, base: j.stem === was ? was : cleanStem(j.stem, was), end });
    } catch (err) { out.push({ from: j.path, error: err.code === 'ENOENT' ? 'That file isn’t there anymore.' : err.message }); }
  }
  for (const a of aside) {
    const dest = freeName(path.dirname(a.from), a.base, a.end);
    try { await fsp.rename(a.tmp, dest); out.push({ from: a.from, ok: true, path: dest, name: path.basename(dest) }); } catch (err) {
      // Back to the name it had, or the nearest one that's free.
      const e = extOfName(path.basename(a.from)), back = freeName(path.dirname(a.from), e ? stem(a.from) : path.basename(a.from), e);
      try { await fsp.rename(a.tmp, back); out.push({ from: a.from, path: back, error: err.message }); } catch { out.push({ from: a.from, path: a.tmp, error: err.message }); }
    }
  }
  return out;
}

// ---------- folders ----------
// What's in a folder, one level down, for the editor's Finder-like views. Hidden files stay hidden.
async function list(dir, { hidden = false, max = 3000 } = {}) {
  const ents = (await fsp.readdir(dir, { withFileTypes: true })).filter((d) => hidden || !isHidden(d.name));
  const out = await Promise.all(ents.slice(0, max).map(async (d) => {
    const p = path.join(dir, d.name);
    let st = null;
    try { st = await fsp.stat(p); } catch { if (WIN) return null; } // old names Windows keeps for old programs ("My Music"), closed to everyone
    const isDir = st ? st.isDirectory() : d.isDirectory();
    // Apps and other bundles are folders on disk but files to everyone: they open as themselves, not inside.
    const bundle = isDir && /\.(app|bundle|framework|pkg|photoslibrary|rtfd)$/i.test(d.name);
    const k = kindOf(p, { dir: isDir && !bundle });
    return { name: d.name, path: p, dir: isDir && !bundle, size: st && !isDir ? st.size : null, mtime: st?.mtimeMs ?? null, ctime: st?.birthtimeMs ?? null, kind: k.kind, label: bundle ? 'Package' : k.label, ext: k.ext, ok: bundle ? false : k.ok };
  }));
  const seen = out.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return { entries: seen, more: ents.length > max };
}
// Everything under a folder, counted: files, folders, bytes and kinds. Huge folders stop early and say so.
async function dirStats(dir, { maxEntries = 40000, maxMs = 2500 } = {}) {
  const t0 = Date.now();
  const s = { files: 0, folders: 0, bytes: 0, kinds: {}, partial: false, top: 0 };
  const queue = [dir];
  let first = true;
  while (queue.length) {
    if (s.files + s.folders > maxEntries || Date.now() - t0 > maxMs) { s.partial = true; break; }
    const d = queue.shift();
    let ents;
    try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { continue; }
    if (first) { s.top = ents.filter((e) => !isHidden(e.name)).length; first = false; }
    await Promise.all(ents.map(async (e) => {
      if (isHidden(e.name)) return;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { s.folders++; queue.push(p); return; }
      if (e.isSymbolicLink()) return;
      s.files++;
      try { s.bytes += (await fsp.stat(p)).size; } catch {}
      const key = groupOf(kindOf(p).kind);
      s.kinds[key] = (s.kinds[key] || 0) + 1;
    }));
  }
  return s;
}

// A name that isn't taken in this folder: "Photo.png", then "Photo 2.png", "Photo 3.png"…
function freeName(dir, base, ext, except) {
  const name = (n) => path.join(dir, `${base}${n > 1 ? ` ${n}` : ''}${ext ? `.${ext}` : ''}`);
  for (let n = 1; n < 1000; n++) {
    const p = name(n);
    if (p === except || !fs.existsSync(p)) return p;
  }
  return name(Date.now());
}
function cleanStem(s, fallback) {
  const name = String(s || '').replace(WIN ? /[\\/:*?"<>|\u0000-\u001f]/g : /[/:\u0000]/g, '-').replace(/^\.+/, '').trim().slice(0, 200);
  if (!WIN) return name || fallback;
  // Names Windows keeps for itself, and endings it drops without a word.
  return name.replace(/[. ]+$/, '').replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '$1_') || fallback;
}

// Where the edit lands, and what happens to the original.
//   copy: a new file beside it ("Photo copy.png"), the original stays.
//   otherwise: the original is replaced. Same name and type: overwritten in place. A new name or type:
//   the new file appears and the original goes (to the Trash, unless `trash` is off).
// `ext` is what the new file is named with; it may be an ending the user typed, not the type it's written as.
function plan(src, { stem: newStem, ext, copy }) {
  const dir = path.dirname(src);
  const base = newStem === stem(src) ? newStem : cleanStem(newStem, stem(src)); // a name it already has is fine as it is (.gitignore)
  if (copy) return { dest: freeName(dir, base === stem(src) ? `${base} copy` : base, ext), replace: false };
  const want = path.join(dir, `${base}${ext ? `.${ext}` : ''}`);
  if (want === src) return { dest: src, replace: true, inPlace: true };
  return { dest: freeName(dir, base, ext, src), replace: true, inPlace: false };
}

// Put the finished temp file where it belongs, sending the original away if it's being replaced.
// Saved over itself, the file is changed, not swapped for a new one: the new contents are written into the
// same file, so Finder (and an app's Open dialog) sees it update in place, and it keeps its tags, comments,
// Date Added and spot in the folder. With `trash` on, a copy of the old version goes to the Trash first.
// `onlyIfSmaller`: it was only being squeezed, so if that didn't help, nothing changes (and the answer is null).
async function settle(src, tmp, p, { trash, trashItem, onlyIfSmaller }) {
  if (onlyIfSmaller && (await fsp.stat(tmp)).size >= (await fsp.stat(src)).size) { await fsp.rm(tmp, { force: true }); return null; }
  if (p.inPlace && WIN && trash) {
    // The Recycle Bin remembers where a file came from, so the old version has to go there itself, not a copy of it
    // from somewhere else: "Restore" then puts it back here. The new one takes its place, and its creation date.
    await trashItem(src);
    await fsp.rename(tmp, src);
  } else if (p.inPlace) {
    if (trash) {
      const keep = path.join(await fsp.mkdtemp(path.join(os.tmpdir(), 'pane-tweak-old-')), path.basename(src));
      await fsp.copyFile(src, keep, fs.constants.COPYFILE_FICLONE); // a clone on APFS: instant, whatever the size
      await trashItem(keep); // it shows in the Trash under the file's own name
      fsp.rm(path.dirname(keep), { recursive: true, force: true }).catch(() => {});
    }
    // 'w' empties the same file and writes into it; it doesn't make a new one.
    const chunk = 8 * 1024 * 1024; // big pieces: a large video writes back several times faster than in 64 KB ones
    await pipeline(fs.createReadStream(tmp, { highWaterMark: chunk }), fs.createWriteStream(src, { flags: 'w', highWaterMark: chunk }));
    await fsp.rm(tmp, { force: true });
  } else {
    await fsp.rename(tmp, p.dest);
    if (p.replace) { if (trash) await trashItem(src); else await fsp.rm(src, { force: true }); }
  }
  return p.dest;
}
// The temp file sits in the same folder (so the last step is a quick rename), hidden until it's done.
const sideTmp = (dest, ext) => path.join(path.dirname(dest), `.pane-tweak-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext || 'tmp'}`);

// ---------- pictures ----------
// `bytes` come from the editor's canvas, already encoded as `encoded` (png, jpeg or webp). A picture with
// frames sends `frames` instead (PNGs, each with its delay or its @2x-ness), and the helper puts them together.
const MULTI_OUT = { gif: 'gif', png: 'png', tiff: 'tiff', tif: 'tiff', icns: 'icns', ico: 'ico', pdf: 'pdf' };
async function encodeImage(out, { bytes, frames, loop, encoded, ext, quality }, opts) {
  if (frames?.length > 1) {
    const type = MULTI_OUT[ext];
    if (!type) throw new Error(`Pane can’t write frames into a .${ext} picture.`);
    if (WIN && !['gif', 'tiff'].includes(type)) {
      const list = frames.map((f) => ({ ...f, bytes: Buffer.from(f.bytes) }));
      await fsp.writeFile(out, type === 'png' ? Pack.apng(list, loop) : type === 'ico' ? Pack.ico(list.map((f) => f.bytes)) : type === 'icns' ? Pack.icns(list) : await opts.printPictures(list));
      return;
    }
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pane-tweak-asm-'));
    try {
      const list = await Promise.all(frames.map(async (f, i) => {
        const fp = path.join(dir, `${i}.png`);
        await fsp.writeFile(fp, Buffer.from(f.bytes));
        return { path: fp, delay: f.delay || 0.1, dpi: f.dpi || 72 };
      }));
      const r = String(await run(opts.helper, ['assemble', JSON.stringify({ output: out, type, frames: list, loop: loop || 0 })]));
      if (!r.includes('"ok"')) throw new Error(JSON.parse(r.trim().split('\n').pop()).error || 'Couldn’t write the frames.');
    } finally { fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
    return;
  }
  const buf = Buffer.from(bytes);
  const native = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp' }[ext];
  if (native === encoded) { await fsp.writeFile(out, buf); return; }
  const fmt = SIPS_OUT[ext];
  if (!fmt) throw new Error(`Pane can’t write .${ext} pictures.`);
  if (WIN) return writeOnWindows(out, buf, fmt, quality, opts);
  const png = tmpFile('png');
  await fsp.writeFile(png, buf);
  try {
    if (fmt === 'ico') await run('/usr/bin/sips', ['-Z', '256', png]); // icons top out at 256 px
    const args = ['-s', 'format', fmt];
    if (['heic', 'avif', 'jp2'].includes(fmt) && quality) args.push('-s', 'formatOptions', String(Math.round(quality * 100)));
    if (fmt === 'tiff') args.push('-s', 'formatOptions', 'lzw'); // squeezed, losing nothing
    await run('/usr/bin/sips', [...args, png, '--out', out]);
  } finally { fsp.rm(png, { force: true }).catch(() => {}); }
}
async function writeOnWindows(out, png, fmt, quality, opts) {
  if (fmt === 'pdf') return fsp.writeFile(out, await opts.printPictures([{ bytes: png, dpi: 72 }]));
  if (fmt === 'ico' || fmt === 'icns') {
    // An icon's picture is one of a few sizes: the nearest, no bigger than it was unless it's tiny.
    const { w, h } = Pack.sizeOf(png), big = Math.max(w, h);
    const to = fmt === 'ico' ? Math.min(256, big) : [...Pack.ICNS_SIZES].reverse().find((n) => n <= big) || 16;
    const img = big === to ? png : require('electron').nativeImage.createFromBuffer(png).resize(w >= h ? { width: to, quality: 'best' } : { height: to, quality: 'best' }).toPNG();
    return fsp.writeFile(out, fmt === 'ico' ? Pack.ico([img]) : Pack.icns([{ bytes: img, dpi: 72 }]));
  }
  const tmp = tmpFile('png');
  await fsp.writeFile(tmp, png);
  try { await run(opts.helper, ['image', JSON.stringify({ input: tmp, output: out, type: fmt, quality })]); } finally { fsp.rm(tmp, { force: true }).catch(() => {}); }
}
async function saveImage(src, job, p, opts) {
  const tmp = sideTmp(p.dest, job.ext);
  try {
    await encodeImage(tmp, job, opts);
    return await settle(src, tmp, p, opts);
  } catch (err) { fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
}
// How big a picture job would come out, without saving it: encoded in a temp file, measured, thrown away.
async function estimateImage(job, opts) {
  const tmp = tmpFile(job.ext);
  try { await encodeImage(tmp, job, opts); return (await fsp.stat(tmp)).size; } finally { fsp.rm(tmp, { force: true }).catch(() => {}); }
}

// ---------- ZIP ----------
// A file packed into a ZIP. `level` is 1 (quick) to 9 (smallest). The inside keeps the file's own name.
async function zipInto(out, inner, level) {
  await fsp.rm(out, { force: true });
  if (WIN) {
    const isDir = (await fsp.stat(inner)).isDirectory(), name = path.basename(inner);
    return Pack.zip(out, isDir ? [{ name, dir: true }, ...(await Pack.under(inner, `${name}/`))] : [{ name, file: inner }], clampLevel(level));
  }
  await run('/usr/bin/zip', ['-q', '-j', '-X', `-${clampLevel(level)}`, out, inner]);
}
// Several files and folders in one ZIP. They're gathered (cloned, on APFS) in one place first, so files with the same
// name from different folders can sit side by side.
async function zipMany(out, files, level) {
  if (WIN) {
    const tmp = sideTmp(out, 'zip'), had = new Set(), entries = [];
    for (const f of files) {
      const base = path.basename(f), dot = base.lastIndexOf('.'), at = dot > 0 ? dot : base.length;
      let name = base;
      for (let n = 2; had.has(name.toLowerCase()); n++) name = `${base.slice(0, at)} ${n}${base.slice(at)}`;
      had.add(name.toLowerCase());
      if ((await fsp.stat(f)).isDirectory()) entries.push({ name, dir: true }, ...(await Pack.under(f, `${name}/`))); else entries.push({ name, file: f });
    }
    try { await Pack.zip(tmp, entries, clampLevel(level)); await fsp.rename(tmp, out); } finally { fsp.rm(tmp, { force: true }).catch(() => {}); }
    return;
  }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pane-tweak-zip-'));
  const tmp = sideTmp(out, 'zip');
  try {
    for (const f of files) {
      const e = extOfName(path.basename(f));
      await fsp.cp(f, freeName(dir, e ? stem(f) : path.basename(f), e), { recursive: true, mode: fs.constants.COPYFILE_FICLONE, verbatimSymlinks: true });
    }
    await run('/usr/bin/zip', ['-q', '-r', '-y', '-X', `-${clampLevel(level)}`, tmp, '.', '-x', '*.DS_Store'], { cwd: dir });
    await fsp.rename(tmp, out);
  } finally {
    fsp.rm(tmp, { force: true }).catch(() => {});
    fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
const clampLevel = (l) => Math.max(1, Math.min(9, Math.round(+l || 6)));
// About how big the ZIP will be: the bytes squeezed with the same deflate, plus the ZIP's own bookkeeping.
// A big file is judged from its first 16 MB.
function zipEstimate(buf, name, level, total = buf.length) {
  const zlib = require('zlib');
  const sample = buf.length > 16 * 1024 * 1024 ? buf.subarray(0, 16 * 1024 * 1024) : buf;
  const packed = Math.min(sample.length, zlib.deflateRawSync(sample, { level: clampLevel(level) }).length);
  return Math.round((packed * total) / Math.max(1, sample.length)) + 98 + 2 * Buffer.byteLength(name);
}

// ---------- words ----------
function escapeHtml(s) { return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); }
async function writeText(tmp, text, ext, opts) {
    if (WIN && TEXTUTIL_OUT[ext]) {
      await Pack.writeWords(tmp, text, ext);
    } else if (TEXTUTIL_OUT[ext]) {
      const txt = tmpFile('txt');
      await fsp.writeFile(txt, text, 'utf8');
      try { await run('/usr/bin/textutil', ['-convert', TEXTUTIL_OUT[ext], '-output', tmp, txt]); } finally { fsp.rm(txt, { force: true }).catch(() => {}); }
    } else if (ext === 'pdf') {
      await fsp.writeFile(tmp, await opts.printPdf(`<!doctype html><meta charset="utf-8"><style>body{font:11pt/1.5 -apple-system,system-ui,sans-serif;margin:0;white-space:pre-wrap;word-wrap:break-word;color:#111}</style><body>${escapeHtml(text)}</body>`));
    } else {
      await fsp.writeFile(tmp, text, 'utf8');
    }
}
async function saveText(src, { text, ext }, p, opts) {
  const tmp = sideTmp(p.dest, ext);
  try {
    await writeText(tmp, text, ext, opts);
    return await settle(src, tmp, p, opts);
  } catch (err) { fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
}
// The (edited) text in its own type, packed into a ZIP. `original` zips the file as it is on disk.
async function saveZip(src, { text, inner, level, original, stem: newStem }, p, opts) {
  const tmp = sideTmp(p.dest, 'zip');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pane-tweak-zip-'));
  try {
    const innerExt = String(inner || extOf(src));
    const innerPath = path.join(dir, `${cleanStem(newStem, stem(src))}${innerExt ? `.${innerExt}` : ''}`);
    if (original || text == null) await fsp.copyFile(src, innerPath); else await writeText(innerPath, text, innerExt, opts);
    await zipInto(tmp, innerPath, level);
    return await settle(src, tmp, p, opts);
  } catch (err) { fsp.rm(tmp, { force: true }).catch(() => {}); throw err; } finally { fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

// ---------- video and sound ----------
async function saveMedia(src, { ops, ext }, p, opts) {
  const tmp = sideTmp(p.dest, ext);
  try {
    await Movie.save(opts.helper, { ...ops, input: src, output: tmp, format: ext }, opts.progress);
    return await settle(src, tmp, p, opts);
  } catch (err) { fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
}

module.exports = { kindOf, load, meta, plan, rename, renameAll, zipMany, list, dirStats, ENDING, saveImage, estimateImage, saveText, saveZip, zipInto, zipEstimate, saveMedia, freeName, extOf, stem, FORMATS, LABEL, run };
