// The Cue page of the settings window, loaded when Cue is downloaded and dropped when it's removed (toolPage in
// switcher.js). Shares S, save(), swapText(), status and toolWays() with settings.js. What it shows comes from
// tools/cue/main.js (cue:state), and what you change goes there (cue:set), so the board and this page always agree.
toolPage('cue', ({ on }) => {
  const page = document.getElementById('cuePage');
  const $c = (id) => document.getElementById(id);
  const card = page.querySelector('.card');
  let V = null; // what main.js last said
  const local = Platform.say, isWin = Platform.isWin; // the Mac's words, or Windows'
  const mix = (patch) => scrawl.send('cue:set', patch);
  const clock = (s) => (s < 9.95 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);

  // ---------- its keys ----------
  const ways = toolWays('cue', 'Cue');
  $c('cuePower').addEventListener('click', (e) => {
    e.currentTarget.blur();
    ways.cancel();
    save({ cue: { ...S.cue, enabled: !S.cue.enabled } }).then(pollStatus);
  });
  $c('cueDemo').addEventListener('click', () => openDemo('cue'));
  $c('cuOpen').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('cue:try'); });

  // ---------- three pages in one card ----------
  let tab = 'sounds';
  const tabs = [...$c('cuTabs').children], rooms = [...$c('cuRoom').children];
  function show(to, animate = true) {
    if (!tabs.some((b) => b.dataset.tab === to)) return;
    if (to !== 'more' && V?.testing) scrawl.send('cue:test', false);
    closeMenu();
    const moved = tab !== to;
    tab = to;
    for (const b of tabs) b.setAttribute('aria-checked', b.dataset.tab === to);
    for (const r of rooms) { r.hidden = r.dataset.tab !== to; r.classList.toggle('come', animate && moved && !r.hidden); }
    fade();
  }
  $c('cuTabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { b.blur(); show(b.dataset.tab); } });
  $c('cuCall').addEventListener('click', (e) => { e.currentTarget.blur(); show('call'); });
  on('cue:tab', (to) => show(to));

  // ---------- sounds ----------
  const rows = new Map(); // id -> its row
  const list = $c('cuList');
  const fade = () => list.classList.toggle('more', list.scrollHeight - list.scrollTop - list.clientHeight > 12);
  list.addEventListener('scroll', fade, { passive: true });
  $c('cuAdd').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('cue:choose'); });
  $c('cuBring').addEventListener('click', () => scrawl.send('cue:bring'));
  // Dragged into order, by the grip (sort.js, which the board uses too).
  let sorter = null;
  const reorder = (ids) => { const at = new Map(ids.map((id, i) => [id, i])); V.sounds.sort((a, b) => at.get(a.id) - at.get(b.id)); renderSounds(); };
  const sorting = document.createElement('script');
  sorting.src = new URL('sort.js', document.currentScript.src).href;
  sorting.onload = () => {
    sorter = cueSort({
      home: list, scroller: list, cells: () => [...list.querySelectorAll('.cu-row:not(.gone)')], idOf: (r) => r.dataset.id,
      moved: reorder, dropped: (ids) => { reorder(ids); scrawl.send('cue:order', ids); },
    });
  };
  page.append(sorting);

  // A sound's own keys: click them, then press new ones.
  let hearing = null; // { id, own, held, note, warn }
  const heldNow = (e) => Platform.MOD_ORDER.filter((m) => m.prop !== 'fnKey' && e[m.prop]).map((m) => m.sym);
  function hear(id, own) {
    hush();
    ways.cancel();
    hearing = { id, own, held: '', note: local('Press keys. ⌫ removes them, Esc cancels.'), warn: false };
    scrawl.send('cue:listen', true);
    renderSounds();
  }
  function hush(told = false) {
    if (!hearing) return;
    hearing = null;
    if (!told) scrawl.send('cue:listen', false);
    renderSounds();
  }
  async function pressed(e) {
    const h = hearing;
    if (!h) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.key === 'Escape') { hush(); return; }
    const bare = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
    if (/^(Control|Alt|Shift|Meta|OS|Fn|CapsLock)/.test(e.code) || !e.code) { h.held = Platform.keys(heldNow(e)); renderSounds(); return; }
    const { error } = await scrawl.invoke('cue:keys', h.id, bare && /^(Backspace|Delete)$/.test(e.code) ? null : { code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey });
    if (hearing !== h) return;
    if (!error) { hush(true); return; }
    Object.assign(h, { held: '', note: error, warn: true });
    renderSounds();
    h.own.classList.remove('no');
    void h.own.offsetWidth;
    h.own.classList.add('no');
  }
  const released = (e) => { if (hearing) { hearing.held = Platform.keys(heldNow(e)); renderSounds(); } };
  const elsewhere = (e) => { if (hearing && !hearing.own.contains(e.target)) hush(); };
  const left = () => hush();
  addEventListener('keydown', pressed, true);
  addEventListener('keyup', released, true);
  addEventListener('pointerdown', elsewhere, true);
  addEventListener('blur', left);

  function rowFor(s) {
    const r = document.createElement('div');
    r.className = 'cu-row';
    r.dataset.id = s.id;
    r.innerHTML = '<button class="cu-grip"><svg viewBox="0 0 8 14" aria-hidden="true"><circle cx="2" cy="2" r="1.4"/><circle cx="6" cy="2" r="1.4"/><circle cx="2" cy="7" r="1.4"/><circle cx="6" cy="7" r="1.4"/><circle cx="2" cy="12" r="1.4"/><circle cx="6" cy="12" r="1.4"/></svg></button><button class="key"><span></span><svg viewBox="0 0 12 12" aria-hidden="true"><path/></svg></button><input maxlength="80" spellcheck="false" aria-label="Name"><button class="own"></button><small></small><button class="bin"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14M9.5 7V4.5h5V7M7 7l1 12.5h8L17 7"/></svg></button>';
    const [grip, key, name, own, , bin] = r.children;
    grip.addEventListener('pointerdown', (e) => sorter?.start(e, r));
    grip.addEventListener('keydown', (e) => { const by = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (by) { e.preventDefault(); sorter?.nudge(r, by); grip.focus(); } });
    own.addEventListener('click', () => { own.blur(); if (hearing?.id === s.id) hush(); else hear(s.id, own); });
    key.addEventListener('click', () => { key.blur(); scrawl.send(r.classList.contains('on') ? 'cue:stop' : 'cue:play', s.id); });
    const now = () => V.sounds.find((x) => x.id === s.id)?.name || '';
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); if (e.key === 'Escape') { name.value = now(); name.blur(); e.stopPropagation(); } });
    name.addEventListener('blur', () => { if (name.value.trim() && name.value !== now()) scrawl.send('cue:rename', s.id, name.value); else name.value = now(); });
    bin.addEventListener('click', () => scrawl.send('cue:remove', s.id));
    return r;
  }
  function renderSounds() {
    const none = list.querySelector('.cu-none');
    if (!V.sounds.length && !none) {
      list.insertAdjacentHTML('beforeend', '<div class="cu-none"><b>No sounds yet</b><p>Drop sound files here, or add some. Cue keeps its own copies, so yours stay where they are.</p></div>');
    } else if (V.sounds.length) none?.remove();
    const here = new Set(V.sounds.map((s) => s.id));
    for (const [id, r] of rows) if (!here.has(id)) { rows.delete(id); r.classList.add('gone'); setTimeout(() => { r.remove(); fade(); }, 180); }
    V.sounds.forEach((s, i) => {
      let r = rows.get(s.id);
      if (!r) { r = rowFor(s); rows.set(s.id, r); }
      const place = [...list.querySelectorAll('.cu-row:not(.gone)')][i];
      if (place !== r) list.insertBefore(r, place || null);
      const [grip, key, name, own, long, bin] = r.children, listens = hearing?.id === s.id, playing = V.playing.some((v) => v.id === s.id);
      grip.setAttribute('aria-label', `Move ${s.name}. Arrow keys work too.`);
      own.textContent = listens ? hearing.held || 'Press keys' : s.keys?.text || 'Set keys';
      for (const [c, is] of [['listening', listens], ['has', !listens && s.keys], ['lost', !listens && s.keys?.lost]]) own.classList.toggle(c, !!is);
      own.setAttribute('aria-label', s.keys ? `Keys for ${s.name}: ${s.keys.text}. Click to change.` : `Set keys for ${s.name}`);
      key.children[0].textContent = i < 9 ? i + 1 : '';
      key.classList.toggle('bare', i > 8);
      key.querySelector('path').setAttribute('d', playing ? 'M2 2h8v8H2z' : 'M3 1.8v8.4L10 6z');
      key.setAttribute('aria-label', `${playing ? 'Stop' : 'Play'} ${s.name}`);
      bin.setAttribute('aria-label', `Move ${s.name} to the ${local('Trash')}`);
      r.classList.toggle('on', playing);
      r.classList.toggle('lost', s.missing);
      if (document.activeElement !== name && name.value !== s.name) name.value = s.name;
      long.textContent = s.missing ? 'File missing' : s.length ? clock(s.length) : '';
    });
    const taken = V.sounds.find((s) => s.keys?.lost);
    $c('cuCount').classList.toggle('warn', hearing ? hearing.warn : !!taken);
    $c('cuCount').textContent = hearing ? hearing.note : taken ? `${taken.keys.text} is taken by another app.` : !V.sounds.length ? (isWin ? 'MP3, WAV, M4A, AAC, AIFF, FLAC, WMA or MP4.' : 'MP3, WAV, M4A, AAC, AIFF, CAF or MP4.') : V.sounds.length > 9 ? `${V.sounds.length} sounds. Numbers play the first nine.` : `${V.sounds.length} sound${V.sounds.length === 1 ? '' : 's'}`;
    $c('cuBring').hidden = !V.others;
    $c('cuBring').textContent = `Copy ${V.others} sound${V.others === 1 ? '' : 's'} from Micro Sound Board`;
    requestAnimationFrame(fade);
  }

  // ---------- calls ----------
  const step = (el, done, now) => { el.classList.toggle('done', !!done); el.classList.toggle('next', !done && !!now); };
  $c('cuCable').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('cue:cable', isWin && V.cable.quiet ? 'sound' : 'install'); });
  let armed = null;
  $c('cuCableOut').addEventListener('click', () => {
    const b = $c('cuCableOut');
    if (!armed) { swapText(b, 'Remove it? Sound stops for a moment'); armed = setTimeout(() => { armed = null; swapText(b, 'Remove'); }, 4000); return; }
    clearTimeout(armed);
    armed = null;
    b.textContent = 'Remove';
    scrawl.send('cue:cable', 'remove');
  });
  $c('cuMic').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('cue:allow', 'mic'); });
  // Windows only takes a driver Microsoft has signed, so there the cable is one you put in yourself.
  function renderWinCable(c) {
    $c('cuCableSay').textContent = c.quiet ? 'Your PC is playing into the cable, so you can’t hear it. Choose your headphones as its output again.'
      : c.name ? `You have ${c.name}. Calls can use it as their microphone.`
        : 'VB-CABLE is a free one. Open its download, run VBCABLE_Setup_x64 as administrator, then restart your PC.';
    $c('cuCable').hidden = !!c.name && !c.quiet;
    $c('cuCable').textContent = c.quiet ? 'Sound settings' : 'Get VB-CABLE';
  }
  function renderCall() {
    const c = V.cable, other = !c.have && !!c.name, ready = !!c.have || other, mic = V.mic.access === 'granted', live = V.call.state === 'connected';
    $c('cuCableSay').textContent = c.work === 'install' ? 'Your Mac asks for your password, then brings its sound back with the cable in it.'
      : c.work === 'remove' ? 'Taking it out…'
        : c.old ? 'A newer one comes with this Pane. Sound stops for a moment while it’s put in.'
          : c.have ? 'It’s in. Calls can use it as their microphone.'
            : other ? `You have ${c.name}, and Cue works with it. Pane’s own does the same job.`
              : 'Pane’s own virtual audio cable. Your Mac asks for your password, and all sound stops for a moment.';
    $c('cuCable').hidden = !!c.work || (!!c.have && !c.old);
    $c('cuCable').textContent = c.old ? 'Update it' : 'Add it';
    $c('cuCable').classList.toggle('ghost', other && !isWin);
    if (isWin) renderWinCable(c);
    $c('cuCableOut').hidden = !c.have || !!c.work;
    $c('cuCableBad').hidden = !c.trouble;
    $c('cuCableBad').textContent = c.trouble;
    $c('cuMic').hidden = mic || !V.up;
    $c('cuMic').textContent = V.mic.access === 'denied' ? 'Open settings' : 'Allow';
    $c('cuInputHead').textContent = `Set your call’s input to ${c.name || (isWin ? 'the cable' : 'Pane Cable')}`;
    step($c('cuStepCable'), ready && !c.old && !c.quiet, true);
    step($c('cuStepMic'), mic, ready);
    step($c('cuStepInput'), live, ready && mic);
  }

  // ---------- options ----------
  let menu = null, menuBy = null;
  function closeMenu() {
    const m = menu;
    if (!m) return;
    menu = null;
    menuBy.setAttribute('aria-expanded', false);
    m.classList.add('out');
    setTimeout(() => m.remove(), 130);
  }
  page.querySelectorAll('.cu-pick').forEach((b) => {
    b.innerHTML = '<span></span>';
    b.setAttribute('aria-haspopup', 'menu');
    b.addEventListener('click', () => {
      const again = menu && menuBy === b, which = b.dataset.which;
      closeMenu();
      if (again || !V?.devices) return;
      menu = document.createElement('div');
      menu.className = 'cu-menu';
      menu.setAttribute('role', 'menu');
      const now = V.choices[which] && V.devices[which]?.uid;
      for (const d of [{ uid: null, name: local('Whatever the Mac uses') }, ...V.devices[which === 'output' ? 'outputs' : 'microphones']]) {
        const x = document.createElement('button');
        x.setAttribute('role', 'menuitemradio');
        x.setAttribute('aria-checked', (d.uid || null) === (now || null));
        x.textContent = d.name;
        x.addEventListener('click', () => { mix({ [which]: d.uid }); closeMenu(); });
        menu.append(x);
      }
      const room = $c('cuRoom').getBoundingClientRect(), r = b.getBoundingClientRect();
      menu.style.top = `${r.bottom - room.top + 6}px`;
      b.closest('[data-tab]').append(menu);
      menuBy = b;
      b.setAttribute('aria-expanded', true);
      menu.firstChild.focus({ focusVisible: false });
    });
  });
  const away = (e) => { if (menu && !menu.contains(e.target) && !menuBy.contains(e.target)) closeMenu(); };
  const keys = (e) => { if (menu && e.key === 'Escape') { e.preventDefault(); closeMenu(); } };
  addEventListener('pointerdown', away, true);
  addEventListener('keydown', keys, true);
  page.querySelectorAll('[data-flag]').forEach((b) => b.addEventListener('click', () => { b.blur(); mix({ [b.dataset.flag]: !V.choices[b.dataset.flag] }); }));
  $c('cuTest').addEventListener('click', (e) => { e.currentTarget.blur(); if (V.mic.access === 'granted') scrawl.send('cue:test', !V.testing); else scrawl.send('cue:allow', 'mic'); });
  function renderOptions() {
    for (const b of page.querySelectorAll('.cu-pick')) {
      const w = b.dataset.which, d = V.devices?.[w];
      b.firstChild.textContent = !V.choices[w] ? 'Automatic' : d?.name || (V.devices ? 'None' : 'The one you picked');
      b.disabled = !V.devices;
    }
    const say = (w) => (!V.devices ? '' : V.choices[w] ? 'Only while it’s plugged in.' : V.devices[w] ? local(`${V.devices[w].name}, like your Mac.`) : 'None found.');
    $c('cuOutSay').textContent = V.problem || say('output');
    $c('cuMicSay').textContent = V.mic.problem || say('microphone');
    page.querySelectorAll('[data-flag]').forEach((b) => b.setAttribute('aria-checked', !!V.choices[b.dataset.flag]));
    $c('cuKeysSay').textContent = V.oldBoard && V.choices.anywhere ? 'Micro Sound Board has them until you quit it.' : 'Play the first nine without opening the board.';
    $c('cuTest').textContent = V.up && V.mic.access !== 'granted' ? 'Allow' : V.testing ? 'Stop' : 'Test';
    $c('cuTest').disabled = !V.up;
    $c('cuTestSay').textContent = V.testing ? 'Say something. It’s on for 20 seconds.' : 'Only you see this. Nothing is sent.';
    if (!V.testing) page.querySelector('.cu-meter i').style.setProperty('--level', 0);
  }
  on('cue:tick', (t) => { if (V?.testing) page.querySelector('.cu-meter i').style.setProperty('--level', t.levels.mic); });

  // ---------- a line about what just happened ----------
  let toastTimer = null;
  const toast = $c('cuToast');
  on('cue:say', ({ line, undo }) => {
    if (page.hidden || !line) return;
    toast.firstElementChild.textContent = line;
    toast.lastElementChild.hidden = !undo;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), undo ? 8500 : 3600);
  });
  toast.lastElementChild.addEventListener('click', () => { scrawl.send('cue:undo'); toast.classList.remove('show'); });

  // Files dragged onto the card.
  let over = 0;
  const has = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  card.addEventListener('dragenter', (e) => { if (has(e)) { over++; card.classList.add('dropping'); } });
  card.addEventListener('dragleave', (e) => { if (has(e) && --over <= 0) { over = 0; card.classList.remove('dropping'); } });
  card.addEventListener('dragover', (e) => { if (has(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  card.addEventListener('drop', (e) => {
    e.preventDefault();
    over = 0;
    card.classList.remove('dropping');
    show('sounds');
    scrawl.send('cue:add', [...e.dataTransfer.files].map((f) => scrawl.pathFor(f)).filter(Boolean));
  });

  // ---------- all of it ----------
  function got(v) {
    V = v;
    if (sorter) V.sounds = sorter.keep(V.sounds);
    if (S?.cue) S.cue = { ...S.cue, ...v.choices }; // saved from here with its keys: nothing changed on the board is undone
    $c('cuCall').dataset.state = v.call.state;
    $c('cuCall').querySelector('b').textContent = v.call.title;
    $c('cuCall').querySelector('small').textContent = v.call.say;
    renderSounds();
    renderCall();
    renderOptions();
  }
  on('cue:state', got);
  scrawl.invoke('cue:state').then(got);
  show('sounds', false);

  function updateStatusLine() {
    if (!S?.cue) return;
    const isOn = S.cue.enabled !== false, ready = wayReady('cue');
    $c('cuePower').classList.toggle('off', !isOn);
    $c('cuePower').setAttribute('aria-pressed', isOn);
    swapText($c('cuePowerText'), isOn ? 'Turn off' : 'Turn on');
    page.classList.toggle('off', !isOn);
    $c('cueStatus').classList.toggle('ready', isOn && ready);
    swapText($c('cueStatusText'), !isOn ? 'Off. Your call hears nothing from here.' : ready ? `On. ${wayText('cue')} for the board.` : wayProblem('cue'));
  }
  let started = false;
  function update() {
    if (!S?.cue) return;
    if (!started) { started = true; ways.start(); }
    $c('cueLede').textContent = S.cue.mode === 'hold'
      ? 'Hold the Cue key for a board of your sounds, and let go when you’re done. A pad plays in your headphones and into your call.'
      : `${wayVerb('cue', 'Cue')} for a board of your sounds. A pad plays in your headphones and into your call.`;
    updateStatusLine();
  }
  return {
    update, status: updateStatusLine,
    gone: () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('keydown', keys, true);
      hush();
      removeEventListener('keydown', pressed, true);
      removeEventListener('keyup', released, true);
      removeEventListener('pointerdown', elsewhere, true);
      removeEventListener('blur', left);
      ways.gone();
    },
  };
});
