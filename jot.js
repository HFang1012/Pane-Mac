// Jot's two windows, in one page: the note you write (opens at the pointer) and the reminder that comes
// back when its time is up (top left). Which one comes from the address: ?mode=compose or ?mode=toast&id=…
const q = new URLSearchParams(location.search);
const MODE = q.get('mode');
const $ = (id) => document.getElementById(id);
const BOUNCY = getComputedStyle(document.documentElement).getPropertyValue('--bouncy').trim();
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const span = (min) => (min < 60 ? `${min} min` : min % 60 ? `${Math.floor(min / 60)} hr ${min % 60} min` : `${min / 60} hr`);
const shake = (el) => el.animate([{ translate: '0' }, { translate: '-6px' }, { translate: '5px' }, { translate: '-3px' }, { translate: '0' }], { duration: 340, easing: 'ease-out' });

// The window is sized to its card, so it never catches clicks far from what you see.
function fitWindow(channel) {
  const wrap = document.querySelector('.wrap');
  let last = 0;
  new ResizeObserver(() => {
    const h = Math.ceil(wrap.getBoundingClientRect().height);
    if (h !== last) { last = h; scrawl.send(channel, h); }
  }).observe(wrap);
}

if (MODE === 'toast') startToast();
else startCompose();

// ---------- writing a note ----------
async function startCompose() {
  document.body.className = 'compose';
  document.body.append($('composeTpl').content.cloneNode(true));
  const init = await scrawl.invoke('jot:init');
  const text = $('text');
  $('tag').innerHTML = `${Tools.glyph('jot', 15)}New note`;
  fitWindow('jot:fit');

  // Text grows with what you write, up to a point, then scrolls.
  const grow = () => { text.style.height = 'auto'; text.style.height = `${Math.min(190, Math.max(84, text.scrollHeight))}px`; };
  text.addEventListener('input', () => { grow(); calm(); });
  setTimeout(() => text.focus(), 60);

  // ---------- the timer ----------
  const CHOICES = [5, 15, 30, 60, 180];
  const pills = $('pills'), thumb = $('thumb');
  let minutes = init.last || 15;
  let custom = !CHOICES.includes(minutes);
  CHOICES.forEach((m) => {
    const b = document.createElement('button');
    b.className = 'pill';
    b.setAttribute('role', 'radio');
    b.dataset.min = m;
    b.textContent = m < 60 ? `${m}m` : `${m / 60}h`;
    b.setAttribute('aria-label', span(m));
    b.addEventListener('click', () => { custom = false; pick(m); });
    pills.append(b);
  });
  // Or type your own: "45", "1h 30m", "1.5h".
  const own = document.createElement('label');
  own.className = 'pill custom';
  own.setAttribute('role', 'radio');
  own.innerHTML = '<input id="own" type="text" maxlength="16" spellcheck="false" autocomplete="off" placeholder="Other" aria-label="How long, like 45 or 1h 30m">';
  pills.append(own);
  const ownIn = own.querySelector('input');
  if (custom) ownIn.value = Times.shortSpan(minutes);
  timeField(ownIn, {
    read: () => Times.readSpan(ownIn.value),
    take: (v) => pick(v),
    tidy: () => { ownIn.value = Times.shortSpan(minutes); },
    step: (by) => { pick(Times.nudge(minutes, by)); ownIn.value = Times.shortSpan(minutes); ownIn.select(); },
    lost: () => showWhen('try 45 or 1h 30m'),
    open: () => { custom = true; pick(minutes); },
  });
  new ResizeObserver(() => { if (custom && mode === 'in') { thumb.style.transition = 'none'; place(own); requestAnimationFrame(() => { thumb.style.transition = ''; }); } }).observe(own);

  // A field you type a time into. It's read as you type; what it can't read goes back to the last time it could.
  // Up and down (or scrolling) go in fives, or ones with Shift.
  function timeField(input, { read, take, tidy, step, lost, open }) {
    input.addEventListener('focus', () => { open?.(); tidy(); requestAnimationFrame(() => input.select()); });
    input.addEventListener('input', () => { calm(); const v = read(); if (v != null) take(v); else if (input.value.trim()) lost(); });
    input.addEventListener('blur', () => { if (input.value.trim() && read() == null) shake(input.parentElement); tidy(); refresh(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !Platform.cmd(e)) { e.preventDefault(); if (read() == null) shake(input.parentElement); else text.focus(); }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); step((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : 5)); }
    });
    let turned = 0;
    input.parentElement.addEventListener('wheel', (e) => {
      e.preventDefault();
      turned -= e.shiftKey ? e.deltaX || e.deltaY : e.deltaY;
      if (Math.abs(turned) >= 24) { const up = turned > 0; turned = 0; step(up ? 5 : -5); }
    }, { passive: false });
  }
  // The one being typed in, if any.
  const typing = () => [ownIn, atIn].find((i) => i === document.activeElement);
  const refresh = () => (mode === 'in' ? pick(minutes) : showAt());

  function pick(m) {
    minutes = Math.max(1, Math.min(1440, m));
    const sel = custom ? own : pills.querySelector(`.pill[data-min="${minutes}"]`) || own;
    for (const p of pills.querySelectorAll('.pill')) p.setAttribute('aria-checked', p === sel);
    if (!custom) ownIn.value = '';
    place(sel);
    // "at 3:57 PM", rolling in when it changes.
    if (mode === 'in') showWhen(`at ${clock(Date.now() + minutes * 60000)}`);
  }
  function place(sel) { thumb.style.translate = `${sel.offsetLeft}px 0`; thumb.style.width = `${sel.offsetWidth}px`; }
  function showWhen(next) {
    const when = $('when');
    if (when.textContent !== next) {
      when.textContent = next;
      when.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: BOUNCY });
    }
  }

  // ---------- or a time of day ----------
  // Type it any way you like ("430p", "16:30", "tomorrow 9am"). It's the next time the clock says that, unless you
  // ask for tomorrow.
  let mode = init.lastMode === 'at' ? 'at' : 'in';
  const atIn = $('atIn'), half = $('half');
  const pad = (n) => String(n).padStart(2, '0');
  const H24 = !new Intl.DateTimeFormat([], { hour: 'numeric' }).resolvedOptions().hour12;
  $('clock').classList.toggle('alone', H24);
  half.hidden = H24;
  let picked; // { h, m, day }
  {
    // Starts on the time you last chose if there is one, else the next quarter hour an hour from now.
    const d = new Date(Date.now() + 60 * 60000);
    d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
    const [h, m] = /^\d\d:\d\d$/.test(init.lastAt || '') ? init.lastAt.split(':').map(Number) : [d.getHours(), d.getMinutes()];
    picked = { h, m, day: null };
  }
  const readAt = () => Times.readClock(atIn.value, Date.now(), H24);
  const tidyAt = () => { atIn.value = H24 ? `${pad(picked.h)}:${pad(picked.m)}` : `${picked.h % 12 || 12}:${pad(picked.m)}`; };
  const isToday = (t) => new Date(t).getDate() === new Date().getDate();
  function showAt() {
    const t = Times.due(picked, Date.now());
    showWhen(`in ${span(Math.max(1, Math.round((t - Date.now()) / 60000)))}`);
    $('atDay').textContent = isToday(t) ? 'Today' : 'Tomorrow';
    half.textContent = picked.h < 12 ? 'AM' : 'PM';
  }
  // Minutes earlier or later, keeping to the day it lands on.
  function stepAt(by) {
    const now = Date.now(), d = new Date(Times.due(picked, now)), round = Math.abs(by);
    d.setMinutes(Times.nudge(d.getMinutes(), round === 1 ? by : Math.sign(by) * round), 0, 0);
    const t = d.getTime();
    if (t <= now + 30000 || t > now + 2880 * 60000) { shake($('clock')); return; }
    picked = { h: d.getHours(), m: d.getMinutes(), day: null };
    if (!isToday(t) && isToday(Times.due(picked, now))) picked.day = 'tomorrow';
    tidyAt(); showAt();
  }
  timeField(atIn, {
    read: readAt,
    take: (v) => { picked = v; showAt(); },
    tidy: tidyAt,
    step: (by) => { stepAt(by); if (document.activeElement === atIn) atIn.select(); },
    lost: () => showWhen('try 4:30 or 9am'),
  });
  $('clock').addEventListener('pointerdown', (e) => { if (e.target === $('clock')) { e.preventDefault(); atIn.focus(); } });
  half.addEventListener('pointerdown', (e) => e.preventDefault()); // the time you're typing keeps the keyboard
  half.addEventListener('click', () => { picked = { ...picked, h: (picked.h + 12) % 24 }; tidyAt(); showAt(); });
  $('atDay').addEventListener('pointerdown', (e) => e.preventDefault());
  $('atDay').addEventListener('click', () => {
    const now = Date.now(), today = isToday(Times.due(picked, now));
    picked = { ...picked, day: today ? 'tomorrow' : null };
    if (!today && !isToday(Times.due(picked, now))) { shake($('atDay')); say('That time has gone by today.', true); }
    showAt();
  });
  // Held down, they keep going.
  for (const b of document.querySelectorAll('.at .step')) {
    let t = 0;
    const stop = () => { clearTimeout(t); t = 0; };
    b.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault(); b.setPointerCapture(e.pointerId);
      const go = (wait) => { stepAt(+b.dataset.by); t = setTimeout(() => go(110), wait); };
      go(420);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, stop);
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stepAt(+b.dataset.by); } });
  }
  function setMode(m) {
    mode = m;
    $('modeIn').setAttribute('aria-checked', m === 'in');
    $('modeAt').setAttribute('aria-checked', m === 'at');
    pills.hidden = m === 'at';
    $('atRow').hidden = m === 'in';
    if (m === 'in') { thumb.style.transition = 'none'; pick(minutes); requestAnimationFrame(() => { thumb.style.transition = ''; }); }
    else { tidyAt(); showAt(); }
  }
  $('modeIn').addEventListener('click', () => setMode('in'));
  $('modeAt').addEventListener('click', () => { setMode('at'); atIn.focus(); });

  thumb.style.transition = 'none';
  requestAnimationFrame(() => { setMode(mode); requestAnimationFrame(() => { thumb.style.transition = ''; }); });
  // Keep "at 3:57 PM" (or "in 2 hr") honest while the note is open.
  setInterval(() => { if (!typing()) refresh(); }, 15000);

  // ---------- a screenshot ----------
  let image = null; // { path, url }
  function setImage(img) {
    // A new one replaces the old, and a removed one is deleted, so no stray pictures pile up.
    if (image && image.path !== img?.path) scrawl.send('jot:dropShot', image.path);
    image = img;
    $('shot').hidden = !img;
    $('shotLabel').textContent = img ? 'Retake' : 'Screenshot';
    calm();
    if (!img) return;
    $('shotImg').src = img.url;
    const s = $('shot');
    s.classList.remove('flash'); void s.offsetWidth; s.classList.add('flash');
    s.style.animation = 'none'; void s.offsetWidth; s.style.animation = '';
  }
  $('shotX').addEventListener('click', () => {
    $('shot').animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.7)' }], { duration: 180, easing: 'ease-in' })
      .finished.then(() => { setImage(null); text.focus(); });
  });
  const done = (btn) => { btn.classList.remove('done'); void btn.offsetWidth; btn.classList.add('done'); };
  $('shotBtn').addEventListener('click', async () => {
    const btn = $('shotBtn');
    btn.classList.add('busy');
    const r = await scrawl.invoke('jot:shot');
    btn.classList.remove('busy');
    if (r?.image) { setImage(r.image); done(btn); }
    else if (r?.denied) say('Allow Screen Recording for Pane first.', true);
    text.focus();
  });

  // ---------- the line beside Send ----------
  const HINT = Platform.say('<kbd>⌘</kbd><kbd>↩</kbd> to send');
  let hintT = 0;
  let sure = false; // Esc pressed once on a note with something in it
  function say(msg, warn) {
    const h = $('hint');
    h.textContent = msg;
    h.classList.toggle('warn', !!warn);
    clearTimeout(hintT);
    hintT = setTimeout(calm, 2400);
  }
  function calm() {
    const h = $('hint');
    if (h.innerHTML !== HINT) { h.innerHTML = HINT; h.classList.remove('warn'); }
    sure = false;
    $('send').classList.toggle('empty', !text.value.trim() && !image);
  }
  calm();

  // ---------- send it off ----------
  let leaving = false;
  async function send() {
    if (leaving) return;
    const body = text.value.trim();
    if (!body && !image) { shake($('send')); say('Write something first.', true); text.focus(); return; }
    const field = typing();
    if (field && (field === atIn ? readAt() : Times.readSpan(field.value)) == null) { shake(field.parentElement); say('That isn’t a time.', true); return; }
    const at = mode === 'at' ? Times.due(picked, Date.now()) : null;
    leaving = true;
    // The plane glides out of the button (CSS), then the card eases away.
    document.body.classList.add('sent');
    await new Promise((res) => setTimeout(res, 700));
    scrawl.invoke('jot:send', { text: body, minutes, at, atText: mode === 'at' ? `${pad(picked.h)}:${pad(picked.m)}` : null, image: image?.path || null });
  }
  $('send').addEventListener('pointerdown', (e) => e.preventDefault()); // what you're typing stays open, so a time it can't read stops here
  $('send').addEventListener('click', send);

  // Esc throws the note away. With something written, it asks once first.
  function toss() {
    if (leaving) return;
    if ((text.value.trim() || image) && !sure) { sure = true; say('Press Esc again to throw it away.', true); shake($('card')); return; }
    leaving = true;
    document.body.classList.add('gone');
    setTimeout(() => scrawl.send('jot:cancel'), 280);
  }
  $('close').addEventListener('click', () => { sure = true; toss(); });
  addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
    else if (e.key === 'Escape') { e.preventDefault(); toss(); }
  });
  // Main asks the note to leave (Jot turned off, Pane quitting): it just goes.
  scrawl.on('jot:leave', () => { leaving = true; document.body.classList.add('gone'); });
}

// ---------- a reminder, back in the corner ----------
async function startToast() {
  document.body.className = 'toast';
  document.body.append($('toastTpl').content.cloneNode(true));
  const id = q.get('id');
  const n = await scrawl.invoke('jot:note', id);
  if (!n) return;
  fitWindow('jot:toastFit');
  $('tText').textContent = n.text;
  $('tTitle').textContent = n.snoozed ? 'Back from snooze' : 'Time’s up';
  $('tSub').textContent = `Jotted at ${clock(n.made)}`;
  $('tSnoozeText').textContent = `${n.snoozeFor} min`;
  $('tSnooze').title = `Snooze for ${span(n.snoozeFor)}`;
  $('tCopy').hidden = !n.text;
  if (n.image) { $('tShotWrap').hidden = false; $('tShotImg').src = n.image; }
  $('tShotX').addEventListener('click', () => {
    $('tShotWrap').animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.7)' }], { duration: 180, easing: 'ease-in' })
      .finished.then(() => { $('tShotWrap').hidden = true; scrawl.send('jot:removeShot', id); });
  });

  let going = false;
  const leave = (cls, channel) => {
    if (going) return;
    going = true;
    document.body.classList.add(cls);
    setTimeout(() => scrawl.send(channel, id), cls === 'snooze' ? 480 : 340);
  };
  $('tDone').addEventListener('click', () => leave('leave', 'jot:done'));
  $('tClose').addEventListener('click', () => leave('leave', 'jot:done'));
  $('tSnooze').addEventListener('click', () => leave('snooze', 'jot:snooze'));
  $('tShot').addEventListener('click', () => scrawl.send('jot:openShot', id));
  $('tCopy').addEventListener('click', () => {
    scrawl.send('jot:copy', id);
    const s = $('tCopy').querySelector('.swap');
    s.classList.add('out');
    setTimeout(() => { s.textContent = 'Copied'; s.classList.remove('out'); }, 140);
    setTimeout(() => { s.classList.add('out'); setTimeout(() => { s.textContent = 'Copy'; s.classList.remove('out'); }, 140); }, 1600);
  });
  scrawl.on('jot:leave', () => leave('leave', 'jot:gone'));
}
