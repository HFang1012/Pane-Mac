// The Debug page of the settings window. Shares S, save(), swapText(), status, keyText() and the held-key
// chooser with settings.js (the double-tap / hold well is one of its wells).
function saveDebug(patch) {
  return save({ debug: { ...S.debug, ...patch } });
}
const debugShortcut = shortcutWell({ tool: 'debug', well: document.getElementById('debugWell'), caption: 'debugCaption', label: 'Debug keys' });
modeSeg(document.getElementById('debugMode'), () => S.debug.mode, (mode) => saveDebug({ mode }));
document.getElementById('debugPower').addEventListener('click', (e) => {
  e.currentTarget.blur();
  debugShortcut.cancel();
  saveDebug({ enabled: !S.debug.enabled }).then(pollStatus);
});
document.getElementById('tryDebug').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('debug:try'); });
document.getElementById('debugConfirm').addEventListener('click', () => saveDebug({ confirm: !S.debug.confirm }));
// Pills for choices that aren't numbers (size, where it opens…). Refresh is a number, kept as one.
document.querySelectorAll('#debugPage .picks').forEach((group) => {
  group.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    b.blur();
    const key = group.dataset.key;
    const v = key === 'refresh' ? Number(b.dataset.v) : b.dataset.v;
    if (S.debug[key] !== v) saveDebug({ [key]: v });
  });
});

function updateDebugStatus() {
  if (!S?.debug) return;
  const on = S.debug.enabled !== false;
  const power = document.getElementById('debugPower');
  power.classList.toggle('off', !on);
  power.setAttribute('aria-pressed', on);
  swapText(document.getElementById('debugPowerText'), on ? 'Turn off' : 'Turn on');
  document.getElementById('debugPage').classList.toggle('off', !on);
  const ready = on && wayReady('debug');
  document.getElementById('debugStatus').classList.toggle('ready', ready);
  swapText(document.getElementById('debugStatusText'), !on
    ? 'Off.'
    : ready ? `On. ${wayText('debug')} to check your ${Platform.say('Mac')}.` : wayProblem('debug'));
  if (S.debug.mode === 'shortcut') document.querySelector('#debugPage .access')?.classList.remove('open');
}
let debugStarted = false;
function updateDebug() {
  if (!S?.debug) return;
  if (!debugStarted) {
    debugStarted = true;
    debugShortcut.render(S.debug.keys.symbols, { pop: true });
    document.getElementById('ddGlyph').innerHTML = Tools.glyph('debug', 13);
  }
  document.getElementById('debugLede').textContent = `${wayVerb('debug', 'Debug')} and a small panel opens over whatever you’re doing. It shows what’s slowing things down or draining your battery, and fixes you can click.`;
  document.querySelectorAll('#debugPage .picks').forEach((group) => {
    const v = String(S.debug[group.dataset.key]);
    group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === v));
  });
  document.getElementById('debugConfirm').setAttribute('aria-checked', S.debug.confirm !== false);
  updateDebugStatus();
}

// ---------- right now: does this Mac need debugging? ----------
// Asked while the Debug page is showing (each look runs a few quick commands), every 10 seconds.
async function checkDebugHealth() {
  if (document.getElementById('debugPage').hidden || document.hidden) return;
  const h = await scrawl.invoke('debug:health');
  if (!h) return;
  document.getElementById('debugHealth').className = `row dhealth ${h.level}`;
  document.getElementById('debugHealthScore').textContent = h.score;
  document.getElementById('debugHealthScore').title = 'Health, out of 100';
  document.getElementById('debugHealthText').textContent = Platform.say(`${h.answer}${h.reasons.length ? ` ${h.reasons.slice(0, 2).join(', ')}.` : ''}`);
}
setInterval(checkDebugHealth, 10000);
new MutationObserver(() => checkDebugHealth()).observe(document.getElementById('debugPage'), { attributes: true, attributeFilter: ['hidden'] });
