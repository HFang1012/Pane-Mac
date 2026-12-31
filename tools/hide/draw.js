// While you're drawing with Hide: one of these covers each screen, clear, and takes the mouse. The shapes themselves
// are native/pane-hide's; this sends each one as it's dragged, and has the handles for the ones already there.
// Nobody watching the screen sees any of this.
const BRUSHES = [24, 44, 72, 110];
const SAY = {
  box: 'Drag a box over anything private', oval: 'Drag an oval over anything private',
  brush: 'Paint over anything private <small>Scroll for a thicker brush</small>', eraser: 'Click a shape to show what’s under it',
};
const $ = (id) => document.getElementById(id);
const holder = $('shapes'), chip = $('chip'), dab = $('dab'), bar = $('bar');
let hand = 'box', brush = 44, over = false;
let list = []; // the shapes on this screen
const els = new Map();
let act = null; // what the pressed button is doing: { how: 'new' | 'move' | 'size' | 'erase', s, … }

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
    el.className = `shape${s.kind === 'brush' ? ' brushed' : ''}`;
    el.dataset.id = s.id;
    el.innerHTML = `${s.kind === 'brush' ? '' : '<i data-c="nw"></i><i data-c="ne"></i><i data-c="sw"></i><i data-c="se"></i>'}<button class="x" type="button" aria-label="Show this again"><svg width="11" height="11" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2 2 8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>`;
    holder.append(el);
    els.set(s.id, el);
  }
  Object.assign(el.style, { left: `${s.x}px`, top: `${s.y}px`, width: `${s.w}px`, height: `${s.h}px` });
  el.classList.toggle('low', s.y < 34);
}
function draw() {
  const ids = new Set(list.map((s) => s.id));
  for (const [id, el] of els) if (!ids.has(id)) { el.remove(); els.delete(id); }
  list.forEach(place);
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

function setHand(h) {
  hand = h;
  document.body.className = h === 'eraser' ? 'erase' : h;
  chip.innerHTML = hideIcon(h, 16);
  $('say').innerHTML = SAY[h];
}
function setBrush(n) { brush = n; Object.assign(dab.style, { width: `${n}px`, height: `${n}px`, margin: `${-n / 2}px` }); }

function brushBox(s) {
  const xs = s.pts.filter((_, i) => i % 2 === 0), ys = s.pts.filter((_, i) => i % 2), r = s.size / 2;
  s.x = Math.min(...xs) - r; s.y = Math.min(...ys) - r; s.w = Math.max(...xs) + r - s.x; s.h = Math.max(...ys) + r - s.y;
}
const whole = (s) => { if (s.kind !== 'brush') { const r = Math.round(s.x + s.w), b = Math.round(s.y + s.h); s.x = Math.round(s.x); s.y = Math.round(s.y); s.w = r - s.x; s.h = b - s.y; } return s; };

addEventListener('mousedown', (e) => {
  if (over || e.button !== 0 || e.target.closest('#bar')) return;
  const x = e.clientX, y = e.clientY;
  if (e.target.closest('.x')) { act = { how: 'cross', id: e.target.closest('.shape').dataset.id }; return; }
  if (hand === 'eraser') { act = { how: 'erase' }; const s = at(x, y, 3); if (s) gone(s.id); return; }
  const corner = e.target.dataset?.c;
  if (corner && hand !== 'brush') { // pull a corner: the one across from it stays
    const s = list.find((q) => q.id === e.target.parentNode.dataset.id);
    act = { how: 'size', s, ax: corner.includes('w') ? s.x + s.w : s.x, ay: corner.includes('n') ? s.y + s.h : s.y };
    return;
  }
  const s = hand !== 'brush' && at(x, y);
  if (s) { act = { how: 'move', s, x, y, from: { ...s, pts: s.pts && [...s.pts] } }; return; }
  const n = { id: crypto.randomUUID(), kind: hand, x, y, w: 1, h: 1 };
  if (hand === 'brush') { n.size = brush; n.pts = [x, y]; brushBox(n); }
  act = { how: 'new', s: n, ax: x, ay: y };
  list.push(n); place(n);
  if (hand === 'brush') send(n);
});
addEventListener('mousemove', (e) => {
  const x = clamp(e.clientX, 0, innerWidth), y = clamp(e.clientY, 0, innerHeight);
  const onBar = !!e.target.closest?.('#bar, .x');
  chip.style.transform = `translate(${x}px, ${y}px)`; dab.style.transform = `translate(${x}px, ${y}px)`;
  chip.classList.toggle('on', !onBar); dab.classList.toggle('on', !onBar);
  bar.classList.toggle('top', !act && !onBar && y > innerHeight - 190 && Math.abs(x - innerWidth / 2) < 330 ? true : y < 190 ? false : bar.classList.contains('top')); // out of the way of what you're covering
  if (!act) {
    const s = e.target.closest?.('.shape') ? list.find((q) => q.id === e.target.closest('.shape').dataset.id) : at(x, y, 3);
    for (const [id, el] of els) el.classList.toggle('near', id === s?.id);
    return;
  }
  const { how, s } = act;
  if (how === 'erase') { const q = at(x, y, 3); if (q) gone(q.id); return; }
  if (how === 'cross') return;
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
    if (e.shiftKey) { const k = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * k; h = Math.sign(h || 1) * k; } // a square, or a circle
    s.x = clamp(Math.min(act.ax, act.ax + w), 0, innerWidth); s.y = clamp(Math.min(act.ay, act.ay + h), 0, innerHeight);
    s.w = Math.max(1, Math.min(Math.abs(w), innerWidth - s.x)); s.h = Math.max(1, Math.min(Math.abs(h), innerHeight - s.y));
  }
  whole(s); place(s); send(s);
});
function finish(e) {
  const a = act;
  act = null;
  if (!a || a.how === 'erase') return;
  if (a.how === 'cross') { if (e?.target?.closest?.('.x')?.parentNode.dataset.id === a.id) gone(a.id); return; }
  if (a.how === 'new' && a.s.kind !== 'brush' && (a.s.w < 8 || a.s.h < 8)) { gone(a.s.id); return; } // only a click
  send(a.s, true);
  draw();
}
addEventListener('mouseup', (e) => { if (e.button === 0) finish(e); });
addEventListener('contextmenu', (e) => { e.preventDefault(); scrawl.send('hide:done'); });
document.documentElement.addEventListener('mouseleave', () => { if (!act) { chip.classList.remove('on'); dab.classList.remove('on'); for (const el of els.values()) el.classList.remove('near'); } });
let rolled = 0;
addEventListener('wheel', (e) => {
  if (hand !== 'brush' || act) return;
  rolled += e.deltaY;
  if (Math.abs(rolled) < 40) return;
  const n = BRUSHES[clamp(BRUSHES.indexOf(brush) + (rolled < 0 ? 1 : -1), 0, BRUSHES.length - 1)];
  rolled = 0;
  if (n !== brush) { setBrush(n); scrawl.send('hide:brush', n); }
}, { passive: true });
$('done').addEventListener('click', () => scrawl.send('hide:done'));

scrawl.on('hide:hand', setHand);
scrawl.on('hide:size', setBrush);
scrawl.on('hide:shapes', (l) => { if (!act) { list = l; draw(); } });
scrawl.on('hide:leave', () => { over = true; if (act) finish(); document.body.classList.add('leave'); });
scrawl.invoke('hide:draw').then((i) => { if (!i) return; setHand(i.hand || 'box'); setBrush(i.brush); list = i.shapes; draw(); });
