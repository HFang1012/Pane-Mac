// The Tweak page of the settings window. Shares S, save(), swapText(), status and the held-key chooser with
// settings.js (the double-tap well is one of its wells).
function saveTweak(patch) {
  return save({ tweak: { ...S.tweak, ...patch } });
}
const tweakShortcut = shortcutWell({ tool: 'tweak', well: document.getElementById('tweakWell'), caption: 'tweakCaption', label: 'Tweak keys' });
modeSeg(document.getElementById('tweakMode'), () => S.tweak.mode, (mode) => saveTweak({ mode }));
document.getElementById('tweakPower').addEventListener('click', (e) => {
  e.currentTarget.blur();
  saveTweak({ enabled: !S.tweak.enabled }).then(pollStatus);
});
document.getElementById('tweakCopy').addEventListener('click', () => saveTweak({ copy: !S.tweak.copy }));
document.getElementById('tweakTrash').addEventListener('click', () => saveTweak({ trash: !S.tweak.trash }));
document.getElementById('tweakChoose').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('tweak:choose'); });
document.getElementById('tryTweak').addEventListener('click', (e) => { e.currentTarget.blur(); scrawl.send('tweak:try'); });

function updateTweakStatus() {
  if (!S?.tweak) return;
  const on = S.tweak.enabled !== false;
  const power = document.getElementById('tweakPower');
  power.classList.toggle('off', !on);
  power.setAttribute('aria-pressed', on);
  swapText(document.getElementById('tweakPowerText'), on ? 'Turn off' : 'Turn on');
  document.getElementById('tweakPage').classList.toggle('off', !on);
  // Pointing at files needs Accessibility either way; a shortcut also has to be free.
  const ready = on && status.listening && wayReady('tweak');
  document.getElementById('tweakStatus').classList.toggle('ready', ready);
  swapText(document.getElementById('tweakStatusText'), !on
    ? 'Off.'
    : ready ? `On. ${wayText('tweak')}, then click a file.` : wayProblem('tweak'));
}
let tweakStarted = false;
function updateTweak() {
  if (!S?.tweak) return;
  if (!tweakStarted) { tweakStarted = true; tweakShortcut.render(S.tweak.keys.symbols, { pop: true }); }
  document.getElementById('tweakLede').textContent = Platform.say(`${wayVerb('tweak', 'Tweak')} and point at a file on your desktop, in Finder, or in an app’s Open dialog. Click it to crop, trim, cut or rewrite it, change its type, and save it back. Drag around several, or ⌘-click them, to edit them all together.`);
  document.getElementById('tweakCopy').setAttribute('aria-checked', !!S.tweak.copy);
  document.getElementById('tweakTrash').setAttribute('aria-checked', S.tweak.trash !== false);
  updateTweakStatus();
}
