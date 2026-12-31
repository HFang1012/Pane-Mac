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
// While a video is being compressed it's shown twice: as it is, and as it will be. One over the other with a line to
// drag, or side by side. Paused, that's the frame you're on. Playing, it's the whole clip: Pane makes the compressed
// one a piece at a time, a little ahead, and plays each in step with the video. The magnifier follows the pointer.
let PIECE = 10; // seconds: a file has a key frame this often, so a piece looks like that part of it will
const PIECES_MOST = 300 * MB; // kept in memory; the ones furthest from the playhead go first
let lastCompare = null; // the video before this one's, to clear away
scrawl.on('tweak:piecing', (m) => lastCompare?.piecing(m));
function compareView(kind) {
  lastCompare?.bye();
  const wrap = $('wrap'), v = kind.v, GAP = 12;
  const side = (k) => `<div class="side ${k}"><div class="lens"><img alt=""><canvas></canvas></div></div>`;
  const c = el('div', 'cmp', `${side('was')}${side('now')}
    <div class="split" role="slider" tabindex="0" aria-label="Before and after" aria-valuemin="0" aria-valuemax="100"><i>${icon('compare', 2.6)}</i></div>
    <span class="tag l">Before<b></b></span><span class="tag r">After<b></b></span><button class="closer" title="Look closer">1×</button>`);
  const bar = el('div', 'cmpbar'), making = el('div', 'making', '<span></span><i></i>');
  wrap.append(c, bar, making);
  const [was, now] = c.querySelectorAll('img'), [wasC, nowC] = c.querySelectorAll('canvas'), split = c.querySelector('.split'), zoomer = c.querySelector('.closer');
  let cut = 50, zoom = 1, plan = null, P = null, shown = null, running = false, seen = false;
  let mode = localStorage.getItem('compare') === 'two' ? 'two' : 'line'; // or 'off'
  const modes = segRow(bar, '', [['line', 'Slider', 'Drag a line between before and after'], ['two', 'Side by side', 'Before and after next to each other'], ['off', 'Off', 'Just the video']], setMode);
  bar.querySelector('.seg').setAttribute('aria-label', 'How to compare');
  modes.set(mode);

  const line = (x) => { cut = clamp(x, 0, 100); c.style.setProperty('--cut', `${cut}%`); split.setAttribute('aria-valuenow', Math.round(cut)); };
  line(50);
  const wants = () => !!plan && mode !== 'off' && !kind.crop.isLive();
  const two = () => mode === 'two' && wants();
  const can = () => wants() && v.paused && !holding && !v.seeking && v.readyState >= 2 && !document.body.classList.contains('saving');
  const fps = () => P.fps || 30;
  const frameAt = () => (clamp(Math.floor(v.currentTime * fps() + 0.01), 0, Math.max(0, Math.floor((P.duration || v.duration) * fps()) - 1)) + 0.5) / fps();
  // The whole frame is made even when it's cropped, so it gets the same bits for each pixel, at the same scale.
  const opsNow = () => {
    const s = state, area = s.crop ? (s.crop.w * s.crop.h) / (P.w * P.h) : 1, k = plan.k;
    return { codec: plan.codec, videoBits: Math.round(plan.bits / area), maxSide: k < 1 ? Math.max(Math.max(P.w, P.h) * k, (Math.min(P.w, P.h) * k * 16) / 9) : undefined };
  };
  const slow = () => !!CODECS[plan.codec].slow;
  const wanted = () => ({ ops: opsNow(), at: frameAt(), fps: fps(), short: slow() });
  // Nothing to compare at this moment yet. Over the video, that's what shows; side by side, the left is drawn from it.
  function away() {
    lived = false;
    if (!two()) { c.classList.remove('on', 'live', 'stale'); return; }
    draw(wasC, v);
    c.classList.add('on', 'live', 'stale');
  }
  function place() {
    const s = state;
    if (!s) return;
    const w = parseFloat(v.style.width) || 0, h = parseFloat(v.style.height) || 0, turned = s.rot % 180, both = two(), r = s.crop;
    wrap.classList.toggle('two', both); c.classList.toggle('two', both);
    const kx = w / kind.W, ky = h / kind.H, cw = both && r ? r.w * kx : w, ch = both && r ? r.h * ky : h; // what each shows
    const bw = Math.round(turned ? ch : cw), bh = Math.round(turned ? cw : ch);
    Object.assign(c.style, { width: `${both ? bw * 2 + GAP : bw}px`, height: `${bh}px` });
    const clip = r ? `inset(${(r.y / kind.H) * 100}% ${(1 - (r.x + r.w) / kind.W) * 100}% ${(1 - (r.y + r.h) / kind.H) * 100}% ${(r.x / kind.W) * 100}%)` : '';
    const off = both && r ? ` translate(${w / 2 - (r.x + r.w / 2) * kx}px, ${h / 2 - (r.y + r.h / 2) * ky}px)` : '';
    for (const i of [was, now, wasC, nowC]) Object.assign(i.style, { width: `${w}px`, height: `${h}px`, clipPath: clip, transform: `translate(-50%, -50%) scale(${s.fh ? -1 : 1}, ${s.fv ? -1 : 1}) rotate(${s.rot}deg)${off}` });
  }
  async function put(img, bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' })), old = img.src;
    const next = new Image(); next.src = url;
    await next.decode().catch(() => {}); // ready before it's swapped in, so nothing flashes
    img.src = url;
    if (old.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(old), 1000);
  }
  // ---------- paused: this frame ----------
  // One at a time: the newest setting goes next, so the picture keeps up as you drag.
  async function refresh() {
    if (active() && wants()) return;
    if (!can()) { if (!wants()) c.classList.remove('on', 'live', 'stale'); else if (!two()) away(); return; }
    place();
    const w = wanted(), key = JSON.stringify(w), done = () => { c.classList.add('on'); c.classList.remove('busy', 'live', 'stale'); lived = false; warm(); };
    if (shown?.at !== w.at && !lived) away(); // another moment: the video itself shows until its frame is ready
    if (shown?.key === key) { done(); return; }
    c.classList.add('busy');
    if (shown?.at === w.at) { c.classList.add('on'); if (!lived) c.classList.remove('live', 'stale'); }
    if (running) return;
    running = true;
    const r = await scrawl.invoke('tweak:sample', { ...w, before: shown?.at !== w.at });
    running = false;
    if (!c.isConnected) return;
    if (r?.after && (r.before || shown?.at === w.at)) {
      await Promise.all([put(now, r.after), r.before && put(was, r.before)]);
      shown = { key, at: w.at };
      if (can() && frameAt() === w.at) {
        c.classList.add('on'); c.classList.remove('live', 'stale'); lived = false;
        if (!seen) { seen = true; c.classList.add('hello'); setTimeout(() => c.classList.remove('hello'), 1100); }
      }
    } else if (r?.error) { c.classList.remove('busy'); return; } // nothing to show; asked again when something changes
    refresh();
  }

  // ---------- playing: the whole clip ----------
  let holding = false; // you pressed play, or it caught up: waiting for a piece
  let lived = false; // stopped on a frame both were playing
  let job = null, broken = null, ticking = false, seating = null, cur = null, spare = null, soonTimer = 0, warmTimer = 0; // cur, spare: players
  const pieces = new Map(); // id -> { id, start, end, url, size }
  const players = [0, 1].map(() => Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' }));
  const active = () => holding || !v.paused;
  const on = (x, what) => new Promise((r) => { const end = () => { clearTimeout(t); x.removeEventListener(what, end); r(); }, t = setTimeout(end, 4000); x.addEventListener(what, end); });

  // The clip in pieces, each starting on a frame.
  function cutUp() {
    const { start, end } = state, len = slow() ? PIECE / 2 : PIECE, n = Math.max(1, Math.round((end - start) / len)), f = fps(), ops = opsNow();
    const snap = (t) => Math.max(0, Math.round(t * f) / f), from = (i) => snap(start + i * len);
    return Array.from({ length: n }, (_, i) => { const a = from(i), b = i === n - 1 ? end : from(i + 1); return { id: JSON.stringify([ops, a, b]), ops, start: a, end: b }; });
  }
  const indexAt = (l, t) => Math.max(0, l.findLastIndex((p) => p.start <= t + 0.002));
  const covers = (p, t) => p && t >= p.start - 0.05 && t < p.end + 0.002;
  // Makes the piece you're in, then the next two, then the first again for when it comes round.
  async function pump() {
    if (!c.isConnected || !wants() || broken === opsKey()) return;
    const l = cutUp(), i = indexAt(l, v.currentTime), ahead = (active() ? [l[i], l[i + 1], l[i + 2], i >= l.length - 3 && l[0]] : [l[i]]).filter(Boolean);
    const next = ahead.find((p) => !pieces.has(p.id));
    if (!next || (job && (job.id === next.id || (ahead.some((p) => p.id === job.id) && pieces.has(l[i].id))))) return;
    const mine = (job = next);
    tellMaking(0);
    const r = await scrawl.invoke('tweak:piece', { ...next, end: next.end + (next === l.at(-1) ? 0 : 4 / fps()) });
    if (job !== mine) return; // another took its place
    job = null;
    if (!c.isConnected) return;
    if (r?.bytes) {
      pieces.set(next.id, { ...next, url: URL.createObjectURL(new Blob([r.bytes], { type: 'video/mp4' })), size: r.bytes.length });
      tidy();
    } else if (r?.error) {
      broken = opsKey();
      if (holding) { letGo(); sorry(); v.play().catch(() => {}); }
      return;
    }
    pump();
  }
  const sorry = () => toast('Couldn’t play it compressed. Here’s the video as it is.', null, true);
  const opsKey = () => JSON.stringify(opsNow());
  const pumpSoon = () => { clearTimeout(soonTimer); soonTimer = setTimeout(pump, 250); };
  // Paused a moment: the piece under the playhead is made ready, so play starts at once. Not with the slow type.
  const warm = () => { clearTimeout(warmTimer); warmTimer = setTimeout(() => { if (can() && !slow()) pump(); }, 700); };
  function tidy() {
    const using = new Set(players.map((x) => x.piece?.id)), far = (p) => Math.abs((p.start + p.end) / 2 - v.currentTime);
    let sum = [...pieces.values()].reduce((n, p) => n + p.size, 0);
    for (const p of [...pieces.values()].sort((a, b) => far(b) - far(a))) {
      if (sum <= PIECES_MOST) break;
      if (using.has(p.id) || covers(p, v.currentTime)) continue;
      sum -= p.size; URL.revokeObjectURL(p.url); pieces.delete(p.id);
    }
  }
  function tellMaking(p) { making.style.setProperty('--p', p); }

  // Where a moment of the video is in the piece a player has. What Windows makes begins a frame or so in, and a video
  // that does opens there: `lead` is that much.
  const inPiece = (x, t) => Math.max(0, t - x.piece.start) + x.lead;
  const ahead = () => 2 / fps();
  const seatAt = (x, t) => Math.min(inPiece(x, t + ahead()), Math.max(0, (x.duration || 0) - 0.01));
  // Puts a piece in the player that isn't showing, stopped at that moment.
  async function seat(piece, t) {
    const x = players.find((p) => p !== cur), mine = (seating = { piece });
    spare = null;
    x.pause(); x.playbackRate = 1;
    if (x.piece?.id !== piece.id) { x.piece = piece; const up = on(x, 'loadeddata'); x.src = piece.url; await up; x.lead = x.currentTime < 0.5 ? x.currentTime : 0; }
    x.at = null;
    const to = seatAt(x, t);
    if (Math.abs(x.currentTime - to) > 0.001) { const s = on(x, 'seeked'); x.currentTime = to; await s; }
    if (seating !== mine) return;
    seating = null;
    spare = x;
  }
  function swap() { cur?.pause(); cur = spare; spare = null; drift = 0; if (!v.paused) cur.play().catch(() => {}); }
  function hold() {
    holding = true;
    lived = false;
    making.firstChild.textContent = slow() ? `Getting ready. ${CODECS[plan.codec].name} is slow to make` : 'Getting the next part ready';
    making.classList.add('on');
    v.pause(); cur?.pause();
    $('play').innerHTML = icon('pause');
    pump(); run();
  }
  function letGo() { holding = false; making.classList.remove('on'); $('play').innerHTML = icon(v.paused ? 'play' : 'pause'); }
  function run() { if (!ticking) { ticking = true; requestAnimationFrame(tick); } }
  function tick() {
    ticking = false;
    if (!c.isConnected || !active()) return;
    if (!wants() || broken === opsKey()) { cur?.pause(); c.classList.remove('on', 'live', 'stale', 'busy'); if (holding) { letGo(); v.play().catch(() => {}); } return; }
    run();
    if (v.seeking || v.readyState < 2) { cur?.pause(); return; }
    const t = v.currentTime, l = cutUp(), i = indexAt(l, t), exact = pieces.get(l[i].id);
    if (holding) {
      if (!exact) { pump(); return; }
      const ready = [spare, cur].find((x) => x?.piece?.id === exact.id && !x.seeking && Math.abs(x.currentTime - seatAt(x, t)) < 0.02);
      if (!ready) { if (!seating) seat(exact, t); return; }
      if (ready === spare) swap();
      letGo();
      v.play().catch(() => {});
      cur.play().catch(() => {});
      return;
    }
    // Into the next piece, round to the start, or a new setting: over to the player that has it ready.
    if (exact && cur?.piece?.id !== exact.id && spare?.piece?.id === exact.id && Math.abs(spare.currentTime - inPiece(spare, t)) < 0.3) { swap(); }
    if (!covers(cur?.piece, t)) { hold(); return; }
    if (cur.piece.id !== exact?.id) {
      c.classList.add('busy'); pump();
      if (exact && !seating) seat(exact, t + 0.12);
    } else {
      c.classList.remove('busy');
      const after = l[i + 1] || (l.length > 1 && l[0]), left = l[i].end - t, got = after && pieces.get(after.id);
      if (got && left < 3 && !seating && spare?.piece?.id !== got.id) seat(got, i + 1 < l.length ? got.start : state.start);
      else if (!got) pump();
    }
    keepUp(t);
  }
  // The copy runs two frames ahead, and its last few frames are kept with their times. So whenever the video shows a
  // frame, the very same one is there to go beside it. (The players' clocks aren't enough: a frame can come up late.)
  const recent = Array.from({ length: 8 }, () => ({ t: -1, canvas: document.createElement('canvas') }));
  let last = 0, gap = 0, drift = 0; // the last frame of the video; how far off its pair was; how far off the copy runs
  function frames(x, each) { const go = (_now, m) => { if (!c.isConnected) return; each(m.mediaTime); x.requestVideoFrameCallback(go); }; x.requestVideoFrameCallback(go); }
  for (const x of players) frames(x, (at) => {
    if (!x.piece || x !== cur) return;
    x.at = x.piece.start + at - x.lead;
    const spot = recent.shift(); // the oldest
    spot.t = x.at; draw(spot.canvas, x); recent.push(spot);
  });
  frames(v, (at) => {
    last = at;
    if (v.paused || holding || !wants() || !covers(cur?.piece, at)) return;
    const pair = recent.reduce((a, b) => (Math.abs(b.t - at) <= Math.abs(a.t - at) ? b : a));
    if (pair.t < 0) return;
    gap = pair.t - at;
    draw(wasC, v); draw(nowC, pair.canvas);
    place();
    c.classList.add('on', 'live', 'playing'); c.classList.remove('stale');
  });
  // A little faster or slower when it's off its two frames ahead, a jump when it's far.
  function keepUp(t) {
    const x = cur, far = x.currentTime - inPiece(x, t + ahead());
    if (x.seeking) return;
    if (Math.abs(far) > 0.25 && !x.ended) { x.currentTime = seatAt(x, t); drift = 0; return; }
    drift += ((x.at != null && x.at >= x.piece.start && Math.abs(x.at - last) < 0.5 ? x.at - last - ahead() : far) - drift) * 0.15;
    const rate = v.playbackRate * (Math.abs(drift) < 0.4 / fps() ? 1 : clamp(1 - drift * 1.5, 0.8, 1.2));
    if (Math.abs(x.playbackRate - rate) > 0.01 || (rate === v.playbackRate && x.playbackRate !== rate)) x.playbackRate = rate;
    if (x.paused && !x.ended) x.play().catch(() => {});
  }
  // No more dots than the screen shows.
  function draw(canvas, from) {
    const fw = from.videoWidth || from.width, fh = from.videoHeight || from.height;
    if (!fw || !fh) return;
    const w = Math.min(fw, Math.ceil((parseFloat(v.style.width) || 1) * devicePixelRatio * zoom)), h = Math.max(1, Math.round((w * fh) / fw));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    canvas.getContext('2d', { alpha: false }).drawImage(from, 0, 0, w, h);
  }
  function setMode(m) {
    if (m === mode) return;
    mode = m; modes.set(m);
    if (m !== 'off') localStorage.setItem('compare', m);
    if (!wants()) { cur?.pause(); c.classList.remove('on', 'live', 'stale', 'busy'); if (holding) { letGo(); v.play().catch(() => {}); } }
    kind.layout();
    if (active()) { if (wants()) run(); } else refresh();
  }

  for (const e of ['pause', 'seeked', 'loadeddata']) v.addEventListener(e, () => {
    if (e === 'pause' && !holding) { cur?.pause(); c.classList.remove('playing'); lived = c.classList.contains('live') && !c.classList.contains('stale') && !v.seeking; }
    refresh();
  });
  v.addEventListener('play', () => { if (wants()) run(); else c.classList.remove('on', 'live', 'stale'); });
  v.addEventListener('seeking', () => { if (!active()) away(); });

  c.addEventListener('pointerdown', (e) => {
    if (e.target === zoomer || e.button || two()) return;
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
    const b = c.getBoundingClientRect(), w = two() ? (b.width - GAP) / 2 : b.width, x = e.clientX - b.left; // the same spot in both
    c.style.setProperty('--ox', `${clamp(((x > w ? x - w - GAP : x) / w) * 100, 0, 100)}%`);
    c.style.setProperty('--oy', `${((e.clientY - b.top) / b.height) * 100}%`);
  });
  zoomer.addEventListener('click', () => { zoomer.blur(); zoom = zoom === 4 ? 1 : zoom * 2; zoomer.textContent = `${zoom}×`; c.style.setProperty('--zoom', zoom); });
  return (lastCompare = {
    GAP, place, refresh, two,
    held: () => holding,
    play: () => { if (!wants()) v.play().catch(() => {}); else if (broken === opsKey()) { sorry(); v.play().catch(() => {}); } else hold(); },
    stop: () => { if (!holding) return false; letGo(); refresh(); return true; }, // pressed again before it began
    piecing: (m) => { if (m.id === job?.id) tellMaking(m.v); },
    playing: () => (cur && !cur.paused && !v.paused ? { off: gap, lead: cur.lead, piece: cur.piece.start, made: pieces.size } : null),
    // What it's doing, for the tests to say when it's stuck.
    doing: () => ({ holding, mode, paused: v.paused, t: v.currentTime, ready: v.readyState, seeking: v.seeking, end: v.duration, making: !!job, broken: !!broken, seating: !!seating, at: [cur, spare].map((x) => players.indexOf(x)), pieces: [...pieces.values()].map((p) => [p.start, p.end, p.size]),
      players: players.map((x) => ({ piece: x.piece?.start, lead: x.lead, t: x.currentTime, length: x.duration, ready: x.readyState, paused: x.paused, seeking: x.seeking, error: x.error?.message })) }),
    bye() {
      for (const x of players) { x.pause(); x.removeAttribute('src'); x.load(); }
      for (const p of pieces.values()) URL.revokeObjectURL(p.url);
      pieces.clear(); clearTimeout(soonTimer); clearTimeout(warmTimer);
      if (job) { job = null; scrawl.invoke('tweak:piece', null); }
    },
    show(p, probe, bytes) {
      const had = two();
      plan = p; P = probe;
      bar.classList.toggle('on', !!p);
      c.querySelector('.l b').textContent = F?.size ? fmtFine(F.size) : '';
      c.querySelector('.r b').textContent = bytes ? fmtFine(bytes) : '';
      if (had !== two()) kind.layout();
      if (active()) { if (wants()) pumpSoon(); run(); } else refresh();
    },
  });
}
