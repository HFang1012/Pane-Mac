// The tool button in the top-right corner: pick which of Pane's tools the window shows.
const switchBtn = document.getElementById('switchBtn');
const switchMenu = document.getElementById('switchMenu');
const PAGES = { scrawl: document.getElementById('page'), away: document.getElementById('awayPage'), spin: document.getElementById('spinPage'), jot: document.getElementById('jotPage'), tweak: document.getElementById('tweakPage'), debug: document.getElementById('debugPage'), more: document.getElementById('morePage') };
// Where every tool stands (main.js, toolList): [{ id, state: 'in' | 'out' | 'getting' | 'leaving', on, progress, error, size, note }]
let toolStates = [];
const stateOf = (id) => toolStates.find((t) => t.id === id) || { id, state: 'out' };
const inPane = (id) => ['in', 'leaving'].includes(stateOf(id).state);
const pageInfo = (id) => (id === 'more' ? Tools.MORE : Tools.find(id));
let currentPage = null;

// Each tool that's in Pane: its glyph on a tile, name, one line about it, and a tick on the open one. More comes last.
function renderMenu() {
  const list = [...Tools.TOOLS.filter((t) => inPane(t.id)), Tools.MORE];
  const key = list.map((t) => t.id).join();
  if (switchMenu.dataset.key === key) return;
  switchMenu.dataset.key = key;
  switchMenu.querySelectorAll('.tool-item').forEach((b) => b.remove());
  list.forEach((t, k) => {
    const b = document.createElement('button');
    b.className = `tool-item${t.id === 'more' ? ' more' : ''}`;
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', t.id === currentPage);
    b.dataset.tool = t.id;
    b.style.setProperty('--k', k);
    b.innerHTML = `<span class="tile-glyph">${Tools.glyph(t.id, 24)}</span><span><b>${t.name}</b><small>${t.blurb}</small></span>` +
      '<span class="tick" aria-hidden="true"><svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 5.2l2 2L8 3" fill="none" stroke="#FBF8F3" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    b.addEventListener('click', () => { closeSwitcher(true); showPage(t.id, true); });
    switchMenu.appendChild(b);
  });
}
// Windows: the window has no title bar, so it draws its own buttons.
document.getElementById('winMin').addEventListener('click', () => scrawl.send('window:do', 'minimize'));
document.getElementById('winClose').addEventListener('click', () => scrawl.send('window:do', 'close'));
const items = () => [...switchMenu.querySelectorAll('.tool-item')];

function openSwitcher() {
  switchMenu.classList.add('open');
  document.body.classList.add('menu-open');
  switchBtn.setAttribute('aria-expanded', 'true');
  const pick = items().find((b) => b.dataset.tool === currentPage) || items()[0];
  pick.focus({ preventScroll: true });
  // In a short window the menu scrolls: bring the open tool into view inside it, without moving the page.
  switchMenu.scrollTop = 0;
  if (pick.offsetTop + pick.offsetHeight > switchMenu.clientHeight) switchMenu.scrollTop = pick.offsetTop + pick.offsetHeight - switchMenu.clientHeight + 8;
}
function closeSwitcher(refocus = false) {
  if (!switchMenu.classList.contains('open')) return;
  switchMenu.classList.remove('open');
  document.body.classList.remove('menu-open');
  switchBtn.setAttribute('aria-expanded', 'false');
  if (refocus) switchBtn.focus({ preventScroll: true });
}
switchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (switchMenu.classList.contains('open')) closeSwitcher();
  else openSwitcher();
});
addEventListener('pointerdown', (e) => { if (!e.target.closest('#switcher')) closeSwitcher(); });
addEventListener('blur', () => closeSwitcher());
switchMenu.addEventListener('keydown', (e) => {
  const list = items(), i = list.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); closeSwitcher(true); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus();
  }
});

// The button's label rolls over to the new tool's name.
function labelButton(id, animate) {
  const t = pageInfo(id);
  const name = document.getElementById('swName');
  document.getElementById('swGlyph').innerHTML = Tools.glyph(id, 16);
  switchBtn.setAttribute('aria-label', `Tool: ${t.name}. Switch tools`);
  if (!animate) { name.textContent = t.name; return; }
  name.classList.add('out');
  setTimeout(() => { name.textContent = t.name; name.classList.remove('out'); }, 140);
}

function showPage(id, animate) {
  if (!PAGES[id] || id === currentPage || (id !== 'more' && !inPane(id))) return;
  const from = PAGES[currentPage];
  const to = PAGES[id];
  currentPage = id;
  // Each tool wears its own theme: the whole window recolors as you switch.
  const tool = pageInfo(id);
  document.documentElement.dataset.theme = tool.theme;
  scrawl.send('window:bg', tool.bg);
  items().forEach((b) => b.setAttribute('aria-checked', b.dataset.tool === id));
  labelButton(id, animate);
  if (typeof cancelAwayListening === 'function') cancelAwayListening();
  if (typeof cancelJotListening === 'function') cancelJotListening();
  cancelShortcuts();
  if (listening) { stopListening(); scrawl.send('bind:cancel'); } // a held key being chosen on the page you're leaving
  if (S && S.page !== id) save({ page: id });
  if (id !== 'more') moreShown(false);
  if (!animate || !from) {
    for (const p of Object.values(PAGES)) p.hidden = p !== to;
    if (id === 'more') moreShown(true);
    fit();
    return;
  }
  // Old page sinks away and the new one rises in.
  from.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(8px) scale(0.985)' }], { duration: 140, easing: 'ease-in', fill: 'forwards' })
    .finished.then(() => {
      from.getAnimations().forEach((a) => a.cancel());
      from.hidden = true;
      to.hidden = false;
      if (id === 'more') moreShown(true);
      fit();
      to.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 520, easing: SMOOTH_EASE });
      to.querySelectorAll('.card, .keycap, .brand .mark').forEach((el, i) =>
        el.animate([{ transform: 'translateY(10px) scale(0.92)' }, { transform: 'none' }], { duration: 560, delay: 40 + i * 30, easing: BOUNCY, fill: 'backwards' }));
    });
}
const SMOOTH_EASE = getComputedStyle(document.documentElement).getPropertyValue('--smooth').trim();

// ---------- one window size for every page ----------
// The window is as tall as the tallest page (and never shorter than the "Show me how" sheet needs),
// so switching tools never resizes it. It grows right away when a page's content grows, and shrinks
// back (a moment later, once things settle) when content goes away, like the Accessibility banner
// folding up after access is granted.
const DEMO_ROOM = 580;
let windowH = 0;
let fitFrame = 0;
let shrinkTimer = 0;
function naturalHeight(p) {
  // Measure every page as if it were showing, without painting the hidden ones.
  const hidden = p.hidden;
  p.hidden = false;
  p.style.cssText += ';position:absolute;visibility:hidden;min-height:0';
  const h = p.offsetHeight;
  p.style.position = p.style.visibility = p.style.minHeight = '';
  p.hidden = hidden;
  return h;
}
function tallest() { return Math.max(DEMO_ROOM, ...Object.entries(PAGES).filter(([id]) => id === 'more' || inPane(id)).map(([, p]) => naturalHeight(p))); }
function fit() {
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(() => {
    const h = tallest();
    if (h > windowH) {
      clearTimeout(shrinkTimer);
      windowH = h;
      scrawl.send('window:fit', h, false);
    } else if (h < windowH) {
      // Wait out a collapse animation, then shrink once, smoothly.
      clearTimeout(shrinkTimer);
      shrinkTimer = setTimeout(() => {
        const now = tallest();
        if (now >= windowH) return;
        windowH = now;
        scrawl.send('window:fit', now, true);
      }, 450);
    }
  });
}
const ro = new ResizeObserver(() => fit());

// ---------- dragging an edge or corner ----------
// The strips in settings.html: hold and drag, and the main process moves that edge (or both edges of a corner) with the pointer.
document.querySelectorAll('.grip').forEach((g) => {
  g.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    g.setPointerCapture(e.pointerId);
    scrawl.send('window:edge', 'start', g.dataset.edge, e.screenX, e.screenY);
    const move = (m) => scrawl.send('window:edge', 'move', g.dataset.edge, m.screenX, m.screenY);
    const up = () => {
      g.removeEventListener('pointermove', move);
      g.removeEventListener('pointerup', up);
      g.removeEventListener('pointercancel', up);
      scrawl.send('window:edge', 'end');
    };
    g.addEventListener('pointermove', move);
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  });
});
Object.values(PAGES).forEach((p) => ro.observe(p));

// Fill each brand mark with its tool's glyph, and give each tool's page its way out of Pane.
function dressPage(page) {
  page.querySelectorAll('.mark[data-glyph]').forEach((m) => { m.innerHTML = Tools.glyph(m.dataset.glyph, 22); });
  page.querySelectorAll('.version').forEach((v) => { v.textContent = paneVersion; });
  const tool = Tools.find(page.dataset.tool);
  const login = page.querySelector('.login-line');
  if (!tool || !login) return;
  const line = document.createElement('div');
  line.className = 'login-row';
  login.replaceWith(line);
  const b = document.createElement('button');
  b.className = 'take-out';
  b.textContent = `Remove ${tool.name}`;
  b.addEventListener('click', () => { b.blur(); openMore(tool.id, true); });
  line.append(login, b);
}
Object.values(PAGES).forEach(dressPage);

// On Windows the pointer in every demo is its white arrow (same size, same tip), and a shortcut's sign is a
// keyboard rather than ⌘.
function keySigns(root) {
  if (!Platform.isWin) return;
  for (const p of root.querySelectorAll('[role="radio"][data-mode="shortcut"] svg')) p.innerHTML = '<rect x="3" y="7" width="18" height="11" rx="3"/><path d="M7.5 11.5h.01M12 11.5h.01M16.5 11.5h.01M9 14.7h6"/>';
}
keySigns(document);
if (Platform.isWin) {
  document.getElementById('macCursor').innerHTML = '<path d="M2.6 2.2V17.6L6.3 14.1L8.7 19.9L11.4 18.8L9 13.2H14.2Z" fill="#fff" stroke="#111" stroke-width="1.15" stroke-linejoin="miter"/>';
}

// ---------- pages of downloaded tools ----------
// A downloaded tool brings its own page: page.html, page.css and page.js. page.js calls toolPage(id, setup);
// setup gets { on } to hear from the main process and returns { update, status, gone }.
const toolPages = new Map(); // id -> { page, style, script, api, hears }
const eachToolPage = (fn) => { for (const p of toolPages.values()) if (p.api) fn(p.api); };
const heard = new Set(); // channels already listened to: one listener each, whatever comes and goes
function toolPage(id, setup) {
  const p = toolPages.get(id);
  if (!p) return; // taken out again while it was loading
  p.api = setup({
    on: (channel, fn) => {
      p.hears.set(channel, fn);
      if (heard.has(channel)) return;
      heard.add(channel);
      scrawl.on(channel, (...args) => { for (const x of toolPages.values()) x.hears.get(channel)?.(...args); });
    },
  }) || {};
  if (S) { p.api.update?.(); p.api.status?.(); }
}
async function addToolPage(id) {
  const p = { page: null, style: null, script: null, api: null, hears: new Map() };
  toolPages.set(id, p);
  const parts = await scrawl.invoke('tools:page', id);
  if (!parts || toolPages.get(id) !== p) { if (toolPages.get(id) === p) toolPages.delete(id); return; }
  p.style = document.createElement('style');
  p.style.textContent = parts.css;
  document.head.appendChild(p.style);
  const box = document.createElement('div');
  box.innerHTML = parts.html;
  p.page = box.firstElementChild;
  Platform.localize(p.page);
  keySigns(p.page);
  p.page.hidden = true;
  document.getElementById('demo').before(p.page); // before the switcher, which has to stay last (see settings.html)
  PAGES[id] = p.page;
  dressPage(p.page);
  ro.observe(p.page);
  await new Promise((done) => {
    p.script = document.createElement('script');
    p.script.src = parts.script;
    p.script.onload = p.script.onerror = done;
    document.body.appendChild(p.script);
  });
}
function dropToolPage(id) {
  const p = toolPages.get(id);
  toolPages.delete(id);
  p?.api?.gone?.();
  if (p?.page) ro.unobserve(p.page);
  for (const el of [p?.page, p?.style, p?.script]) el?.remove();
  delete PAGES[id];
}
// Something was added, taken out, or is on its way.
async function toolsChanged(list) {
  toolStates = list;
  const coming = [];
  for (const t of Tools.TOOLS.filter((x) => !x.builtin)) {
    if (inPane(t.id) && !toolPages.has(t.id)) coming.push(addToolPage(t.id));
    if (!inPane(t.id) && toolPages.has(t.id)) { if (currentPage === t.id) showPage('more', false); dropToolPage(t.id); }
  }
  if (currentPage && currentPage !== 'more' && !inPane(currentPage)) showPage('more', true);
  renderMenu();
  renderMore();
  await Promise.all(coming);
  if (coming.length) { renderMore(); pollStatus(); }
  if (currentPage) fit();
}
scrawl.on('tools:changed', toolsChanged);
scrawl.on('page:show', (id) => showPage(id, true)); // Debug's gear, and More Tools… in the menu

// Called by settings.js once settings have loaded.
async function startSwitcher() {
  await toolsChanged(await scrawl.invoke('tools:list'));
  showPage(S.page in PAGES && (S.page === 'more' || inPane(S.page)) ? S.page : 'more', false);
  switchMenu.querySelectorAll('.tool-item').forEach((b) => b.setAttribute('aria-checked', b.dataset.tool === currentPage));
}
