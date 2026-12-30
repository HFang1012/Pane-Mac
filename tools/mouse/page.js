// The Pointer page of the settings window, loaded when Pointer is downloaded and dropped when it's removed
// (toolPage in switcher.js). Two halves share the card: your pointers, and the Mac's own mouse settings. A click
// on one of the mat's patches opens the editor for that job's picture, in a popup over the window.
toolPage('mouse', (tool) => {
  const el = (id) => document.getElementById(id);
  const page = el('mousePage'), box = el('mouseEdit');
  const off = new AbortController(); // lets go of the window when Pointer is removed
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const round = (n, p = 0) => Number(n.toFixed(p));
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const call = (ch, ...a) => scrawl.invoke(`mouse:${ch}`, ...a);

  const STATES = ['normal', 'select', 'text', 'drag', 'resize'];
  const NAME = { normal: 'Normal', select: 'Select', text: 'Text', drag: 'Drag', resize: 'Resize' };
  const WHEN = {
    normal: 'most of the time', select: 'over buttons and links', text: 'over text you can select or type in',
    drag: 'while you drag something', resize: 'on the edges of windows',
  };
  const local = Platform.say; // the Mac's words, or Windows'
  // The Mac's own pointers, for jobs that use them.
  const MAC = {
    normal: '<svg viewBox="0 0 17 24" width="17" height="24"><use href="#macCursor"/></svg>',
    select: '<svg viewBox="0 0 24 26" width="24" height="26"><path d="M8.5 14V4.2a2 2 0 0 1 4 0V11l5.6 1.2c1.7.4 2.6 1.6 2.4 3.3l-.8 5.2c-.3 2.3-1.7 3.8-4 3.8h-3.2c-1.6 0-2.7-.6-3.6-1.9l-4.7-6.4c-1.2-1.8 1-3.5 2.6-2.2z" fill="#111" stroke="#FFF" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    text: '<svg viewBox="0 0 14 26" width="14" height="26"><path d="M2.5 3Q7 3 7 6.5v13Q7 23 2.5 23M11.5 3Q7 3 7 6.5v13q0 3.5 4.5 3.5" fill="none" stroke="#FFF" stroke-width="4.2" stroke-linecap="round"/><path d="M2.5 3Q7 3 7 6.5v13Q7 23 2.5 23M11.5 3Q7 3 7 6.5v13q0 3.5 4.5 3.5" fill="none" stroke="#111" stroke-width="1.7" stroke-linecap="round"/></svg>',
    resize: '<svg viewBox="0 0 28 18" width="28" height="18"><path d="M2 9l7-6.5V7h10V2.5L26 9l-7 6.5V11H9v4.5z" fill="#111" stroke="#FFF" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  };
  MAC.drag = MAC.normal;

  let lib = null; // what the main process last said: { active, sets, plain, problem, rival }
  const setOf = (id) => lib?.sets.find((x) => x.id === id) || null;
  const active = () => setOf(lib?.active) || lib?.sets[0] || null;
  // What a job shows: { url, kind, s }, or null for the Mac's own. (main.js says the same to the screen.)
  function lookOf(set, st) {
    const v = set.states[st];
    if (v.use === 'normal' && st !== 'normal') { const n = lookOf(set, 'normal'); return n && { ...n, s: { ...n.s, turn: false } }; }
    return v.use === 'own' && v.file ? { url: v.url, kind: v.kind, s: st === 'resize' ? v.s : { ...v.s, turn: true } } : null;
  }

  // ---------- saving ----------
  const saveMouse = (patch) => save({ mouse: { ...S.mouse, ...patch } });
  const keys = shortcutWell({ tool: 'mouse', well: el('mouseWell'), caption: 'mouseCaption', label: local('Keys that swap your pointer with the Mac’s own') });
  el('mousePower').addEventListener('click', (e) => {
    e.currentTarget.blur();
    keys.cancel();
    // Turning it on means you want to see it, even if it was swapped away.
    saveMouse(S.mouse.enabled ? { enabled: false } : { enabled: true, showing: true }).then(pollStatus);
  });
  page.querySelectorAll('[data-flag]').forEach((b) => b.addEventListener('click', () => { b.blur(); saveMouse({ [b.dataset.flag]: !S.mouse[b.dataset.flag] }); }));

  function updateStatus() {
    if (!S?.mouse) return;
    const on = S.mouse.enabled !== false, sym = Platform.keys(S.mouse.keys.symbols);
    const power = el('mousePower');
    power.classList.toggle('off', !on);
    power.setAttribute('aria-pressed', on);
    swapText(el('mousePowerText'), on ? 'Turn off' : 'Turn on');
    page.classList.toggle('off', !on);
    const ready = on && S.mouse.showing && !lib?.problem && !lib?.rival && status.mouseKey !== false;
    el('mouseStatus').classList.toggle('ready', ready);
    swapText(el('mouseStatusText'), !on ? local('Off. The Mac’s own pointer is showing.')
      : lib?.problem ? lib.problem
        : lib?.rival ? 'Mouse Lay is open too, so you may see two pointers. Turn one of them off.'
          : status.mouseKey === false ? `On, but another app uses ${sym}. Pick other keys.`
            : !S.mouse.showing ? `${local('The Mac’s own pointer is showing.')} Press ${sym} for yours.`
              : `On. ${active()?.name || 'Your pointer'} is your pointer.`);
  }
  let started = false;
  function update() {
    if (!S?.mouse) return;
    if (!started) { started = true; keys.render(S.mouse.keys.symbols, { pop: true }); refresh(); }
    page.querySelectorAll('[data-flag]').forEach((b) => b.setAttribute('aria-checked', !!S.mouse[b.dataset.flag]));
    renderSteppers();
    updateStatus();
  }

  // ---------- the two halves ----------
  const HALVES = { looks: ['mouseTabLooks', 'mouseLooks'], feel: ['mouseTabFeel', 'mouseFeel'] };
  let half = 'looks';
  function thumb(animate = true) {
    const b = el(HALVES[half][0]), t = el('mouseSeg').querySelector('.seg-thumb');
    if (!animate) t.style.transition = 'none';
    t.style.width = `${b.offsetWidth}px`;
    t.style.translate = `${b.offsetLeft}px 0`;
    if (!animate) { t.offsetWidth; t.style.transition = ''; }
  }
  function showHalf(next, focus) {
    half = next;
    for (const [k, [tab, panel]] of Object.entries(HALVES)) {
      el(tab).setAttribute('aria-selected', k === half);
      el(tab).tabIndex = k === half ? 0 : -1;
      el(panel).hidden = k !== half;
    }
    page.classList.toggle('feeling', half === 'feel');
    if (focus) el(HALVES[half][0]).focus();
    thumb();
    if (half === 'feel') readSystem(); else draw();
  }
  for (const k of Object.keys(HALVES)) {
    const b = el(HALVES[k][0]);
    b.addEventListener('click', () => showHalf(k));
    b.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') showHalf(k === 'looks' ? 'feel' : 'looks', true); });
  }
  const watchSeg = new ResizeObserver(() => thumb(false));
  watchSeg.observe(el('mouseSeg'));

  // ---------- pictures, drawn small and still ----------
  const stills = new WeakMap(); // element -> its player
  function still(root, set, st, size) {
    const look = lookOf(set, st);
    const key = JSON.stringify([look, st, size]);
    if (root.dataset.key === key) return;
    root.dataset.key = key;
    let p = stills.get(root);
    if (!look) {
      p?.stop();
      stills.delete(root);
      root.innerHTML = `<span class="mown">${MAC[st]}</span>`;
      return;
    }
    if (!p) {
      root.textContent = '';
      p = new PointerPlayer(root);
      p.moving = false;
      stills.set(root, p);
    }
    // The middle of the picture sits in the middle of the box, whatever spot clicks.
    const a = (look.s.rotation * Math.PI) / 180, c = Math.abs(Math.cos(a)), n = Math.abs(Math.sin(a));
    const k = Math.min(1, size / Math.max(look.s.width * c + look.s.height * n, look.s.width * n + look.s.height * c));
    p.setScale(k);
    p.setLooks({ [st]: { ...look, s: { ...look.s, x: 0, y: 0 } } }).then((ok) => root.classList.toggle('broken', ok[st] === false));
    p.show(st);
    p.moveTo(0, 0);
  }

  // ---------- the rack ----------
  function drawRack() {
    const rack = el('mouseRack');
    const had = rack.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    const old = new Map([...rack.children].map((b) => [b.dataset.id, b]));
    const tiles = lib.sets.map((set) => {
      let b = old.get(set.id);
      if (!b) {
        b = make('button', { className: 'mtile' }, make('span', { className: 'mpic' }), make('b'));
        b.dataset.id = set.id;
        b.setAttribute('role', 'radio');
        b.addEventListener('click', () => { call('use', set.id); b.querySelector('.mpic').animate([{ transform: 'scale(0.8)' }, { transform: 'none' }], { duration: 420, easing: BOUNCY }); });
      }
      old.delete(set.id);
      b.setAttribute('aria-checked', set.id === lib.active);
      b.tabIndex = set.id === lib.active ? 0 : -1;
      b.title = set.name;
      b.querySelector('b').textContent = set.name;
      still(b.querySelector('.mpic'), set, 'normal', 46);
      return b;
    });
    let add = old.get('+');
    if (!add) {
      add = make('button', { className: 'mtile madd', innerHTML: '<span class="mpic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></span><b>New</b>', title: 'Make a pointer from your own pictures' });
      add.dataset.id = '+';
      add.addEventListener('click', async () => { const paths = await call('choose', true); if (Array.isArray(paths)) newFrom(paths.map((p) => ({ path: p }))); });
    }
    old.delete('+');
    for (const b of old.values()) b.remove();
    [...tiles, add].forEach((b, i) => { if (rack.children[i] !== b) rack.insertBefore(b, rack.children[i] || null); });
    if (had && had !== '+') rack.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
    if (rack.dataset.at !== lib.active) { rack.dataset.at = lib.active; const t = rack.querySelector('[aria-checked="true"]'); if (t) rack.scrollTop = clamp(rack.scrollTop, t.offsetTop + t.offsetHeight - rack.clientHeight, t.offsetTop); }
  }
  el('mouseRack').addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || e.target.dataset.id === '+') return;
    e.preventDefault();
    const i = lib.sets.findIndex((x) => x.id === lib.active);
    call('use', lib.sets[(i + step + lib.sets.length) % lib.sets.length].id);
  });

  // ---------- the mat: a patch for each job. Each has the Mac's real pointer for it, so yours shows up there ----------
  for (const b of el('mouseMat').children) {
    const st = b.dataset.st;
    let moved = false;
    b.addEventListener('click', () => { if (!moved) openEditor(active().id, st); moved = false; });
    if (st !== 'drag') continue;
    // The page on the Drag patch can really be dragged. It springs back.
    const prop = b.querySelector('.mprop');
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      moved = false;
      b.setPointerCapture(e.pointerId);
      const move = (m) => {
        const dx = m.clientX - e.clientX, dy = m.clientY - e.clientY;
        if (Math.hypot(dx, dy) > 6) { moved = true; b.classList.add('held'); }
        if (moved) prop.style.transform = `translate(${dx}px, ${dy}px) rotate(${clamp(dx / 14, -8, 8)}deg)`;
      };
      b.addEventListener('pointermove', move);
      b.addEventListener('lostpointercapture', () => {
        b.removeEventListener('pointermove', move);
        b.classList.remove('held');
        if (prop.style.transform) prop.animate([{ transform: prop.style.transform }, { transform: 'none' }], { duration: 480, easing: BOUNCY });
        prop.style.transform = '';
      }, { once: true });
    });
  }

  const USES = { own: '', normal: 'Same as Normal', mac: local('Mac’s own') };
  function drawMat() {
    const set = active();
    for (const b of el('mouseMat').children) {
      const st = b.dataset.st, use = set.states[st].use;
      still(b.querySelector('.mpic'), set, st, st === 'normal' ? 64 : 36);
      const lab = b.querySelector('.mlab');
      lab.innerHTML = `${NAME[st]}${USES[use] ? `<small>${USES[use]}</small>` : ''}`;
      b.setAttribute('aria-label', `${NAME[st]}: shown ${WHEN[st]}. ${USES[use] || 'Its own picture'}. Edit.`);
    }
    const name = el('mouseName');
    el('mouseTitle').textContent = set.name;
    el('mouseTitle').hidden = !set.builtin;
    name.hidden = !!set.builtin;
    if (document.activeElement !== name || name.dataset.id !== set.id) name.value = set.name; // not under your typing
    name.dataset.id = set.id;
    el('mouseBlurb').textContent = set.builtin ? (set.edited ? 'You’ve changed this one.' : set.blurb) : 'Click the name to change it.';
    el('mouseReset').hidden = !set.edited;
    el('mouseRemove').hidden = !!set.builtin;
  }
  let hintTimer = null;
  const HINT = 'Point at a patch to try it. Click it to change its picture.';
  function say(text) { // something went wrong, or happened
    const where = box.open ? box.querySelector('.mtoast') : el(half === 'feel' ? 'mouseFeelHint' : 'mouseHint');
    where.textContent = text;
    where.classList.add('told');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { where.classList.remove('told'); if (where.id === 'mouseHint') where.textContent = HINT; else if (where.id === 'mouseFeelHint') where.textContent = ''; }, 7000);
  }
  function draw() {
    if (!lib || page.hidden) return;
    drawRack();
    drawMat();
    if (typeof fit === 'function') fit();
  }
  function take(next) {
    if (!next?.sets) return;
    lib = next;
    draw();
    updateStatus();
    if (box.open && !setOf(edited.id)) closeEditor();
  }
  async function refresh() {
    if (!window.PointerPlayer) await new Promise((done) => { const s = make('script', { src: 'pane://mouse/player.js' }); s.onload = s.onerror = done; document.head.append(s); s.remove(); });
    if (off.signal.aborted) return;
    take(await call('get'));
    if (half === 'feel') readSystem();
  }
  tool.on('mouse:state', take);
  tool.on('mouse:showing', (v) => { if (S?.mouse) { S.mouse.showing = v; update(); } });

  // Asks once more on the button itself.
  function sure(b, fn) {
    const text = b.textContent;
    let timer = null;
    const calm = () => { clearTimeout(timer); timer = null; b.classList.remove('sure'); b.textContent = text; };
    b.addEventListener('click', () => {
      if (timer) { calm(); fn(); return; }
      b.classList.add('sure');
      b.textContent = 'Sure?';
      timer = setTimeout(calm, 3500);
    });
    b.addEventListener('blur', () => { if (timer) calm(); });
  }
  sure(el('mouseRemove'), () => call('remove', active().id));
  sure(el('mouseReset'), () => call('reset', active().id));
  el('mouseCopy').addEventListener('click', async (e) => { e.currentTarget.blur(); await call('duplicate', active().id); el('mouseName').focus(); el('mouseName').select(); });
  const nameBox = el('mouseName');
  nameBox.addEventListener('change', async () => {
    const set = setOf(nameBox.dataset.id); // not active(): you may have just picked another
    const name = set && (await call('rename', set.id, nameBox.value));
    if (set && nameBox.dataset.id === set.id) nameBox.value = typeof name === 'string' ? name : set.name;
  });
  nameBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameBox.blur(); if (e.key === 'Escape') { e.stopPropagation(); nameBox.value = active().name; nameBox.blur(); } });

  // ---------- adding pictures ----------
  function measure({ url, kind }) {
    return new Promise((done, fail) => {
      const m = document.createElement(kind === 'video' ? 'video' : 'img');
      m.onerror = fail;
      // An MP4 can hold only sound: it loads, but has no size.
      if (kind === 'video') { m.muted = true; m.onloadeddata = () => (m.videoWidth ? done([m.videoWidth, m.videoHeight]) : fail()); } else m.onload = () => done([m.naturalWidth || 128, m.naturalHeight || 128]);
      m.src = url;
    });
  }
  // Copies one in and says how it starts out: { value, name, hot }, or null (having said why).
  async function bring(file, like) {
    const r = await call('add', file);
    if (!r || r.message) { say(r?.message || 'That picture couldn’t be added. Try again.'); return null; }
    let size;
    try { size = await measure(r); } catch { say(`${r.name} couldn’t be opened. It may be damaged. Save it as a PNG or GIF and try that.`); return null; }
    const [w, h] = size, big = Math.max(w, h);
    // As big as the one it replaces; else a pointer's usual size. Pictures already that small keep theirs.
    const long = like ? Math.max(like.width, like.height) : big >= 16 && big <= 64 ? big : 48;
    const s = { ...lib.plain, ...(like || {}), width: Math.max(8, round((w * long) / big, 2)), height: Math.max(8, round((h * long) / big, 2)), pixelated: big <= 48 && r.kind !== 'video', rotation: 0, flipX: false, flipY: false, x: 0, y: 0 };
    if (r.hot) Object.assign(s, { x: round((0.5 - r.hot[0]) * s.width, 1), y: round((0.5 - r.hot[1]) * s.height, 1) });
    return { name: r.name, hot: !!r.hot, value: { use: 'own', file: r.file, url: r.url, kind: r.kind, ratio: w / h, s } };
  }
  // Which job a picture is for, going by its name. Covers Windows pointer packs ("Link Select", "Move"…).
  function jobOf(name) {
    const n = name.toLowerCase();
    if (/normal|default/.test(n)) return 'normal';
    if (/resiz|horizontal|vertical|diagonal|(^|[^a-z])(ew|ns|nwse|nesw|size)([^a-z]|$)/.test(n)) return 'resize';
    if (/text|beam|typing|write/.test(n)) return 'text';
    if (/drag|move|grab/.test(n)) return 'drag';
    if (/arrow|normal/.test(n)) return 'normal';
    if (/select|link|hand|click|button|hover|point/.test(n)) return 'select';
    return null;
  }
  let bringing = false;
  async function newFrom(files) {
    if (!files.length || bringing) return;
    bringing = true;
    try {
      const got = [];
      for (const f of files.slice(0, 24)) { const r = await bring(f); if (r) got.push(r); }
      if (!got.length) return;
      const states = {}, spare = [];
      if (got.length === 1) states.normal = got[0].value;
      else for (const g of got) { const st = jobOf(g.name); if (st && !states[st]) states[st] = g.value; else spare.push(g); }
      if (!states.normal && spare.length) states.normal = spare.shift().value;
      if (!states.normal) states.normal = copy(Object.values(states)[0]);
      const id = await call('create', { name: got.length === 1 ? got[0].name : 'My pointer', states });
      if (typeof id !== 'string') { say(id?.message || 'That didn’t work. Try again.'); return; }
      take(await call('get'));
      if (got.length === 1) openEditor(id, 'normal', !got[0].hot);
      else {
        const used = STATES.filter((st) => states[st]).map((st) => NAME[st]);
        say(`Filled ${used.join(', ')}${spare.length ? `. Left out ${spare.slice(0, 3).map((g) => g.name).join(', ')}${spare.length > 3 ? ` and ${spare.length - 3} more` : ''}: no job for ${spare.length > 1 ? 'them' : 'it'}` : ''}. Click a patch to change one.`);
      }
    } finally { bringing = false; }
  }
  async function replace(id, st, file) { // one job's picture, from the mat or the editor
    if (!file || bringing) return;
    bringing = true;
    try {
      const set = box.open && edited.id === id ? edited.set : setOf(id);
      const was = set.states[st];
      const r = await bring(file, was.use === 'own' && was.file ? was.s : null);
      if (!r) return;
      if (!box.open || edited.id !== id) openEditor(id, st);
      else if (edited.st !== st) showState(st);
      change(r.value, null);
      fitStage();
      if (!r.hot) setPicking(true);
    } finally { bringing = false; }
  }
  async function filesFrom(list) {
    return Promise.all([...list].map(async (f) => { const p = scrawl.pathFor(f); return p ? { path: p } : { name: f.name || 'Pasted.png', bytes: await f.arrayBuffer() }; }));
  }
  const here = () => !page.hidden && !document.hidden;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  let depth = 0;
  function over(e) { // what a drop here would do, said on the card
    const patch = !box.open && e?.target.closest?.('.mst');
    const on = e && (box.open || (half === 'looks' && e.target.closest?.('#mouseCard')));
    el('mouseCard').classList.toggle('dropping', !!on && !box.open);
    box.classList.toggle('dropping', !!on && box.open);
    for (const b of el('mouseMat').children) b.classList.toggle('drop', b === patch);
    const text = box.open ? `Drop to use it for ${NAME[edited.st]}` : patch ? `Drop to use it for ${NAME[patch.dataset.st]}` : 'Drop to make a new pointer';
    for (const s of page.querySelectorAll('.mdrop span')) s.textContent = text;
  }
  const listen = (ev, fn) => addEventListener(ev, (e) => { if (here()) fn(e); }, { signal: off.signal });
  listen('dragenter', (e) => { if (hasFiles(e)) { depth++; over(e); } });
  listen('dragleave', (e) => { if (hasFiles(e)) { depth = Math.max(0, depth - 1); if (!depth) over(null); } });
  listen('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); over(e); } });
  listen('drop', async (e) => {
    e.preventDefault();
    depth = 0;
    const patch = !box.open && e.target.closest?.('.mst'), onCard = half === 'looks' && e.target.closest?.('#mouseCard');
    over(null);
    if (!e.dataTransfer.files.length) return;
    const files = await filesFrom(e.dataTransfer.files);
    if (box.open) replace(edited.id, edited.st, files[0]);
    else if (patch) replace(active().id, patch.dataset.st, files[0]);
    else if (onCard) newFrom(files);
  });
  listen('paste', async (e) => {
    if (!e.clipboardData.files.length || half !== 'looks') return;
    e.preventDefault();
    const files = await filesFrom(e.clipboardData.files);
    if (box.open) replace(edited.id, edited.st, files[0]); else newFrom(files);
  });

  // ---------- the editor ----------
  // key, label, the slider's ends, unit, and how far you can type past them.
  const ROWS = {
    place: [['size', 'Size', 8, 200, 'px', 600], ['rotation', 'Turn', -180, 180, '°'], ['x', 'Across', -100, 100, 'px', 600], ['y', 'Down', -100, 100, 'px', 600]],
    look: [['opacity', 'Opacity', 10, 100, '%'], ['brightness', 'Brightness', 0, 200, '%'], ['saturation', 'Color', 0, 300, '%'], ['hue', 'Hue', -180, 180, '°'], ['outline', 'White outline', 0, 12, 'px'], ['shadow', 'Shadow', 0, 100, '%'], ['radius', 'Round corners', 0, 100, '%']],
    motion: [['delay', 'Trail behind', 0, 100, '%'], ['lean', 'Lean as it moves', 0, 100, '%'], ['spin', 'Keep spinning', -720, 720, '°/s'], ['squeeze', 'Squeeze on click', 0, 60, '%']],
  };
  const edited = { id: null, st: 'normal', set: null }; // `set` is ours while the popup is open; each change is sent on
  let panel = 'place', mode = 'edit', picking = false, zoom = 1, centre = { x: 0, y: 0 };
  const past = [], future = [];
  let last = { key: null, at: 0 };
  const stage = el('mouseStage'), frame = el('mouseFrame');
  let still1 = null, live = null; // the players: one held still under the handles, one that follows the mouse
  const V = () => edited.set.states[edited.st];
  const start = () => setOf(edited.id)?.states[edited.st].original || null; // how a built-in one came
  const usual = (k) => (start()?.s || { ...lib.plain })[k];

  // A change to the job being edited. Quick ones with the same key undo together.
  function change(patch, key) {
    const now = performance.now();
    if (!key || key !== last.key || now - last.at > 700) { past.push({ st: edited.st, v: copy(V()) }); if (past.length > 200) past.shift(); future.length = 0; }
    last = { key, at: now };
    edited.set.states[edited.st] = { ...V(), ...patch };
    sendSoon(edited.st);
    drawEditor();
  }
  const tweak = (s, key) => change({ s: { ...V().s, ...s } }, key);
  const waiting = new Set();
  function sendSoon(st) {
    if (!waiting.size) setTimeout(flush, 16); // a timer: frames stop while the window is covered
    waiting.add(st);
  }
  function flush() { for (const st of waiting) call('put', edited.id, st, edited.set.states[st]); waiting.clear(); }
  function travel(from, to) {
    const step = from.pop();
    if (!step) return;
    to.push({ st: step.st, v: copy(edited.set.states[step.st]) });
    edited.set.states[step.st] = step.v;
    last = { key: null, at: 0 };
    sendSoon(step.st);
    if (step.st !== edited.st) showState(step.st); else drawEditor();
  }

  const scaled = (k, { width, height }) => { const f = clamp(k, 8 / Math.min(width, height), 600 / Math.max(width, height)); return { width: round(width * f, 2), height: round(height * f, 2) }; };
  const turned = (d, snap) => { const n = snap ? Math.round(d / 15) * 15 : round(d, 1); return n - 360 * Math.round(n / 360); };
  const long = (s) => Math.max(s.width, s.height);
  // Growing keeps the spot that clicks on the same part of the picture.
  function sizeTo(n) { const s = V().s, to = scaled(n / long(s), s), k = to.width / s.width; return { ...to, x: round(s.x * k, 2), y: round(s.y * k, 2) }; }
  const READ = { size: () => long(V().s) };
  const WRITE = { size: (n) => tweak(sizeTo(n), 'size'), rotation: (n) => tweak({ rotation: turned(n) }, 'rotation') };
  const getRow = (k) => (READ[k] ? READ[k]() : V().s[k]);
  const setRow = (k, n) => (WRITE[k] ? WRITE[k](n) : tweak({ [k]: n }, k));
  const usualRow = (k) => (k === 'size' ? long(start()?.s || { width: 48, height: 48 }) : usual(k));
  const AGAIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5v5h5"/><path d="M5.6 10A7.5 7.5 0 1 1 5 14.5"/></svg>';
  function paintSlider(r, v, lo, hi) { // fills from zero when it goes both ways
    const at = (n) => clamp((n - lo) / (hi - lo), 0, 1) * 100, ends = [lo < 0 ? at(0) : 0, at(v)].sort((a, b) => a - b);
    r.style.setProperty('--from', `${ends[0]}%`);
    r.style.setProperty('--to', `${ends[1]}%`);
  }
  const drawRows = [];
  function buildRows() {
    for (const [p, rows] of Object.entries(ROWS)) {
      const home = box.querySelector(`.mpanel[data-p="${p}"]`);
      for (const [k, label, lo, hi, unit, wide] of rows) {
        const r = make('input', { type: 'range', min: lo, max: hi, step: 1 });
        const n = make('input', { type: 'number', min: lo < 0 ? -(wide || -lo) : lo, max: wide || hi, step: 'any', id: `mouse-${k}` });
        const b = make('button', { className: 'magain', innerHTML: AGAIN, title: `Reset ${label.toLowerCase()}` });
        r.setAttribute('aria-label', label);
        b.setAttribute('aria-label', `Reset ${label.toLowerCase()}`);
        r.addEventListener('input', () => setRow(k, r.valueAsNumber));
        n.addEventListener('change', () => { if (Number.isFinite(n.valueAsNumber)) setRow(k, clamp(n.valueAsNumber, Number(n.min), Number(n.max))); n.value = round(getRow(k), 1); });
        n.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') n.blur();
          const step = { ArrowUp: 1, ArrowDown: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          setRow(k, clamp(round((n.valueAsNumber || 0) + step * (e.shiftKey ? 10 : 1), 1), Number(n.min), Number(n.max)));
          n.value = round(getRow(k), 1);
        });
        b.addEventListener('click', () => setRow(k, usualRow(k)));
        home.append(make('div', { className: 'mrow' }, make('label', { htmlFor: n.id, textContent: label }), r, make('span', { className: 'mnum' }, n, make('i', { textContent: unit })), b));
        drawRows.push(() => {
          const v = getRow(k);
          r.value = v;
          paintSlider(r, v, lo, hi);
          if (document.activeElement !== n) n.value = round(v, 1);
          b.classList.toggle('on', Math.abs(v - usualRow(k)) > 0.05);
        });
      }
    }
    const toggle = (label, k, title) => {
      const b = make('button', { className: 'mtog', textContent: label, title: title || '' });
      b.addEventListener('click', () => tweak({ [k]: !V().s[k] }, null));
      drawRows.push(() => b.setAttribute('aria-pressed', !!V().s[k]));
      return b;
    };
    const pick = make('button', { className: 'mtog', textContent: 'Choose where it clicks' });
    pick.addEventListener('click', () => setPicking(!picking));
    drawRows.push(() => pick.setAttribute('aria-pressed', picking));
    const turn = toggle('Turn to match the edge', 'turn', 'The picture turns for top, bottom and corner edges. Draw it pointing left and right.');
    drawRows.push(() => { turn.hidden = edited.st !== 'resize'; });
    box.querySelector('[data-p="place"]').append(make('div', { className: 'mtogs' }, pick, toggle('Flip sideways', 'flipX'), toggle('Flip over', 'flipY'), turn));
    box.querySelector('[data-p="look"]').append(make('div', { className: 'mtogs' }, toggle('Keep pixels sharp', 'pixelated')));
  }
  buildRows();

  for (const st of STATES) {
    const b = make('button', { textContent: NAME[st] });
    b.dataset.v = st;
    b.setAttribute('role', 'tab');
    b.addEventListener('click', () => showState(st));
    el('mouseStates').append(b);
  }
  // Arrow keys move along a row of tabs or choices.
  for (const g of [el('mouseStates'), el('mousePanels'), el('mouseUse'), box.querySelector('.msurf'), box.querySelector('.mmode')]) {
    g.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const all = [...g.querySelectorAll('button')], next = all[(all.indexOf(e.target) + step + all.length) % all.length];
      next.click();
      g.querySelector('[aria-selected="true"], [aria-checked="true"]')?.focus();
    });
  }
  const mark = (group, v, attr) => { for (const b of group.querySelectorAll('button')) { const on = b.dataset.v === v; b.setAttribute(attr, on); b.tabIndex = on ? 0 : -1; } };

  function openEditor(id, st, pick = false) {
    const set = setOf(id);
    if (!set || !window.PointerPlayer) return;
    if (box.open) closeEditor();
    if (!still1) {
      still1 = new PointerPlayer(el('mouseWorld'));
      still1.moving = false;
      still1.moveTo(0, 0);
      live = new PointerPlayer(el('mouseTry'));
    }
    Object.assign(edited, { id, st, set: copy(set) });
    past.length = future.length = 0;
    last = { key: null, at: 0 };
    mode = 'edit';
    panel = 'place';
    box.showModal();
    scrawl.send('mouse:editing', true);
    document.body.classList.add('medit-open');
    showState(st);
    if (pick) setPicking(true);
    frame.focus({ preventScroll: true, focusVisible: false });
  }
  function closeEditor() { if (box.open) box.close(); }
  box.addEventListener('close', () => {
    flush();
    picking = false;
    scrawl.send('mouse:editing', false);
    document.body.classList.remove('medit-open');
    still1?.stop();
    live?.stop();
    over(null);
    el('mouseMat').querySelector(`[data-st="${edited.st}"]`)?.focus({ preventScroll: true, focusVisible: false });
  });
  box.addEventListener('cancel', (e) => { if (picking) { e.preventDefault(); setPicking(false); } });
  // A click on the dimmed window behind it closes it; a drag that ends out there doesn't.
  let outside = false;
  box.addEventListener('pointerdown', (e) => { outside = e.target === box; });
  box.addEventListener('click', (e) => { if (e.target === box && outside) closeEditor(); });
  el('mouseDone').addEventListener('click', closeEditor);
  el('mouseUndo').addEventListener('click', () => travel(past, future));
  el('mouseRedo').addEventListener('click', () => travel(future, past));
  box.addEventListener('keydown', (e) => {
    if (!Platform.cmd(e) || e.key.toLowerCase() !== 'z' || e.target.type === 'number') return;
    e.preventDefault();
    if (e.shiftKey) travel(future, past); else travel(past, future);
  });
  el('mousePick').addEventListener('click', async () => { const r = await call('choose', false); if (Array.isArray(r) && r[0]) replace(edited.id, edited.st, { path: r[0] }); });
  el('mouseResetOne').addEventListener('click', () => {
    const o = start();
    if (o) change({ ...o, url: `pane://mouse/${o.file}` }, null);
    else change({ s: { ...lib.plain, ...sizeFor(V().ratio) } }, null);
    fitStage();
  });
  const sizeFor = (ratio) => (ratio >= 1 ? { width: 48, height: Math.max(8, round(48 / ratio, 2)) } : { width: Math.max(8, round(48 * ratio, 2)), height: 48 });
  for (const b of el('mousePanels').children) b.addEventListener('click', () => { panel = b.dataset.v; drawEditor(); });
  for (const b of box.querySelector('.mmode').children) b.addEventListener('click', () => setMode(b.dataset.v));
  for (const b of box.querySelector('.msurf').children) b.addEventListener('click', () => { stage.dataset.surface = b.dataset.v; mark(box.querySelector('.msurf'), b.dataset.v, 'aria-checked'); });
  mark(box.querySelector('.msurf'), 'light', 'aria-checked');

  function showState(st) {
    edited.st = st;
    picking = false;
    last = { key: null, at: 0 };
    el('mouseUse').replaceChildren(...[['own', 'Its own'], ...(st === 'normal' ? [] : [['normal', 'Same as Normal']]), ['mac', local('Mac’s own')]].map(([v, label]) => {
      const b = make('button', { textContent: label });
      b.dataset.v = v;
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => {
        if (V().use === v) return;
        if (v === 'own' && !V().file) { // nothing to show yet: start from Normal's picture
          const n = edited.set.states.normal;
          if (n.file) change({ ...copy(n), use: 'own' }, null); else { el('mousePick').click(); return; }
        } else change({ use: v }, null);
        fitStage();
      });
      return b;
    }));
    drawEditor();
    fitStage();
  }
  function setPicking(on) { picking = on && V().use === 'own'; if (picking) mode = 'edit'; drawEditor(); }
  function setMode(m) {
    mode = m;
    picking = false;
    if (m === 'try') { const r = stage.getBoundingClientRect(); live.moveTo(r.width / 2, r.height / 2); live.settle(); }
    drawEditor();
  }

  function drawEditor() {
    if (!edited.set) return;
    const set = edited.set, st = edited.st, v = V(), look = lookOf(set, st), own = v.use === 'own' && !!look;
    el('mouseEditTitle').textContent = setOf(edited.id)?.name || set.name;
    mark(el('mouseStates'), st, 'aria-selected');
    mark(el('mouseUse'), v.use, 'aria-checked');
    mark(el('mousePanels'), panel, 'aria-selected');
    mark(box.querySelector('.mmode'), mode, 'aria-checked');
    for (const p of box.querySelectorAll('.mpanel')) p.hidden = p.dataset.p !== panel;
    el('mouseOpts').hidden = !own;
    el('mousePick').hidden = v.use !== 'own';
    el('mouseResetOne').hidden = !own && !start();
    el('mouseResetOne').textContent = start() ? `Reset ${NAME[st]} to how it came` : 'Reset size, look and motion';
    el('mouseUndo').disabled = !past.length;
    el('mouseRedo').disabled = !future.length;
    stage.classList.toggle('trying', mode === 'try');
    stage.classList.toggle('picking', picking);
    stage.classList.toggle('own', own);
    const none = el('mouseNone');
    none.hidden = own || (mode === 'try' && !!look);
    if (!none.hidden) {
      still(none.querySelector('span'), set, st, 90);
      none.querySelector('p').textContent = look ? `${NAME[st]} looks the same as Normal. Pick “Its own” to change it.` : `${local('The Mac’s own pointer')} shows ${WHEN[st]}.`;
    }
    el('mouseSay').textContent = picking ? 'Click the part of the picture that should do the clicking. Esc keeps it as it is.'
      : mode === 'try' ? (st === 'resize' && v.s.turn ? 'Move to the edges to see it turn.' : 'Move and click in here.') : own ? `Shown ${WHEN[st]}.` : '';
    const tell = (ok) => { stage.classList.toggle('broken', !!look && ok[st] === false); };
    still1.setLooks(own ? { [st]: look } : {}).then(tell);
    still1.show(st);
    live.setLooks(look ? { [st]: look } : {});
    live.show(st, live.angle);
    if (own) {
      still(box.querySelector('.mthumb'), { states: { ...set.states, [st]: { ...v, s: { ...v.s, rotation: 0 } } } }, st, 34);
      drawRows.forEach((f) => f());
    }
    layout();
  }

  // ---------- the editor's mat ----------
  function layout() {
    const s = V().s, cx = stage.clientWidth / 2 - centre.x * zoom, cy = stage.clientHeight / 2 - centre.y * zoom, w = s.width * zoom, h = s.height * zoom;
    for (const n of [el('mouseWorld'), el('mouseGhost')]) n.style.transform = `translate(${cx}px, ${cy}px) scale(${zoom})`;
    el('mouseSpot').style.transform = `translate(${cx}px, ${cy}px)`;
    Object.assign(frame.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${cx + s.x * zoom - w / 2}px, ${cy + s.y * zoom - h / 2}px) rotate(${s.rotation}deg)` });
    frame.classList.toggle('small', Math.min(w, h) < 60);
    el('mouseFit').textContent = `${Math.round(zoom * 100)}%`;
  }
  function fitStage() { // the picture and the spot that clicks, both in view
    const { x, y, width, height } = V().s, reach = Math.hypot(width, height) / 2;
    const [l, r, t, b] = [Math.min(0, x - reach), Math.max(0, x + reach), Math.min(0, y - reach), Math.max(0, y + reach)];
    centre = { x: (l + r) / 2, y: (t + b) / 2 };
    zoom = clamp(Math.min((stage.clientWidth - 70) / (r - l), (stage.clientHeight - 130) / (b - t)), 0.2, 5);
    layout();
  }
  el('mouseFit').addEventListener('click', fitStage);
  const watchStage = new ResizeObserver(() => { if (box.open) fitStage(); });
  watchStage.observe(stage);
  stage.addEventListener('wheel', (e) => {
    if (mode !== 'edit') return;
    e.preventDefault();
    zoom = clamp(zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), 0.2, 10);
    layout();
  }, { passive: false });
  const spin = ({ x, y }, deg) => { const a = (deg * Math.PI) / 180; return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) }; };
  // Where that is, in points from the spot that clicks.
  const world = (e) => { const r = stage.getBoundingClientRect(); return { x: (e.clientX - r.left - r.width / 2) / zoom + centre.x, y: (e.clientY - r.top - r.height / 2) / zoom + centre.y }; };
  let dragId = 0;
  frame.addEventListener('pointerdown', (e) => {
    if (picking || e.button !== 0) return;
    e.preventDefault();
    frame.focus({ focusVisible: false });
    frame.setPointerCapture(e.pointerId);
    const s0 = { ...V().s }, from = world(e), h = e.target.dataset.h, key = `drag${++dragId}`;
    const hold = (s) => { last.at = performance.now(); tweak(s, key); }; // one drag is one undo, however slow
    let move;
    if (!h) {
      move = (m) => { const p = world(m); let dx = p.x - from.x, dy = p.y - from.y; if (m.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } hold({ x: clamp(round(s0.x + dx, 1), -600, 600), y: clamp(round(s0.y + dy, 1), -600, 600) }); };
    } else if (h === 'rotate') {
      const angle = (p) => (Math.atan2(p.y - s0.y, p.x - s0.x) * 180) / Math.PI;
      move = (m) => hold({ rotation: turned(s0.rotation + angle(world(m)) - angle(from), m.shiftKey) });
    } else {
      // In the picture's own, unturned frame, with the far side pinned.
      const [hx, hy] = h.split(',').map(Number);
      const pin = spin({ x: (-hx * s0.width) / 2, y: (-hy * s0.height) / 2 }, s0.rotation);
      move = (m) => {
        const p = world(m), d = spin({ x: p.x - from.x, y: p.y - from.y }, -s0.rotation);
        let { width, height } = s0;
        if (hx && hy) ({ width, height } = scaled(1 + (d.x * hx * width + d.y * hy * height) / (width ** 2 + height ** 2), s0));
        else if (hx) width = round(clamp(width + d.x * hx, 8, 600), 2);
        else height = round(clamp(height + d.y * hy, 8, 600), 2);
        const mid = spin({ x: (hx * width) / 2, y: (hy * height) / 2 }, s0.rotation);
        hold({ width, height, x: round(s0.x + pin.x + mid.x, 2), y: round(s0.y + pin.y + mid.y, 2) });
      };
    }
    frame.addEventListener('pointermove', move);
    frame.addEventListener('lostpointercapture', () => frame.removeEventListener('pointermove', move), { once: true });
  });
  frame.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    const n = e.shiftKey ? 10 : 1, s = V().s;
    tweak({ x: clamp(round(s.x + d[0] * n, 1), -600, 600), y: clamp(round(s.y + d[1] * n, 1), -600, 600) }, 'nudge');
  });
  stage.addEventListener('click', (e) => {
    if (!picking || e.target.closest('button')) return;
    const p = world(e), s = V().s;
    picking = false;
    tweak({ x: clamp(round(s.x - p.x, 1), -600, 600), y: clamp(round(s.y - p.y, 1), -600, 600) }, null);
    fitStage();
  });
  stage.addEventListener('pointermove', (e) => {
    if (mode !== 'try') return;
    const r = stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let a = 0;
    if (edited.st === 'resize') { // which edge, or corner, it's near
      const L = x < 60, R = x > r.width - 60, T = y < 60, B = y > r.height - 60;
      a = (L && T) || (R && B) ? 45 : (R && T) || (L && B) ? -45 : T || B ? 90 : 0;
    }
    if (a !== live.angle) live.show(edited.st, a);
    live.moveTo(x, y);
    el('mouseTry').hidden = !!e.target.closest('button');
  });
  stage.addEventListener('pointerdown', () => { if (mode === 'try') live.press(true); });
  addEventListener('pointerup', () => live?.press(false), { signal: off.signal });

  // ---------- the Mac's mouse settings ----------
  const FEEL = Platform.isWin ? [ // on Windows' own scales; the touchpad's settings aren't an app's to change
    { k: 'speed', name: 'Pointer speed', about: 'With a mouse or a touchpad.', lo: 1, hi: 20, step: 1, ends: ['Slow', 'Fast'] },
    { k: 'scroll', name: 'Scrolling speed', about: 'Lines for each notch of the wheel.', lo: 1, hi: 20, step: 1, ends: ['Slow', 'Fast'] },
    { k: 'dbl', name: 'Double-click time', about: 'Time for the second click.', lo: 0.2, hi: 0.9, step: 0.05, say: (v) => `${round(v, 2)} s`, ends: ['Quick', 'Patient'], pad: true },
    { k: 'size', name: 'Pointer size', about: 'Windows’ own pointer.', lo: 1, hi: 4, step: 0.1, say: (v) => `${round(v, 1)}×`, ends: ['Normal', 'Large'] },
    { k: 'linear', name: 'Acceleration', about: 'Moves further when you move faster. Off suits games. Windows calls it Enhance pointer precision.', flip: true },
  ] : [
    { k: 'speed', name: 'Pointer speed', about: 'With a mouse.', lo: 0, hi: 6, step: 0.05, ends: ['Slow', 'Fast'] },
    { k: 'track', name: 'Trackpad speed', about: 'With a trackpad.', lo: 0, hi: 6, step: 0.05, ends: ['Slow', 'Fast'] },
    { k: 'scroll', name: 'Scrolling speed', about: 'With the mouse’s wheel.', lo: 0, hi: 6, step: 0.05, ends: ['Slow', 'Fast'] },
    { k: 'dbl', name: 'Double-click time', about: 'Time for the second click.', lo: 0.15, hi: 3, step: 0.05, say: (v) => `${round(v, 2)} s`, ends: ['Quick', 'Patient'], pad: true },
    { k: 'size', name: 'Pointer size', about: 'The Mac’s own pointer.', lo: 1, hi: 4, step: 0.1, say: (v) => `${round(v, 1)}×`, ends: ['Normal', 'Large'] },
    { k: 'linear', name: 'Acceleration', about: 'Moves further when you move faster. Off suits games.', flip: true },
    { k: 'natural', name: 'Natural scrolling', about: 'Pages follow your fingers.' },
    { k: 'jump', name: 'Jump in scroll bars', about: 'A click goes to that spot, not the next page.' },
  ];
  let sys = null; // { values: { key: { v, usual, can, set } }, touched }
  const feelRows = new Map();
  for (const f of FEEL) {
    const again = make('button', { className: 'magain', innerHTML: AGAIN, title: local('Reset to the macOS default') });
    again.setAttribute('aria-label', local(`Reset ${f.name.toLowerCase()} to the macOS default`));
    again.addEventListener('click', () => setFeel({ [f.k]: null }));
    const words = make('div', {}, make('h3', { textContent: f.name }), make('p', { textContent: f.about }));
    const row = make('div', { className: 'frow' });
    const r = { row, again };
    if (f.lo === undefined) {
      r.sw = make('button', { className: 'switch' });
      r.sw.setAttribute('role', 'switch');
      r.sw.setAttribute('aria-label', f.name);
      r.sw.addEventListener('click', () => { const now = sys?.values[f.k]?.v; setFeel({ [f.k]: now ? 0 : 1 }); });
      row.append(words, again, r.sw);
    } else {
      r.range = make('input', { type: 'range', min: f.lo, max: f.hi, step: f.step });
      r.range.setAttribute('aria-label', f.name);
      r.val = make('b', { className: 'fval' });
      r.range.addEventListener('input', () => { r.busy = performance.now(); setFeel({ [f.k]: r.range.valueAsNumber }); });
      row.classList.add('slide');
      row.append(words, r.val, again, make('span', { className: 'fends' }, make('i', { textContent: f.ends[0] }), make('span', { className: 'ftrack' }, make('u'), r.range), make('i', { textContent: f.ends[1] })));
      if (f.pad) {
        const pad = make('button', { className: 'fpad', textContent: 'Double-click here to test' });
        pad.addEventListener('click', (e) => { if (e.detail < 2) pad.textContent = 'One click…'; });
        let t = null;
        pad.addEventListener('dblclick', () => {
          pad.textContent = 'That’s a double-click';
          pad.classList.add('yes');
          pad.animate([{ transform: 'scale(0.94)' }, { transform: 'none' }], { duration: 420, easing: BOUNCY });
        });
        const calm = () => { clearTimeout(t); t = setTimeout(() => { pad.classList.remove('yes'); pad.textContent = 'Double-click here to test'; }, 3200); };
        pad.addEventListener('click', calm);
        row.append(pad);
      }
    }
    feelRows.set(f.k, r);
    el('mouseSliders').append(row);
  }
  function drawFeel() {
    for (const f of FEEL) {
      const r = feelRows.get(f.k), now = sys?.values[f.k];
      r.row.classList.toggle('cant', !now || !now.can);
      if (!now) continue;
      r.again.classList.toggle('on', !!now.can && Math.abs(now.v - now.usual) > 0.011);
      if (r.sw) { r.sw.setAttribute('aria-checked', f.flip ? !now.v : !!now.v); r.sw.disabled = !now.can; continue; }
      r.range.disabled = !now.can;
      if (!r.busy || performance.now() - r.busy > 400) r.range.value = now.v; // not under your finger
      paintSlider(r.range, r.range.valueAsNumber, f.lo, f.hi);
      r.range.parentNode.style.setProperty('--usual', (now.usual - f.lo) / (f.hi - f.lo));
      const v = r.busy && performance.now() - r.busy <= 400 ? r.range.valueAsNumber : now.v;
      r.val.textContent = f.say ? f.say(v) : round(v, 2);
    }
    el('mouseAll').disabled = !sys || !FEEL.some((f) => { const n = sys.values[f.k]; return n?.can && Math.abs(n.v - n.usual) > 0.011; });
    el('mouseBack').hidden = !sys?.touched;
  }
  function takeSystem(v) {
    if (v?.values) sys = v;
    else say(local('macOS didn’t take that. Try again, or use Mouse in System Settings.'));
    drawFeel();
  }
  async function readSystem() { const v = await call('system'); if (v?.values) sys = v; else if (!sys) say(local('The Mac’s mouse settings couldn’t be read. Quit Pane and open it again.')); drawFeel(); if (typeof fit === 'function') fit(); }
  let feelRun = 0;
  async function setFeel(patch) {
    const run = ++feelRun;
    // Shown at once, then again as macOS has it.
    if (sys) for (const [k, v] of Object.entries(patch)) if (sys.values[k]) sys.values[k].v = v ?? sys.values[k].usual;
    for (const k of Object.keys(patch)) if (patch[k] === null) feelRows.get(k).busy = 0;
    drawFeel();
    const v = await call('system:set', patch);
    if (run === feelRun) takeSystem(v);
  }
  const calmRows = () => feelRows.forEach((r) => { r.busy = 0; });
  sure(el('mouseAll'), async () => { calmRows(); takeSystem(await call('system:reset')); });
  el('mouseBack').addEventListener('click', async () => { calmRows(); takeSystem(await call('system:restore')); });
  drawFeel();

  // ---------- coming and going ----------
  const shows = new MutationObserver(() => {
    if (page.hidden) { closeEditor(); return; }
    thumb(false);
    if (started) refresh();
  });
  shows.observe(page, { attributes: true, attributeFilter: ['hidden'] });
  // Back from System Settings, or another app: it may all have changed.
  addEventListener('focus', () => { if (here() && started) refresh(); }, { signal: off.signal });

  return {
    update, status: updateStatus,
    gone: () => { shows.disconnect(); watchSeg.disconnect(); watchStage.disconnect(); closeEditor(); document.body.classList.remove('medit-open'); off.abort(); keys.gone(); },
  };
});
