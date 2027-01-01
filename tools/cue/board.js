// The board's window: pads, what's playing, and the mixer. main.js says what's so (cue:state) and this draws it.
const $ = (id) => document.getElementById(id);
const el = (tag, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const setText = (e, t) => { if (e.textContent !== t) e.textContent = t; };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const long = (s) => (!s ? '' : s < 9.95 ? `${s.toFixed(1)}s` : clock(s));
const ICON = {
  play: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.8v8.4L10 6z"/></svg>',
  pause: '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9" rx="1.2"/><rect x="7" y="1.5" width="3" height="9" rx="1.2"/></svg>',
  mic: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>',
  micOff: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9V6a3 3 0 0 1 6 0v5M5.5 11.5a6.5 6.5 0 0 0 10 5.5M18.5 11.5v.5M12 18v3M4 4l16 16"/></svg>',
  pads: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/></svg>',
  phones: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v-2a8 8 0 0 1 16 0v2"/><rect x="3.5" y="14" width="4.5" height="6.5" rx="2"/><rect x="16" y="14" width="4.5" height="6.5" rx="2"/></svg>',
  app: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="5"/></svg>',
  plus: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>',
  tick: '<svg class="i tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  dots: '<svg viewBox="0 0 14 4" aria-hidden="true"><circle cx="2" cy="2" r="1.6"/><circle cx="7" cy="2" r="1.6"/><circle cx="12" cy="2" r="1.6"/></svg>',
};
let V = null; // what main.js last said
let at = {}; // seconds in, by voice, as the ticks have it

// ---------- the pads ----------
const pads = new Map(); // id -> its element
const grid = el('div', 'grid'), adder = el('button', 'add', `${ICON.plus}<span>Add sounds</span>`);
adder.addEventListener('click', () => scrawl.send('cue:choose'));
grid.append(adder);
$('pads').append(grid);
let empty = null, renaming = null;
// Dragged by its dots at any time, or by any part of it while they're being arranged.
const sorter = cueSort({
  home: grid, scroller: $('pads'), cells: () => [...grid.children].filter((c) => c.classList.contains('pad') && !c.classList.contains('gone')), idOf: (p) => p.dataset.id,
  moved: () => { V.sounds = sorter.keep(V.sounds); drawPads(); },
  dropped: (ids) => { const at = new Map(ids.map((id, i) => [id, i])); V.sounds.sort((a, b) => at.get(a.id) - at.get(b.id)); drawPads(); scrawl.send('cue:order', ids); },
});
let arranging = false;
function arrange(on) {
  arranging = on;
  closePop();
  document.body.classList.toggle('arranging', on);
  draw();
}
$('arranged').addEventListener('click', () => arrange(false));
function padFor(s, k) {
  const p = el('div', 'pad new', `<div class="fill"><i></i></div><button class="hit"></button><div class="top"><span class="num"></span><span class="own"></span><span class="len"></span></div><div class="name"></div><button class="dots" aria-label="More">${ICON.dots}</button>`);
  p.style.setProperty('--k', Math.min(k, 9));
  p.dataset.id = s.id;
  p.addEventListener('animationend', (e) => { if (e.animationName === 'padin') p.classList.remove('new'); });
  const hit = p.querySelector('.hit');
  // It sounds as the pad goes down, not when it's let go.
  hit.addEventListener('pointerdown', (e) => { if (arranging) { sorter.start(e, p); return; } if (e.button === 0 && !e.ctrlKey) { p.classList.add('down'); scrawl.send('cue:play', s.id); } });
  for (const up of ['pointerup', 'pointerleave', 'pointercancel']) hit.addEventListener(up, () => p.classList.remove('down'));
  hit.addEventListener('click', (e) => { if (e.detail === 0 && !arranging) hitPad(s.id); }); // from the keyboard
  hit.addEventListener('keydown', (e) => { const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[e.key]; if (arranging && by) { e.preventDefault(); sorter.nudge(p, by); hit.focus(); } });
  p.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!arranging) padMenu(s.id, p); });
  p.querySelector('.dots').addEventListener('pointerdown', (e) => sorter.start(e, p));
  p.querySelector('.dots').addEventListener('click', () => padMenu(s.id, p));
  return p;
}
function hitPad(id) {
  const p = pads.get(id);
  scrawl.send('cue:play', id);
  p?.classList.add('down');
  setTimeout(() => p?.classList.remove('down'), 110);
}
function drawPads() {
  const here = new Set(V.sounds.map((s) => s.id));
  for (const [id, p] of pads) if (!here.has(id)) { pads.delete(id); p.classList.add('gone'); setTimeout(() => p.remove(), 170); }
  V.sounds.forEach((s, i) => {
    let p = pads.get(s.id);
    if (!p) { p = padFor(s, pads.size ? 0 : i); pads.set(s.id, p); }
    const before = [...grid.children].filter((c) => !c.classList.contains('gone'))[i];
    if (before !== p) grid.insertBefore(p, before || adder);
    const num = p.querySelector('.num');
    setText(num, i < 9 ? String(i + 1) : '');
    num.hidden = i > 8;
    const own = p.querySelector('.own');
    setText(own, s.keys?.text || '');
    own.hidden = !s.keys;
    own.classList.toggle('lost', !!s.keys?.lost);
    setText(p.querySelector('.len'), s.keys?.text.length > 6 ? '' : long(s.length)); // there's no room for both
    setText(p.querySelector('.name'), s.name);
    p.querySelector('.hit').setAttribute('aria-label', `Play ${s.name}`);
    p.classList.toggle('missing', s.missing);
    p.classList.toggle('playing', V.playing.some((v) => v.id === s.id));
  });
  grid.hidden = !V.sounds.length;
  if (!V.sounds.length && !empty) {
    empty = el('div', 'empty', '<b>No sounds yet</b><p>Drop sound files here, or pick some. Cue keeps its own copies.</p><button class="pillet">Add sounds</button><button class="bring"></button>');
    empty.querySelector('.pillet').addEventListener('click', () => scrawl.send('cue:choose'));
    empty.querySelector('.bring').addEventListener('click', () => scrawl.send('cue:bring'));
    $('pads').append(empty);
  }
  if (V.sounds.length && empty) { empty.remove(); empty = null; }
  if (empty) {
    const b = empty.querySelector('.bring');
    b.hidden = !V.others;
    setText(b, `Copy ${V.others} from Micro Sound Board`);
  }
  edges();
}
const edges = () => {
  const p = $('pads'), s = document.querySelector('.they .strips');
  p.classList.toggle('more-below', p.scrollHeight - p.scrollTop - p.clientHeight > 12);
  s.classList.toggle('more-right', s.scrollWidth - s.scrollLeft - s.clientWidth > 8);
};
$('pads').addEventListener('scroll', edges, { passive: true });
document.querySelector('.they .strips').addEventListener('scroll', edges, { passive: true });

function rename(id) {
  const p = pads.get(id), s = V.sounds.find((x) => x.id === id);
  if (!p || !s) return;
  renaming?.();
  const input = el('input');
  input.value = s.name;
  input.maxLength = 80;
  input.setAttribute('aria-label', 'Name');
  const done = (keep) => {
    if (renaming !== stop) return;
    renaming = null;
    if (keep) scrawl.send('cue:rename', id, input.value);
    input.remove();
  };
  const stop = () => done(true);
  renaming = stop;
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
  input.addEventListener('blur', stop);
  p.append(input);
  input.focus();
  input.select();
}

// ---------- the display ----------
const ANYWHERE = Platform.isWin ? 'Alt+Shift+1 to 9' : '⌃⌥1 to 9';
const top1 = () => V.playing[V.playing.length - 1];
let dragging = null; // seconds, while the position is being dragged
function drawDisplay() {
  const v = top1(), name = (id) => V.sounds.find((s) => s.id === id)?.name || '';
  $('lcd').classList.toggle('on', !!v && !arranging);
  $('arranged').hidden = !arranging;
  setText($('hint'), arranging ? 'Drag your sounds into place.' : !V.on ? 'Cue is off.' : V.problem ? V.problem : !V.sounds.length ? 'Your sounds play here, and in your call.'
    : V.oldBoard && V.choices.anywhere ? `Press 1 to 9. Micro Sound Board is open, so ${ANYWHERE} play there.`
      : V.choices.anywhere ? `Press 1 to 9. In any other app, ${ANYWHERE}.` : 'Press 1 to 9, or click a pad.');
  if (!v) return;
  setText($('lcd').querySelector('.title span'), name(v.id));
  const p = $('pause');
  if (p.dataset.is !== String(v.paused)) { p.dataset.is = v.paused; p.innerHTML = v.paused ? ICON.play : ICON.pause; p.setAttribute('aria-label', v.paused ? 'Play' : 'Pause'); }
  $('more').hidden = V.playing.length < 2;
  setText($('more'), `+${V.playing.length - 1}`);
  $('more').setAttribute('aria-label', `${V.playing.length - 1} more playing`);
  drawAt();
}
function drawAt() {
  if (!V) return;
  const v = top1();
  if (v) {
    const now = dragging ?? at[v.v] ?? v.at;
    $('seek').style.setProperty('--at', v.length ? Math.min(1, now / v.length) : 0);
    $('seek').setAttribute('aria-valuetext', clock(now));
    setText($('time'), `${clock(now)} / ${clock(v.length)}`);
  }
  // A pad fills as its latest press plays.
  for (const [id, p] of pads) {
    const mine = V.playing.findLast((x) => x.id === id);
    p.querySelector('.fill i').style.setProperty('--at', mine?.length ? Math.min(1, (at[mine.v] ?? mine.at) / mine.length) : 0);
  }
}
$('pause').addEventListener('click', () => { const v = top1(); if (v) scrawl.send('cue:pause', v.v, !v.paused); });
$('stop').addEventListener('click', () => { const v = top1(); if (v) scrawl.send('cue:stop', v.v); });
$('seek').addEventListener('pointerdown', (e) => {
  const v = top1(), r = $('seek').getBoundingClientRect();
  if (!v || e.button !== 0) return;
  $('seek').setPointerCapture(e.pointerId);
  const to = (x) => { dragging = Math.max(0, Math.min(1, (x.clientX - r.left) / r.width)) * v.length; drawAt(); };
  const end = () => { $('seek').removeEventListener('pointermove', to); scrawl.send('cue:seek', v.v, dragging); at[v.v] = dragging; dragging = null; };
  to(e);
  $('seek').addEventListener('pointermove', to);
  $('seek').addEventListener('lostpointercapture', end, { once: true });
});
$('seek').addEventListener('keydown', (e) => {
  const v = top1(), by = { ArrowLeft: -5, ArrowRight: 5 }[e.key];
  if (v && by) { e.preventDefault(); scrawl.send('cue:seek', v.v, Math.max(0, Math.min(v.length, (at[v.v] ?? v.at) + by))); }
});
$('more').addEventListener('click', () => openPop($('more'), 'playing', (box) => {
  box.append(el('h3', '', 'Playing'));
  const list = el('div', 'list');
  for (const v of [...V.playing].reverse()) {
    const row = el('div', 'item', '<span></span>'), stop = el('button', 'cut', '<svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true"><rect x="1" y="1" width="10" height="10" rx="2" fill="currentColor"/></svg>');
    row.firstChild.textContent = V.sounds.find((s) => s.id === v.id)?.name || '';
    stop.setAttribute('aria-label', 'Stop this one');
    stop.addEventListener('click', () => scrawl.send('cue:stop', v.v));
    row.append(stop);
    list.append(row);
  }
  const all = el('button', 'item', '<span>Stop all</span>');
  all.addEventListener('click', () => { scrawl.send('cue:stop', null); closePop(); });
  box.append(list, el('div', 'line'), all);
}, 250));

// ---------- the mixer ----------
// A fader goes from silent, through "as it came" halfway up, to twice as loud.
const strips = new Map(); // key -> { box, fader, held }
let touched = null; // the fader being moved: it keeps its place whatever main.js says meanwhile
function stripFor(key, home, { set, cut, pick }) {
  const box = el('div', 'strip', '<div class="fader" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="200" aria-orientation="vertical"><i class="slot"></i><i class="mark"></i><i class="meter"><i></i></i><i class="cap"></i></div><button class="cut"></button><div class="name"></div>');
  const f = box.querySelector('.fader'), s = { box, fader: f, v: 1 };
  const show = (v) => { s.v = v; f.style.setProperty('--v', v / 2); f.setAttribute('aria-valuenow', Math.round(v * 100)); if (touched === key) setText(box.querySelector('.name'), `${Math.round(v * 100)}%`); };
  s.show = show;
  let rest = null, scrolled = null; // where scrolling has got to, before the catch at 100%: small steps add up and get past it
  const move = (v, scrolling) => {
    touched = key;
    if (!scrolling) scrolled = null;
    v = Math.max(0, Math.min(2, v));
    show(Math.abs(v - 1) < 0.045 ? 1 : v); // it catches at 100%
    set(s.v);
    clearTimeout(rest);
    rest = setTimeout(() => { touched = scrolled = null; draw(); }, 900);
  };
  f.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const r = f.getBoundingClientRect(), from = s.v, y = e.clientY, onCap = e.target.classList.contains('cap');
    f.setPointerCapture(e.pointerId);
    f.classList.add('drag');
    const run = r.height - 23, to = (p) => move(onCap ? from + ((y - p.clientY) / run) * 2 : ((r.bottom - 11 - p.clientY) / run) * 2);
    if (!onCap) to(e);
    const m = (p) => to(p);
    f.addEventListener('pointermove', m);
    f.addEventListener('lostpointercapture', () => { f.removeEventListener('pointermove', m); f.classList.remove('drag'); }, { once: true });
  });
  f.addEventListener('dblclick', () => move(1));
  f.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    e.preventDefault();
    // Fingers up is louder, whichever way your Mac scrolls pages.
    const up = (V.natural ? e.deltaY : -e.deltaY) / 400;
    scrolled = Math.max(0, Math.min(2, (scrolled ?? s.v) + up));
    move(scrolled, true);
  } }, { passive: false });
  f.addEventListener('keydown', (e) => {
    const by = { ArrowUp: 0.1, ArrowRight: 0.1, ArrowDown: -0.1, ArrowLeft: -0.1 }[e.key];
    if (by) { e.preventDefault(); move(Math.round((s.v + by) * 10) / 10); }
  });
  box.querySelector('.cut').addEventListener('click', (e) => cut(e.currentTarget));
  if (pick) { // its name opens its devices
    const n = box.querySelector('.name'), b = el('button', 'name pick');
    b.addEventListener('click', () => pick(b));
    n.replaceWith(b);
  }
  home.append(box);
  strips.set(key, s);
  return s;
}
const mix = (patch) => scrawl.send('cue:set', patch);
const [you, they] = [...document.querySelectorAll('.strips')];
const plus = el('div', 'strip plus', `<button aria-label="Apps the call hears">${ICON.plus}</button><div class="name">Apps</div>`);
plus.querySelector('button').addEventListener('click', (e) => appsPop(e.currentTarget));
const icons = new Map();
function icon(id, into) {
  const put = (src) => { if (src && into.isConnected !== undefined) { const i = new Image(); i.alt = ''; i.src = src; into.replaceChildren(i); } };
  if (icons.has(id)) { put(icons.get(id)); return; }
  scrawl.invoke('cue:icon', id).then((src) => { if (src) icons.set(id, src); put(src); });
}
function dress(key, { v, name, off, lit, wait, bad, html, says }) {
  const s = strips.get(key), cut = s.box.querySelector('.cut');
  if (touched !== key) { s.show(v); setText(s.box.querySelector('.name'), name); }
  s.fader.setAttribute('aria-label', `${says}, volume`);
  s.box.classList.toggle('off', !!off);
  s.box.classList.toggle('wait', !!wait);
  s.box.classList.toggle('bad', !!bad);
  cut.classList.toggle('lit', !!lit);
  if (html && s.html !== html) { s.html = html; cut.innerHTML = html; }
  return cut;
}
function drawMixer() {
  const c = V.choices;
  if (!strips.size) {
    stripFor('headphones', you, { set: (v) => mix({ headphones: v }), cut: (b) => devicesPop(b, 'output'), pick: (b) => devicesPop(b, 'output') });
    stripFor('call', they, { set: (v) => mix({ call: v }), cut: () => mix({ call: V.choices.call ? 0 : before.call || 1 }) });
    stripFor('mic', they, { set: (v) => mix({ mic: v }), cut: micCut, pick: (b) => devicesPop(b, 'microphone') });
    they.append(plus);
  }
  if (c.call) before.call = c.call;
  dress('headphones', { v: c.headphones, name: 'Sounds', html: ICON.phones, says: 'Sounds in your headphones' }).setAttribute('aria-label', 'Where you hear it');
  dress('call', { v: c.call, name: 'Sounds', off: !c.call, lit: !!c.call, html: ICON.pads, says: 'Sounds in the call' }).setAttribute('aria-label', c.call ? 'Keep sounds out of the call' : 'Let the call hear sounds');
  const ok = V.mic.access === 'granted';
  dress('mic', { v: c.mic, name: !c.micOn || ok ? 'Mic' : 'Allow', off: !c.micOn, lit: c.micOn, wait: c.micOn && !V.mic.live, bad: c.micOn && (!ok || V.mic.problem), html: c.micOn ? ICON.mic : ICON.micOff, says: 'Your microphone' })
    .setAttribute('aria-label', c.micOn ? 'Mute your microphone' : 'Turn your microphone on');
  const on = V.apps.filter((a) => a.on), keys = new Set(on.map((a) => `app:${a.id}`));
  for (const [key, s] of strips) if (key.startsWith('app:') && !keys.has(key)) { strips.delete(key); s.box.remove(); }
  for (const a of on) {
    const key = `app:${a.id}`;
    if (!strips.has(key)) {
      const s = stripFor(key, they, { set: (v) => scrawl.send('cue:app', a.id, { volume: v }), cut: () => scrawl.send('cue:app', a.id, { on: false }) });
      s.box.querySelector('.cut').innerHTML = ICON.app;
      icon(a.id, s.box.querySelector('.cut'));
      they.append(plus); // always last
    }
    dress(key, { v: a.volume, name: a.name, lit: true, wait: a.state !== 'live', bad: a.state === 'failed', says: a.name }).setAttribute('aria-label', `Keep ${a.name} out of the call`);
  }
  edges();
}
const before = { call: 1 };
function micCut() {
  if (V.choices.micOn && V.mic.access !== 'granted') scrawl.send('cue:allow', 'mic');
  else mix({ micOn: !V.choices.micOn });
}

// ---------- what opens over the board ----------
let pop = null; // { box, by, kind, fill }
function closePop() {
  const p = pop;
  if (!p) return;
  pop = null;
  if (chooser) { chooser = null; scrawl.send('cue:listen', false); }
  p.box.classList.add('out');
  setTimeout(() => p.box.remove(), 130);
}
function openPop(by, kind, fill, width) {
  const again = pop?.by === by && pop.kind === kind;
  closePop();
  if (again) return;
  if (kind.startsWith('pad:')) $('toast').classList.remove('show'); // it would lie over the menu
  const box = el('div', 'pop');
  if (width) box.style.width = `${width}px`;
  fill(box);
  $('card').append(box);
  pop = { box, by, kind, fill };
  placePop();
  box.querySelector('button')?.focus({ focusVisible: false });
}
function placePop() {
  const c = $('card').getBoundingClientRect(), b = pop.by.getBoundingClientRect(), w = pop.box.offsetWidth, h = pop.box.offsetHeight;
  const x = Math.max(8, Math.min(b.left - c.left + b.width / 2 - w / 2, c.width - w - 8));
  const under = b.bottom - c.top + 6, above = b.top - c.top - h - 8;
  const down = above <= 6 || (pop.kind.startsWith('pad:') && under + h < c.height - 8), y = down ? Math.min(under, c.height - h - 8) : above; // a pad's menu hangs from it
  pop.box.style.left = `${x}px`;
  pop.box.style.top = `${Math.max(6, y)}px`;
  pop.box.style.setProperty('--ox', `${b.left - c.left + b.width / 2 - x}px`);
  pop.box.style.setProperty('--oy', down ? '0%' : '100%');
}
// Redrawn where it is when something it shows has changed.
function refreshPop() {
  if (!pop) return;
  if (!pop.by.isConnected || (pop.kind === 'playing' && V.playing.length < 2)) { closePop(); return; }
  if (pop.kind.startsWith('pad:')) return;
  const y = pop.box.querySelector('.list')?.scrollTop || 0;
  pop.box.style.animation = 'none';
  pop.box.replaceChildren();
  pop.fill(pop.box);
  const l = pop.box.querySelector('.list');
  if (l) l.scrollTop = y;
}
const item = (label, fn, cls = '') => { const b = el('button', `item ${cls}`, '<span></span>'); b.firstChild.textContent = label; b.addEventListener('click', fn); return b; };
const flip = (label, on, fn) => { const b = item(label, fn); b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', on); b.append(el('i', 'sw')); return b; };
function padMenu(id, by) {
  const s = V.sounds.find((x) => x.id === id);
  if (!s) return;
  openPop(by.querySelector('.dots'), `pad:${id}`, (box) => {
    box.append(item('Rename', () => { closePop(); rename(id); }));
    const keys = item(s.keys ? 'Change keys' : 'Set keys', () => keysPop(id, by));
    if (s.keys) { const k = el('small'); k.textContent = s.keys.text; keys.append(k); }
    box.append(keys);
    if (V.sounds.length > 1) box.append(item('Rearrange', () => arrange(true)));
    if (V.playing.some((v) => v.id === id)) box.append(item('Stop this sound', () => { closePop(); scrawl.send('cue:stop', id); }));
    box.append(item(Platform.say('Move to Trash'), () => { closePop(); scrawl.send('cue:remove', id); }, 'danger'));
  });
}
// Listens for a sound's own keys.
let chooser = null; // { id, caps, say }
const SIGN = Object.fromEntries(Platform.MOD_ORDER.map((m) => [m.prop, m.sym]));
const heldNow = (e) => Platform.MOD_ORDER.filter((m) => m.prop !== 'fnKey' && e[m.prop]).map((m) => SIGN[m.prop]);
function keysPop(id, by) {
  const s = V.sounds.find((x) => x.id === id);
  if (!s) return;
  openPop(by.querySelector('.dots'), `pad:keys:${id}`, (box) => {
    const title = el('h3'), caps = el('div', 'caps'), say = el('p', 'say');
    title.textContent = s.name;
    title.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    say.textContent = Platform.isWin ? 'With Ctrl, Alt or Win they work in any app. A letter by itself works on the board.' : 'With ⌃, ⌥ or ⌘ they work in any app. A letter by itself works on the board.';
    box.append(title, caps, say);
    if (s.keys) box.append(item('Remove keys', () => { scrawl.invoke('cue:keys', id, null); closePop(); }, 'danger'));
    chooser = { id, caps, say };
    showCaps(s.keys?.symbols);
  }, 236);
  if (!chooser) return;
  document.activeElement?.blur();
  scrawl.send('cue:listen', true);
}
function showCaps(symbols) {
  const { caps } = chooser;
  caps.replaceChildren(...(symbols?.length ? symbols.map((t) => { const b = el('b'); b.textContent = t; return b; }) : ['Press keys']));
}
async function choosing(e) {
  const c = chooser;
  e.preventDefault();
  if (e.key === 'Escape') { closePop(); return; }
  if (e.repeat) return;
  if (/^(Control|Alt|Shift|Meta|OS|Fn|CapsLock)/.test(e.code) || !e.code) { showCaps(heldNow(e)); return; }
  const { error } = await scrawl.invoke('cue:keys', c.id, { code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey });
  if (chooser !== c) return;
  if (!error) { chooser = null; closePop(); return; } // main.js has stopped listening
  showCaps();
  setText(c.say, error);
  c.say.classList.add('warn');
  c.caps.classList.remove('no');
  void c.caps.offsetWidth;
  c.caps.classList.add('no');
  placePop();
}
addEventListener('blur', () => { if (chooser) closePop(); });
addEventListener('keyup', (e) => { if (chooser && /^(Control|Alt|Shift|Meta|OS)/.test(e.code)) showCaps(heldNow(e)); });
function devicesPop(by, which) {
  openPop(by, which, (box) => {
    const list = el('div', 'list'), all = V.devices?.[which === 'output' ? 'outputs' : 'microphones'] || [], now = V.devices?.[which]?.uid, chosen = V.choices[which];
    box.append(el('h3', '', which === 'output' ? 'Play your sounds on' : 'Your microphone'));
    const row = (label, uid, on) => { const b = item(label, () => { mix({ [which]: uid }); closePop(); }); b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', on); b.insertAdjacentHTML('beforeend', ICON.tick); return b; };
    list.append(row(Platform.say('Whatever the Mac uses'), null, !chosen));
    for (const d of all) list.append(row(d.name, d.uid, !!chosen && d.uid === now));
    box.append(list);
    if (which === 'microphone') box.append(el('div', 'line'), flip('Less noise', V.choices.noise, () => mix({ noise: !V.choices.noise })));
  }, 236);
}
function appsPop(by) {
  openPop(by, 'apps', (box) => {
    box.append(el('h3', '', 'Apps the call hears'));
    if (V.appAccess !== 'granted' && (V.choices.allApps || V.choices.appsOn.length)) {
      const no = V.appAccess === 'denied', ask = el('div', 'ask', `<span>${no ? 'Pane isn’t allowed to hear other apps. Turn it on under System Audio Recording Only.' : 'macOS asks once before Pane can hear other apps.'}</span>`);
      const b = el('button', 'pillet', no ? 'Open settings' : 'Allow');
      b.addEventListener('click', () => scrawl.send('cue:allow', 'apps'));
      ask.append(b);
      box.append(ask);
    }
    box.append(flip('All apps', V.choices.allApps, () => mix({ allApps: !V.choices.allApps })), el('div', 'line'));
    const list = el('div', 'list');
    for (const a of V.apps) {
      const b = flip('', a.on, () => scrawl.send('cue:app', a.id, { on: !a.on })), pic = el('i');
      pic.style.cssText = 'flex:none;width:20px;height:20px';
      b.firstChild.textContent = a.name;
      if (a.note) { const n = el('small'); n.textContent = a.note; b.firstChild.append(n); }
      b.prepend(pic);
      icon(a.id, pic);
      list.append(b);
    }
    if (!V.apps.length) list.append(el('p', 'item', '<span>No apps with sound are open.</span>'));
    box.append(list);
  }, 264);
}

// ---------- the top ----------
$('call').addEventListener('click', () => scrawl.send('cue:settings', 'call'));
$('gear').addEventListener('click', () => scrawl.send('cue:settings'));
$('shut').addEventListener('click', () => scrawl.send('cue:exit'));
$('pin').addEventListener('click', () => mix({ pinned: !V.choices.pinned }));

let toastTimer = null;
function toast({ line, undo }) {
  if (!line) return;
  const t = $('toast');
  t.firstElementChild.textContent = line;
  t.lastElementChild.hidden = !undo;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 8500 : 3600);
}
$('toast').lastElementChild.addEventListener('click', () => { scrawl.send('cue:undo'); $('toast').classList.remove('show'); });

// ---------- putting it together ----------
function draw() {
  if (!V) return;
  $('call').dataset.state = V.call.state;
  setText($('call').querySelector('b'), V.call.title);
  setText($('call').querySelector('small'), V.call.say);
  $('pin').setAttribute('aria-pressed', V.choices.pinned);
  drawPads();
  drawDisplay();
  drawMixer();
  refreshPop();
}
function got(v) {
  V = v;
  V.sounds = sorter.keep(V.sounds);
  if (arranging && V.sounds.length < 2) arrange(false);
  for (const k of Object.keys(at)) if (!v.playing.some((p) => String(p.v) === k)) delete at[k];
  for (const p of v.playing) at[p.v] = p.at;
  draw();
}
scrawl.on('cue:state', got);
scrawl.on('cue:say', toast);
scrawl.on('cue:leave', () => { closePop(); document.body.classList.add('leaving'); });
scrawl.on('cue:tick', (t) => {
  Object.assign(at, t.at);
  drawAt();
  const l = t.levels;
  for (const [key, s] of strips) s.box.querySelector('.meter i').style.setProperty('--level', (key.startsWith('app:') ? l.apps[key.slice(4)] : l[key]) || 0);
});
scrawl.invoke('cue:state').then(got);

addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (chooser) { choosing(e); return; }
  if (e.key === 'Escape') { e.preventDefault(); if (sorter.cancel()) return; if (arranging) arrange(false); else if (pop) closePop(); else scrawl.send('cue:exit'); return; }
  if (e.repeat) return;
  const own = V?.sounds.find((s) => s.keys?.code === e.code && ['ctrl', 'alt', 'shift', 'meta'].every((m) => s.keys.mods.includes(m) === e[`${m}Key`]));
  if (own) { e.preventDefault(); hitPad(own.id); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const n = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
  if (n && V?.sounds[n - 1]) { e.preventDefault(); hitPad(V.sounds[n - 1].id); }
  if (pop && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const l = [...pop.box.querySelectorAll('button')], i = l.indexOf(document.activeElement);
    e.preventDefault();
    l[(i + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length]?.focus();
  }
});
addEventListener('pointerdown', (e) => { if (pop && !pop.box.contains(e.target) && !pop.by.contains(e.target)) closePop(); }, true);
// Files dragged in.
let over = 0;
const files = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', (e) => { if (files(e)) { over++; document.body.classList.add('dropping'); } });
addEventListener('dragleave', (e) => { if (files(e) && --over <= 0) { over = 0; document.body.classList.remove('dropping'); } });
addEventListener('dragover', (e) => { if (files(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
addEventListener('drop', (e) => {
  e.preventDefault();
  over = 0;
  document.body.classList.remove('dropping');
  scrawl.send('cue:add', [...e.dataTransfer.files].map((f) => scrawl.pathFor(f)).filter(Boolean));
});
