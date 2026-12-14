// Grab's wheel. The files sit around it, newest at the top and on clockwise, and the whole ring turns as you
// scroll: a file leaves at the top as the next one takes its place there.
//
// One number runs all of it: `pos`, how far along the list the ring has turned (in files, fractions while it's
// moving). File i sits i - pos places clockwise from the top. Places -1 … 0 and count - 1 … count are the same
// spot on the ring, so the file that leaves and the one that arrives fade through each other there.
const $ = (id) => document.getElementById(id);
const ring = $('ring'), edges = $('edges'), faces = $('faces'), chips = $('chips'), done = $('done');
const SVG = 'http://www.w3.org/2000/svg';
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

let O = null; // how main.js set it up: size, count, order, held, trusted…
let files = null; // null until the first look comes back
let R = 0, r = 0, step = 0, depth = 0, mid = 0; // mid: how far out the pictures sit
let pos = 0, goal = 0; // where the ring is, and where it's turning to
let hot = null; // the file under the pointer (its path), 'hub', or null
const picked = new Map(); // path -> file, in the order you clicked them
const slots = new Map(); // place in the list -> its slice's elements

// ---------- geometry ----------
// One slice pointing straight up, with the same groove either side as Scrawl's wheel (wheel.js in Pane).
function wedge() {
  const gap = Math.max(2.2, R * 0.03), a = step / 2 - gap / R, b = step / 2 - gap / r;
  const at = (rad, t) => `${(R + rad * Math.sin(t)).toFixed(2)} ${(R - rad * Math.cos(t)).toFixed(2)}`;
  return `M${at(R, -a)} A${R} ${R} 0 0 1 ${at(R, a)} L${at(r, b)} A${r} ${r} 0 0 0 ${at(r, -b)} Z`;
}
const last = () => Math.max(0, (files?.length || 0) - O.count); // the furthest the ring turns
const clamp = (v) => Math.max(0, Math.min(v, last()));

function layOut() {
  R = O.size; r = R * 0.4;
  step = (Math.PI * 2) / O.count;
  depth = Math.max(3, Math.round(R * 0.055));
  mid = (R + r) / 2 + 1;
  ring.style.width = ring.style.height = `${R * 2}px`;
  const svg = ring.querySelector('svg');
  svg.setAttribute('width', R * 2); svg.setAttribute('height', R * 2); svg.setAttribute('viewBox', `0 0 ${R * 2} ${R * 2}`);
  const t = Math.round(Math.min(R * 0.26, 2 * mid * Math.sin(step / 2) * 0.5));
  const css = { '--press': `${(depth * 0.7).toFixed(1)}px`, '--t': `${t}px`, '--f': `${Math.max(8.5, Math.min(13, R * 0.1))}px` };
  for (const [k, v] of Object.entries(css)) document.body.style.setProperty(k, v);
  const hub = $('hub'), hr = r - Math.max(4, R * 0.07);
  hub.style.width = hub.style.height = `${hr * 2}px`;
}

// ---------- drawing ----------
const el = (name, cls, parent) => { const e = document.createElementNS(SVG, name); if (cls) e.setAttribute('class', cls); parent?.append(e); return e; };
function makeSlot(i) {
  const f = files?.[i] || null, k = Math.max(0, i - Math.floor(pos));
  const d = wedge();
  const lip = el('g', `lip${f ? '' : ' empty'}`, edges), lipIn = el('g', 'land', lip);
  el('path', 'edge', lipIn).setAttribute('d', d);
  const face = el('g', `slice${f ? '' : ' empty'}`, faces), land = el('g', 'land', face), push = el('g', 'push', land), top = el('path', 'top', push);
  top.setAttribute('d', d);
  lipIn.style.setProperty('--k', k); land.style.setProperty('--k', k);
  const s = { i, f, lip, face, edge: lipIn.firstChild, top, chip: null };
  if (f) {
    top.dataset.i = i;
    const chip = document.createElement('div');
    chip.className = 'chip';
    chip.style.setProperty('--k', k);
    chip.innerHTML = `<div class="in"><span class="pic"><span class="wait"></span></span><span class="end"></span></div>`;
    chip.querySelector('.end').textContent = ending(f);
    chips.append(chip);
    s.chip = chip;
    scrawl.invoke('grab:thumb', f.path, f.edited).then((url) => {
      const wait = chip.querySelector('.wait');
      if (!url || !wait) return;
      const img = new Image();
      img.alt = '';
      img.src = url;
      img.decode().then(() => wait.replaceWith(img), () => {});
    });
  }
  slots.set(i, s);
  mark(s);
  return s;
}
function dropSlot(s) { s.lip.remove(); s.face.remove(); s.chip?.remove(); slots.delete(s.i); }
function mark(s) {
  const on = !!s.f && picked.has(s.f.path), over = !!s.f && hot === s.f.path;
  for (const e of [s.lip, s.face, s.chip]) { e?.classList.toggle('on', on); e?.classList.toggle('hot', over); }
}
const markAll = () => { for (const s of slots.values()) mark(s); };
function draw() {
  // While it looks for the first time, or with fewer files than places, the places left over are blank.
  const n = files ? Math.max(files.length, O.count) : O.count, from = Math.floor(pos + 1e-4), part = pos - from > 1e-3;
  const to = Math.min(n, from + O.count + (part ? 1 : 0));
  for (const s of [...slots.values()]) if (s.i < from || s.i >= to) dropSlot(s);
  for (let i = from; i < to; i++) {
    const s = slots.get(i) || makeSlot(i);
    const at = i - pos, a = at * step, deg = (a * 180) / Math.PI;
    const show = Math.max(0, Math.min(1, at < 0 ? 1 + at : at > O.count - 1 ? O.count - at : 1));
    s.edge.setAttribute('transform', `translate(0 ${depth}) rotate(${deg} ${R} ${R})`);
    s.top.setAttribute('transform', `rotate(${deg} ${R} ${R})`);
    s.lip.style.opacity = s.face.style.opacity = show;
    s.face.style.pointerEvents = show < 0.5 ? 'none' : '';
    if (s.chip) {
      s.chip.style.opacity = show;
      s.chip.style.transform = `translate(${R + mid * Math.sin(a)}px, ${R - mid * Math.cos(a)}px)`;
    }
  }
  $('less').disabled = goal <= 0;
  $('more').disabled = goal >= last();
}

// ---------- words ----------
// A name in two parts, so the ending still shows when the rest is too long. Folders have none.
function split(f) {
  const dot = f.folder ? -1 : f.name.lastIndexOf('.');
  return dot > 0 && f.name.length - dot <= 12 ? [f.name.slice(0, dot), f.name.slice(dot)] : [f.name, ''];
}
// On its slice: ".png". A long one is cut to fit.
const ending = (f) => { const e = split(f)[1].toLowerCase(); return f.folder ? 'folder' : e.length > 6 ? `${e.slice(0, 5)}…` : e; };
function ago(t) {
  const m = (Date.now() - t) / 60000;
  if (m < 1) return 'just now';
  if (m < 60) return `${Math.floor(m)} min ago`;
  if (m < 60 * 24) return `${Math.floor(m / 60)} hr ago`;
  if (m < 60 * 24 * 7) { const d = Math.floor(m / 1440); return d === 1 ? 'yesterday' : `${d} days ago`; }
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(m > 60 * 24 * 300 ? { year: 'numeric' } : {}) });
}
const big = (n) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);
// Whichever happened last, or what the wheel is ordered by.
function when(f) {
  const came = O.order === 'added' || (O.order !== 'edited' && f.added >= f.edited - 2000);
  return came ? `${f.downloads ? 'downloaded' : 'added'} ${ago(f.added)}` : `edited ${ago(f.edited)}`;
}
// Only there when it has something to say: a file you're pointing at, or why there are none.
function label() {
  const f = files?.find((x) => x.path === hot);
  let name = null, sub = '';
  if (!O.trusted) { name = ['Grab needs Accessibility', '']; sub = 'To carry files on your pointer'; }
  else if (f) { name = split(f); sub = `${f.where}, ${O.order === 'size' && !f.folder ? big(f.size) : when(f)}`; }
  else if (files && !files.length) { name = ['No files here', '']; sub = O.anywhere ? 'Add a folder on Grab’s page in Pane' : 'Its folders are off on Grab’s page in Pane'; }
  $('label').classList.toggle('show', !!name);
  if (!name) return; // the old words stay while it fades
  const [b, small] = $('label').children;
  b.children[0].textContent = name[0];
  b.children[1].textContent = name[1];
  small.textContent = sub;
}
function doneKey() {
  const n = picked.size;
  done.classList.toggle('ready', !!n || !O.trusted);
  done.firstElementChild.textContent = !O.trusted ? 'Allow access' : n ? `Grab ${n}` : 'Grab';
  done.setAttribute('aria-label', n ? `Grab ${n} file${n === 1 ? '' : 's'}` : 'Grab. Pick a file first');
}

// ---------- turning ----------
let frame = 0, before = 0;
function turn(to) {
  goal = clamp(to);
  if (calm) pos = goal;
  if (!frame) { before = performance.now(); frame = requestAnimationFrame(move); }
  label();
}
function move(now) {
  const dt = Math.min(50, now - before);
  before = now;
  ring.classList.remove('enter'); // a file that arrives by turning shouldn't also spring in
  pos += (goal - pos) * (1 - Math.exp(-dt / 75));
  const there = Math.abs(goal - pos) < 0.002;
  if (there) pos = goal;
  draw();
  under(); // the ring moved, so something else may be under the pointer
  frame = there ? 0 : requestAnimationFrame(move);
}
// Scrolling turns it freely, and it settles on a whole file once you stop.
let settle = 0;
addEventListener('wheel', (e) => {
  e.preventDefault();
  const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  turn(goal + d / 70);
  clearTimeout(settle);
  settle = setTimeout(() => turn(Math.round(goal)), 110);
}, { passive: false });
// The arrows turn it all the way round, to the next ones. Held, they keep going.
for (const [id, dir] of [['less', -1], ['more', 1]]) {
  const b = $(id);
  let t = 0;
  const go = () => { turn(Math.round(goal) + dir * O.count); if (b.disabled) clearTimeout(t); };
  b.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || b.disabled) return;
    go();
    const again = () => { go(); t = setTimeout(again, 260); };
    t = setTimeout(again, 450);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => clearTimeout(t));
}

// ---------- the pointer ----------
const mouse = { x: -1, y: -1 };
let solid = null;
function under() {
  if (mouse.x < 0) return;
  const e = document.elementFromPoint(mouse.x, mouse.y);
  const i = e?.dataset?.i;
  const now = i != null ? files[i]?.path : e?.closest?.('#hub') ? 'hub' : null;
  if (now !== hot) { hot = now; markAll(); label(); }
  // The disc and the key are the wheel's; around them, clicks go to whatever is underneath.
  const c = ring.getBoundingClientRect();
  const on = Math.hypot(mouse.x - (c.left + R), mouse.y - (c.top + R)) <= R + depth || !!e?.closest?.('#key');
  if (on !== solid) { solid = on; scrawl.send('grab:solid', on); }
}
addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; under(); });
document.documentElement.addEventListener('mouseleave', () => { mouse.x = mouse.y = -1; if (hot) { hot = null; markAll(); label(); } });

// A slice presses in as the button goes down, and stays in once it's picked.
let downOn = null;
const press = (i, on) => { const s = slots.get(Number(i)); for (const e of [s?.face, s?.chip]) e?.classList.toggle('down', on); };
addEventListener('pointerdown', (e) => {
  const i = e.target.dataset?.i;
  if (e.button !== 0 || i == null) return;
  downOn = i;
  press(i, true);
});
addEventListener('pointerup', (e) => {
  if (downOn == null) return;
  const i = downOn;
  downOn = null;
  press(i, false);
  const f = files[i];
  // Let go where it was pressed, even if the ring turned a little meanwhile.
  if (!f || e.target.dataset?.i !== i) return;
  if (picked.has(f.path)) picked.delete(f.path); else picked.set(f.path, f);
  markAll();
  doneKey();
});

// ---------- finishing ----------
let over = false;
function finish(paths) {
  if (over) return;
  over = true;
  scrawl.send('grab:finish', paths);
}
$('hub').addEventListener('click', () => { if (!over) { over = true; scrawl.send('grab:exit'); } });
done.addEventListener('click', () => {
  if (!O.trusted) { scrawl.send('perm:open'); scrawl.send('grab:exit'); return; }
  if (picked.size) finish([...picked.keys()]);
  else done.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(-2px)' }, { transform: 'translateX(0)' }], { duration: 320, easing: 'ease-out' });
});
// The held key was let go: the files you clicked, or else the one under the pointer.
scrawl.on('grab:release', () => {
  if (over) return;
  const f = files?.find((x) => x.path === hot);
  if (hot === 'hub' || !O?.trusted) { over = true; scrawl.send('grab:exit'); } else finish(picked.size ? [...picked.keys()] : f ? [f.path] : []);
});
scrawl.on('grab:leave', () => { over = true; document.body.classList.add('leave'); });

// ---------- files ----------
function show(list) {
  const same = files && list.length === files.length && list.every((f, i) => f.path === files[i].path && f.edited === files[i].edited);
  if (same) return;
  const first = !files;
  files = list;
  // Anything picked that's gone meanwhile is let go of.
  for (const p of picked.keys()) if (!list.some((f) => f.path === p)) picked.delete(p);
  for (const s of [...slots.values()]) dropSlot(s);
  if (!first) ring.classList.remove('enter');
  goal = clamp(Math.round(goal)); pos = goal;
  draw(); label(); doneKey(); under();
}
let waiting = null; // files that came before the page was ready
scrawl.on('grab:files', (list) => { if (O) show(list); else waiting = list; });
scrawl.invoke('grab:init').then((o) => {
  if (!o) return;
  O = o;
  layOut();
  if (waiting || o.files) show(waiting || o.files); else { draw(); label(); doneKey(); }
});
