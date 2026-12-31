// Tweak's Compress card for video and sound, and the before-and-after it puts on the video itself.
// mediaPlan is the one place that decides what a setting means: which type, how many bits a second, how big on
// screen. The estimate, the frame you compare, Pane's helper (native/pane-files) and Save all go by its answer.
// Uses edit.js's building blocks (group, slider, liveEdit, compressCard…), like batch.js does.

// `bits`: what each needs for the same picture, beside HEVC from a graphics chip.
const CODECS = {
  hevc: { name: 'HEVC', bits: 1, note: 'Small and quick to make. Plays on most devices from the last several years.' },
  'hevc-slow': { name: 'Smallest', bits: 0.85, slow: true, note: 'HEVC made slowly: smaller again, but it can take longer than the video plays.' },
  h264: { name: 'H.264', bits: 1.5, note: 'Plays on everything. Bigger than HEVC for the same picture.' },
  av1: { name: 'AV1', bits: 0.9, note: 'Small. Plays in browsers and on newer devices.' },
};
let codecList = Platform.isWin ? ['h264'] : ['hevc', 'hevc-slow', 'h264']; // the first is the one you get unless you pick
const SIDES = [[1920, '1080p'], [1280, '720p'], [854, '480p']]; // longest side
const AUTO_SIDES = [Infinity, 1920, 1280, 960, 640];
const CHIPS = [10, 25, 50, 100]; // MB: what mail and chat apps commonly stop at
const MB = 1048576;

const KBPS = Platform.isWin ? [96, 128, 160] : [64, 96, 128, 160]; // what each system's AAC encoder takes
const sqSound = (step, src) => { const ok = KBPS.filter((k) => !src || k * 1000 <= src + 8000); return (ok.length ? ok : KBPS.slice(0, 1))[Math.min(step + (KBPS.length === 4 ? 0 : -1), Math.max(0, ok.length - 1))] * 1000 || KBPS[0] * 1000; };
const sqAudio = (q, src) => sqSound(q < 0.25 ? 0 : q < 0.5 ? 1 : q < 0.75 ? 2 : 3, src); // a song, from its Quality
const soundWith = (bits, src) => sqSound(bits < 350000 ? 0 : bits < 900000 ? 1 : bits < 2000000 ? 2 : 3, src); // under a picture of this rate
const M4A_RATE = Platform.isWin ? 192000 : 256000; // what each system's own M4A comes to
const sizedDown = (w, h, side) => Math.min(1, side / Math.max(w, h), (side * 9) / 16 / Math.min(w, h));

// What saving a video at this setting does, or null when its picture is left alone. `s`: start, end, crop, mute,
// squeeze (0 to 100, which is as it is), codec, side (longest side), target (bytes).
// Quality runs evenly, in steps you can see, from very small to just under what the file has now.
function mediaPlan(P, s) {
  if (!P?.w || !(s.squeeze < 100 || s.target)) return null;
  const codec = codecList.includes(s.codec) ? s.codec : codecList[0], need = CODECS[codec].bits, fps = P.fps || 30;
  const W = s.crop?.w || P.w, H = s.crop?.h || P.h, dur = Math.max(0.1, s.end - s.start), src = s.mute ? 0 : P.aRate || 0;
  const pixels = (side) => { const k = sizedDown(W, H, side); return W * k * H * k * fps; };
  let hi = pixels(s.side || Infinity) * 0.15 * need;
  if (P.vRate) hi = Math.min(hi, P.vRate * 0.95 * ((W * H) / (P.w * P.h))); // never bigger than it was
  hi = Math.max(60000, hi);
  const lo = Math.max(20000, Math.min(hi * 0.3, pixels(Math.min(960, s.side || 960)) * 0.02 * need));
  let bits, audio, short = false;
  if (s.target) {
    const room = (s.target * 8 * 0.985 - mp4Extra(dur, fps, src) * 8) / dur;
    audio = src ? soundWith(room, src) : 0;
    bits = Math.min(hi, room - audio);
    if (bits < 20000) { bits = 20000; short = true; } // can't be done
  } else {
    bits = lo * (hi / lo) ** (Math.max(0, s.squeeze) / 100);
    audio = src ? soundWith(bits, src) : 0;
  }
  // A picture with too few bits for its size looks better smaller.
  const side = s.side || AUTO_SIDES.find((x) => bits >= pixels(x) * 0.022 * need) || AUTO_SIDES.at(-1);
  const k = sizedDown(W, H, side);
  const out = [W, H].map((n) => Math.floor((n * k) / 2) * 2);
  if ((s.rot || 0) % 180) out.reverse();
  return { codec, bits, audio, hi, short, dur, fps, k, side: k < 1 ? side : null, w: out[0], h: out[1], q: clamp((Math.log(bits / lo) / Math.log(hi / lo)) * 100, 0, 100) };
}
const mp4Extra = (dur, fps, sound) => 3000 + dur * (fps * 10 + (sound ? 260 : 0)); // the file's own bookkeeping
const planBytes = (p, real = { used: 1, rest: 1 }) => (p.bits * real.used * p.dur) / 8 + ((p.audio * p.dur) / 8 + mp4Extra(p.dur, p.fps, p.audio)) * real.rest;
const planOps = (p) => (p ? { codec: p.codec, videoBits: Math.round(p.bits), audioBits: p.audio || undefined, maxSide: p.side || undefined } : {});

// About how big the file comes out. `real(bits)`, once measured: how much of what they're
// allowed the picture (`used`) and the sound (`rest`) really take.
function mediaEstimate(P, kind, ext, { s = state, own = F.own, real } = {}) {
  if (!P || !s || ext === 'gif') return null;
  const dur = Math.max(0, s.end - s.start), q = (s.squeeze ?? 100) / 100, aSrc = P.aRate || 0;
  if (['wav', 'aiff', 'caf'].includes(ext)) return (P.sampleRate || 44100) * Math.max(1, P.channels || 2) * 2 * dur + 4096;
  if (kind === 'audio' || ext === 'm4a') {
    const r = q < 0.999 ? sqAudio(q, aSrc) : own === 'm4a' && (s.vol ?? 1) >= 0.999 ? aSrc : M4A_RATE;
    return (r * dur) / 8 + 4096;
  }
  const p = mediaPlan(P, s);
  if (p && s.target && !p.short) return Math.min(s.target, planBytes({ ...p, bits: p.hi }, real?.(p.hi))); // Save tries until it fits
  if (p) return planBytes(p, real?.(p.bits));
  const area = P.w && P.h && s.crop ? (s.crop.w * s.crop.h) / (P.w * P.h) : 1;
  return (((P.vRate || 0) * area + (s.mute ? 0 : aSrc)) * dur) / 8 + 8192;
}

// "8", "8 mb", "700kb" → bytes. A bare number is in megabytes.
function sizeTyped(text) {
  const m = /^\s*([\d.,]+)\s*([kmg])?i?b?\s*$/i.exec(text);
  const n = m && parseFloat(m[1].replace(',', '.'));
  return n > 0 ? Math.round(n * { k: 1024, m: MB, g: MB * 1024 }[(m[2] || 'm').toLowerCase()]) : null;
}
// Finer than fmtSize, so a small nudge shows.
const fmtFine = (n) => (n < 1024 ? fmtSize(n) : n < MB ? `${(n / 1024).toFixed(n < 102400 ? 1 : 0)} KB` : `${(n / MB).toFixed(n < 10 * MB ? 2 : n < 1000 * MB ? 1 : 0)} MB`);

// A row of choices with a thumb that slides to the one picked. choices: [[value, words, title]]
function segRow(parent, label, choices, onPick) {
  const f = el('div', 'field'), seg = el('div', 'seg fill', '<span class="thumb"></span>');
  if (label) f.append(el('label', '', label));
  seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', label);
  f.append(seg); parent.append(f);
  let at = null;
  const place = () => { const b = [...seg.querySelectorAll('button')].find((x) => x.dataset.v === String(at)); if (b) Object.assign(seg.firstChild.style, { left: `${b.offsetLeft}px`, width: `${b.offsetWidth}px` }); };
  const fill = (list) => {
    seg.querySelectorAll('button').forEach((b) => b.remove());
    for (const [v, words, title] of list) {
      const b = el('button', '', words);
      b.dataset.v = v; b.setAttribute('role', 'radio'); if (title) b.title = title;
      b.addEventListener('click', () => { b.blur(); onPick(v); });
      seg.append(b);
    }
    set(at);
  };
  const set = (v) => { at = v; seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === String(v))); place(); };
  new ResizeObserver(place).observe(seg);
  fill(choices);
  return { el: f, set, fill };
}
// The types there are, as choices: Original first.
const typeChoices = () => [['', 'Original', 'Leaves the picture as it is'], ...codecList.map((c) => [c, CODECS[c].name, CODECS[c].note])];
// Asks once a window which types this computer can write (a PC has to try them).
let codecsAsked = null;
const askCodecs = () => (codecsAsked ??= scrawl.invoke('tweak:codecs').then((l) => {
  const plays = { hevc: 'hvc1.1.6.L120.B0', 'hevc-slow': 'hvc1.1.6.L120.B0', av1: 'av01.0.08M.08' }, v = document.createElement('video');
  // One that couldn't be shown here afterwards isn't offered.
  if (l?.length) codecList = l.filter((c) => CODECS[c] && (!Platform.isWin || !plays[c] || v.canPlayType(`video/mp4; codecs="${plays[c]}"`)));
}).catch(() => {}));

let hearMeasured = null; // the open card's
scrawl.on('tweak:measured', (m) => hearMeasured?.(m));

// The Compress card of one video or song. `compare` is the before-and-after on the video.
function squeezeCard(kind, compare) {
  let P = null, ext = '', chips = null, sides = null;
  const video = kind === 'video';
  const cc = compressCard({ typed: video ? (bytes) => aim(bytes) : null, estimate: async () => { P ??= await scrawl.invoke('tweak:probe'); return mediaEstimate(P, kind, ext, { real }); } });
  const g = cc.g, le = liveEdit();
  const types = video && segRow(g, 'Type', typeChoices(), (c) => commit(c ? { ...state, codec: c, squeeze: state.squeeze < 100 ? state.squeeze : 70 } : { ...state, codec: null, squeeze: 100, side: 0, target: null }));
  if (video) {
    g.insertBefore(types.el, g.children[1]);
    chips = el('div', 'row fill chips');
    for (const mb of CHIPS) { const b = button(`${mb} MB`, () => aim(state.target === mb * MB ? null : mb * MB), 'tbtn sm'); b.dataset.mb = mb; b.title = `Make it fit in ${mb} MB`; chips.append(b); }
    sides = segRow(g, 'Frame size', [[0, 'Auto', 'Smaller when there’s too little room for all of it']], (side) => commit({ ...state, side, ...(state.squeeze < 100 || !side ? {} : { squeeze: 70 }) }));
    g.append(chips, sides.el);
    g.insertBefore(chips, g.querySelector('.meter').nextSibling);
    g.append(g.querySelector('.note'));
  }
  const toM4A = button('Save as M4A instead', () => setFormat('m4a'), 'tbtn sm');
  g.append(toM4A);

  // A size you typed or picked. Null lets it go, staying at the quality it came to.
  function aim(bytes) {
    if (!bytes) { commit({ ...state, target: null }); return; }
    const q = mediaPlan(P, { ...state, target: bytes })?.q ?? 50;
    commit({ ...state, target: bytes, squeeze: Math.min(99.9, Math.round(q * 10) / 10) });
  }
  const picture = () => video && ext && !['gif', 'm4a', 'wav', 'aiff', 'caf'].includes(ext);
  const plan = () => (picture() ? mediaPlan(P, state) : null);

  // ---------- measuring: what the encoder really makes of this clip ----------
  // A few pieces of it at a few qualities, once you start compressing. Until they're in, and between them, it's
  // worked out; how far off that was at the ones measured puts the rest right.
  let measured = [], key = '', timer = 0, asked = new Map();
  function real(bits) {
    if (!measured.length) return undefined;
    const l = measured, i = l.findIndex((m) => m.asked >= bits);
    if (i <= 0) return i ? l.at(-1) : l[0];
    const a = l[i - 1], b = l[i], t = Math.log(bits / a.asked) / Math.log(b.asked / a.asked);
    return { used: a.used + (b.used - a.used) * t, rest: a.rest + (b.rest - a.rest) * t };
  }
  hearMeasured = (m) => {
    if (m.key !== key || !g.isConnected) return;
    const used = m.bits / m.at, p = asked.get(m.at), rest = p ? m.other / (((p.audio * p.dur) / 8 + mp4Extra(p.dur, p.fps, p.audio) - 3000) * 8 / p.dur) : 1; // pieces this short are a few percent off anyway: less than that isn't news
    measured = [...measured.filter((x) => x.key === key && x.asked !== m.at), { key, asked: m.at, used: Math.abs(used - 1) < 0.08 ? 1 : Math.min(1.5, used), rest: clamp(rest, 0.05, 1.5) }].sort((a, b) => a.asked - b.asked);
    tell();
  };
  function measure() {
    const p = plan();
    if (!p) return;
    const s = state, k = JSON.stringify([p.codec, s.crop, s.start, s.end, s.side, s.mute]);
    if (k === key) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!g.isConnected || !plan()) return;
      key = k;
      const slow = CODECS[p.codec].slow, at = (slow ? [30, 75] : [10, 40, 70, 99.9]).sort((a, b) => Math.abs(a - p.q) - Math.abs(b - p.q));
      const plans = at.map((q) => mediaPlan(P, { ...s, target: null, squeeze: q })), steps = plans.map((x) => ({ at: x.bits, ops: planOps(x) }));
      asked = new Map(plans.map((x) => [x.bits, x]));
      scrawl.invoke('tweak:measure', { key, base: { start: s.start, end: s.end, mute: s.mute, crop: s.crop ? [s.crop.x, s.crop.y, s.crop.w, s.crop.h] : null }, steps, fps: P.fps || 30, quick: slow });
    }, 450);
  }

  const tell = () => { const n = mediaEstimate(P, kind, ext, { real }); cc.put(n); compare?.show(plan(), P, n); };
  const sync = () => {
    const lossless = ['wav', 'aiff', 'caf'].includes(ext), pic = picture();
    toM4A.hidden = !lossless;
    if (video) for (const x of [types.el, sides.el, chips]) x.hidden = !pic;
    cc.canType(pic);
    if (lossless) { cc.hideSlider(); cc.note(`${ext.toUpperCase()} keeps every sample, so it can’t be made smaller.`); return; }
    const v = state.squeeze ?? 100, q = v / 100, p = plan();
    cc.slider({ label: 'Quality', min: 0, max: 100, step: 0.1, value: v, fmt: (x) => (x >= 100 ? 'As it is' : `${Math.min(99, Math.round(x))}%`),
      onInput: (x) => { le.input(video ? { ...state, squeeze: x, target: null, ...(x >= 100 ? { codec: null, side: 0 } : {}) } : { ...state, squeeze: x }); sync(); changed(); }, onChange: () => le.done() });
    if (!pic) { cc.note(q >= 0.999 ? 'Keeps the quality it has. Slide left to make it smaller.' : `Sound at ${sqAudio(q, 0) / 1000} kbps. ${q >= 0.5 ? 'Sounds the same to most ears.' : 'Fine for voices.'}`); return; }
    types.set(v < 100 ? (p?.codec || state.codec || codecList[0]) : '');
    sides.set(state.side || 0);
    const fits = CHIPS.filter((mb) => mb * MB < F.size * 0.9).slice(0, 3);
    for (const b of chips.children) { b.hidden = !fits.includes(+b.dataset.mb); b.textContent = `${fits.length < 3 ? 'Under ' : ''}${b.dataset.mb} MB`; b.classList.toggle('on', state.target === b.dataset.mb * MB); }
    chips.hidden = !fits.length;
    sides.el.hidden = sides.el.querySelectorAll('button').length < 2;
    if (!p) { cc.note(v >= 100 ? 'Slide left, pick a type, or type the size you need.' : ''); return; }
    const shown = `${p.w} × ${p.h}`;
    cc.note(p.short ? 'Too small for a clip this long. Trim it, mute it or allow more.' : `${p.k < 1 && !state.side ? `Shrunk to ${shown} so it stays clean` : shown}. ${CODECS[p.codec].note}`);
  };
  const soon = () => { if (P) { tell(); measure(); } else cc.soon(0); };
  Promise.all([scrawl.invoke('tweak:probe'), video && askCodecs()]).then(([got]) => {
    P = got;
    if (!g.isConnected || !state) return;
    if (video) {
      types.fill(typeChoices());
      const long = Math.max(P?.w || 0, ((P?.h || 0) * 16) / 9), can = SIDES.filter(([side]) => Math.max(P?.w || 0, P?.h || 0) > side * 1.05 && long > side);
      sides.fill([[0, 'Auto', 'Smaller when there’s too little room for all of it'], ...can]);
    }
    sync(); soon();
  });
  return { sync, soon, plan, onFormat: (e) => { ext = e; g.hidden = e === 'gif'; sync(); soon(); } };
}

// ============ before and after, on the video ============
// While the video is paused and being compressed, its own frame is shown twice in the same place: as it is on the
// left of a line, as it will be on the right. Drag the line. The magnifier looks closer, following the pointer.
function compareView(kind) {
  const wrap = $('wrap'), v = kind.v;
  const c = el('div', 'cmp', `<div class="lens"><div class="side was"><img alt=""></div><div class="side now"><img alt=""></div></div>
    <div class="split" role="slider" tabindex="0" aria-label="Before and after" aria-valuemin="0" aria-valuemax="100"><i>${icon('compare', 2.6)}</i></div>
    <span class="tag l">Before<b></b></span><span class="tag r">After<b></b></span><button class="closer" title="Look closer">1×</button>`);
  wrap.append(c);
  const [was, now] = c.querySelectorAll('img'), split = c.querySelector('.split'), lens = c.querySelector('.lens'), zoomer = c.querySelector('.closer');
  let cut = 50, zoom = 1, plan = null, P = null, shown = null, running = false, seen = false;
  const line = (x) => { cut = clamp(x, 0, 100); c.style.setProperty('--cut', `${cut}%`); split.setAttribute('aria-valuenow', Math.round(cut)); };
  line(50);
  const can = () => plan && v.paused && !v.seeking && v.readyState >= 2 && !kind.crop.isLive() && !document.body.classList.contains('saving');
  const frameAt = () => { const fps = P.fps || 30; return (clamp(Math.floor(v.currentTime * fps + 0.01), 0, Math.max(0, Math.floor((P.duration || v.duration) * fps) - 1)) + 0.5) / fps; };
  // The whole frame is shown even when it's cropped, so it gets the same bits for each pixel, at the same scale.
  const wanted = () => {
    const s = state, area = s.crop ? (s.crop.w * s.crop.h) / (P.w * P.h) : 1, k = plan.k;
    const ops = { codec: plan.codec, videoBits: Math.round(plan.bits / area), maxSide: k < 1 ? Math.max(Math.max(P.w, P.h) * k, (Math.min(P.w, P.h) * k * 16) / 9) : undefined };
    return { ops, at: frameAt(), fps: P.fps || 30, short: !!CODECS[plan.codec].slow };
  };
  const hide = () => { c.classList.remove('on'); };
  function place() {
    const s = state;
    if (!s) return;
    const w = parseFloat(v.style.width) || 0, h = parseFloat(v.style.height) || 0, turned = s.rot % 180;
    Object.assign(c.style, { width: `${turned ? h : w}px`, height: `${turned ? w : h}px` });
    const r = s.crop, clip = r ? `inset(${(r.y / kind.H) * 100}% ${(1 - (r.x + r.w) / kind.W) * 100}% ${(1 - (r.y + r.h) / kind.H) * 100}% ${(r.x / kind.W) * 100}%)` : '';
    for (const i of [was, now]) Object.assign(i.style, { width: `${w}px`, height: `${h}px`, clipPath: clip, transform: `translate(-50%, -50%) scale(${s.fh ? -1 : 1}, ${s.fv ? -1 : 1}) rotate(${s.rot}deg)` });
  }
  async function put(img, bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' })), old = img.src;
    const next = new Image(); next.src = url;
    await next.decode().catch(() => {}); // ready before it's swapped in, so nothing flashes
    img.src = url;
    if (old.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(old), 1000);
  }
  // One at a time: the newest setting goes next, so the picture keeps up as you drag.
  async function refresh() {
    if (!can()) { hide(); return; }
    place();
    const w = wanted(), key = JSON.stringify(w);
    if (shown && shown.at !== w.at) hide(); // another moment: the video itself shows until its frame is ready
    if (shown?.key === key) { c.classList.add('on'); c.classList.remove('busy'); return; }
    c.classList.add('busy');
    if (shown?.at === w.at) c.classList.add('on');
    if (running) return;
    running = true;
    const r = await scrawl.invoke('tweak:sample', { ...w, before: shown?.at !== w.at });
    running = false;
    if (!c.isConnected) return;
    if (r?.after && (r.before || shown?.at === w.at)) {
      await Promise.all([put(now, r.after), r.before && put(was, r.before)]);
      shown = { key, at: w.at };
      if (can() && frameAt() === w.at) {
        c.classList.add('on');
        if (!seen) { seen = true; c.classList.add('hello'); setTimeout(() => c.classList.remove('hello'), 1100); }
      }
    } else if (r?.error) { c.classList.remove('busy'); return; } // nothing to show; asked again when something changes
    refresh();
  }
  for (const e of ['pause', 'seeked', 'loadeddata']) v.addEventListener(e, refresh);
  for (const e of ['play', 'seeking']) v.addEventListener(e, hide);

  c.addEventListener('pointerdown', (e) => {
    if (e.target === zoomer || e.button) return;
    e.preventDefault();
    const to = (ev) => { const b = c.getBoundingClientRect(); line(((ev.clientX - b.left) / b.width) * 100); };
    c.classList.add('held');
    to(e);
    trackDrag(c, e, to, () => c.classList.remove('held'));
  });
  split.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: -2, ArrowRight: 2 }[e.key];
    if (by) { e.preventDefault(); e.stopPropagation(); line(cut + by); }
  });
  c.addEventListener('pointermove', (e) => {
    if (zoom === 1 || c.classList.contains('held')) return;
    const b = c.getBoundingClientRect();
    lens.style.transformOrigin = `${((e.clientX - b.left) / b.width) * 100}% ${((e.clientY - b.top) / b.height) * 100}%`;
  });
  zoomer.addEventListener('click', () => { zoomer.blur(); zoom = zoom === 4 ? 1 : zoom * 2; zoomer.textContent = `${zoom}×`; c.style.setProperty('--zoom', zoom); });
  return {
    place, refresh,
    show(p, probe, bytes) {
      plan = p; P = probe;
      c.querySelector('.l b').textContent = F?.size ? fmtFine(F.size) : '';
      c.querySelector('.r b').textContent = bytes ? fmtFine(bytes) : '';
      refresh();
    },
  };
}
