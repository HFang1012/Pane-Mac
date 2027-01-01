// Dragging things into order, for the board's pads and the list on Cue's page. The one you hold follows the pointer and the
// others slide out of its way. Loaded by both (on the page, page.js brings it).
//   const s = cueSort({ home, scroller, cells: () => [elements, in order], idOf, moved(ids), dropped(ids) })
//   s.start(event, element)   from a pointerdown. It's a drag once it has gone a few pixels: a click stays a click.
//   s.nudge(element, by)      one place along, from the keyboard
window.cueSort = ({ home, scroller, cells, idOf, moved = () => {}, dropped }) => {
  const EASE = 'cubic-bezier(0.2, 0.9, 0.3, 1.15)', still = matchMedia('(prefers-reduced-motion: reduce)');
  let d = null; // { el, pointer, x, y, gx, gy, going, was, frame }
  const ids = () => cells().map(idOf);
  const glides = new WeakMap(); // element -> its slide
  function glide(el, x, y, ms = 260) {
    glides.get(el)?.cancel();
    if (still.matches || (Math.abs(x) < 0.5 && Math.abs(y) < 0.5)) return;
    glides.set(el, el.animate([{ translate: `${x}px ${y}px` }, { translate: '0 0' }], { duration: ms, easing: EASE }));
  }
  // Puts one somewhere else in the row, and slides the others from where they were seen to where they now go.
  function put(el, to) {
    const all = cells(), from = all.indexOf(el), rest = all.filter((c) => c !== el);
    if (to === from) return;
    const seen = new Map(rest.map((c) => [c, c.getBoundingClientRect()]));
    if (to > from) all[to].after(el); else all[to].before(el);
    for (const [c, r] of seen) {
      glides.get(c)?.cancel();
      const now = c.getBoundingClientRect();
      glide(c, r.left - now.left, r.top - now.top);
    }
    moved(ids());
  }
  // Where it lies when nothing holds it.
  function rest(el) {
    const t = el.style.translate;
    el.style.translate = '';
    const r = el.getBoundingClientRect();
    el.style.translate = t;
    return r;
  }
  function follow() {
    const { el } = d, r = rest(el);
    const x = d.x - d.gx, y = d.y - d.gy;
    // Each place by how the page is laid out, not by where a slide has it just now.
    let best = el, near = Infinity;
    for (const c of cells()) {
      const far = Math.hypot(r.left + c.offsetLeft - el.offsetLeft - x, r.top + c.offsetTop - el.offsetTop - y);
      if (far < near - (c === el ? 0 : 0.5)) { near = far; best = c; }
    }
    if (best !== el) put(el, cells().indexOf(best));
    const at = best === el ? r : rest(el);
    el.style.translate = `${x - at.left}px ${y - at.top}px`;
  }
  // Held near an edge, the list moves along.
  function roll() {
    if (!d?.going) return;
    const r = scroller.getBoundingClientRect(), edge = 34, by = d.y < r.top + edge ? d.y - r.top - edge : d.y > r.bottom - edge ? d.y - r.bottom + edge : 0;
    const was = scroller.scrollTop;
    if (by) scroller.scrollTop += Math.sign(by) * Math.min(9, Math.ceil(Math.abs(by) / 4));
    if (scroller.scrollTop !== was) follow();
    d.frame = requestAnimationFrame(roll);
  }
  function move(e) {
    if (!d || e.pointerId !== d.pointer) return;
    d.x = e.clientX;
    d.y = e.clientY;
    if (!d.going) {
      if (Math.hypot(d.x - d.x0, d.y - d.y0) < 5) return;
      d.going = true;
      try { home.setPointerCapture(d.pointer); } catch {} // home never moves, so letting go outside the window still counts
      glides.get(d.el)?.cancel();
      d.el.classList.add('held');
      home.classList.add('sorting');
      d.frame = requestAnimationFrame(roll);
    }
    follow();
  }
  function end(keep) {
    const o = d;
    if (!o) return;
    if (o.going && !keep) o.was.forEach((id, i) => { const c = cells().find((x) => idOf(x) === id); if (c) put(c, i); });
    d = null;
    for (const [k, f] of hears) removeEventListener(k, f, true);
    if (!o.going) return;
    cancelAnimationFrame(o.frame);
    const r = o.el.getBoundingClientRect();
    o.el.style.translate = '';
    o.el.classList.remove('held');
    home.classList.remove('sorting');
    const now = o.el.getBoundingClientRect();
    glide(o.el, r.left - now.left, r.top - now.top, 340);
    if (keep && ids().join() !== o.was.join()) dropped(ids());
  }
  const hears = [['pointermove', move], ['pointerup', () => end(true)], ['pointercancel', () => end(false)], ['blur', (e) => { if (e.target === window) end(false); }]];
  return {
    start(e, el) {
      if (e.button !== 0 || e.ctrlKey || d) return;
      const r = el.getBoundingClientRect();
      d = { el, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, gx: e.clientX - r.left, gy: e.clientY - r.top, going: false, was: ids() };
      for (const [k, f] of hears) addEventListener(k, f, true);
    },
    nudge(el, by) {
      const to = cells().indexOf(el) + by;
      if (d || to < 0 || to >= cells().length) return;
      const r = el.getBoundingClientRect();
      put(el, to);
      const now = el.getBoundingClientRect();
      glide(el, r.left - now.left, r.top - now.top);
      el.scrollIntoView({ block: 'nearest' });
      dropped(ids());
    },
    cancel: () => { const had = !!d?.going; end(false); return had; },
    // What main.js says while one is held, in the order it's being put in.
    keep: (list) => { if (!d?.going) return list; const at = new Map(ids().map((id, i) => [id, i])); return [...list].sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9)); },
  };
};
