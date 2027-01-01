// While you're drawing with Hide: one of these covers each screen, clear, and takes the mouse. The shapes themselves
// are native/pane-hide's; this sends each one as it's dragged, and has the handles for the ones already there, and the bar.
const BRUSHES = [24, 44, 72, 110];
const SAY = { box: 'Box. Drag it over anything private', oval: 'Oval. Drag it over anything private', brush: 'Brush. Scroll for a thicker one', eraser: 'Eraser. Click a shape to take it away' };
const COLORS = [['#20242C', 'Black'], ['#FFFFFF', 'White'], ['#FFD93B', 'Yellow'], ['#E5484D', 'Red'], ['#3A7BEA', 'Blue'], ['#2FA36B', 'Green']];
const FROM = { them: 'Hidden from viewers. Click for everyone', all: 'Hidden from everyone. Click for only you', me: 'Hidden from you. Click for only viewers' }; // never straight from viewers to them seeing it
const NEXT = { them: 'all', all: 'me', me: 'them' };
const $ = (id) => document.getElementById(id);
const holder = $('shapes'), chip = $('chip'), dab = $('dab'), bar = $('bar'), tip = $('tip');
let hand = 'box', brush = 44, over = false, held = false;
let set = { who: 'them', look: 'blur', color: COLORS[0][0], bar: null }; // what's chosen on the bar
let list = []; // the shapes on this screen
const els = new Map();
let act = null; // what the pressed button is doing: { how: 'new' | 'move' | 'size' | 'erase' | 'bar', s, … }

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
let queued = null, frame = 0;
function send(s, final = false) { // once a frame is plenty
  if (final) { cancelAnimationFrame(frame); frame = 0; queued = null; scrawl.send('hide:put', s, true); return; }
  queued = s;
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (queued) scrawl.send('hide:put', queued, false); queued = null; });
}

function place(s) {
  let el = els.get(s.id);
  if (!el) {
    el = document.createElement('div');
    el.className = `shape${s.kind === 'brush' ? ' brushed' : s.kind === 'oval' ? ' round' : ''}`;
    el.dataset.id = s.id;
    el.innerHTML = `${s.kind === 'brush' ? '' : '<i data-c="nw"></i><i data-c="ne"></i><i data-c="sw"></i><i data-c="se"></i>'}<div class="on"><button class="w" type="button"></button><button class="x" type="button" data-tip="Show this again" aria-label="Show this again"><svg width="11" height="11" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2 2 8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button></div>`;
    holder.append(el);
    els.set(s.id, el);
  }
  Object.assign(el.style, { left: `${s.x}px`, top: `${s.y}px`, width: `${s.w}px`, height: `${s.h}px` });
  el.classList.toggle('low', s.y < 34);
  el.classList.toggle('yours', s.who !== 'them');
  if (el.dataset.who !== s.who) { el.dataset.who = s.who; const w = el.querySelector('.w'); w.innerHTML = hideIcon(s.who, 15); w.dataset.tip = FROM[s.who]; w.setAttribute('aria-label', FROM[s.who]); if (pointed === w) show(w.dataset.tip, w); }
}
function draw() {
  const ids = new Set(list.map((s) => s.id));
  for (const [id, el] of els) if (!ids.has(id)) { el.remove(); els.delete(id); }
  list.forEach(place);
  for (const id of ['peek', 'clear']) $(id).classList.toggle('none', !list.length);
  $('tools').querySelector('[data-v="eraser"]').classList.toggle('none', !list.length && hand !== 'eraser');
}
function gone(id) {
  list = list.filter((s) => s.id !== id);
  scrawl.send('hide:drop', id);
  draw();
}

// Is this point on the shape itself, not only in the box around it?
function on(s, x, y, by = 0) {
  if (x < s.x - by || y < s.y - by || x > s.x + s.w + by || y > s.y + s.h + by) return false;
  if (s.kind === 'oval') { const u = (x - s.x - s.w / 2) / (s.w / 2 + by), v = (y - s.y - s.h / 2) / (s.h / 2 + by); return u * u + v * v <= 1; }
  if (s.kind !== 'brush') return true;
  for (let i = 0; i + 1 < s.pts.length; i += 2) {
    const ax = s.pts[i], ay = s.pts[i + 1], bx = s.pts[i + 2] ?? ax, by2 = s.pts[i + 3] ?? ay, dx = bx - ax, dy = by2 - ay;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    if (Math.hypot(x - ax - dx * t, y - ay - dy * t) <= s.size / 2 + by) return true;
  }
  return false;
}
const at = (x, y, by) => [...list].reverse().find((s) => on(s, x, y, by)) || null; // the newest is on top

// ---------- the bar ----------
let pointed = null, tipTimer = 0;
// A few words over something on the bar (or under it, if there's no room). `ms`: and gone again after that long.
function show(text, by, ms = 0) {
  clearTimeout(tipTimer);
  tip.textContent = text;
  const b = by.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, edge = by.closest('#bar')?.getBoundingClientRect() || b, up = edge.top > h + 16;
  Object.assign(tip.style, { left: `${clamp(b.left + b.width / 2 - w / 2, 8, innerWidth - w - 8)}px`, top: `${up ? edge.top - h - 9 : edge.bottom + 13}px`, transformOrigin: up ? '50% 100%' : '50% 0' });
  tip.classList.add('on');
  if (ms) tipTimer = setTimeout(hush, ms);
}
function hush() { clearTimeout(tipTimer); tip.classList.remove('on'); pointed = null; }
function choose(row, v) {
  const el = $(row), b = el.querySelector(`[data-v="${v}"]`), t = el.querySelector('.thumb');
  el.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', x === b));
  if (b && t) Object.assign(t.style, { width: `${b.offsetWidth}px`, transform: `translateX(${b.offsetLeft}px)` });
}
// Where you left it, or the bottom middle. Kept as a part of the room there is, so it fits any screen.
const ROOM = { side: 10, top: 34, low: 12 };
function placeBar() {
  if (act?.how === 'bar') return;
  const W = innerWidth - bar.offsetWidth - ROOM.side * 2, H = innerHeight - bar.offsetHeight - ROOM.top - ROOM.low;
  const x = set.bar ? set.bar.x * W : W / 2, y = set.bar ? set.bar.y * H : H - 62;
  bar.style.left = `${Math.round(ROOM.side + Math.max(0, x))}px`; bar.style.top = `${Math.round(ROOM.top + Math.max(0, y))}px`;
}
function carry(x, y) {
  bar.style.left = `${clamp(x - act.dx, ROOM.side, Math.max(ROOM.side, innerWidth - bar.offsetWidth - ROOM.side))}px`;
  bar.style.top = `${clamp(y - act.dy, ROOM.top, innerHeight - bar.offsetHeight - ROOM.low)}px`;
}
function putBar() {
  bar.classList.remove('carried');
  const W = innerWidth - bar.offsetWidth - ROOM.side * 2, H = innerHeight - bar.offsetHeight - ROOM.top - ROOM.low;
  set.bar = { x: W > 0 ? clamp((bar.offsetLeft - ROOM.side) / W, 0, 1) : 0.5, y: clamp((bar.offsetTop - ROOM.top) / H, 0, 1) };
  scrawl.send('hide:set', { bar: set.bar });
}
function setLooks(s) {
  set = { who: s.who, look: s.look, color: s.color, bar: s.bar };
  setBrush(s.brush);
  choose('who', s.who); choose('looks', s.look); choose('colors', s.color);
  bar.style.setProperty('--solid', s.color);
  $('colors').classList.toggle('open', s.look === 'solid');
  placeBar();
}
$('tools').insertAdjacentHTML('beforeend', Object.keys(SAY).map((t) => `<button type="button" role="radio" data-v="${t}" data-tip="${SAY[t]}" aria-label="${SAY[t].split('.')[0]}">${hideIcon(t, 19)}</button>`).join(''));
$('colors').innerHTML = COLORS.map(([c, n]) => `<button type="button" role="radio" data-v="${c}" style="--c:${c}" aria-label="${n}"></button>`).join('');
$('peek').innerHTML = hideIcon('peek', 19); $('clear').innerHTML = hideIcon('clear', 19);
for (const [row, key] of [['who', 'who'], ['looks', 'look'], ['colors', 'color']]) $(row).addEventListener('click', (e) => {
  const v = e.target.closest('[data-v]')?.dataset.v;
  if (!v || v === set[key]) return;
  setLooks({ ...set, brush, [key]: v });
  scrawl.send('hide:set', { [key]: v });
  if (key === 'who' && list.length) show('From the next shape on. To change one that’s there, point at it', $('who').querySelector(`[data-v="${v}"]`), 3200);
});
$('tools').addEventListener('click', (e) => { const v = e.target.closest('[data-v]')?.dataset.v; if (v && v !== hand) { setHand(v); scrawl.send('hide:tool', v); } });
$('peek').addEventListener('click', () => scrawl.send('hide:peek'));
$('clear').addEventListener('click', () => { hush(); scrawl.send('hide:clear'); if (hand === 'eraser') { setHand('box'); scrawl.send('hide:tool', 'box'); } });
$('done').addEventListener('click', () => scrawl.send('hide:done'));
new ResizeObserver(placeBar).observe(bar);
addEventListener('resize', placeBar);

function setHand(h) {
  hand = h;
  document.body.classList.remove('box', 'oval', 'brush', 'erase');
  document.body.classList.add(h === 'eraser' ? 'erase' : h);
  chip.innerHTML = hideIcon(h, 16);
  choose('tools', h);
}
function setBrush(n) { brush = n; Object.assign(dab.style, { width: `${n}px`, height: `${n}px`, margin: `${-n / 2}px` }); }

function brushBox(s) {
  const xs = s.pts.filter((_, i) => i % 2 === 0), ys = s.pts.filter((_, i) => i % 2), r = s.size / 2;
  s.x = Math.min(...xs) - r; s.y = Math.min(...ys) - r; s.w = Math.max(...xs) + r - s.x; s.h = Math.max(...ys) + r - s.y;
}
const whole = (s) => { if (s.kind !== 'brush') { const r = Math.round(s.x + s.w), b = Math.round(s.y + s.h); s.x = Math.round(s.x); s.y = Math.round(s.y); s.w = r - s.x; s.h = b - s.y; } return s; };

addEventListener('mousedown', (e) => {
  if (over || e.button !== 0) return;
  const x = e.clientX, y = e.clientY;
  if (e.target.closest('#bar')) {
    if (!e.target.closest('button')) { act = { how: 'bar', dx: x - bar.offsetLeft, dy: y - bar.offsetTop }; bar.classList.add('carried'); hush(); }
    return;
  }
  hush();
  if (e.target.closest('.w')) { act = { how: 'who', id: e.target.closest('.shape').dataset.id }; return; }
  if (e.target.closest('.x')) { act = { how: 'cross', id: e.target.closest('.shape').dataset.id }; return; }
  if (e.target.closest('.on')) return; // between the two
  if (hand === 'eraser') { act = { how: 'erase' }; const s = at(x, y, 3); if (s) gone(s.id); return; }
  const corner = e.target.dataset?.c;
  if (corner && hand !== 'brush') { // pull a corner: the one across from it stays
    const s = list.find((q) => q.id === e.target.parentNode.dataset.id);
    act = { how: 'size', s, ax: corner.includes('w') ? s.x + s.w : s.x, ay: corner.includes('n') ? s.y + s.h : s.y };
    return;
  }
  const s = hand !== 'brush' && at(x, y);
  if (s) { act = { how: 'move', s, x, y, from: { ...s, pts: s.pts && [...s.pts] } }; return; }
  const n = { id: crypto.randomUUID(), kind: hand, who: set.who, x, y, w: 1, h: 1 };
  if (hand === 'brush') { n.size = brush; n.pts = [x, y]; brushBox(n); }
  act = { how: 'new', s: n, ax: x, ay: y };
  list.push(n); place(n);
  if (hand === 'brush') send(n);
});
addEventListener('mousemove', (e) => {
  const x = clamp(e.clientX, 0, innerWidth), y = clamp(e.clientY, 0, innerHeight);
  if (act?.how === 'bar') { carry(x, y); return; }
  const onBar = !!e.target.closest?.('#bar, .on'), named = act ? null : e.target.closest?.('[data-tip]');
  if (named !== pointed && (named || pointed)) { if (named) { show(named.dataset.tip, named); pointed = named; } else hush(); }
  chip.style.transform = `translate(${x}px, ${y}px)`; dab.style.transform = `translate(${x}px, ${y}px)`;
  chip.classList.toggle('on', !onBar); dab.classList.toggle('on', !onBar);
  if (!act) {
    const s = e.target.closest?.('#bar') ? null : e.target.closest?.('.shape') ? list.find((q) => q.id === e.target.closest('.shape').dataset.id) : at(x, y, 3);
    for (const [id, el] of els) el.classList.toggle('near', id === s?.id);
    return;
  }
  const { how, s } = act;
  if (how === 'erase') { const q = at(x, y, 3); if (q) gone(q.id); return; }
  if (how === 'cross' || how === 'who') return;
  if (how === 'move') {
    const dx = clamp(x - act.x, -act.from.x, innerWidth - act.from.x - s.w), dy = clamp(y - act.y, -act.from.y, innerHeight - act.from.y - s.h);
    s.x = act.from.x + dx; s.y = act.from.y + dy;
    if (s.pts) s.pts = act.from.pts.map((v, i) => v + (i % 2 ? dy : dx));
  } else if (s.kind === 'brush') {
    const n = s.pts.length;
    if (Math.hypot(x - s.pts[n - 2], y - s.pts[n - 1]) < 2.5) return;
    s.pts.push(x, y); brushBox(s);
  } else {
    let w = x - act.ax, h = y - act.ay;
    if (e.shiftKey && !held) { const k = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * k; h = Math.sign(h || 1) * k; } // a square, or a circle
    s.x = clamp(Math.min(act.ax, act.ax + w), 0, innerWidth); s.y = clamp(Math.min(act.ay, act.ay + h), 0, innerHeight);
    s.w = Math.max(1, Math.min(Math.abs(w), innerWidth - s.x)); s.h = Math.max(1, Math.min(Math.abs(h), innerHeight - s.y));
  }
  whole(s); place(s); send(s);
});
function finish(e) {
  const a = act;
  act = null;
  if (!a || a.how === 'erase') return;
  if (a.how === 'bar') { putBar(); return; }
  if (a.how === 'who') {
    const s = e?.target?.closest?.('.w')?.closest('.shape').dataset.id === a.id && list.find((q) => q.id === a.id);
    if (s) { s.who = NEXT[s.who]; place(s); scrawl.send('hide:who', s.id, s.who); }
    return;
  }
  if (a.how === 'cross') { if (e?.target?.closest?.('.x')?.closest('.shape').dataset.id === a.id) gone(a.id); return; }
  if (a.how === 'new' && a.s.kind !== 'brush' && (a.s.w < 8 || a.s.h < 8)) { gone(a.s.id); return; } // only a click
  send(a.s, true);
  draw();
}
addEventListener('mouseup', (e) => { if (e.button === 0) finish(e); });
addEventListener('contextmenu', (e) => { e.preventDefault(); if (!held) scrawl.send('hide:done'); });
document.documentElement.addEventListener('mouseleave', () => { if (!act) { chip.classList.remove('on'); dab.classList.remove('on'); for (const el of els.values()) el.classList.remove('near'); hush(); } });
let rolled = 0;
addEventListener('wheel', (e) => {
  if (hand !== 'brush' || act) return;
  rolled += e.deltaY;
  if (Math.abs(rolled) < 40) return;
  const n = BRUSHES[clamp(BRUSHES.indexOf(brush) + (rolled < 0 ? 1 : -1), 0, BRUSHES.length - 1)];
  rolled = 0;
  if (n !== brush) { setBrush(n); scrawl.send('hide:set', { brush: n }); }
}, { passive: true });

scrawl.on('hide:hand', setHand);
scrawl.on('hide:looks', setLooks);
let peeks = 0;
scrawl.on('hide:peeking', (ms) => { clearTimeout(peeks); document.body.classList.add('peeking'); $('peek').classList.add('on'); peeks = setTimeout(() => { document.body.classList.remove('peeking'); $('peek').classList.remove('on'); }, ms); });
scrawl.on('hide:shapes', (l) => { if (!act) { list = l; draw(); } });
scrawl.on('hide:leave', () => { over = true; if (act) finish(); document.body.classList.add('leave'); });
scrawl.invoke('hide:draw').then((i) => {
  if (!i) return;
  held = i.held;
  document.documentElement.classList.toggle('win', !!i.win);
  list = i.shapes;
  setHand(i.hand || 'box'); setLooks(i); draw();
  requestAnimationFrame(() => document.querySelectorAll('.still').forEach((x) => x.classList.remove('still')));
  setTimeout(() => { if (!act && !pointed) show(SAY[hand], bar, 2600); }, 420);
});
