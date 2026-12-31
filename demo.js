// "Show me how": a little screen that plays each tool step by step, pressing the same keys you've set.
const demoEl = document.getElementById('demo');
const stage = document.getElementById('stage');
const cursorEl = document.getElementById('stageCursor');
const inkSvg = document.getElementById('stageInk');
const inkPath = document.getElementById('stagePath');
const wheelBox = document.getElementById('stageWheel');
const keysEl = document.getElementById('demoKeys');
const stepEl = document.getElementById('demoStep');
const dotsEl = document.getElementById('demoDots');
document.getElementById('stageChip').innerHTML = Wheel.icon('pencil', 12);

let demoTool = null;
let demoRun = 0; // bumped on every restart or close, so stale timers do nothing
let demoTimers = [];
let demoFrame = 0;
let lastFocus = null;

const later = (ms, fn) => {
  const run = demoRun;
  demoTimers.push(setTimeout(() => { if (run === demoRun) fn(); }, ms));
};
function stopDemo() {
  demoRun++;
  cursorEl.querySelector('.sq-face')?.remove(); // Pointer's picture, the same way
  cursorEl.classList.remove('pointing');
  cursorEl.querySelector('.gr-pile')?.remove(); // Grab's files, if it was stopped while carrying them
  demoTimers.forEach(clearTimeout);
  demoTimers = [];
  cancelAnimationFrame(demoFrame);
}

// ---------- the pointer ----------
let at = { x: 0, y: 0 };
function placeCursor(x, y) {
  at = { x, y };
  cursorEl.getAnimations().forEach((a) => a.cancel());
  cursorEl.style.transform = `translate(${x}px, ${y}px)`;
}
function moveCursor(x, y, ms = 600) {
  const from = at;
  placeCursor(x, y);
  cursorEl.animate([{ transform: `translate(${from.x}px, ${from.y}px)` }, { transform: `translate(${x}px, ${y}px)` }],
    { duration: ms, easing: 'cubic-bezier(.45,.05,.25,1)' });
}

// ---------- keys and words ----------
function setKeys(keys) {
  keysEl.innerHTML = keys.map((k) => ({ ...k, sym: Platform.say(k.sym) })).map((k) =>
    `<div class="dkey" data-k="${k.id}"><span class="cap${k.sym.length > 1 ? ' word' : ''}">${k.sym}</span><small>${k.label}</small></div>`).join('');
}
function press(ids, down) {
  for (const id of ids) keysEl.querySelector(`[data-k="${id}"] .cap`)?.classList.toggle('down', down);
}
function say(i, total, text) {
  stepEl.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = Platform.say(text);
  stepEl.appendChild(span);
  dotsEl.innerHTML = Array.from({ length: total }, (_, k) => `<span class="${k === i ? 'on' : k < i ? 'done' : ''}"></span>`).join('');
}

function resetStage() {
  const W = stage.clientWidth, H = stage.clientHeight;
  stage.classList.remove('away');
  cursorEl.classList.remove('holding', 'gone');
  wheelBox.innerHTML = '';
  inkSvg.setAttribute('width', W);
  inkSvg.setAttribute('height', H);
  inkPath.setAttribute('d', '');
  return { W, H };
}

// ---------- Scrawl: hold, slide, let go, draw, put down ----------
function playScrawl() {
  const { W, H } = resetStage();
  const dk = S.drawKey, o = openKeys(way('scrawl'), 'Wheel key'), stays = o.how !== 'hold'; // it stays open, for a click
  setKeys([
    ...o.keys,
    { id: 'draw', sym: dk.symbol, label: 'Draw key' },
    { id: 'esc', sym: 'esc', label: 'Put down' },
  ]);
  let items = S.tools.filter((t) => t.on).map((t) => t.id);
  if (!items.includes('pencil')) items = ['pencil', ...items];
  const size = 46;
  const m = Wheel.metrics(size);
  const c = { x: Math.round(W * 0.34), y: Math.round(H * 0.5) };
  const seg = Wheel.layout(items).find((x) => x.id === 'pencil');
  const ir = (m.R + m.r) / 2;
  const pick = { x: c.x + ir * Math.cos(seg.mid), y: c.y + ir * Math.sin(seg.mid) };
  const color = S.pencilColor === '#FFFFFF' ? '#E5484D' : S.pencilColor;
  const total = 4;

  placeCursor(W * 0.8, H * 0.82);
  say(0, total, `${o.verb} to open the wheel.`);
  later(250, () => moveCursor(c.x, c.y, 700));
  if (stays) o.go(1000); else later(1050, () => press(o.ids, true));
  later(1050, () => {
    wheelBox.innerHTML = Wheel.build({ items, size, pencilColor: color, colors: false });
    wheelBox.style.transform = `translate(${c.x - m.cx}px, ${c.y - m.cy}px)`;
    Wheel.setHover(wheelBox.querySelector('svg'), -1, items, true);
  });

  later(2300, () => { say(1, total, stays ? 'Click the pencil.' : 'Slide to the pencil, then let go.'); moveCursor(pick.x, pick.y, 450); });
  later(2650, () => Wheel.setHover(wheelBox.querySelector('svg'), items.indexOf('pencil'), items, true));
  later(3500, () => {
    press(o.ids, false);
    const svg = wheelBox.querySelector('svg');
    svg?.querySelector('.slice[data-id="pencil"]')?.classList.add('picked');
    svg?.classList.remove('enter');
    svg?.classList.add('leave');
    cursorEl.classList.add('holding');
    setTimeout(() => { wheelBox.innerHTML = ''; }, 200);
  });

  later(4400, () => {
    say(2, total, `Drag to draw, or hold ${dk.symbol} and move.`);
    press(['draw'], true);
    const o = { x: at.x - 10, y: at.y + 30 };
    const d = `M${o.x} ${o.y} c30 40 100 50 122 8 c15 -30 -14 -60 -36 -40 c-22 20 8 74 62 72 c34 -1 56 -24 70 -50`;
    inkPath.setAttribute('d', d);
    inkPath.style.stroke = color;
    inkPath.style.strokeWidth = Math.max(3, Math.min(S.pencilSize, 8));
    const len = inkPath.getTotalLength();
    inkPath.style.strokeDasharray = len;
    inkPath.style.strokeDashoffset = len;
    placeCursor(o.x, o.y);
    const t0 = performance.now(), dur = 2000, run = demoRun;
    const frame = (now) => {
      if (run !== demoRun) return;
      const k = Math.min(1, (now - t0) / dur);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      inkPath.style.strokeDashoffset = len * (1 - e);
      const p = inkPath.getPointAtLength(len * e);
      placeCursor(p.x, p.y);
      if (k < 1) demoFrame = requestAnimationFrame(frame);
    };
    demoFrame = requestAnimationFrame(frame);
  });
  later(6500, () => press(['draw'], false));

  later(7200, () => { say(3, total, 'Press Esc to put the pencil down.'); press(['esc'], true); });
  later(7500, () => { press(['esc'], false); cursorEl.classList.remove('holding'); });
  later(10000, () => play());
}

// ---------- Away: press, everything blurs, press again ----------
function playAway() {
  const { W, H } = resetStage();
  const a = S.away;
  const o = openKeys(a, 'Away key');
  setKeys(o.keys);
  document.getElementById('stageMsg').textContent = a.message.trim() || Tools.DEFAULT_MESSAGE;
  const since = document.getElementById('stageSince');
  since.hidden = !a.showTime;
  since.textContent = 'Away for 12 min';
  document.getElementById('stageCup').innerHTML = Tools.glyph('away', 26, { icon: a.icon, mood: a.mood });
  Tools.mood(a.mood).colors.forEach((col, i) => stage.querySelectorAll('.dblob')[i]?.style.setProperty('--c', col));
  const total = 3;

  placeCursor(W * 0.22, H * 0.7);
  say(0, total, `${o.verb} to step away.`);
  later(200, () => moveCursor(W * 0.6, H * 0.62, 800));
  o.go(1300);
  later(1400 + o.wait, () => stage.classList.add('away'));

  later(3300, () => {
    say(1, total, a.hidePointer ? 'Your screen blurs and the pointer hides.' : 'Your screen blurs behind your note.');
    if (a.hidePointer) cursorEl.classList.add('gone');
  });

  later(5700, () => say(2, total, `${o.verb} again to come back.`));
  o.go(6000);
  later(6150 + o.wait, () => { stage.classList.remove('away'); cursorEl.classList.remove('gone'); });
  later(9000, () => play());
}

// ---------- shared bits for the other tools ----------
const layer = document.getElementById('stageLayer');
const PLANE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 3.5 10.6 13.4"/><path d="M20.5 3.5 14.2 20.5l-3.6-7.1-7.1-3.6z"/></svg>';
function add(html, x, y) {
  const t = document.createElement('div');
  t.innerHTML = html.trim();
  const el = t.firstElementChild;
  if (x != null) { el.style.left = `${x}px`; el.style.top = `${y}px`; }
  layer.appendChild(el);
  return el;
}
const out = (el) => { el?.classList.add('dl-out'); setTimeout(() => el?.remove(), 220); };
// How a tool is opened, as keys for the demo: a double-tap of one key, a key held down, or a shortcut.
// `how` is 'double' | 'hold' | 'shortcut'.
function openKeys(t, label) {
  const how = t.mode === 'double' ? 'double' : t.mode === 'hold' ? 'hold' : 'shortcut';
  const list = how === 'shortcut' ? t.keys.symbols.map((sym, i) => ({ sym, name: t.keys.name.split(' ')[i] || '' })) : (t.key.keys || [t.key]).map((k) => ({ sym: k.symbol, name: label }));
  const keys = list.map((k, i) => ({ id: `k${i}`, sym: k.sym, label: how === 'shortcut' ? k.name : k.name }));
  const ids = keys.map((k) => k.id);
  const combo = Platform.keys(list.map((k) => k.sym));
  const verb = how === 'double' ? `Tap ${combo} twice` : how === 'hold' ? `Hold ${combo}` : `Press ${combo}`;
  // Press them the way that opens the tool, landing on `at` ms.
  const go = (at) => {
    if (how === 'double') { later(at - 300, () => press(ids, true)); later(at - 180, () => press(ids, false)); }
    later(at, () => press(ids, true));
    later(at + (how === 'hold' ? 600 : 220), () => press(ids, false));
  };
  return { how, keys, ids, combo, verb, go, wait: how === 'hold' ? 600 : 0 };
}
// A sentence's first letter in capitals, for steps that start with a verb.
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// ---------- Spin: hold, slide to Next, let go; back to the middle cancels ----------
function playSpin() {
  const { W, H } = resetStage();
  const sp = S.spin;
  const o = openKeys(sp, 'Spin key'), stays = o.how !== 'hold'; // it stays open, for a click
  setKeys(o.keys);
  const layout = sp.wheel.filter((x) => x.on).map((x) => x.id);
  const size = 46;
  const m = Spin.metrics(size, true);
  const songs = [{ title: 'Sunday Drive', artist: 'The Lanterns' }, { title: 'Paper Moons', artist: 'Juno Park' }];
  const np = (i) => ({ state: 'playing', track: { id: `s${i}`, ...songs[i] } });
  const c = { x: Math.round(W * 0.56), y: Math.round(H * 0.46) };
  const spot = (id) => {
    const a = Spin.sliceMid(Spin.SLICE[id], layout);
    const ir = (m.R + m.r) / 2;
    return a == null ? c : { x: c.x + ir * Math.cos(a), y: c.y + ir * Math.sin(a) };
  };
  const target = layout.includes('next') ? 'next' : layout[0];
  const name = { next: 'Next', prev: 'Previous', play: 'Play', volume: 'Volume', lists: 'Playlists' }[target];
  const other = layout.find((id) => id !== target) || target;
  const now = add(`<div class="sp-now"><span class="disc" style="--c:${Spin.labelColor(songs[0])}"></span><span class="t"><b>${songs[0].title}</b><small>${songs[0].artist}</small></span></div>`);
  const setSong = (i) => {
    now.querySelector('.disc').style.setProperty('--c', Spin.labelColor(songs[i]));
    const t = now.querySelector('.t');
    t.innerHTML = `<b>${songs[i].title}</b><small>${songs[i].artist}</small>`;
    t.classList.remove('swap'); void t.offsetWidth; t.classList.add('swap');
  };
  const open = (at, song) => {
    if (stays) o.go(at);
    later(at, () => {
      if (!stays) press(o.ids, true);
      wheelBox.innerHTML = Spin.build({ size, np: np(song), compact: true, layout });
      wheelBox.style.transform = `translate(${c.x - m.cx}px, ${c.y - m.cy}px)`;
      Spin.setHover(wheelBox.querySelector('svg'), -1, { np: np(song), size, layout });
    });
  };
  const hover = (id, song) => Spin.setHover(wheelBox.querySelector('svg'), id == null ? -1 : Spin.SLICE[id], { np: np(song), size, layout });
  const close = (at, picked) => later(at, () => {
    press(o.ids, false);
    const svg = wheelBox.querySelector('svg');
    if (picked) svg?.querySelector(`.slice[data-id="${picked}"]`)?.classList.add('picked');
    svg?.classList.remove('enter'); svg?.classList.add('leave');
    setTimeout(() => { wheelBox.innerHTML = ''; }, 200);
  });
  const total = 4;

  placeCursor(W * 0.85, H * 0.8);
  say(0, total, `${o.verb} to open the music wheel.`);
  later(250, () => moveCursor(c.x, c.y, 700));
  open(1100, 0);
  later(2300, () => { say(1, total, stays ? `Click ${name}.` : `Slide to ${name}, then let go.`); const p = spot(target); moveCursor(p.x, p.y, 450); });
  later(2700, () => hover(target, 0));
  close(3500, target);
  later(3600, () => { say(2, total, target === 'next' ? 'The next song plays.' : `${name} happens.`); if (target === 'next') setSong(1); });
  later(5400, () => say(3, total, stays ? 'Changed your mind? Click the middle.' : 'Changed your mind? Slide back to the middle.'));
  open(5900, 1);
  later(6400, () => { const p = spot(other); moveCursor(p.x, p.y, 420); });
  later(6800, () => hover(other, 1));
  later(7300, () => { moveCursor(c.x, c.y, 380); });
  later(7600, () => hover(null, 1));
  close(8200, null);
  later(10500, () => play());
}

// ---------- Jot: open a note, type, pick a timer, send it; it comes back ----------
function playJot() {
  const { W, H } = resetStage();
  const j = S.jot;
  const o = openKeys(j, 'Jot key');
  setKeys([...o.keys, { id: 'send', sym: '⌘↩', label: 'Send' }]);
  const total = 4;
  const p = { x: Math.round(W * 0.36), y: Math.round(H * 0.28) };
  const text = 'Call the dentist back';
  const pills = [5, 10, 15, 30, 60];
  const pick = pills.includes(j.last) ? j.last : 15;
  let note = null;

  placeCursor(W * 0.8, H * 0.78);
  say(0, total, `${o.verb} to open a note.`);
  later(200, () => moveCursor(p.x, p.y, 750));
  o.go(1300);
  later(1350 + o.wait, () => {
    note = add(`<div class="sj-note dl-pop"><div class="grip"><span></span></div><div class="txt"></div><div class="pills">${pills.map((n) => `<i data-n="${n}">${n < 60 ? `${n}m` : '1h'}</i>`).join('')}</div><span class="send">${PLANE}</span></div>`, p.x - 14, p.y + 6);
  });
  later(2200 + o.wait, () => {
    say(1, total, 'Write what to remember.');
    const box = note?.querySelector('.txt');
    [...text].forEach((ch, i) => later(i * 55, () => { if (box) box.textContent += ch; }));
  });
  later(3800 + o.wait, () => {
    say(2, total, `Pick when it comes back: ${pick < 60 ? `${pick} min` : '1 hr'}.`);
    const pill = note?.querySelector(`[data-n="${pick}"]`);
    if (pill) { const r = pill.getBoundingClientRect(), s = stage.getBoundingClientRect(); moveCursor(r.left - s.left + r.width / 2, r.top - s.top + r.height / 2, 450); }
  });
  later(4400 + o.wait, () => note?.querySelector(`[data-n="${pick}"]`)?.classList.add('on'));
  later(5300 + o.wait, () => { say(3, total, 'Press ⌘↩ to send it. It comes back when it’s time.'); press(['send'], true); });
  later(5500 + o.wait, () => {
    press(['send'], false);
    if (!note) return;
    const r = note.getBoundingClientRect(), s = stage.getBoundingClientRect();
    note.classList.add('sent');
    add(`<div class="sj-plane">${PLANE}</div>`, r.right - s.left - 30, r.bottom - s.top - 30);
    setTimeout(() => note?.remove(), 450);
  });
  later(7300 + o.wait, () => add(`<div class="sj-back"><span class="bell"></span><div><b>Time’s up</b><small>${text}</small></div></div>`));
  later(10500 + o.wait, () => play());
}

// ---------- Tweak: point at files, click one, the editor opens, crop, save ----------
function playTweak() {
  const { W, H } = resetStage();
  stage.classList.add('calm');
  const t = S.tweak;
  const o = openKeys(t, 'Tweak key');
  setKeys([...o.keys, { id: 'esc', sym: 'esc', label: 'Put away' }]);
  const files = [
    add('<div class="st-file photo"><span></span>photo.heic</div>', 40, 30),
    add('<div class="st-file clip"><span></span>clip.mov</div>', 40, 130),
    add('<div class="st-file text"><span></span>notes.md</div>', 128, 30),
  ];
  const mark = add('<div class="st-mark"></div>', 0, 0);
  const at = (el) => ({ x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + 22 });
  const ring = (el) => { mark.style.transform = `translate(${el.offsetLeft - 5}px, ${el.offsetTop - 6}px)`; };
  const total = 4;

  placeCursor(W * 0.6, H * 0.75);
  say(0, total, `${o.verb} to start pointing.`);
  o.go(1100);
  later(1200 + o.wait, () => { say(1, total, 'Point at a file on your desktop or in Finder.'); ring(files[2]); mark.classList.add('on'); const p = at(files[2]); moveCursor(p.x + 6, p.y + 4, 600); });
  later(2300 + o.wait, () => { ring(files[1]); const p = at(files[1]); moveCursor(p.x + 6, p.y + 4, 600); });
  later(3300 + o.wait, () => { ring(files[0]); const p = at(files[0]); moveCursor(p.x + 6, p.y + 4, 600); });
  let ed = null;
  later(4300 + o.wait, () => {
    say(2, total, 'Click it to open it right there.');
    mark.classList.remove('on');
    ed = add('<div class="st-ed dl-pop"><div class="tb"><i></i><i></i><i></i></div><div class="pic"><div class="crop"></div></div><div class="side"><i></i><i></i><i></i><i></i></div><b class="save">Save</b></div>', Math.round(W * 0.42), 34);
  });
  later(5300 + o.wait, () => { say(3, total, 'Crop, trim or rewrite it, then Save.'); ed?.querySelector('.crop')?.classList.add('in'); const s = ed?.querySelector('.save'); if (s) moveCursor(ed.offsetLeft + s.offsetLeft + s.offsetWidth / 2, ed.offsetTop + s.offsetTop + s.offsetHeight / 2, 700); });
  later(6600 + o.wait, () => ed?.querySelector('.save')?.classList.add('down'));
  later(6750 + o.wait, () => ed?.querySelector('.save')?.classList.remove('down'));
  later(7100 + o.wait, () => out(ed));
  later(9500 + o.wait, () => play());
}

// ---------- Debug: open the panel, see what's wrong, click the fix ----------
function playDebug() {
  const { W, H } = resetStage();
  stage.classList.add('calm');
  const o = openKeys(S.debug, 'Debug key');
  setKeys(o.keys);
  const total = 3;
  const p = { x: Math.round(W * 0.3), y: Math.round(H * 0.06) };
  let panel = null;
  const rings = [12, 45, 22, 60];

  placeCursor(W * 0.75, H * 0.75);
  say(0, total, `${o.verb} to open Debug.`);
  later(200, () => moveCursor(p.x + 100, p.y - 4, 700));
  o.go(1300);
  later(1350 + o.wait, () => {
    panel = add(`<div class="sd-panel bad dl-pop"><div class="top">${Tools.glyph('debug', 14)}Debug</div>
      <div class="v"><span></span><b>Chrome is working hard</b></div>
      <div class="rings">${rings.map(() => '<svg viewBox="0 0 40 40"><circle class="t" cx="20" cy="20" r="15"/><circle class="val" cx="20" cy="20" r="15" pathLength="100" stroke-dashoffset="100"/></svg>').join('')}</div>
      <div class="fix">88% of your ${Platform.say('Mac')} <b>Quit Chrome</b></div></div>`, p.x, p.y + 10);
    requestAnimationFrame(() => panel?.querySelectorAll('.val').forEach((c, i) => c.setAttribute('stroke-dashoffset', i ? rings[i] : 8)));
  });
  later(2700 + o.wait, () => {
    say(1, total, 'It shows what’s slowing your Mac down, and a fix.');
    const b = panel?.querySelector('.fix b');
    if (b) moveCursor(panel.offsetLeft + b.offsetLeft + b.offsetWidth / 2, panel.offsetTop + b.offsetTop + b.offsetHeight / 2, 700);
  });
  later(4300 + o.wait, () => { say(2, total, 'Click the fix. It asks first if anything could be lost.'); panel?.querySelector('.fix b')?.classList.add('down'); });
  later(4450 + o.wait, () => panel?.querySelector('.fix b')?.classList.remove('down'));
  later(4800 + o.wait, () => {
    if (!panel) return;
    panel.classList.remove('bad');
    panel.querySelector('.fix').classList.add('gone');
    const v = panel.querySelector('.v b');
    v.textContent = 'Running smoothly'; v.classList.add('swap');
    panel.querySelector('.val').setAttribute('stroke-dashoffset', 80);
  });
  later(8200 + o.wait, () => play());
}

// ---------- Plugin: pick an app, a plug lands on it, its menu shares out your Mac ----------
function playPlugin() {
  const { W, H } = resetStage();
  const o = openKeys({ mode: 'shortcut', ...(S.plugin || Tools.find('plugin')) }, 'Plugin key');
  setKeys(o.keys);
  const total = 3;
  const win = stage.querySelector('.v2');
  const at0 = win.parentElement; // the backdrop sits a little outside the stage
  const r = { x: at0.offsetLeft + win.offsetLeft, y: at0.offsetTop + win.offsetTop, w: win.offsetWidth, h: win.offsetHeight };
  let dim = null, ring = null, pod = null, menuEl = null;
  const cells = (n) => Array.from({ length: 12 }, (_, i) => `<s class="${i > 9 ? 'b' : ''}${i < n ? ' on' : ''}"></s>`).join('');
  const podAt = { x: r.x + r.w - 66, y: r.y + r.h - 26 };

  placeCursor(W * 0.2, H * 0.8);
  say(0, total, `${o.verb} and click an app.`);
  o.go(900);
  later(950, () => { dim = add('<div class="pl-dim"></div>'); });
  later(1200, () => moveCursor(r.x + r.w * 0.45, r.y + r.h * 0.5, 700));
  later(1700, () => {
    ring = add('<div class="pl-ring dl-pop"></div>', r.x - 4, r.y - 4);
    ring.style.width = `${r.w + 8}px`; ring.style.height = `${r.h + 8}px`;
  });
  later(2600, () => { out(ring); dim?.classList.add('gone'); });
  later(2750, () => { pod = add('<div class="pl-pod"><i></i><span>Ready</span></div>', podAt.x, podAt.y); say(1, total, 'A plug lands on its corner. Click it.'); });
  later(3500, () => moveCursor(podAt.x + 30, podAt.y + 12, 600));
  later(4300, () => {
    menuEl = add(`<div class="pl-menu dl-pop"><p>Processor</p><div class="pl-rail" data-r="a">${cells(10)}</div><p>Volume</p><div class="pl-rail" data-r="b">${cells(10)}</div></div>`, podAt.x + 60 - 168, Math.max(6, podAt.y - 98));
  });
  later(5000, () => {
    say(2, total, 'Slide a share down to hold the app back, or up to boost it.');
    if (menuEl) moveCursor(menuEl.offsetLeft + 142, menuEl.offsetTop + 33, 500);
  });
  const slide = (rail, from, to, t0) => {
    const n = Math.abs(to - from), d = Math.sign(to - from);
    for (let i = 1; i <= n; i++) {
      later(t0 + i * 90, () => menuEl?.querySelectorAll(`[data-r="${rail}"] s`).forEach((c, k) => c.classList.toggle('on', k < from + d * i)));
    }
  };
  later(5600, () => { if (menuEl) moveCursor(menuEl.offsetLeft + 52, menuEl.offsetTop + 33, 640); });
  slide('a', 10, 3, 5600);
  later(6300, () => { const l = pod?.querySelector('span'); if (l) l.textContent = 'Limited'; });
  later(6800, () => { if (menuEl) moveCursor(menuEl.offsetLeft + 142, menuEl.offsetTop + 73, 400); });
  later(7300, () => { if (menuEl) moveCursor(menuEl.offsetLeft + 160, menuEl.offsetTop + 73, 240); });
  slide('b', 10, 12, 7300);
  later(10200, () => play());
}

// ---------- Grab: a wheel of files opens, two are picked, and they ride along to an upload box ----------
// The little wheel: a ring of slices with a picture of a file on each, the way Grab draws its own (tools/grab/wheel.js).
const GRAB_FILES = ['#8FB7F2', '#F2A58F', '#9AD0A6', '#FFE08A', '#C7B3F0', '#F2B8CF', '#A9D7DC', '#D9C8DD'];
function grabWheel(R) {
  const r = R * 0.36, n = GRAB_FILES.length, st = (Math.PI * 2) / n, mid = r + (R - r) * 0.52;
  const at = (rad, a) => `${(rad * Math.sin(a)).toFixed(1)} ${(-rad * Math.cos(a)).toFixed(1)}`;
  const Ro = R - 3, Ri = r + 3, ao = st / 2 - 4 / Ro, ai = st / 2 - 4 / Ri;
  const d = `M${at(Ro, -ao)} A${Ro} ${Ro} 0 0 1 ${at(Ro, ao)} L${at(Ri, ai)} A${Ri} ${Ri} 0 0 0 ${at(Ri, -ai)} Z`;
  const cut = (i) => `transform="rotate(${(i * 360) / n})"`;
  const slices = GRAB_FILES.map((c, i) => {
    const x = mid * Math.sin(i * st), y = -mid * Math.cos(i * st);
    return `<g class="gr-s" data-i="${i}" style="--k:${i}"><g transform="translate(0 4)"><path class="e" d="${d}" ${cut(i)}/></g><g class="f"><path class="t" d="${d}" ${cut(i)}/>` +
      `<rect x="${(x - 6).toFixed(1)}" y="${(y - 8).toFixed(1)}" width="12" height="15" rx="2.5" fill="${c}"/></g></g>`;
  }).join('');
  const x = r * 0.26;
  return `<svg width="${R * 2}" height="${R * 2}" viewBox="${-R} ${-R} ${R * 2} ${R * 2}" overflow="visible">${slices}<circle class="e" cy="3" r="${r - 5}"/><circle class="t" r="${r - 5}"/><path d="M${-x} ${-x}L${x} ${x}M${x} ${-x}L${-x} ${x}" stroke="var(--ink)" stroke-width="2.6" stroke-linecap="round"/></svg>`;
}
function playGrab() {
  const { W, H } = resetStage();
  const g = S.grab || Tools.find('grab');
  const o = openKeys({ ...g, mode: g.mode || 'shortcut' }, 'Grab key');
  const held = o.how === 'hold';
  setKeys(o.keys);
  const total = 3, R = Math.min(58, (H - 60) / 2), c = { x: Math.round(W * 0.3), y: Math.round(R + 12) };
  const spot = (i) => { const a = (i / GRAB_FILES.length) * Math.PI * 2, m = R * 0.69; return { x: c.x + m * Math.sin(a), y: c.y - m * Math.cos(a) }; };
  let box = null, key = null, zone = null, pile = null;
  const pickOne = (i, n) => {
    box?.querySelector(`[data-i="${i}"]`)?.classList.add('on');
    if (key) { key.children[1].textContent = `Grab ${n}`; key.classList.add('ready'); }
  };

  placeCursor(W * 0.82, H * 0.82);
  zone = add('<div class="gr-zone">Drop files here</div>');
  say(0, total, `${o.verb} for a wheel of your latest files.`);
  later(200, () => moveCursor(c.x, c.y, 750));
  if (held) later(1200, () => press(o.ids, true)); else o.go(1200);
  later(1300, () => {
    box = add(`<div class="gr-wheel">${grabWheel(R)}</div>`, c.x - R, c.y - R);
    if (!held) key = add('<div class="gr-key"><i>‹</i><b>Grab</b><i>›</i></div>', c.x - 53, c.y + R + 12);
  });
  later(2300, () => { say(1, total, held ? 'Click the ones you want, then let go.' : 'Click the ones you want, then the key.'); const p = spot(1); moveCursor(p.x, p.y, 450); });
  later(2850, () => pickOne(1, 1));
  later(3200, () => { const p = spot(3); moveCursor(p.x, p.y, 400); });
  later(3750, () => pickOne(3, 2));
  if (!held) later(4150, () => moveCursor(c.x, c.y + R + 24, 420));
  later(4750, () => {
    press(o.ids, false);
    key?.classList.add('down');
    later(160, () => { out(box); out(key); });
    pile = document.createElement('span');
    pile.className = 'gr-pile';
    pile.innerHTML = `<i style="background:${GRAB_FILES[3]}"></i><i style="background:${GRAB_FILES[1]}"></i><b>2</b>`;
    cursorEl.append(pile);
  });
  later(5300, () => { say(2, total, 'They ride on your pointer. Click to drop them.'); if (zone) moveCursor(zone.offsetLeft + zone.offsetWidth * 0.5, zone.offsetTop + zone.offsetHeight * 0.5, 900); });
  later(5950, () => zone?.classList.add('over'));
  later(7000, () => { pile?.remove(); if (zone) { zone.classList.add('got'); zone.textContent = '2 files added'; } });
  later(9600, () => play());
}

// ---------- Pointer: one picture per job. It changes as it crosses a button, some text, a file and an edge ----------
const POINTER_ART = (() => {
  // A chunky green arrow with a white edge, the way a picture of your own would sit over the Mac's: tipped with an
  // orchid ring when it's over something to click, and carrying a file when it drags.
  const C = Tools.POINTER_COLORS, edge = `stroke="#FFF" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke"`;
  const arrow = (extra = '') => `<path d="M0 0 L0 25 L6.6 19 L11 28.6 L15.6 26.6 L11.4 17.4 L19.6 17 Z" fill="${C.green}" ${edge}/><path d="M3 7 L3 15" stroke="#FFF" stroke-opacity="0.5" stroke-width="2" stroke-linecap="round"/>${extra}`;
  return {
    normal: arrow(),
    select: arrow(`<circle r="7" fill="none" stroke="${C.orchid}" stroke-width="2.6"/>`),
    drag: arrow(`<rect x="12" y="22" width="13" height="16" rx="3" fill="${C.orchid}" ${edge}/>`),
    text: `<g fill="none" stroke-linecap="round"><path d="M-5-13Q0-13 0-9V9Q0 13-5 13M5-13Q0-13 0-9V9Q0 13 5 13" stroke="#FFF" stroke-width="7"/><path d="M-5-13Q0-13 0-9V9Q0 13-5 13M5-13Q0-13 0-9V9Q0 13 5 13" stroke="${C.greenLip}" stroke-width="3.6"/></g><circle r="3.6" fill="${C.orchid}" stroke="#FFF" stroke-width="1.4"/>`,
    resize: `<path d="M-17 0l9-8v5H8v-5l9 8-9 8V3H-8v5z" fill="${C.green}" ${edge}/><circle r="3" fill="${C.orchid}"/>`,
  };
})();
function playMouse() {
  const { W, H } = resetStage();
  const o = openKeys({ mode: 'shortcut', ...(S.mouse || Tools.find('mouse')) }, 'Pointer key');
  setKeys(o.keys);
  const total = 4;
  cursorEl.classList.add('pointing');
  let face = cursorEl.querySelector('.sq-face');
  if (!face) { face = document.createElement('span'); face.className = 'sq-face'; cursorEl.append(face); }
  const wear = (st) => {
    face.innerHTML = st ? `<svg width="1" height="1" overflow="visible">${POINTER_ART[st]}</svg>` : '';
    cursorEl.classList.toggle('pointing', !!st);
    if (st) face.animate([{ scale: 0.7 }, { scale: 1 }], { duration: 360, easing: BOUNCY });
  };
  wear(null);
  const win = add('<div class="sq-win"><b>OK</b><p>Type in here</p><i></i></div>', W * 0.36, H * 0.14);
  const file = add('<div class="sq-file"></div>', W * 0.13, H * 0.16);
  const spot = (el, fx, fy) => ({ x: win.offsetLeft + el.offsetLeft + el.offsetWidth * fx, y: win.offsetTop + el.offsetTop + el.offsetHeight * fy });
  const go = (p, ms) => moveCursor(p.x, p.y, ms);
  const ok = spot(win.querySelector('b'), 0.5, 0.5), text = spot(win.querySelector('p'), 0.6, 0.5);
  placeCursor(W * 0.2, H * 0.78);
  say(0, total, 'Pointer swaps the Mac’s arrow for a picture of your own.');
  later(900, () => wear('normal'));
  later(1900, () => { say(1, total, 'Each job has its own picture. You can change every one.'); go(ok, 700); });
  later(2450, () => wear('select'));
  later(3500, () => go(text, 600));
  later(3900, () => wear('text'));
  later(4900, () => go({ x: win.offsetLeft + win.offsetWidth, y: win.offsetTop + win.offsetHeight * 0.6 }, 600));
  later(5400, () => wear('resize'));
  later(6000, () => { win.style.width = '58%'; go({ x: win.offsetLeft + W * 0.58, y: win.offsetTop + win.offsetHeight * 0.6 }, 700); });
  later(7000, () => { say(2, total, 'Dragging has one too.'); wear('normal'); go({ x: file.offsetLeft + 16, y: file.offsetTop + 20 }, 800); });
  later(7900, () => { wear('drag'); file.style.translate = `0 ${H * 0.4}px`; file.style.rotate = '-6deg'; go({ x: file.offsetLeft + 16, y: file.offsetTop + 20 + H * 0.4 }, 800); });
  later(8900, () => { file.style.rotate = '0deg'; wear('normal'); });
  later(9700, () => { say(3, total, `${o.verb} to swap back, any time.`); });
  o.go(10500);
  later(10550, () => wear(null));
  later(12600, () => play());
}

// ---------- Pulse: point, press the profile's key, it clicks away; press again to stop ----------
function playPulse() {
  const { W, H } = resetStage();
  const p = S.pulse?.profiles.find((x) => x.on && x.trigger) || null;
  const sym = p ? p.trigger.symbols : ['F6'], name = p?.name || 'Clicker';
  setKeys(sym.map((s, i) => ({ id: `k${i}`, sym: s, label: i === sym.length - 1 ? `${name} key` : '' })));
  const ids = sym.map((_, i) => `k${i}`);
  const total = 3;
  const win = add('<div class="pu-dwin"><b>Clicks</b><button class="pu-dtarget"><span>0</span></button></div>', W * 0.3, H * 0.1);
  const tgt = win.querySelector('.pu-dtarget'), num = tgt.querySelector('span');
  const c = () => ({ x: win.offsetLeft + tgt.offsetLeft + tgt.offsetWidth / 2, y: win.offsetTop + tgt.offsetTop + tgt.offsetHeight / 2 });
  let tag = null, n = 0;
  placeCursor(W * 0.12, H * 0.8);
  say(0, total, `Point at what to click, and press ${Platform.keys(sym)}.`);
  later(300, () => { const q = c(); moveCursor(q.x - 4, q.y + 2, 800); });
  later(1500, () => press(ids, true));
  later(1720, () => press(ids, false));
  // A click: the button dips, the count goes up, and a ring spreads from the pointer.
  const tap = () => {
    n++;
    num.textContent = n;
    tgt.animate([{ transform: 'translateY(3px)' }, { transform: 'none' }], { duration: 110, easing: 'ease-out' });
    const q = c();
    const ring = add('<i class="pu-dring"></i>', q.x - 4, q.y + 2);
    setTimeout(() => ring.remove(), 420);
    if (tag) tag.querySelector('em').textContent = `${n}`;
  };
  later(1750, () => {
    say(1, total, 'Pulse clicks for you, at the rate you set.');
    tag = add(`<div class="pu-dtag"><i></i><b></b><em>0</em></div>`, W / 2 - 80, 8);
    tag.querySelector('b').textContent = name;
  });
  for (let i = 0; i < 34; i++) later(1800 + i * 110, tap);
  later(5400, () => say(2, total, `Press ${Platform.keys(sym)} again to stop. Esc stops everything.`));
  later(5600, () => press(ids, true));
  later(5820, () => { press(ids, false); out(tag); tag = null; });
  later(8800, () => play());
}

// ---------- Cue: a pad plays, and the friend in the call hears it; then the same from any app with ⌃⌥ and its number ----------
const CUE_PADS = ['Horn', 'Ta-da', 'Drums', 'Bruh', 'Level up', 'Boom'];
function playCue() {
  const { W, H } = resetStage();
  const c = S.cue || Tools.find('cue'), o = openKeys({ ...c, mode: c.mode || 'shortcut' }, 'Cue key'), held = o.how === 'hold';
  setKeys(o.keys);
  const total = 3, face = (sm) => `<i><svg viewBox="0 0 24 24" fill="none" stroke="#2A211D" stroke-width="2" stroke-linecap="round"><path d="M8 9.5v1M16 9.5v1"/><path d="${sm ? 'M7 14q5 6 10 0' : 'M8.5 15.5h7'}"/></svg></i>`;
  const x = Math.round(W * 0.12), y = Math.round(Math.max(8, H * 0.5 - 62));
  const call = add(`<div class="cu-dcall">${face(false)}<span>A friend</span></div>`, W * 0.88 - 118, H * 0.5 - 58);
  let box = null;
  const spot = (i) => { const p = box.querySelectorAll('.cu-dpad')[i]; return { x: x + p.offsetLeft + p.offsetWidth * 0.55, y: y + p.offsetTop + p.offsetHeight * 0.6 }; };
  // The sound runs from the board to the call, and the friend cheers up.
  const sound = (i) => {
    const p = box?.querySelectorAll('.cu-dpad')[i], from = box ? spot(i) : { x: x + 80, y: H * 0.5 }, to = { x: call.offsetLeft + 52, y: call.offsetTop + 54 };
    if (p) { p.classList.add('on', 'down'); later(120, () => p.classList.remove('down')); later(1700, () => p.classList.remove('on')); box.querySelector('.lcd').textContent = `▶ ${CUE_PADS[i]}`; }
    for (let n = 0; n < 5; n++) later(120 + n * 110, () => {
      const d = add('<span class="cu-dnote"></span>', from.x, from.y), dx = to.x - from.x, dy = to.y - from.y;
      d.animate([{ transform: 'scale(0.4)', opacity: 0 }, { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 22}px)`, opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(0.5)`, opacity: 0.4 }], { duration: 620, easing: 'ease-in-out' }).onfinish = () => d.remove();
    });
    later(620, () => { call.querySelector('i').outerHTML = face(true); call.classList.add('hears'); });
    later(2300, () => { call.querySelector('i').outerHTML = face(false); call.classList.remove('hears'); });
  };
  placeCursor(W * 0.5, H * 0.86);
  say(0, total, `${o.verb} for a board of your sounds.`);
  later(200, () => moveCursor(x + 82, y + 60, 750));
  if (held) later(1200, () => press(o.ids, true)); else o.go(1200);
  later(1350, () => { box = add(`<div class="cu-dboard"><span class="lcd">Press 1 to 9</span><div>${CUE_PADS.map((n) => `<b class="cu-dpad"><span>${n}</span></b>`).join('')}</div></div>`, x, y); });
  later(2300, () => { const p = spot(1); moveCursor(p.x, p.y, 450); });
  later(2850, () => { say(1, total, 'Click a pad. You hear it, and so does the call.'); sound(1); });
  later(5400, () => { if (held) press(o.ids, false); else o.go(0); });
  later(5650, () => { out(box); box = null; });
  later(6300, () => {
    const [c, a] = Platform.isWin ? ['⌥', '⇧'] : ['⌃', '⌥']; // Alt+Shift there: Ctrl+Alt types letters on many keyboards
    say(2, total, `In any app, ${Platform.isWin ? 'Alt+Shift' : '⌃⌥'} and a number plays one without the board.`);
    setKeys([{ id: 'c', sym: c, label: '' }, { id: 'a', sym: a, label: '' }, { id: 'n', sym: '1', label: 'Horn' }]);
  });
  later(7300, () => { press(['c', 'a', 'n'], true); sound(0); });
  later(7550, () => press(['c', 'a', 'n'], false));
  later(10400, () => play());
}

// ---------- Hide: a box goes over a card number on your screen, and the call beside it gets a blur ----------
function playHide() {
  const { W, H } = resetStage();
  const h = S.hide || Tools.find('hide'), o = openKeys({ ...h, mode: h.mode || 'shortcut' }, 'Hide key'), held = o.how === 'hold';
  setKeys(o.keys);
  const total = 3, w = Math.round(W * 0.42), tall = Math.round(Math.min(H - 44, 150)), y = Math.round((H - tall) / 2) + 6, x1 = Math.round(W * 0.05), x2 = W - x1 - w;
  const lines = '<i></i><i></i><b>4929 0142 7781 3306</b><i></i>';
  const you = add(`<div class="hd-scr"><em>You</em>${lines}</div>`, x1, y), them = add(`<div class="hd-scr"><em>The call</em>${lines}</div>`, x2, y);
  for (const el of [you, them]) Object.assign(el.style, { width: `${w}px`, height: `${tall}px` });
  const num = you.querySelector('b'), box = { x: x1 + num.offsetLeft - 7, y: y + num.offsetTop - 6, w: num.offsetWidth + 14, h: num.offsetHeight + 12 };
  const R = 40, c = { x: Math.round(x1 + w / 2), y: Math.round(y + tall / 2) }, pick = { x: c.x, y: c.y - R * 0.7 };
  let wheel = null, mine = null, theirs = null;
  placeCursor(W * 0.5, H * 0.9);
  say(0, total, `${o.verb} and pick a box.`);
  later(200, () => moveCursor(c.x, c.y, 700));
  if (held) later(1100, () => press(o.ids, true)); else o.go(1100);
  later(1250, () => {
    const seg = (i) => { const a = (t, r) => `${(R + r * Math.sin(t)).toFixed(1)},${(R - r * Math.cos(t)).toFixed(1)}`, s = ((i - 0.5) / 6) * Math.PI * 2 + 0.05, e = ((i + 0.5) / 6) * Math.PI * 2 - 0.05; return `<path data-i="${i}" d="M${a(s, R)}A${R},${R} 0 0 1 ${a(e, R)}L${a(e, 16)}A16,16 0 0 0 ${a(s, 16)}Z"/>`; };
    wheel = add(`<div class="hd-wheel"><svg width="${R * 2}" height="${R * 2}" overflow="visible">${[0, 1, 2, 3, 4, 5].map(seg).join('')}<rect x="${R - 7}" y="${R * 0.3 - 5}" width="14" height="10" rx="2.5"/></svg></div>`, c.x - R, c.y - R);
  });
  later(1900, () => moveCursor(pick.x, pick.y, 350));
  later(2350, () => wheel?.querySelector('[data-i="0"]').classList.add('on'));
  later(2650, () => { if (held) press(o.ids, false); out(wheel); });
  later(2900, () => { say(1, total, 'Drag it over anything private.'); moveCursor(box.x, box.y, 450); });
  later(3500, () => {
    cursorEl.classList.add('holding');
    mine = add('<span class="hd-box mine"></span>', box.x, box.y); theirs = add('<span class="hd-box"></span>', box.x - x1 + x2, box.y);
    if (S.hide) { theirs.dataset.look = S.hide.look; theirs.style.setProperty('--solid', S.hide.color); }
    for (const el of [mine, theirs]) { Object.assign(el.style, { width: `${box.w}px`, height: `${box.h}px` }); el.animate([{ width: '2px', height: '2px' }, {}], { duration: 900, easing: 'cubic-bezier(.45,.05,.25,1)' }); }
    moveCursor(box.x + box.w, box.y + box.h, 900);
  });
  later(4500, () => cursorEl.classList.remove('holding'));
  later(4900, () => { say(2, total, 'You still see it. The call gets a blur.'); moveCursor(W * 0.5, H * 0.9, 700); });
  later(8600, () => play());
}
const PLAYERS = { hide: playHide, cue: playCue, mouse: playMouse, grab: playGrab, pulse: playPulse, plugin: playPlugin, away: playAway, spin: playSpin, jot: playJot, tweak: playTweak, debug: playDebug };
function play() {
  stopDemo();
  layer.innerHTML = '';
  stage.classList.remove('calm');
  (PLAYERS[demoTool] || playScrawl)();
}

// ---------- Scrawl's card: the wheel opens, the pencil is picked, a line is drawn. On a loop. ----------
// Like the other tools' little desks, it holds still while you're working in another app (html.idle)
// or looking at another tool's page.
(function scrawlDesk() {
  const desk = document.getElementById('sdesk');
  if (!desk) return;
  const cur = desk.querySelector('.scur');
  const wheel = document.getElementById('sdeskWheel');
  const ink = document.getElementById('sdeskInk');
  document.getElementById('sdeskChip').innerHTML = Wheel.icon('pencil', 12);
  let pos = { x: 380, y: 170 };
  const put = (x, y) => { pos = { x, y }; cur.getAnimations().forEach((a) => a.cancel()); cur.style.transform = `translate(${x}px, ${y}px)`; };
  const glide = (x, y, ms) => { const f = pos; put(x, y); cur.animate([{ transform: `translate(${f.x}px, ${f.y}px)` }, { transform: `translate(${x}px, ${y}px)` }], { duration: ms, easing: 'cubic-bezier(.45,.05,.25,1)' }); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = () => !document.documentElement.classList.contains('idle') && !desk.closest('[hidden]') && !document.hidden;
  // At rest (before the first run, or held still): the pointer sits in the corner of the desk, no line.
  put(380, 170);
  ink.style.opacity = 0;
  async function loop() {
    while (true) {
      if (!S || !visible()) { await wait(600); continue; }
      let items = S.tools.filter((t) => t.on).map((t) => t.id);
      if (!items.includes('pencil')) items = ['pencil', ...items];
      const color = S.pencilColor === '#FFFFFF' ? '#E5484D' : S.pencilColor;
      const size = 34, m = Wheel.metrics(size);
      const c = { x: 150, y: 100 };
      const seg = Wheel.layout(items).find((x) => x.id === 'pencil');
      const ir = (m.R + m.r) / 2;
      const pick = { x: c.x + ir * Math.cos(seg.mid), y: c.y + ir * Math.sin(seg.mid) };
      desk.style.setProperty('--ink-c', color);
      ink.style.transition = 'none'; ink.style.strokeDashoffset = 1; ink.style.opacity = 0;
      cur.classList.remove('holding');
      put(380, 170);
      await wait(400); glide(c.x, c.y, 800); await wait(900);
      wheel.innerHTML = Wheel.build({ items, size, pencilColor: color, colors: false });
      wheel.style.transform = `translate(${c.x - m.cx}px, ${c.y - m.cy}px)`;
      Wheel.setHover(wheel.querySelector('svg'), -1, items, true);
      await wait(700); glide(pick.x, pick.y, 450); await wait(350);
      Wheel.setHover(wheel.querySelector('svg'), items.indexOf('pencil'), items, true);
      await wait(600);
      const svg = wheel.querySelector('svg');
      svg?.querySelector('.slice[data-id="pencil"]')?.classList.add('picked');
      svg?.classList.remove('enter'); svg?.classList.add('leave');
      cur.classList.add('holding');
      await wait(200); wheel.innerHTML = '';
      // Draw: the line starts where the pointer is and the pointer rides along it.
      const start = ink.getPointAtLength(0);
      glide(start.x, start.y, 400); await wait(450);
      ink.style.opacity = 1; // (only now: a hidden line's round cap would still show as a dot)
      const len = ink.getTotalLength(), t0 = performance.now(), dur = 1800;
      await new Promise((done) => {
        const step = (now) => {
          const k = Math.min(1, (now - t0) / dur), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
          ink.style.strokeDashoffset = 1 - e;
          const p = ink.getPointAtLength(len * e);
          put(p.x, p.y);
          if (k < 1) requestAnimationFrame(step); else done();
        };
        requestAnimationFrame(step);
      });
      await wait(700); cur.classList.remove('holding');
      await wait(1400); ink.style.transition = 'opacity 400ms ease'; ink.style.opacity = 0;
      await wait(700);
    }
  }
  loop();
}());

// The stage, its keys and its caption can play inside another page too (the More page's card): they move there,
// and go back to the sheet when it's done with them.
const stageParts = [stage, keysEl, stepEl];
const sheetFoot = document.querySelector('.demo-foot');
let mounted = false;
function mountDemo(host, tool) {
  demoTool = tool;
  mounted = true;
  if (stage.parentElement !== host) host.append(...stageParts);
  stopDemo();
  requestAnimationFrame(play);
}
function unmountDemo() {
  if (!mounted) return;
  mounted = false;
  stopDemo();
  sheetFoot.before(...stageParts);
}
// In a page it plays on its own, so it holds still while you're in another app.
addEventListener('blur', () => { if (mounted) stopDemo(); });
addEventListener('focus', () => { if (mounted) play(); });

function openDemo(tool) {
  unmountDemo();
  demoTool = tool;
  const t = Tools.TOOLS.find((x) => x.id === tool);
  demoEl.dataset.theme = t.theme; // the sheet wears its tool's colors
  document.getElementById('demoGlyph').innerHTML = Tools.glyph(tool, 22);
  document.getElementById('demoName').textContent = `How ${t.name} works`;
  lastFocus = document.activeElement;
  if (typeof cancelAwayListening === 'function') cancelAwayListening();
  demoEl.classList.add('open');
  document.getElementById('demoReplay').focus({ preventScroll: true });
  requestAnimationFrame(play); // measure the stage once it's on screen
}
function closeDemo() {
  if (!demoEl.classList.contains('open')) return;
  stopDemo();
  demoEl.classList.remove('open');
  lastFocus?.focus?.({ preventScroll: true });
}

document.querySelectorAll('.demo-btn').forEach((b) => b.addEventListener('click', () => openDemo(b.dataset.demo)));
document.getElementById('demoClose').addEventListener('click', closeDemo);
document.getElementById('demoReplay').addEventListener('click', play);
demoEl.addEventListener('pointerdown', (e) => { if (e.target === demoEl) closeDemo(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && demoEl.classList.contains('open')) { e.preventDefault(); closeDemo(); } });
