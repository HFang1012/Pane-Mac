// The Grab page of the settings window, loaded when Grab is downloaded and dropped when it's removed (toolPage
// in switcher.js). Shares S, save(), swapText(), status, modeSeg(), dressWell() and shortcutWell() with settings.js.
toolPage('grab', () => {
  const page = document.getElementById('grabPage');
  const $g = (id) => document.getElementById(id);
  const saveGrab = (patch) => save({ grab: { ...S.grab, ...patch } });

  // ---------- its keys ----------
  const CAPTION = { shortcut: 'Click the keys to change them.', hold: 'Click a key to change it. Hold several to use them together.' };
  const shortcut = shortcutWell({ tool: 'grab', well: $g('grabWell'), caption: 'grabCaption', label: 'Grab keys', idle: () => CAPTION.shortcut });
  const heldWell = page.querySelector('[data-which="grabKey"]');
  KEY_NAMES.grabKey = 'Grab key';
  OWN_KEY.grabKey = 'grab';
  CAPTIONS.grabKey = () => CAPTION[S?.grab?.mode] || null;
  wells.push(heldWell);
  dressWell(heldWell);
  const seg = $g('grabMode');
  modeSeg(seg, () => S.grab?.mode, (mode) => saveGrab({ mode }));

  $g('grabPower').addEventListener('click', (e) => {
    e.currentTarget.blur();
    shortcut.cancel();
    saveGrab({ enabled: !S.grab.enabled }).then(pollStatus);
  });
  $g('grabDemo').addEventListener('click', () => openDemo('grab'));
  $g('tryGrab').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('grab:try'); });

  // ---------- which files ----------
  const ORDER_SAY = {
    recent: 'Newest first, edited or downloaded.', edited: 'The ones you changed last, first.', added: 'The ones that arrived last, first.',
    name: 'A to Z.', size: 'Biggest first.',
  };
  page.querySelector('.gorder').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    b.blur();
    if (S.grab.order !== b.dataset.v) saveGrab({ order: b.dataset.v });
  });
  page.querySelectorAll('[data-flag]').forEach((b) => b.addEventListener('click', () => { b.blur(); saveGrab({ [b.dataset.flag]: !S.grab[b.dataset.flag] }); }));
  $g('grabAdd').addEventListener('click', async (e) => {
    e.currentTarget.blur();
    const got = await scrawl.invoke('grab:folder');
    const fresh = got.filter((p) => !S.grab.places.some((x) => x.path === p));
    if (got.length) saveGrab({ places: [...S.grab.places.map((x) => (got.includes(x.path) ? { ...x, on: true } : x)), ...fresh.map((path) => ({ path, on: true }))] });
  });
  const base = (p) => p.split(Platform.isWin ? /[\\/]/ : '/').filter(Boolean).pop() || p;
  let placesKey = '';
  function renderPlaces() {
    const key = JSON.stringify(S.grab.places);
    if (key === placesKey) return;
    placesKey = key;
    $g('grabPlaces').replaceChildren(...S.grab.places.map((p, i) => {
      const row = document.createElement('div');
      row.className = 'gplace';
      row.title = p.path;
      const name = document.createElement('b');
      name.textContent = base(p.path);
      row.append(name);
      if (i > 2) { // one you added: it can go again
        const x = document.createElement('button');
        x.className = 'gx';
        x.setAttribute('aria-label', `Stop looking in ${base(p.path)}`);
        x.innerHTML = '<svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2 2 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
        x.addEventListener('click', () => saveGrab({ places: S.grab.places.filter((q) => q.path !== p.path) }));
        row.append(x);
      }
      const sw = document.createElement('button');
      sw.className = 'switch small';
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', p.on);
      sw.setAttribute('aria-label', `Look in ${base(p.path)}`);
      sw.addEventListener('click', () => saveGrab({ places: S.grab.places.map((q) => (q.path === p.path ? { ...q, on: !q.on } : q)) }));
      row.append(sw);
      return row;
    }));
    if (typeof fit === 'function') fit();
  }

  // The newest few files, as the settings have them. Only looked for while the page shows.
  let peekKey = '', peeking = 0;
  async function peek(again = false) {
    if (page.hidden || !S?.grab) return;
    const key = JSON.stringify([S.grab.places, S.grab.inside, S.grab.folders, S.grab.order]);
    if (key === peekKey && !again) return;
    peekKey = key;
    const mine = ++peeking;
    const list = await scrawl.invoke('grab:peek').catch(() => null);
    if (mine !== peeking || !list) return;
    const box = $g('gpeek');
    const sig = list.map((f) => f.path + f.edited).join('|');
    if (box.dataset.sig === sig && box.children.length) return;
    box.dataset.sig = sig;
    if (!list.length) { box.innerHTML = '<p></p>'; box.firstChild.textContent = S.grab.places.some((p) => p.on) ? 'No files in these places yet.' : 'Turn on a place below to see its files.'; return; }
    box.replaceChildren(...list.map((f, k) => {
      const d = document.createElement('div');
      d.className = 'gp';
      d.style.setProperty('--k', k);
      d.title = f.name;
      d.innerHTML = '<span></span><b><i></i><u style="text-decoration:none"></u></b>';
      if (f.thumb) { const img = new Image(); img.alt = ''; img.src = f.thumb; d.firstChild.append(img); }
      const dot = f.folder ? -1 : f.name.lastIndexOf('.'), cut = dot > 0 ? dot : f.name.length; // the ending always shows
      d.lastChild.firstChild.textContent = f.name.slice(0, cut);
      d.lastChild.lastChild.textContent = f.name.slice(cut);
      return d;
    }));
    const say = document.createElement('small');
    say.textContent = 'First on your wheel right now';
    box.append(say);
  }

  function updateStatusLine() {
    if (!S?.grab) return;
    const g = S.grab, on = g.enabled !== false, hold = g.mode === 'hold', keys = hold ? keyText(g.key) : Platform.keys(g.keys.symbols);
    $g('grabPower').classList.toggle('off', !on);
    $g('grabPower').setAttribute('aria-pressed', on);
    swapText($g('grabPowerText'), on ? 'Turn off' : 'Turn on');
    page.classList.toggle('off', !on);
    const taken = !hold && status.grabKey === false;
    $g('grabStatus').classList.toggle('ready', on && status.listening && !taken);
    swapText($g('grabStatusText'), !on ? 'Off. Your keys work as normal.'
      : !status.listening ? (status.trusted ? 'Starting up…' : 'Waiting for Accessibility access.')
        : taken ? `${keys} is taken by another app. Pick other keys.`
          : `On. ${hold ? 'Hold' : 'Press'} ${keys} for your latest files.`);
  }
  let started = false;
  function update() {
    if (!S?.grab) return;
    const g = S.grab;
    if (!started) {
      started = true;
      shortcut.render(g.keys.symbols, { pop: true });
      renderKey('grabKey', true);
      renderSegs();
      renderSteppers();
      $g('grabCaption').textContent = CAPTION[g.mode];
    }
    $g('grabLede').textContent = g.mode === 'hold'
      ? 'Hold the Grab key for a wheel of your latest files. Click the ones you want, or just point at one, and let go. Your next click drops them.'
      : 'Press the Grab keys for a wheel of your latest files. Click the ones you want, then the key under the wheel. Your next click drops them.';
    page.querySelectorAll('.gorder button').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === g.order));
    $g('grabOrderSay').textContent = ORDER_SAY[g.order];
    page.querySelectorAll('[data-flag]').forEach((b) => b.setAttribute('aria-checked', !!g[b.dataset.flag]));
    renderPlaces();
    updateStatusLine();
    peek();
  }
  const shows = new MutationObserver(() => { if (!page.hidden) peek(true); });
  shows.observe(page, { attributes: true, attributeFilter: ['hidden'] });
  const back = () => peek(true); // you may have saved something new meanwhile
  addEventListener('focus', back);

  return {
    update, status: updateStatusLine,
    gone: () => {
      shows.disconnect();
      removeEventListener('focus', back);
      shortcut.gone();
      if (listening === 'grabKey') { stopListening(); scrawl.send('bind:cancel'); }
      wells.splice(wells.indexOf(heldWell), 1);
      segs.splice(segs.findIndex((s) => s.seg === seg), 1);
      delete KEY_NAMES.grabKey; delete OWN_KEY.grabKey; delete CAPTIONS.grabKey;
    },
  };
});
