// Hide's wheel: what to draw with, what they see, and putting it all back. Cut and moved like Scrawl's (base.css).
const NAMES = { box: 'Box', oval: 'Oval', brush: 'Brush', eraser: 'Eraser', peek: 'What they see', clear: 'Show everything again' };
const ITEMS = Object.keys(NAMES), NEEDS = new Set(['eraser', 'peek', 'clear']); // these need something to be hidden
const ring = document.getElementById('ring'), name = document.getElementById('name');
let info = null, svg = null, hot = null, solid = null, over = false;

function build() {
  const R = info.size, r = R * 0.4, depth = Math.max(3, Math.round(R * 0.055)), hub = r - Math.max(4, R * 0.07), c = R + 4, box = R * 2 + depth + 8, gap = Math.max(2.2, R * 0.03), span = (Math.PI * 2) / ITEMS.length;
  const pt = (rad, a) => `${(c + rad * Math.cos(a)).toFixed(2)},${(c + rad * Math.sin(a)).toFixed(2)}`;
  const icon = (id, x, y, size, cls) => `<g transform="translate(${(x - size / 2).toFixed(2)} ${(y - size / 2).toFixed(2)}) scale(${(size / 24).toFixed(4)})"><g class="${cls}" data-icon="${id}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="24" height="24" fill="none" stroke="none"/>${HIDE_ICONS[id]}</g></g>`;
  const slices = ITEMS.map((id, i) => {
    const s = -Math.PI / 2 - span / 2 + i * span, e = s + span, mid = s + span / 2, ir = (R + r) / 2;
    const d = `M${pt(R, s + gap / R)}A${R},${R} 0 0 1 ${pt(R, e - gap / R)}L${pt(r, e - gap / r)}A${r},${r} 0 0 0 ${pt(r, s + gap / r)}Z`;
    const inHand = info.hand === id ? `<circle class="act" cx="${(c + (R - depth - 3) * Math.cos(mid)).toFixed(2)}" cy="${(c + (R - depth - 3) * Math.sin(mid)).toFixed(2)}" r="${Math.max(2.4, R * 0.03).toFixed(2)}"/>` : '';
    return `<g class="slice${NEEDS.has(id) && !info.any ? ' off' : ''}${inHand ? ' in' : ''}" data-id="${id}" style="--i:${i}"><path class="edge" d="${d}" transform="translate(0 ${depth})"/><g class="face"><path class="top" d="${d}"/>${icon(id, c + ir * Math.cos(mid), c + ir * Math.sin(mid), R * 0.26, 'ico')}${inHand}</g></g>`;
  }).join('');
  ring.innerHTML = `<svg class="wheel enter" width="${box}" height="${box}" viewBox="0 0 ${box} ${box}" style="--cx:${c}px;--cy:${c}px;--press:${depth * 0.7}px" role="img" aria-label="Hide’s wheel"><g class="wheel-body">${slices}</g>` +
    `<g class="hub"><circle class="hub-edge" cx="${c}" cy="${c + depth * 0.7}" r="${hub}"/><g class="hub-face"><circle class="hub-top" cx="${c}" cy="${c}" r="${hub}"/>${ITEMS.map((id) => icon(id, c, c, Math.max(14, hub * 1.05), 'hub-ico')).join('')}</g></g></svg>`;
  svg = ring.firstChild;
  svg.geo = { R, hub, span };
  mark();
}
// What's under the pointer: an item, 'middle', or null off the wheel. A held wheel reaches as far as you like, so a flick will do.
function under(x, y) {
  const b = svg.getBoundingClientRect(), { R, hub, span } = svg.geo, dx = x - b.left - R - 4, dy = y - b.top - R - 4, d = Math.hypot(dx, dy);
  if (d < hub + 2) return 'middle';
  if (d > R + 6 && !info.held) return null;
  const t = (Math.atan2(dy, dx) + Math.PI / 2 + span / 2 + Math.PI * 4) % (Math.PI * 2);
  return ITEMS[Math.min(ITEMS.length - 1, Math.floor(t / span))];
}
const off = (id) => NEEDS.has(id) && !info.any;
function mark() {
  const shown = NAMES[hot] ? hot : hot === 'middle' ? info.hand : null;
  svg.querySelectorAll('.slice').forEach((g) => g.classList.toggle('hot', g.dataset.id === hot && !off(hot)));
  svg.querySelectorAll('.hub-ico').forEach((g) => { g.classList.toggle('on', g.dataset.icon === shown); g.classList.toggle('dim', hot === 'middle' || off(shown)); });
  svg.querySelector('.hub').classList.toggle('hot', hot === 'middle' && !!info.hand);
  const words = NAMES[hot] ? (off(hot) ? 'Nothing’s hidden yet' : NAMES[hot]) : hot === 'middle' && info.hand ? 'Put it down' : '';
  if (words) name.textContent = words;
  name.classList.toggle('show', !!words);
}
addEventListener('mousemove', (e) => {
  if (!svg || over) return;
  const now = under(e.clientX, e.clientY);
  const on = !!now && Math.hypot(e.clientX - innerWidth / 2, e.clientY - svg.geo.R - 8) <= svg.geo.R + 6;
  if (on !== solid) { solid = on; scrawl.send('hide:solid', on); }
  if (now !== hot) { hot = now; mark(); }
});
document.documentElement.addEventListener('mouseleave', () => { if (svg && !info.held && hot) { hot = null; mark(); } });
function choose(id) {
  if (over || !id) return;
  if (off(id)) { svg.querySelector(`[data-id="${id}"]`).animate([{ translate: '0' }, { translate: '-4px' }, { translate: '3px' }, { translate: '0' }], { duration: 260 }); return; }
  over = true;
  svg.querySelector(`[data-id="${id}"]`)?.classList.add('picked');
  scrawl.send('hide:pick', id);
}
addEventListener('mousedown', (e) => { if (svg && e.button === 0) { hot = under(e.clientX, e.clientY); mark(); } });
addEventListener('mouseup', (e) => { if (svg && e.button === 0) choose(under(e.clientX, e.clientY)); });
// The key was let go: what you're pointing at, or nothing if you never moved.
scrawl.on('hide:release', () => { if (over || !svg) return; if (hot && hot !== 'middle' && !off(hot)) choose(hot); else { over = true; scrawl.send('hide:pick', 'keep'); } });
scrawl.on('hide:leave', () => { over = true; document.body.classList.add('leave'); svg?.classList.remove('enter'); svg?.classList.add('leave'); });
scrawl.invoke('hide:wheel').then((i) => { if (i) { info = i; build(); } });
