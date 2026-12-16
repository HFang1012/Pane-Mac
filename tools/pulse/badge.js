// Pulse's badge: a small label at the top of the screen saying what Pulse is doing. tools/pulse/main.js sends what to
// show ('pulse:badge'), or null to put it away. It never takes a click.
const tag = document.getElementById('tag');
let st = null, tick = null;

const fmt = (n) => n.toLocaleString('en-US');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const keys = (list) => list.map((s) => `<kbd>${esc(s)}</kbd>`).join('');
// How fast it's going, in words: "20 a second", "one every 5 seconds".
function pace(ms) {
  if (ms < 1000) { const n = 1000 / ms; return `${n >= 10 ? Math.round(n) : +n.toFixed(1)} a second`; }
  const s = ms / 1000;
  if (s < 60) return `every ${+s.toFixed(1)} s`;
  return `every ${+(s / 60).toFixed(1)} min`;
}

function draw() {
  if (!st) { tag.classList.add('away'); return; }
  let html = '';
  if (st.kind === 'pick') {
    html = '<div class="line"><span class="led wait"></span><b>Click the spot Pulse should click</b></div><div class="foot"><kbd>esc</kbd> or a right-click cancels</div>';
  } else if (st.kind === 'power') {
    html = `<div class="line"><span class="led${st.on ? '' : ' off'}"></span><b>${st.on ? 'Pulse is on' : 'Pulse is off'}</b></div>` +
      `<div class="foot">${st.on ? 'Your profile keys start clicking.' : 'Your keys work as normal.'}${st.master.length ? ` ${keys(st.master)} turns it ${st.on ? 'off' : 'on'}.` : ''}</div>`;
  } else {
    const shown = st.list.slice(0, 3);
    html = shown.map((r) => {
      if (r.state === 'wait') {
        const left = Math.max(0, Math.ceil((r.at + r.ms - Date.now()) / 1000));
        return `<div class="line"><span class="led wait"></span><b>${esc(r.name)}</b><span class="n">starts in ${left}</span></div>`;
      }
      const beat = Math.max(220, Math.min(1200, r.rate)); // the light keeps to the rate, slowed so it can be seen
      return `<div class="line"><span class="led blink" style="--beat:${beat}ms"></span><b>${esc(r.name)}</b><span class="n">${fmt(r.n)}, ${pace(r.rate)}</span></div>`;
    }).join('');
    if (st.list.length > shown.length) html += `<div class="foot">and ${st.list.length - shown.length} more</div>`;
    if (st.esc) html += '<div class="foot"><kbd>esc</kbd> stops clicking</div>';
  }
  // Only rebuilt when the words change, so the dots keep their beat.
  if (tag.dataset.html !== html) { tag.innerHTML = html; tag.dataset.html = html; }
  tag.classList.remove('away');
}

scrawl.on('pulse:badge', (s) => {
  st = s;
  clearInterval(tick);
  // A countdown ticks by itself between counts.
  if (st?.kind === 'runs' && st.list.some((r) => r.state === 'wait')) tick = setInterval(draw, 250);
  draw();
});
