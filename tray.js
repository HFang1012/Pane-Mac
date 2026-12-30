// Pane's menu by the clock on Windows: turn tools on and off, and start the ones you'd click for (see win-ui.js).
const $ = (id) => document.getElementById(id);
const list = $('list');

function row(t, k) {
  const el = document.createElement('div');
  el.dataset.id = t.id;
  el.dataset.theme = Tools.find(t.id)?.theme || 'away'; // each tool in its own colors
  el.style.setProperty('--k', k);
  el.innerHTML = `<div class="row"><span class="g">${Tools.glyph(t.id, 22)}</span><span class="name"></span><button class="sw" role="switch"></button></div><div class="more"></div>`;
  el.querySelector('.name').textContent = t.name;
  const sw = el.querySelector('.sw');
  sw.setAttribute('aria-label', `${t.name} on or off`);
  sw.addEventListener('click', () => { // moves at once; the answer comes back as a new state
    const on = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', on);
    el.classList.toggle('off', !on);
    scrawl.send('tray:on', t.id, on);
  });
  return el;
}
function button(t, m) {
  const b = document.createElement('button');
  b.className = `do${m.checked ? ' on' : ''}`;
  b.textContent = Platform.say(m.label);
  b.title = b.textContent;
  b.disabled = m.off;
  b.addEventListener('click', () => scrawl.send('tray:do', 'item', t.id, m.at, m.label));
  return b;
}
function draw(s) {
  $('version').textContent = s.version;
  $('note').hidden = !s.note;
  const ids = s.tools.map((t) => t.id).join();
  if (list.dataset.ids !== ids) { list.dataset.ids = ids; list.replaceChildren(...s.tools.map(row)); }
  for (const t of s.tools) {
    const el = list.querySelector(`[data-id="${t.id}"]`);
    el.className = `tool${t.on ? '' : ' off'}`;
    el.querySelector('.sw').setAttribute('aria-checked', t.on);
    // One thing to do sits beside the name; more go under it.
    const key = JSON.stringify(t.items);
    if (el.dataset.items === key) continue;
    el.dataset.items = key;
    el.querySelector('.row .do')?.remove();
    const more = el.querySelector('.more');
    more.replaceChildren();
    const beside = t.items.length === 1 && t.items[0].label.length < 24;
    more.hidden = beside || !t.items.length;
    if (beside) el.querySelector('.sw').before(button(t, t.items[0]));
    else more.append(...t.items.map((m) => button(t, m)));
  }
  scrawl.send('tray:fit', $('wrap').offsetHeight);
}

scrawl.on('tray:open', (s) => {
  document.body.classList.remove('leave', 'drawn', 'open');
  draw(s);
  void document.body.offsetWidth; // so it plays from the start each time
  document.body.classList.add('open');
  setTimeout(() => document.body.classList.add('drawn'), 700);
});
scrawl.on('tray:state', draw);
scrawl.on('tray:leave', () => document.body.classList.add('leave'));
for (const b of document.querySelectorAll('[data-do]')) b.addEventListener('click', () => scrawl.send('tray:do', b.dataset.do));
addEventListener('keydown', (e) => { if (e.key === 'Escape') scrawl.send('tray:close'); });
addEventListener('contextmenu', (e) => e.preventDefault());
document.body.addEventListener('pointerenter', () => scrawl.send('tray:stay'));
// The page is a little bigger than the card you see: a click beside it is a click outside it.
addEventListener('pointerdown', (e) => { if (!e.target.closest('.card')) scrawl.send('tray:close'); });
