// Tweak's editor with several files open at once (picked together in Finder, in a folder here, or dropped in).
// Every file is a card on the mat that shows what it will become. The tools on the right work on all the files
// of one kind together; tabs switch between kinds. Nothing is written until Save, which takes them one by one.
// Shares edit.js's building blocks (group, slider, commit, toast…) and its undo; `state` here holds the edits for
// each kind, and each file is worked out from them on its own when it's drawn, measured or saved.
const BATCH_TABS = [['image', 'Pictures'], ['video', 'Videos'], ['audio', 'Sounds'], ['text', 'Text'], ['other', 'Others']];
const PLAIN_PIC = { edges: [0, 0, 0, 0], ratio: 0, at: 0.5, rot: 0, fh: false, fv: false }; // edges: top, right, bottom, left
const PLAIN_ADJ = { b: 100, c: 100, s: 100, blur: 0, bw: false };
const noEdits = () => ({
  image: { ...PLAIN_PIC, size: null, adj: { ...PLAIN_ADJ }, q: 100, colors: 100 }, // size: { pct } or { w, h } (either can be empty)
  video: { ...PLAIN_PIC, from: 0, off: 0, vol: 1, mute: false, squeeze: 100, codec: null, gifFps: null, gifWidth: null }, // from, off: seconds cut at each end
  audio: { from: 0, off: 0, vol: 1, squeeze: 100 },
  text: { ops: [] },
  name: { base: '', first: 1, find: '', to: '', before: '', after: '' },
});
const plural = (n, one = 'file', many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// Where a picture's edits leave it: turned and flipped first, then edges cut, then shaped. `crop` is in the turned
// picture's pixels.
function shapeOf(r, W, H) {
  const [w, h] = r.rot % 180 ? [H, W] : [W, H];
  const [t, rt, b, l] = r.edges;
  const x = Math.min(l, w - 2), y = Math.min(t, h - 2);
  let c = { x, y, w: Math.max(2, w - x - rt), h: Math.max(2, h - y - b) };
  if (r.ratio) {
    const f = fitAspect(c.w, c.h, r.ratio);
    c = { x: c.x + Math.round((c.w - f.w) * r.at), y: c.y + Math.round((c.h - f.h) * r.at), w: Math.max(1, f.w), h: Math.max(1, f.h) };
  }
  return { w, h, crop: c };
}
function sizeOf(r, c) {
  const s = r.size;
  if (!s) return { w: c.w, h: c.h };
  const k = s.pct ? s.pct / 100 : Math.min(s.w ? s.w / c.w : Infinity, s.h ? s.h / c.h : Infinity); // both filled in: it fits inside
  return { w: clamp(Math.round(c.w * k), 1, 20000), h: clamp(Math.round(c.h * k), 1, 20000) };
}
// Draw a picture with its edits. `W`×`H` is its real size; `s` is how many canvas pixels each of those gets.
function drawShaped(src, r, W, H, s, out, adj = null) {
  const g = shapeOf(r, W, H), c = g.crop;
  const full = new OffscreenCanvas(Math.max(1, Math.round(g.w * s)), Math.max(1, Math.round(g.h * s)));
  const x = full.getContext('2d');
  if (adj) x.filter = `brightness(${adj.b}%) contrast(${adj.c}%) saturate(${adj.s}%)${adj.bw ? ' grayscale(1)' : ''}${adj.blur ? ` blur(${(adj.blur * s).toFixed(2)}px)` : ''}`;
  x.translate((g.w * s) / 2, (g.h * s) / 2);
  x.scale(r.fh ? -1 : 1, r.fv ? -1 : 1);
  x.rotate((r.rot * Math.PI) / 180);
  x.drawImage(src, (-W * s) / 2, (-H * s) / 2, W * s, H * s);
  out.width = Math.max(1, Math.round((out.w0 ?? c.w) * s)); out.height = Math.max(1, Math.round((out.h0 ?? c.h) * s));
  const o = out.getContext('2d');
  o.imageSmoothingQuality = 'high';
  o.drawImage(full, c.x * s, c.y * s, c.w * s, c.h * s, 0, 0, out.width, out.height);
  return out;
}
// Video is cropped before it's turned and flipped (the helper's order), so undo those for the crop box.
function uprightCrop(r, W, H) {
  const g = shapeOf(r, W, H), c = { ...g.crop };
  if (c.w === g.w && c.h === g.h) return null;
  if (r.fh) c.x = g.w - c.x - c.w;
  if (r.fv) c.y = g.h - c.y - c.h;
  if (r.rot === 90) return [c.y, H - c.x - c.w, c.h, c.w];
  if (r.rot === 180) return [W - c.x - c.w, H - c.y - c.h, c.w, c.h];
  if (r.rot === 270) return [W - c.y - c.h, c.x, c.h, c.w];
  return [c.x, c.y, c.w, c.h];
}
const reshaped = (r) => !!(r.ratio || r.rot || r.fh || r.fv || r.edges.some((n) => n));
const adjusted = (a) => JSON.stringify(a) !== JSON.stringify(PLAIN_ADJ);
const LOSSLESS_SOUND = ['wav', 'aiff', 'caf'];

const BatchKind = {
  batch: true,
  init() {
    this.items = F.files.map((f) => ({ ...f }));
    this.kinds = BATCH_TABS.filter(([k]) => this.items.some((i) => i.kind === k));
    this.tab = this.kinds[0][0];
    this.types = F.formats; // what each kind can be saved as (F.formats is then the list for the kind you're on)
    this.format = {}; // each kind's "Save as": { v, end }
    this.running = false;
    this.decoded = new Map(); // the last few pictures, read in full
    this.gen = (this.gen || 0) + 1;
    state = noEdits();
    base = JSON.stringify(state);
    stage.classList.add('batchy');
    stage.innerHTML = '<div class="btabs" id="btabs" role="tablist"></div><div class="bgrid" id="bgrid"></div>';
    const tabs = $('btabs');
    for (const [k, name] of this.kinds) {
      const b = button('<span></span><i></i>', () => this.show(k), 'btab');
      b.role = 'tab'; b.dataset.k = k;
      b.firstChild.textContent = name;
      tabs.append(b);
    }
    this.cells();
    this.show(this.tab);
    this.probes(this.gen);
  },
  stop() { this.gen++; this.stopping = true; document.body.classList.remove('saving'); },
  of(kind = this.tab) { return this.items.filter((i) => i.kind === kind); },
  title() {
    const n = this.items.length;
    F.name = plural(n); F.files = this.items;
    $('stem').value = F.name; $('stem').disabled = true; $('ext').textContent = '';
    $('chip').textContent = fmtSize(this.items.reduce((a, i) => a + (i.size || 0), 0)) || plural(n, 'item');
    document.title = F.name;
    for (const b of $('btabs').children) { const c = this.of(b.dataset.k).length; b.lastChild.textContent = c; b.hidden = !c; }
  },

  // ---------- the cards ----------
  cells() {
    const grid = $('bgrid');
    grid.innerHTML = '';
    this.watch?.disconnect();
    this.watch = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) { this.watch.unobserve(e.target); this.fetch(e.target.item); } }, { root: grid, rootMargin: '300px' });
    for (const it of this.items) {
      const c = el('div', 'bcell', '<div class="bpic"></div><b></b><small></small><i class="bst"></i>');
      it.cell = c; c.item = it;
      c.title = it.kind === 'other' ? it.name : 'Double-click to edit just this one';
      c.addEventListener('dblclick', () => { if (!this.running) { this.opened = true; scrawl.send('tweak:openOne', it.path); } });
      const x = button('<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 3l6 6M9 3 3 9"/></svg>', () => this.remove([it]), 'bx');
      x.title = 'Leave this one out'; x.ariaLabel = `Leave out ${it.name}`;
      x.addEventListener('dblclick', (e) => e.stopPropagation());
      c.append(x);
      grid.append(c);
      if (it.kind === this.tab) this.watch.observe(c);
    }
  },
  // Its picture (Finder's own small one) or its words, once it scrolls into view.
  async fetch(it) {
    if (it.kind === 'text') {
      it.text ??= (await this.words(it).catch(() => '')) ?? '';
    } else {
      const u = await thumb(it.path, 320);
      if (!u) return;
      const img = new Image();
      img.src = u;
      try { await img.decode(); } catch { return; }
      it.img = img;
      // sips says how the pixels are stored, not which way up a phone held them. The small picture knows.
      if (it.kind === 'image' && it.w && (it.w > it.h) !== (img.naturalWidth > img.naturalHeight) && it.w !== it.h && img.naturalWidth !== img.naturalHeight) [it.w, it.h] = [it.h, it.w];
      if (it.kind === 'image' && !it.w) { it.w = img.naturalWidth; it.h = img.naturalHeight; it.guess = true; }
    }
    this.paintOne(it);
  },
  paint() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => { if (K === this) for (const it of this.of()) this.paintOne(it); });
  },
  paintOne(it) {
    const c = it.cell, host = c.firstChild;
    if (it.kind === 'text') {
      let pre = host.firstChild;
      if (!pre) { pre = el('pre'); host.append(pre); }
      let t = (it.text || '').slice(0, 4000);
      try { t = this.reword(it, t); } catch {}
      pre.textContent = t.slice(0, 420);
    } else if (it.img) {
      const r = state[it.kind];
      const W = it.w || it.img.naturalWidth, H = it.h || it.img.naturalHeight;
      if (it.kind === 'image' || (it.kind === 'video' && it.w)) {
        let cv = host.firstChild;
        if (cv?.tagName !== 'CANVAS') { cv = el('canvas'); host.replaceChildren(cv); } // a video's picture can come before its size
        drawShaped(it.img, r, W, H, Math.min(1, (320 * 1.0) / Math.max(W, H)), cv, it.kind === 'image' ? r.adj : null);
      } else if (!host.firstChild) { it.img.draggable = false; host.append(it.img); }
    }
    this.label(it);
  },
  label(it) {
    const c = it.cell, i = this.items.indexOf(it), changes = this.changes(it, i);
    const name = this.nameOf(it, i);
    c.children[1].textContent = name;
    c.children[1].title = name === it.name ? name : `${it.name} → ${name}`;
    c.classList.toggle('renamed', name !== it.name);
    const bits = [];
    if (it.kind === 'image' && it.w) {
      const o = sizeOf(state.image, shapeOf(state.image, it.w, it.h).crop);
      bits.push(`${o.w} × ${o.h}`);
    } else if (it.dur) bits.push(fmtTime(Math.max(0, it.dur - this.cut(it)), false));
    bits.push(it.dir ? 'Folder' : fmtSize(it.size));
    c.children[2].textContent = it.err || it.said || bits.join(', ');
    c.classList.toggle('bad', !!it.err);
    c.classList.toggle('changes', changes);
    c.dataset.st = it.err ? 'bad' : it.st || '';
    c.children[3].innerHTML = it.err ? icon('warn', 2.6) : it.st === 'done' ? icon('check', 3) : '';
  },
  // Back from editing one of them in its own window: what's shown of it may be old.
  async refresh() {
    if (!this.opened || this.running) return;
    this.opened = false;
    const gen = this.gen, r = await scrawl.invoke('tweak:load');
    if (gen !== this.gen || this.running || !r?.batch) return;
    for (const f of r.files) {
      const it = this.items.find((i) => i.path === f.path);
      if (!it || (it.mtime === f.mtime && !f.missing)) continue;
      this.decoded.delete(it.path); thumbs.delete(`${it.path}@320`);
      Object.assign(it, { p: null, text: null, img: null, said: null }, f);
      if (f.missing) { it.err = 'Moved or renamed'; this.label(it); continue; }
      it.cell.firstChild.innerHTML = '';
      if (it.kind === 'video' || it.kind === 'audio') await this.probe(it);
      this.fetch(it);
    }
    this.title(); changed();
  },
  remove(list) {
    if (this.running) return;
    if (this.items.length <= list.length) { toast('That’s the last one. Close the window to leave it as it is.'); return; }
    for (const it of list) it.cell.remove();
    this.items = this.items.filter((i) => !list.includes(i));
    scrawl.send('tweak:drop', list.map((i) => i.path));
    this.title();
    if (!this.of().length) this.show(this.kinds.find(([k]) => this.of(k).length)[0]);
    this.apply();
    changed();
  },
  // How long sounds and videos run, how big the picture is and how many bits they use: read one at a time.
  async probes(gen) {
    for (const it of this.items) {
      if (gen !== this.gen) return;
      if (it.kind === 'video' || it.kind === 'audio') { await this.probe(it); if (K === this && it.cell.isConnected) this.paintOne(it); }
    }
    if (gen === this.gen && K === this) this.cc?.soon();
  },
  async probe(it) {
    it.p ??= await scrawl.invoke('tweak:probe', it.path);
    if (it.p) { it.dur = it.p.duration; if (it.p.w) { it.w = Math.round(it.p.w); it.h = Math.round(it.p.h); } }
    return it.p;
  },
  async words(it) {
    const r = await movingFrames(await scrawl.invoke('tweak:read', it.path));
    if (!r || r.error) throw new Error(r?.error || 'Couldn’t read it.');
    return r.text;
  },
  cut(it) { const r = state[it.kind]; return (r.from || 0) + (r.off || 0); },

  // ---------- what each file becomes ----------
  // The type it's written as (`ext`), the ending it gets (`end`), whether that's a different type (`turns`), and
  // whether it's one you chose rather than the nearest Pane can write (`chosen`).
  target(it) {
    const f = this.format[it.kind];
    if (it.kind === 'other' || !f || f.v === KEEP) return { ext: it.def, end: it.def === it.own ? it.end : it.def, turns: it.def !== it.own };
    if (f.v === OTHER) {
      const t = f.end.toLowerCase(), known = this.types[it.kind].includes(t);
      const ext = known ? t : it.def;
      return { ext, end: ENDING.test(f.end) ? f.end : it.end, turns: ext !== it.own, chosen: known };
    }
    const odd = f.v === 'jpg' && !/^jpe?g$/i.test(it.end); // a .jfif is a JPEG already, so asking for JPEG is asking for the usual ending
    return { ext: f.v, end: f.v === it.own && !odd ? it.end : f.v, turns: f.v !== it.own, chosen: true, odd };
  },
  // Does saving change what's inside it? A type Pane can't write only turns into another if something else does.
  inside(it) {
    if (it.kind === 'other' || it.missing) return false;
    const t = this.target(it);
    if (t.turns && t.chosen) return true;
    if (it.kind === 'text') return state.text.ops.length > 0;
    return this.edited(it) || this.squeezed(it, t.ext);
  },
  edited(it) {
    const r = state[it.kind];
    if (it.kind === 'image') return reshaped(r) || !!r.size || adjusted(r.adj);
    return !!(r.from || r.off || r.vol < 0.999 || r.mute || (it.kind === 'video' && reshaped(r)));
  },
  squeezed(it, ext) {
    const r = state[it.kind];
    if (it.kind === 'image') return LOSSY.includes(ext) ? r.q < 100 : ext !== 'bmp' && !!colorsAt(r.colors);
    return r.squeeze < 100 && !LOSSLESS_SOUND.includes(ext) && ext !== 'gif';
  },
  stemOf(it, i) {
    const n = state.name;
    let s = n.base.trim() ? `${n.base.trim()} ${n.first + (it.no ?? i)}` : it.stem;
    if (n.find) s = s.split(n.find).join(n.to);
    return `${n.before}${s}${n.after}`.trim() || it.stem;
  },
  endOf(it) { return it.kind === 'other' ? it.end : this.inside(it) || this.format[it.kind]?.v === OTHER || this.target(it).odd ? this.target(it).end : it.end; },
  nameOf(it, i) { const e = this.endOf(it); return `${this.stemOf(it, i)}${e ? `.${e}` : ''}`; },
  changes(it, i) { return !it.missing && (this.inside(it) || this.nameOf(it, i) !== it.name); },
  // Words with every step done to them, in order.
  reword(it, text) {
    for (const o of state.text.ops) {
      if (o.op === 'replace') { text = replaceIn(text, findRx(o.find, o.cs), o.to); continue; }
      if ((o.op === 'tidy' || o.op === 'squash') && it.ext !== 'json') continue;
      text = TEXT_OPS[o.op](text);
    }
    return text;
  },

  // ---------- making one ----------
  async picture(it) {
    let d = this.decoded.get(it.path);
    if (d) return d;
    const info = await movingFrames(await scrawl.invoke('tweak:read', it.path));
    if (!info || info.error || !info.image) throw new Error(info?.error || 'Couldn’t read it.');
    let frames;
    if (info.frames?.length > 1) frames = await Promise.all(info.frames.map(async (f) => ({ img: await createImageBitmap(new Blob([f.bytes], { type: 'image/png' })), w: f.w, h: f.h, delay: f.delay || 0, dpi: f.dpi || 72 })));
    else {
      const img = new Image();
      img.src = info.image;
      await img.decode();
      frames = [{ img, w: img.naturalWidth, h: img.naturalHeight, delay: 0, dpi: 72 }];
    }
    const big = frames.reduce((a, f) => (f.w * f.h > a.w * a.h ? f : a));
    d = { frames, W: big.w, H: big.h, loop: info.loop || 0, sizes: frames.some((f) => f.w !== big.w || f.h !== big.h), big: frames.indexOf(big) };
    this.decoded.set(it.path, d);
    if (this.decoded.size > 4) this.decoded.delete(this.decoded.keys().next().value);
    return d;
  },
  async encode(it, ext) {
    const r = state.image, d = await this.picture(it);
    if (it.guess) { it.w = d.W; it.h = d.H; it.guess = false; }
    const m = MULTI[ext], keeps = d.frames.length > 1 && !!m && (m === 'any' || (m === 'anim' ? !d.sizes : d.sizes)); // every frame, or just one
    let list = keeps ? d.frames : [d.frames[d.sizes ? d.big : 0]];
    if (keeps && ext === 'ico') { const seen = new Set(); list = list.filter((f) => f.w <= 256 && !seen.has(f.w) && seen.add(f.w)); if (!list.length) list = [d.frames[d.big]]; }
    const { crop } = shapeOf(r, d.W, d.H), size = d.sizes ? { w: crop.w, h: crop.h } : sizeOf(r, crop); // an icon's sizes stay its sizes
    const encoded = ext === 'jpg' ? 'jpeg' : ext === 'webp' ? 'webp' : 'png';
    const flat = encoded === 'jpeg' || ['bmp', 'pdf'].includes(ext); // no see-through in these
    const colors = LOSSY.includes(ext) || ext === 'bmp' ? 0 : colorsAt(r.colors);
    const q = r.q >= 100 ? 0.92 : r.q / 100;
    const out = [];
    for (const f of list) {
      const s = f.w / d.W;
      const cv = new OffscreenCanvas(1, 1);
      cv.w0 = size.w; cv.h0 = size.h;
      let c = drawShaped(f.img, r, d.W, d.H, s, cv, r.adj);
      if (colors) c = quantize(c, colors);
      if (flat) { const b = new OffscreenCanvas(c.width, c.height), x = b.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(c, 0, 0); c = b; }
      out.push({ bytes: await (await c.convertToBlob({ type: `image/${encoded}`, quality: q })).arrayBuffer(), delay: f.delay || 0.1, dpi: f.dpi });
    }
    return out.length === 1 ? { kind: 'image', bytes: out[0].bytes, encoded, quality: q } : { kind: 'image', frames: out, encoded: 'png', loop: d.loop, quality: q };
  },
  async mediaEdits(it) {
    const r = state[it.kind], p = await this.probe(it);
    if (!p?.duration) throw new Error('Pane can’t read this file.');
    if (p.duration - r.from - r.off < 0.1) throw new Error(`Only ${p.duration.toFixed(1)} seconds long: too short for that cut.`);
    const ops = { start: r.from, end: p.duration - r.off, volume: r.vol, quality: r.squeeze / 100 };
    if (it.kind === 'video') Object.assign(ops, { crop: uprightCrop(r, it.w, it.h), rotate: r.rot, flipH: r.fh, flipV: r.fv, mute: r.mute, gifFps: r.gifFps, gifWidth: r.gifWidth, ...planOps(this.planFor(it, ops)) });
    else if (r.squeeze < 100) ops.audioBits = sqAudio(ops.quality, p.aRate);
    return ops;
  },
  // What its picture is made into (squeeze.js), or null when that's left alone.
  planFor(it, ops) {
    const r = state.video, c = uprightCrop(r, it.w, it.h);
    return ['gif', 'm4a', ...LOSSLESS_SOUND].includes(this.target(it).ext) ? null : mediaPlan(it.p, { start: ops.start, end: ops.end, crop: c && { w: c[2], h: c[3] }, mute: r.mute, squeeze: r.squeeze, codec: r.codec });
  },
  async job(it, ext) {
    if (it.kind === 'image') return this.encode(it, ext);
    if (it.kind !== 'text') return { kind: 'media', ops: await this.mediaEdits(it) };
    const touched = state.text.ops.length > 0;
    if (ext === 'zip') return { kind: 'zip', text: touched ? this.reword(it, await this.words(it)) : null, inner: it.rich || touched ? it.own || 'txt' : it.end, level: this.zipLevel, original: !touched };
    const was = await this.words(it);
    let text;
    try { text = this.reword(it, was); } catch { throw new Error('This isn’t valid JSON.'); }
    if (text === was && ext === it.own) return null; // nothing in it to change
    return { kind: 'text', text: convertText(text, it.ext, it.stem, ext).text };
  },

  // ---------- the tools ----------
  show(kind) {
    this.tab = kind;
    for (const b of $('btabs').children) b.setAttribute('aria-selected', b.dataset.k === kind);
    for (const it of this.items) { it.cell.hidden = it.kind !== kind; if (it.kind === kind && !it.img && it.text == null) this.watch.observe(it.cell); }
    $('bgrid').scrollTop = 0;
    this.title();
    panel.innerHTML = ''; panel.scrollTop = 0;
    this.syncs = []; this.cc = null;
    this[`${kind}Tools`]();
    this.nameTools();
    this.zipTools();
    // The save bar's type menu belongs to the kind you're on.
    $('savebar').classList.toggle('nofmt', kind === 'other');
    if (kind !== 'other') {
      const f = this.format[kind] ??= { v: KEEP, end: '' }, sel = $('format');
      F.formats = this.types[kind]; F.own = KEEP; F.def = KEEP;
      sel.innerHTML = '';
      for (const v of [KEEP, null, ...this.types[kind], null, OTHER]) {
        if (v === null) { sel.append(document.createElement('hr')); continue; }
        const o = document.createElement('option');
        o.value = v; sel.append(o);
      }
      $('ending').value = f.end;
      buildFormatMenu();
      sel.value = f.v;
      onFormat();
    } else changed();
    this.apply();
  },
  // edit.js calls this when the type menu (or a typed ending) changes.
  onFormat() {
    const f = this.format[this.tab];
    if (!f) return;
    f.v = $('format').value; f.end = isOther() ? typed() : '';
    this.sync();
    this.paint();
    this.cc?.soon(60);
  },
  sync() { for (const s of this.syncs) s(); },
  apply() { this.sync(); this.paint(); },
  estimateSoon() { this.cc?.soon(500); },
  dirty() { return this.items.some((it, i) => this.changes(it, i)); },
  // Change some of this kind's edits: as one undo step, or live while a slider moves.
  set(patch, kind = this.tab) { commit({ ...state, [kind]: { ...state[kind], ...patch } }); },
  live(kind = this.tab) {
    const le = liveEdit();
    return { onInput: (patch) => { le.input({ ...state, [kind]: { ...state[kind], ...patch } }); this.paint(); describeSave(); }, done: () => le.done() };
  },
  slide(g, cfg, get, put, kind = this.tab) {
    const le = this.live(kind);
    const s = slider(g, { ...cfg, value: get(), onInput: (v) => { le.onInput(put(v)); cfg.onMove?.(); }, onChange: () => le.done() });
    this.syncs.push(() => s.set(get()));
    return s;
  },
  num(host, label, get, put, { min = 0, step = 1, hint = '' } = {}) {
    const f = el('div', 'field'), id = `b${Math.random().toString(36).slice(2, 8)}`;
    f.innerHTML = `<label for="${id}">${label}</label><input class="num" id="${id}" type="number" min="${min}" step="${step}" placeholder="${hint}">`;
    const inp = f.lastChild;
    inp.addEventListener('change', () => put(inp.value === '' ? null : Math.max(min, +inp.value || 0)));
    this.syncs.push(() => { if (document.activeElement !== inp || inp.value === '') inp.value = get() ?? ''; });
    host.append(f);
  },
  reset(g, patch, kind = this.tab) { g.querySelector('[data-reset]').addEventListener('click', () => this.set(patch(), kind)); },

  cropTools() {
    const k = this.tab, g = group('Crop', '<button class="link" data-reset>Reset</button>');
    this.reset(g, () => ({ edges: [0, 0, 0, 0], ratio: 0, at: 0.5 }));
    const row = el('div', 'row');
    const chips = [['As it is', 0], ...ASPECTS.filter(([, a]) => a > 0), ['3:4', 3 / 4], ['2:3', 2 / 3]].map(([name, ar]) => { const b = button(name, () => this.set({ ratio: ar }), 'tbtn sm'); b.ar = ar; return b; });
    row.append(...chips);
    const keep = el('div', 'row fill tight');
    const parts = [['Start', 0], ['Middle', 0.5], ['End', 1]].map(([name, at]) => { const b = button(name, () => this.set({ at }), 'tbtn sm'); b.at = at; return b; });
    keep.append(...parts);
    g.append(row, keep, el('p', 'note', 'Cut from each edge, in pixels:'));
    const four = el('div', 'four');
    ['Top', 'Right', 'Bottom', 'Left'].forEach((n, i) => this.num(four, n, () => state[k].edges[i], (v) => this.set({ edges: state[k].edges.map((e, j) => (j === i ? Math.round(v || 0) : e)) })));
    g.append(four);
    this.syncs.push(() => {
      chips.forEach((b) => b.classList.toggle('on', b.ar === state[k].ratio));
      parts.forEach((b) => b.classList.toggle('on', b.at === state[k].at));
      keep.hidden = !state[k].ratio;
    });
  },
  turnTools() {
    const k = this.tab, g = group('Turn and flip'), row = el('div', 'row fill');
    const acts = [['left', 'Turn left', () => this.set({ rot: (state[k].rot + 270) % 360 })], ['right', 'Turn right', () => this.set({ rot: (state[k].rot + 90) % 360 })],
      ['flipH', 'Flip across', () => this.set({ fh: !state[k].fh })], ['flipV', 'Flip upside down', () => this.set({ fv: !state[k].fv })]];
    for (const [ic, title, fn] of acts) { const b = button(icon(ic), fn); b.title = title; b.ariaLabel = title; row.append(b); }
    g.append(row);
  },
  imageTools() {
    const im = () => state.image;
    const g = this.squeezeCard(() => this.measurePictures());
    const types = () => new Set(this.of('image').map((it) => this.target(it).ext));
    const q = this.slide(g.host, { label: 'Quality', min: 10, max: 100, fmt: (v) => (v >= 100 ? 'As it is' : `${v}%`) }, () => im().q, (v) => ({ q: v }));
    const c = this.slide(g.host, { label: 'Colors', min: 0, max: 100, fmt: (v) => (colorsAt(v) ? `${colorsAt(v)} colors` : 'All colors') }, () => im().colors, (v) => ({ colors: v }));
    this.syncs.push(() => {
      const t = [...types()], lossy = t.some((x) => LOSSY.includes(x)), exact = t.filter((x) => !LOSSY.includes(x) && x !== 'bmp');
      q.el.hidden = !lossy; c.el.hidden = !exact.length;
      const names = exact.map((x) => x.toUpperCase()).join(', ');
      this.cc.note(lossy && exact.length ? `${names} files keep every pixel, so Colors is what makes those smaller. Quality is for the others.` : lossy ? 'Lower quality, smaller files. Around 70–85% looks the same on most screens.'
        : exact.length ? `${names} files keep every pixel. Fewer colors make them smaller, or save as JPEG or WebP below.` : 'BMP can’t be made smaller. Save as PNG instead.');
    });

    const rs = group('Size', '<button class="link" data-reset>Reset</button>');
    this.reset(rs, () => ({ size: null }));
    const pct = el('div', 'row fill tight');
    const chips = [25, 50, 75, 100, 200].map((p) => { const b = button(`${p}%`, () => this.set({ size: p === 100 ? null : { pct: p } }), 'tbtn sm'); b.pct = p; return b; });
    pct.append(...chips);
    const pair = el('div', 'two');
    const side = (k) => (v) => { const s = { w: im().size?.w || null, h: im().size?.h || null, [k]: v ? Math.round(v) : null }; this.set({ size: s.w || s.h ? s : null }); };
    this.num(pair, 'Width', () => im().size?.w, side('w'), { min: 1, hint: 'auto' });
    this.num(pair, 'Height', () => im().size?.h, side('h'), { min: 1, hint: 'auto' });
    rs.append(pct, pair, el('p', 'note', 'Each keeps its shape. With both filled in, each is fitted inside.'));
    this.syncs.push(() => chips.forEach((b) => b.classList.toggle('on', (im().size?.pct || (im().size ? 0 : 100)) === b.pct)));

    this.cropTools();
    this.turnTools();

    const ad = group('Adjust', '<button class="link" data-reset>Reset</button>');
    this.reset(ad, () => ({ adj: { ...PLAIN_ADJ } }));
    for (const [label, key, max, unit] of [['Brightness', 'b', 200, '%'], ['Contrast', 'c', 200, '%'], ['Saturation', 's', 200, '%'], ['Blur', 'blur', 30, ' px']]) {
      this.slide(ad, { label, min: 0, max, unit }, () => im().adj[key], (v) => ({ adj: { ...im().adj, [key]: v } }));
    }
    const bw = switchLine(ad, 'Black and white', im().adj.bw, (v) => this.set({ adj: { ...im().adj, bw: v } }));
    this.syncs.push(() => bw.set(im().adj.bw));
    ad.append(el('p', 'note', 'To draw on one, or crop it by hand, double-click it.'));
  },
  trimTools() {
    const k = this.tab, g = group('Trim', '<button class="link" data-reset>Reset</button>');
    this.reset(g, () => ({ from: 0, off: 0 }));
    const two = el('div', 'two');
    this.num(two, 'Off the start', () => state[k].from, (v) => this.set({ from: v || 0 }), { step: 0.1 });
    this.num(two, 'Off the end', () => state[k].off, (v) => this.set({ off: v || 0 }), { step: 0.1 });
    g.append(two, el('p', 'note', 'Seconds cut from every one of them.'));
  },
  mediaSqueeze() {
    const k = this.tab, g = this.squeezeCard(() => this.measureMedia());
    const s = this.slide(g.host, { label: 'Quality', min: 0, max: 100, fmt: (v) => (v >= 100 ? 'As it is' : `${v}%`) }, () => state[k].squeeze, (v) => ({ squeeze: v }));
    if (k === 'video') {
      const types = segRow(g.host, 'Type', typeChoices(), (c) => this.set(c ? { codec: c, squeeze: state.video.squeeze < 100 ? state.video.squeeze : 70 } : { codec: null, squeeze: 100 }));
      const sync = () => types.set(state.video.squeeze < 100 ? state.video.codec || codecList[0] : '');
      this.syncs.push(sync);
      askCodecs().then(() => { types.fill(typeChoices()); sync(); });
    }
    this.syncs.push(() => {
      const ext = this.of(k).map((it) => this.target(it).ext), can = ext.some((x) => !LOSSLESS_SOUND.includes(x) && x !== 'gif'), v = state[k].squeeze / 100;
      s.el.hidden = !can;
      this.cc.note(!can ? (ext.includes('gif') ? 'Lower the GIF settings below for smaller files.' : 'These types keep every sample, so they can’t be made smaller. Save as M4A instead.')
        : v >= 0.999 ? 'Keeps the quality they have. Slide left to make them all smaller.'
          : k === 'audio' ? `Sound at ${sqAudio(v, 0) / 1000} kbps or less.` : CODECS[state.video.codec || codecList[0]].note);
    });
  },
  videoTools() {
    this.mediaSqueeze();
    this.trimTools();
    this.cropTools();
    this.turnTools();
    const snd = group('Sound');
    this.slide(snd, { label: 'Volume', min: 0, max: 100, unit: '%' }, () => Math.round(state.video.vol * 100), (v) => ({ vol: v / 100 }));
    const mute = switchLine(snd, 'Mute', state.video.mute, (v) => this.set({ mute: v }));
    this.syncs.push(() => mute.set(state.video.mute));
    snd.append(button(`${icon('note')}<span>Save just the sound</span>`, () => { setFormat('m4a'); toast('Saving them as M4A sound. Pick WAV, AIFF or CAF under Save as.'); }));
    const gif = group('GIF');
    this.slide(gif, { label: 'Frames a second', min: 4, max: 50, fmt: (x) => (x >= 50 ? 'Same as video' : `${x}`) }, () => state.video.gifFps ?? 50, (x) => ({ gifFps: x >= 50 ? null : x }));
    this.slide(gif, { label: 'Width', min: 160, max: 1920, step: 10, fmt: (x) => (x >= 1920 ? 'Same as video' : `${x} px`) }, () => state.video.gifWidth ?? 1920, (x) => ({ gifWidth: x >= 1920 ? null : x }));
    this.syncs.push(() => { gif.hidden = !this.of('video').some((it) => this.target(it).ext === 'gif'); });
    const fr = group('Frame'), two = el('div', 'two');
    let at = 0;
    this.num(two, 'At second', () => at, (v) => { at = v || 0; }, { step: 0.1 });
    two.append(button(`${icon('camera')}<span>Save frames</span>`, async () => {
      if (this.running) return;
      let ok = 0, last = null;
      for (const it of this.of('video')) { const r = await scrawl.invoke('tweak:frame', Math.min(at, Math.max(0, (it.dur || at) - 0.05)), it.path); if (r?.ok) { ok++; last = r.path; } }
      if (ok) toast(`Saved ${plural(ok, 'frame')} beside the videos`, last); else toast('Couldn’t save the frames.', null, true);
    }));
    fr.append(two, el('p', 'note', 'One picture from every video, as PNGs beside them.'));
  },
  audioTools() {
    this.mediaSqueeze();
    this.trimTools();
    const snd = group('Volume');
    this.slide(snd, { label: 'Quieter', min: 0, max: 100, unit: '%' }, () => Math.round(state.audio.vol * 100), (v) => ({ vol: v / 100 }));
    snd.append(el('p', 'note', 'Turns them all down. 100% leaves them as they are.'));
  },
  textTools() {
    const add = (o) => this.set({ ops: [...state.text.ops, o] }, 'text');
    const fg = group('Find and replace', '<span class="count" id="fcount"></span>');
    fg.insertAdjacentHTML('beforeend', '<input class="txt" id="find" placeholder="Find in all of them" spellcheck="false"><input class="txt" id="repl" placeholder="Replace with" spellcheck="false">');
    const row = el('div', 'row fill');
    const cs = button('Aa', () => { cs.classList.toggle('on'); count(); }, 'tbtn sm');
    cs.title = 'Match upper and lower case';
    let gen = 0;
    const tally = async () => {
      const rx = findRx($('find').value, cs.classList.contains('on'));
      if (!rx) return { n: 0, files: 0 };
      let n = 0, files = 0;
      for (const it of this.of('text')) {
        it.text ??= await this.words(it).catch(() => '');
        let t = it.text;
        try { t = this.reword(it, t); } catch {}
        const m = (t.match(rx) || []).length;
        n += m; if (m) files++;
      }
      return { n, files };
    };
    const count = async () => { const my = ++gen; const r = await tally(); if (my === gen && $('fcount')) $('fcount').textContent = $('find').value ? `${r.n.toLocaleString()} in ${plural(r.files)}` : ''; };
    const replace = async () => {
      const find = $('find').value;
      if (!find) return;
      const r = await tally();
      if (!r.n) { toast(`“${find}” isn’t in any of them.`); return; }
      add({ op: 'replace', find, to: $('repl').value, cs: cs.classList.contains('on') });
      $('fcount').textContent = `Replaces ${r.n.toLocaleString()}`;
    };
    row.append(cs, button('Replace in all', replace, 'tbtn sm go'));
    fg.append(row);
    $('find').addEventListener('input', count);
    $('repl').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); replace(); } });

    const NAMES = { upper: 'UPPER', lower: 'lower', title: 'Title', sort: 'Sort lines', reverse: 'Reverse', dedupe: 'Remove repeats', trim: 'Trim spaces', tidy: 'Tidy JSON', squash: 'Squash JSON' };
    const cg = group('Change text', '<button class="link" data-reset>Reset</button>');
    this.reset(cg, () => ({ ops: [] }), 'text');
    const rows = [['upper', 'lower', 'title'], ['sort', 'reverse'], ['dedupe', 'trim']];
    if (this.of('text').some((i) => i.ext === 'json')) rows.push(['tidy', 'squash']);
    for (const r of rows) { const d = el('div', 'row fill'); d.append(...r.map((op) => button(NAMES[op], () => add({ op }), 'tbtn sm'))); cg.append(d); }
    const steps = el('div', 'steps'), note = el('p', 'note');
    cg.append(steps, note);
    this.syncs.push(() => {
      steps.innerHTML = '';
      state.text.ops.forEach((o, i) => {
        const b = button('<span></span><i>×</i>', () => this.set({ ops: state.text.ops.filter((_, j) => j !== i) }, 'text'), 'step');
        b.firstChild.textContent = o.op === 'replace' ? `${o.find} → ${o.to || 'nothing'}` : NAMES[o.op];
        b.title = 'Take this step out';
        steps.append(b);
      });
      const rich = this.of('text').some((i) => i.rich);
      note.textContent = `${state.text.ops.length ? 'Done in this order, to every file.' : 'Works on every file.'}${rich ? ' Formatting in Word and rich text files isn’t kept once they’re changed.' : ''}`;
    });
  },
  otherTools() {
    const g = group('These files');
    g.append(el('p', 'note', Platform.say('Tweak can’t change what’s inside these, but it can rename them, zip them or move them to the Trash.')));
  },
  nameTools() {
    const g = group(this.kinds.length > 1 ? 'Rename all files' : 'Rename', '<button class="link" data-reset>Reset</button>');
    this.reset(g, () => noEdits().name, 'name');
    const field = (host, label, key, hint) => {
      const f = el('div', 'field'), id = `n${key}`;
      f.innerHTML = `<label for="${id}">${label}</label><input class="txt" id="${id}" spellcheck="false" maxlength="120">`;
      const inp = f.lastChild, le = this.live('name');
      inp.placeholder = hint;
      inp.addEventListener('input', () => le.onInput({ [key]: inp.value }));
      inp.addEventListener('change', () => le.done());
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
      this.syncs.push(() => { if (inp.value !== state.name[key]) inp.value = state.name[key]; });
      host.append(f);
    };
    const a = el('div', 'two wide'), b = el('div', 'two'), c = el('div', 'two');
    field(a, 'New name, numbered', 'base', 'Keep their names');
    this.num(a, 'From', () => state.name.first, (v) => this.set({ first: Math.round(v ?? 1) }, 'name'));
    field(b, 'Find in names', 'find', 'Find'); field(b, 'Replace with', 'to', 'Nothing');
    field(c, 'Add before', 'before', ''); field(c, 'Add after', 'after', '');
    g.append(a, b, c);
  },
  zipLevel: 6,
  zipTools() {
    const g = group('ZIP');
    slider(g, { label: 'Packing', min: 1, max: 9, value: this.zipLevel, fmt: (v) => (v <= 2 ? 'Quick' : v >= 8 ? 'Smallest' : `Level ${v}`), onInput: (v) => { this.zipLevel = v; } });
    const row = el('div', 'row fill');
    const zip = async (each) => {
      if (this.running) return;
      this.running = true;
      this.describe();
      toast(each ? 'Zipping each one…' : 'Zipping them together…');
      const r = await scrawl.invoke('tweak:zipAll', { level: this.zipLevel, each });
      this.running = false;
      $('fill').style.width = '0';
      this.describe();
      if (r?.ok) toast(r.count > 1 ? `Saved ${plural(r.count, 'ZIP')} · ${fmtSize(r.size)}` : `Saved ${r.name} · ${fmtSize(r.size)}`, r.path); else toast(r?.error || 'Couldn’t zip them.', null, true);
    };
    row.append(button('One ZIP', () => zip(false), 'tbtn sm go'), button('One each', () => zip(true), 'tbtn sm'));
    g.append(row, el('p', 'note', `Packs all ${plural(this.items.length)} as they are on disk now. The files themselves stay.`));
  },

  // ---------- how small they'll be ----------
  squeezeCard(estimate) {
    const cc = compressCard({ title: 'Compress all', estimate, orig: () => this.of().reduce((a, i) => a + (i.size || 0), 0) });
    const host = el('div', 'bslides');
    cc.g.insertBefore(host, cc.g.children[1]);
    this.cc = cc;
    return { host };
  },
  // Encoding every picture after each nudge would take too long: a few are done for real and stand for the rest.
  async measurePictures() {
    const all = this.of('image'), todo = all.filter((it) => this.inside(it) && it.size);
    const rest = all.reduce((a, it) => a + (todo.includes(it) ? 0 : it.size || 0), 0);
    if (!todo.length) return rest;
    const n = Math.min(4, todo.length), key = JSON.stringify([state.image, this.format.image]);
    let was = 0, now = 0;
    for (let i = 0; i < n; i++) {
      const it = todo[Math.floor((i * todo.length) / n)], ext = this.target(it).ext;
      const job = await this.encode(it, ext);
      if (key !== JSON.stringify([state.image, this.format.image])) return null; // moved on since
      const direct = job.bytes && { png: 'png', jpg: 'jpeg', webp: 'webp' }[ext] === job.encoded;
      let size = direct ? job.bytes.byteLength : (await scrawl.invoke('tweak:estimate', { ...job, ext }))?.size;
      if (size == null) continue;
      if (this.onlySqueeze(it)) size = Math.min(size, it.size); // one that wouldn't shrink is left alone
      was += it.size; now += size;
    }
    return was ? rest + (todo.reduce((a, it) => a + it.size, 0) * now) / was : null;
  },
  async measureMedia() {
    let sum = 0;
    for (const it of this.of()) {
      if (!this.inside(it)) { sum += it.size || 0; continue; }
      let ops;
      try { ops = await this.mediaEdits(it); } catch { sum += it.size || 0; continue; }
      const crop = ops.crop && { w: ops.crop[2], h: ops.crop[3] };
      const n = mediaEstimate(it.p, it.kind, this.target(it).ext, { s: { ...ops, crop, vol: ops.volume, squeeze: ops.quality * 100, codec: ops.codec }, own: it.own });
      if (n == null) return null;
      sum += this.onlySqueeze(it) ? Math.min(n, it.size) : n;
    }
    return sum;
  },
  // Nothing but squeezing, and staying the same type: not worth it if the file doesn't get smaller.
  onlySqueeze(it) { const t = this.target(it); return it.kind !== 'text' && !t.turns && !this.edited(it) && this.squeezed(it, t.ext); },

  // ---------- saving ----------
  describe() {
    const list = this.items.filter((it, i) => this.changes(it, i)), n = list.length, all = this.items.length;
    const w = $('what');
    if (this.running) { $('saveText').textContent = 'Stop'; return; }
    if (mode === 'copy') w.innerHTML = `Saves <b></b> beside the original${(n || all) === 1 ? '' : 's'}.`;
    else if (!n) w.innerHTML = '<b></b>Nothing changed yet. What you do on the right happens to all of them.';
    else w.innerHTML = `Changes <b></b>${n < all ? ` of ${all}` : ''}.${F.prefs.trash && list.some((i) => this.inside(i)) ? Platform.say(' The old versions go to the Trash.') : ''}`;
    w.querySelector('b').textContent = mode === 'copy' ? plural(n || all, 'copy', 'copies') : n ? plural(n) : '';
    $('saveText').textContent = mode === 'copy' ? `Save ${plural(n || all, 'copy', 'copies')}` : n ? `Save ${plural(n)}` : 'Save all';
  },
  progress(v) { $('fill').style.width = `${Math.round((this.running === 'saving' ? (this.at + v) / this.total : v) * 100)}%`; },
  async saveAll() {
    if (this.running) { if (this.running === 'saving') { this.stopping = true; $('what').textContent = 'Stopping after this one…'; } return; }
    document.activeElement?.blur?.(); // a field you were in lands now
    if (this.format[this.tab]?.v === OTHER && !ENDING.test(typed())) { toast('Type an ending: letters and numbers, up to 15.', null, true); $('ending').focus(); return; }
    const copy = mode === 'copy', any = this.dirty();
    if (!any && !copy) { toast('Nothing to save yet. Change something first.'); return; }
    // What to do with each is settled now, before any of it moves.
    const plan = this.items.map((it, i) => ({ it, inside: this.inside(it), to: this.target(it), stem: this.stemOf(it, i), end: this.endOf(it), go: !it.missing && (any ? this.changes(it, i) : true) })).filter((p) => p.go && !(copy && p.it.dir));
    if (!plan.length) { toast('Folders can’t be copied here. ZIP them instead.', null, true); return; }
    this.running = 'saving'; this.stopping = false; this.total = plan.length;
    const gen = this.gen;
    document.body.classList.add('saving');
    for (const it of this.items) { it.err = null; it.said = null; it.st = null; this.label(it); }
    this.describe();
    const renames = [];
    let was = 0, now = 0, kept = 0, same = 0, done = 0, last = null;
    for (const [i, p] of plan.entries()) {
      if (this.stopping) break;
      const { it } = p;
      this.at = i; this.progress(0);
      $('what').textContent = `${i + 1} of ${plan.length}: ${it.name}`;
      it.st = 'busy'; this.label(it);
      try {
        let r = null;
        const job = p.inside ? await this.job(it, p.to.ext) : null;
        if (job) {
          // Replaced in place (or beside it, as a new type) under the name it has. New names come at the end, all together.
          // Plain words are written the same whatever they're called, so an unusual ending is never asked for as a type.
          const ext = it.kind === 'text' && !this.types.text.includes(p.to.ext) && !it.rich ? 'txt' : p.to.ext;
          r = await scrawl.invoke('tweak:save', { ...job, path: it.path, ext, ending: p.end, stem: copy ? p.stem : it.stem, copy, onlyIfSmaller: this.onlySqueeze(it) });
        } else if (copy) r = await scrawl.invoke('tweak:copy', { path: it.path, stem: p.stem, ext: p.end });
        if (r && !r.ok) throw new Error(r.error || 'Saving didn’t work.');
        if (r?.kept) { kept++; it.said = 'Already as small as it gets'; } else if (r) { was += it.size || 0; now += r.size || 0; it.said = `${fmtSize(it.size)} → ${fmtSize(r.size)}`; }
        else if (p.inside && !copy) { same++; it.said = 'Nothing in it to change'; }
        if (r) last = r.path;
        if (r && !copy) it.path = r.path;
        if (!copy && (p.stem !== it.stem || (!job && p.end !== it.end))) renames.push({ it, path: it.path, stem: p.stem, ext: job ? undefined : p.end });
        it.st = 'done'; done++;
      } catch (err) { it.err = err.message || 'Saving didn’t work.'; it.st = null; }
      if (gen !== this.gen) return; // another file was opened in this window
      this.label(it);
    }
    if (renames.length) {
      const out = new Map((await scrawl.invoke('tweak:renameAll', renames.map(({ path, stem, ext }) => ({ path, stem, ext })))).map((r) => [r.from, r]));
      for (const { it, path } of renames) {
        const r = out.get(path);
        if (r?.path) it.path = last = r.path;
        if (!r?.ok) { it.err = r?.error || 'Couldn’t rename it.'; it.st = null; done--; }
      }
    }
    if (gen !== this.gen) return;
    this.running = false;
    document.body.classList.remove('saving');
    $('fill').style.width = '0';
    const bad = plan.filter((p) => p.it.err), left = plan.length - done - bad.length;
    const size = now && Math.abs(now - was) > was * 0.02 ? ` · ${fmtSize(now)} (was ${fmtSize(was)})` : '';
    const said = [`Saved ${copy ? plural(done - kept, 'copy', 'copies') : plural(done - kept - same)}${size}.`, same ? `${same} had nothing to change.` : '', kept ? `${kept} already as small as they get.` : '',
      bad.length ? `${bad.length} didn’t work: ${bad[0].it.err}` : '', left ? `${left} not done.` : ''].filter(Boolean).join(' ');
    if (copy) { // the originals, and what you've set up for them, are still here
      for (const it of this.items) this.label(it);
      describeSave();
    } else if (bad.length || left) {
      // The saved ones are finished, and leave, so saving again can't do it to them twice. The rest stay as you set them up.
      const finished = plan.filter((p) => p.it.st === 'done').map((p) => p.it);
      if (finished.length && finished.length < this.items.length) {
        for (const it of finished) it.cell.remove();
        this.items.forEach((it, i) => { it.no ??= i; }); // they keep the numbers they were going to get
        this.items = this.items.filter((i) => !finished.includes(i));
        scrawl.send('tweak:drop', finished.map((i) => i.path));
        if (!this.of().length) this.show(this.kinds.find(([k]) => this.of(k).length)[0]); else { this.title(); this.apply(); }
      }
      changed();
    } else {
      thumbs.clear(); // Finder's small pictures are of the old versions
      const tab = this.tab;
      await start(true); // now editing the saved files, with nothing done to them yet
      if (K === this && this.of(tab).length) this.show(tab);
    }
    toast(said, last, !!bad.length);
  },
  info() { return null; },
  keys() { return false; },
};
