// Picking what a screenshot shows, on a photo of the screen (Windows only; see win-ui.js).
const $ = (id) => document.getElementById(id);
const hole = $('hole'), size = $('size'), photo = $('photo');
let frames = [], from = null, box = null, over = null, done = false;

const put = (r) => { hole.style.left = `${r.x}px`; hole.style.top = `${r.y}px`; hole.style.width = `${r.w}px`; hole.style.height = `${r.h}px`; };
const clip = (f) => { const x = Math.max(0, f.x), y = Math.max(0, f.y); return { x, y, w: Math.min(innerWidth, f.x + f.w) - x, h: Math.min(innerHeight, f.y + f.h) - y }; };

// The window under the pointer lights up. Over the desktop, it's the whole screen.
function point(x, y) {
  const f = frames.find((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) || { x: 0, y: 0, w: innerWidth, h: innerHeight };
  if (over === f) return;
  hole.classList.toggle('window', !!over);
  over = f;
  put(clip(f));
  hole.classList.add('on');
}
function drag(e) {
  const x = Math.max(0, Math.min(innerWidth, e.clientX)), y = Math.max(0, Math.min(innerHeight, e.clientY));
  if (!box && Math.hypot(x - from.x, y - from.y) < 5) return;
  box = { x: Math.min(x, from.x), y: Math.min(y, from.y), w: Math.abs(x - from.x), h: Math.abs(y - from.y) };
  hole.classList.remove('window');
  put(box);
  size.textContent = `${Math.round(box.w * devicePixelRatio)} × ${Math.round(box.h * devicePixelRatio)}`;
  size.classList.add('on');
  size.style.left = `${Math.min(box.x, innerWidth - 110)}px`;
  size.style.top = `${box.y + box.h + 34 < innerHeight ? box.y + box.h + 10 : box.y + box.h - 32}px`;
}
function finish(r) {
  if (done) return;
  done = true;
  scrawl.send('snip:done', r);
}
addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return finish(null);
  from = { x: e.clientX, y: e.clientY };
  document.body.classList.add('busy');
  document.body.setPointerCapture(e.pointerId);
});
addEventListener('pointermove', (e) => { if (done) return; if (from) drag(e); else point(e.clientX, e.clientY); });
addEventListener('pointerup', (e) => { if (from && e.button === 0) finish(box || clip(over || { x: 0, y: 0, w: innerWidth, h: innerHeight })); });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('keydown', (e) => { if (e.key === 'Escape') finish(null); });
// Off to another screen: this one has nothing picked.
document.addEventListener('mouseleave', () => { if (!from && !done) { over = null; hole.classList.remove('on', 'window'); put({ x: 0, y: 0, w: 0, h: 0 }); } });

scrawl.on('snip:go', () => requestAnimationFrame(() => document.body.classList.add('go')));
scrawl.on('snip:leave', () => { hole.remove(); size.remove(); document.body.classList.remove('go'); document.body.classList.add('leave'); });
(async () => {
  const s = await scrawl.invoke('snip:init');
  if (!s) return;
  frames = s.frames;
  photo.src = s.photo;
  try { await photo.decode(); } catch {}
  requestAnimationFrame(() => scrawl.send('snip:ready'));
})();
