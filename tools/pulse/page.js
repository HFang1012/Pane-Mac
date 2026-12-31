// The Pulse page of the settings window, loaded when Pulse is downloaded and dropped when it's removed (toolPage in
// switcher.js). Shares S, save(), swapText(), status, pollStatus() and openDemo() with settings.js.
//
// The card holds every profile. Each shows what it does, its key, and its pulse line: one second of its rhythm (or
// four beats of a slow one), a mark per click, spaced by its rate and shaken by its randomness. While it runs, the
// marks light in time.
toolPage('pulse', ({ on }) => {
  const page = document.getElementById('pulsePage');
  const $p = (id) => document.getElementById(id);
  const list = $p('pulseList');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const MOST = 12;

  // ---------- saving ----------
  // Edits land here first, so quick ones in a row build on each other rather than on settings still on their way back.
  let local = null, pending = 0;
  const profiles = () => local || S.pulse.profiles;
  const byId = (id) => profiles().find((p) => p.id === id);
  function saveAll(patch) {
    pending++;
    return save({ pulse: { ...S.pulse, profiles: profiles(), ...patch } }).finally(() => { if (--pending === 0) { local = null; render(); } });
  }
  function commit(next) {
    local = next;
    render();
    return saveAll({});
  }
  const patch = (id, fn) => commit(profiles().map((p) => (p.id === id ? fn(structuredClone(p)) : p)));

  // ---------- words ----------
  const PER = { sec: 1000, min: 60000 }, EVERY = { ms: 1, s: 1000, m: 60000 };
  const interval = (p) => {
    const v = Math.max(0.0001, Number(p.rate) || 1);
    return Math.min(86400000, Math.max(1, p.unit in PER ? PER[p.unit] / v : v * EVERY[p.unit]));
  };
  const num = (v) => (v >= 100 ? fmt(v) : String(+v.toFixed(v >= 10 ? 1 : 2)));
  function pace(p) {
    const v = Number(p.rate);
    if (p.unit === 'sec') return `${num(v)} a second`;
    if (p.unit === 'min') return `${num(v)} a minute`;
    return `every ${num(v)} ${{ ms: 'ms', s: v === 1 ? 'second' : 'seconds', m: v === 1 ? 'minute' : 'minutes' }[p.unit]}`;
  }
  const BUTTON = { left: 'Left', right: 'Right', middle: 'Middle' };
  const TIMES = { 1: 'click', 2: 'double-click', 3: 'triple-click' };
  function doing(p) {
    const a = p.action;
    if (a.kind === 'key') return a.key ? `Press ${Platform.keys(a.key.symbols)}` : 'Press a key (choose one below)';
    if (a.kind === 'scroll') return `Scroll ${a.dir} ${a.amount} ${a.amount === 1 ? 'line' : 'lines'}`;
    if (a.kind === 'type') return a.text ? `Type “${a.text.length > 16 ? `${a.text.slice(0, 15).trimEnd()}…` : a.text}”` : 'Type (nothing yet)';
    return `${BUTTON[a.button]} ${TIMES[a.times]}`;
  }
  function where(p) {
    if (!['click', 'scroll'].includes(p.action.kind)) return '';
    if (p.where === 'pointer') return ' at the pointer';
    const n = p.spots.length;
    return n === 0 ? ' at spots (none yet)' : n === 1 ? ' at one spot' : ` at ${n} spots in turn`;
  }
  const summary = (p) => `${doing(p)}${where(p)}, ${pace(p)}`;
  const NOUN = { click: 'clicks', key: 'presses', scroll: 'scrolls', type: 'times' };

  // Steppers: a few values each, labelled.
  const STEPS = {
    jitter: { values: [0, 5, 10, 20, 35, 50], label: (v) => (v ? `±${v}%` : 'Off') },
    press: { values: [0, 10, 25, 50, 100, 250, 500, 1000, 2000, 5000], label: (v) => (!v ? 'Instant' : v < 1000 ? `${v} ms` : `${v / 1000} s`) },
    wiggle: { values: [0, 2, 5, 10, 20, 40, 80], label: (v) => (v ? `${v} px` : 'Exact') },
    amount: { values: [1, 2, 3, 5, 10, 20], label: (v) => `${v} ${v === 1 ? 'line' : 'lines'}` },
    delay: { values: [0, 500, 1000, 2000, 3000, 5000, 10000, 30000, 60000], label: (v) => (!v ? 'Right away' : v < 60000 ? `${v / 1000} s` : '1 min') },
  };
  const stepGet = (p, k) => (k === 'amount' ? p.action.amount : p[k]);
  function stepTo(v, k, dir) {
    const vals = STEPS[k].values, i = vals.indexOf(v);
    if (i >= 0) return vals[i + dir];
    return dir > 0 ? vals.find((x) => x > v) : [...vals].reverse().find((x) => x < v);
  }

  // ---------- the pulse line ----------
  // Shaken afresh each time it's drawn, and again on every pass while it runs (nextPass), as the real clicks are.
  function beats(p) {
    const every = interval(p), win = every <= 1000 ? 1000 : every * 4, j = p.jitter / 100;
    const marks = [];
    for (let t = 0; t < win && marks.length < 60; t += every * (1 + j * (Math.random() * 2 - 1))) marks.push(t);
    const span = win < 60000 ? `${+(win / 1000).toFixed(1)} ${win === 1000 ? 'second' : 'seconds'}` : `${+(win / 60000).toFixed(1)} min`;
    const dense = 1000 / every > 60;
    return {
      win, dense, span,
      html: marks.map((t) => `<i style="left:${((t / win) * 100).toFixed(2)}%;--t:${Math.round(t)}ms"></i>`).join(''),
    };
  }

  // ---------- icons ----------
  const ICON = {
    play: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 2.2v7.6L9.8 6z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    stop: '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2" width="8" height="8" rx="2" fill="currentColor"/></svg>',
    x: '<svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2 2 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    minus: '<svg width="11" height="11" viewBox="0 0 11 11"><path d="M2 5.5h7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    plus: '<svg width="11" height="11" viewBox="0 0 11 11"><path d="M2 5.5h7M5.5 2v7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    chev: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 3.8 5 6.3l2.5-2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  const MODS = Platform.isWin ? 'Ctrl, Alt, Shift, Win or Fn' : 'fn ⌃ ⌥ ⇧ ⌘';
  const caps = (symbols, pop = false) => symbols.map((s, i) => `<kbd class="${s.length > 1 ? 'word' : ''}${pop ? ' pop' : ''}" style="--d:${i * 40}ms">${esc(s)}</kbd>`).join('');
  const picks = (act, opts, label) => `<div class="picks" role="radiogroup" aria-label="${label}">${opts.map(([v, t]) => `<button role="radio" data-act="${act}" data-v="${v}">${t}</button>`).join('')}</div>`;
  const stepper = (k, label) => `<div class="pu-step" data-step="${k}" role="group" aria-label="${label}"><button data-act="step" data-dir="-1" aria-label="Less">${ICON.minus}</button><span class="val" aria-live="polite"></span><button data-act="step" data-dir="1" aria-label="More">${ICON.plus}</button></div>`;

  // ---------- one profile ----------
  const els = new Map(); // id -> { root, beatKey }
  let open = null; // the profile whose settings show
  let listen = null; // { id, what: 'trigger'|'action'|'master' } while a key is being chosen
  let notes = new Map(); // id -> a line under its keys (a clash, say)
  let armed = null; // Delete was pressed once
  let live = { runs: {}, last: {} };
  let pulse = { trusted: false, tap: false, helper: false };

  function make(p) {
    const root = document.createElement('div');
    root.className = 'pu-prof';
    root.dataset.id = p.id;
    const eid = `pu-${p.id}`;
    root.innerHTML = `
      <div class="pu-top">
        <button class="pu-run" data-act="run"></button>
        <button class="pu-main" data-act="open" aria-expanded="false" aria-controls="${eid}">
          <b class="pu-name"></b>
          <span class="pu-sum"></span>
        </button>
        <span class="pu-trig" aria-hidden="true"></span>
        <button class="switch small" role="switch" data-act="on"></button>
      </div>
      <div class="pu-beat" aria-hidden="true"><span class="ticks"></span><small></small></div>
      <div class="collapse pu-edit" id="${eid}"><div><div class="pu-form">
        <div class="pu-row"><h3>Name</h3><input class="pu-text" data-field="name" maxlength="32" spellcheck="false" aria-label="Profile name"></div>

        <h4>What it does</h4>
        <div class="pu-row">${picks('kind', [['click', 'Click'], ['key', 'Key'], ['scroll', 'Scroll'], ['type', 'Type']], 'What it does')}</div>
        <div class="pu-row" data-for="click"><h3>Button</h3>${picks('button', [['left', 'Left'], ['right', 'Right'], ['middle', 'Middle']], 'Mouse button')}</div>
        <div class="pu-row" data-for="click"><h3>Each time</h3>${picks('times', [['1', 'Click'], ['2', 'Double'], ['3', 'Triple']], 'Clicks each time')}</div>
        <div class="pu-row" data-for="key"><h3>Key to press</h3><button class="pu-well" data-act="actionkey"></button></div>
        <div class="pu-row" data-for="scroll"><h3>Direction</h3>${picks('dir', [['up', 'Up'], ['down', 'Down'], ['left', 'Left'], ['right', 'Right']], 'Scroll direction')}</div>
        <div class="pu-row" data-for="scroll"><h3>How far</h3>${stepper('amount', 'How far')}</div>
        <div class="pu-row stack" data-for="type"><h3>Text to type</h3><textarea class="pu-area" data-field="text" rows="2" maxlength="500" spellcheck="false" placeholder="gg" aria-label="Text to type"></textarea><p class="pu-hint">A new line presses Return.</p></div>

        <h4>How fast</h4>
        <div class="pu-row"><h3>Rate</h3><span class="pu-rate"><input class="pu-num" data-field="rate" type="number" min="0.001" step="any" aria-label="Rate"><span class="pu-sel"><select data-field="unit" aria-label="Rate unit"><option value="sec">a second</option><option value="min">a minute</option><option value="ms">ms apart</option><option value="s">s apart</option><option value="m">min apart</option></select>${ICON.chev}</span></span></div>
        <p class="pu-hint warn pu-fast" hidden>That’s very fast. Some apps can’t keep up with more than 100 a second.</p>
        <div class="pu-row"><div><h3>Randomness</h3><p>Shakes each gap, so it doesn’t look like a machine.</p></div>${stepper('jitter', 'Randomness')}</div>
        <div class="pu-row" data-for="click key"><div><h3>Hold each press</h3><p>For games that miss a quick tap.</p></div>${stepper('press', 'Hold each press')}</div>

        <h4 data-for="click scroll">Where</h4>
        <div class="pu-row" data-for="click scroll">${picks('where', [['pointer', 'At the pointer'], ['spots', 'At spots']], 'Where')}</div>
        <div class="pu-spots" data-for="click scroll" data-where="spots">
          <div class="pu-spotlist"></div>
          <button class="pill ghost" data-act="addspot">Pick a spot</button>
          <div class="pu-row"><div><h3>Wiggle</h3><p>Lands somewhere this close to each spot.</p></div>${stepper('wiggle', 'Wiggle')}</div>
        </div>

        <h4>Start and stop</h4>
        <div class="pu-row"><h3>Key</h3><span class="pu-keyset"><button class="pu-well" data-act="trigger"></button><button class="pu-clear" data-act="notrigger">No key</button></span></div>
        <p class="pu-hint pu-note"></p>
        <div class="pu-row"><h3>The key</h3>${picks('mode', [['toggle', 'Starts and stops'], ['hold', 'Runs while held']], 'How the key works')}</div>
        <div class="pu-row" data-mode="toggle"><div><h3>Start after</h3><p>Once you press its key.</p></div>${stepper('delay', 'Start after')}</div>
        <div class="pu-row"><h3>Stop after</h3><span class="pu-stopset">${picks('stopkind', [['never', 'Never'], ['count', 'A number'], ['time', 'A time']], 'Stop after')}</span></div>
        <div class="pu-row pu-stopn"><h3></h3><span class="pu-rate"><input class="pu-num" data-field="stopn" type="number" min="1" step="1" aria-label="Stop after"><span class="pu-unit"></span></span></div>

        <div class="pu-foot">
          <button class="pill ghost" data-act="dup">Duplicate</button>
          <button class="pu-del" data-act="del">Delete</button>
        </div>
      </div></div></div>`;
    return { root, beatKey: '' };
  }

  // Shows `p` in its element, leaving alone whatever you're typing in.
  function fill(el, p) {
    const r = el.root, q = (s) => r.querySelector(s), all = (s) => r.querySelectorAll(s);
    const a = p.action, isOpen = open === p.id;
    r.classList.toggle('off', !p.on);
    r.classList.toggle('open', isOpen);
    q('.pu-name').textContent = p.name;
    q('.pu-sum').textContent = summary(p);
    q('.pu-main').setAttribute('aria-expanded', isOpen);
    q('.pu-main').setAttribute('aria-label', `${p.name}: ${summary(p)}. ${isOpen ? 'Hide' : 'Show'} its settings.`);
    q('.pu-edit').classList.toggle('open', isOpen);
    q('.pu-edit').inert = !isOpen;
    const sw = q('[data-act="on"]');
    sw.setAttribute('aria-checked', p.on);
    sw.setAttribute('aria-label', `Use ${p.name}`);
    q('.pu-trig').innerHTML = p.trigger ? caps(p.trigger.symbols) : '<em>No key</em>';

    // The pulse line, redrawn only when its rhythm changes.
    const dk = `${interval(p)}|${p.jitter}`;
    if (el.beatKey !== dk) {
      el.beatKey = dk;
      const d = beats(p);
      el.win = d.win;
      q('.pu-beat .ticks').innerHTML = d.html;
      q('.pu-beat .ticks').style.setProperty('--win', `${d.win}ms`);
      q('.pu-beat').classList.toggle('dense', d.dense);
      q('.pu-beat small').textContent = d.span;
    }

    // Choices.
    const checks = { kind: a.kind, button: a.button, times: String(a.times), dir: a.dir, where: p.where, mode: p.mode, stopkind: p.stop.kind };
    all('.picks button[data-act]').forEach((b) => b.setAttribute('aria-checked', checks[b.dataset.act] === b.dataset.v));
    all('[data-for]').forEach((x) => { x.hidden = !x.dataset.for.split(' ').includes(a.kind); });
    const spots = q('.pu-spots');
    if (!spots.hidden) spots.hidden = p.where !== 'spots';
    all('[data-mode]').forEach((x) => { x.hidden = x.dataset.mode !== p.mode; });
    all('.pu-step').forEach((s) => {
      const k = s.dataset.step, v = stepGet(p, k);
      s.querySelector('.val').textContent = STEPS[k].label(v);
      const [dec, inc] = s.querySelectorAll('button');
      dec.disabled = stepTo(v, k, -1) === undefined;
      inc.disabled = stepTo(v, k, 1) === undefined;
    });
    const setVal = (sel, v) => { const x = q(sel); if (x && document.activeElement !== x && x.value !== String(v)) x.value = v; };
    setVal('[data-field="name"]', p.name);
    setVal('[data-field="text"]', a.text);
    setVal('[data-field="rate"]', p.rate);
    setVal('[data-field="unit"]', p.unit);
    q('.pu-fast').hidden = interval(p) >= 10;
    const stopN = q('.pu-stopn');
    stopN.hidden = p.stop.kind === 'never';
    stopN.querySelector('h3').textContent = p.stop.kind === 'time' ? 'Seconds' : 'How many';
    stopN.querySelector('.pu-unit').textContent = p.stop.kind === 'time' ? 'seconds' : NOUN[a.kind];
    setVal('[data-field="stopn"]', p.stop.kind === 'time' ? p.stop.secs : p.stop.count);

    // Spots, numbered in the order they're clicked.
    const sk = JSON.stringify(p.spots);
    const sl = q('.pu-spotlist');
    if (sl.dataset.k !== sk) {
      sl.dataset.k = sk;
      sl.innerHTML = p.spots.length
        ? p.spots.map((s, i) => `<span class="pu-spot"><i>${i + 1}</i><b>${s.x}, ${s.y}</b><button data-act="dropspot" data-i="${i}" aria-label="Remove spot ${i + 1}">${ICON.x}</button></span>`).join('')
        : '<p class="pu-hint">No spots yet. Pick one, then click it on your screen.</p>';
    }

    // Keys: the one to press, and the one that starts it.
    const wellText = (what, key, none) => (listen?.id === p.id && listen.what === what ? '<span class="prompt">Press a key…</span>' : key ? caps(key.symbols) : `<span class="prompt">${none}</span>`);
    const aw = q('[data-act="actionkey"]'), tw = q('[data-act="trigger"]');
    aw.innerHTML = wellText('action', a.key, 'Choose a key');
    aw.classList.toggle('listening', listen?.id === p.id && listen.what === 'action');
    aw.setAttribute('aria-label', a.key ? `Key to press: ${a.key.name}. Click to change.` : 'Choose a key to press');
    tw.innerHTML = wellText('trigger', p.trigger, 'Choose a key');
    tw.classList.toggle('listening', listen?.id === p.id && listen.what === 'trigger');
    tw.setAttribute('aria-label', p.trigger ? `Starts with ${p.trigger.name}. Click to change.` : 'Choose a key that starts it');
    q('[data-act="notrigger"]').hidden = !p.trigger;
    const note = notes.get(p.id);
    const n = q('.pu-note');
    n.textContent = note?.text || (listen?.id === p.id && listen.what === 'trigger' ? `A key, a key with ${MODS}, or a mouse’s middle or side button. Esc cancels.` : '');
    n.classList.toggle('warn', !!note?.warn);
    n.hidden = !n.textContent;

    const del = q('[data-act="del"]');
    del.textContent = armed === p.id ? 'Click again to delete' : 'Delete';
    del.classList.toggle('armed', armed === p.id);
    fillRun(el, p);
  }

  // While a shaken profile runs, each pass of its line gets marks of its own, never the last ones over again.
  function nextPass(el, id, going) {
    if (!going) { clearTimeout(el.pass); el.pass = null; return; }
    if (el.pass) return;
    el.pass = setTimeout(() => {
      el.pass = null;
      const p = byId(id);
      if (!p || !el.root.isConnected || !el.root.querySelector('.pu-beat.going')) return;
      const line = el.root.querySelector('.ticks'), past = [...line.children];
      if (!document.hidden) {
        line.insertAdjacentHTML('beforeend', beats(p).html);
        for (const m of past) m.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160 }).finished.then(() => m.remove(), () => m.remove());
      }
      nextPass(el, id, p.jitter > 0);
    }, el.win);
  }

  // Running, waiting or idle: its button, its summary line, and its pulse line.
  function fillRun(el, p) {
    const r = el.root, run = live.runs[p.id], btn = r.querySelector('.pu-run');
    const st = run ? run.state : 'idle';
    r.dataset.run = st;
    r.querySelector('.pu-beat').classList.toggle('going', st === 'run' && !calm);
    nextPass(el, p.id, st === 'run' && !calm && p.jitter > 0);
    if (st === 'wait') {
      const left = Math.max(0, Math.ceil((run.at + run.ms - Date.now()) / 1000));
      btn.innerHTML = `<span class="pu-count">${left}</span>`;
      btn.setAttribute('aria-label', `${p.name} starts in ${left}. Click to cancel.`);
    } else {
      btn.innerHTML = st === 'run' ? ICON.stop : ICON.play;
      btn.setAttribute('aria-label', st === 'run' ? `Stop ${p.name}` : `Start ${p.name} in 3 seconds`);
    }
    btn.disabled = !S.pulse.enabled && st === 'idle';
    const sum = r.querySelector('.pu-sum');
    if (st === 'run') sum.textContent = `${fmt(run.n)} so far, ${pace(p)}`;
    else if (st === 'wait') sum.textContent = 'Starting… point where it should go';
    else {
      const last = live.last[p.id];
      sum.textContent = last && last.why === 'done' && Date.now() - (el.doneAt ??= Date.now()) < 6000 ? `Done: ${fmt(last.n)} ${NOUN[p.action.kind]}` : summary(p);
    }
  }

  function render() {
    if (!S?.pulse) return;
    const ps = profiles();
    // Make or reuse an element per profile, in order.
    const seen = new Set();
    ps.forEach((p, i) => {
      let el = els.get(p.id);
      if (!el) { el = make(p); els.set(p.id, el); }
      seen.add(p.id);
      if (list.children[i] !== el.root) list.insertBefore(el.root, list.children[i] || null);
      fill(el, p);
    });
    for (const [id, el] of els) if (!seen.has(id)) { el.root.remove(); els.delete(id); }
    if (!ps.length) list.innerHTML = '<p class="pu-empty">No profiles. Make one to start clicking.</p>';
    else list.querySelector('.pu-empty')?.remove();
    $p('pulseNew').disabled = ps.length >= MOST;
    $p('pulseNew').title = ps.length >= MOST ? `Pulse holds ${MOST} profiles.` : '';
    page.querySelectorAll('[data-flag]').forEach((b) => b.setAttribute('aria-checked', !!S.pulse[b.dataset.flag]));
    edge();
  }
  // The list scrolls inside its fixed height; its bottom fades while there's more to see.
  const edge = () => requestAnimationFrame(() => list.classList.toggle('more', list.scrollTop + list.clientHeight < list.scrollHeight - 4));
  list.addEventListener('scroll', edge, { passive: true });
  list.addEventListener('transitionend', edge);
  // Brings a profile's top into view inside the list. Measured against the list itself (offsetTop would count
  // from the card), and once more after the open and close animations, since a profile folding shut above it
  // moves it up.
  let revealing = null;
  const reveal = (id) => {
    revealing = id;
    const go = () => {
      const r = els.get(id)?.root;
      if (!r || revealing !== id) return;
      const top = r.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop - 2;
      if (Math.abs(top - list.scrollTop) > 1) list.scrollTo({ top, behavior: calm ? 'auto' : 'smooth' });
    };
    setTimeout(go, 60);
    setTimeout(() => { go(); if (revealing === id) revealing = null; }, 480);
  };

  // ---------- choosing keys ----------
  const same = (a, b) => a && b && a.kind === b.kind && (a.kind === 'key' ? a.code === b.code && a.mods === b.mods : a.button === b.button);
  // Who else is using a key: the Pulse key, or another profile.
  function owner(key, exceptId) {
    if (exceptId !== 'master' && same(S.pulse.master, key)) return 'the Pulse key';
    const p = profiles().find((x) => x.id !== exceptId && same(x.trigger, key));
    return p ? `${p.name}’s key` : null;
  }
  async function choose(id, what) {
    if (listen) { scrawl.send('pulse:cancel'); if (listen.id === id && listen.what === what) return; }
    listen = { id, what };
    notes.delete(id);
    render(); masterWell();
    const r = await scrawl.invoke('pulse:listen', what === 'action' ? 'action' : 'trigger');
    if (listen?.id !== id || listen.what !== what) return; // replaced by another
    listen = null;
    if (r.error === 'access') {
      notes.set(id, { text: 'Allow Accessibility access first.', warn: true });
      const ask = page.querySelector('.access');
      ask.classList.add('open');
      shake(ask);
    } else if (r.key) {
      const k = r.key;
      if (what === 'action') { await patch(id, (p) => { p.action.key = k; p.action.kind = 'key'; return p; }); }
      else {
        const taken = owner(k, id);
        if (taken) notes.set(id, { text: `${Platform.keys(k.symbols)} is already ${taken}. Pick another.`, warn: true });
        else if (what === 'master') await saveAll({ master: k });
        else await patch(id, (p) => { p.trigger = k; return p; });
      }
    }
    render(); masterWell();
  }
  // The modifiers held so far, while a key is being chosen.
  on('pulse:mods', (symbols) => {
    if (!listen) return;
    const w = listen.what === 'master' ? $p('pulseMaster').querySelector('.keys') : els.get(listen.id)?.root.querySelector(`[data-act="${listen.what === 'action' ? 'actionkey' : 'trigger'}"]`);
    if (w) w.innerHTML = symbols.length ? caps(symbols) + '<span class="prompt">+ a key</span>' : '<span class="prompt">Press a key…</span>';
  });

  // ---------- the Pulse key ----------
  const ways = toolWays('pulse', 'Pulse', { shortcut: false }); // its shortcut is any key, chosen by masterWell
  function masterWell() {
    if (S.pulse.mode !== 'shortcut') return;
    const w = $p('pulseMaster'), m = S.pulse.master, choosing = listen?.what === 'master';
    w.classList.toggle('listening', choosing);
    w.querySelector('.keys').innerHTML = choosing ? '<span class="prompt pop">Press a key</span>'
      : m ? m.symbols.map((s, i) => `<span class="keycap${s.length > 1 ? ' word' : ''}" style="--d:${i * 50}ms" aria-hidden="true">${esc(s)}</span>`).join('')
        : '<span class="prompt">None</span>';
    w.setAttribute('aria-label', m ? `Pulse key: ${m.name}. Click to change.` : 'Pulse key: none. Click to choose one.');
    const cap = $p('pulseCaption'), note = notes.get('master');
    cap.classList.toggle('warn', !!note?.warn);
    cap.innerHTML = '';
    cap.append(note?.text || (choosing ? `Press a key, or one with ${MODS}. Esc cancels.` : m ? 'Turns Pulse on and off. Click to change it.' : 'Turns Pulse on and off. Click to choose a key.'));
    if (m && !choosing) {
      const x = document.createElement('button');
      x.className = 'reset show';
      x.textContent = 'Remove';
      x.addEventListener('click', () => saveAll({ master: null }).then(masterWell));
      cap.append(x);
    }
  }
  $p('pulseMaster').addEventListener('click', (e) => { e.currentTarget.blur(); if (listening) { stopListening(); scrawl.send('bind:cancel'); } choose('master', 'master'); });

  // ---------- clicks in the card ----------
  list.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    const r = b?.closest('.pu-prof');
    if (!b || !r || b.disabled) return;
    const id = r.dataset.id, p = byId(id), act = b.dataset.act, v = b.dataset.v;
    if (!p) return;
    if (act !== 'del') armed = null;
    b.blur();
    switch (act) {
      case 'run': scrawl.send(live.runs[id] ? 'pulse:stop' : 'pulse:run', id); return;
      case 'open': open = open === id ? null : id; render(); if (open) reveal(id); return;
      case 'on': patch(id, (x) => { x.on = !x.on; return x; }); return;
      case 'kind':
        if (v === 'key' && !p.action.key) { patch(id, (x) => { x.action.kind = 'key'; return x; }).then(() => choose(id, 'action')); return; }
        patch(id, (x) => { x.action.kind = v; return x; });
        return;
      case 'button': patch(id, (x) => { x.action.button = v; return x; }); return;
      case 'times': patch(id, (x) => { x.action.times = Number(v); return x; }); return;
      case 'dir': patch(id, (x) => { x.action.dir = v; return x; }); return;
      case 'where':
        await patch(id, (x) => { x.where = v; return x; });
        if (v === 'spots' && !byId(id).spots.length) pickSpot(id);
        return;
      case 'mode': patch(id, (x) => { x.mode = v; return x; }); return;
      case 'stopkind': patch(id, (x) => { x.stop.kind = v; return x; }); return;
      case 'step': {
        const k = b.closest('.pu-step').dataset.step, to = stepTo(stepGet(p, k), k, Number(b.dataset.dir));
        if (to !== undefined) patch(id, (x) => { if (k === 'amount') x.action.amount = to; else x[k] = to; return x; });
        return;
      }
      case 'actionkey': choose(id, 'action'); return;
      case 'trigger': choose(id, 'trigger'); return;
      case 'notrigger': notes.delete(id); patch(id, (x) => { x.trigger = null; return x; }); return;
      case 'addspot': pickSpot(id); return;
      case 'dropspot': patch(id, (x) => { x.spots.splice(Number(b.dataset.i), 1); return x; }); return;
      case 'dup': {
        if (profiles().length >= MOST) return;
        const copy = { ...structuredClone(p), id: Math.random().toString(36).slice(2, 9), name: `${p.name} copy`.slice(0, 32), trigger: null };
        const ps = profiles(), at = ps.findIndex((x) => x.id === id);
        open = copy.id;
        commit([...ps.slice(0, at + 1), copy, ...ps.slice(at + 1)]).then(() => reveal(copy.id));
        return;
      }
      case 'del':
        if (armed !== id) { armed = id; render(); return; }
        armed = null;
        if (live.runs[id]) scrawl.send('pulse:stop', id);
        if (open === id) open = null;
        commit(profiles().filter((x) => x.id !== id));
        return;
    }
  });
  async function pickSpot(id) {
    const r = await scrawl.invoke('pulse:pick');
    if (r.error === 'access') { const ask = page.querySelector('.access'); ask.classList.add('open'); shake(ask); return; }
    if (r.spot) await patch(id, (x) => { if (x.spots.length < 20) x.spots.push(r.spot); x.where = 'spots'; return x; });
  }

  // Typing: the name and text save as you go; numbers once they make sense.
  const typing = new Map();
  list.addEventListener('input', (e) => {
    const f = e.target.dataset.field, r = e.target.closest('.pu-prof');
    if (!f || !r || f === 'unit') return;
    const id = r.dataset.id;
    clearTimeout(typing.get(id + f));
    typing.set(id + f, setTimeout(() => keep(id, f, e.target.value), 380));
  });
  list.addEventListener('change', (e) => {
    const f = e.target.dataset.field, r = e.target.closest('.pu-prof');
    if (!f || !r) return;
    clearTimeout(typing.get(r.dataset.id + f));
    keep(r.dataset.id, f, e.target.value);
  });
  function keep(id, f, raw) {
    const p = byId(id);
    if (!p) return;
    const n = Number(raw);
    if (f === 'name') { if (raw.trim() && raw.trim() !== p.name) patch(id, (x) => { x.name = raw.trim(); return x; }); return; }
    if (f === 'text') { if (raw !== p.action.text) patch(id, (x) => { x.action.text = raw; return x; }); return; }
    if (f === 'unit') { patch(id, (x) => { x.unit = raw; return x; }); return; }
    if (!raw.trim() || !Number.isFinite(n) || n <= 0) return; // half-typed: wait
    if (f === 'rate' && n !== p.rate) patch(id, (x) => { x.rate = n; return x; });
    if (f === 'stopn') patch(id, (x) => { if (x.stop.kind === 'time') x.stop.secs = n; else x.stop.count = Math.round(n); return x; });
  }
  // Leaving a field puts back what's saved, if what you left there wasn't usable.
  list.addEventListener('focusout', (e) => { if (e.target.dataset?.field) setTimeout(render, 420); });

  $p('pulseNew').addEventListener('click', (e) => {
    e.currentTarget.blur();
    const ps = profiles();
    if (ps.length >= MOST) return;
    const names = new Set(ps.map((p) => p.name));
    let n = ps.length + 1;
    while (names.has(`Clicker ${n}`)) n++;
    const p = { id: Math.random().toString(36).slice(2, 9), name: ps.length ? `Clicker ${n}` : 'Clicker', on: true, trigger: null, mode: 'toggle',
      action: { kind: 'click', button: 'left', times: 1, key: null, dir: 'down', amount: 3, text: '' }, rate: 10, unit: 'sec', jitter: 0, press: 0,
      where: 'pointer', spots: [], wiggle: 0, delay: 0, stop: { kind: 'never', count: 100, secs: 60 } };
    open = p.id;
    commit([...ps, p]).then(() => reveal(p.id));
  });
  page.querySelectorAll('[data-flag]').forEach((b) => b.addEventListener('click', () => { b.blur(); saveAll({ [b.dataset.flag]: !S.pulse[b.dataset.flag] }); }));
  $p('pulsePower').addEventListener('click', (e) => { e.currentTarget.blur(); saveAll({ enabled: !S.pulse.enabled }).then(pollStatus); });
  $p('pulseDemo').addEventListener('click', () => openDemo('pulse'));

  // ---------- live ----------
  let waitTick = null;
  function liveChanged() {
    for (const [id, el] of els) { const p = byId(id); if (p) fillRun(el, p); }
    const waiting = Object.values(live.runs).some((r) => r.state === 'wait');
    if (waiting && !waitTick) waitTick = setInterval(liveChanged, 250);
    if (!waiting && waitTick) { clearInterval(waitTick); waitTick = null; }
    updateStatusLine();
  }
  on('pulse:live', (l) => {
    for (const [id, end] of Object.entries(l.last || {})) if (JSON.stringify(live.last[id]) !== JSON.stringify(end)) { const el = els.get(id); if (el) el.doneAt = Date.now(); }
    live = l;
    liveChanged();
  });
  on('pulse:status', (s) => { pulse = s; updateStatusLine(); });
  async function refresh() {
    const s = await scrawl.invoke('pulse:status').catch(() => null);
    if (!s) return;
    pulse = s;
    live = s.live || live;
    liveChanged();
  }

  function updateStatusLine() {
    if (!S?.pulse) return;
    const g = S.pulse, isOn = g.enabled !== false, how = g.mode !== 'shortcut' ? wayText('pulse') : g.master ? `Press ${Platform.keys(g.master.symbols)}` : '';
    $p('pulsePower').classList.toggle('off', !isOn);
    $p('pulsePower').setAttribute('aria-pressed', isOn);
    swapText($p('pulsePowerText'), isOn ? 'Turn off' : 'Turn on');
    page.classList.toggle('off', !isOn);
    const running = Object.values(live.runs).filter((r) => r.state === 'run').length;
    const ready = profiles().filter((p) => p.on);
    const keyed = ready.filter((p) => p.trigger);
    $p('pulseStatus').classList.toggle('ready', isOn && pulse.tap);
    swapText($p('pulseStatusText'), !isOn ? `Off. Your keys work as normal.${how ? ` ${how} to turn it on.` : ''}`
      : !status.trusted ? 'Waiting for Accessibility access.'
        : !pulse.tap ? 'Starting up…'
          : running ? `Clicking. ${g.esc ? 'Esc stops it.' : 'Its key stops it.'}`
            : !ready.length ? 'On, with every profile turned off.'
              : keyed.length === 1 ? `On. ${Platform.keys(keyed[0].trigger.symbols)} starts ${keyed[0].name}.`
                : keyed.length ? `On. ${keyed.length} profiles are ready on their keys.`
                  : 'On. Start a profile with its play button.');
  }

  let started = false;
  function update() {
    if (!S?.pulse) return;
    if (!started) {
      started = true;
      if (S.pulse.profiles.length === 1) open = S.pulse.profiles[0].id; // a first look shows what a profile can do
      refresh();
      ways.start();
    }
    render();
    if (listen?.what !== 'master') masterWell();
    updateStatusLine();
  }
  const shows = new MutationObserver(() => { if (!page.hidden) refresh(); });
  shows.observe(page, { attributes: true, attributeFilter: ['hidden'] });
  addEventListener('focus', refresh);

  return {
    update, status: updateStatusLine,
    gone: () => {
      if (listen) scrawl.send('pulse:cancel');
      listen = null;
      ways.gone();
      shows.disconnect();
      removeEventListener('focus', refresh);
      clearInterval(waitTick);
      for (const t of typing.values()) clearTimeout(t);
    },
  };
});
