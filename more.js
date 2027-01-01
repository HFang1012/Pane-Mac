// The More page: every tool on a board, the way a workshop hangs them. A tool in Pane hangs there in color; one
// that isn't leaves its painted shadow, which fills back in as it's added. One that's turned off still hangs
// there, drained of its color and tagged Off. Click one to see it work, read what it does, and add or remove it. Shares S, keyText() and save() with settings.js, the stage with demo.js, and
// toolStates with switcher.js.
const ABOUT = {
  scrawl: {
    text: 'A wheel of tools opens at your pointer. Slide to the pencil, let go, and draw over anything on your screen. Your lines stay where you put them until you clear or hide them.',
    needs: 'Accessibility, to hear its keys. Screen Recording, for the color picker.',
  },
  away: {
    text: 'Every screen blurs, with a note for whoever walks by and how long you’ve been gone. Your Mac stays awake behind it. The same keys bring you back.',
    needs: 'Accessibility, only for a double-tap or held key.',
  },
  spin: {
    text: 'A wheel for your music, wherever your pointer is: play, skip, turn it up, or scroll through what’s next. It works with Spotify, Apple Music, or any player with media keys.',
    needs: 'Accessibility, to hear its key. Automation, for your music app.',
  },
  jot: {
    text: 'A small note opens at your pointer. Write it, pick when, and send it off. It comes back on screen when it’s due, and you can snooze it or mark it done.',
    needs: 'Accessibility, only for a double-tap or held key.',
  },
  tweak: {
    text: 'Point at a file on your desktop or in Finder and click. Crop and resize pictures, trim video and sound, find and replace in text, rename, or change its type, then save it back.',
    needs: 'Accessibility, to see which file is under your pointer.',
  },
  debug: {
    text: 'A panel that says in plain words what’s slowing your Mac down or draining its battery, and which app is behind it. Each problem comes with a fix you can click.',
    needs: 'Accessibility, only for a double-tap or held key.',
  },
  plugin: {
    text: 'Click any app and a plug lands on the corner of its window. Use it to hold the app to a share of your processor, memory or network, boost its volume up to 200%, give it a network of its own, or blur everything else while you work in it. Unplug it and the app is back to normal.',
    win: 'Click any app and a plug lands on the corner of its window. Use it to hold the app to a share of your processor, memory or network, set its volume, give it a network of its own, or dim everything else while you work in it. Unplug it and the app is back to normal.',
    needs: 'Accessibility, so your click picks an app instead of landing in it.',
  },
  mouse: {
    text: 'Swap the Mac’s pointer for a picture: one of three that come with it, or your own. Each job gets its own picture: pointing, clicking, typing, dragging and resizing. It also changes how the mouse behaves, like its speed, scrolling and double-click, and can put it all back.',
    needs: 'Accessibility, only for a double-tap or held key.',
  },
  grab: {
    text: 'A wheel of the files you last edited or downloaded opens at your pointer. Scroll through them, click the ones you want, and they come along on your pointer. Your next click drops them: in a folder, a message, an upload box, anywhere you could drag a file.',
    needs: 'Accessibility, to carry files on your pointer. Access to the folders you want it to look in.',
  },
  hide: {
    text: 'Draw a box, an oval or a brush stroke over anything private, and choose who it’s hidden from: people watching your screen, you, or everyone. They see a blur there, or a flat color if you like, and you can still click straight through. Hiding from viewers works in any call or recording that has your whole screen, but not when you share a single window. What you hide stays until you clear it.',
    needs: 'Accessibility, to hear its keys. Screen Recording, so it can show you what’s under a cover, and blur it. Nothing is saved or sent.',
  },
  pulse: {
    text: 'An auto clicker with as many profiles as you need. Each one clicks, presses a key, scrolls or types, at a rate you set: at the pointer or at spots you pick, a little random if you like, stopping after a count or a time. Press a profile’s key to start and stop it, or hold the key to run it. Esc stops everything, and the Pulse key turns the whole tool on and off.',
    needs: 'Accessibility, to click and press keys for you, and to hear its own keys.',
  },
  cue: {
    text: 'A soundboard that opens at your pointer. Click a pad and it plays in your headphones and into your call, on Discord, Zoom or anything else that has a microphone setting. A small mixer sits under the pads for your voice, your sounds, and any app you want your friends to hear too. It comes with its own virtual audio cable, so there’s nothing else to install.',
    needs: 'Microphone, to mix your voice in. System Audio Recording, for the apps you share. Your password once, to add the cable.',
    win: 'A soundboard that opens at your pointer. Click a pad and it plays in your headphones and into your call, on Discord, Zoom or anything else that has a microphone setting. A small mixer sits under the pads for your voice, your sounds, and any app you want your friends to hear too. To reach a call it needs a virtual audio cable like VB-CABLE, which is free, and its page shows you how to add one.',
  },
};
// (`win`: what it says on Windows, where a line differs in more than its words. Windows asks for none of `needs`.)
const board = document.getElementById('board');
const mcard = document.getElementById('moreCard');
const mslot = document.getElementById('moreSlot');
const macts = document.getElementById('moreActs');
const msay = document.getElementById('moreSay');
let picked = null; // the tool the card shows
let armed = false; // Remove was pressed: the card asks once more
let refusal = ''; // why the last removal didn't happen
let moreOn = false; // the page is showing

// Read from the settings, so it's right whichever way a tool was switched: here, its own page or the menu bar.
const isOn = (id) => (id === 'scrawl' ? S.enabled : S[id]?.enabled) !== false;
const kb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
function opensWith(id) {
  if (id === 'scrawl') return wayText('scrawl');
  if (id === 'pulse') { // no one key: each profile has its own
    const k = S.pulse?.profiles.find((p) => p.on && p.trigger)?.trigger;
    return S.pulse ? (k ? `Press ${Platform.keys(k.symbols)}` : 'Start a profile on its page') : 'Press F6';
  }
  const t = S[id] || Tools.find(id);
  if (t.mode === 'double') return `Tap ${keyText(t.key)} twice`;
  if (t.mode === 'hold') return `Hold ${keyText(t.key)}`;
  return `Press ${Platform.keys(t.keys.symbols)}`;
}

// ---------- the board ----------
const hooks = new Map(); // tool id -> its button, kept for good so it can travel between the two groups
function hookFor(t) {
  let b = hooks.get(t.id);
  if (b) return b;
  b = document.createElement('button');
  b.className = 'hook';
  b.dataset.tool = t.id;
  const g = Tools.glyph(t.id, 34);
  b.innerHTML = `<span class="hang"><span class="shadow">${g}</span><span class="real">${g}</span><i class="off-tag" aria-hidden="true">Off</i></span><b>${t.name}</b>`;
  b.addEventListener('click', () => pick(t.id));
  hooks.set(t.id, b);
  return b;
}
function renderBoard() {
  const was = new Map([...hooks].filter(([, b]) => b.isConnected).map(([id, b]) => [id, b.getBoundingClientRect()]));
  const out = Tools.TOOLS.filter((t) => !inPane(t.id)), kept = Tools.TOOLS.filter((t) => inPane(t.id));
  for (const [box, list] of [['boardOut', out], ['boardIn', kept]]) {
    const el = document.getElementById(box);
    const want = list.map(hookFor);
    if (want.length !== el.children.length || want.some((b, i) => el.children[i] !== b)) el.replaceChildren(...want);
  }
  board.classList.toggle('full', !out.length);
  board.classList.toggle('bare', !kept.length);
  for (const t of Tools.TOOLS) {
    const s = stateOf(t.id), b = hookFor(t), here = inPane(t.id);
    b.style.setProperty('--p', here ? 1 : s.state === 'getting' ? s.progress : 0);
    const off = here && !isOn(t.id);
    if (moreOn && b.classList.contains('off') && here && !off) swing(b); // back on: it gives a little swing
    b.classList.toggle('in', here);
    b.classList.toggle('off', off);
    b.setAttribute('aria-pressed', t.id === picked);
    b.setAttribute('aria-label', `${t.name}, ${here ? `in Pane, turned ${off ? 'off' : 'on'}` : s.state === 'getting' ? 'downloading' : 'not in Pane'}`);
    // Moved to the other group: it travels there rather than jumping.
    const a = was.get(t.id), z = b.getBoundingClientRect();
    if (moreOn && a?.width && z.width && (Math.abs(a.x - z.x) > 1 || Math.abs(a.y - z.y) > 1)) {
      b.animate([{ transform: `translate(${a.x - z.x}px, ${a.y - z.y}px)` }, { transform: 'none' }], { duration: 560, easing: SMOOTH_EASE });
    }
  }
}

function swing(b) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const turns = [0, 9, -6, 3, -1, 0], at = [0, 0.2, 0.45, 0.7, 0.88, 1];
  b.querySelector('.hang').animate(turns.map((d, i) => ({ transform: `rotate(${d}deg)`, offset: at[i] })), { duration: 900, easing: 'ease-in-out' });
}

// ---------- the card ----------
function pick(id, ask = false) {
  const t = Tools.find(id);
  const same = picked === id;
  picked = id;
  armed = false;
  refusal = '';
  if (!same) {
    mcard.dataset.theme = t.theme; // the card wears its tool's colors
    document.getElementById('moreGlyph').innerHTML = Tools.glyph(id, 26);
    document.getElementById('moreName').textContent = t.name;
    document.getElementById('moreBlurb').textContent = t.blurb;
    document.getElementById('moreText').textContent = (Platform.isWin && ABOUT[id].win) || Platform.say(ABOUT[id].text);
    document.getElementById('moreNeeds').textContent = ABOUT[id].needs;
    if (moreOn) mountDemo(mslot, id);
  }
  renderMore();
  if (ask) askRemove();
}
// Remove was pressed: look again first, since what it means (apps plugged in, notes waiting) changes as you work.
async function askRemove() {
  const id = picked;
  const list = await scrawl.invoke('tools:list');
  if (picked !== id) return;
  toolStates = list;
  armed = inPane(id);
  refusal = '';
  renderMore();
}
const act = (label, run, kind = '') => {
  const b = document.createElement('button');
  b.className = kind === 'main' ? 'pill' : `pill ghost${kind ? ` ${kind}` : ''}`;
  b.textContent = label;
  if (run) b.addEventListener('click', () => { b.blur(); run(); }); else b.disabled = true;
  return b;
};
let actsKey = '';
function renderCard() {
  const t = Tools.find(picked), s = stateOf(picked), id = picked, on = isOn(id);
  mcard.classList.toggle('off', inPane(id) && !on);
  document.getElementById('moreOpens').textContent = opensWith(id);
  document.getElementById('moreFrom').textContent = t.builtin ? 'Comes with Pane.' : `${kb(s.size)}, downloaded from Pane’s GitHub.`;
  const say = s.error ? s.error : refusal || (armed ? s.note || 'Its keys go back to your apps. Your settings are kept.' : '');
  if (msay.textContent !== say) msay.textContent = say;
  msay.classList.toggle('warn', !!(s.error || refusal));
  // Only rebuilt when they change, so a button never goes from under your pointer (or loses the focus).
  const key = [id, s.state, armed, on, s.state === 'getting' ? Math.round(s.progress * 100) : ''].join();
  if (key === actsKey) return;
  actsKey = key;
  const code = () => act('See the code', () => scrawl.send('tools:source', id));
  if (s.state === 'getting') macts.replaceChildren(act(`Downloading… ${Math.round(s.progress * 100)}%`, null, 'main'));
  else if (s.state === 'leaving') macts.replaceChildren(act('Removing…', null, 'main'));
  else if (s.state === 'out') macts.replaceChildren(act(t.builtin ? 'Add to Pane' : `Download (${kb(s.size)})`, () => scrawl.invoke('tools:add', id), 'main'), code());
  else if (armed) {
    macts.replaceChildren(act(`Remove ${t.name}`, async () => {
      const r = await scrawl.invoke('tools:remove', id);
      armed = false;
      refusal = r?.ok === false ? r.message || `${t.name} couldn’t be removed. Try again.` : '';
      renderMore();
    }, 'main'), act('Keep it', () => { armed = false; renderMore(); }));
  } else {
    macts.replaceChildren(
      act('Open settings', () => showPage(id, true), 'main'),
      act(on ? 'Turn off' : 'Turn on', () => scrawl.invoke('tools:on', id, !on)),
      code(),
      act('Remove', askRemove, 'last'),
    );
  }
}
function renderMore() {
  if (!S || !toolStates.length) return;
  if (!picked) { pick((Tools.TOOLS.find((t) => !inPane(t.id)) || Tools.TOOLS[0]).id); return; }
  if (!inPane(picked)) armed = false;
  renderBoard();
  renderCard();
}
// Straight to one tool's card, from its own page. `ask` goes right to the question.
function openMore(id, ask = false) {
  pick(id, ask);
  showPage('more', true);
}
// showPage tells this page when it comes and goes: the demo only plays while you can see it.
function moreShown(on) {
  if (on === moreOn) return;
  moreOn = on;
  if (on) { renderMore(); mountDemo(mslot, picked); } else { unmountDemo(); armed = false; refusal = ''; }
}
