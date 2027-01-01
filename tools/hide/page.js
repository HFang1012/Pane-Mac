// The Hide page of the settings window, loaded when Hide is downloaded and dropped when it's removed (toolPage
// in switcher.js). Shares S, save(), swapText(), status and toolWays() with settings.js.
toolPage('hide', () => {
  const page = document.getElementById('hidePage');
  const $h = (id) => document.getElementById(id);
  const saveHide = (patch) => save({ hide: { ...S.hide, ...patch } });
  const COLORS = [['#20242C', 'Black'], ['#FFFFFF', 'White'], ['#FFD93B', 'Yellow'], ['#E5484D', 'Red'], ['#3A7BEA', 'Blue'], ['#2FA36B', 'Green']];
  const LOOK_SAY = {
    blur: 'A soft blur. It’s made of a few average colors, so nothing can be read back out of it.',
    blocks: 'Big squares, each the average color of what’s under it.',
    solid: 'One flat color, with nothing of what’s under it.',
  };

  const WHO = {
    them: { title: 'You see it.\nThey don’t.', say: 'People watching your screen. You still see it.', lede: 'Whoever’s watching your screen sees a blur there. You still see everything.' },
    me: { title: 'They see it.\nYou don’t.', say: 'Only you. People watching still see it.', lede: 'You see a blur there. Whoever’s watching your screen still sees everything.' },
    all: { title: 'Nobody\nsees it.', say: 'You, and people watching your screen.', lede: 'You see a blur there, and so does whoever’s watching your screen.' },
  };

  const ways = toolWays('hide', 'Hide');
  $h('hidePower').addEventListener('click', (e) => {
    e.currentTarget.blur();
    ways.cancel();
    saveHide({ enabled: !S.hide.enabled }).then(pollStatus);
  });
  $h('hideDemo').addEventListener('click', () => openDemo('hide'));
  $h('tryHide').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('hide:try'); });
  $h('hidePeek').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('hide:peek'); });
  $h('hideClear').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('hide:clear'); });
  $h('hideAccess').addEventListener('click', () => scrawl.send('hide:access'));

  page.querySelector('.hlooks').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    b.blur();
    if (S.hide.look !== b.dataset.v) saveHide({ look: b.dataset.v });
  });
  page.querySelector('.hwho').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    b.blur();
    if (S.hide.who !== b.dataset.v) saveHide({ who: b.dataset.v });
  });
  page.querySelector('.hcolors').replaceChildren(...COLORS.map(([hex, name]) => {
    const b = document.createElement('button');
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', name);
    b.dataset.v = hex;
    b.style.setProperty('--c', hex);
    b.addEventListener('click', () => { b.blur(); saveHide({ color: hex }); });
    return b;
  }));

  // What's hidden right now, and whether the picture of it only you see is working.
  let now = { count: 0, trouble: '', canSee: true };
  function show(s) {
    if (!s) return;
    now = s;
    if (S?.hide && s.set && Object.keys(s.set).some((k) => s.set[k] !== S.hide[k])) { Object.assign(S.hide, s.set); renderSteppers(); update(); } // changed on the bar
    updateStatusLine();
  }
  scrawl.on('hide:state', show);
  const ask = () => { if (!page.hidden) scrawl.invoke('hide:state').then(show, () => {}); };

  function updateStatusLine() {
    if (!S?.hide) return;
    const h = S.hide, on = h.enabled !== false, ready = status.listening && wayReady('hide'), n = now.count;
    $h('hidePower').classList.toggle('off', !on);
    $h('hidePower').setAttribute('aria-pressed', on);
    swapText($h('hidePowerText'), on ? 'Turn off' : 'Turn on');
    page.classList.toggle('off', !on);
    $h('hideScreen').classList.toggle('open', on && !now.canSee);
    $h('hideStatus').classList.toggle('ready', on && ready);
    swapText($h('hideStatusText'), !on ? 'Off. Nothing is hidden.' : ready ? `On. ${wayText('hide')} to hide something.` : wayProblem('hide'));
    $h('hideCount').textContent = !n ? 'Nothing’s hidden' : `${n} ${n === 1 ? 'shape' : 'shapes'}${on ? ' hiding things' : ', off for now'}`;
    $h('hideCountSay').textContent = !n || !on ? 'What you hide stays, even after Pane reopens.'
      : now.trouble === 'stopped' && now.theirs ? 'You stopped the recording, so you see the covers too. Turn Hide off and on to see through them.'
      : now.trouble === 'old' ? 'This Windows is too old to show you one thing and viewers another, so you both see the covers.'
      : now.trouble && now.theirs ? 'Still hidden, but you can’t see through them right now.'
      : 'Check shows you what viewers see, for a moment.';
    $h('hidePeek').disabled = !n || !on;
    $h('hideClear').disabled = !n;
  }
  let started = false;
  function update() {
    if (!S?.hide) return;
    const h = S.hide;
    if (!started) {
      started = true;
      ways.start();
      renderSteppers();
      ask();
    }
    const who = WHO[h.who] || WHO.them, title = $h('hideTitle');
    if (title.innerText !== who.title) title.replaceChildren(...who.title.split('\n').flatMap((t, i) => (i ? [document.createElement('br'), t] : [t])));
    $h('hideLede').textContent = `${h.mode === 'hold' ? 'Hold the Hide keys' : wayVerb('hide', 'Hide')}${h.mode === 'hold' ? ' while you' : ' and'} drag over anything private. ${who.lede}`;
    $h('hideWhoSay').textContent = who.say;
    page.querySelectorAll('.hwho button').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === h.who));
    $h('hpeek').dataset.who = h.who;
    page.querySelectorAll('.hlooks button').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === h.look));
    page.querySelectorAll('.hcolors button').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === h.color));
    $h('hideLookSay').textContent = LOOK_SAY[h.look];
    $h('hideColors').classList.toggle('open', h.look === 'solid');
    $h('hpeek').dataset.look = h.look;
    $h('hpeek').style.setProperty('--solid', h.color);
    updateStatusLine();
  }
  const shows = new MutationObserver(ask);
  shows.observe(page, { attributes: true, attributeFilter: ['hidden'] });
  addEventListener('focus', ask); // back from System Settings, maybe

  return {
    update, status: updateStatusLine,
    gone: () => {
      shows.disconnect();
      removeEventListener('focus', ask);
      ways.gone();
    },
  };
});
