// Is anything Hide covers in a screen share? Asks macOS, with the real helper (native/pane-hide). Mac only, and it
// needs Screen Recording for whatever runs it. Silent, and leaves the pointer and the app in front alone; a small striped window shows for
// about half a minute in the bottom left corner.
//   node test/hide.js            (with `who`: things hidden from you, or from everyone. With `mission`: Mission Control and full screen too. They take over the screen, so only on GitHub's Macs)
const { execFileSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
if (process.platform !== 'darwin') { console.log('Only on a Mac.'); process.exit(0); }
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const eye = path.join(out, 'hide-eye');
execFileSync('swiftc', ['-O', '-suppress-warnings', path.join(__dirname, 'hide.swift'), '-o', eye], { stdio: 'inherit' });
const p = spawn(eye, [require('../scripts/native.js').buildOne('pane-hide'), out, ...process.argv.slice(2)], { stdio: 'inherit' });
// If macOS stops answering, say where everything was waiting.
const late = setTimeout(() => {
  console.log('FAIL  it stopped partway. Where it was waiting:');
  for (const name of ['hide-eye', 'pane-hide', 'replayd']) {
    const pid = name === 'hide-eye' ? p.pid : spawnSync('pgrep', name === 'pane-hide' ? ['-P', p.pid] : ['-x', name], { encoding: 'utf8' }).stdout.trim().split('\n')[0];
    if (pid) console.log(`---- ${name}\n${(spawnSync('sample', [String(pid), '1', '-mayDie'], { encoding: 'utf8' }).stdout || '').split('\n').filter((l) => /Thread_|\+ {0,60}!? *\d+ /.test(l)).slice(0, 60).join('\n')}`);
  }
  p.kill('SIGKILL');
}, 70000);
p.on('exit', (code) => { clearTimeout(late); process.exit(code ?? 1); });
